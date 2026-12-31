//! The world atlas: every scanned tile, where the closest veins are, and the map texture.

mod biomes;
mod crowd;
mod raster;
mod tiles;

use std::{
    cell::RefCell,
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    thread::{self, JoinHandle},
};

use pocket_spec::tex_format;
use pocketjs_core::Ui;
use serde::{Deserialize, Serialize};

use biomes::{Biomes, KINDS, RawBiomes};
pub(crate) use crowd::icon_slot;
use crowd::{Crowd, Icon};
use raster::{Beacon, Picture};
use tiles::Tiles;

/// The map window in framebuffer pixels: `ORE_MAP` of `ui/state.ts` at two pixels per point.
/// Nothing between here and the framebuffer resizes the picture, or the markers would blur.
pub(crate) const MAP_W: u32 = 1394;
pub(crate) const MAP_H: u32 = 640;
/// Side of the textures the picture is cut into.
const PART: usize = 512;
/// Side of the squares used to group tiles into veins worth walking to.
const VEIN_CELL: u32 = 48;
/// Structures cover whole regions, so their three spots sit further apart.
const STRUCTURE_CELL: u32 = 96;
const SPOTS: usize = 3;
const VEIN_LIMIT: usize = 999;
/// A chosen block that was mined hands over to its neighbours this close.
/// `OreTiles.Follow` in the mod uses the same distance.
const FOLLOW: f32 = 12.0;

/// The visible part of the world in `[0, 1]` coordinates.
#[derive(Clone, Copy, Debug)]
pub(crate) struct MapViewport {
    pub zoom: f32,
    center_x: f32,
    center_y: f32,
    /// How many times wider the world is than the map window. The whole world is
    /// stretched to fit; from `zoom == wide` on, tiles are square.
    wide: f32,
}

impl MapViewport {
    pub(crate) fn clamped(zoom: f32, center_x: f32, center_y: f32, wide: f32) -> Self {
        let zoom = if zoom.is_finite() {
            zoom.clamp(1.0, 32.0)
        } else {
            1.0
        };
        let mut view = Self {
            zoom,
            center_x: 0.5,
            center_y: 0.5,
            wide: if wide.is_finite() { wide.max(1.0) } else { 1.0 },
        };
        let (_, _, span_x, span_y) = view.bounds();
        let keep = |center: f32, span: f32| {
            if span >= 1.0 || !center.is_finite() {
                0.5
            } else {
                center.clamp(-span * 0.5, 1.0 + span * 0.5)
            }
        };
        view.center_x = keep(center_x, span_x);
        view.center_y = keep(center_y, span_y);
        view
    }

    /// Left, top, width and height of the view.
    fn bounds(self) -> (f32, f32, f32, f32) {
        let span_x = 1.0 / self.zoom;
        let span_y = (self.wide / self.zoom).min(1.0);
        (
            self.center_x - span_x * 0.5,
            self.center_y - span_y * 0.5,
            span_x,
            span_y,
        )
    }

    fn to_px(self, x: f32, y: f32) -> (i32, i32) {
        let (x0, y0, span_x, span_y) = self.bounds();
        (
            ((x - x0) / span_x * MAP_W as f32).round() as i32,
            ((y - y0) / span_y * MAP_H as f32).round() as i32,
        )
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawOreScan {
    #[serde(default)]
    world_id: i32,
    world_name: String,
    max_tiles_x: u32,
    max_tiles_y: u32,
    /// Tiles per side of one terrain cell.
    terrain_step: u32,
    terrain: String,
    surface_y: f32,
    rock_y: f32,
    hell_y: f32,
    spawn_x: f32,
    spawn_y: f32,
    player_x: f32,
    player_y: f32,
    scanned_at: String,
    ores: Vec<RawOreEntry>,
    structures: Vec<RawOreEntry>,
    /// Missing in files written before 0.0.3.
    #[serde(default)]
    biomes: Option<RawBiomes>,
}

impl RawOreScan {
    fn terrain_size(&self) -> (usize, usize) {
        (
            self.max_tiles_x.div_ceil(self.terrain_step) as usize,
            self.max_tiles_y.div_ceil(self.terrain_step) as usize,
        )
    }

    fn tile_at(&self, x: f32, y: f32) -> (f32, f32) {
        (x * self.max_tiles_x as f32, y * self.max_tiles_y as f32)
    }

    /// 0 surface, 1 underground, 2 cavern, 3 underworld.
    fn layer(&self, row: f32) -> usize {
        let y = row / self.max_tiles_y as f32;
        [self.surface_y, self.rock_y, self.hell_y]
            .iter()
            .filter(|&&depth| y >= depth)
            .count()
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawOreEntry {
    id: String,
    name: String,
    item_name: String,
    mod_key: String,
    color: String,
    #[serde(default)]
    is_point_treasure: bool,
    /// Packed tile list. Treasures list only their top-left tile.
    tiles: String,
}

/// Tiles of one ore sharing a square of the world.
#[derive(Debug)]
struct Cell {
    /// The real tile closest to the middle of the group.
    x: f32,
    y: f32,
    count: u32,
}

struct Layer {
    raw: RawOreEntry,
    is_structure: bool,
    tiles: Tiles,
    cells: Vec<Cell>,
    depth_pcts: [u32; 4],
    color: [u8; 3],
}

struct Atlas {
    scan: RawOreScan,
    terrain: Vec<u8>,
    layers: Vec<Layer>,
    biomes: Option<Biomes>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Spot {
    pub norm_x: f32,
    pub norm_y: f32,
    pub dx: i32,
    pub dy: i32,
    pub distance: u32,
    pub layer: &'static str,
    pub count: u32,
}

/// One block picked on the map, seen from the player.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Block {
    pub x: u32,
    pub y: u32,
    pub dx: i32,
    pub dy: i32,
    pub layer: &'static str,
    /// Connected blocks, up to `VEIN_LIMIT`.
    pub count: usize,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OreSummaryItem {
    pub id: String,
    pub name: String,
    pub item_name: String,
    pub mod_key: String,
    pub color: String,
    pub total: u32,
    pub is_point_treasure: bool,
    pub depth_pcts: [u32; 4],
    pub spots: Vec<Spot>,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OreScanSummary {
    pub available: bool,
    pub world_id: i32,
    pub world_name: String,
    pub tiles_x: u32,
    pub tiles_y: u32,
    pub scanned_at: String,
    pub player_coord: String,
    pub ores: Vec<OreSummaryItem>,
    pub structures: Vec<OreSummaryItem>,
    /// `total` is the percentage of the world.
    pub biomes: Vec<OreSummaryItem>,
    /// The biome the player stands in.
    pub here: Option<&'static str>,
}

const LAYERS: [&str; 4] = ["地表", "地下", "洞穴", "地狱"];

#[derive(Clone, PartialEq)]
struct RenderKey {
    ore: String,
    rev: u32,
    player: (i32, i32),
    view: [u32; 4],
    focus: Option<(u32, u32)>,
    crowd: u32,
}

/// Scan revision, layer index, hovered tile and the vein size counted there.
type HoveredVein = (u32, usize, (u32, u32), usize);

/// Holds the latest scan and draws the zoomed map into six reused textures.
pub(crate) struct OreMapStore {
    resource_root: PathBuf,
    atlas: Option<Atlas>,
    /// The next scan, while it is read in the background.
    loading: Option<JoinHandle<Option<Atlas>>>,
    player: (f32, f32),
    rev: u32,
    textures: [i32; 6],
    drawn: Option<(RenderKey, MapViewport)>,
    /// The vein last hovered, so an idle cursor costs nothing.
    hovered: RefCell<Option<HoveredVein>>,
    crowd: Crowd,
}

impl OreMapStore {
    pub(crate) fn new(resource_root: PathBuf) -> Self {
        let mut store = Self {
            resource_root,
            atlas: None,
            loading: None,
            player: (0.5, 0.25),
            rev: 0,
            textures: [-1; 6],
            drawn: None,
            hovered: RefCell::new(None),
            crowd: Crowd::default(),
        };
        store.reload();
        store
    }

    fn path(&self) -> PathBuf {
        self.resource_root.join("data").join("ore_scan.json")
    }

    /// Reads the new scan in the background, which takes a tenth of a second. `true` once
    /// [`reload`](Self::reload) can take it without waiting.
    pub(crate) fn prepare(&mut self) -> bool {
        if let Some(loading) = &self.loading {
            return loading.is_finished();
        }
        let path = self.path();
        self.loading = thread::Builder::new()
            .name("AkashicGrimoire-scan".to_owned())
            .spawn(move || load(&path))
            .ok();
        self.loading.is_none()
    }

    pub(crate) fn reload(&mut self) -> bool {
        let loaded = match self.loading.take() {
            Some(loading) => loading.join().ok().flatten(),
            None => load(&self.path()),
        };
        let Some(atlas) = loaded else {
            return false;
        };
        self.set_player_pos(atlas.scan.player_x, atlas.scan.player_y);
        self.atlas = Some(atlas);
        self.rev = self.rev.wrapping_add(1);
        self.drawn = None;
        true
    }

    /// Replaces the tiles of the listed ores, as sent after a few blocks changed.
    /// `false` leaves the map for the next full scan file.
    pub(crate) fn update_ores(&mut self, json: &str) -> bool {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Update {
            world_id: i32,
            ores: Vec<RawOreEntry>,
        }
        let Some(atlas) = &mut self.atlas else {
            return false;
        };
        let Ok(update) = serde_json::from_str::<Update>(json) else {
            return false;
        };
        if update.world_id != atlas.scan.world_id {
            return false;
        }
        for raw in update.ores {
            let at = atlas.layers.iter().position(|l| l.raw.id == raw.id);
            let Some(layer) = Layer::new(&atlas.scan, raw, false) else {
                return false;
            };
            match at {
                Some(at) if layer.tiles.total == 0 => drop(atlas.layers.remove(at)),
                Some(at) => atlas.layers[at] = layer,
                None if layer.tiles.total > 0 => {
                    let end = atlas.layers.iter().filter(|l| !l.is_structure).count();
                    atlas.layers.insert(end, layer);
                }
                None => {}
            }
        }
        self.rev = self.rev.wrapping_add(1);
        self.drawn = None;
        true
    }

    /// Where everybody is, as sent by the game.
    pub(crate) fn set_marks(&mut self, json: &str) -> bool {
        self.crowd.set_marks(json)
    }

    /// A head or home picture from the game, premultiplied.
    pub(crate) fn set_icon(&mut self, slot: u16, rgba: &[u8], w: u32, h: u32) {
        self.crowd.set_icon(slot, rgba, w, h);
    }

    pub(crate) fn set_player_pos(&mut self, x: f32, y: f32) {
        self.player = (x.clamp(0.0, 1.0), y.clamp(0.0, 1.0));
    }

    pub(crate) fn summary(&self) -> OreScanSummary {
        let Some(atlas) = &self.atlas else {
            return OreScanSummary::default();
        };
        let list = |structures: bool| {
            atlas
                .layers
                .iter()
                .filter(|layer| layer.is_structure == structures)
                .map(|layer| OreSummaryItem {
                    id: layer.raw.id.clone(),
                    name: layer.raw.name.clone(),
                    item_name: layer.raw.item_name.clone(),
                    mod_key: layer.raw.mod_key.clone(),
                    color: hex(layer.color),
                    total: layer.tiles.total,
                    is_point_treasure: layer.raw.is_point_treasure,
                    depth_pcts: layer.depth_pcts,
                    spots: atlas.spots(layer, self.player),
                })
                .collect()
        };
        let scan = &atlas.scan;
        let (x, y) = scan.tile_at(self.player.0, self.player.1);
        OreScanSummary {
            available: true,
            world_id: scan.world_id,
            world_name: scan.world_name.clone(),
            tiles_x: scan.max_tiles_x,
            tiles_y: scan.max_tiles_y,
            scanned_at: scan.scanned_at.clone(),
            player_coord: coord_label(scan, x, y),
            ores: list(false),
            structures: list(true),
            biomes: atlas.biome_list(self.player),
            here: atlas
                .biomes
                .as_ref()
                .and_then(|biomes| biomes.at(x, y))
                .map(|code| KINDS[usize::from(code)].id),
        }
    }

    /// The biome at a point given as a fraction of the map window.
    pub(crate) fn biome_at(&self, u: f32, v: f32) -> Option<&'static str> {
        let atlas = self.atlas.as_ref()?;
        let (_, view) = self.drawn.as_ref()?;
        let (x0, y0, span_x, span_y) = view.bounds();
        let (x, y) = atlas.scan.tile_at(x0 + u * span_x, y0 + v * span_y);
        let code = atlas.biomes.as_ref()?.at(x, y)?;
        Some(KINDS[usize::from(code)].id)
    }

    /// The layer on screen and its tile at a point given as a fraction of the map window.
    fn tile_under(&self, u: f32, v: f32) -> Option<(&Atlas, usize, (u32, u32))> {
        let atlas = self.atlas.as_ref()?;
        let (key, view) = self.drawn.as_ref()?;
        let index = atlas.layers.iter().position(|l| l.raw.id == key.ore)?;
        let (x0, y0, span_x, span_y) = view.bounds();
        let (x, y) = atlas.scan.tile_at(x0 + u * span_x, y0 + v * span_y);
        // About five logical pixels, and never less than one tile.
        let reach = (atlas.scan.max_tiles_x as f32 * span_x / 140.0).max(1.0);
        let tile = atlas.layers[index].tiles.nearest(x, y, reach)?;
        Some((atlas, index, tile))
    }

    /// The tile of a numbered pin `(1..=3)` whose disc or tip lies under `(u, v)`.
    fn pin_under(
        &self,
        atlas: &Atlas,
        view: MapViewport,
        spots: &[Spot],
        u: f32,
        v: f32,
    ) -> Option<(f32, f32)> {
        let (px, py) = (u * MAP_W as f32, v * MAP_H as f32);
        for spot in spots {
            let (tx, tip) = view.to_px(spot.norm_x, spot.norm_y);
            let cy = raster::pin_center(tip);
            let on_disc = (px - tx as f32).hypot(py - cy as f32) <= 24.0;
            let on_tip = (px - tx as f32).hypot(py - tip as f32) <= 14.0;
            if on_disc || on_tip {
                return Some(atlas.scan.tile_at(spot.norm_x, spot.norm_y));
            }
        }
        None
    }

    fn clamp_tile(scan: &RawOreScan, x: f32, y: f32) -> (u32, u32) {
        (
            (x.floor().max(0.0) as u32).min(scan.max_tiles_x.saturating_sub(1)),
            (y.floor().max(0.0) as u32).min(scan.max_tiles_y.saturating_sub(1)),
        )
    }

    pub(crate) fn pick(&self, u: f32, v: f32) -> Option<(u32, u32)> {
        let atlas = self.atlas.as_ref()?;
        let (key, view) = self.drawn.as_ref()?;
        if let Some(code) = Biomes::code_of(&key.ore) {
            let biomes = atlas.biomes.as_ref()?;
            if let Some((x, y)) = self.pin_under(
                atlas,
                *view,
                &atlas.biome_spots(biomes, code, self.player),
                u,
                v,
            ) {
                return Some(Self::clamp_tile(&atlas.scan, x, y));
            }
            let (x0, y0, span_x, span_y) = view.bounds();
            let (x, y) = atlas.scan.tile_at(x0 + u * span_x, y0 + v * span_y);
            return (biomes.at(x, y) == Some(code)).then(|| Self::clamp_tile(&atlas.scan, x, y));
        }
        let index = atlas.layers.iter().position(|l| l.raw.id == key.ore)?;
        let layer = &atlas.layers[index];
        if let Some((x, y)) = self.pin_under(atlas, *view, &atlas.spots(layer, self.player), u, v) {
            return layer
                .tiles
                .nearest(x, y, 2.0)
                .or_else(|| Some(Self::clamp_tile(&atlas.scan, x, y)));
        }
        self.tile_under(u, v).map(|(.., tile)| tile)
    }

    /// The chosen block, or the closest one left of its vein once it has been mined.
    /// Biomes and structures keep the exact tile the reader picked.
    pub(crate) fn block(&self, ore_id: &str, x: u32, y: u32) -> Option<Block> {
        let atlas = self.atlas.as_ref()?;
        if Biomes::code_of(ore_id).is_some() {
            if x >= atlas.scan.max_tiles_x || y >= atlas.scan.max_tiles_y {
                return None;
            }
            let (px, py) = atlas.scan.tile_at(self.player.0, self.player.1);
            return Some(Block {
                x,
                y,
                dx: x as i32 - px as i32,
                dy: y as i32 - py as i32,
                layer: LAYERS[atlas.scan.layer(y as f32)],
                count: 0,
            });
        }
        let index = atlas.layers.iter().position(|l| l.raw.id == ore_id)?;
        let layer = &atlas.layers[index];
        if layer.is_structure {
            if x >= atlas.scan.max_tiles_x || y >= atlas.scan.max_tiles_y {
                return None;
            }
            let (dx, dy) = self.way_to(atlas, layer, (x, y));
            return Some(Block {
                x,
                y,
                dx,
                dy,
                layer: LAYERS[atlas.scan.layer(y as f32)],
                count: 0,
            });
        }
        let reach = if layer.raw.is_point_treasure {
            0.5
        } else {
            FOLLOW
        };
        let (from_x, from_y) = (x as f32 + 0.5, y as f32 + 0.5);
        let tile = layer.tiles.nearest(from_x, from_y, reach)?;
        let (dx, dy) = self.way_to(atlas, layer, tile);
        Some(Block {
            x: tile.0,
            y: tile.1,
            dx,
            dy,
            layer: LAYERS[atlas.scan.layer(tile.1 as f32)],
            count: self.vein_size(atlas, index, tile),
        })
    }

    /// Columns and rows from the player. Treasures are two by two, so aim at their middle.
    fn way_to(&self, atlas: &Atlas, layer: &Layer, tile: (u32, u32)) -> (i32, i32) {
        let (px, py) = atlas.scan.tile_at(self.player.0, self.player.1);
        let middle = i32::from(layer.raw.is_point_treasure);
        (
            tile.0 as i32 + middle - px as i32,
            tile.1 as i32 + middle - py as i32,
        )
    }

    fn vein_size(&self, atlas: &Atlas, index: usize, tile: (u32, u32)) -> usize {
        let mut hovered = self.hovered.borrow_mut();
        match *hovered {
            Some((rev, at, last, count)) if (rev, at, last) == (self.rev, index, tile) => count,
            _ => {
                let count = atlas.layers[index].tiles.vein(tile, VEIN_LIMIT);
                *hovered = Some((self.rev, index, tile, count));
                count
            }
        }
    }

    /// Names the vein, structure or biome under the cursor.
    pub(crate) fn hover_label(&self, u: f32, v: f32) -> Option<String> {
        if let (Some(atlas), Some((_, view))) = (&self.atlas, &self.drawn)
            && let Some(label) = self.crowd.label(&atlas.scan, *view, u, v)
        {
            return Some(label);
        }
        let atlas = self.atlas.as_ref()?;
        let (key, view) = self.drawn.as_ref()?;
        if let Some(code) = Biomes::code_of(&key.ore) {
            let biomes = atlas.biomes.as_ref()?;
            if let Some((x, y)) = self.pin_under(
                atlas,
                *view,
                &atlas.biome_spots(biomes, code, self.player),
                u,
                v,
            ) {
                let (px, py) = atlas.scan.tile_at(self.player.0, self.player.1);
                let (dx, dy) = (x.round() as i32 - px as i32, y.round() as i32 - py as i32);
                return Some(format!(
                    "{} · {} {} 格 {} {} 格",
                    KINDS[usize::from(code)].name,
                    if dx < 0 { "西" } else { "东" },
                    dx.abs(),
                    if dy > 0 { "下" } else { "上" },
                    dy.abs()
                ));
            }
            let id = self.biome_at(u, v)?;
            let kind = KINDS.iter().find(|kind| kind.id == id)?;
            if id == key.ore {
                let (x0, y0, span_x, span_y) = view.bounds();
                let (x, y) = atlas.scan.tile_at(x0 + u * span_x, y0 + v * span_y);
                let (px, py) = atlas.scan.tile_at(self.player.0, self.player.1);
                let (dx, dy) = (x.round() as i32 - px as i32, y.round() as i32 - py as i32);
                return Some(format!(
                    "{} · {} {} 格 {} {} 格",
                    kind.name,
                    if dx < 0 { "西" } else { "东" },
                    dx.abs(),
                    if dy > 0 { "下" } else { "上" },
                    dy.abs()
                ));
            }
            return Some(kind.name.to_owned());
        }
        let (atlas, index, tile) = match self.tile_under(u, v) {
            Some(found) => found,
            None => {
                let index = atlas.layers.iter().position(|l| l.raw.id == key.ore)?;
                let layer = &atlas.layers[index];
                let (x, y) =
                    self.pin_under(atlas, *view, &atlas.spots(layer, self.player), u, v)?;
                let tile = layer
                    .tiles
                    .nearest(x, y, 2.0)
                    .unwrap_or_else(|| Self::clamp_tile(&atlas.scan, x, y));
                (atlas, index, tile)
            }
        };
        let layer = &atlas.layers[index];
        let mut label = layer.raw.name.clone();
        if !layer.raw.is_point_treasure && !layer.is_structure {
            let count = self.vein_size(atlas, index, tile);
            let more = if count == VEIN_LIMIT { "+" } else { "" };
            label += &format!(" · 这一片 {count}{more} 格");
        }
        let (dx, dy) = self.way_to(atlas, layer, tile);
        label += &format!(
            " · {} {} 格 {} {} 格",
            if dx < 0 { "西" } else { "东" },
            dx.abs(),
            if dy > 0 { "下" } else { "上" },
            dy.abs()
        );
        Some(label)
    }

    /// Draws `(ore, view, focus)` when something changed and returns the texture handles in row order.
    pub(crate) fn render_texture(
        &mut self,
        ui: &mut Ui,
        ore_id: &str,
        view: MapViewport,
        focus: Option<(u32, u32)>,
    ) -> Option<[i32; 6]> {
        let atlas = self.atlas.as_ref()?;
        let biome = Biomes::code_of(ore_id);
        let layer = atlas.layers.iter().find(|layer| layer.raw.id == ore_id);
        let key = RenderKey {
            ore: ore_id.to_owned(),
            rev: self.rev,
            player: view.to_px(self.player.0, self.player.1),
            view: [view.zoom, view.center_x, view.center_y, view.wide].map(f32::to_bits),
            focus,
            crowd: self.crowd.rev,
        };
        if self.drawn.as_ref().is_some_and(|(last, _)| *last == key) {
            return Some(self.textures);
        }
        let rgba = match biome {
            Some(code) => atlas.paint_biome(code, self.player, view, focus, &self.crowd)?,
            None => atlas.paint(layer?, self.player, view, focus, &self.crowd),
        };
        // PocketJS accepts power-of-two textures up to 512px, so split only after
        // drawing the markers that cross tile borders.
        self.drawn = None;
        let mut part = Vec::with_capacity(PART * PART * 4);
        for (i, handle) in self.textures.iter_mut().enumerate() {
            let (x, y) = ((i % 3) * PART, (i / 3) * PART);
            let width = PART.min(MAP_W as usize - x);
            let height = PART.min(MAP_H as usize - y);
            part.clear();
            for row in y..y + height {
                let start = (row * MAP_W as usize + x) * 4;
                part.extend_from_slice(&rgba[start..start + width * 4]);
                // The rest of the last column stays see-through.
                part.resize((row - y + 1) * PART * 4, 0);
            }
            if *handle < 0 {
                *handle = ui.upload_texture(&part, 512, height as u32, tex_format::RGBA8);
                if *handle < 0 {
                    return None;
                }
            } else if !ui.update_texture_rect(*handle, 0, 0, 512, height as u32, &part) {
                return None;
            }
        }
        self.drawn = Some((key, view));
        Some(self.textures)
    }
}

fn load(path: &Path) -> Option<Atlas> {
    Atlas::new(serde_json::from_slice(&fs::read(path).ok()?).ok()?)
}

impl Atlas {
    /// `None` when the file is damaged or comes from an older version.
    fn new(mut scan: RawOreScan) -> Option<Self> {
        if scan.max_tiles_x == 0 || scan.max_tiles_y == 0 || scan.terrain_step == 0 {
            return None;
        }
        let (cols, rows) = scan.terrain_size();
        let terrain = tiles::unpack_terrain(&scan.terrain, cols * rows)?;
        let ores = std::mem::take(&mut scan.ores);
        let structures = std::mem::take(&mut scan.structures);
        let layers = ores
            .into_iter()
            .map(|raw| (raw, false))
            .chain(structures.into_iter().map(|raw| (raw, true)))
            .map(|(raw, is_structure)| Layer::new(&scan, raw, is_structure))
            .collect::<Option<_>>()?;
        let biomes = scan
            .biomes
            .take()
            .and_then(|raw| Biomes::new(&raw, scan.max_tiles_x, scan.max_tiles_y));
        Some(Self {
            scan,
            terrain,
            layers,
            biomes,
        })
    }

    fn biome_list(&self, player: (f32, f32)) -> Vec<OreSummaryItem> {
        let Some(biomes) = &self.biomes else {
            return Vec::new();
        };
        let item = |code: u8| {
            let kind = &KINDS[usize::from(code)];
            OreSummaryItem {
                id: kind.id.to_owned(),
                name: kind.name.to_owned(),
                item_name: String::new(),
                mod_key: kind.mod_key.to_owned(),
                color: hex(kind.color),
                total: biomes.share(code),
                is_point_treasure: false,
                depth_pcts: [0; 4],
                spots: self.biome_spots(biomes, code, player),
            }
        };
        biomes.present().map(item).collect()
    }

    fn biome_spots(&self, biomes: &Biomes, code: u8, player: (f32, f32)) -> Vec<Spot> {
        let (px, py) = self.scan.tile_at(player.0, player.1);
        biomes
            .nearest(code, px, py, SPOTS)
            .into_iter()
            .map(|(x, y, count)| self.spot((px, py), (x, y), count))
            .collect()
    }

    fn spot(&self, (px, py): (f32, f32), (x, y): (f32, f32), count: u32) -> Spot {
        Spot {
            norm_x: x / self.scan.max_tiles_x as f32,
            norm_y: y / self.scan.max_tiles_y as f32,
            dx: (x - px).round() as i32,
            dy: (y - py).round() as i32,
            distance: (x - px).hypot(y - py).round() as u32,
            layer: LAYERS[self.scan.layer(y)],
            count,
        }
    }

    /// The places to go first: close by, but a rich vein is worth a longer walk.
    fn spots(&self, layer: &Layer, player: (f32, f32)) -> Vec<Spot> {
        let (px, py) = self.scan.tile_at(player.0, player.1);
        let distance = |cell: &Cell| (cell.x - px).hypot(cell.y - py);
        let score = |cell: &Cell| {
            let far = distance(cell);
            if layer.raw.is_point_treasure {
                -far
            } else {
                cell.count as f32 / (400.0 + far)
            }
        };
        let mut ranked: Vec<_> = layer.cells.iter().map(|cell| (score(cell), cell)).collect();
        ranked.sort_by(|a, b| b.0.total_cmp(&a.0));
        let (gap_x, gap_y) = if layer.is_structure {
            (900.0, 500.0)
        } else if layer.raw.is_point_treasure {
            (1.0, 1.0)
        } else {
            (120.0, 90.0)
        };
        let mut chosen: Vec<&Cell> = Vec::with_capacity(SPOTS);
        for (_, cell) in ranked {
            if chosen
                .iter()
                .all(|other| (other.x - cell.x).abs() >= gap_x || (other.y - cell.y).abs() >= gap_y)
            {
                chosen.push(cell);
                if chosen.len() == SPOTS {
                    break;
                }
            }
        }
        chosen
            .into_iter()
            .map(|cell| self.spot((px, py), (cell.x, cell.y), cell.count))
            .collect()
    }

    fn paint_biome(
        &self,
        code: u8,
        player: (f32, f32),
        view: MapViewport,
        focus: Option<(u32, u32)>,
        crowd: &Crowd,
    ) -> Option<Vec<u8>> {
        let biomes = self.biomes.as_ref()?;
        Some(raster::paint(
            &Picture {
                scan: &self.scan,
                terrain: &self.terrain,
                biome: Some((biomes, code)),
                tiles: &Tiles::default(),
                color: KINDS[usize::from(code)].color,
                beacons: None,
                spots: &self.biome_spots(biomes, code, player),
                player,
                focus,
                crowd,
            },
            view,
        ))
    }

    fn paint(
        &self,
        layer: &Layer,
        player: (f32, f32),
        view: MapViewport,
        focus: Option<(u32, u32)>,
        crowd: &Crowd,
    ) -> Vec<u8> {
        raster::paint(
            &Picture {
                scan: &self.scan,
                terrain: &self.terrain,
                biome: None,
                tiles: &layer.tiles,
                color: layer.color,
                beacons: layer.raw.is_point_treasure.then_some({
                    if layer.raw.id == "life_crystal" {
                        Beacon::Heart
                    } else {
                        Beacon::Diamond
                    }
                }),
                spots: &self.spots(layer, player),
                player,
                focus,
                crowd,
            },
            view,
        )
    }
}

impl Layer {
    fn new(scan: &RawOreScan, raw: RawOreEntry, is_structure: bool) -> Option<Self> {
        let tiles = Tiles::unpack(&raw.tiles, scan.max_tiles_x, scan.max_tiles_y)?;
        let mut depth = [0u64; 4];
        for run in &tiles.runs {
            let middle = run.y as f32 + run.len as f32 * 0.5;
            depth[scan.layer(middle)] += u64::from(run.len);
        }
        let total = u64::from(tiles.total.max(1));
        Some(Self {
            cells: if raw.is_point_treasure {
                // The marked tile is the top-left of a two-by-two object.
                let points = tiles.runs.iter().flat_map(|run| {
                    (run.y..run.y + run.len).map(|y| Cell {
                        x: run.x as f32 + 1.0,
                        y: y as f32 + 1.0,
                        count: 1,
                    })
                });
                points.collect()
            } else {
                group(
                    &tiles,
                    if is_structure {
                        STRUCTURE_CELL
                    } else {
                        VEIN_CELL
                    },
                )
            },
            depth_pcts: depth.map(|count| (count * 100 / total) as u32),
            color: mark_color(&raw),
            raw,
            is_structure,
            tiles,
        })
    }
}

/// Groups tiles by square and anchors each group on one of its own tiles.
fn group(tiles: &Tiles, side: u32) -> Vec<Cell> {
    #[derive(Default)]
    struct Sum {
        x: u64,
        y: u64,
        count: u64,
        best: (f32, f32, f32),
    }
    let mut sums: HashMap<(u32, u32), Sum> = HashMap::new();
    let parts = || {
        tiles.runs.iter().flat_map(move |run| {
            (run.y..run.y + run.len).map(move |y| ((run.x / side, y / side), run.x, y))
        })
    };
    for (key, x, y) in parts() {
        let sum = sums.entry(key).or_default();
        sum.x += u64::from(x);
        sum.y += u64::from(y);
        sum.count += 1;
        sum.best.0 = f32::INFINITY;
    }
    for (key, x, y) in parts() {
        let sum = sums.get_mut(&key).expect("counted above");
        let count = sum.count as f32;
        let (x, y) = (x as f32, y as f32);
        let far = (sum.x as f32 / count - x).hypot(sum.y as f32 / count - y);
        if far < sum.best.0 {
            sum.best = (far, x + 0.5, y + 0.5);
        }
    }
    let mut cells: Vec<_> = sums
        .into_iter()
        .map(|(key, sum)| {
            let cell = Cell {
                x: sum.best.1,
                y: sum.best.2,
                count: sum.count as u32,
            };
            (key, cell)
        })
        .collect();
    // HashMap order differs per run; equal scores must not swap places.
    cells.sort_unstable_by_key(|(key, _)| *key);
    cells.into_iter().map(|(_, cell)| cell).collect()
}

fn hex([r, g, b]: [u8; 3]) -> String {
    format!("#{r:02x}{g:02x}{b:02x}")
}

/// The ore's own color, lifted until it stands out on dark terrain.
fn mark_color(raw: &RawOreEntry) -> [u8; 3] {
    let hex = raw.color.trim_start_matches('#');
    let value = u32::from_str_radix(hex, 16).unwrap_or(0x00f5_c84b);
    let rgb = [value >> 16 & 255, value >> 8 & 255, value & 255].map(|v| v as f32);
    let luma = rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11;
    let lift = ((150.0 - luma) / (255.0 - luma)).max(0.0);
    rgb.map(|v| (v + (255.0 - v) * lift) as u8)
}

/// Compass and depth meter wording, counted from the world center and the surface.
fn coord_label(scan: &RawOreScan, x: f32, y: f32) -> String {
    let dx = x.round() as i32 - (scan.max_tiles_x / 2) as i32;
    let surface = (scan.surface_y * scan.max_tiles_y as f32).round() as i32;
    let dy = y.round() as i32 - surface;
    let side = match dx {
        -14..=14 => "中心".to_owned(),
        ..-14 => format!("西{}", -dx),
        _ => format!("东{dx}"),
    };
    let depth = ["高空", "地下", "洞穴", "地狱"][scan.layer(y)];
    format!("{side} · {depth}{}", dy.abs())
}

#[cfg(test)]
mod tests {
    use super::{
        tiles::tests::{pack, pack_terrain},
        *,
    };

    const W: u32 = 1200;
    const H: u32 = 400;

    fn entry(id: &str, runs: &[(u32, u32)]) -> serde_json::Value {
        serde_json::json!({
            "id": id, "name": "铁矿", "itemName": "铁矿", "modKey": "vanilla", "color": "#b89f8d",
            "isPointTreasure": id == "life_crystal", "tiles": pack(runs),
        })
    }

    fn scan_json(ores: Vec<serde_json::Value>) -> serde_json::Value {
        serde_json::json!({
            "worldName": "测试", "maxTilesX": W, "maxTilesY": H, "terrainStep": 4,
            "terrain": pack_terrain(&[(0, 300 * 25), (9, 300 * 75)]),
            "surfaceY": 0.25, "rockY": 0.5, "hellY": 0.9, "spawnX": 0.5, "spawnY": 0.25,
            "playerX": 0.5, "playerY": 0.25, "scannedAt": "12:00:00",
            "ores": ores, "structures": [],
        })
    }

    fn atlas(ores: Vec<serde_json::Value>) -> Atlas {
        Atlas::new(serde_json::from_value(scan_json(ores)).unwrap()).unwrap()
    }

    /// A square block of tiles.
    fn block(x: u32, y: u32, side: u32) -> Vec<(u32, u32)> {
        (x..x + side).map(|x| (x * H + y, side)).collect()
    }

    fn pixel(rgba: &[u8], (x, y): (i32, i32)) -> [u8; 3] {
        let i = (y as usize * MAP_W as usize + x as usize) * 4;
        rgba[i..i + 3].try_into().unwrap()
    }

    #[test]
    fn close_veins_beat_far_ones_unless_much_richer() {
        let mut runs = block(100, 300, 12);
        runs.extend(block(620, 150, 4));
        let atlas = atlas(vec![entry("iron", &runs)]);
        let near_player = atlas.spots(&atlas.layers[0], (0.5, 0.25));
        // 144 tiles 500 away outweigh 16 tiles next door.
        assert_eq!(near_player[0].count, 144);
        assert_eq!(near_player[1].count, 16);
        let near = &near_player[1];
        assert_eq!((near.layer, near.dx > 0, near.dy > 0), ("地下", true, true));
        // The anchor is a tile of the vein, not an average that may miss it.
        let tile = (near.norm_x * W as f32, near.norm_y * H as f32);
        assert!((620.0..624.0).contains(&tile.0) && (150.0..154.0).contains(&tile.1));
        assert_eq!(atlas.layers[0].depth_pcts, [0, 10, 90, 0]);
    }

    #[test]
    fn marks_exactly_the_scanned_blocks_as_squares() {
        let atlas = atlas(vec![entry(
            "iron",
            &[(700 * H + 300, 1), (702 * H + 300, 2)],
        )]);
        let layer = &atlas.layers[0];
        let wide = W as f32 / H as f32 / (MAP_W as f32 / MAP_H as f32);
        let view = MapViewport::clamped(32.0, 701.5 / W as f32, 301.0 / H as f32, wide);
        let rgba = atlas.paint(layer, (0.0, 0.0), view, None, &Crowd::default());
        let middle = |x: f32, y: f32| view.to_px((x + 0.5) / W as f32, (y + 0.5) / H as f32);
        for (x, y) in [(700.0, 300.0), (702.0, 300.0), (702.0, 301.0)] {
            assert_eq!(pixel(&rgba, middle(x, y)), layer.color, "{x} {y}");
        }
        for (x, y) in [(701.0, 300.0), (700.0, 301.0), (703.0, 301.0)] {
            assert_ne!(pixel(&rgba, middle(x, y)), layer.color, "{x} {y}");
        }
        let (a, b) = (middle(700.0, 300.0), middle(701.0, 301.0));
        assert!(
            ((b.0 - a.0) - (b.1 - a.1)).abs() <= 1,
            "tiles must be square"
        );
    }

    #[test]
    fn a_single_block_stays_visible_on_the_whole_world() {
        let atlas = atlas(vec![entry("iron", &[(300 * H + 350, 1)])]);
        let layer = &atlas.layers[0];
        let view = MapViewport::clamped(1.0, 0.1, 0.9, 1.5);
        let rgba = atlas.paint(layer, (0.9, 0.1), view, None, &Crowd::default());
        let marked = rgba.as_chunks::<4>().0.iter();
        let marked = marked.filter(|px| px[..3] == layer.color).count();
        assert_eq!(marked, (4 * 4) as usize);
        // Zoom 1 always shows the full world, whatever center was asked for.
        assert_eq!(view.to_px(0.0, 0.0), (0, 0));
        assert_eq!(view.to_px(1.0, 1.0), (MAP_W as i32, MAP_H as i32));
    }

    #[test]
    fn treasures_list_the_nearest_first() {
        let points = [(80 * H + 200, 1), (640 * H + 120, 1), (660 * H + 390, 1)];
        let atlas = atlas(vec![entry("life_crystal", &points)]);
        let spots = atlas.spots(&atlas.layers[0], (0.5, 0.25));
        assert_eq!((spots[0].dx, spots[0].dy), (41, 21));
        assert_eq!(spots.len(), 3);
        assert_eq!(spots[1].layer, "地狱");
        assert_eq!(coord_label(&atlas.scan, 641.0, 121.0), "东41 · 地下21");
    }

    #[test]
    fn a_chosen_block_is_framed_without_hiding_it() {
        let atlas = atlas(vec![entry("iron", &[(700 * H + 300, 1)])]);
        let layer = &atlas.layers[0];
        for zoom in [1.0, 32.0] {
            let view = MapViewport::clamped(zoom, 700.0 / W as f32, 300.0 / H as f32, 1.5);
            let plain = atlas.paint(layer, (0.0, 0.0), view, None, &Crowd::default());
            let framed = atlas.paint(layer, (0.0, 0.0), view, Some((700, 300)), &Crowd::default());
            let middle = view.to_px(700.5 / W as f32, 300.5 / H as f32);
            assert_ne!(plain, framed);
            assert_eq!(pixel(&framed, middle), layer.color);
        }
    }

    #[test]
    fn friends_show_their_head_and_goal_but_no_route() {
        let atlas = atlas(vec![entry("iron", &[(100 * H + 100, 1)])]);
        let layer = &atlas.layers[0];
        let view = MapViewport::clamped(1.0, 0.5, 0.5, 1.5);
        let paint = |crowd: &Crowd| atlas.paint(layer, (0.1, 0.2), view, None, crowd);
        let marks = |world: i32| {
            serde_json::json!({"type": "map_marks", "worldId": world, "me": 0, "bed": null, "friends": [
                {"slot": 3, "name": "小明", "x": 900, "y": 200, "target": {"name": "钻石", "x": 600, "y": 300}},
                {"slot": 4, "name": "小红", "x": 300, "y": 300, "target": null},
            ]})
            .to_string()
        };
        let mut crowd = Crowd::default();
        let alone = paint(&crowd);
        assert!(crowd.set_marks(&marks(0)) && !crowd.set_marks(&marks(0)));
        let head = [20, 200, 30, 255].repeat(40 * 40);
        crowd.set_icon(3, &head, 40, 40);
        let together = paint(&crowd);
        let at = |x: f32, y: f32| view.to_px(x / W as f32, y / H as f32);
        assert_eq!(pixel(&together, at(900.0, 200.0)), [20, 200, 30]);
        // The teal of the friend's pin, and the red of the reader's first spot.
        let (x, tip) = at(600.0, 300.0);
        assert_eq!(pixel(&together, (x + 13, tip - 35)), [22, 98, 122]);
        let (x, tip) = at(100.5, 100.5);
        assert_eq!(pixel(&together, (x + 13, tip - 35)), [178, 36, 32]);
        // Half way between the friend and what they are after there is nothing new.
        let between = at(750.0, 250.0);
        assert_eq!(pixel(&together, between), pixel(&alone, between));
        assert_ne!(
            pixel(&together, at(300.0, 300.0)),
            pixel(&alone, at(300.0, 300.0))
        );
        let label = |x: f32, y: f32, rise: i32| {
            let (x, y) = at(x, y);
            let (u, v) = (x as f32 / MAP_W as f32, (y - rise) as f32 / MAP_H as f32);
            crowd.label(&atlas.scan, view, u, v)
        };
        assert_eq!(label(900.0, 200.0, 0).as_deref(), Some("小明"));
        assert_eq!(
            label(600.0, 300.0, 35).as_deref(),
            Some("小明 已追踪：钻石")
        );
        assert_eq!(label(300.0, 100.0, 0), None);
        crowd.set_marks(&marks(9));
        assert_eq!(paint(&crowd), alone, "marks of another world are not drawn");
        assert_eq!(icon_slot(-2_000_000_003), Some(3));
        assert_eq!((icon_slot(-1_000_005), icon_slot(7)), (None, None));
    }

    #[test]
    fn older_scan_files_are_ignored() {
        let old = serde_json::json!({ "worldName": "旧", "gridW": 144, "ores": [] });
        assert!(serde_json::from_value::<RawOreScan>(old).is_err());
    }

    #[test]
    fn changed_ores_replace_their_layer_only() {
        let dir = std::env::temp_dir().join(format!("akashic-ore-{}", std::process::id()));
        fs::create_dir_all(dir.join("data")).unwrap();
        let mut file = scan_json(vec![entry("iron", &[(5, 3)]), entry("gold", &[(900, 2)])]);
        file["worldId"] = 7.into();
        fs::write(dir.join("data/ore_scan.json"), file.to_string()).unwrap();
        let mut store = OreMapStore::new(dir.clone());
        fs::remove_dir_all(&dir).unwrap();
        let send = |store: &mut OreMapStore, world: i32, ores: Vec<serde_json::Value>| {
            store.update_ores(&serde_json::json!({ "worldId": world, "ores": ores }).to_string())
        };
        let totals = |store: &OreMapStore| {
            let ores = store.summary().ores;
            ores.into_iter()
                .map(|o| (o.id, o.total))
                .collect::<Vec<_>>()
        };
        assert!(send(&mut store, 7, vec![entry("iron", &[(5, 1)])]));
        assert_eq!(totals(&store), [("iron".into(), 1), ("gold".into(), 2)]);
        assert!(!send(&mut store, 8, vec![entry("gold", &[(1, 9)])]));
        assert!(send(
            &mut store,
            7,
            vec![entry("iron", &[]), entry("tin", &[(20, 4)])]
        ));
        assert_eq!(totals(&store), [("gold".into(), 2), ("tin".into(), 4)]);
    }

    #[test]
    fn picks_and_describes_structures_and_biomes_on_the_map() {
        let mut runs = Vec::new();
        // 150 x 50 cells of 8 tiles each = 1200 x 400: sky on top, forest left, jungle right.
        runs.push((0u8, 150 * 10));
        for _ in 0..40 {
            runs.extend([(1u8, 75), (4u8, 75)]);
        }
        let mut file = scan_json(vec![]);
        file["structures"] = serde_json::json!([entry("struct_dungeon", &block(200, 150, 16))]);
        file["biomes"] = serde_json::json!({ "step": 8, "cells": pack_terrain(&runs) });
        let atlas = Atlas::new(serde_json::from_value(file).unwrap()).unwrap();
        let view = MapViewport::clamped(1.0, 0.5, 0.5, 1.5);
        let key = |ore: &str| RenderKey {
            ore: ore.to_owned(),
            rev: 0,
            player: view.to_px(0.5, 0.25),
            view: [view.zoom, view.center_x, view.center_y, view.wide].map(f32::to_bits),
            focus: None,
            crowd: 0,
        };
        let mut store = OreMapStore {
            resource_root: PathBuf::new(),
            atlas: Some(atlas),
            loading: None,
            player: (0.5, 0.25),
            rev: 0,
            textures: [-1; 6],
            drawn: Some((key("struct_dungeon"), view)),
            hovered: RefCell::new(None),
            crowd: Crowd::default(),
        };
        // Click a structure tile
        let picked = store.pick(208.0 / W as f32, 158.0 / H as f32).unwrap();
        assert!((200..216).contains(&picked.0) && (150..166).contains(&picked.1));
        let info = store.block("struct_dungeon", picked.0, picked.1).unwrap();
        assert_eq!((info.x, info.y, info.count), (picked.0, picked.1, 0));

        // Switch drawn view to jungle biome: clicking jungle picks coordinates, clicking forest returns None (so UI switches biome)
        store.drawn = Some((key("biome_jungle"), view));
        let jungle = store.pick(900.0 / W as f32, 250.0 / H as f32).unwrap();
        assert_eq!(jungle, (900, 250));
        assert_eq!(store.pick(300.0 / W as f32, 250.0 / H as f32), None);
        assert_eq!(
            store.biome_at(300.0 / W as f32, 250.0 / H as f32),
            Some("biome_forest")
        );
        let biome_block = store.block("biome_jungle", jungle.0, jungle.1).unwrap();
        assert_eq!(
            (biome_block.x, biome_block.y, biome_block.dx, biome_block.dy),
            (900, 250, 300, 150)
        );
    }
}
