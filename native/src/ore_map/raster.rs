//! Paints explored terrain, every tile of one ore and the map markers.

use super::{
    MAP_H, MAP_W, MapViewport, RawOreScan, Spot,
    biomes::{Biomes, KINDS, SKY},
    tiles::Tiles,
};

type Rgb = [u8; 3];

/// Smallest on-canvas size of one tile, so single tiles stay visible on the full world.
const MIN_MARK: i32 = 4;
const UNEXPLORED: u8 = 11;
const CAVE: u8 = 12;
/// Terrain codes run to `CAVE`; anything above is drawn as stone.
const CODES: usize = CAVE as usize + 2;
const OUTLINE: Rgb = [14, 9, 9];

struct Canvas {
    rgba: Vec<u8>,
    w: i32,
    h: i32,
}

impl Canvas {
    fn put(&mut self, x: i32, y: i32, rgb: Rgb) {
        if (0..self.w).contains(&x) && (0..self.h).contains(&y) {
            let i = (y * self.w + x) as usize * 4;
            self.rgba[i..i + 3].copy_from_slice(&rgb);
        }
    }

    fn fill(&mut self, x0: i32, y0: i32, x1: i32, y1: i32, rgb: Rgb) {
        let (x0, x1) = (x0.max(0), x1.min(self.w));
        if x0 >= x1 {
            return;
        }
        for y in y0.max(0)..y1.min(self.h) {
            let start = (y * self.w + x0) as usize * 4;
            let row = &mut self.rgba[start..start + (x1 - x0) as usize * 4];
            for pixel in row.as_chunks_mut::<4>().0 {
                pixel[..3].copy_from_slice(&rgb);
            }
        }
    }
}

pub(super) struct Picture<'a> {
    pub scan: &'a RawOreScan,
    pub terrain: &'a [u8],
    /// Draw the biomes with this one lit up, instead of the terrain.
    pub biome: Option<(&'a Biomes, u8)>,
    pub tiles: &'a Tiles,
    pub color: Rgb,
    /// Two-by-two treasures get a beacon instead of tile squares.
    pub beacons: Option<Beacon>,
    pub spots: &'a [Spot],
    pub player: (f32, f32),
    /// The block the reader picked. The route leads there instead of to the first spot.
    pub focus: Option<(u32, u32)>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Beacon {
    Heart,
    Diamond,
}

pub(super) fn paint(picture: &Picture<'_>, view: MapViewport) -> Vec<u8> {
    let mut canvas = Canvas {
        rgba: vec![255; (MAP_W * MAP_H * 4) as usize],
        w: MAP_W as i32,
        h: MAP_H as i32,
    };
    let scan = picture.scan;
    match picture.biome {
        Some((biomes, code)) => paint_biomes(&mut canvas, scan, biomes, code, view),
        None => paint_terrain(&mut canvas, scan, picture.terrain, view),
    }
    if let Some(beacon) = picture.beacons {
        paint_beacons(&mut canvas, picture, view, beacon);
    } else {
        paint_tiles(&mut canvas, picture, view);
    }

    let player = view.to_px(picture.player.0, picture.player.1);
    let focus = picture.focus.map(|tile| block_rect(picture, view, tile));
    let first = picture.spots.first();
    let goal = focus
        .map(|(left, top, right, bottom)| ((left + right) / 2, (top + bottom) / 2))
        .or_else(|| first.map(|spot| view.to_px(spot.norm_x, spot.norm_y)));
    if let Some(goal) = goal {
        draw_dotted_line(&mut canvas, player, goal);
    }
    let spawn = view.to_px(scan.spawn_x, scan.spawn_y);
    draw_diamond(&mut canvas, spawn, 10, [250, 224, 132], [58, 35, 18]);
    for (rank, spot) in picture.spots.iter().enumerate().rev() {
        let target = view.to_px(spot.norm_x, spot.norm_y);
        draw_numbered_pin(&mut canvas, target, rank as u8 + 1);
    }
    draw_player_marker(&mut canvas, player.0, player.1);
    if let Some(rect) = focus {
        draw_focus(&mut canvas, rect);
    }
    canvas.rgba
}

/// Left, top, right and bottom of a block on the canvas, treasures being two by two.
fn block_rect(
    picture: &Picture<'_>,
    view: MapViewport,
    (x, y): (u32, u32),
) -> (i32, i32, i32, i32) {
    let side = if picture.beacons.is_some() { 2 } else { 1 };
    let at = |x: u32, y: u32| {
        view.to_px(
            x as f32 / picture.scan.max_tiles_x as f32,
            y as f32 / picture.scan.max_tiles_y as f32,
        )
    };
    let ((left, top), (right, bottom)) = (at(x, y), at(x + side, y + side));
    (left, top, right, bottom)
}

/// Four gold corners around the chosen block, never closer than the smallest readable frame.
fn draw_focus(canvas: &mut Canvas, (left, top, right, bottom): (i32, i32, i32, i32)) {
    const GOLD: Rgb = [255, 214, 90];
    let (cx, cy) = ((left + right) / 2, (top + bottom) / 2);
    let half_w = ((right - left) / 2 + 6).max(18);
    let half_h = ((bottom - top) / 2 + 6).max(18);
    let arm = (half_w.min(half_h) / 2).min(16);
    for (grow, rgb) in [(2, OUTLINE), (0, GOLD)] {
        for (sx, sy) in [(-1, -1), (1, -1), (-1, 1), (1, 1)] {
            // Both arms start at the corner and run inwards.
            let (x, y) = (cx + sx * half_w, cy + sy * half_h);
            let (x0, x1) = (x.min(x - sx * arm), x.max(x - sx * arm));
            let (y0, y1) = (y.min(y - sy * arm), y.max(y - sy * arm));
            canvas.fill(x0 - grow, y - 2 - grow, x1 + grow, y + 2 + grow, rgb);
            canvas.fill(x - 2 - grow, y0 - grow, x + 2 + grow, y1 + grow, rgb);
        }
    }
}

fn terrain_rgb(code: u8) -> [f32; 3] {
    match code {
        0 => [78.0, 98.0, 124.0],   // Sky
        1 => [98.0, 94.0, 60.0],    // Forest
        2 => [112.0, 130.0, 142.0], // Snow
        3 => [140.0, 118.0, 76.0],  // Desert
        4 => [58.0, 88.0, 50.0],    // Jungle
        5 => [88.0, 56.0, 82.0],    // Corruption and crimson
        6 => [122.0, 104.0, 138.0], // Hallow
        7 => [42.0, 78.0, 106.0],   // Ocean and sunken sea
        8 => [60.0, 64.0, 92.0],    // Dungeon, granite, astral
        10 => [86.0, 38.0, 30.0],   // Underworld
        CAVE => [38.0, 31.0, 28.0],
        _ => [86.0, 76.0, 68.0], // Stone
    }
}

/// Unexplored ground only tells how deep it is, never what is there.
const FOG: [[f32; 3]; 4] = [
    [19.0, 25.0, 37.0],
    [31.0, 25.0, 21.0],
    [21.0, 19.0, 23.0],
    [40.0, 18.0, 16.0],
];

fn paint_terrain(canvas: &mut Canvas, scan: &RawOreScan, terrain: &[u8], view: MapViewport) {
    let (x0, y0, span_x, span_y) = view.bounds();
    let (cols, rows) = scan.terrain_size();
    let cell = |norm: f32, tiles: u32| {
        (0.0..1.0)
            .contains(&norm)
            .then(|| (norm * tiles as f32) as usize / scan.terrain_step as usize)
    };
    let columns: Vec<Option<usize>> = (0..MAP_W)
        .map(|px| {
            let x = x0 + (px as f32 + 0.5) / MAP_W as f32 * span_x;
            cell(x, scan.max_tiles_x).filter(|&col| col < cols)
        })
        .collect();
    let lines = [scan.surface_y, scan.rock_y, scan.hell_y].map(|depth| view.to_px(0.5, depth).1);
    let dash = |v: f32| v * 0.7 + 45.0;
    let mut above: Option<usize> = None;
    for py in 0..MAP_H {
        let y = y0 + (py as f32 + 0.5) / MAP_H as f32 * span_y;
        let row = cell(y, scan.max_tiles_y).filter(|&row| row < rows);
        let strata = lines.contains(&(py as i32));
        // Deeper stone gets darker, which separates the layers without a legend.
        let deep =
            ((y - scan.surface_y) / (scan.hell_y - scan.surface_y).max(0.05)).clamp(0.0, 1.0);
        let fog = FOG[scan.layer(y * scan.max_tiles_y as f32)];
        // Every color this line can show, so a pixel is one lookup: plain, ground line, and
        // both again under a strata dash.
        let shades: [[[u8; 4]; 4]; CODES] = std::array::from_fn(|code| {
            let rgb = match code as u8 {
                UNEXPLORED => fog,
                9 => terrain_rgb(9).map(|v| v * (1.0 - deep * 0.24)),
                code => terrain_rgb(code),
            };
            // The ground line reads better with one dark edge under the sky.
            let edge = match code as u8 {
                0 | 9 | UNEXPLORED => rgb,
                _ => rgb.map(|v| v * 0.6),
            };
            [rgb, edge, rgb.map(dash), edge.map(dash)].map(|rgb| {
                let [r, g, b] = rgb.map(|v| v as u8);
                [r, g, b, 255]
            })
        });
        let cells = |row: usize| &terrain[row * cols..(row + 1) * cols];
        let sky = above.filter(|&up| Some(up) != row).map(cells);
        let start = (py * MAP_W * 4) as usize;
        let pixels = canvas.rgba[start..][..MAP_W as usize * 4]
            .as_chunks_mut::<4>()
            .0;
        let Some(row_cells) = row.map(cells) else {
            pixels.fill([0, 0, 0, 255]);
            above = row;
            continue;
        };
        for (px, (pixel, col)) in pixels.iter_mut().zip(&columns).enumerate() {
            *pixel = col.map_or([0, 0, 0, 255], |col| {
                let edge = sky.is_some_and(|sky| sky[col] == 0);
                let dashed = strata && (px / 6).is_multiple_of(2);
                shades[usize::from(row_cells[col]).min(CODES - 1)]
                    [usize::from(edge) + 2 * usize::from(dashed)]
            });
        }
        above = row;
    }
}

/// Every biome in a dim shade of its color, the chosen one bright with a pale rim.
fn paint_biomes(
    canvas: &mut Canvas,
    scan: &RawOreScan,
    biomes: &Biomes,
    chosen: u8,
    view: MapViewport,
) {
    const VOID: Rgb = [0, 0, 0];
    const RIM: Rgb = [255, 246, 214];
    let (x0, y0, span_x, span_y) = view.bounds();
    let index = |norm: f32, tiles: u32| {
        (0.0..1.0)
            .contains(&norm)
            .then(|| (norm * tiles as f32) as usize / biomes.step as usize)
    };
    let dim: [Rgb; KINDS.len()] = std::array::from_fn(|code| {
        let rgb = KINDS[code].color;
        if code == usize::from(SKY) {
            return [24, 33, 50];
        }
        // Towards a dark grey, so neighbours stay apart but the chosen one leads.
        rgb.map(|v| (f32::from(v) * 0.3 + 24.0) as u8)
    });
    let columns: Vec<_> = (0..MAP_W)
        .map(|px| {
            let x = x0 + (px as f32 + 0.5) / MAP_W as f32 * span_x;
            index(x, scan.max_tiles_x).filter(|&col| col < biomes.cols)
        })
        .collect();
    let code_at =
        |row: Option<usize>, col: Option<usize>| Some(biomes.cells[row? * biomes.cols + col?]);
    let row_at = |py: i32| {
        let y = y0 + (py as f32 + 0.5) / MAP_H as f32 * span_y;
        index(y, scan.max_tiles_y).filter(|&row| row < biomes.rows)
    };
    for py in 0..canvas.h {
        let row = row_at(py);
        let (above, below) = (row_at(py - 2), row_at(py + 2));
        for px in 0..canvas.w {
            let at = |px: i32| columns.get(px as usize).copied().flatten();
            let col = at(px);
            let Some(code) = code_at(row, col) else {
                canvas.put(px, py, VOID);
                continue;
            };
            let edge = code == chosen
                && [
                    code_at(above, col),
                    code_at(below, col),
                    code_at(row, at(px - 2)),
                    code_at(row, at(px + 2)),
                ]
                .iter()
                .any(|near| near.is_some_and(|near| near != chosen));
            canvas.put(
                px,
                py,
                if edge {
                    RIM
                } else if code == chosen {
                    KINDS[usize::from(code)].color
                } else {
                    dim[usize::from(code)]
                },
            );
        }
    }
    for depth in [scan.surface_y, scan.rock_y, scan.hell_y] {
        let y = view.to_px(0.5, depth).1;
        for px in (0..canvas.w).step_by(12) {
            canvas.fill(px, y, px + 6, y + 1, [150, 140, 120]);
        }
    }
}

/// Every run as solid squares: a dark outline first, then the ore color on top.
fn paint_tiles(canvas: &mut Canvas, picture: &Picture<'_>, view: MapViewport) {
    let (width, height) = (
        picture.scan.max_tiles_x as f32,
        picture.scan.max_tiles_y as f32,
    );
    let (x0, _, span_x, span_y) = view.bounds();
    let from = (x0 * width - 2.0).max(0.0) as u32;
    let to = ((x0 + span_x) * width + 2.0).max(0.0) as u32;
    let runs = picture.tiles.columns(from, to);
    let tile_w = MAP_W as f32 / (span_x * width);
    let tile_h = MAP_H as f32 / (span_y * height);
    let edge = if tile_w >= 8.0 { 2 } else { 1 };
    // Shared edges are rounded once, so neighbouring tiles meet without gaps.
    let rect = |x: u32, y: u32, len: u32| {
        let (left, top) = view.to_px(x as f32 / width, y as f32 / height);
        let (right, bottom) = view.to_px((x + 1) as f32 / width, (y + len) as f32 / height);
        // Tiles smaller than a mark grow evenly around their center.
        let grow = |a: i32, b: i32| match MIN_MARK - (b - a) {
            missing if missing > 0 => (a - missing / 2, a - missing / 2 + MIN_MARK),
            _ => (a, b),
        };
        let ((left, right), (top, bottom)) = (grow(left, right), grow(top, bottom));
        (left, top, right, bottom)
    };
    for run in runs {
        let (l, t, r, b) = rect(run.x, run.y, run.len);
        canvas.fill(l - edge, t - edge, r + edge, b + edge, OUTLINE);
    }
    let shade = |k: f32| picture.color.map(|v| (f32::from(v) * k) as u8);
    let light = picture.color.map(|v| v + (255 - v) / 2);
    for run in runs {
        let (l, t, r, b) = rect(run.x, run.y, run.len);
        canvas.fill(l, t, r, b, picture.color);
        if tile_w < 8.0 || tile_h < 8.0 {
            continue;
        }
        // Close up, each block gets its own bevel and can be counted.
        for y in run.y..run.y + run.len {
            let (l, t, r, b) = rect(run.x, y, 1);
            canvas.fill(l, b - 2, r, b, shade(0.6));
            canvas.fill(r - 2, t, r, b, shade(0.6));
            canvas.fill(l, t, r - 2, t + 2, light);
        }
    }
}

fn paint_beacons(canvas: &mut Canvas, picture: &Picture<'_>, view: MapViewport, beacon: Beacon) {
    let detailed = view.zoom >= 2.0;
    for run in &picture.tiles.runs {
        for y in run.y..run.y + run.len {
            let (cx, cy) = view.to_px(
                (run.x as f32 + 1.0) / picture.scan.max_tiles_x as f32,
                (y as f32 + 1.0) / picture.scan.max_tiles_y as f32,
            );
            if !(-20..canvas.w + 20).contains(&cx) || !(-20..canvas.h + 20).contains(&cy) {
                continue;
            }
            match beacon {
                Beacon::Heart => draw_heart_beacon(canvas, (cx, cy), detailed),
                Beacon::Diamond => {
                    let r = if detailed { 9 } else { 6 };
                    draw_diamond(canvas, (cx, cy), r, picture.color, [28, 36, 16]);
                }
            }
        }
    }
}

fn draw_dotted_line(canvas: &mut Canvas, a: (i32, i32), b: (i32, i32)) {
    let dx = (b.0 - a.0) as f32;
    let dy = (b.1 - a.1) as f32;
    let dist = (dx * dx + dy * dy).sqrt();
    if dist < 16.0 {
        return;
    }
    let steps = (dist / 5.0).round() as i32;
    for s in 2..(steps - 2) {
        if s % 2 != 0 {
            continue;
        }
        let t = s as f32 / steps as f32;
        let x = (a.0 as f32 + dx * t).round() as i32;
        let y = (a.1 as f32 + dy * t).round() as i32;
        for offset in -1..=1 {
            canvas.put(x + offset, y + 2, [48, 22, 14]);
            canvas.put(x + offset, y, [255, 240, 186]);
            canvas.put(x + offset, y + 1, [255, 240, 186]);
        }
    }
}

/// Draws a crisp glowing pixel-art Life Crystal heart beacon (`5x5` overview / `9x9` zoomed).
fn draw_heart_beacon(canvas: &mut Canvas, center: (i32, i32), detailed: bool) {
    let (cx, cy) = center;
    let outline = [54, 12, 26];
    let fill = [255, 71, 126];
    let glow = [255, 182, 208];
    let spec = [255, 246, 250];
    let sprite: &[&str] = if detailed {
        &[
            "..OO.OO..",
            ".O*FFOFO.",
            "O*FFFFFFO",
            "OFFFFFFFO",
            ".OFFFFFO.",
            "..OFFFO..",
            "...OFO...",
            "....O....",
        ]
    } else {
        &[".O.O.", "O*FFO", "OFFFO", ".OFO.", "..O.."]
    };
    let half_h = (sprite.len() as i32) / 2;
    let half_w = (sprite[0].len() as i32) / 2;
    for (ry, row) in sprite.iter().enumerate() {
        for (rx, ch) in row.bytes().enumerate() {
            let rgb = match ch {
                b'O' => outline,
                b'F' => fill,
                b'*' => spec,
                b'G' => glow,
                _ => continue,
            };
            for y in 0..2 {
                for x in 0..2 {
                    canvas.put(
                        cx + (rx as i32 - half_w) * 2 + x,
                        cy + (ry as i32 - half_h) * 2 + y,
                        rgb,
                    );
                }
            }
        }
    }
}

fn draw_diamond(canvas: &mut Canvas, center: (i32, i32), r: i32, fill: [u8; 3], border: [u8; 3]) {
    let (cx, cy) = center;
    for dy in -r..=r {
        for dx in -r..=r {
            let d = dx.abs() + dy.abs();
            if d == r {
                canvas.put(cx + dx, cy + dy, border);
            } else if d < r {
                canvas.put(cx + dx, cy + dy, fill);
            }
        }
    }
}

fn draw_player_marker(canvas: &mut Canvas, cx: i32, cy: i32) {
    let dark = [40, 12, 12];
    let red = [235, 58, 58];
    let ivory = [255, 250, 235];
    for d in -16i32..=16 {
        if d.abs() >= 8 {
            canvas.put(cx + d, cy - 1, dark);
            canvas.put(cx + d, cy, ivory);
            canvas.put(cx + d, cy + 1, dark);
            canvas.put(cx - 1, cy + d, dark);
            canvas.put(cx, cy + d, ivory);
            canvas.put(cx + 1, cy + d, dark);
        }
    }
    for dy in -8i32..=8 {
        for dx in -8i32..=8 {
            let d2 = dx * dx + dy * dy;
            if d2 <= 16 {
                canvas.put(cx + dx, cy + dy, ivory);
            } else if d2 <= 40 {
                canvas.put(cx + dx, cy + dy, red);
            } else if d2 <= 64 {
                canvas.put(cx + dx, cy + dy, dark);
            }
        }
    }
}

fn draw_numbered_pin(canvas: &mut Canvas, center: (i32, i32), digit: u8) {
    // The disc floats above its target so the marked tiles stay visible.
    let (cx, tip) = center;
    let cy = tip - 32;
    let (fill, ring) = if digit == 1 {
        ([178, 36, 32], [255, 228, 138]) // #1: crimson wax + gold rim
    } else {
        ([92, 58, 30], [235, 214, 168]) // #2/#3: bronze + cream rim
    };
    let dark = [38, 18, 10];
    let ivory = [255, 250, 236];

    for rise in 5i32..=18 {
        let half = (rise - 5) / 2;
        for dx in -half - 1..=half + 1 {
            let rgb = if dx.abs() > half { dark } else { ring };
            canvas.put(cx + dx, tip - rise, rgb);
        }
    }
    for dy in -18i32..=18 {
        for dx in -18i32..=18 {
            let d2 = dx * dx + dy * dy;
            if d2 <= 225 {
                canvas.put(cx + dx, cy + dy, fill);
            } else if d2 <= 289 {
                canvas.put(cx + dx, cy + dy, ring);
            } else if d2 <= 324 {
                canvas.put(cx + dx, cy + dy, dark);
            }
        }
    }

    // Crisp 5x7 pixel bitmap digits '1', '2', '3'
    let glyph: &[&str] = match digit {
        1 => &[
            "..#..", ".##..", "..#..", "..#..", "..#..", "..#..", ".###.",
        ],
        2 => &[
            ".###.", "#...#", "....#", "..##.", ".#...", "#....", "#####",
        ],
        _ => &[
            ".###.", "#...#", "....#", "..##.", "....#", "#...#", ".###.",
        ],
    };
    for (row_i, row) in glyph.iter().enumerate() {
        for (col_i, ch) in row.bytes().enumerate() {
            if ch == b'#' {
                for y in -1..=1 {
                    for x in -1..=1 {
                        canvas.put(
                            cx + (col_i as i32 - 2) * 3 + x,
                            cy + (row_i as i32 - 3) * 3 + y,
                            ivory,
                        );
                    }
                }
            }
        }
    }
}
