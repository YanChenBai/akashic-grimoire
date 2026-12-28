//! Dynamic Windows system CJK font rasterizer emitting PocketJS FONT ATLAS v3 blobs.

use std::{cell::OnceCell, collections::HashMap, fs};

use fontdue::{Font, FontSettings};

const ATLAS_MAGIC: u32 = 0x4146_4344;
const ATLAS_VERSION: u16 = 3;
const FLAG_BOLD: u8 = 1;
const TOFU_CP: u32 = 0xFFFD;

type GlyphCacheKey = (u32, u8, bool, u8);

/// Loads Microsoft YaHei (`msyh.ttc` / `msyhbd.ttc`) from Windows Fonts for runtime CJK glyphs.
pub(crate) struct RuntimeFontProvider {
    regular: Option<Font>,
    bold: Option<Font>,
    /// Segoe UI Symbol, read the first time YaHei lacks a mark such as "✓".
    symbols: OnceCell<Option<Font>>,
    glyph_cache: HashMap<GlyphCacheKey, (u8, Vec<u8>)>,
}

impl RuntimeFontProvider {
    pub(crate) fn load_system() -> Self {
        let (regular, bold) = std::thread::scope(|s| {
            let bold_handle = s.spawn(|| {
                load_first_font(&[
                    r"C:\Windows\Fonts\msyhbd.ttc",
                    r"C:\Windows\Fonts\msyh.ttc",
                    r"C:\Windows\Fonts\arialbd.ttf",
                ])
            });
            let regular = load_first_font(&[
                r"C:\Windows\Fonts\msyh.ttc",
                r"C:\Windows\Fonts\simhei.ttf",
                r"C:\Windows\Fonts\arial.ttf",
            ]);
            let bold = bold_handle.join().ok().flatten();
            (regular, bold)
        });
        Self {
            regular,
            bold,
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
                    let font = if bold {
                        self.bold.as_ref().or(self.regular.as_ref())
                    } else {
                        self.regular.as_ref()
                    };
                    let ch = char::from_u32(cp).unwrap_or('\u{FFFD}');
                    let font = font.filter(|f| f.has_glyph(ch)).or_else(|| {
                        self.symbols
                            .get_or_init(|| load_first_font(&[r"C:\Windows\Fonts\seguisym.ttf"]))
                            .as_ref()
                            .filter(|f| f.has_glyph(ch))
                            .or(font)
                    });
                    let adv = if let Some(f) = font {
                        let (metrics, bitmap) = f.rasterize(ch, px_scale);
                        let adv = (metrics.advance_width / f32::from(density))
                            .round()
                            .clamp(1.0, f32::from(cell_w)) as u8;
                        let dst_x0 = metrics.xmin.max(0);
                        let dst_y0 = baseline_px - metrics.height as i32 - metrics.ymin;

                        for sy in 0..metrics.height {
                            let dy = dst_y0 + sy as i32;
                            if dy < 0 || dy >= phys_h as i32 {
                                continue;
                            }
                            for sx in 0..metrics.width {
                                let dx = dst_x0 + sx as i32;
                                if dx < 0 || dx >= phys_w as i32 {
                                    continue;
                                }
                                cell[dy as usize * phys_w + dx as usize] =
                                    bitmap[sy * metrics.width + sx];
                            }
                        }
                        adv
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

fn load_first_font(paths: &[&str]) -> Option<Font> {
    for p in paths {
        if let Ok(bytes) = fs::read(p)
            && let Ok(font) = Font::from_bytes(bytes, FontSettings::default())
        {
            return Some(font);
        }
    }
    None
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
