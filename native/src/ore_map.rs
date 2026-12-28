//! Vintage parchment world-biome atlas + ore density grid & exact point-treasure
//! locator (`1536x768` RGBA8) with interactive zoom/pan viewport, numbered `#1 / #2 / #3` pins,
//! and biome-aware directional mining guidance.

use std::{
    fs,
    path::{Path, PathBuf},
};

use pocket_spec::tex_format;
use pocketjs_core::Ui;
use serde::{Deserialize, Deserializer, Serialize};

fn deserialize_null_default<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    T: Default + Deserialize<'de>,
    D: Deserializer<'de>,
{
    Ok(Option::<T>::deserialize(deserializer)?.unwrap_or_default())
}

pub(crate) const MAP_W: u32 = 1536;
pub(crate) const MAP_H: u32 = 768;

/// Normalized zoom/pan viewport over `[0, 1] x [0, 1]` world coordinates.
#[derive(Clone, Copy, Debug)]
pub(crate) struct MapViewport {
    pub zoom: f32,
    pub center_x: f32,
    pub center_y: f32,
}

impl MapViewport {
    pub(crate) fn clamped(zoom: f32, center_x: f32, center_y: f32) -> Self {
        let zoom = if zoom.is_finite() {
            zoom.clamp(1.0, 8.0)
        } else {
            1.0
        };
        if zoom == 1.0 {
            return Self {
                zoom,
                center_x: 0.5,
                center_y: 0.5,
            };
        }
        let half = 0.5 / zoom;
        let cx = if center_x.is_finite() {
            center_x.clamp(-half, 1.0 + half)
        } else {
            0.5
        };
        let cy = if center_y.is_finite() {
            center_y.clamp(-half, 1.0 + half)
        } else {
            0.5
        };
        Self {
            zoom,
            center_x: cx,
            center_y: cy,
        }
    }

    #[inline]
    fn bounds(self) -> (f32, f32, f32) {
        let span = 1.0 / self.zoom;
        let nx0 = self.center_x - span * 0.5;
        let ny0 = self.center_y - span * 0.5;
        (nx0, ny0, span)
    }

    #[inline]
    fn to_px(self, nx: f32, ny: f32, w: usize, h: usize) -> (i32, i32) {
        let (nx0, ny0, span) = self.bounds();
        let px = ((nx - nx0) / span * w as f32).round() as i32;
        let py = ((ny - ny0) / span * h as f32).round() as i32;
        (px, py)
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawOreScan {
    world_name: String,
    max_tiles_x: u32,
    #[serde(default = "default_tiles_y")]
    max_tiles_y: u32,
    grid_w: usize,
    grid_h: usize,
    #[serde(default)]
    biome_w: usize,
    #[serde(default)]
    biome_h: usize,
    #[serde(default)]
    biome_map: String,
    surface_y: f32,
    rock_y: f32,
    hell_y: f32,
    spawn_x: f32,
    spawn_y: f32,
    player_x: f32,
    player_y: f32,
    #[serde(default)]
    scanned_at: String,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    ores: Vec<RawOreEntry>,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    structures: Vec<RawOreEntry>,
}

const fn default_tiles_y() -> u32 {
    2400
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawOreEntry {
    id: String,
    name: String,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    item_name: String,
    mod_key: String,
    color: String,
    total_tiles: u32,
    #[serde(default, deserialize_with = "deserialize_null_default")]
    grid: Vec<u32>,
    /// Exact flat tile coordinates `[x0, y0, x1, y1, ...]` for standalone 2x2 collectibles
    /// (e.g., Life Crystal, Life Fruit, Plantera Bulb) rendered as crisp point markers.
    #[serde(default, deserialize_with = "deserialize_null_default")]
    points: Vec<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OreZoneHint {
    pub dir_label: String,
    pub biome_label: String,
    pub depth_label: String,
    pub dist_label: String,
    pub coord_label: String,
    pub stars: u8,
    pub norm_x: f32,
    pub norm_y: f32,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OreSummaryItem {
    pub id: String,
    pub name: String,
    pub item_name: String,
    pub mod_key: String,
    pub color: String,
    pub abundance: String,
    pub is_point_treasure: bool,
    pub depth_pcts: [u32; 4],
    pub top_zones: Vec<OreZoneHint>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OreScanSummary {
    pub available: bool,
    pub world_name: String,
    pub world_size: &'static str,
    pub scanned_at: String,
    pub surface_y: f32,
    pub rock_y: f32,
    pub hell_y: f32,
    pub player_x: f32,
    pub player_y: f32,
    pub player_coord: String,
    pub ores: Vec<OreSummaryItem>,
    pub structures: Vec<OreSummaryItem>,
}

type RenderCacheKey = (String, u32, i32, i32, u32, u32, u32);

/// Holds the latest world ore scan and renders interactive `1536x768` zoomed/panned maps in-place.
pub(crate) struct OreMapStore {
    resource_root: PathBuf,
    scan: Option<RawOreScan>,
    player_x: f32,
    player_y: f32,
    scan_rev: u32,
    tiles: [i32; 6],
    last_render_key: Option<RenderCacheKey>,
}

impl OreMapStore {
    pub(crate) fn new(resource_root: PathBuf) -> Self {
        let mut store = Self {
            resource_root,
            scan: None,
            player_x: 0.5,
            player_y: 0.25,
            scan_rev: 0,
            tiles: [-1; 6],
            last_render_key: None,
        };
        store.reload();
        store
    }

    pub(crate) fn reload(&mut self) -> bool {
        let path = self.resource_root.join("data").join("ore_scan.json");
        let Some(parsed) = load_scan_file(&path) else {
            return false;
        };
        self.player_x = parsed.player_x.clamp(0.0, 1.0);
        self.player_y = parsed.player_y.clamp(0.0, 1.0);
        self.scan = Some(parsed);
        self.scan_rev = self.scan_rev.wrapping_add(1);
        self.last_render_key = None;
        true
    }

    pub(crate) fn set_player_pos(&mut self, x: f32, y: f32) {
        self.player_x = x.clamp(0.0, 1.0);
        self.player_y = y.clamp(0.0, 1.0);
    }

    pub(crate) fn hover_label(&self, u: f32, v: f32) -> Option<String> {
        let scan = self.scan.as_ref()?;
        let (id, _, _, _, zoom, cx, cy) = self.last_render_key.as_ref()?;
        let ore = scan
            .ores
            .iter()
            .find(|o| &o.id == id && o.points.is_empty())?;
        let view = MapViewport::clamped(
            f32::from_bits(*zoom),
            f32::from_bits(*cx),
            f32::from_bits(*cy),
        );
        let (x0, y0, span) = view.bounds();
        let (nx, ny) = (x0 + u * span, y0 + v * span);
        if !(0.0..1.0).contains(&nx) || !(0.0..1.0).contains(&ny) {
            return None;
        }
        let gx = (nx * scan.grid_w as f32).floor();
        let gy = (ny * scan.grid_h as f32).floor();
        let count = *ore.grid.get(gy as usize * scan.grid_w + gx as usize)?;
        if count == 0 {
            return None;
        }
        let x = (gx + 0.5) / scan.grid_w as f32;
        let y = (gy + 0.5) / scan.grid_h as f32;
        let coord = world_coord_label(
            x,
            y,
            scan.max_tiles_x,
            scan.max_tiles_y,
            scan.surface_y,
            scan.rock_y,
            scan.hell_y,
        );
        let dx = (x - self.player_x) * scan.max_tiles_x as f32;
        let dy = (y - self.player_y) * scan.max_tiles_y as f32;
        let width = scan.max_tiles_x as f32 / scan.grid_w as f32;
        let height = scan.max_tiles_y as f32 / scan.grid_h as f32;
        Some(format!(
            "{}    本区 {} 块    范围约 {:.0}×{:.0} 格    区域中心 {}    距你约 {:.0} 格",
            ore.name,
            count,
            width,
            height,
            coord,
            dx.hypot(dy)
        ))
    }

    pub(crate) fn summary(&self) -> OreScanSummary {
        let Some(scan) = &self.scan else {
            return OreScanSummary {
                available: false,
                world_name: String::new(),
                world_size: "",
                scanned_at: String::new(),
                surface_y: 0.25,
                rock_y: 0.42,
                hell_y: 0.90,
                player_x: self.player_x,
                player_y: self.player_y,
                player_coord: String::new(),
                ores: Vec::new(),
                structures: Vec::new(),
            };
        };

        let world_size = if scan.max_tiles_x >= 7500 {
            "大世界"
        } else if scan.max_tiles_x >= 5500 {
            "中世界"
        } else {
            "小世界"
        };

        let ores = scan
            .ores
            .iter()
            .map(|ore| self.summarize_entry(scan, ore, false))
            .collect();
        let structures = scan
            .structures
            .iter()
            .map(|st| self.summarize_entry(scan, st, true))
            .collect();

        OreScanSummary {
            available: true,
            world_name: scan.world_name.clone(),
            world_size,
            scanned_at: scan.scanned_at.clone(),
            surface_y: scan.surface_y,
            rock_y: scan.rock_y,
            hell_y: scan.hell_y,
            player_x: self.player_x,
            player_y: self.player_y,
            player_coord: world_coord_label(
                self.player_x,
                self.player_y,
                scan.max_tiles_x,
                scan.max_tiles_y,
                scan.surface_y,
                scan.rock_y,
                scan.hell_y,
            ),
            ores,
            structures,
        }
    }

    fn summarize_entry(
        &self,
        scan: &RawOreScan,
        ore: &RawOreEntry,
        is_structure: bool,
    ) -> OreSummaryItem {
        let is_point_treasure = ore.points.len() >= 2;
        let depth_pcts = if is_point_treasure {
            compute_point_depth_pcts(
                &ore.points,
                scan.max_tiles_y,
                scan.surface_y,
                scan.rock_y,
                scan.hell_y,
            )
        } else {
            compute_depth_pcts(
                &ore.grid,
                scan.grid_w,
                scan.grid_h,
                scan.surface_y,
                scan.rock_y,
                scan.hell_y,
            )
        };

        let top_zones: Vec<OreZoneHint> = if is_point_treasure {
            let nearest = find_nearest_points(
                &ore.points,
                scan.max_tiles_x,
                scan.max_tiles_y,
                self.player_x,
                self.player_y,
                3,
            );
            nearest
                .into_iter()
                .enumerate()
                .map(|(rank, (nx, ny))| {
                    let biome_code = sample_biome_code(scan, nx, ny);
                    OreZoneHint {
                        dir_label: relative_dir_label(self.player_x, self.player_y, nx, ny),
                        biome_label: biome_display_name(biome_code, nx).to_owned(),
                        depth_label: depth_layer_label(
                            ny,
                            scan.surface_y,
                            scan.rock_y,
                            scan.hell_y,
                        ),
                        dist_label: exact_distance_label(
                            (self.player_x, self.player_y),
                            (nx, ny),
                            scan.max_tiles_x,
                            scan.max_tiles_y,
                        ),
                        coord_label: world_coord_label(
                            nx,
                            ny,
                            scan.max_tiles_x,
                            scan.max_tiles_y,
                            scan.surface_y,
                            scan.rock_y,
                            scan.hell_y,
                        ),
                        stars: 5u8.saturating_sub(rank as u8).max(3),
                        norm_x: nx,
                        norm_y: ny,
                    }
                })
                .collect()
        } else {
            let blurred = blur_ore_grid(&ore.grid, scan.grid_w, scan.grid_h);
            let peaks = find_top_peaks(&blurred, scan.grid_w, 3);
            let max_val = peaks.first().map_or(1.0, |p| p.2).max(1e-4);
            peaks
                .into_iter()
                .map(|(gx, gy, val)| {
                    let nx = (gx as f32 + 0.5) / scan.grid_w as f32;
                    let ny = (gy as f32 + 0.5) / scan.grid_h as f32;
                    let stars = ((val / max_val) * 4.0).round().clamp(0.0, 4.0) as u8 + 1;
                    let biome_code = sample_biome_code(scan, nx, ny);
                    OreZoneHint {
                        dir_label: relative_dir_label(self.player_x, self.player_y, nx, ny),
                        biome_label: biome_display_name(biome_code, nx).to_owned(),
                        depth_label: depth_layer_label(
                            ny,
                            scan.surface_y,
                            scan.rock_y,
                            scan.hell_y,
                        ),
                        dist_label: approx_distance_label(
                            (self.player_x, self.player_y),
                            (nx, ny),
                            scan.max_tiles_x,
                            scan.max_tiles_y,
                        ),
                        coord_label: world_coord_label(
                            nx,
                            ny,
                            scan.max_tiles_x,
                            scan.max_tiles_y,
                            scan.surface_y,
                            scan.rock_y,
                            scan.hell_y,
                        ),
                        stars,
                        norm_x: nx,
                        norm_y: ny,
                    }
                })
                .collect()
        };

        let abundance = if is_point_treasure {
            format!("剩余 {} 颗", ore.points.len() / 2)
        } else if is_structure {
            match top_zones.len() {
                0 | 1 => "单处遗迹".to_owned(),
                2 => "2 处区域".to_owned(),
                _ => "多处分布".to_owned(),
            }
        } else if ore.total_tiles >= 20_000 {
            "极丰富".to_owned()
        } else if ore.total_tiles >= 6_000 {
            "丰富".to_owned()
        } else if ore.total_tiles >= 1_200 {
            "中等".to_owned()
        } else {
            "稀有".to_owned()
        };

        OreSummaryItem {
            id: ore.id.clone(),
            name: ore.name.clone(),
            item_name: if ore.item_name.is_empty() {
                ore.name.clone()
            } else {
                ore.item_name.clone()
            },
            mod_key: ore.mod_key.clone(),
            color: ore.color.clone(),
            abundance,
            is_point_treasure,
            depth_pcts,
            top_zones,
        }
    }

    /// Renders (or updates in-place) the `1536x768` RGBA8 map texture for `(ore_id, view)`.
    /// Reuse the six atlas tiles across pans and zooms.
    pub(crate) fn render_texture(
        &mut self,
        ui: &mut Ui,
        ore_id: &str,
        view: MapViewport,
    ) -> Option<[i32; 6]> {
        let scan = self.scan.as_ref()?;
        let vp = MapViewport::clamped(view.zoom, view.center_x, view.center_y);
        let px_bucket = (self.player_x * MAP_W as f32 * vp.zoom).round() as i32;
        let py_bucket = (self.player_y * MAP_H as f32 * vp.zoom).round() as i32;
        let key = (
            ore_id.to_owned(),
            self.scan_rev,
            px_bucket,
            py_bucket,
            vp.zoom.to_bits(),
            vp.center_x.to_bits(),
            vp.center_y.to_bits(),
        );

        if self.last_render_key.as_ref() == Some(&key) {
            return Some(self.tiles);
        }

        let ore = scan
            .ores
            .iter()
            .chain(scan.structures.iter())
            .find(|o| o.id == ore_id)
            .or_else(|| scan.ores.first())
            .or_else(|| scan.structures.first())?;

        let rgba = rasterize_map(scan, ore, self.player_x, self.player_y, vp);
        // PocketJS accepts power-of-two textures up to 512px. Keep the six
        // handles across frames and split only after drawing all cross-tile pins.
        self.last_render_key = None;
        let mut tile = Vec::with_capacity(512 * 512 * 4);
        for (i, handle) in self.tiles.iter_mut().enumerate() {
            let x = (i % 3) * 512 * 4;
            let y = (i / 3) * 512;
            let height = if y == 0 { 512 } else { 256 };
            tile.clear();
            for row in y..y + height {
                let start = row * MAP_W as usize * 4 + x;
                tile.extend_from_slice(&rgba[start..start + 512 * 4]);
            }
            if *handle < 0 {
                *handle = ui.upload_texture(&tile, 512, height as u32, tex_format::RGBA8);
                if *handle < 0 {
                    return None;
                }
            } else if !ui.update_texture_rect(*handle, 0, 0, 512, height as u32, &tile) {
                return None;
            }
        }
        self.last_render_key = Some(key);
        Some(self.tiles)
    }
}

fn load_scan_file(path: &Path) -> Option<RawOreScan> {
    let text = fs::read_to_string(path).ok()?;
    let scan: RawOreScan = serde_json::from_str(&text).ok()?;
    if scan.grid_w == 0 || scan.grid_h == 0 {
        return None;
    }
    Some(scan)
}

/// Applies 1 light pass of 3x3 weighted blur over linear raw density so dense rich veins
/// stay sharply separated from sparse background cells (prevents abundant ores from flooding the map).
fn blur_ore_grid(raw: &[u32], gw: usize, gh: usize) -> Vec<f32> {
    let n = gw * gh;
    let mut src = vec![0.0f32; n];
    for (i, &v) in raw.iter().take(n).enumerate() {
        src[i] = v as f32;
    }
    let mut tmp = vec![0.0f32; n];
    let mut out = vec![0.0f32; n];

    // Tight 3-tap [1, 4, 1] horizontal + vertical smoothing keeps clusters crisp and localized
    for y in 0..gh {
        let row = y * gw;
        for x in 0..gw {
            let mut sum = src[row + x] * 4.0;
            let mut wsum = 4.0;
            if x > 0 {
                sum += src[row + x - 1];
                wsum += 1.0;
            }
            if x + 1 < gw {
                sum += src[row + x + 1];
                wsum += 1.0;
            }
            tmp[row + x] = sum / wsum;
        }
    }
    for y in 0..gh {
        for x in 0..gw {
            let mut sum = tmp[y * gw + x] * 4.0;
            let mut wsum = 4.0;
            if y > 0 {
                sum += tmp[(y - 1) * gw + x];
                wsum += 1.0;
            }
            if y + 1 < gh {
                sum += tmp[(y + 1) * gw + x];
                wsum += 1.0;
            }
            out[y * gw + x] = sum / wsum;
        }
    }
    out
}

fn find_top_peaks(blurred: &[f32], gw: usize, count: usize) -> Vec<(usize, usize, f32)> {
    let mut candidates: Vec<(usize, usize, f32)> = blurred
        .iter()
        .enumerate()
        .filter(|&(_, &v)| v > 0.15)
        .map(|(i, &v)| (i % gw, i / gw, v))
        .collect();
    candidates.sort_by(|a, b| b.2.total_cmp(&a.2));

    let min_sep = (gw as f32 / 6.0).max(12.0);
    let mut chosen: Vec<(usize, usize, f32)> = Vec::with_capacity(count);
    for (x, y, v) in candidates {
        let too_close = chosen.iter().any(|&(cx, cy, _)| {
            let dx = x as f32 - cx as f32;
            let dy = (y as f32 - cy as f32) * 2.1;
            (dx * dx + dy * dy).sqrt() < min_sep
        });
        if !too_close {
            chosen.push((x, y, v));
            if chosen.len() >= count {
                break;
            }
        }
    }
    chosen
}

/// Finds the `count` nearest distinct point treasures (e.g., Life Crystals) to the player.
fn find_nearest_points(
    points: &[u32],
    max_x: u32,
    max_y: u32,
    player_x: f32,
    player_y: f32,
    count: usize,
) -> Vec<(f32, f32)> {
    let mw = max_x.max(1) as f32;
    let mh = max_y.max(1) as f32;
    let ptx = player_x * mw;
    let pty = player_y * mh;

    let mut ranked: Vec<(f32, f32, f32, f32, f32)> = points
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&[px, py]| {
            let tx = px as f32 + 1.0;
            let ty = py as f32 + 1.0;
            let dx = tx - ptx;
            let dy = ty - pty;
            let dist2 = dx * dx + dy * dy;
            (
                dist2,
                tx,
                ty,
                (tx / mw).clamp(0.0, 1.0),
                (ty / mh).clamp(0.0, 1.0),
            )
        })
        .collect();
    ranked.sort_by(|a, b| a.0.total_cmp(&b.0));

    let mut chosen: Vec<(f32, f32, f32, f32)> = Vec::with_capacity(count);
    for &(_, tx, ty, nx, ny) in &ranked {
        let too_close = chosen.iter().any(|&(cx, cy, _, _)| {
            let dx = tx - cx;
            let dy = ty - cy;
            dx * dx + dy * dy < 70.0 * 70.0
        });
        if !too_close {
            chosen.push((tx, ty, nx, ny));
            if chosen.len() >= count {
                break;
            }
        }
    }
    if chosen.len() < count {
        for &(_, tx, ty, nx, ny) in &ranked {
            if !chosen
                .iter()
                .any(|&(cx, cy, _, _)| (cx - tx).abs() < 1.0 && (cy - ty).abs() < 1.0)
            {
                chosen.push((tx, ty, nx, ny));
                if chosen.len() >= count {
                    break;
                }
            }
        }
    }
    chosen.into_iter().map(|(_, _, nx, ny)| (nx, ny)).collect()
}

fn compute_point_depth_pcts(
    points: &[u32],
    max_y: u32,
    surface_y: f32,
    rock_y: f32,
    hell_y: f32,
) -> [u32; 4] {
    let mh = max_y.max(1) as f32;
    let mut sums = [0u64; 4];
    for &[_, py] in points.as_chunks::<2>().0 {
        let ny = (py as f32 + 1.0) / mh;
        let band = if ny < surface_y {
            0
        } else if ny < rock_y {
            1
        } else if ny < hell_y {
            2
        } else {
            3
        };
        sums[band] += 1;
    }
    let total: u64 = sums.iter().sum();
    if total == 0 {
        return [0, 0, 0, 0];
    }
    [
        ((sums[0] * 100) / total) as u32,
        ((sums[1] * 100) / total) as u32,
        ((sums[2] * 100) / total) as u32,
        ((sums[3] * 100) / total) as u32,
    ]
}

fn compute_depth_pcts(
    raw: &[u32],
    gw: usize,
    gh: usize,
    surface_y: f32,
    rock_y: f32,
    hell_y: f32,
) -> [u32; 4] {
    let mut sums = [0u64; 4];
    for y in 0..gh {
        let ny = (y as f32 + 0.5) / gh as f32;
        let band = if ny < surface_y {
            0
        } else if ny < rock_y {
            1
        } else if ny < hell_y {
            2
        } else {
            3
        };
        let row = y * gw;
        for x in 0..gw {
            if let Some(&v) = raw.get(row + x) {
                sums[band] += u64::from(v);
            }
        }
    }
    let total: u64 = sums.iter().sum();
    if total == 0 {
        return [0, 0, 0, 0];
    }
    [
        ((sums[0] * 100) / total) as u32,
        ((sums[1] * 100) / total) as u32,
        ((sums[2] * 100) / total) as u32,
        ((sums[3] * 100) / total) as u32,
    ]
}

fn relative_dir_label(px: f32, py: f32, tx: f32, ty: f32) -> String {
    let dx = tx - px;
    let dy = ty - py;
    if dx.abs() < 0.006 && dy.abs() < 0.012 {
        return "就在附近".to_owned();
    }
    let horiz = if dx < -0.008 {
        "左"
    } else if dx > 0.008 {
        "右"
    } else {
        ""
    };
    let vert = if dy < -0.015 {
        "上"
    } else if dy > 0.015 {
        "下"
    } else {
        ""
    };
    match (horiz, vert) {
        ("", "") => "就在附近".to_owned(),
        ("", v) => format!("正{v}方"),
        (h, "") => format!("正{h}方"),
        (h, v) => format!("{h}{v}方"),
    }
}

fn approx_distance_label(player: (f32, f32), target: (f32, f32), max_x: u32, max_y: u32) -> String {
    format_distance_label(player, target, max_x, max_y, 50)
}

fn exact_distance_label(player: (f32, f32), target: (f32, f32), max_x: u32, max_y: u32) -> String {
    format_distance_label(player, target, max_x, max_y, 10)
}

fn format_distance_label(
    player: (f32, f32),
    target: (f32, f32),
    max_x: u32,
    max_y: u32,
    step: i32,
) -> String {
    let dx_tiles = ((target.0 - player.0) * max_x as f32).round() as i32;
    let dy_tiles = ((target.1 - player.1) * max_y as f32).round() as i32;
    let rx = ((dx_tiles.abs() + step / 2) / step) * step;
    let ry = ((dy_tiles.abs() + step / 2) / step) * step;

    let h_part = if rx < step {
        String::new()
    } else if dx_tiles < 0 {
        format!("西{rx}格")
    } else {
        format!("东{rx}格")
    };
    let v_part = if ry < step {
        String::new()
    } else if dy_tiles < 0 {
        format!("上{ry}格")
    } else {
        format!("下{ry}格")
    };

    match (h_part.is_empty(), v_part.is_empty()) {
        (true, true) => format!("约{step}格内"),
        (false, true) => h_part,
        (true, false) => v_part,
        (false, false) => format!("{h_part} · {v_part}"),
    }
}

fn depth_layer_label(ny: f32, surface_y: f32, rock_y: f32, hell_y: f32) -> String {
    if ny < surface_y {
        "地表".to_owned()
    } else if ny < rock_y {
        "地下层".to_owned()
    } else if ny < hell_y {
        "洞穴层".to_owned()
    } else {
        "地狱层".to_owned()
    }
}

/// Formats Terraria-style world compass + depth coordinates (in tiles relative to world center & surface).
fn world_coord_label(
    nx: f32,
    ny: f32,
    max_x: u32,
    max_y: u32,
    surface_y: f32,
    rock_y: f32,
    hell_y: f32,
) -> String {
    let tx = (nx * max_x as f32).round() as i32;
    let ty = (ny * max_y as f32).round() as i32;
    let mid_x = (max_x / 2) as i32;
    let surf_y = (surface_y * max_y as f32).round() as i32;
    let dx = tx - mid_x;
    let dy = ty - surf_y;
    let h_str = if dx.abs() < 15 {
        "中心".to_owned()
    } else if dx < 0 {
        format!("西{}", dx.abs())
    } else {
        format!("东{dx}")
    };
    let v_str = if ny >= hell_y {
        format!("地狱{}", dy.abs())
    } else if ny >= rock_y {
        format!("洞穴{}", dy.abs())
    } else if dy >= 0 {
        format!("地下{dy}")
    } else {
        format!("高空{}", dy.abs())
    };
    format!("{h_str} · {v_str}")
}

fn sample_biome_code(scan: &RawOreScan, nx: f32, ny: f32) -> u8 {
    let bw = scan.biome_w;
    let bh = scan.biome_h;
    let bytes = scan.biome_map.as_bytes();
    if bw == 0 || bh == 0 || bytes.len() < bw * bh {
        return 9;
    }
    let bx = ((nx * bw as f32).floor() as isize).clamp(0, bw as isize - 1) as usize;
    let by = ((ny * bh as f32).floor() as isize).clamp(0, bh as isize - 1) as usize;
    decode_biome_char(bytes[by * bw + bx])
}

fn decode_biome_char(ch: u8) -> u8 {
    match ch {
        b'0'..=b'9' => ch - b'0',
        b'a' | b'A' => 10,
        b'u' | b'U' => 11, // Unexplored fog-of-war
        _ => 11,
    }
}

fn biome_display_name(code: u8, nx: f32) -> &'static str {
    match code {
        0 => "空岛/高空",
        1 => "森林地表",
        2 => "雪原/冰川",
        3 => "沙漠地带",
        4 => "丛林地带",
        5 => "腐化/猩红",
        6 => "神圣之地",
        7 => "海洋/沉沦海",
        8 => "地牢/星幻",
        10 => "地狱熔岩",
        11 => "未探索暗域",
        _ => {
            if nx < 0.35 {
                "偏西岩层"
            } else if nx > 0.65 {
                "偏东岩层"
            } else {
                "中部岩层"
            }
        }
    }
}

/// Harmonious antique parchment cartography palette for explored Terraria biomes + dark fog-of-war.
fn biome_rgb(code: u8, ny: f32, surface_y: f32, rock_y: f32, hell_y: f32) -> [f32; 3] {
    match code {
        0 => {
            let t = (ny / surface_y.max(0.05)).clamp(0.0, 1.0);
            lerp_rgb([238.0, 229.0, 204.0], [220.0, 208.0, 178.0], t)
        }
        1 => [146.0, 140.0, 98.0],  // Forest / Surface Dirt & Grass
        2 => [164.0, 186.0, 198.0], // Snow / Ice
        3 => [206.0, 176.0, 118.0], // Desert
        4 => [86.0, 124.0, 70.0],   // Jungle
        5 => [124.0, 82.0, 114.0],  // Corruption / Crimson
        6 => [178.0, 152.0, 196.0], // Hallow
        7 => [68.0, 120.0, 150.0],  // Ocean / Sunken Sea
        8 => [86.0, 90.0, 122.0],   // Dungeon / Astral / Granite
        10 => [82.0, 38.0, 32.0],   // Underworld
        11 => [0.0; 3], // Unexplored Fog-of-War (dark ink black, zero terrain spoilers!)
        _ => strata_color(ny, surface_y, rock_y, hell_y),
    }
}

fn parse_hex_rgb(hex: &str) -> [f32; 3] {
    let h = hex.trim_start_matches('#');
    if h.len() == 6
        && let (Ok(r), Ok(g), Ok(b)) = (
            u8::from_str_radix(&h[0..2], 16),
            u8::from_str_radix(&h[2..4], 16),
            u8::from_str_radix(&h[4..6], 16),
        )
    {
        return [r as f32, g as f32, b as f32];
    }
    [245.0, 200.0, 75.0]
}

/// Padded cell centers let us interpolate coverage and richness independently.
/// Empty samples clip the contour at the survey boundary, even beside a rich vein.
struct VeinField {
    stride: usize,
    samples: Vec<[f32; 2]>,
    palette: [[f32; 3]; 4],
    rich: f32,
}

impl VeinField {
    fn new(scan: &RawOreScan, ore: &RawOreEntry, zoom: f32) -> Self {
        let mut counts: Vec<_> = ore.grid.iter().copied().filter(|&n| n > 0).collect();
        let percentile = counts.len() * 95 / 100;
        let rich = if counts.is_empty() {
            1.0
        } else {
            *counts.select_nth_unstable(percentile).1 as f32
        };
        let stride = scan.grid_w + 2;
        let mut samples = vec![[0.0; 2]; stride * (scan.grid_h + 2)];
        for (i, &n) in ore.grid.iter().take(scan.grid_w * scan.grid_h).enumerate() {
            if n > 0 {
                let index = (i / scan.grid_w + 1) * stride + i % scan.grid_w + 1;
                samples[index] = [1.0, (n as f32 / rich).min(1.25)];
            }
        }
        let color = match ore.id.as_str() {
            "iron" => [180.0, 194.0, 209.0],
            "diamond" => [125.0, 211.0, 252.0],
            _ => parse_hex_rgb(&ore.color),
        };
        let low = if zoom < 2.0 { 0.31 } else { 0.43 };
        let palette = [
            color.map(|v| v * low),
            color.map(|v| v * 0.67),
            color,
            color.map(|v| v + (255.0 - v) * 0.62),
        ];
        Self {
            stride,
            samples,
            palette,
            rich,
        }
    }

    fn band(&self, x: f32, y: f32) -> u8 {
        let cell = (y as usize + 1) * self.stride + x as usize + 1;
        if self.samples[cell][0] == 0.0 {
            return 0;
        }
        let x = x + 0.5;
        let y = y + 0.5;
        let i = y as usize * self.stride + x as usize;
        let [a, b] = [self.samples[i], self.samples[i + 1]];
        let [c, d] = [
            self.samples[i + self.stride],
            self.samples[i + self.stride + 1],
        ];
        let smooth = |t: f32| t * t * (3.0 - 2.0 * t);
        let u = smooth(x.fract());
        let v = smooth(y.fract());
        let sample = |k: usize| {
            let top = a[k] + (b[k] - a[k]) * u;
            let bottom = c[k] + (d[k] - c[k]) * u;
            top + (bottom - top) * v
        };
        let coverage = sample(0);
        if coverage < 0.5 {
            return 0;
        }
        let density = sample(1) * coverage;
        1 + u8::from(density >= 0.16) + u8::from(density >= 0.4) + u8::from(density >= 0.75)
    }

    fn paint(&self, rgba: &mut [u8], bands: &[u8], width: usize) {
        for (i, &band) in bands.iter().enumerate() {
            if band == 0 {
                continue;
            }
            let rim = (i >= width && bands[i - width] == 0)
                || (i + width < bands.len() && bands[i + width] == 0)
                || (!i.is_multiple_of(width) && bands[i - 1] == 0)
                || (!(i + 1).is_multiple_of(width) && bands[i + 1] == 0);
            let color = self.palette[band as usize - 1];
            for (base, tint) in rgba[i * 4..i * 4 + 3].iter_mut().zip(color) {
                let ink = if rim { tint * 0.6 + 68.0 } else { tint };
                *base = (*base as f32 * 0.18 + ink * 0.82).round() as u8;
            }
        }
    }
}

// Tiny 3×5 glyphs at 3x scale, with a dark backing for bright ore cores.
fn draw_cell_count(rgba: &mut [u8], w: usize, h: usize, cx: i32, cy: i32, count: u32) {
    const DIGITS: [[u8; 5]; 10] = [
        [7, 5, 5, 5, 7],
        [2, 6, 2, 2, 7],
        [7, 1, 7, 4, 7],
        [7, 1, 7, 1, 7],
        [5, 5, 7, 1, 1],
        [7, 4, 7, 1, 7],
        [7, 4, 7, 5, 7],
        [7, 1, 1, 2, 2],
        [7, 5, 7, 5, 7],
        [7, 5, 7, 1, 7],
    ];
    let text = count.to_string();
    let left = cx - text.len() as i32 * 6 + 1;
    for y in cy - 10..=cy + 10 {
        for x in left - 3..=2 * cx - left + 3 {
            put_px(rgba, w, h, x, y, [33, 30, 28]);
        }
    }
    for (i, digit) in text.bytes().enumerate() {
        for (row, mask) in DIGITS[(digit - b'0') as usize].iter().enumerate() {
            for x in 0..9 {
                if mask & (4 >> (x / 3)) != 0 {
                    for dy in 0..3 {
                        put_px(
                            rgba,
                            w,
                            h,
                            left + i as i32 * 12 + x,
                            cy - 7 + row as i32 * 3 + dy,
                            [255, 243, 204],
                        );
                    }
                }
            }
        }
    }
}

/// Overscan by half a viewport on each side. The game scrolls a 256×144
/// source rectangle within this texture and draws the live compass separately.
pub(crate) const HUD_WIDTH: usize = 512;
pub(crate) const HUD_HEIGHT: usize = 288;

pub(crate) fn draw_hud_map(
    json: &[u8],
    ore_index: usize,
    center: (i32, i32),
    scale: f32,
    rgba: &mut [u8],
) -> Option<()> {
    let scan: RawOreScan = serde_json::from_slice(json).ok()?;
    let ore = scan.ores.get(ore_index)?;
    if scan.max_tiles_x == 0
        || scan.max_tiles_y == 0
        || scan.grid_w == 0
        || scan.grid_h == 0
        || scan.grid_w.checked_mul(scan.grid_h)? > ore.grid.len()
        || !(0.25..=4.0).contains(&scale)
    {
        return None;
    }
    let (w, h) = (HUD_WIDTH, HUD_HEIGHT);
    let origin_x = center.0 as f32 - w as f32 * 0.5 * scale;
    let origin_y = center.1 as f32 - h as f32 * 0.5 * scale;
    let field = ore
        .points
        .is_empty()
        .then(|| VeinField::new(&scan, ore, 4.0));
    let mut bands = vec![0; w * h];
    for (i, pixel) in rgba.as_chunks_mut::<4>().0.iter_mut().enumerate() {
        let x = (origin_x + (i % w) as f32 * scale) / scan.max_tiles_x as f32;
        let y = (origin_y + (i / w) as f32 * scale) / scan.max_tiles_y as f32;
        pixel.copy_from_slice(&[0, 0, 0, 255]);
        if !(0.0..1.0).contains(&x) || !(0.0..1.0).contains(&y) {
            continue;
        }
        if let Some(field) = &field {
            bands[i] = field.band(x * scan.grid_w as f32, y * scan.grid_h as f32);
        }
        if !scan.biome_map.is_empty() {
            let code = sample_biome_code(&scan, x, y);
            if code != 11 {
                let rgb = biome_rgb(code, y, scan.surface_y, scan.rock_y, scan.hell_y);
                pixel[..3].copy_from_slice(&rgb.map(|v| (v * 0.38) as u8));
            }
        }
    }
    if let Some(field) = field {
        field.paint(rgba, &bands, w);
    } else {
        let color = parse_hex_rgb(&ore.color).map(|v| v as u8);
        for &[tx, ty] in ore.points.as_chunks::<2>().0 {
            let x = ((tx as f32 + 1.0 - origin_x) / scale).round() as i32;
            let y = ((ty as f32 + 1.0 - origin_y) / scale).round() as i32;
            if !(-10..w as i32 + 10).contains(&x) || !(-10..h as i32 + 10).contains(&y) {
                continue;
            }
            if ore.id == "life_crystal" {
                draw_heart_beacon(rgba, w, h, (x, y), false);
            } else {
                draw_diamond(rgba, w, h, (x, y), 4, color, [17, 32, 25]);
            }
        }
    }
    Some(())
}

fn rasterize_map(
    scan: &RawOreScan,
    ore: &RawOreEntry,
    player_x: f32,
    player_y: f32,
    view: MapViewport,
) -> Vec<u8> {
    let w = MAP_W as usize;
    let h = MAP_H as usize;
    let mut rgba = vec![0u8; w * h * 4];
    let vp = MapViewport::clamped(view.zoom, view.center_x, view.center_y);
    let (nx0, ny0, span) = vp.bounds();
    let is_point_treasure = ore.points.len() >= 2;

    let field = (!is_point_treasure).then(|| VeinField::new(scan, ore, vp.zoom));
    let mut bands = if field.is_some() {
        vec![0; w * h]
    } else {
        Vec::new()
    };

    let ore_rgb = parse_hex_rgb(&ore.color);
    let pin_targets: Vec<(f32, f32)> = if is_point_treasure {
        find_nearest_points(
            &ore.points,
            scan.max_tiles_x,
            scan.max_tiles_y,
            player_x,
            player_y,
            3,
        )
    } else {
        let blurred = blur_ore_grid(&ore.grid, scan.grid_w, scan.grid_h);
        find_top_peaks(&blurred, scan.grid_w, 3)
            .into_iter()
            .map(|(gx, gy, _)| {
                (
                    (gx as f32 + 0.5) / scan.grid_w as f32,
                    (gy as f32 + 0.5) / scan.grid_h as f32,
                )
            })
            .collect()
    };

    let has_biome =
        scan.biome_w > 0 && scan.biome_h > 0 && scan.biome_map.len() >= scan.biome_w * scan.biome_h;

    let surf_px = vp.to_px(0.5, scan.surface_y, w, h).1;
    let rock_px = vp.to_px(0.5, scan.rock_y, w, h).1;
    let hell_px = vp.to_px(0.5, scan.hell_y, w, h).1;
    let m1_px = vp.to_px(0.25, 0.5, w, h).0;
    let m2_px = vp.to_px(0.50, 0.5, w, h).0;
    let m3_px = vp.to_px(0.75, 0.5, w, h).0;
    let ny_step = span / h as f32;

    for py in 0..h {
        let ny = ny0 + (py as f32 + 0.5) * ny_step;
        let py_i = py as i32;
        let is_strata_line = py_i == surf_px || py_i == rock_px || py_i == hell_px;

        let row = ny * scan.grid_h as f32;
        for px in 0..w {
            let nx = nx0 + (px as f32 + 0.5) / w as f32 * span;
            // Keep the cursor anchor when zooming out near an edge. Never stretch terrain.
            if !(0.0..=1.0).contains(&nx) || !(0.0..=1.0).contains(&ny) {
                let offset = (py * w + px) * 4;
                rgba[offset..offset + 4].copy_from_slice(&[0, 0, 0, 255]);
                continue;
            }
            let px_i = px as i32;

            // 1. Crisp Pixel-Art Explored Terrain Map (unexplored fog-of-war stays dark ink black!)
            let mut is_unexplored = true;
            let [mut r, mut g, mut b] = if has_biome {
                let code = sample_biome_code(scan, nx, ny);
                is_unexplored = code == 11;
                let mut c = biome_rgb(code, ny, scan.surface_y, scan.rock_y, scan.hell_y);
                if code != 0 && code != 11 && ny > scan.rock_y && ny < scan.hell_y {
                    let shade =
                        0.94 - ((ny - scan.rock_y) / (scan.hell_y - scan.rock_y).max(0.05)) * 0.16;
                    c[0] *= shade;
                    c[1] *= shade;
                    c[2] *= shade;
                }
                c
            } else {
                [0.0; 3]
            };

            // Crisp shoreline / surface outline ONLY within explored areas
            if has_biome && py > 0 {
                let c_here = sample_biome_code(scan, nx, ny);
                let c_above = sample_biome_code(scan, nx, (ny - ny_step).clamp(0.0, 1.0));
                if c_here != 11 && c_above != 11 && (c_here == 0) != (c_above == 0) {
                    r *= 0.58;
                    g *= 0.56;
                    b *= 0.52;
                }
            }

            // Delicate dashed depth strata lines & subtle compass meridians
            if !is_unexplored && is_strata_line && (px / 6).is_multiple_of(2) {
                r = r * 0.72 + 115.0 * 0.28;
                g = g * 0.72 + 95.0 * 0.28;
                b = b * 0.72 + 70.0 * 0.28;
            } else if !is_unexplored
                && (px_i == m1_px || px_i == m2_px || px_i == m3_px)
                && (py / 7).is_multiple_of(2)
            {
                r = r * 0.86 + 90.0 * 0.14;
                g = g * 0.86 + 74.0 * 0.14;
                b = b * 0.86 + 56.0 * 0.14;
            }

            if let Some(field) = &field {
                bands[py * w + px] = field.band(nx * scan.grid_w as f32, row);
            }

            // Subtle antique sepia map vignette on outer 6px frame
            let edge_d = px.min(w - 1 - px).min(py).min(h - 1 - py);
            if edge_d < 6 {
                let vf = 0.78 + (edge_d as f32 / 6.0) * 0.22;
                r *= vf;
                g *= vf;
                b *= vf;
            }

            let idx = (py * w + px) * 4;
            rgba[idx] = r.round().clamp(0.0, 255.0) as u8;
            rgba[idx + 1] = g.round().clamp(0.0, 255.0) as u8;
            rgba[idx + 2] = b.round().clamp(0.0, 255.0) as u8;
            rgba[idx + 3] = 255;
        }
    }

    if let Some(field) = &field {
        field.paint(&mut rgba, &bands, w);
    }

    // 2b. Exact Point-Treasure Beacons (Life Crystal crisp ♥ / Life Fruit ♦ — ZERO blurry cloud!)
    if is_point_treasure {
        let mw = scan.max_tiles_x.max(1) as f32;
        let mh = scan.max_tiles_y.max(1) as f32;
        let is_heart = ore.id == "life_crystal";
        let detailed = vp.zoom >= 2.0;
        let fill = [
            ore_rgb[0].round().clamp(0.0, 255.0) as u8,
            ore_rgb[1].round().clamp(0.0, 255.0) as u8,
            ore_rgb[2].round().clamp(0.0, 255.0) as u8,
        ];
        for &[px, py] in ore.points.as_chunks::<2>().0 {
            let nx = (px as f32 + 1.0) / mw;
            let ny = (py as f32 + 1.0) / mh;
            let (cx, cy) = vp.to_px(nx, ny, w, h);
            if cx < -10 || cy < -10 || cx >= w as i32 + 10 || cy >= h as i32 + 10 {
                continue;
            }
            if is_heart {
                draw_heart_beacon(&mut rgba, w, h, (cx, cy), detailed);
            } else {
                draw_diamond(
                    &mut rgba,
                    w,
                    h,
                    (cx, cy),
                    if detailed { 8 } else { 5 },
                    fill,
                    [28, 36, 16],
                );
                put_px(&mut rgba, w, h, cx, cy, [252, 255, 224]);
            }
        }
    }

    let (plx, ply) = vp.to_px(player_x, player_y, w, h);

    // 3. Dotted compass guide line from player -> #1 target
    if let Some(&(tx_n, ty_n)) = pin_targets.first() {
        let (tx, ty) = vp.to_px(tx_n, ty_n, w, h);
        draw_dotted_line(&mut rgba, w, h, (plx, ply), (tx, ty));
    }

    let (sx, sy) = vp.to_px(scan.spawn_x, scan.spawn_y, w, h);
    if let Some(field) = &field
        && vp.zoom >= 4.0
        && scan.ores.iter().any(|entry| entry.id == ore.id)
    {
        for (i, &count) in ore.grid.iter().take(scan.grid_w * scan.grid_h).enumerate() {
            // Keep dense views readable. Hover always reports the unfiltered count.
            if count == 0 || (vp.zoom < 6.0 && (count as f32) < field.rich * 0.55) {
                continue;
            }
            let nx = (i % scan.grid_w) as f32 + 0.5;
            let ny = (i / scan.grid_w) as f32 + 0.5;
            let (x, y) = vp.to_px(nx / scan.grid_w as f32, ny / scan.grid_h as f32, w, h);
            if x < 22 || y < 11 || x >= w as i32 - 22 || y >= h as i32 - 11 {
                continue;
            }
            let overlaps = |(px, py): (i32, i32)| (px - x).abs() < 36 && (py - y).abs() < 28;
            if overlaps((plx, ply))
                || overlaps((sx, sy))
                || pin_targets
                    .iter()
                    .any(|&(tx, ty)| overlaps(vp.to_px(tx, ty, w, h)))
            {
                continue;
            }
            draw_cell_count(&mut rgba, w, h, x, y, count);
        }
    }

    // 4. World spawn diamond marker (pale gold)
    draw_diamond(&mut rgba, w, h, (sx, sy), 10, [250, 224, 132], [58, 35, 18]);

    // 5. Numbered vintage map pins (`1`, `2`, `3`) matching the 3 recommendation cards below!
    for (rank, &(tx_n, ty_n)) in pin_targets.iter().enumerate() {
        let (cx, cy) = vp.to_px(tx_n, ty_n, w, h);
        if cx >= -18 && cy >= -18 && cx < w as i32 + 18 && cy < h as i32 + 18 {
            draw_numbered_pin(&mut rgba, w, h, (cx, cy), (rank + 1) as u8);
        }
    }

    // 6. Live player marker on top (bright crimson-ivory crosshair + center star)
    if plx >= -16 && ply >= -16 && plx < w as i32 + 16 && ply < h as i32 + 16 {
        draw_player_marker(&mut rgba, w, h, plx, ply);
    }

    rgba
}

fn strata_color(ny: f32, surface_y: f32, rock_y: f32, hell_y: f32) -> [f32; 3] {
    if ny < surface_y {
        let t = (ny / surface_y.max(0.01)).clamp(0.0, 1.0);
        lerp_rgb([234.0, 224.0, 198.0], [210.0, 196.0, 162.0], t)
    } else if ny < rock_y {
        let t = ((ny - surface_y) / (rock_y - surface_y).max(0.01)).clamp(0.0, 1.0);
        lerp_rgb([152.0, 128.0, 96.0], [118.0, 98.0, 74.0], t)
    } else if ny < hell_y {
        let t = ((ny - rock_y) / (hell_y - rock_y).max(0.01)).clamp(0.0, 1.0);
        lerp_rgb([96.0, 84.0, 72.0], [68.0, 58.0, 50.0], t)
    } else {
        let t = ((ny - hell_y) / (1.0 - hell_y).max(0.01)).clamp(0.0, 1.0);
        lerp_rgb([78.0, 38.0, 34.0], [104.0, 42.0, 30.0], t)
    }
}

fn lerp_rgb(a: [f32; 3], b: [f32; 3], t: f32) -> [f32; 3] {
    [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
    ]
}

fn put_px(rgba: &mut [u8], w: usize, h: usize, x: i32, y: i32, rgb: [u8; 3]) {
    if x < 0 || y < 0 || x >= w as i32 || y >= h as i32 {
        return;
    }
    let i = (y as usize * w + x as usize) * 4;
    rgba[i] = rgb[0];
    rgba[i + 1] = rgb[1];
    rgba[i + 2] = rgb[2];
    rgba[i + 3] = 255;
}

fn draw_dotted_line(rgba: &mut [u8], w: usize, h: usize, a: (i32, i32), b: (i32, i32)) {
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
            put_px(rgba, w, h, x + offset, y + 2, [48, 22, 14]);
            put_px(rgba, w, h, x + offset, y, [255, 240, 186]);
            put_px(rgba, w, h, x + offset, y + 1, [255, 240, 186]);
        }
    }
}

fn draw_numbered_pin(rgba: &mut [u8], w: usize, h: usize, center: (i32, i32), digit: u8) {
    let (cx, cy) = center;
    let (fill, ring) = if digit == 1 {
        ([178, 36, 32], [255, 228, 138]) // #1: crimson wax + gold rim
    } else {
        ([92, 58, 30], [235, 214, 168]) // #2/#3: bronze + cream rim
    };
    let dark = [38, 18, 10];
    let ivory = [255, 250, 236];

    for dy in -18i32..=18 {
        for dx in -18i32..=18 {
            let d2 = dx * dx + dy * dy;
            if d2 <= 225 {
                put_px(rgba, w, h, cx + dx, cy + dy, fill);
            } else if d2 <= 289 {
                put_px(rgba, w, h, cx + dx, cy + dy, ring);
            } else if d2 <= 324 {
                put_px(rgba, w, h, cx + dx, cy + dy, dark);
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
                        put_px(
                            rgba,
                            w,
                            h,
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

/// Draws a crisp glowing pixel-art Life Crystal heart beacon (`5x5` overview / `9x9` zoomed).
fn draw_heart_beacon(rgba: &mut [u8], w: usize, h: usize, center: (i32, i32), detailed: bool) {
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
                    put_px(
                        rgba,
                        w,
                        h,
                        cx + (rx as i32 - half_w) * 2 + x,
                        cy + (ry as i32 - half_h) * 2 + y,
                        rgb,
                    );
                }
            }
        }
    }
}

fn draw_diamond(
    rgba: &mut [u8],
    w: usize,
    h: usize,
    center: (i32, i32),
    r: i32,
    fill: [u8; 3],
    border: [u8; 3],
) {
    let (cx, cy) = center;
    for dy in -r..=r {
        for dx in -r..=r {
            let d = dx.abs() + dy.abs();
            if d == r {
                put_px(rgba, w, h, cx + dx, cy + dy, border);
            } else if d < r {
                put_px(rgba, w, h, cx + dx, cy + dy, fill);
            }
        }
    }
}

fn draw_player_marker(rgba: &mut [u8], w: usize, h: usize, cx: i32, cy: i32) {
    let dark = [40, 12, 12];
    let red = [235, 58, 58];
    let ivory = [255, 250, 235];
    for d in -16i32..=16 {
        if d.abs() >= 8 {
            put_px(rgba, w, h, cx + d, cy - 1, dark);
            put_px(rgba, w, h, cx + d, cy, ivory);
            put_px(rgba, w, h, cx + d, cy + 1, dark);
            put_px(rgba, w, h, cx - 1, cy + d, dark);
            put_px(rgba, w, h, cx, cy + d, ivory);
            put_px(rgba, w, h, cx + 1, cy + d, dark);
        }
    }
    for dy in -8i32..=8 {
        for dx in -8i32..=8 {
            let d2 = dx * dx + dy * dy;
            if d2 <= 16 {
                put_px(rgba, w, h, cx + dx, cy + dy, ivory);
            } else if d2 <= 40 {
                put_px(rgba, w, h, cx + dx, cy + dy, red);
            } else if d2 <= 64 {
                put_px(rgba, w, h, cx + dx, cy + dy, dark);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ore_map_identifies_peak_direction_and_renders_rgba() {
        let gw = 72;
        let gh = 28;
        let mut grid = vec![0u32; gw * gh];
        for y in 16..20 {
            for x in 12..18 {
                grid[y * gw + x] = 80;
            }
        }
        let bw = 128;
        let bh = 48;
        let mut biome_chars = vec![b'9'; bw * bh];
        for y in 0..bh {
            for x in 0..bw {
                if y < 11 {
                    biome_chars[y * bw + x] = b'0';
                } else if x < 42 {
                    biome_chars[y * bw + x] = b'4'; // Jungle on left
                } else if x > 86 {
                    biome_chars[y * bw + x] = b'2'; // Snow on right
                }
            }
        }

        let scan = RawOreScan {
            world_name: "测试世界".to_owned(),
            max_tiles_x: 8400,
            max_tiles_y: 2400,
            grid_w: gw,
            grid_h: gh,
            biome_w: bw,
            biome_h: bh,
            biome_map: String::from_utf8(biome_chars).expect("ascii biome map"),
            surface_y: 0.25,
            rock_y: 0.42,
            hell_y: 0.90,
            spawn_x: 0.5,
            spawn_y: 0.24,
            player_x: 0.5,
            player_y: 0.24,
            scanned_at: "14:00:00".to_owned(),
            ores: vec![RawOreEntry {
                id: "gold".to_owned(),
                name: "金矿".to_owned(),
                item_name: "金矿".to_owned(),
                mod_key: "vanilla".to_owned(),
                color: "#f6c945".to_owned(),
                total_tiles: 1920,
                grid,
                points: Vec::new(),
            }],
            structures: Vec::new(),
        };

        let store = OreMapStore {
            resource_root: PathBuf::new(),
            scan: Some(scan.clone()),
            player_x: 0.5,
            player_y: 0.24,
            scan_rev: 1,
            tiles: [-1; 6],
            last_render_key: None,
        };
        let summary = store.summary();
        assert!(summary.available);
        assert_eq!(summary.ores.len(), 1);
        assert_eq!(summary.ores[0].top_zones[0].dir_label, "左下方");
        assert_eq!(summary.ores[0].top_zones[0].biome_label, "丛林地带");
        assert_eq!(summary.ores[0].top_zones[0].depth_label, "洞穴层");

        let rgba = rasterize_map(
            &scan,
            &scan.ores[0],
            0.5,
            0.24,
            MapViewport::clamped(1.0, 0.5, 0.5),
        );
        assert_eq!(rgba.len(), (MAP_W * MAP_H * 4) as usize);
    }

    #[test]
    fn unexplored_fog_keeps_terrain_dark_while_highlighting_ores() {
        let gw = 72;
        let gh = 28;
        let mut grid = vec![0u32; gw * gh];
        for y in 14..18 {
            for x in 50..56 {
                grid[y * gw + x] = 100;
            }
        }
        let bw = 128;
        let bh = 48;
        let biome_chars = vec![b'u'; bw * bh];
        let scan = RawOreScan {
            world_name: "联机迷雾测试".to_owned(),
            max_tiles_x: 8400,
            max_tiles_y: 2400,
            grid_w: gw,
            grid_h: gh,
            biome_w: bw,
            biome_h: bh,
            biome_map: String::from_utf8(biome_chars).expect("ascii fog map"),
            surface_y: 0.25,
            rock_y: 0.42,
            hell_y: 0.90,
            spawn_x: 0.5,
            spawn_y: 0.24,
            player_x: 0.5,
            player_y: 0.24,
            scanned_at: "17:20:00".to_owned(),
            ores: vec![RawOreEntry {
                id: "platinum".to_owned(),
                name: "铂金矿".to_owned(),
                item_name: "铂金矿".to_owned(),
                mod_key: "vanilla".to_owned(),
                color: "#9fd3e8".to_owned(),
                total_tiles: 2400,
                grid,
                points: Vec::new(),
            }],
            structures: Vec::new(),
        };

        let store = OreMapStore {
            resource_root: PathBuf::new(),
            scan: Some(scan.clone()),
            player_x: 0.5,
            player_y: 0.24,
            scan_rev: 1,
            tiles: [-1; 6],
            last_render_key: None,
        };
        let summary = store.summary();
        assert_eq!(summary.ores[0].top_zones[0].biome_label, "未探索暗域");
        assert_eq!(summary.ores[0].top_zones[0].dir_label, "右下方");

        let mut store = store;
        let x = 54.5 / gw as f32;
        let y = 16.5 / gh as f32;
        for zoom in [1.0f32, 2.0, 4.0, 8.0] {
            store.last_render_key = Some((
                "platinum".into(),
                1,
                0,
                0,
                zoom.to_bits(),
                x.to_bits(),
                y.to_bits(),
            ));
            let cursor = if zoom == 1.0 { (x, y) } else { (0.5, 0.5) };
            let label = store.hover_label(cursor.0, cursor.1).unwrap();
            assert!(label.contains("本区 100 块"));
        }
        assert!(store.hover_label(0.99, 0.99).is_none());
        let rgba = rasterize_map(
            &scan,
            &scan.ores[0],
            0.5,
            0.24,
            MapViewport::clamped(1.0, 0.5, 0.5),
        );
        let field = VeinField::new(&scan, &scan.ores[0], 1.0);
        // Continuous interior across adjacent occupied cells; no spill into an empty neighbor.
        for step in 0..=50 {
            assert_eq!(field.band(50.5 + step as f32 / 10.0, 15.5), 4);
        }
        assert_eq!(field.band(56.0, 15.5), 0);
        assert_eq!(field.band(gw as f32, gh as f32), 0);
        let mut varied = scan.ores[0].clone();
        varied.grid[15 * gw + 50..15 * gw + 54].copy_from_slice(&[5, 25, 60, 100]);
        let varied_field = VeinField::new(&scan, &varied, 2.0);
        assert_eq!(
            [50.5, 51.5, 52.5, 53.5].map(|x| varied_field.band(x, 15.5)),
            [1, 2, 3, 4]
        );

        // Empty unexplored corner stays black.
        let dark_idx = (180 * MAP_W as usize + 40) * 4;
        assert_eq!(&rgba[dark_idx..dark_idx + 3], &[0, 0, 0]);
        // The first empty survey cell beside the vein must not receive blurred color.
        let adjacent = MapViewport::clamped(1.0, 0.5, 0.5).to_px(
            56.1 / gw as f32,
            16.5 / gh as f32,
            MAP_W as usize,
            MAP_H as usize,
        );
        let idx = (adjacent.1 as usize * MAP_W as usize + adjacent.0 as usize) * 4;
        assert_eq!(&rgba[idx..idx + 3], &[0, 0, 0]);
        // Sample the cell interior, away from the rank pin.
        let ore_px = ((54.5 / gw as f32) * MAP_W as f32) as usize;
        let ore_py = ((16.5 / gh as f32) * MAP_H as f32) as usize;
        let ore_idx = (ore_py * MAP_W as usize + ore_px) * 4;
        assert!(
            rgba[ore_idx + 2] > 110,
            "expected bright ore glow over dark fog, got rgb=({}, {}, {})",
            rgba[ore_idx],
            rgba[ore_idx + 1],
            rgba[ore_idx + 2]
        );
    }

    #[test]
    fn point_treasure_ranks_nearest_life_crystal_and_supports_zoom() {
        let scan = RawOreScan {
            world_name: "生命水晶精确定位".to_owned(),
            max_tiles_x: 8400,
            max_tiles_y: 2400,
            grid_w: 144,
            grid_h: 56,
            biome_w: 128,
            biome_h: 48,
            biome_map: "u".repeat(128 * 48),
            surface_y: 0.25,
            rock_y: 0.42,
            hell_y: 0.90,
            spawn_x: 0.5,
            spawn_y: 0.24,
            player_x: 0.5,
            player_y: 0.25,
            scanned_at: "22:20:00".to_owned(),
            ores: vec![RawOreEntry {
                id: "life_crystal".to_owned(),
                name: "生命水晶".to_owned(),
                item_name: "生命水晶".to_owned(),
                mod_key: "vanilla".to_owned(),
                color: "#ff477e".to_owned(),
                total_tiles: 12,
                grid: vec![0u32; 144 * 56],
                // Player is at (4200, 600); nearest crystal is at (4320, 720) -> 东120格 · 下120格
                points: vec![1200, 1800, 4320, 720, 7100, 1500],
            }],
            structures: Vec::new(),
        };

        let store = OreMapStore {
            resource_root: PathBuf::new(),
            scan: Some(scan.clone()),
            player_x: 0.5,
            player_y: 0.25,
            scan_rev: 1,
            tiles: [-1; 6],
            last_render_key: None,
        };
        let summary = store.summary();
        let lc = &summary.ores[0];
        assert!(lc.is_point_treasure);
        assert_eq!(lc.abundance, "剩余 3 颗");
        assert_eq!(lc.top_zones[0].dist_label, "东120格 · 下120格");

        // Zoom 4x centered right on the nearest crystal -> bright crimson-pink/pin pixels at center
        let vp = MapViewport::clamped(4.0, lc.top_zones[0].norm_x, lc.top_zones[0].norm_y);
        assert!((vp.zoom - 4.0).abs() < 1e-4);
        let rgba = rasterize_map(&scan, &scan.ores[0], 0.5, 0.25, vp);
        let mid_idx = ((MAP_H as usize / 2) * MAP_W as usize + (MAP_W as usize / 2)) * 4;
        assert!(
            rgba[mid_idx] > 120,
            "expected bright #1 pin / heart at zoomed center"
        );
    }

    #[test]
    fn deserializes_explicit_null_points_from_csharp_json() {
        let json = r##"{
            "worldName": "测试世界",
            "maxTilesX": 8400,
            "maxTilesY": 2400,
            "gridW": 2,
            "gridH": 2,
            "surfaceY": 0.25,
            "rockY": 0.42,
            "hellY": 0.9,
            "spawnX": 0.5,
            "spawnY": 0.24,
            "playerX": 0.5,
            "playerY": 0.25,
            "ores": [{
                "id": "amethyst",
                "name": "紫晶",
                "itemName": "紫晶",
                "modKey": "vanilla",
                "color": "#a855f7",
                "totalTiles": 16,
                "grid": [0, 4, 8, 4],
                "points": null
            }],
            "structures": []
        }"##;
        let parsed: RawOreScan = serde_json::from_str(json).expect("must accept points: null");
        assert_eq!(parsed.ores.len(), 1);
        assert!(parsed.ores[0].points.is_empty());
    }
}
