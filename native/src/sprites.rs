//! Embedded book art and a bounded cache of live Terraria textures.
use std::{
    collections::{HashMap, HashSet, VecDeque},
    io::Cursor,
    num::NonZeroUsize,
    sync::{LazyLock, Mutex},
};

use lru::LruCache;
use pocket_spec::tex_format;
use pocketjs_core::Ui;

use crate::compass;

const MAX_TEX_DIM: u32 = 128;

/// Pre-compiled 4K (2160x1488) layered book artwork baked directly into the native DLL (zero disk I/O).
const EMBEDDED_BOOK_COVER: &[u8] = include_bytes!("../assets/4k/book-cover-4k.png");
const EMBEDDED_BOOK_PAPER: &[u8] = include_bytes!("../assets/4k/book-paper-4k.png");

/// Canvas-aligned 4K book layers (premultiplied RGBA8888 for direct FNA `BlendState.AlphaBlend`).
pub(crate) struct BookBackdrop4k {
    /// Leather cover + brass corners, only the rows behind the bookmark tabs.
    pub cover: Vec<u8>,
    /// Parchment sheet of the same rows (overlaps bookmark tab bottoms cleanly).
    pub paper: Vec<u8>,
    /// Pre-composited `paper over cover` for single-lookup body compositing.
    pub combined: Vec<u8>,
}

impl BookBackdrop4k {
    /// Decodes the embedded 2160x1488 4K cover & paper PNGs into canvas-sized premultiplied buffers.
    pub(crate) fn load_embedded(
        canvas_w: u32,
        canvas_h: u32,
        offset_y: u32,
        tab_rows: u32,
    ) -> Option<Self> {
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
        // Below the tabs only `combined` is read; whole sheets would hold another 23 MB.
        for sheet in [&mut cover, &mut paper] {
            sheet.truncate((canvas_w * tab_rows * 4) as usize);
            sheet.shrink_to_fit();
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

// Each RGBA sprite occupies at most 128² × 4 bytes. Including grayscale variants,
// the cache can retain at most 24 MiB of decoded icon pixels.
const CACHE_LIMIT: usize = 384;
const MAX_REQUESTS: usize = 8;
const MAX_SPARE: usize = 192;

/// Textures made at a time. Most item icons fit 32 or 64 pixels.
const fn spare_batch(side: u32) -> usize {
    match side {
        0..=32 => 96,
        33..=64 => 48,
        _ => 8,
    }
}

#[derive(Default)]
struct Requests {
    queue: VecDeque<i32>,
    in_flight: HashSet<i32>,
}

// The game thread never waits for a QuickJS tick to return a sprite request.
static REQUESTS: LazyLock<Mutex<Requests>> = LazyLock::new(Default::default);

pub(crate) fn poll_request() -> i32 {
    let Ok(mut requests) = REQUESTS.try_lock() else {
        return 0;
    };
    let Some(key) = requests.queue.pop_front() else {
        return 0;
    };
    requests.in_flight.insert(key);
    key
}

#[derive(Clone, Copy)]
struct Slot {
    key: i32,
    fallback: i32,
    handle: i32,
}

pub(crate) struct SpriteCache {
    slots: HashMap<i32, Slot>,
    textures: LruCache<i32, Option<i32>>,
    visible: HashSet<i32>,
    /// Uploaded textures waiting for an icon, by side length. Creating a texture makes the
    /// renderer redraw the whole book; overwriting one only redraws where it is used.
    spare: HashMap<u32, Vec<i32>>,
}

impl SpriteCache {
    pub(crate) fn new() -> Self {
        *REQUESTS.lock().unwrap() = Requests::default();
        Self {
            slots: HashMap::new(),
            textures: LruCache::new(NonZeroUsize::new(CACHE_LIMIT).unwrap()),
            visible: HashSet::new(),
            spare: HashMap::new(),
        }
    }

    pub(crate) fn bind(&mut self, image: i32, key: i32, fallback: i32) {
        if key == 0 {
            self.slots.remove(&image);
        } else {
            self.slots.insert(
                image,
                Slot {
                    key,
                    fallback,
                    handle: -1,
                },
            );
        }
    }

    // Resolve after layout so recycled Feed rows and nested scroll transforms
    // use the same geometry as the frame that was just drawn.
    pub(crate) fn refresh(&mut self, ui: &mut Ui) {
        self.visible.clear();
        let mut queue = VecDeque::new();
        let mut compass = None;
        let mut unknown = false;
        for (&image, slot) in &mut self.slots {
            if !is_visible(ui, image) {
                continue;
            }
            let mut key = slot.key;
            for other in [slot.fallback, UNKNOWN] {
                if other != 0 && self.textures.get(&key) == Some(&None) {
                    self.visible.insert(key);
                    key = other;
                }
            }
            let cached = self.textures.get(&key);
            if self.visible.insert(key) && cached.is_none() {
                match compass::step_of(key) {
                    // One a frame: each takes about 2 ms to draw
                    Some(step) => compass = Some((key, step)),
                    None if key == UNKNOWN => unknown = true,
                    None => queue.push_back(key),
                }
            }
            let handle = cached.copied().flatten().unwrap_or(-1);
            if slot.handle != handle {
                ui.set_image(image, handle);
                slot.handle = handle;
            }
        }
        let mut requests = REQUESTS.lock().unwrap();
        queue.retain(|key| !requests.in_flight.contains(key));
        queue.truncate(MAX_REQUESTS.saturating_sub(requests.in_flight.len()));
        requests.queue = queue;
        drop(requests);
        if let Some((key, step)) = compass {
            let side = compass::SIDE;
            self.upload(ui, key, &compass::draw(step), side, side);
        }
        if unknown {
            let side = UNKNOWN_ART.len() as u32;
            self.upload(ui, UNKNOWN, &draw_unknown(), side, side);
        }
    }

    pub(crate) fn upload(&mut self, ui: &mut Ui, key: i32, rgba: &[u8], w: u32, h: u32) {
        REQUESTS.lock().unwrap().in_flight.remove(&key);
        if !self.visible.contains(&key) || self.textures.contains(&key) {
            return;
        }
        // refresh promotes visible handles, leaving unused ones at the tail.
        if self.textures.len() == CACHE_LIMIT {
            let Some((&old, _)) = self.textures.peek_lru() else {
                return;
            };
            if self.visible.contains(&old) {
                return;
            }
            if let Some(Some(handle)) = self.textures.pop(&old) {
                self.retire(ui, handle);
            }
        }
        let expected = u64::from(w) * u64::from(h);
        let texture = if expected == 0 || expected > (rgba.len() / 4) as u64 {
            None
        } else {
            let (mut pixels, side) = pad_item_pow2(&rgba[..expected as usize * 4], w, h);
            if is_gray(key) {
                desaturate_rgba(&mut pixels);
            }
            self.take_spare(ui, side)
                .filter(|&handle| ui.update_texture_rect(handle, 0, 0, side, side, &pixels))
        };
        self.textures.put(key, texture);
    }

    /// Puts an evicted texture back in the pool. Hidden images may still point at it, and
    /// must not show the next icon drawn there.
    fn retire(&mut self, ui: &mut Ui, handle: i32) {
        for (&image, slot) in &mut self.slots {
            if slot.handle == handle {
                ui.set_image(image, -1);
                slot.handle = -1;
            }
        }
        if let Some(side) = ui.texture(handle).map(|texture| texture.w) {
            self.spare.entry(side).or_default().push(handle);
        }
    }

    fn take_spare(&mut self, ui: &mut Ui, side: u32) -> Option<i32> {
        if let Some(handle) = self.spare.get_mut(&side).and_then(Vec::pop) {
            return Some(handle);
        }
        // Sizes shifted: give back the pools nothing asks for, so memory stays bounded.
        if self.spare.values().map(Vec::len).sum::<usize>() > MAX_SPARE {
            for handle in self.spare.drain().flat_map(|(_, handles)| handles) {
                ui.free_texture(handle);
            }
        }
        let blank = vec![0; (side * side * 4) as usize];
        let made: Vec<i32> = (0..spare_batch(side))
            .map(|_| ui.upload_texture(&blank, side, side, tex_format::RGBA8))
            .filter(|&handle| handle >= 0)
            .collect();
        let pool = self.spare.entry(side).or_default();
        pool.extend(made);
        pool.pop()
    }
}

/// A question mark for things without a picture. An empty frame looks broken.
const UNKNOWN: i32 = -30_001;
const UNKNOWN_ART: [&str; 16] = [
    "................",
    "....oooooooo....",
    "...oo######oo...",
    "..oo########oo..",
    "..o###oooo###o..",
    "..o##oo..o###o..",
    "..oooo..oo###o..",
    ".......oo###oo..",
    "......oo###oo...",
    "......o###oo....",
    "......o###o.....",
    "......ooooo.....",
    "......o###o.....",
    "......o###o.....",
    "......ooooo.....",
    "................",
];

fn draw_unknown() -> Vec<u8> {
    UNKNOWN_ART
        .iter()
        .flat_map(|row| row.bytes())
        .flat_map(|dot| match dot {
            b'#' => [0xb9, 0xa0, 0x74, 255],
            b'o' => [0x4d, 0x3d, 0x2b, 255],
            _ => [0; 4],
        })
        .collect()
}

/// Positive keys are item types. Below zero: `-1..-9999` Boss heads (even values the
/// gray variant), `-10_001..` town NPC heads, `-20_001..` compasses drawn here, `-30_001` the question mark, `-40_000 - type` monsters, `-1_000_000 - type` gray items.
fn is_gray(key: i32) -> bool {
    key <= -1_000_000 || (key > -10_000 && key < 0 && key % 2 == 0)
}

fn is_visible(ui: &Ui, image: i32) -> bool {
    let Some((mut x, mut y, w, h)) = ui.layout_of(image) else {
        return false;
    };
    let (mut right, mut bottom) = (x + w, y + h);
    let mut id = ui.node_parent(image);
    while id > 0 {
        let Some((px, py, width, height)) = ui.layout_of(id) else {
            return false;
        };
        let Some(style) = ui.resolved_style(id) else {
            return false;
        };
        if style.display == pocket_spec::Display::None as u8 || style.opacity <= 0.0 {
            return false;
        }
        if style.overflow == pocket_spec::Overflow::Hidden as u8 {
            x = x.max(0.0);
            y = y.max(0.0);
            right = right.min(width);
            bottom = bottom.min(height);
        }
        if right <= x || bottom <= y {
            return false;
        }
        x += px + style.translate_x;
        y += py + style.translate_y;
        right += px + style.translate_x;
        bottom += py + style.translate_y;
        id = ui.node_parent(id);
    }
    right > 0.0 && bottom > 0.0 && x < 1080.0 && y < 760.0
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
fn pad_item_pow2(src: &[u8], w: u32, h: u32) -> (Vec<u8>, u32) {
    if w > MAX_TEX_DIM || h > MAX_TEX_DIM {
        let scale = MAX_TEX_DIM as f32 / w.max(h) as f32;
        let (small, sw, sh) = resize_bilinear_rgba8(
            src,
            w,
            h,
            ((w as f32 * scale).round() as u32).clamp(1, MAX_TEX_DIM),
            ((h as f32 * scale).round() as u32).clamp(1, MAX_TEX_DIM),
        );
        return pad_item_pow2(&small, sw, sh);
    }
    let side = w.max(h).next_power_of_two().clamp(8, MAX_TEX_DIM);
    if w == side && h == side {
        return (src.to_vec(), side);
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
    (dst, side)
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
    fn icon_budget_includes_large_textures() {
        for (w, h) in [(22, 28), (512, 96), (32, 32)] {
            let (rgba, side) = pad_item_pow2(&vec![255; (w * h * 4) as usize], w, h);
            assert_eq!(rgba.len() as u32, side * side * 4);
            assert!(rgba.len() * CACHE_LIMIT <= 24 * 1024 * 1024);
        }
    }

    #[test]
    fn the_question_mark_is_square() {
        assert!(UNKNOWN_ART.iter().all(|row| row.len() == UNKNOWN_ART.len()));
        assert!(!is_gray(UNKNOWN));
    }

    #[test]
    fn defeated_icons_keep_alpha() {
        let mut pixel = [129, 25, 82, 111];
        desaturate_rgba(&mut pixel);
        assert_eq!(pixel[3], 111);
        assert!(pixel[0].abs_diff(pixel[2]) < 20);
    }
}
