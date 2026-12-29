//! Dynamic Windows system CJK font rasterizer emitting PocketJS FONT ATLAS v3 blobs.

use std::{collections::BTreeMap, fs::File, rc::Rc, sync::OnceLock, thread};

use ab_glyph_rasterizer::{Point, Rasterizer, point};
use memmap2::Mmap;
use ttf_parser::{Face, GlyphId, OutlineBuilder};

use crate::engine::RENDER_SCALE;

const ATLAS_MAGIC: u32 = 0x4146_4344;
const ATLAS_VERSION: u16 = 3;
const FLAG_BOLD: u8 = 1;
const TOFU_CP: u32 = 0xFFFD;

/// Loads Microsoft YaHei (`msyh.ttc` / `msyhbd.ttc`) from Windows Fonts for runtime CJK glyphs.
/// The files are mapped and outlines are read one at a time: unpacking all 60,000 of them
/// took over 300 MB, for a book that shows a few thousand.
pub(crate) struct RuntimeFontProvider {
    regular: Option<Mmap>,
    bold: Option<Mmap>,
    /// Segoe UI Symbol, read the first time YaHei lacks a mark such as "✓".
    symbols: OnceLock<Option<Mmap>>,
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
            symbols: OnceLock::new(),
        }
    }

    /// Draws `cp` into the zeroed `cell` and returns how far it advances, in logical pixels.
    fn draw_glyph(
        &self,
        font: Option<&Face>,
        cp: u32,
        metrics: CellMetrics,
        cell: &mut [u8],
    ) -> u8 {
        let ch = char::from_u32(cp).unwrap_or('\u{FFFD}');
        let own = font.and_then(|face| Some((face, face.glyph_index(ch)?)));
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
            .or_else(|| Some((font?, GlyphId(0))));
        let (phys_w, phys_h) = (metrics.phys_w(), metrics.phys_h());
        let Some((face, glyph)) = glyph else {
            draw_tofu(cell, phys_w, phys_h);
            return metrics.width / 2 + 2;
        };
        let raster = rasterize(face, glyph, f32::from(metrics.size) * f32::from(DENSITY));
        let dst_x0 = raster.xmin.max(0);
        let dst_y0 = i32::from(metrics.size) * i32::from(DENSITY) - raster.top;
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
        (raster.advance / f32::from(DENSITY))
            .round()
            .clamp(1.0, f32::from(metrics.width)) as u8
    }

    /// The cells of `cps`, one after the other, and their advances.
    fn draw_glyphs(&self, cps: &[u32], bold: bool, metrics: CellMetrics) -> (Vec<u8>, Vec<u8>) {
        let font = if bold {
            self.bold.as_ref().or(self.regular.as_ref())
        } else {
            self.regular.as_ref()
        };
        let font = font.and_then(parse);
        let mut cells = vec![0; cps.len() * metrics.bytes()];
        let advances = cps
            .iter()
            .zip(cells.chunks_exact_mut(metrics.bytes()))
            .map(|(&cp, cell)| self.draw_glyph(font.as_ref(), cp, metrics, cell))
            .collect();
        (cells, advances)
    }
}

/// Coverage samples to a logical pixel, each way.
const DENSITY: u8 = RENDER_SCALE as u8;
const HEADER: usize = 16;
const CMAP_ENTRY: usize = 8;
/// Fewer glyphs than this are drawn sooner than a thread starts.
const GLYPHS_PER_THREAD: usize = 64;

/// The box each glyph of a face is drawn in, in logical pixels. The baseline is `size` down.
#[derive(Clone, Copy)]
struct CellMetrics {
    size: u8,
    width: u8,
    height: u8,
}

impl CellMetrics {
    fn new(size: u8) -> Self {
        Self {
            size,
            width: size.saturating_add(2),
            height: size.saturating_add(5),
        }
    }

    fn phys_w(self) -> usize {
        usize::from(self.width) * usize::from(DENSITY)
    }

    fn phys_h(self) -> usize {
        usize::from(self.height) * usize::from(DENSITY)
    }

    fn bytes(self) -> usize {
        self.phys_w() * self.phys_h()
    }
}

/// Every glyph drawn so far of one face in one size, kept as the atlas PocketJS reads them from.
///
/// The script asks for the characters of a text as it measures it and has them at once, so no text
/// is ever laid out twice. The atlas is written out once a frame, however many were new.
pub(crate) struct GlyphTable {
    slot: u8,
    bold: bool,
    metrics: CellMetrics,
    /// Codepoint to its cell and advance. Cell 0 is the empty box of a character that is not here.
    glyphs: BTreeMap<u32, (u16, u8)>,
    /// What PocketJS reads now, and the cells drawn since
    atlas: Rc<Vec<u8>>,
    fresh: Vec<u8>,
}

impl GlyphTable {
    pub(crate) fn new(slot: u8, size: u8, bold: bool) -> Self {
        Self {
            slot,
            bold,
            metrics: CellMetrics::new(size),
            glyphs: BTreeMap::from([(TOFU_CP, (0, size))]),
            atlas: Rc::new(Vec::new()),
            fresh: vec![0; CellMetrics::new(size).bytes()],
        }
    }

    pub(crate) fn is_for(&self, slot: u8) -> bool {
        self.slot == slot
    }

    /// The advance of each character of `text`, drawing the ones that are not here yet.
    pub(crate) fn advances(&mut self, text: &str, fonts: &RuntimeFontProvider) -> Vec<u8> {
        let mut missing: Vec<u32> = text
            .chars()
            .map(u32::from)
            .filter(|cp| !self.glyphs.contains_key(cp))
            .collect();
        missing.sort_unstable();
        missing.dedup();
        missing.truncate(usize::from(u16::MAX) - self.glyphs.len());
        self.draw(&missing, fonts);
        text.chars()
            .map(|ch| {
                let glyph = self.glyphs.get(&u32::from(ch));
                glyph.map_or(self.metrics.size, |&(_, advance)| advance)
            })
            .collect()
    }

    fn draw(&mut self, missing: &[u32], fonts: &RuntimeFontProvider) {
        let threads = thread::available_parallelism().map_or(1, |n| n.get().min(4));
        let share = missing.len().div_ceil(threads).max(GLYPHS_PER_THREAD);
        let (bold, metrics) = (self.bold, self.metrics);
        let parts: Vec<_> = if missing.len() <= share {
            vec![fonts.draw_glyphs(missing, bold, metrics)]
        } else {
            thread::scope(|scope| {
                let parts: Vec<_> = missing
                    .chunks(share)
                    .map(|cps| scope.spawn(move || fonts.draw_glyphs(cps, bold, metrics)))
                    .collect();
                let join = |part: thread::ScopedJoinHandle<_>| {
                    part.join().expect("a thread that draws glyphs panicked")
                };
                parts.into_iter().map(join).collect()
            })
        };
        let mut cps = missing.iter();
        for (cells, advances) in parts {
            self.fresh.extend_from_slice(&cells);
            for (advance, &cp) in advances.into_iter().zip(cps.by_ref()) {
                let cell = self.glyphs.len() as u16;
                self.glyphs.insert(cp, (cell, advance));
            }
        }
    }

    /// The atlas with the glyphs drawn since the last call, or `None` when there were none.
    pub(crate) fn take_atlas(&mut self) -> Option<Rc<Vec<u8>>> {
        if self.fresh.is_empty() {
            return None;
        }
        let bytes = self.metrics.bytes();
        let count = self.glyphs.len();
        let held = count * bytes - self.fresh.len();
        let old = &self.atlas[self.atlas.len() - held..];
        let mut out = Vec::with_capacity(HEADER + count * CMAP_ENTRY + count * bytes);
        out.extend_from_slice(&ATLAS_MAGIC.to_le_bytes());
        out.extend_from_slice(&ATLAS_VERSION.to_le_bytes());
        out.extend_from_slice(&(count as u16).to_le_bytes());
        let CellMetrics {
            size,
            width,
            height,
        } = self.metrics;
        let flags = if self.bold { FLAG_BOLD } else { 0 };
        out.extend_from_slice(&[width, height, size, height, self.slot, flags, DENSITY, 0]);
        for (cp, &(cell, advance)) in &self.glyphs {
            out.extend_from_slice(&cp.to_le_bytes());
            out.extend_from_slice(&cell.to_le_bytes());
            out.extend_from_slice(&[advance, 0]);
        }
        out.extend_from_slice(old);
        out.append(&mut self.fresh);
        self.fresh = Vec::new();
        self.atlas = Rc::new(out);
        Some(Rc::clone(&self.atlas))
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

#[cfg(test)]
mod tests {
    use super::*;

    fn cell(atlas: &[u8], cp: u32, metrics: CellMetrics) -> (Vec<u8>, u8) {
        let count = usize::from(u16::from_le_bytes([atlas[6], atlas[7]]));
        let cells = HEADER + count * CMAP_ENTRY;
        let entry = atlas[HEADER..cells]
            .as_chunks::<CMAP_ENTRY>()
            .0
            .iter()
            .find(|entry| entry[..4] == cp.to_le_bytes())
            .expect("the character has an entry");
        let at = cells + usize::from(u16::from_le_bytes([entry[4], entry[5]])) * metrics.bytes();
        (atlas[at..at + metrics.bytes()].to_vec(), entry[6])
    }

    #[test]
    fn glyphs_stay_as_they_were_drawn_when_more_arrive() {
        let fonts = RuntimeFontProvider::load_system();
        let mut table = GlyphTable::new(44, 12, false);
        let metrics = CellMetrics::new(12);

        let first = table.advances("铁锭A", &fonts);
        let before = table.take_atlas().expect("three glyphs are new");
        assert!(table.take_atlas().is_none(), "nothing came since");
        assert_eq!(first.len(), 3);

        // Enough for several threads, among them characters that are here already
        let many: String = ('一'..='龥').step_by(64).chain("铁A".chars()).collect();
        table.advances(&many, &fonts);
        let after = table.take_atlas().expect("most are new");
        for ch in "铁锭A".chars() {
            let cp = u32::from(ch);
            assert_eq!(cell(&before, cp, metrics), cell(&after, cp, metrics));
        }
        assert_eq!(table.advances("铁锭A", &fonts), first);
        assert_eq!(
            cell(&after, TOFU_CP, metrics),
            (vec![0; metrics.bytes()], 12)
        );

        let mut alone = GlyphTable::new(44, 12, false);
        alone.advances("龟", &fonts);
        table.advances("龟", &fonts);
        let cp = u32::from('龟');
        assert_eq!(
            cell(&alone.take_atlas().expect("new"), cp, metrics),
            cell(&table.take_atlas().unwrap_or(after), cp, metrics)
        );
    }
}
