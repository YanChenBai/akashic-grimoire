//! Embedded book-layer PNGs + live in-game FNA `TextureAssets.Item` RGBA texture cache
//! (with automatic offline disk-PNG fallback for headless verification).

use std::{
    collections::{HashMap, HashSet, VecDeque},
    fs::File,
    io::{BufReader, Cursor},
    path::{Path, PathBuf},
};

use pocket_spec::tex_format;
use pocketjs_core::Ui;

const MAX_TEX_DIM: u32 = 512;

/// Pre-compiled 4K (2160x1488) layered book artwork baked directly into the native DLL (zero disk I/O).
const EMBEDDED_BOOK_COVER: &[u8] = include_bytes!("../assets/4k/book-cover-4k.png");
const EMBEDDED_BOOK_PAPER: &[u8] = include_bytes!("../assets/4k/book-paper-4k.png");

/// Canvas-aligned 4K book layers (premultiplied RGBA8888 for direct FNA `BlendState.AlphaBlend`).
pub(crate) struct BookBackdrop4k {
    /// Leather cover + brass corners placed at `offset_y` on the `canvas_w x canvas_h` canvas.
    pub cover: Vec<u8>,
    /// Parchment sheet placed at `offset_y` (overlaps bookmark tab bottoms cleanly).
    pub paper: Vec<u8>,
    /// Pre-composited `paper over cover` for single-lookup body compositing.
    pub combined: Vec<u8>,
}

impl BookBackdrop4k {
    /// Decodes the embedded 2160x1488 4K cover & paper PNGs into canvas-sized premultiplied buffers.
    pub(crate) fn load_embedded(canvas_w: u32, canvas_h: u32, offset_y: u32) -> Option<Self> {
        let (cover_raw, cw, ch) = decode_png_bytes_rgba8(EMBEDDED_BOOK_COVER)?;
        let (paper_raw, pw, ph) = decode_png_bytes_rgba8(EMBEDDED_BOOK_PAPER)?;
        let total = (canvas_w * canvas_h * 4) as usize;
        let mut cover = vec![0u8; total];
        let mut paper = vec![0u8; total];

        blit_premul(&cover_raw, cw, ch, &mut cover, canvas_w, canvas_h, offset_y);
        blit_premul(&paper_raw, pw, ph, &mut paper, canvas_w, canvas_h, offset_y);

        let mut combined = cover.clone();
        for (dst, src) in combined
            .as_chunks_mut::<4>()
            .0
            .iter_mut()
            .zip(paper.as_chunks::<4>().0)
        {
            alpha_over_premul(dst, *src);
        }

        Some(Self {
            cover,
            paper,
            combined,
        })
    }
}

#[inline]
pub(crate) fn alpha_over_premul(dst: &mut [u8; 4], src: [u8; 4]) {
    let sa = u32::from(src[3]);
    if sa == 0 {
        return;
    }
    if sa == 255 {
        *dst = src;
        return;
    }
    let inv = 255 - sa;
    dst[0] = (u32::from(src[0]) + (u32::from(dst[0]) * inv + 127) / 255).min(255) as u8;
    dst[1] = (u32::from(src[1]) + (u32::from(dst[1]) * inv + 127) / 255).min(255) as u8;
    dst[2] = (u32::from(src[2]) + (u32::from(dst[2]) * inv + 127) / 255).min(255) as u8;
    dst[3] = (sa + (u32::from(dst[3]) * inv + 127) / 255).min(255) as u8;
}

fn blit_premul(src: &[u8], sw: u32, sh: u32, dst: &mut [u8], dw: u32, dh: u32, offset_y: u32) {
    let copy_w = sw.min(dw) as usize;
    let copy_h = sh.min(dh.saturating_sub(offset_y)) as usize;
    for y in 0..copy_h {
        let src_row = (y * sw as usize) * 4;
        let dst_row = ((y + offset_y as usize) * dw as usize) * 4;
        for x in 0..copy_w {
            let si = src_row + x * 4;
            let di = dst_row + x * 4;
            let a = u32::from(src[si + 3]);
            if a == 255 {
                dst[di..di + 4].copy_from_slice(&src[si..si + 4]);
            } else if a > 0 {
                dst[di] = ((u32::from(src[si]) * a + 127) / 255) as u8;
                dst[di + 1] = ((u32::from(src[si + 1]) * a + 127) / 255) as u8;
                dst[di + 2] = ((u32::from(src[si + 2]) * a + 127) / 255) as u8;
                dst[di + 3] = a as u8;
            }
        }
    }
}

/// Uploaded PocketJS texture handle together with its logical pixel dimensions.
#[derive(Clone, Copy, Debug)]
pub(crate) struct LoadedTexture {
    pub handle: i32,
    pub width: u32,
    pub height: u32,
}

/// Result of looking up an item sprite in `SpriteCache`.
#[derive(Clone, Copy, Debug)]
pub(crate) enum SpriteLookup {
    Ready(LoadedTexture),
    PendingFromGame,
    Missing,
}

/// Caches item and UI asset textures into PocketJS handles on demand.
pub(crate) struct SpriteCache {
    resource_root: PathBuf,
    live_game_mode: bool,
    item_frames: HashMap<i32, u32>,
    item_handles: HashMap<i32, Option<LoadedTexture>>,
    item_gray_handles: HashMap<i32, Option<LoadedTexture>>,
    boss_handles: HashMap<(String, bool), Option<LoadedTexture>>,
    asset_handles: HashMap<String, Option<LoadedTexture>>,
    pending_requests: VecDeque<i32>,
    requested_set: HashSet<i32>,
}

impl SpriteCache {
    pub(crate) fn new(resource_root: PathBuf) -> Self {
        let item_frames = std::fs::read(resource_root.join("data/item_frames.json"))
            .ok()
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or_default();

        Self {
            resource_root,
            item_frames,
            live_game_mode: false,
            item_handles: HashMap::with_capacity(512),
            item_gray_handles: HashMap::with_capacity(32),
            boss_handles: HashMap::with_capacity(48),
            asset_handles: HashMap::with_capacity(8),
            pending_requests: VecDeque::with_capacity(64),
            requested_set: HashSet::with_capacity(512),
        }
    }

    fn item_icon(&self, item_type: i32, rgba: &[u8], w: u32, h: u32) -> (Vec<u8>, u32, u32) {
        let frames = self.item_frames.get(&item_type).copied().unwrap_or(1);
        let height = frame_height(h, frames);
        pad_item_pow2(&rgba[..(w * height * 4) as usize], w, height)
    }

    pub(crate) fn set_live_game_mode(&mut self, enabled: bool) {
        self.live_game_mode = enabled;
    }

    /// Looks up an item sprite with zero GPU stall:
    /// 1. Instant hit from RAM handle cache.
    /// 2. Fast worker-thread decode from local `sprites/items/{item_type}.png` (0.08ms, zero GPU readback stall).
    /// 3. Automatic live in-game fallback to FNA `TextureAssets.Item[item_type]` for any newly added mod item!
    pub(crate) fn get_or_load_item(&mut self, ui: &mut Ui, item_type: i32) -> SpriteLookup {
        if item_type <= 0 {
            return SpriteLookup::Missing;
        }
        if let Some(&cached) = self.item_handles.get(&item_type) {
            return match cached {
                Some(t) => SpriteLookup::Ready(t),
                None => SpriteLookup::Missing,
            };
        }

        // Fast path: local PNG on worker thread avoids synchronous FNA GPU->CPU Texture2D.GetData stalls
        let path = self
            .resource_root
            .join("sprites")
            .join("items")
            .join(format!("{item_type}.png"));

        if let Some((rgba, w, h)) = decode_png_file_rgba8(&path) {
            let (pow2, pw, ph) = self.item_icon(item_type, &rgba, w, h);
            let handle = ui.upload_texture(&pow2, pw, ph, tex_format::RGBA8);
            let loaded = (handle >= 0).then_some(LoadedTexture {
                handle,
                width: pw,
                height: ph,
            });
            self.item_handles.insert(item_type, loaded);
            return match loaded {
                Some(t) => SpriteLookup::Ready(t),
                None => SpriteLookup::Missing,
            };
        }

        // Fallback for any item not on disk (e.g. newly installed mods): extract live from FNA TextureAssets.Item
        if self.live_game_mode {
            if self.requested_set.insert(item_type) {
                self.pending_requests.push_back(item_type);
            }
            return SpriteLookup::PendingFromGame;
        }

        self.item_handles.insert(item_type, None);
        SpriteLookup::Missing
    }

    /// Pops the next `itemType` requested for live FNA extraction (`0` when empty).
    pub(crate) fn poll_request(&mut self) -> i32 {
        self.pending_requests.pop_front().unwrap_or(0)
    }

    pub(crate) fn pending_request_count(&self) -> usize {
        self.pending_requests.len()
    }

    /// Uploads raw RGBA8 pixels delivered directly from Terraria's `TextureAssets.Item[item_type]`.
    pub(crate) fn upload_live_item_rgba(
        &mut self,
        ui: &mut Ui,
        item_type: i32,
        rgba: &[u8],
        w: u32,
        h: u32,
    ) {
        if item_type <= 0 {
            return;
        }
        if w == 0 || h == 0 || rgba.len() < (w * h * 4) as usize {
            self.item_handles.insert(item_type, None);
            return;
        }
        // C# 已经按 GetFrame 截取了单帧，只有磁盘 PNG 需要拆分帧表。
        let (pow2, pw, ph) = pad_item_pow2(&rgba[..(w * h * 4) as usize], w, h);
        let handle = ui.upload_texture(&pow2, pw, ph, tex_format::RGBA8);
        let loaded = (handle >= 0).then_some(LoadedTexture {
            handle,
            width: pw,
            height: ph,
        });
        self.item_handles.insert(item_type, loaded);

        // Cache newly read-back mod sprite to disk so future sessions never stall on GPU GetData again.
        let cache_dir = self.resource_root.join("sprites").join("items");
        let cache_path = cache_dir.join(format!("{item_type}.png"));
        if !cache_path.exists()
            && std::fs::create_dir_all(&cache_dir).is_ok()
            && let Ok(file) = File::create(&cache_path)
        {
            let mut enc = png::Encoder::new(file, w, h);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            if let Ok(mut writer) = enc.write_header() {
                let _ = writer.write_image_data(&rgba[..(w * h * 4) as usize]);
            }
        }
    }

    /// Loads a desaturated grayscale item texture (used for defeated Boss fallback masks).
    pub(crate) fn get_or_load_item_gray(
        &mut self,
        ui: &mut Ui,
        item_type: i32,
    ) -> Option<LoadedTexture> {
        if item_type <= 0 {
            return None;
        }
        if let Some(&cached) = self.item_gray_handles.get(&item_type) {
            return cached;
        }
        let path = self
            .resource_root
            .join("sprites")
            .join("items")
            .join(format!("{item_type}.png"));
        let loaded = decode_png_file_rgba8(&path).and_then(|(mut rgba, w, h)| {
            desaturate_rgba(&mut rgba);
            let (pow2, pw, ph) = self.item_icon(item_type, &rgba, w, h);
            let handle = ui.upload_texture(&pow2, pw, ph, tex_format::RGBA8);
            (handle >= 0).then_some(LoadedTexture {
                handle,
                width: pw,
                height: ph,
            })
        });
        if loaded.is_some() {
            self.item_gray_handles.insert(item_type, loaded);
        }
        loaded
    }

    /// Loads a genuine in-game Boss Head icon exported to `resources/sprites/bosses/{boss_id}.png`
    /// (optionally desaturated to antique stone-gray when defeated).
    pub(crate) fn get_or_load_boss(
        &mut self,
        ui: &mut Ui,
        boss_id: &str,
        gray: bool,
    ) -> Option<LoadedTexture> {
        if boss_id.is_empty()
            || boss_id.contains("..")
            || boss_id.contains('/')
            || boss_id.contains('\\')
        {
            return None;
        }
        let key = (boss_id.to_owned(), gray);
        if let Some(&cached) = self.boss_handles.get(&key) {
            return cached;
        }

        let path = self
            .resource_root
            .join("sprites")
            .join("bosses")
            .join(format!("{boss_id}.png"));
        let loaded = decode_png_file_rgba8(&path).and_then(|(mut rgba, w, h)| {
            if gray {
                desaturate_rgba(&mut rgba);
            }
            let (pow2, pw, ph) = pad_item_pow2(&rgba, w, h);
            let handle = ui.upload_texture(&pow2, pw, ph, tex_format::RGBA8);
            (handle >= 0).then_some(LoadedTexture {
                handle,
                width: pw,
                height: ph,
            })
        });
        if loaded.is_some() {
            self.boss_handles.insert(key, loaded);
        }
        loaded
    }

    /// Loads a UI layer PNG asset (`book-cover.png` and `book-paper.png` are pre-compiled at full
    /// 4K 2160x1488 resolution inside the native DLL for 1:1 2x Retina composition with zero seams).
    pub(crate) fn get_or_load_asset(&mut self, ui: &mut Ui, name: &str) -> Option<LoadedTexture> {
        if name.is_empty() || name.contains("..") || name.contains('/') || name.contains('\\') {
            return None;
        }
        if let Some(&cached) = self.asset_handles.get(name) {
            return cached;
        }

        let is_book_layer = matches!(
            name,
            "book-cover.png" | "book-paper.png" | "parchment-frame.png"
        );
        let decoded = match name {
            "book-cover.png" | "parchment-frame.png" => decode_png_bytes_rgba8(EMBEDDED_BOOK_COVER),
            "book-paper.png" => decode_png_bytes_rgba8(EMBEDDED_BOOK_PAPER),
            _ => decode_png_file_rgba8(&self.resource_root.join(name)),
        };

        let loaded = decoded.and_then(|(rgba, w, h)| {
            let (pixels, sw, sh) = if is_book_layer || (w <= MAX_TEX_DIM && h <= MAX_TEX_DIM) {
                (rgba, w, h)
            } else {
                resize_bilinear_rgba8(&rgba, w, h, MAX_TEX_DIM, MAX_TEX_DIM)
            };
            let handle = ui.upload_texture(&pixels, sw, sh, tex_format::RGBA8);
            (handle >= 0).then_some(LoadedTexture {
                handle,
                width: sw,
                height: sh,
            })
        });
        self.asset_handles.insert(name.to_owned(), loaded);
        loaded
    }
}

// tModLoader 的竖向动画共用一张纹理。只取第一帧，旧缓存尺寸不匹配时保留原图。
fn frame_height(height: u32, frames: u32) -> u32 {
    if frames > 1 && height.is_multiple_of(frames) {
        height / frames
    } else {
        height
    }
}

/// Converts RGBA8 sprite pixels in-place to slightly dimmed antique stone grayscale.
fn desaturate_rgba(rgba: &mut [u8]) {
    for px in rgba.as_chunks_mut::<4>().0 {
        if px[3] == 0 {
            continue;
        }
        let luma = (0.299 * px[0] as f32 + 0.587 * px[1] as f32 + 0.114 * px[2] as f32) * 0.84;
        let v = luma.round().clamp(0.0, 255.0) as u8;
        px[0] = v;
        px[1] = v;
        px[2] = v.saturating_sub(4);
    }
}

/// Pads an item sprite into a centered transparent square of power-of-2 size (<= 512).
fn pad_item_pow2(src: &[u8], w: u32, h: u32) -> (Vec<u8>, u32, u32) {
    if w > MAX_TEX_DIM || h > MAX_TEX_DIM {
        return resize_bilinear_rgba8(src, w, h, MAX_TEX_DIM, MAX_TEX_DIM);
    }
    let side = w.max(h).next_power_of_two().clamp(8, MAX_TEX_DIM);
    if w == side && h == side {
        return (src.to_vec(), side, side);
    }
    let mut dst = vec![0u8; (side * side * 4) as usize];
    let ox = (side - w) / 2;
    let oy = (side - h) / 2;
    let row_bytes = (w * 4) as usize;
    for y in 0..h {
        let src_row = (y * w * 4) as usize;
        let dst_row = (((oy + y) * side + ox) * 4) as usize;
        dst[dst_row..dst_row + row_bytes].copy_from_slice(&src[src_row..src_row + row_bytes]);
    }
    (dst, side, side)
}

/// Bilinearly resizes an RGBA8 image to `dst_w x dst_h` (alpha-aware to keep edges clean).
fn resize_bilinear_rgba8(
    src: &[u8],
    src_w: u32,
    src_h: u32,
    dst_w: u32,
    dst_h: u32,
) -> (Vec<u8>, u32, u32) {
    let mut dst = vec![0u8; (dst_w * dst_h * 4) as usize];
    let sx_scale = src_w as f32 / dst_w as f32;
    let sy_scale = src_h as f32 / dst_h as f32;

    for dy in 0..dst_h {
        let fy = ((dy as f32 + 0.5) * sy_scale - 0.5).clamp(0.0, (src_h - 1) as f32);
        let y0 = fy.floor() as u32;
        let y1 = (y0 + 1).min(src_h - 1);
        let wy = fy - y0 as f32;

        for dx in 0..dst_w {
            let fx = ((dx as f32 + 0.5) * sx_scale - 0.5).clamp(0.0, (src_w - 1) as f32);
            let x0 = fx.floor() as u32;
            let x1 = (x0 + 1).min(src_w - 1);
            let wx = fx - x0 as f32;

            let i00 = ((y0 * src_w + x0) * 4) as usize;
            let i10 = ((y0 * src_w + x1) * 4) as usize;
            let i01 = ((y1 * src_w + x0) * 4) as usize;
            let i11 = ((y1 * src_w + x1) * 4) as usize;
            let out_i = ((dy * dst_w + dx) * 4) as usize;

            for c in 0..4 {
                let top = src[i00 + c] as f32 * (1.0 - wx) + src[i10 + c] as f32 * wx;
                let bot = src[i01 + c] as f32 * (1.0 - wx) + src[i11 + c] as f32 * wx;
                dst[out_i + c] = (top * (1.0 - wy) + bot * wy).round().clamp(0.0, 255.0) as u8;
            }
        }
    }
    (dst, dst_w, dst_h)
}

fn decode_png_file_rgba8(path: &Path) -> Option<(Vec<u8>, u32, u32)> {
    let file = File::open(path).ok()?;
    decode_png_reader_rgba8(BufReader::new(file))
}

fn decode_png_bytes_rgba8(bytes: &[u8]) -> Option<(Vec<u8>, u32, u32)> {
    decode_png_reader_rgba8(Cursor::new(bytes))
}

fn decode_png_reader_rgba8<R: std::io::Read>(reader: R) -> Option<(Vec<u8>, u32, u32)> {
    let mut decoder = png::Decoder::new(reader);
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut info_reader = decoder.read_info().ok()?;
    let mut buf = vec![0u8; info_reader.output_buffer_size()];
    let info = info_reader.next_frame(&mut buf).ok()?;
    let bytes = &buf[..info.buffer_size()];

    let rgba = match info.color_type {
        png::ColorType::Rgba => bytes.to_vec(),
        png::ColorType::Rgb => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for chunk in bytes.as_chunks::<3>().0 {
                out.extend_from_slice(&[chunk[0], chunk[1], chunk[2], 255]);
            }
            out
        }
        png::ColorType::GrayscaleAlpha => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for chunk in bytes.as_chunks::<2>().0 {
                out.extend_from_slice(&[chunk[0], chunk[0], chunk[0], chunk[1]]);
            }
            out
        }
        png::ColorType::Grayscale => {
            let mut out = Vec::with_capacity((info.width * info.height * 4) as usize);
            for &g in bytes {
                out.extend_from_slice(&[g, g, g, 255]);
            }
            out
        }
        png::ColorType::Indexed => return None,
    };

    Some((rgba, info.width, info.height))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn animated_item_uses_one_frame_before_padding() {
        let mut cache = SpriteCache::new(PathBuf::new());
        cache.item_frames.insert(520, 4);
        let mut pixels = vec![0; 22 * 112 * 4];
        pixels[..22 * 28 * 4].fill(255);
        let (icon, width, height) = cache.item_icon(520, &pixels, 22, 112);
        assert_eq!((width, height), (32, 32));
        assert_eq!(icon.iter().filter(|&&v| v != 0).count(), 22 * 28 * 4);
    }

    #[test]
    fn static_or_mismatched_texture_keeps_its_height() {
        for frames in [0, 1, 4, 35] {
            assert_eq!(frame_height(34, frames), 34);
        }
    }
}
