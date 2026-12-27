//! PocketJS runtime host: drives `pocket-runtime`, `pocket-guest-rquickjs`, and `pocket-raster`
//! into an RGBA8888 CPU framebuffer suitable for direct FNA `Texture2D.SetData()` upload.

use std::{
    cell::RefCell,
    collections::VecDeque,
    fs,
    path::PathBuf,
    rc::Rc,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering},
        mpsc,
    },
    thread::{self, JoinHandle},
};

use pocket_drivers::{
    BufferIdentity, DisplayDescriptor, DisplayError, DisplayOutput, DisplayRole, InputClasses,
    InputFrameBuilder, InputSource, PackageSource, PixelFormat, Pointer, Rect, SourceError,
    Surface, Target, TargetOwnership, TextEvent, VsyncSource,
};
use pocket_guest_rquickjs::{BindingProfile, RquickjsGuest};
use pocket_raster::RasterRenderer;
use pocket_runtime::{
    Guest, GuestEnvironment, GuestFrame, OpContext, RendererId, Runtime, RuntimeConfig,
    RuntimeError,
};
use rquickjs::Function;

use crate::{
    catalog::Catalog,
    font::RuntimeFontProvider,
    ore_map::{MapViewport, OreMapStore},
    pocket_profile,
    sprites::{BookBackdrop4k, SpriteCache, SpriteLookup, alpha_over_premul},
};

pub(crate) const LOGICAL_W: u32 = 1080;
pub(crate) const LOGICAL_H: u32 = 760;
pub(crate) const RENDER_SCALE: u32 = 2;
pub(crate) const FRAME_W: u32 = LOGICAL_W * RENDER_SCALE;
pub(crate) const FRAME_H: u32 = LOGICAL_H * RENDER_SCALE;

/// Shared RGBA8888 framebuffer owned by Rust and read by C# FNA `Texture2D.SetData`.
pub(crate) struct FramebufferState {
    pub pixels: Vec<u8>,
    pub dirty_y0: u32,
    pub dirty_y1: u32,
}

impl FramebufferState {
    fn new() -> Self {
        Self {
            pixels: vec![0u8; (FRAME_W * FRAME_H * 4) as usize],
            dirty_y0: 0,
            dirty_y1: FRAME_H,
        }
    }
}

/// Shared input state queued from tModLoader C# between ticks.
#[derive(Default)]
pub(crate) struct PendingInput {
    pub pointer_x: f32,
    pub pointer_y: f32,
    pub pointer_pressed: bool,
    pub has_pointer: bool,
    pub scroll_y: f32,
    pub map_capture_rect: Option<[f32; 4]>,
    map_events: Vec<[f32; 4]>,
    pub text_events: Vec<TextEvent>,
}

/// Shared host services exposed to QuickJS via `globalThis.__akashic`.
struct HostBridge {
    resource_root: PathBuf,
    catalog: Catalog,
    fonts: RuntimeFontProvider,
    sprites: SpriteCache,
    ore_map: OreMapStore,
    input: Rc<RefCell<PendingInput>>,
    events: VecDeque<String>,
    ops: Option<OpContext>,
}

struct MemPackage(Vec<u8>);

impl PackageSource for MemPackage {
    fn length(&self) -> Result<usize, SourceError> {
        Ok(self.0.len())
    }

    fn all(&mut self) -> Result<&[u8], SourceError> {
        Ok(&self.0)
    }

    fn range(&mut self, offset: usize, buffer: &mut [u8]) -> Result<usize, SourceError> {
        if offset > self.0.len() {
            return Err(SourceError::OutOfBounds);
        }
        let avail = self.0.len() - offset;
        let n = avail.min(buffer.len());
        buffer[..n].copy_from_slice(&self.0[offset..offset + n]);
        Ok(n)
    }
}

struct RgbaDisplay {
    fb: Rc<RefCell<FramebufferState>>,
}

impl DisplayOutput for RgbaDisplay {
    type Token = ();

    fn descriptor(&self) -> DisplayDescriptor {
        DisplayDescriptor::new(
            DisplayRole::Primary,
            FRAME_W,
            FRAME_H,
            PixelFormat::Rgba8888,
            (FRAME_W * 4) as usize,
            TargetOwnership::CpuVisible,
        )
    }

    fn frame_identity(&mut self) -> Result<Option<BufferIdentity>, DisplayError> {
        Ok(Some(BufferIdentity {
            buffer: 0,
            generation: 1,
        }))
    }

    fn acquire(&mut self, region: Rect) -> Result<Target<'_>, DisplayError> {
        // SAFETY: `Surface::new` borrows the pixel slice for the duration of `acquire`..`flush`.
        // Because `DisplayOutput::acquire` returns a lifetime tied to `&mut self`, we expose
        // the backing `Vec<u8>` via raw pointer while the RefCell is exclusively owned here.
        let ptr = self.fb.borrow_mut().pixels.as_mut_ptr();
        let len = (FRAME_W * FRAME_H * 4) as usize;
        // SAFETY: `self.fb` is single-threaded and not mutably borrowed elsewhere during render.
        let slice = unsafe { std::slice::from_raw_parts_mut(ptr, len) };
        let stride = (FRAME_W * 4) as usize;
        let offset = (region.y as usize) * stride + (region.x as usize) * 4;
        let slice_len =
            (region.height as usize).saturating_sub(1) * stride + (region.width as usize) * 4;
        let sub = slice
            .get_mut(offset..offset + slice_len)
            .ok_or(DisplayError::InvalidTarget)?;
        Ok(Target::CpuVisible(Surface::new(
            sub,
            region,
            stride,
            PixelFormat::Rgba8888,
        )?))
    }

    fn flush(&mut self, regions: &[Rect]) -> Result<Self::Token, DisplayError> {
        if !regions.is_empty() {
            let mut fb = self.fb.borrow_mut();
            for r in regions {
                if r.width > 0 && r.height > 0 {
                    let y0 = r.y.min(FRAME_H);
                    let y1 = r.y.saturating_add(r.height).min(FRAME_H);
                    if y0 < fb.dirty_y0 {
                        fb.dirty_y0 = y0;
                    }
                    if y1 > fb.dirty_y1 {
                        fb.dirty_y1 = y1;
                    }
                }
            }
        }
        Ok(())
    }

    fn wait(&mut self, _token: Self::Token) -> Result<(), DisplayError> {
        Ok(())
    }

    fn vsync(&mut self) -> VsyncSource {
        VsyncSource::None
    }
}

struct GameInputSource {
    pending: Rc<RefCell<PendingInput>>,
}

impl InputSource for GameInputSource {
    fn classes(&self) -> InputClasses {
        InputClasses::BUTTONS | InputClasses::POINTER | InputClasses::TEXT
    }

    fn poll(&mut self, frame: &mut InputFrameBuilder) {
        let mut p = self.pending.borrow_mut();
        if p.has_pointer {
            frame.pointer = Some(Pointer {
                surface: 0,
                x: p.pointer_x,
                y: p.pointer_y,
                buttons: u32::from(p.pointer_pressed),
            });
        }
        if p.scroll_y.abs() > f32::EPSILON {
            frame.scroll[1] += p.scroll_y;
            p.scroll_y = 0.0;
        }
        if !p.text_events.is_empty() {
            frame.text.append(&mut p.text_events);
        }
    }
}

struct AkashicGuest {
    inner: RquickjsGuest,
    bridge: Rc<RefCell<HostBridge>>,
}

impl AkashicGuest {
    fn new(bridge: Rc<RefCell<HostBridge>>) -> Self {
        Self {
            inner: RquickjsGuest::new(BindingProfile::Canonical),
            bridge,
        }
    }
}

fn make_raster_atlas_fn<'js>(
    ctx: rquickjs::Ctx<'js>,
    bridge: Rc<RefCell<HostBridge>>,
) -> rquickjs::Result<Function<'js>> {
    Function::new(
        ctx,
        move |ctx: rquickjs::Ctx<'js>,
              chars: String,
              size_px: u32,
              bold: bool,
              density: u32,
              slot: u32|
              -> rquickjs::Result<rquickjs::TypedArray<'js, u8>> {
            let bytes = bridge.borrow_mut().fonts.encode_atlas_v3(
                &chars,
                size_px.min(255) as u8,
                bold,
                density.min(2) as u8,
                slot.min(255) as u8,
            );
            rquickjs::TypedArray::new(ctx, bytes)
        },
    )
}

impl Guest for AkashicGuest {
    fn initialize(
        &mut self,
        ops: OpContext,
        environment: &GuestEnvironment<'_>,
    ) -> Result<(), RuntimeError> {
        self.inner.initialize(ops.clone(), environment)?;

        let bridge = Rc::clone(&self.bridge);
        bridge.borrow_mut().ops = Some(ops.clone());
        let ops_for_sprite = ops;

        let installed = self.inner.with(|ctx| -> rquickjs::Result<()> {
            // Raise QuickJS's JS stack limit from its 256 KiB embedded default to 4 MiB
            // (our dedicated engine worker thread has an 8 MiB OS stack).
            // SAFETY: `with` holds the runtime lock and `ctx` belongs to that live runtime.
            unsafe {
                let rt = rquickjs::qjs::JS_GetRuntime(ctx.as_raw().as_ptr());
                rquickjs::qjs::JS_SetMaxStackSize(rt, 4 * 1024 * 1024);
            }

            let api = rquickjs::Object::new(ctx.clone())?;

            // search(query, modsMask, category, offset, limit, classFilter?) -> JSON string
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(
                    ctx.clone(),
                    move |query: String,
                          mods_mask: u32,
                          category: String,
                          offset: u32,
                          limit: u32,
                          class_filter: rquickjs::function::Opt<String>|
                          -> String {
                        let cls = class_filter.0.as_deref().unwrap_or("all");
                        let res = b.borrow().catalog.search(
                            &query,
                            mods_mask,
                            &category,
                            cls,
                            offset as usize,
                            limit as usize,
                        );
                        serde_json::to_string(&res)
                            .unwrap_or_else(|_| r#"{"total":0,"items":[]}"#.to_owned())
                    },
                )?;
                api.set("search", f)?;
            }

            // detail(id) -> JSON string
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |id: String| -> String {
                    match b.borrow().catalog.detail(&id) {
                        Some(d) => serde_json::to_string(&d).unwrap_or_else(|_| "null".to_owned()),
                        None => "null".to_owned(),
                    }
                })?;
                api.set("detail", f)?;
            }

            // findByName(name) -> itemId or ""
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |name: String| -> String {
                    b.borrow()
                        .catalog
                        .find_id_by_name(&name)
                        .unwrap_or_default()
                })?;
                api.set("findByName", f)?;
            }

            // findItemTypeByName(name) -> itemType (0 if not found, skips full detail/tree build!)
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |name: String| -> i32 {
                    b.borrow().catalog.find_item_type_by_name(&name)
                })?;
                api.set("findItemTypeByName", f)?;
            }

            // topGlyphChars(limit) -> most frequent CJK chars across catalog for one-shot glyph warming
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |limit: u32| -> String {
                    b.borrow().catalog.top_cjk_chars(limit.min(1500) as usize)
                })?;
                api.set("topGlyphChars", f)?;
            }

            // loadSprite(itemType) -> i32 texture handle
            {
                let b = Rc::clone(&bridge);
                let ops_c = ops_for_sprite.clone();
                let f = Function::new(ctx.clone(), move |item_type: i32| -> i32 {
                    let Ok(mut core) = ops_c.core_mut() else {
                        return -1;
                    };
                    let mut hb = b.borrow_mut();
                    let res = hb.sprites.get_or_load_item(&mut core.ui, item_type);
                    PENDING_SPRITE_REQUESTS
                        .store(hb.sprites.pending_request_count(), Ordering::Release);
                    match res {
                        SpriteLookup::Ready(t) => t.handle,
                        SpriteLookup::PendingFromGame => -2,
                        SpriteLookup::Missing => -1,
                    }
                })?;
                api.set("loadSprite", f)?;
            }

            // loadSpriteInfo(itemType) -> [handle, width, height] (-2 = pending live game upload)
            {
                let b = Rc::clone(&bridge);
                let ops_c = ops_for_sprite.clone();
                let f = Function::new(ctx.clone(), move |item_type: i32| -> Vec<i32> {
                    let Ok(mut core) = ops_c.core_mut() else {
                        return vec![-1, 0, 0];
                    };
                    let mut hb = b.borrow_mut();
                    let res = hb.sprites.get_or_load_item(&mut core.ui, item_type);
                    PENDING_SPRITE_REQUESTS
                        .store(hb.sprites.pending_request_count(), Ordering::Release);
                    match res {
                        SpriteLookup::Ready(t) => vec![t.handle, t.width as i32, t.height as i32],
                        SpriteLookup::PendingFromGame => vec![-2, 0, 0],
                        SpriteLookup::Missing => vec![-1, 0, 0],
                    }
                })?;
                api.set("loadSpriteInfo", f)?;
            }

            // spriteRevision() -> u32 incremented whenever live game sprites arrive
            {
                let f = Function::new(ctx.clone(), move || -> u32 {
                    SPRITE_REVISION.load(Ordering::Acquire)
                })?;
                api.set("spriteRevision", f)?;
            }

            // loadBossInfo(bossId, gray) -> [handle, width, height] from exported TextureAssets.NpcHeadBoss
            {
                let b = Rc::clone(&bridge);
                let ops_c = ops_for_sprite.clone();
                let f = Function::new(
                    ctx.clone(),
                    move |boss_id: String, gray: bool| -> Vec<i32> {
                        let Ok(mut core) = ops_c.core_mut() else {
                            return vec![-1, 0, 0];
                        };
                        match b
                            .borrow_mut()
                            .sprites
                            .get_or_load_boss(&mut core.ui, &boss_id, gray)
                        {
                            Some(t) => vec![t.handle, t.width as i32, t.height as i32],
                            None => vec![-1, 0, 0],
                        }
                    },
                )?;
                api.set("loadBossInfo", f)?;
            }

            // loadSpriteGrayInfo(itemType) -> [handle, width, height] grayscale fallback for defeated bosses
            {
                let b = Rc::clone(&bridge);
                let ops_c = ops_for_sprite.clone();
                let f = Function::new(ctx.clone(), move |item_type: i32| -> Vec<i32> {
                    let Ok(mut core) = ops_c.core_mut() else {
                        return vec![-1, 0, 0];
                    };
                    match b
                        .borrow_mut()
                        .sprites
                        .get_or_load_item_gray(&mut core.ui, item_type)
                    {
                        Some(t) => vec![t.handle, t.width as i32, t.height as i32],
                        None => vec![-1, 0, 0],
                    }
                })?;
                api.set("loadSpriteGrayInfo", f)?;
            }

            // loadAssetInfo(name) -> [handle, width, height]
            {
                let b = Rc::clone(&bridge);
                let ops_c = ops_for_sprite.clone();
                let f = Function::new(ctx.clone(), move |name: String| -> Vec<i32> {
                    let Ok(mut core) = ops_c.core_mut() else {
                        return vec![-1, 0, 0];
                    };
                    match b
                        .borrow_mut()
                        .sprites
                        .get_or_load_asset(&mut core.ui, &name)
                    {
                        Some(t) => vec![t.handle, t.width as i32, t.height as i32],
                        None => vec![-1, 0, 0],
                    }
                })?;
                api.set("loadAssetInfo", f)?;
            }

            // rasterAtlas(chars, sizePx, bold, density, slot) -> zero-copy Uint8Array (FONT ATLAS v3)
            api.set(
                "rasterAtlas",
                make_raster_atlas_fn(ctx.clone(), Rc::clone(&bridge))?,
            )?;

            {
                let b = Rc::clone(&bridge);
                api.set(
                    "setFilterOpen",
                    Function::new(ctx.clone(), |open: bool| {
                        FILTER_OPEN.store(open, Ordering::Release);
                    })?,
                )?;
                api.set(
                    "filterPointer",
                    Function::new(ctx.clone(), move || {
                        if !FILTER_OPEN.load(Ordering::Acquire) {
                            return Vec::new();
                        }
                        let bridge = b.borrow();
                        let input = bridge.input.borrow();
                        vec![input.pointer_x, input.pointer_y]
                    })?,
                )?;
            }

            // pollEvent() -> JSON string or ""
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move || -> String {
                    b.borrow_mut().events.pop_front().unwrap_or_default()
                })?;
                api.set("pollEvent", f)?;
            }

            // playSfx(mask) -> queues bitmask (1 = MenuTick, 2 = ResearchComplete, 4 = Item4)
            {
                let f = Function::new(ctx.clone(), move |mask: u32| {
                    PENDING_SFX.fetch_or(mask, Ordering::Relaxed);
                })?;
                api.set("playSfx", f)?;
            }

            // requestOreScan() -> asks tModLoader main thread to run background whole-world ore scan
            {
                let f = Function::new(ctx.clone(), move || {
                    ORE_SCAN_REQUESTED.store(true, Ordering::Release);
                })?;
                api.set("requestOreScan", f)?;
            }

            // reloadOreScan() -> reloads `resources/data/ore_scan.json` after C# scan completes
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move || -> bool {
                    b.borrow_mut().ore_map.reload()
                })?;
                api.set("reloadOreScan", f)?;
            }

            // setPlayerPos(x, y) -> updates normalized player marker for live ore map guidance
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |x: f32, y: f32| {
                    b.borrow_mut().ore_map.set_player_pos(x, y);
                })?;
                api.set("setPlayerPos", f)?;
            }

            // loadTrackedGoals() -> JSON array string from `resources/data/tracked_goals.json`
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move || -> String {
                    let path = b
                        .borrow()
                        .resource_root
                        .join("data")
                        .join("tracked_goals.json");
                    fs::read_to_string(path).unwrap_or_else(|_| "[]".to_owned())
                })?;
                api.set("loadTrackedGoals", f)?;
            }

            // saveTrackedGoals(json) -> atomically writes `resources/data/tracked_goals.json` for C# HUD
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |json: String| {
                    let data_dir = b.borrow().resource_root.join("data");
                    if fs::create_dir_all(&data_dir).is_ok() {
                        let out = data_dir.join("tracked_goals.json");
                        let tmp = data_dir.join("tracked_goals.json.tmp");
                        if fs::write(&tmp, json.as_bytes()).is_ok()
                            && fs::rename(&tmp, &out).is_err()
                        {
                            let _ = fs::write(&out, json.as_bytes());
                            let _ = fs::remove_file(&tmp);
                        }
                    }
                })?;
                api.set("saveTrackedGoals", f)?;
            }

            // oreScanSummary() -> JSON summary of discovered ores and top fuzzy regions
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move || -> String {
                    let s = b.borrow().ore_map.summary();
                    serde_json::to_string(&s)
                        .unwrap_or_else(|_| r#"{"available":false,"ores":[]}"#.to_owned())
                })?;
                api.set("oreScanSummary", f)?;
            }

            // renderOreMapInfo(oreId, zoom?, centerX?, centerY?) -> [handle, width, height]
            {
                let b = Rc::clone(&bridge);
                let ops_c = ops_for_sprite.clone();
                let f = Function::new(
                    ctx.clone(),
                    move |ore_id: String,
                          zoom: rquickjs::function::Opt<f32>,
                          center_x: rquickjs::function::Opt<f32>,
                          center_y: rquickjs::function::Opt<f32>|
                          -> Vec<i32> {
                        let Ok(mut core) = ops_c.core_mut() else {
                            return vec![-1, 0, 0];
                        };
                        let view = MapViewport::clamped(
                            zoom.0.unwrap_or(1.0),
                            center_x.0.unwrap_or(0.5),
                            center_y.0.unwrap_or(0.5),
                        );
                        match b
                            .borrow_mut()
                            .ore_map
                            .render_texture(&mut core.ui, &ore_id, view)
                        {
                            Some((h, w, hh)) => vec![h, w as i32, hh as i32],
                            None => vec![-1, 0, 0],
                        }
                    },
                )?;
                api.set("renderOreMapInfo", f)?;
            }

            // layout_of is parent-relative. Accumulate the image's ancestors in logical
            // pixels (the raster scale only applies when painting the framebuffer).
            {
                let b = Rc::clone(&bridge);
                let ops_c = ops_for_sprite.clone();
                let f = Function::new(ctx.clone(), move |image: i32| -> Vec<f32> {
                    let input = Rc::clone(&b.borrow().input);
                    let mut inp = input.borrow_mut();
                    if image <= 0 {
                        inp.map_capture_rect = None;
                        inp.map_events.clear();
                        return Vec::new();
                    }
                    let Ok(core) = ops_c.core_mut() else {
                        return Vec::new();
                    };
                    let Some((mut x, mut y, w, h)) = core.ui.layout_of(image) else {
                        return Vec::new();
                    };
                    if w <= 0.0 || h <= 0.0 {
                        return Vec::new();
                    }
                    let mut parent = core.ui.node_parent(image);
                    while parent > 0 {
                        let Some((dx, dy, _, _)) = core.ui.layout_of(parent) else {
                            return Vec::new();
                        };
                        x += dx;
                        y += dy;
                        parent = core.ui.node_parent(parent);
                    }
                    inp.map_capture_rect = Some([x, y, w, h]);
                    let mut events = Vec::with_capacity(inp.map_events.len() * 6);
                    for [px, py, down, wheel] in inp.map_events.drain(..) {
                        events.extend([px - x, py - y, w, h, down, wheel]);
                    }
                    events
                })?;
                api.set("pollMapGesture", f)?;
            }

            ctx.globals().set("__akashic", api)?;
            Ok(())
        });

        match installed {
            Some(Ok(())) => Ok(()),
            _ => Err(RuntimeError::Guest),
        }
    }

    fn evaluate(&mut self, source: &[u8]) -> Result<(), RuntimeError> {
        let res = self.inner.evaluate(source);
        if res.is_err()
            && let Some(err) = self.inner.last_error()
        {
            set_last_error(format!("JS eval error: {err}"));
        }
        res
    }

    fn evaluate_bytecode(&mut self, bytecode: &[u8]) -> Result<(), RuntimeError> {
        let res = self.inner.evaluate_bytecode(bytecode);
        if res.is_err()
            && let Some(err) = self.inner.last_error()
        {
            set_last_error(format!("JS bytecode error: {err}"));
        }
        res
    }

    fn frame(&mut self, frame: &GuestFrame<'_>) -> Result<(), RuntimeError> {
        self.inner.frame(frame)
    }

    fn shutdown(&mut self) {
        dismiss_filter();
        self.inner.shutdown();
    }
}

/// Top-level single-threaded PocketJS engine instance (owned by dedicated worker thread).
pub(crate) struct PocketEngine {
    runtime: Runtime,
    fb: Rc<RefCell<FramebufferState>>,
    prev_raw: Vec<u8>,
    composited: Vec<u8>,
    has_composited: bool,
    input: Rc<RefCell<PendingInput>>,
    bridge: Rc<RefCell<HostBridge>>,
    backdrop_4k: Option<BookBackdrop4k>,
}

impl PocketEngine {
    pub(crate) fn new(resource_root: PathBuf, pkb_path: PathBuf) -> Result<Self, String> {
        let pkb_bytes = fs::read(&pkb_path)
            .map_err(|e| format!("failed to read pkb {}: {e}", pkb_path.display()))?;

        let mut profile = pocket_profile::profile()
            .ok_or_else(|| "missing exported pocket profile".to_owned())?;
        profile.viewport = [FRAME_W, FRAME_H];
        profile.logical_viewports = pocket_runtime::Cow::Owned(vec![[LOGICAL_W, LOGICAL_H]]);
        profile.density = RENDER_SCALE;

        let config = RuntimeConfig {
            profile_hash: pocket_profile::PROFILE_HASH,
            host_abi: pocket_profile::HOST_ABI,
            heap_limit: 96 * 1024 * 1024,
            frame_buffer_budget: (FRAME_W * FRAME_H * 4 * 2) as usize,
            profile,
        };

        let mut runtime =
            Runtime::new(config).map_err(|e| format!("Runtime::new failed: {e:?}"))?;

        let fb = Rc::new(RefCell::new(FramebufferState::new()));
        let input = Rc::new(RefCell::new(PendingInput::default()));
        let t0 = std::time::Instant::now();
        let (catalog, fonts, backdrop_4k) = thread::scope(|s| {
            let font_handle = s.spawn(RuntimeFontProvider::load_system);
            let backdrop_handle =
                s.spawn(|| BookBackdrop4k::load_embedded(FRAME_W, FRAME_H, 16 * RENDER_SCALE));
            let catalog = Catalog::load_from_resource_root(&resource_root);
            let fonts = font_handle
                .join()
                .expect("font loader thread panicked during startup");
            let backdrop_4k = backdrop_handle.join().ok().flatten();
            (catalog, fonts, backdrop_4k)
        });
        let t_load = t0.elapsed();
        let bridge = Rc::new(RefCell::new(HostBridge {
            resource_root: resource_root.clone(),
            catalog,
            fonts,
            sprites: SpriteCache::new(resource_root.clone()),
            ore_map: OreMapStore::new(resource_root),
            input: Rc::clone(&input),
            events: VecDeque::new(),
            ops: None,
        }));

        let renderer = RasterRenderer::new(RENDER_SCALE)
            .map_err(|e| format!("RasterRenderer::new failed: {e:?}"))?;
        runtime
            .set_software_renderer(renderer, RasterRenderer::new)
            .map_err(|e| format!("set_software_renderer failed: {e:?}"))?;
        runtime
            .add_display(RgbaDisplay { fb: Rc::clone(&fb) }, RendererId::SOFTWARE)
            .map_err(|e| format!("add_display failed: {e:?}"))?;
        runtime
            .add_input_source(Box::new(GameInputSource {
                pending: Rc::clone(&input),
            }))
            .map_err(|e| format!("add_input_source failed: {e:?}"))?;
        runtime
            .set_package_source(Box::new(MemPackage(pkb_bytes)))
            .map_err(|e| format!("set_package_source failed: {e:?}"))?;
        runtime
            .set_guest(Box::new(AkashicGuest::new(Rc::clone(&bridge))))
            .map_err(|e| format!("set_guest failed: {e:?}"))?;

        runtime.boot().map_err(|e| {
            let detail = last_error();
            if detail.is_empty() {
                format!("Runtime::boot failed: {e:?}")
            } else {
                format!("Runtime::boot failed: {e:?} ({detail})")
            }
        })?;
        let t_boot = t0.elapsed() - t_load;
        if std::env::var_os("AKASHIC_PROFILE").is_some() {
            eprintln!(
                "PROFILE_INIT: parallel_load(catalog+fonts)={:.1}ms, boot={:.1}ms",
                t_load.as_secs_f64() * 1000.0,
                t_boot.as_secs_f64() * 1000.0
            );
        }

        let buf_len = (FRAME_W * FRAME_H * 4) as usize;
        Ok(Self {
            runtime,
            fb,
            prev_raw: vec![0u8; buf_len],
            composited: vec![0u8; buf_len],
            has_composited: false,
            input,
            bridge,
            backdrop_4k,
        })
    }

    /// Advances one PocketJS frame and 4K-composites ONLY rows whose pixels actually changed.
    /// Returns `Some((y0, y1))` when visual output changed, or `None` on identical/idle frames.
    pub(crate) fn tick_and_composite(&mut self) -> Option<(u32, u32)> {
        let _ = self.runtime.tick();
        let (flushed_y0, flushed_y1) = {
            let mut fb = self.fb.borrow_mut();
            let pair = (fb.dirty_y0, fb.dirty_y1);
            fb.dirty_y0 = FRAME_H;
            fb.dirty_y1 = 0;
            pair
        };

        let (scan_y0, scan_y1) = if !self.has_composited {
            (0u32, FRAME_H)
        } else if flushed_y0 < flushed_y1 {
            (flushed_y0.min(FRAME_H), flushed_y1.min(FRAME_H))
        } else {
            return None;
        };

        let stride = (FRAME_W * 4) as usize;
        let fb = self.fb.borrow();
        let (chg_y0, chg_y1) = if !self.has_composited {
            self.prev_raw.copy_from_slice(&fb.pixels);
            self.has_composited = true;
            (0usize, FRAME_H as usize)
        } else {
            let mut min_y = usize::MAX;
            let mut max_y = 0usize;
            for y in (scan_y0 as usize)..(scan_y1 as usize) {
                let off = y * stride;
                let src_row = &fb.pixels[off..off + stride];
                let prev_row = &mut self.prev_raw[off..off + stride];
                if src_row != prev_row {
                    prev_row.copy_from_slice(src_row);
                    if y < min_y {
                        min_y = y;
                    }
                    max_y = y + 1;
                }
            }
            if min_y >= max_y {
                return None;
            }
            (min_y, max_y)
        };

        let start_byte = chg_y0 * stride;
        let end_byte = chg_y1 * stride;
        self.composited[start_byte..end_byte].copy_from_slice(&fb.pixels[start_byte..end_byte]);
        drop(fb);

        self.composite_rows(chg_y0, chg_y1);
        Some((chg_y0 as u32, chg_y1 as u32))
    }

    fn composite_rows(&mut self, y0: usize, y1: usize) {
        let stride = (FRAME_W * 4) as usize;
        let Some(ref bg) = self.backdrop_4k else {
            key_chroma_slice(&mut self.composited[y0 * stride..y1 * stride]);
            return;
        };

        let tab_split_y = (56 * RENDER_SCALE) as usize;
        let safe_x0 = (77 * RENDER_SCALE) as usize;
        let safe_x1 = ((LOGICAL_W - 76) * RENDER_SCALE) as usize;
        let safe_y1 = ((LOGICAL_H - 74) * RENDER_SCALE) as usize;

        // Pass 1 (y < 112): Leather cover behind bookmark tabs, 4K parchment top lip overlapping tab bottoms.
        for y in y0..y1.min(tab_split_y) {
            let off = y * stride;
            let dst_px = self.composited[off..off + stride].as_chunks_mut::<4>().0;
            let cov_px = bg.cover[off..off + stride].as_chunks::<4>().0;
            let pap_px = bg.paper[off..off + stride].as_chunks::<4>().0;
            for ((d, &c), &p) in dst_px.iter_mut().zip(cov_px).zip(pap_px) {
                if is_chroma_px(*d) {
                    *d = c;
                }
                alpha_over_premul(d, p);
            }
        }

        // Pass 2 (y >= 112): Restore authentic 4K book borders + parchment grain where canvas or matte sits.
        for y in y0.max(tab_split_y)..y1 {
            let off = y * stride;
            let dst_px = self.composited[off..off + stride].as_chunks_mut::<4>().0;
            let comb_px = bg.combined[off..off + stride].as_chunks::<4>().0;
            if y < safe_y1 {
                for (d, &b) in dst_px[..safe_x0].iter_mut().zip(&comb_px[..safe_x0]) {
                    if is_chroma_px(*d) {
                        *d = b;
                    }
                }
                for (d, &b) in dst_px[safe_x0..safe_x1]
                    .iter_mut()
                    .zip(&comb_px[safe_x0..safe_x1])
                {
                    if *d == [237, 217, 180, 255] {
                        *d = b;
                    }
                }
                for (d, &b) in dst_px[safe_x1..].iter_mut().zip(&comb_px[safe_x1..]) {
                    if is_chroma_px(*d) {
                        *d = b;
                    }
                }
            } else {
                for (d, &b) in dst_px.iter_mut().zip(comb_px) {
                    if is_chroma_px(*d) {
                        *d = b;
                    }
                }
            }
        }
    }

    pub(crate) fn copy_composited_rows(&self, dst: &mut [u8], y0: u32, y1: u32) {
        let stride = (FRAME_W * 4) as usize;
        let start = (y0 as usize * stride).min(self.composited.len());
        let end = (y1 as usize * stride)
            .min(self.composited.len())
            .min(dst.len());
        if start < end {
            dst[start..end].copy_from_slice(&self.composited[start..end]);
        }
    }

    pub(crate) fn set_mouse(&mut self, x: f32, y: f32, pressed: bool) {
        let mut inp = self.input.borrow_mut();
        // Async ticks can coalesce. Preserve both button edges and the position of each wheel.
        if inp.map_capture_rect.is_some() && (pressed || inp.pointer_pressed) {
            inp.map_events.push([x, y, f32::from(pressed), 0.0]);
        }
        inp.has_pointer = true;
        inp.pointer_x = x;
        inp.pointer_y = y;
        inp.pointer_pressed = pressed;
    }

    pub(crate) fn add_wheel(&mut self, delta_y: f32) {
        let mut inp = self.input.borrow_mut();
        let (x, y, down) = (inp.pointer_x, inp.pointer_y, f32::from(inp.pointer_pressed));
        if inp
            .map_capture_rect
            .is_some_and(|[left, top, w, h]| x >= left && x < left + w && y >= top && y < top + h)
        {
            inp.map_events.push([x, y, down, delta_y]);
        } else {
            inp.scroll_y += delta_y;
        }
    }

    pub(crate) fn push_text_commit(&mut self, text: &str) {
        self.input
            .borrow_mut()
            .text_events
            .push(TextEvent::Commit(text.to_owned()));
    }

    pub(crate) fn push_key_down(&mut self, key_code: u32) {
        let key = match key_code {
            8 => "Backspace",
            13 => "Enter",
            27 => "Escape",
            37 => "ArrowLeft",
            38 => "ArrowUp",
            39 => "ArrowRight",
            40 => "ArrowDown",
            46 => "Delete",
            _ => return,
        };
        let mut inp = self.input.borrow_mut();
        inp.text_events.push(TextEvent::Key {
            key: key.to_owned(),
            pressed: true,
            repeat: false,
        });
        inp.text_events.push(TextEvent::Key {
            key: key.to_owned(),
            pressed: false,
            repeat: false,
        });
    }

    pub(crate) fn push_game_event(&mut self, json: String) {
        let mut b = self.bridge.borrow_mut();
        if b.events.len() < 32 {
            b.events.push_back(json);
        }
    }

    pub(crate) fn set_live_sprites(&mut self, enabled: bool) {
        self.bridge.borrow_mut().sprites.set_live_game_mode(enabled);
    }

    pub(crate) fn poll_sprite_request(&mut self) -> i32 {
        let mut hb = self.bridge.borrow_mut();
        let item_type = hb.sprites.poll_request();
        PENDING_SPRITE_REQUESTS.store(hb.sprites.pending_request_count(), Ordering::Release);
        item_type
    }

    pub(crate) fn upload_live_sprite(&mut self, item_type: i32, rgba: &[u8], w: u32, h: u32) {
        let mut b = self.bridge.borrow_mut();
        if let Some(ops) = b.ops.clone()
            && let Ok(mut core) = ops.core_mut()
        {
            b.sprites
                .upload_live_item_rgba(&mut core.ui, item_type, rgba, w, h);
            SPRITE_REVISION.fetch_add(1, Ordering::Release);
        }
    }
}

enum EngineCmd {
    Tick {
        reply: mpsc::Sender<bool>,
    },
    TickAsync,
    Mouse {
        x: f32,
        y: f32,
        pressed: bool,
    },
    Wheel(f32),
    TextCommit(String),
    KeyDown(u32),
    GameEvent(String),
    SetLiveSprites(bool),
    PollSpriteRequest {
        reply: mpsc::Sender<i32>,
    },
    UploadSprite {
        item_type: i32,
        rgba: Vec<u8>,
        w: u32,
        h: u32,
    },
    Shutdown,
}

struct SharedFrame {
    rgba: Vec<u8>,
    dirty_y0: u32,
    dirty_y1: u32,
}

struct WorkerRuntime {
    tx: mpsc::Sender<EngineCmd>,
    shared_frame: Arc<Mutex<SharedFrame>>,
    join: Option<JoinHandle<()>>,
}

static WORKER: Mutex<Option<WorkerRuntime>> = Mutex::new(None);
static LAST_ERROR: Mutex<String> = Mutex::new(String::new());
// Escape comes from the game thread, even when the UI worker is between ticks.
static FILTER_OPEN: AtomicBool = AtomicBool::new(false);

pub(crate) fn dismiss_filter() -> bool {
    FILTER_OPEN.swap(false, Ordering::AcqRel)
}

static INITIALIZED: AtomicBool = AtomicBool::new(false);
static PENDING_SFX: AtomicU32 = AtomicU32::new(0);
static ORE_SCAN_REQUESTED: AtomicBool = AtomicBool::new(false);
static SPRITE_REVISION: AtomicU32 = AtomicU32::new(0);
static PENDING_SPRITE_REQUESTS: AtomicUsize = AtomicUsize::new(0);
static TICK_IN_FLIGHT: AtomicBool = AtomicBool::new(false);
static COMPLETED_FRAME_GEN: AtomicU64 = AtomicU64::new(0);
static CONSUMED_FRAME_GEN: AtomicU64 = AtomicU64::new(0);

#[inline]
fn is_chroma_px(px: [u8; 4]) -> bool {
    let min_rb = px[0].min(px[2]);
    (px[0] == 254 && px[1] == 1 && px[2] == 254)
        || (min_rb > 75 && min_rb.saturating_sub(px[1]) > 55 && px[0].abs_diff(px[2]) < 30)
}

#[inline]
fn key_chroma_slice(bytes: &mut [u8]) {
    for px in bytes.as_chunks_mut::<4>().0 {
        if is_chroma_px(*px) {
            *px = [0, 0, 0, 0];
        }
    }
}

pub(crate) fn take_pending_sfx() -> u32 {
    PENDING_SFX.swap(0, Ordering::AcqRel)
}

pub(crate) fn take_ore_scan_request() -> bool {
    ORE_SCAN_REQUESTED.swap(false, Ordering::AcqRel)
}

pub(crate) fn set_live_sprites(enabled: bool) {
    if !INITIALIZED.load(Ordering::Acquire) {
        return;
    }
    if let Some(tx) = WORKER
        .lock()
        .expect("worker mutex poisoned")
        .as_ref()
        .map(|w| w.tx.clone())
    {
        let _ = tx.send(EngineCmd::SetLiveSprites(enabled));
    }
}

pub(crate) fn poll_sprite_request() -> i32 {
    if !INITIALIZED.load(Ordering::Acquire) || PENDING_SPRITE_REQUESTS.load(Ordering::Acquire) == 0
    {
        return 0;
    }
    let tx = {
        let guard = WORKER.lock().expect("worker mutex poisoned");
        guard.as_ref().map(|w| w.tx.clone())
    };
    let Some(tx) = tx else {
        return 0;
    };
    let (reply_tx, reply_rx) = mpsc::channel();
    if tx
        .send(EngineCmd::PollSpriteRequest { reply: reply_tx })
        .is_err()
    {
        return 0;
    }
    reply_rx.recv().unwrap_or(0)
}

pub(crate) fn upload_live_sprite(item_type: i32, rgba: Vec<u8>, w: u32, h: u32) {
    if !INITIALIZED.load(Ordering::Acquire) {
        return;
    }
    if let Some(tx) = WORKER
        .lock()
        .expect("worker mutex poisoned")
        .as_ref()
        .map(|w| w.tx.clone())
    {
        let _ = tx.send(EngineCmd::UploadSprite {
            item_type,
            rgba,
            w,
            h,
        });
    }
}

pub(crate) fn set_last_error(msg: String) {
    if let Ok(mut g) = LAST_ERROR.lock() {
        *g = msg;
    }
}

pub(crate) fn last_error() -> String {
    LAST_ERROR.lock().map(|g| g.clone()).unwrap_or_default()
}

/// Spawns the PocketJS engine on a dedicated 8MB-stack thread (safe from Windows 1MB main threads).
pub(crate) fn init_on_current_thread(
    resource_root: PathBuf,
    pkb_path: PathBuf,
) -> Result<(), String> {
    let mut guard = WORKER.lock().expect("worker mutex poisoned");
    if guard.is_some() {
        return Ok(());
    }

    let (cmd_tx, cmd_rx) = mpsc::channel::<EngineCmd>();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let shared_frame = Arc::new(Mutex::new(SharedFrame {
        rgba: vec![0u8; (FRAME_W * FRAME_H * 4) as usize],
        dirty_y0: 0,
        dirty_y1: FRAME_H,
    }));
    let frame_for_worker = Arc::clone(&shared_frame);

    let join = thread::Builder::new()
        .name("AkashicGrimoire-runtime".to_owned())
        .stack_size(8 * 1024 * 1024)
        .spawn(move || {
            let mut eng = match PocketEngine::new(resource_root, pkb_path) {
                Ok(mut e) => {
                    // Warm up book textures, initial CJK font atlases, and initial sprites
                    // off the game thread so the very first F6 open renders instantaneously.
                    for _ in 0..8 {
                        let _ = e.tick_and_composite();
                    }
                    if let Ok(mut sf) = frame_for_worker.lock() {
                        e.copy_composited_rows(&mut sf.rgba, 0, FRAME_H);
                        sf.dirty_y0 = 0;
                        sf.dirty_y1 = FRAME_H;
                        COMPLETED_FRAME_GEN.fetch_add(1, Ordering::Release);
                    }
                    let _ = ready_tx.send(Ok(()));
                    e
                }
                Err(err) => {
                    let _ = ready_tx.send(Err(err));
                    return;
                }
            };

            let publish_dirty = |eng: &PocketEngine, y0: u32, y1: u32| {
                if let Ok(mut sf) = frame_for_worker.lock() {
                    eng.copy_composited_rows(&mut sf.rgba, y0, y1);
                    sf.dirty_y0 = sf.dirty_y0.min(y0);
                    sf.dirty_y1 = sf.dirty_y1.max(y1);
                    COMPLETED_FRAME_GEN.fetch_add(1, Ordering::Release);
                }
            };

            while let Ok(cmd) = cmd_rx.recv() {
                match cmd {
                    EngineCmd::Tick { reply } => {
                        let changed = if let Some((y0, y1)) = eng.tick_and_composite() {
                            publish_dirty(&eng, y0, y1);
                            true
                        } else {
                            false
                        };
                        let _ = reply.send(changed);
                    }
                    EngineCmd::TickAsync => {
                        if let Some((y0, y1)) = eng.tick_and_composite() {
                            publish_dirty(&eng, y0, y1);
                        }
                        TICK_IN_FLIGHT.store(false, Ordering::Release);
                    }
                    EngineCmd::Mouse { x, y, pressed } => eng.set_mouse(x, y, pressed),
                    EngineCmd::Wheel(dy) => eng.add_wheel(dy),
                    EngineCmd::TextCommit(s) => eng.push_text_commit(&s),
                    EngineCmd::KeyDown(k) => eng.push_key_down(k),
                    EngineCmd::GameEvent(ev) => eng.push_game_event(ev),
                    EngineCmd::SetLiveSprites(on) => eng.set_live_sprites(on),
                    EngineCmd::PollSpriteRequest { reply } => {
                        let _ = reply.send(eng.poll_sprite_request());
                    }
                    EngineCmd::UploadSprite {
                        item_type,
                        rgba,
                        w,
                        h,
                    } => eng.upload_live_sprite(item_type, &rgba, w, h),
                    EngineCmd::Shutdown => break,
                }
            }
        })
        .map_err(|e| format!("failed to spawn AkashicGrimoire-runtime thread: {e}"))?;

    match ready_rx.recv() {
        Ok(Ok(())) => {
            *guard = Some(WorkerRuntime {
                tx: cmd_tx,
                shared_frame,
                join: Some(join),
            });
            INITIALIZED.store(true, Ordering::Release);
            Ok(())
        }
        Ok(Err(err)) => {
            let _ = join.join();
            Err(err)
        }
        Err(_) => {
            let _ = join.join();
            Err("AkashicGrimoire-runtime thread exited during boot".to_owned())
        }
    }
}

pub(crate) fn tick_frame() -> bool {
    if !INITIALIZED.load(Ordering::Acquire) {
        return false;
    }
    let tx = {
        let guard = WORKER.lock().expect("worker mutex poisoned");
        guard.as_ref().map(|w| w.tx.clone())
    };
    let Some(tx) = tx else {
        return false;
    };
    let (reply_tx, reply_rx) = mpsc::channel();
    if tx.send(EngineCmd::Tick { reply: reply_tx }).is_err() {
        return false;
    }
    reply_rx.recv().unwrap_or(false)
}

/// Non-blocking async tick for Terraria's 60Hz render thread: queues a background PocketJS frame
/// if none is in flight, and immediately reports whether a newer composited frame is ready.
pub(crate) fn tick_frame_async() -> bool {
    if !INITIALIZED.load(Ordering::Acquire) {
        return false;
    }
    if TICK_IN_FLIGHT
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_ok()
    {
        let sent = WORKER
            .lock()
            .ok()
            .and_then(|g| g.as_ref().map(|w| w.tx.send(EngineCmd::TickAsync).is_ok()))
            .unwrap_or(false);
        if !sent {
            TICK_IN_FLIGHT.store(false, Ordering::Release);
        }
    }
    COMPLETED_FRAME_GEN.load(Ordering::Acquire) > CONSUMED_FRAME_GEN.load(Ordering::Acquire)
}

pub(crate) fn copy_latest_rgba(dst: &mut [u8]) -> usize {
    if !INITIALIZED.load(Ordering::Acquire) {
        return 0;
    }
    let sf = {
        let guard = WORKER.lock().expect("worker mutex poisoned");
        guard.as_ref().map(|w| Arc::clone(&w.shared_frame))
    };
    let Some(sf) = sf else {
        return 0;
    };
    let Ok(mut guard) = sf.lock() else {
        return 0;
    };
    let n = dst.len().min(guard.rgba.len());
    dst[..n].copy_from_slice(&guard.rgba[..n]);
    guard.dirty_y0 = FRAME_H;
    guard.dirty_y1 = 0;
    CONSUMED_FRAME_GEN.store(
        COMPLETED_FRAME_GEN.load(Ordering::Acquire),
        Ordering::Release,
    );
    n
}

/// Copies ONLY the changed horizontal row band `[y0, y1)` into `dst` (at matching byte offsets)
/// so C# can call `Texture2D.SetData` on the minimal dirty rectangle instead of uploading 13.1 MB.
pub(crate) fn copy_dirty_rgba(dst: &mut [u8], force_full: bool) -> (u32, u32) {
    if !INITIALIZED.load(Ordering::Acquire) {
        return (0, 0);
    }
    let sf = {
        let guard = WORKER.lock().expect("worker mutex poisoned");
        guard.as_ref().map(|w| Arc::clone(&w.shared_frame))
    };
    let Some(sf) = sf else {
        return (0, 0);
    };
    let Ok(mut guard) = sf.lock() else {
        return (0, 0);
    };

    let (y0, y1) = if force_full {
        (0, FRAME_H)
    } else if guard.dirty_y0 < guard.dirty_y1 {
        (guard.dirty_y0, guard.dirty_y1)
    } else {
        CONSUMED_FRAME_GEN.store(
            COMPLETED_FRAME_GEN.load(Ordering::Acquire),
            Ordering::Release,
        );
        return (0, 0);
    };

    let stride = (FRAME_W * 4) as usize;
    let start = (y0 as usize * stride).min(guard.rgba.len());
    let end = (y1 as usize * stride).min(guard.rgba.len()).min(dst.len());
    if start < end {
        dst[start..end].copy_from_slice(&guard.rgba[start..end]);
    }
    guard.dirty_y0 = FRAME_H;
    guard.dirty_y1 = 0;
    CONSUMED_FRAME_GEN.store(
        COMPLETED_FRAME_GEN.load(Ordering::Acquire),
        Ordering::Release,
    );
    (y0, y1)
}

pub(crate) fn send_mouse(x: f32, y: f32, pressed: bool) {
    send_cmd(EngineCmd::Mouse { x, y, pressed });
}

pub(crate) fn send_wheel(delta_y: f32) {
    send_cmd(EngineCmd::Wheel(delta_y));
}

pub(crate) fn send_text_commit(s: String) {
    send_cmd(EngineCmd::TextCommit(s));
}

pub(crate) fn send_key_down(key_code: u32) {
    send_cmd(EngineCmd::KeyDown(key_code));
}

pub(crate) fn send_game_event(json: String) {
    send_cmd(EngineCmd::GameEvent(json));
}

fn send_cmd(cmd: EngineCmd) {
    if !INITIALIZED.load(Ordering::Acquire) {
        return;
    }
    if let Ok(guard) = WORKER.lock()
        && let Some(w) = guard.as_ref()
    {
        let _ = w.tx.send(cmd);
    }
}

pub(crate) fn shutdown_on_current_thread() {
    INITIALIZED.store(false, Ordering::Release);
    let worker = {
        let mut guard = WORKER.lock().expect("worker mutex poisoned");
        guard.take()
    };
    if let Some(mut w) = worker {
        let _ = w.tx.send(EngineCmd::Shutdown);
        if let Some(join) = w.join.take() {
            let _ = join.join();
        }
    }
}
