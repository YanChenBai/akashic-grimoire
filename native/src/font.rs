//! Dynamic Windows system CJK font rasterizer emitting PocketJS FONT ATLAS v3 blobs.

use std::{cell::OnceCell, collections::HashMap, fs::File};

use ab_glyph_rasterizer::{Point, Rasterizer, point};
use memmap2::Mmap;
use ttf_parser::{Face, GlyphId, OutlineBuilder};

const ATLAS_MAGIC: u32 = 0x4146_4344;
const ATLAS_VERSION: u16 = 3;
const FLAG_BOLD: u8 = 1;
const TOFU_CP: u32 = 0xFFFD;

type GlyphCacheKey = (u32, u8, bool, u8);

/// Loads Microsoft YaHei (`msyh.ttc` / `msyhbd.ttc`) from Windows Fonts for runtime CJK glyphs.
/// The files are mapped and outlines are read one at a time: unpacking all 60,000 of them
/// took over 300 MB, for a book that shows a few thousand.
pub(crate) struct RuntimeFontProvider {
    regular: Option<Mmap>,
    bold: Option<Mmap>,
    /// Segoe UI Symbol, read the first time YaHei lacks a mark such as "✓".
    symbols: OnceCell<Option<Mmap>>,
    glyph_cache: HashMap<GlyphCacheKey, (u8, Vec<u8>)>,
}

impl RuntimeFontProvider {
    pub(crate) fn load_system() -> Self {
        Self {
            regular: map_first_font(&[
                r"C:\Windows\Fonts\msyh.ttc",
                r"C:\Windows\Fonts\simhei.ttf",
                r"C:\Windows\Fonts\arial.ttf",
            ]),
            bold: map_first_font(&[
                r"C:\Windows\Fonts\msyhbd.ttc",
                r"C:\Windows\Fonts\msyh.ttc",
                r"C:\Windows\Fonts\arialbd.ttf",
            ]),
            symbols: OnceCell::new(),
            glyph_cache: HashMap::with_capacity(2048),
        }
    }

    /// Encodes a PocketJS FONT ATLAS v3 binary blob for `chars` at `(size_px, bold, density)`.
    pub(crate) fn encode_atlas_v3(
        &mut self,
        chars: &str,
        size_px: u8,
        bold: bool,
        density: u8,
        slot: u8,
    ) -> Vec<u8> {
        let density = density.clamp(1, 2);
        let size = size_px.clamp(10, 32);
        let cell_w = size.saturating_add(2);
        let cell_h = size.saturating_add(5);
        let baseline = size;
        let line_height = cell_h;

        let mut extra: Vec<u32> = chars
            .chars()
            .map(|ch| ch as u32)
            .filter(|&cp| cp != TOFU_CP)
            .collect();
        extra.sort_unstable();
        extra.dedup();

        let mut cps = Vec::with_capacity(extra.len() + 1);
        cps.push(TOFU_CP);
        cps.extend_from_slice(&extra);

        let count = cps.len().min(u16::MAX as usize);
        let phys_w = usize::from(cell_w) * usize::from(density);
        let phys_h = usize::from(cell_h) * usize::from(density);
        let cell_bytes = phys_w * phys_h;
        let header_len = 16usize;
        let cmap_len = count * 8;
        let mut out = vec![0u8; header_len + cmap_len + count * cell_bytes];

        // 16-byte FONT ATLAS v3 header
        out[0..4].copy_from_slice(&ATLAS_MAGIC.to_le_bytes());
        out[4..6].copy_from_slice(&ATLAS_VERSION.to_le_bytes());
        out[6..8].copy_from_slice(&(count as u16).to_le_bytes());
        out[8] = cell_w;
        out[9] = cell_h;
        out[10] = baseline;
        out[11] = line_height;
        out[12] = if bold { FLAG_BOLD } else { 0 };
        out[13] = slot;
        out[14] = density;
        out[15] = 0;

        let px_scale = f32::from(size) * f32::from(density);
        let baseline_px = i32::from(baseline) * i32::from(density);

        let font = if bold {
            self.bold.as_ref().or(self.regular.as_ref())
        } else {
            self.regular.as_ref()
        };
        let font = font.and_then(parse);

        for (idx, &cp) in cps.iter().take(count).enumerate() {
            let cell_offset = header_len + cmap_len + idx * cell_bytes;
            let cell = &mut out[cell_offset..cell_offset + cell_bytes];

            let (advance_pts, xoff_pts) = if cp == TOFU_CP {
                draw_tofu(cell, phys_w, phys_h);
                (cell_w / 2 + 2, 0i8)
            } else {
                let key = (cp, size, bold, density);
                if let Some((adv, cached_cell)) = self.glyph_cache.get(&key) {
                    cell.copy_from_slice(cached_cell);
                    (*adv, 0i8)
                } else {
                    let ch = char::from_u32(cp).unwrap_or('\u{FFFD}');
                    let own = font
                        .as_ref()
                        .and_then(|face| Some((face, face.glyph_index(ch)?)));
                    let symbols = if own.is_none() {
                        self.symbols
                            .get_or_init(|| map_first_font(&[r"C:\Windows\Fonts\seguisym.ttf"]))
                            .as_ref()
                            .and_then(parse)
                    } else {
                        None
                    };
                    let glyph = own
                        .or_else(|| {
                            let face = symbols.as_ref()?;
                            Some((face, face.glyph_index(ch)?))
                        })
                        // The font's own mark for a missing glyph
                        .or_else(|| Some((font.as_ref()?, GlyphId(0))));
                    let adv = if let Some((face, glyph)) = glyph {
                        let raster = rasterize(face, glyph, px_scale);
                        let dst_x0 = raster.xmin.max(0);
                        let dst_y0 = baseline_px - raster.top;
                        for (sy, row) in raster.coverage.chunks_exact(raster.width).enumerate() {
                            let dy = dst_y0 + sy as i32;
                            if dy < 0 || dy >= phys_h as i32 {
                                continue;
                            }
                            for (sx, &value) in row.iter().enumerate() {
                                let dx = dst_x0 + sx as i32;
                                if dx < phys_w as i32 {
                                    cell[dy as usize * phys_w + dx as usize] = value;
                                }
                            }
                        }
                        (raster.advance / f32::from(density))
                            .round()
                            .clamp(1.0, f32::from(cell_w)) as u8
                    } else {
                        draw_tofu(cell, phys_w, phys_h);
                        cell_w / 2 + 2
                    };
                    self.glyph_cache.insert(key, (adv, cell.to_vec()));
                    (adv, 0i8)
                }
            };

            let cmap_off = header_len + idx * 8;
            out[cmap_off..cmap_off + 4].copy_from_slice(&cp.to_le_bytes());
            out[cmap_off + 4..cmap_off + 6].copy_from_slice(&(idx as u16).to_le_bytes());
            out[cmap_off + 6] = advance_pts;
            out[cmap_off + 7] = xoff_pts as u8;
        }

        out
    }
}

fn map_first_font(paths: &[&str]) -> Option<Mmap> {
    paths.iter().find_map(|path| {
        let file = File::open(path).ok()?;
        // SAFETY: Windows does not let a file change or shrink while it is mapped.
        let map = unsafe { Mmap::map(&file) }.ok()?;
        parse(&map).is_some().then_some(map)
    })
}

/// Only reads the table directory, so there is no need to keep the face around.
fn parse(map: &Mmap) -> Option<Face<'_>> {
    Face::parse(map, 0).ok()
}

struct Raster {
    xmin: i32,
    /// Rows above the baseline
    top: i32,
    width: usize,
    advance: f32,
    coverage: Vec<u8>,
}

fn rasterize(face: &Face, glyph: GlyphId, px_scale: f32) -> Raster {
    let scale = px_scale / f32::from(face.units_per_em());
    let advance = f32::from(face.glyph_hor_advance(glyph).unwrap_or(0)) * scale;
    let Some(bounds) = face.glyph_bounding_box(glyph) else {
        // A space
        return Raster {
            xmin: 0,
            top: 0,
            width: 1,
            advance,
            coverage: Vec::new(),
        };
    };
    let low = |v: i16| (f32::from(v) * scale).floor() as i32;
    let high = |v: i16| (f32::from(v) * scale).ceil() as i32;
    let (xmin, top) = (low(bounds.x_min), high(bounds.y_max));
    let width = (high(bounds.x_max) - xmin).max(1) as usize;
    let height = (top - low(bounds.y_min)).max(1) as usize;
    let mut pen = Pen {
        raster: Rasterizer::new(width, height),
        scale,
        left: xmin as f32,
        top: top as f32,
        start: point(0.0, 0.0),
        at: point(0.0, 0.0),
    };
    face.outline_glyph(glyph, &mut pen);
    let mut coverage = vec![0; width * height];
    pen.raster
        .for_each_pixel(|index, value| coverage[index] = (value * 255.0).min(255.0) as u8);
    Raster {
        xmin,
        top,
        width,
        advance,
        coverage,
    }
}

/// Draws an outline in font units onto pixels with y pointing down.
struct Pen {
    raster: Rasterizer,
    scale: f32,
    left: f32,
    top: f32,
    start: Point,
    at: Point,
}

impl Pen {
    fn place(&self, x: f32, y: f32) -> Point {
        point(x * self.scale - self.left, self.top - y * self.scale)
    }
}

impl OutlineBuilder for Pen {
    fn move_to(&mut self, x: f32, y: f32) {
        self.at = self.place(x, y);
        self.start = self.at;
    }

    fn line_to(&mut self, x: f32, y: f32) {
        let to = self.place(x, y);
        self.raster.draw_line(self.at, to);
        self.at = to;
    }

    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let to = self.place(x, y);
        self.raster.draw_quad(self.at, self.place(x1, y1), to);
        self.at = to;
    }

    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let to = self.place(x, y);
        self.raster
            .draw_cubic(self.at, self.place(x1, y1), self.place(x2, y2), to);
        self.at = to;
    }

    fn close(&mut self) {
        self.raster.draw_line(self.at, self.start);
        self.at = self.start;
    }
}

fn draw_tofu(cell: &mut [u8], w: usize, h: usize) {
    if w < 4 || h < 4 {
        return;
    }
    for x in 1..w - 1 {
        cell[w + x] = 200;
        cell[(h - 2) * w + x] = 200;
    }
    for y in 1..h - 1 {
        cell[y * w + 1] = 200;
        cell[y * w + (w - 2)] = 200;
    }
}
