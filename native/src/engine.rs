//! PocketJS runtime host: drives `pocket-runtime`, `pocket-guest-rquickjs`, and `pocket-raster`
//! into an RGBA8888 CPU framebuffer suitable for direct FNA `Texture2D.SetData()` upload.

use std::{
    cell::RefCell,
    collections::{BTreeSet, HashSet, VecDeque},
    fs,
    path::{Path, PathBuf},
    ptr::NonNull,
    rc::Rc,
    sync::{
        Arc, Mutex, PoisonError,
        atomic::{AtomicBool, AtomicI32, AtomicU32, AtomicU64, Ordering},
        mpsc::{self, RecvTimeoutError},
    },
    thread::{self, JoinHandle},
    time::{Duration, Instant},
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
    diag::{self, Level},
    font::{GlyphTable, RuntimeFontProvider},
    monsters::Monsters,
    ore_map::{MapViewport, OreMapStore, icon_slot},
    pocket_profile,
    sprites::{BookBackdrop4k, SpriteCache, alpha_over_premul},
};

pub(crate) const LOGICAL_W: u32 = 1080;
pub(crate) const LOGICAL_H: u32 = 760;
pub(crate) const RENDER_SCALE: u32 = 2;
pub(crate) const FRAME_W: u32 = LOGICAL_W * RENDER_SCALE;
pub(crate) const FRAME_H: u32 = LOGICAL_H * RENDER_SCALE;

/// Shared RGBA8888 framebuffer owned by Rust and read by C# FNA `Texture2D.SetData`.
pub(crate) struct FramebufferState {
    pub pixels: Vec<u8>,
    /// Areas drawn since the last composite. Kept apart: two small changes in opposite
    /// corners must not cost as much as the whole book.
    pub dirty: Vec<Area>,
}

/// Pixels `x0..x1` by `y0..y1` of the framebuffer.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Area {
    pub x0: usize,
    pub y0: usize,
    pub x1: usize,
    pub y1: usize,
}

impl Area {
    const NONE: Self = Self {
        x0: usize::MAX,
        y0: usize::MAX,
        x1: 0,
        y1: 0,
    };
    const ALL: Self = Self {
        x0: 0,
        y0: 0,
        x1: FRAME_W as usize,
        y1: FRAME_H as usize,
    };

    fn is_empty(self) -> bool {
        self.x0 >= self.x1 || self.y0 >= self.y1
    }

    fn contains(self, other: Self) -> bool {
        self.x0 <= other.x0 && self.y0 <= other.y0 && self.x1 >= other.x1 && self.y1 >= other.y1
    }

    fn union(self, other: Self) -> Self {
        Self {
            x0: self.x0.min(other.x0),
            y0: self.y0.min(other.y0),
            x1: self.x1.max(other.x1),
            y1: self.y1.max(other.y1),
        }
    }

    /// Byte range of each row inside a full-size RGBA buffer.
    fn rows(self) -> impl Iterator<Item = std::ops::Range<usize>> {
        let stride = FRAME_W as usize * 4;
        (self.y0..self.y1).map(move |y| y * stride + self.x0 * 4..y * stride + self.x1 * 4)
    }
}

impl FramebufferState {
    fn new() -> Self {
        Self {
            pixels: vec![0u8; (FRAME_W * FRAME_H * 4) as usize],
            dirty: vec![Area::ALL],
        }
    }
}

/// Rows at the top where the bookmark tabs stick out of the paper.
const TAB_ROWS: u32 = 56 * RENDER_SCALE;
/// Held modifiers, added to a key code by the mod.
const KEY_CONTROL: u32 = 0x100;
const KEY_SHIFT: u32 = 0x200;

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
    monsters: Monsters,
    fonts: RuntimeFontProvider,
    glyphs: Vec<GlyphTable>,
    sprites: SpriteCache,
    ore_map: OreMapStore,
    input: Rc<RefCell<PendingInput>>,
    events: VecDeque<String>,
    ops: Option<OpContext>,
    /// The script's runtime, while it lives: for the engine's own collections
    script: Option<NonNull<rquickjs::qjs::JSRuntime>>,
    /// The script still has parts of pages to build
    pending: bool,
    /// The book is closed: nobody waits for this frame
    unseen: bool,
    /// The characters outside ASCII that the script itself names, each once
    script_chars: String,
}

impl HostBridge {
    /// The next message from the game. A new ore scan is announced once it has been read, and
    /// holds back what came after it: those changes belong on top.
    fn next_event(&mut self) -> Option<String> {
        let scanned = self
            .events
            .front()
            .is_some_and(|event| event.contains("\"ore_scan_ready\""));
        if scanned && !self.ore_map.prepare() {
            return None;
        }
        self.events.pop_front()
    }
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
        let mut display = DisplayDescriptor::new(
            DisplayRole::Primary,
            FRAME_W,
            FRAME_H,
            PixelFormat::Rgba8888,
            (FRAME_W * 4) as usize,
            TargetOwnership::CpuVisible,
        );
        // The one buffer keeps its pixels, so only what changed is drawn again.
        display.partial_refresh = true;
        // Scrolled content is copied to its new place. Without this the renderer cannot
        // relate the two frames and draws the whole book again.
        display.device_frame_storage = true;
        display.retained_move = true;
        display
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
                let area = Area {
                    x0: r.x as usize,
                    y0: r.y as usize,
                    x1: (r.x.saturating_add(r.width)).min(FRAME_W) as usize,
                    y1: (r.y.saturating_add(r.height)).min(FRAME_H) as usize,
                };
                if !area.is_empty() {
                    fb.dirty.push(area);
                }
            }
        }
        Ok(())
    }

    fn move_pixels(&mut self, destination: Rect, dx: i32, dy: i32) -> Result<(), DisplayError> {
        let area = Area {
            x0: destination.x as usize,
            y0: destination.y as usize,
            x1: (destination.x + destination.width) as usize,
            y1: (destination.y + destination.height) as usize,
        };
        let inside = |start: usize, end: usize, by: i32, limit: u32| {
            let from = start as i64 - i64::from(by);
            from >= 0 && end as i64 - i64::from(by) <= i64::from(limit) && end <= limit as usize
        };
        if !inside(area.x0, area.x1, dx, FRAME_W) || !inside(area.y0, area.y1, dy, FRAME_H) {
            return Err(DisplayError::Unsupported);
        }
        let mut fb = self.fb.borrow_mut();
        let shift = (dy as isize * FRAME_W as isize + dx as isize) * 4;
        let mut copy = |row: std::ops::Range<usize>| {
            let from = row.start.wrapping_add_signed(-shift);
            fb.pixels.copy_within(from..from + row.len(), row.start);
        };
        // Moving down reads rows above: start at the bottom so none is overwritten first.
        if dy > 0 {
            area.rows()
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .for_each(&mut copy);
        } else {
            area.rows().for_each(&mut copy);
        }
        fb.dirty.push(area);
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

/// What the script may allocate. All pages kept built take about 65 MB.
const HEAP_LIMIT: usize = 160 * 1024 * 1024;

/// QuickJS collects cycles in one pause that grows with the live heap: 100 ms with every page
/// built, and by default each time the heap has grown by half. Reference counts free nearly all
/// garbage without it, so the engine collects while nobody would notice, and QuickJS on its own
/// only past this size. The guest keeps the threshold below three quarters of [`HEAP_LIMIT`].
const COLLECT_AT: usize = 112 * 1024 * 1024;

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

fn to_json(value: &impl serde::Serialize) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "null".to_owned())
}

fn make_glyphs_fn<'js>(
    ctx: rquickjs::Ctx<'js>,
    bridge: Rc<RefCell<HostBridge>>,
) -> rquickjs::Result<Function<'js>> {
    Function::new(
        ctx,
        move |ctx: rquickjs::Ctx<'js>, slot: u8, size: u8, bold: bool, chars: String| {
            let mut bridge = bridge.borrow_mut();
            let HostBridge { fonts, glyphs, .. } = &mut *bridge;
            let at = glyphs.iter().position(|table| table.is_for(slot));
            let at = at.unwrap_or_else(|| {
                glyphs.push(GlyphTable::new(slot, size, bold));
                glyphs.len() - 1
            });
            rquickjs::TypedArray::new(ctx, glyphs[at].advances(&chars, fonts))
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
                rquickjs::qjs::JS_SetGCThreshold(rt, COLLECT_AT as _);
                bridge.borrow_mut().script = NonNull::new(rt);
            }

            // The framework reports script errors on the console, which the game does not have.
            let console = rquickjs::Object::new(ctx.clone())?;
            for (name, level) in [
                ("log", Level::Info),
                ("info", Level::Info),
                ("debug", Level::Info),
                ("warn", Level::Warn),
                ("error", Level::Error),
            ] {
                let write = move |parts: rquickjs::function::Rest<rquickjs::Coerced<String>>| {
                    let line = parts.0.into_iter().map(|part| part.0).collect::<Vec<_>>();
                    let line = line.join(" ");
                    eprintln!("{line}");
                    diag::log(level, &line);
                };
                console.set(name, Function::new(ctx.clone(), write)?)?;
            }
            ctx.globals().set("console", console)?;

            let api = rquickjs::Object::new(ctx.clone())?;

            // setPage(name) -> names the open page in the log
            api.set("setPage", Function::new(ctx.clone(), diag::set_page)?)?;

            // setTyping(typing): a text box has the keyboard
            let typing = |on: bool| TYPING.store(on, Ordering::Release);
            api.set("setTyping", Function::new(ctx.clone(), typing)?)?;

            // setPending(pending): more frames would build more of the pages
            // unseen() -> bool: the book is closed during this frame
            {
                let b = Rc::clone(&bridge);
                let set = move |pending: bool| b.borrow_mut().pending = pending;
                api.set("setPending", Function::new(ctx.clone(), set)?)?;
                let b = Rc::clone(&bridge);
                let unseen = move || b.borrow().unseen;
                api.set("unseen", Function::new(ctx.clone(), unseen)?)?;
            }

            // search(query, mods, category, offset, limit, classFilter?, changedBy?) -> JSON string
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(
                    ctx.clone(),
                    move |query: String,
                          mods: Vec<String>,
                          category: String,
                          offset: u32,
                          limit: u32,
                          class_filter: rquickjs::function::Opt<String>,
                          changed_by: rquickjs::function::Opt<Vec<String>>|
                          -> String {
                        let cls = class_filter.0.as_deref().unwrap_or("all");
                        let res = b.borrow().catalog.search(
                            &query,
                            &mods,
                            changed_by.0.as_deref().unwrap_or_default(),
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

            // itemMods(), changingMods(), monsterMods() -> JSON [{id, count}]; installedMods() -> [{id, name, version, about}]
            {
                let b = Rc::clone(&bridge);
                let changing = move || to_json(&b.borrow().catalog.changing_mods());
                api.set("changingMods", Function::new(ctx.clone(), changing)?)?;
                let b = Rc::clone(&bridge);
                let items = move || to_json(&b.borrow().catalog.mods());
                api.set("itemMods", Function::new(ctx.clone(), items)?)?;
                let b = Rc::clone(&bridge);
                let monsters = move || to_json(&b.borrow().monsters.mods());
                api.set("monsterMods", Function::new(ctx.clone(), monsters)?)?;
                let b = Rc::clone(&bridge);
                let installed = move || to_json(&b.borrow().monsters.installed());
                api.set("installedMods", Function::new(ctx.clone(), installed)?)?;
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

            // lookup(name) -> [itemId, itemType] for an exact display name, or []
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |name: String| -> Vec<String> {
                    b.borrow()
                        .catalog
                        .exact(&name)
                        .map_or_else(Vec::new, |item| {
                            vec![item.id.clone(), item.item_type.to_string()]
                        })
                })?;
                api.set("lookup", f)?;
            }

            // namesIn(text) -> flat [start, length] pairs of every item name in it
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |text: String| -> Vec<u32> {
                    b.borrow().catalog.names_in(&text)
                })?;
                api.set("namesIn", f)?;
            }

            // upgrades(id) -> JSON list of the items crafted directly from it
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |id: String| -> String {
                    serde_json::to_string(&b.borrow().catalog.upgrades(&id))
                        .unwrap_or_else(|_| "[]".to_owned())
                })?;
                api.set("upgrades", f)?;
            }

            // pickaxes(oreNames) -> JSON list of pickaxes and the ores their recipes need
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |ores: Vec<String>| -> String {
                    serde_json::to_string(&b.borrow().catalog.pickaxes(&ores))
                        .unwrap_or_else(|_| "[]".to_owned())
                })?;
                api.set("pickaxes", f)?;
            }

            // scriptChars() -> the characters outside ASCII in the script's own texts
            {
                let b = Rc::clone(&bridge);
                let f = move || b.borrow().script_chars.clone();
                api.set("scriptChars", Function::new(ctx.clone(), f)?)?;
            }

            // topGlyphChars(limit) -> most frequent CJK chars across catalog for one-shot glyph warming
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |limit: u32| -> String {
                    let b = b.borrow();
                    let mut chars = b.catalog.top_cjk_chars(limit as usize);
                    let mut seen: HashSet<char> = chars.chars().collect();
                    let more = b.monsters.name_chars();
                    chars.extend(more.filter(|ch| !ch.is_ascii() && seen.insert(*ch)));
                    chars
                })?;
                api.set("topGlyphChars", f)?;
            }

            // monsterSearch(query, mods, kind, limit), monster(id), droppers(itemType) -> JSON
            {
                let b = Rc::clone(&bridge);
                let search =
                    move |query: String, mods: Vec<String>, kind: String, limit: u32| -> String {
                        let b = b.borrow();
                        to_json(&b.monsters.search(&query, &mods, &kind, limit as usize))
                    };
                api.set("monsterSearch", Function::new(ctx.clone(), search)?)?;
                let b = Rc::clone(&bridge);
                let detail = move |id: String| -> String {
                    let b = b.borrow();
                    to_json(&b.monsters.detail(&id, &b.catalog))
                };
                api.set("monster", Function::new(ctx.clone(), detail)?)?;
                let b = Rc::clone(&bridge);
                let droppers =
                    move |item: i32| -> String { to_json(&b.borrow().monsters.droppers(item)) };
                api.set("droppers", Function::new(ctx.clone(), droppers)?)?;
            }

            // townNpcs(), townGoods(npcType) -> JSON
            {
                let b = Rc::clone(&bridge);
                let towns = move || to_json(&b.borrow().monsters.towns());
                api.set("townNpcs", Function::new(ctx.clone(), towns)?)?;
                let b = Rc::clone(&bridge);
                let goods = move |npc: i32| -> String {
                    let b = b.borrow();
                    to_json(&b.monsters.offers(npc, &b.catalog))
                };
                api.set("townGoods", Function::new(ctx.clone(), goods)?)?;
            }

            // monsterNamed(name) -> JSON for an exact display name; monstersIn(text) like namesIn
            {
                let b = Rc::clone(&bridge);
                let named =
                    move |name: String| -> String { to_json(&b.borrow().monsters.exact(&name)) };
                api.set("monsterNamed", Function::new(ctx.clone(), named)?)?;
                let b = Rc::clone(&bridge);
                let of_boss =
                    move |id: String| -> String { to_json(&b.borrow().monsters.of_boss(&id)) };
                api.set("monsterOfBoss", Function::new(ctx.clone(), of_boss)?)?;
                let b = Rc::clone(&bridge);
                let within =
                    move |text: String| -> Vec<u32> { b.borrow().monsters.names_in(&text) };
                api.set("monstersIn", Function::new(ctx.clone(), within)?)?;
            }

            {
                let b = Rc::clone(&bridge);
                api.set(
                    "bindSprite",
                    Function::new(ctx.clone(), move |image: i32, key: i32, fallback: i32| {
                        b.borrow_mut().sprites.bind(image, key, fallback);
                    })?,
                )?;
            }

            // glyphs(slot, sizePx, bold, chars) -> the advance of each character, drawn if it is new
            api.set("glyphs", make_glyphs_fn(ctx.clone(), Rc::clone(&bridge))?)?;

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
                    b.borrow_mut().next_event().unwrap_or_default()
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

            // requestCraft(itemType) -> asks the game to craft it once with a recipe available right now
            {
                let f = Function::new(ctx.clone(), move |item_type: i32| {
                    CRAFT_REQUESTED.store(item_type, Ordering::Release);
                })?;
                api.set("requestCraft", f)?;
            }

            // watchItem(itemType) -> the game keeps sending this item's description, 0 stops it
            {
                let f = Function::new(ctx.clone(), move |item_type: i32| {
                    WATCHED_ITEM.store(item_type, Ordering::Release);
                })?;
                api.set("watchItem", f)?;
            }

            // reloadOreScan() -> reloads `resources/data/ore_scan.json` after C# scan completes
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move || -> bool {
                    b.borrow_mut().ore_map.reload()
                })?;
                api.set("reloadOreScan", f)?;
            }

            // updateOres(json) -> replaces the tiles of the ores that changed since the scan file
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |json: String| -> bool {
                    b.borrow_mut().ore_map.update_ores(&json)
                })?;
                api.set("updateOres", f)?;
            }

            // setPlayerPos(x, y) -> updates normalized player marker for live ore map guidance
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |x: f32, y: f32| {
                    b.borrow_mut().ore_map.set_player_pos(x, y);
                })?;
                api.set("setPlayerPos", f)?;
            }

            // setMapMarks(json) -> players, their goals and the reader's bed; true when the map changed
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |json: String| -> bool {
                    b.borrow_mut().ore_map.set_marks(&json)
                })?;
                api.set("setMapMarks", f)?;
            }

            // readSave(name) -> text of `resources/data/{name}.json`, or ""
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |name: String| -> String {
                    save_path(&b.borrow().resource_root, &name)
                        .and_then(|path| fs::read_to_string(path).ok())
                        .unwrap_or_default()
                })?;
                api.set("readSave", f)?;
            }

            // writeSave(name, json) -> atomically replaces that file; the HUD reads the goals from it
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |name: String, json: String| {
                    if let Some(path) = save_path(&b.borrow().resource_root, &name) {
                        write_save(&path, &json);
                    }
                })?;
                api.set("writeSave", f)?;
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

            {
                let b = Rc::clone(&bridge);
                api.set(
                    "oreHoverLabel",
                    Function::new(ctx.clone(), move || {
                        let bridge = b.borrow();
                        let input = bridge.input.borrow();
                        let [x, y, w, h] = input.map_capture_rect?;
                        let u = (input.pointer_x - x) / w;
                        let v = (input.pointer_y - y) / h;
                        if !(0.0..1.0).contains(&u) || !(0.0..1.0).contains(&v) {
                            return None;
                        }
                        bridge.ore_map.hover_label(u, v)
                    })?,
                )?;
            }

            // pickOre(u, v) -> [x, y] of the block at a fraction of the map window, or empty
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |u: f32, v: f32| -> Vec<u32> {
                    let tile = b.borrow().ore_map.pick(u, v);
                    tile.map_or_else(Vec::new, |(x, y)| vec![x, y])
                })?;
                api.set("pickOre", f)?;
            }

            // biomeAt(u, v) -> id of the biome at a fraction of the map window
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(ctx.clone(), move |u: f32, v: f32| {
                    b.borrow().ore_map.biome_at(u, v)
                })?;
                api.set("biomeAt", f)?;
            }

            // oreBlock(oreId, x, y) -> JSON of that block or what is left of its vein
            {
                let b = Rc::clone(&bridge);
                let f = Function::new(
                    ctx.clone(),
                    move |ore_id: String, x: u32, y: u32| -> Option<String> {
                        let block = b.borrow().ore_map.block(&ore_id, x, y)?;
                        serde_json::to_string(&block).ok()
                    },
                )?;
                api.set("oreBlock", f)?;
            }

            // renderOreMapInfo(oreId, zoom?, centerX?, centerY?, wide?, focus?) -> six texture handles in row order
            {
                let b = Rc::clone(&bridge);
                let ops_c = ops_for_sprite.clone();
                let f = Function::new(
                    ctx.clone(),
                    move |ore_id: String,
                          zoom: rquickjs::function::Opt<f32>,
                          center_x: rquickjs::function::Opt<f32>,
                          center_y: rquickjs::function::Opt<f32>,
                          wide: rquickjs::function::Opt<f32>,
                          focus: rquickjs::function::Opt<Vec<u32>>|
                          -> Vec<i32> {
                        let Ok(mut core) = ops_c.core_mut() else {
                            return Vec::new();
                        };
                        let view = MapViewport::clamped(
                            zoom.0.unwrap_or(1.0),
                            center_x.0.unwrap_or(0.5),
                            center_y.0.unwrap_or(0.5),
                            wide.0.unwrap_or(1.0),
                        );
                        let focus = match focus.0.as_deref() {
                            Some(&[x, y]) => Some((x, y)),
                            _ => None,
                        };
                        match b.borrow_mut().ore_map.render_texture(
                            &mut core.ui,
                            &ore_id,
                            view,
                            focus,
                        ) {
                            Some(tiles) => tiles.to_vec(),
                            None => Vec::new(),
                        }
                    },
                )?;
                api.set("renderOreMapInfo", f)?;
            }

            // Use the first tile origin and full canvas extent, excluding the stretched parent border.
            // Accumulate ancestors in logical
            // pixels (the raster scale only applies when painting the framebuffer).
            {
                let b = Rc::clone(&bridge);
                let ops_c = ops_for_sprite.clone();
                let f =
                    Function::new(ctx.clone(), move |image: i32, w: f32, h: f32| -> Vec<f32> {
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
                        let Some((mut x, mut y, _, _)) = core.ui.layout_of(image) else {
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
        // Every text the pages are written with is in here
        self.bridge.borrow_mut().script_chars = String::from_utf8_lossy(source)
            .chars()
            .filter(|ch| !ch.is_ascii())
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect();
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
        let res = self.inner.frame(frame);
        if res.is_err() {
            // The runtime does not run again after this: the book stays open but is dead.
            let err = self.inner.last_error().unwrap_or("unknown");
            diag::log(Level::Error, &format!("界面脚本出错，界面已停止：{err}"));
        }
        res
    }

    fn shutdown(&mut self) {
        dismiss_filter();
        self.bridge.borrow_mut().script = None;
        self.inner.shutdown();
    }
}

/// Top-level single-threaded PocketJS engine instance (owned by dedicated worker thread).
pub(crate) struct PocketEngine {
    runtime: Runtime,
    fb: Rc<RefCell<FramebufferState>>,
    /// What the game shows. The page is composed straight into it, so there is no other copy.
    frame: Arc<Mutex<SharedFrame>>,
    /// One composed row, before it is compared with the one on show.
    row: Vec<u8>,
    input: Rc<RefCell<PendingInput>>,
    bridge: Rc<RefCell<HostBridge>>,
    backdrop_4k: Option<BookBackdrop4k>,
}

impl PocketEngine {
    pub(crate) fn new(
        resource_root: PathBuf,
        pkb_path: PathBuf,
        frame: Arc<Mutex<SharedFrame>>,
    ) -> Result<Self, String> {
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
            heap_limit: HEAP_LIMIT,
            frame_buffer_budget: (FRAME_W * FRAME_H * 4 * 2) as usize,
            profile,
        };

        let mut runtime =
            Runtime::new(config).map_err(|e| format!("Runtime::new failed: {e:?}"))?;

        let fb = Rc::new(RefCell::new(FramebufferState::new()));
        let input = Rc::new(RefCell::new(PendingInput::default()));
        let t0 = Instant::now();
        let (catalog, monsters, fonts, backdrop_4k) = thread::scope(|s| {
            let font_handle = s.spawn(RuntimeFontProvider::load_system);
            let backdrop_handle = s.spawn(|| {
                BookBackdrop4k::load_embedded(FRAME_W, FRAME_H, 16 * RENDER_SCALE, TAB_ROWS)
            });
            let monsters_handle = s.spawn(|| Monsters::load_from_resource_root(&resource_root));
            let catalog = Catalog::load_from_resource_root(&resource_root);
            let fonts = font_handle
                .join()
                .expect("font loader thread panicked during startup");
            let backdrop_4k = backdrop_handle.join().ok().flatten();
            let monsters = monsters_handle
                .join()
                .expect("monster loader thread panicked during startup");
            (catalog, monsters, fonts, backdrop_4k)
        });
        let t_load = t0.elapsed();
        let bridge = Rc::new(RefCell::new(HostBridge {
            resource_root: resource_root.clone(),
            catalog,
            monsters,
            fonts,
            glyphs: Vec::new(),
            sprites: SpriteCache::new(),
            ore_map: OreMapStore::new(resource_root),
            input: Rc::clone(&input),
            events: VecDeque::new(),
            ops: None,
            script: None,
            pending: false,
            unseen: false,
            script_chars: String::new(),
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
        diag::log(
            Level::Info,
            &format!(
                "引擎启动：读取资料和字体 {:.0} ms，启动界面 {:.0} ms",
                t_load.as_secs_f64() * 1000.0,
                t_boot.as_secs_f64() * 1000.0
            ),
        );

        Ok(Self {
            runtime,
            fb,
            frame,
            row: vec![0u8; FRAME_W as usize * 4],
            input,
            bridge,
            backdrop_4k,
        })
    }

    /// Advances one PocketJS frame and 4K-composites ONLY the pixels that actually changed.
    /// Returns the changed area, or `None` on identical/idle frames.
    pub(crate) fn tick_and_composite(&mut self, doing: &str) -> Option<Area> {
        diag::tick_started();
        let start = Instant::now();
        let mut result = self.runtime.advance();
        self.load_new_glyphs();
        let script = start.elapsed();
        if result.is_ok() {
            result = self.runtime.present();
        }
        if let Err(error) = result {
            diag::log(Level::Warn, &format!("界面没有更新：{error:?}"));
        }
        let drawn = start.elapsed();
        let changed = self.composite_drawn();
        let pixels = changed.map_or(0, |area| (area.x1 - area.x0) * (area.y1 - area.y0));
        let parts = [script, drawn - script, start.elapsed() - drawn];
        diag::tick_done(parts, pixels, doing);
        changed
    }

    /// Hands the glyphs that the script's texts brought in to the renderer, which reads them in place.
    fn load_new_glyphs(&mut self) {
        let mut bridge = self.bridge.borrow_mut();
        let Some(ops) = bridge.ops.clone() else {
            return;
        };
        for table in &mut bridge.glyphs {
            if let Some(atlas) = table.take_atlas()
                && let Ok(mut core) = ops.core_mut()
            {
                let all = 0..atlas.len();
                core.load_font_atlas_shared(atlas, all);
            }
        }
    }

    pub(crate) fn has_pending_work(&self) -> bool {
        let bridge = self.bridge.borrow();
        bridge.pending || !bridge.events.is_empty()
    }

    /// A frame while the book is closed, which may take longer: it builds pages and takes in news.
    fn tick_unseen(&mut self) {
        self.bridge.borrow_mut().unseen = true;
        let _ = self.tick_and_composite("合上时搭页面");
        self.bridge.borrow_mut().unseen = false;
    }

    /// Frees the script's cyclic garbage. It takes up to a tenth of a second: for when nothing moves.
    pub(crate) fn collect_garbage(&mut self) {
        let Some(script) = self.bridge.borrow().script else {
            return;
        };
        // SAFETY: the guest sets the pointer while its runtime lives and clears it before that is
        // freed, both on this thread, and no script runs between two frames.
        unsafe {
            rquickjs::qjs::JS_RunGC(script.as_ptr());
            rquickjs::qjs::JS_SetGCThreshold(script.as_ptr(), COLLECT_AT as _);
        }
    }

    fn composite_drawn(&mut self) -> Option<Area> {
        let drawn = std::mem::take(&mut self.fb.borrow_mut().dirty);

        {
            let mut bridge = self.bridge.borrow_mut();
            if let Some(ops) = bridge.ops.clone()
                && let Ok(mut core) = ops.core_mut()
            {
                bridge.sprites.refresh(&mut core.ui);
            }
        }

        if drawn.is_empty() {
            return None;
        }
        let fb = self.fb.borrow();
        let mut frame = self.frame.lock().unwrap_or_else(PoisonError::into_inner);
        let mut all = Area::NONE;
        for (index, &area) in drawn.iter().enumerate() {
            // Scrolled content usually lies inside the area drawn again around it.
            if drawn[index + 1..].iter().any(|later| later.contains(area)) {
                continue;
            }
            for (y, range) in (area.y0..area.y1).zip(area.rows()) {
                let row = &mut self.row[..range.len()];
                row.copy_from_slice(&fb.pixels[range.clone()]);
                compose_row(self.backdrop_4k.as_ref(), row, area.x0, y);
                // Redrawn is not changed: only what looks different is handed on.
                if let Some((first, last)) = replace_changed(&mut frame.rgba[range], row) {
                    all = all.union(Area {
                        x0: area.x0 + first,
                        y0: y,
                        x1: area.x0 + last + 1,
                        y1: y + 1,
                    });
                }
            }
        }
        if all.is_empty() {
            return None;
        }
        frame.dirty = frame.dirty.union(all);
        COMPLETED_FRAME_GEN.fetch_add(1, Ordering::Release);
        Some(all)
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
        let name = match key_code & 0xff {
            8 => "Backspace",
            13 => "Enter",
            27 => "Escape",
            35 => "End",
            36 => "Home",
            37 => "ArrowLeft",
            38 => "ArrowUp",
            39 => "ArrowRight",
            40 => "ArrowDown",
            46 => "Delete",
            65 => "a",
            _ => return,
        };
        // The text editor expects the held modifiers in this order.
        let mut key = String::new();
        if key_code & KEY_CONTROL != 0 {
            key.push_str("Control+");
        }
        if key_code & KEY_SHIFT != 0 {
            key.push_str("Shift+");
        }
        key.push_str(name);
        let mut inp = self.input.borrow_mut();
        inp.text_events.push(TextEvent::Key {
            key: key.clone(),
            pressed: true,
            repeat: false,
        });
        inp.text_events.push(TextEvent::Key {
            key,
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

    pub(crate) fn upload_live_sprite(&mut self, item_type: i32, rgba: &[u8], w: u32, h: u32) {
        let mut b = self.bridge.borrow_mut();
        if let Some(ops) = b.ops.clone()
            && let Ok(mut core) = ops.core_mut()
        {
            match icon_slot(item_type) {
                Some(slot) => b.ore_map.set_icon(slot, rgba, w, h),
                None => b.sprites.upload(&mut core.ui, item_type, rgba, w, h),
            }
        }
    }
}

/// Puts the book's leather and paper behind one drawn row that starts at `x0`.
fn compose_row(backdrop: Option<&BookBackdrop4k>, row: &mut [u8], x0: usize, y: usize) {
    let Some(bg) = backdrop else {
        key_chroma_slice(row);
        return;
    };
    let start = (y * FRAME_W as usize + x0) * 4;
    let range = start..start + row.len();
    let pixels = row.as_chunks_mut::<4>().0;
    if y < TAB_ROWS as usize {
        // Leather cover behind bookmark tabs, 4K parchment top lip overlapping tab bottoms.
        let cover = bg.cover[range.clone()].as_chunks::<4>().0;
        let paper = bg.paper[range].as_chunks::<4>().0;
        for ((d, &c), &p) in pixels.iter_mut().zip(cover).zip(paper) {
            if is_chroma_px(*d) {
                *d = c;
            }
            alpha_over_premul(d, p);
        }
        return;
    }
    // Restore authentic 4K book borders + parchment grain where canvas or matte sits.
    let book = bg.combined[range].as_chunks::<4>().0;
    let (left, right) = if y < ((LOGICAL_H - 74) * RENDER_SCALE) as usize {
        let at = |x: u32| ((x * RENDER_SCALE) as usize).clamp(x0, x0 + pixels.len()) - x0;
        (at(77), at(LOGICAL_W - 76))
    } else {
        (0, 0)
    };
    // Written without branches, so the compiler handles many pixels at a time.
    for (d, &b) in pixels[left..right].iter_mut().zip(&book[left..right]) {
        *d = if u32::from_ne_bytes(*d) == u32::from_ne_bytes([237, 217, 180, 255]) {
            b
        } else {
            *d
        };
    }
    for side in [0..left, right..pixels.len()] {
        for (d, &b) in pixels[side.clone()].iter_mut().zip(&book[side]) {
            *d = if is_chroma_px(*d) { b } else { *d };
        }
    }
}

/// Copies `new` over `old` and returns the first and last pixel that differ.
fn replace_changed(old: &mut [u8], new: &[u8]) -> Option<(usize, usize)> {
    if old == new {
        return None;
    }
    let differs = |(a, b): (&[u8; 4], &[u8; 4])| a != b;
    let (new_px, old_px) = (new.as_chunks::<4>().0, old.as_chunks::<4>().0);
    let first = new_px.iter().zip(old_px).position(differs)?;
    let last = new_px.iter().zip(old_px).rposition(differs)?;
    old[first * 4..(last + 1) * 4].copy_from_slice(&new[first * 4..(last + 1) * 4]);
    Some((first, last))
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
    UploadSprite {
        item_type: i32,
        rgba: Vec<u8>,
        w: u32,
        h: u32,
    },
    Shutdown,
}

/// The game stops asking for frames when the book closes; after this long the reader has left.
const CLOSED_AFTER: Duration = Duration::from_millis(500);
/// The pause between frames nobody sees, so that building pages takes a share of one core.
const BUILD_EVERY: Duration = Duration::from_millis(10);
/// Closed, the game still sends what the player carries every other second while they gather.
const COLLECT_EVERY: Duration = Duration::from_secs(30);
/// Frames without the pointer or a key moving, about three seconds: the reader reads.
const STILL_FRAMES: u32 = 180;

pub(crate) struct SharedFrame {
    rgba: Vec<u8>,
    /// What the game has not taken yet
    dirty: Area,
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

static TYPING: AtomicBool = AtomicBool::new(false);

pub(crate) fn typing() -> bool {
    TYPING.load(Ordering::Acquire)
}

pub(crate) fn dismiss_filter() -> bool {
    FILTER_OPEN.swap(false, Ordering::AcqRel)
}

static INITIALIZED: AtomicBool = AtomicBool::new(false);
static PENDING_SFX: AtomicU32 = AtomicU32::new(0);
static ORE_SCAN_REQUESTED: AtomicBool = AtomicBool::new(false);
static CRAFT_REQUESTED: AtomicI32 = AtomicI32::new(0);
static WATCHED_ITEM: AtomicI32 = AtomicI32::new(0);
static TICK_IN_FLIGHT: AtomicBool = AtomicBool::new(false);
static COMPLETED_FRAME_GEN: AtomicU64 = AtomicU64::new(0);
static CONSUMED_FRAME_GEN: AtomicU64 = AtomicU64::new(0);

#[inline]
fn is_chroma_px(px: [u8; 4]) -> bool {
    // Covers the exact key (254, 1, 254) as well. `&` keeps it free of branches.
    let min_rb = px[0].min(px[2]);
    (min_rb > 75) & (min_rb.saturating_sub(px[1]) > 55) & (px[0].abs_diff(px[2]) < 30)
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

/// Saves live in `data`, or in `data/saves` for one character or world. Other names are refused.
fn save_path(root: &Path, name: &str) -> Option<PathBuf> {
    let stem = name.strip_prefix("saves/").unwrap_or(name);
    let plain = !stem.is_empty()
        && stem
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_');
    plain.then(|| root.join("data").join(format!("{name}.json")))
}

fn write_save(path: &Path, json: &str) {
    if path
        .parent()
        .is_none_or(|dir| fs::create_dir_all(dir).is_err())
    {
        return;
    }
    let tmp = path.with_extension("json.tmp");
    if fs::write(&tmp, json).is_ok() && fs::rename(&tmp, path).is_err() {
        let _ = fs::write(path, json);
        let _ = fs::remove_file(&tmp);
    }
}

pub(crate) fn take_craft_request() -> i32 {
    CRAFT_REQUESTED.swap(0, Ordering::AcqRel)
}

pub(crate) fn watched_item() -> i32 {
    WATCHED_ITEM.load(Ordering::Acquire)
}

pub(crate) fn take_ore_scan_request() -> bool {
    ORE_SCAN_REQUESTED.swap(false, Ordering::AcqRel)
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
    diag::log_panics();
    let mut guard = WORKER.lock().expect("worker mutex poisoned");
    if guard.is_some() {
        return Ok(());
    }

    let (cmd_tx, cmd_rx) = mpsc::channel::<EngineCmd>();
    let (ready_tx, ready_rx) = mpsc::channel::<Result<(), String>>();
    let shared_frame = Arc::new(Mutex::new(SharedFrame {
        rgba: vec![0u8; (FRAME_W * FRAME_H * 4) as usize],
        dirty: Area::ALL,
    }));
    let frame_for_worker = Arc::clone(&shared_frame);

    let join = thread::Builder::new()
        .name("AkashicGrimoire-runtime".to_owned())
        .stack_size(8 * 1024 * 1024)
        .spawn(move || {
            let mut eng = match PocketEngine::new(resource_root, pkb_path, frame_for_worker) {
                Ok(mut e) => {
                    // Warm up book textures, initial CJK font atlases, and initial sprites
                    // off the game thread so the very first F6 open renders instantaneously.
                    for _ in 0..8 {
                        let _ = e.tick_and_composite("启动");
                    }
                    let _ = ready_tx.send(Ok(()));
                    e
                }
                Err(err) => {
                    let _ = ready_tx.send(Err(err));
                    return;
                }
            };

            // What came in since the last frame, to explain a slow one
            let mut doing = String::new();
            let mut was_pressed = false;
            let mut pointer = (f32::NAN, f32::NAN);
            // Frames drawn since the reader last did anything, and whether garbage may have piled up
            let mut still = 0;
            let mut used = true;
            // Messages come in while the book is closed too; only frames show that it is open
            let mut last_frame = Instant::now();
            let mut closed = false;
            let mut collected: Option<Instant> = None;
            loop {
                // Closed, the pages are built to the end here, where it holds up no frame
                let wait = if !closed {
                    CLOSED_AFTER.saturating_sub(last_frame.elapsed())
                } else if eng.has_pending_work() {
                    BUILD_EVERY
                } else {
                    CLOSED_AFTER
                };
                let cmd = match cmd_rx.recv_timeout(wait) {
                    Ok(cmd) => cmd,
                    Err(RecvTimeoutError::Timeout) => {
                        closed = true;
                        if eng.has_pending_work() {
                            eng.tick_unseen();
                            used = true;
                        } else if used && collected.is_none_or(|at| at.elapsed() > COLLECT_EVERY) {
                            eng.collect_garbage();
                            collected = Some(Instant::now());
                            used = false;
                        }
                        continue;
                    }
                    Err(RecvTimeoutError::Disconnected) => break,
                };
                match &cmd {
                    EngineCmd::Tick { .. } | EngineCmd::TickAsync => {
                        closed = false;
                        last_frame = Instant::now();
                        still += 1;
                    }
                    EngineCmd::Mouse { x, y, pressed } => {
                        if (*x, *y) != pointer || *pressed != was_pressed {
                            pointer = (*x, *y);
                            (still, used) = (0, true);
                        }
                    }
                    EngineCmd::Wheel(_) | EngineCmd::TextCommit(_) | EngineCmd::KeyDown(_) => {
                        (still, used) = (0, true);
                    }
                    _ => {}
                }
                if still > STILL_FRAMES && std::mem::take(&mut used) {
                    eng.collect_garbage();
                }
                match &cmd {
                    EngineCmd::Mouse { x, y, pressed } if *pressed != was_pressed => {
                        was_pressed = *pressed;
                        let what = if *pressed { "按下" } else { "松开" };
                        doing = format!("{what} {x:.0},{y:.0}");
                    }
                    EngineCmd::Wheel(_) => doing = "滚轮".to_owned(),
                    EngineCmd::TextCommit(_) | EngineCmd::KeyDown(_) => doing = "键盘".to_owned(),
                    EngineCmd::GameEvent(event) => {
                        doing = event.chars().take(40).collect();
                    }
                    _ => {}
                }
                match cmd {
                    EngineCmd::Tick { reply } => {
                        let changed = eng.tick_and_composite(&doing).is_some();
                        doing.clear();
                        let _ = reply.send(changed);
                    }
                    EngineCmd::TickAsync => {
                        let _ = eng.tick_and_composite(&doing);
                        doing.clear();
                        TICK_IN_FLIGHT.store(false, Ordering::Release);
                    }
                    EngineCmd::Mouse { x, y, pressed } => eng.set_mouse(x, y, pressed),
                    EngineCmd::Wheel(dy) => eng.add_wheel(dy),
                    EngineCmd::TextCommit(s) => eng.push_text_commit(&s),
                    EngineCmd::KeyDown(k) => eng.push_key_down(k),
                    EngineCmd::GameEvent(ev) => eng.push_game_event(ev),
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
    guard.dirty = Area::NONE;
    CONSUMED_FRAME_GEN.store(
        COMPLETED_FRAME_GEN.load(Ordering::Acquire),
        Ordering::Release,
    );
    n
}

/// Packs the changed rectangle to the front of `dst`, row after row, so C# can hand it to
/// `Texture2D.SetData`. As many rows as fit: called again until there is nothing new, which
/// keeps the game's buffer small.
pub(crate) fn copy_dirty_rgba(dst: &mut [u8], force_full: bool) -> Option<Area> {
    if !INITIALIZED.load(Ordering::Acquire) {
        return None;
    }
    let sf = {
        let guard = WORKER.lock().expect("worker mutex poisoned");
        guard.as_ref().map(|w| Arc::clone(&w.shared_frame))
    }?;
    // The game does not wait for a page that is being composed: it takes it a frame later.
    let mut frame = if force_full {
        sf.lock().ok()?
    } else {
        sf.try_lock().ok()?
    };
    if force_full {
        frame.dirty = Area::ALL;
    }
    let taken = frame.take_rows(dst);
    if frame.dirty.is_empty() {
        CONSUMED_FRAME_GEN.store(
            COMPLETED_FRAME_GEN.load(Ordering::Acquire),
            Ordering::Release,
        );
    }
    taken
}

impl SharedFrame {
    fn take_rows(&mut self, dst: &mut [u8]) -> Option<Area> {
        let area = self.dirty;
        if area.is_empty() {
            return None;
        }
        let row_bytes = (area.x1 - area.x0) * 4;
        let rows = (dst.len() / row_bytes).min(area.y1 - area.y0);
        if rows == 0 {
            return None;
        }
        let taken = Area {
            y1: area.y0 + rows,
            ..area
        };
        for (out, row) in dst.chunks_exact_mut(row_bytes).zip(taken.rows()) {
            out.copy_from_slice(&self.rgba[row]);
        }
        self.dirty = if taken.y1 == area.y1 {
            Area::NONE
        } else {
            Area {
                y0: taken.y1,
                ..area
            }
        };
        Some(taken)
    }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_pixels_that_differ_are_replaced() {
        let new: Vec<u8> = (0..20).collect();
        let mut old = new.clone();
        assert_eq!(replace_changed(&mut old, &new), None);
        old[5] = 99;
        old[13] = 99;
        assert_eq!(replace_changed(&mut old, &new), Some((1, 3)));
        assert_eq!(old, new);
    }

    #[test]
    fn a_small_buffer_takes_the_changed_rows_in_turns() {
        let stride = FRAME_W as usize * 4;
        let dirty = Area {
            x0: 3,
            y0: 10,
            x1: 5,
            y1: 15,
        };
        let mut frame = SharedFrame {
            rgba: (0..stride * 20).map(|at| (at / stride) as u8).collect(),
            dirty,
        };
        // Room for two rows of two pixels
        let mut buffer = [0u8; 19];
        let mut rows = Vec::new();
        while let Some(area) = frame.take_rows(&mut buffer) {
            assert_eq!((area.x0, area.x1), (3, 5));
            for (at, y) in (area.y0..area.y1).enumerate() {
                assert_eq!(buffer[at * 8..at * 8 + 8], [y as u8; 8]);
                rows.push(y);
            }
        }
        assert_eq!(rows, [10, 11, 12, 13, 14]);

        frame.dirty = dirty;
        assert_eq!(frame.take_rows(&mut [0; 7]), None, "Less than a row fits");
        assert_eq!(frame.dirty, dirty);
    }
}
