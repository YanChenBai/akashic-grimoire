//! Where each biome lies, from the coarse grid the scanner packs into the scan file.

use serde::Deserialize;

use super::tiles::unpack_terrain;

/// Areas smaller than this many cells are not worth a pin.
const LEAST_CELLS: usize = 10;

#[derive(Debug, Deserialize)]
pub(super) struct RawBiomes {
    /// Tiles per side of one cell.
    step: u32,
    cells: String,
}

pub(super) struct Kind {
    pub id: &'static str,
    pub name: &'static str,
    pub mod_key: &'static str,
    pub color: [u8; 3],
}

const fn kind(id: &'static str, name: &'static str, mod_key: &'static str, color: [u8; 3]) -> Kind {
    Kind {
        id,
        name,
        mod_key,
        color,
    }
}

/// By cell code, in the order of `enum Biome` in `mod/AkashicGrimoire/BiomeGrid.cs`.
/// `SKY` is the empty space nobody asks the way to.
pub(super) const KINDS: [Kind; 23] = [
    kind("biome_sky", "天空", "vanilla", [32, 46, 70]),
    kind("biome_forest", "森林", "vanilla", [139, 191, 74]),
    kind("biome_snow", "雪原", "vanilla", [200, 226, 242]),
    kind("biome_desert", "沙漠", "vanilla", [230, 194, 103]),
    kind("biome_jungle", "丛林", "vanilla", [38, 145, 84]),
    kind("biome_corruption", "腐化之地", "vanilla", [128, 84, 200]),
    kind("biome_crimson", "猩红之地", "vanilla", [204, 62, 70]),
    kind("biome_hallow", "神圣之地", "vanilla", [240, 143, 214]),
    kind("biome_ocean", "海洋", "vanilla", [50, 126, 214]),
    kind("biome_mushroom", "发光蘑菇地", "vanilla", [84, 104, 255]),
    kind("biome_granite", "花岗岩洞", "vanilla", [98, 116, 190]),
    kind("biome_marble", "大理石洞", "vanilla", [236, 230, 216]),
    kind("biome_dungeon", "地牢", "vanilla", [96, 178, 190]),
    kind("biome_temple", "丛林神庙", "vanilla", [196, 120, 38]),
    kind("biome_spider", "蜘蛛洞", "vanilla", [172, 172, 172]),
    kind("biome_cavern", "普通洞穴", "vanilla", [130, 108, 90]),
    kind("biome_underworld", "地狱", "vanilla", [226, 88, 44]),
    kind("biome_sunken_sea", "沉沦之海", "calamity", [44, 204, 206]),
    kind("biome_sulphur_sea", "硫磺海", "calamity", [168, 184, 52]),
    kind("biome_abyss", "深渊", "calamity", [44, 98, 136]),
    kind("biome_astral", "星辉瘟疫", "calamity", [208, 120, 236]),
    kind("biome_crag", "硫火之崖", "calamity", [214, 32, 60]),
    kind(
        "biome_aquatic_depths",
        "水生深渊",
        "thorium",
        [26, 160, 190],
    ),
];
pub(super) const SKY: u8 = 0;

/// A connected area of one biome.
struct Region {
    code: u8,
    /// The cell closest to the middle, in tiles.
    x: f32,
    y: f32,
    cells: usize,
}

pub(super) struct Biomes {
    pub step: u32,
    pub cols: usize,
    pub rows: usize,
    pub cells: Vec<u8>,
    /// Largest first within each biome.
    regions: Vec<Region>,
    /// Cells per code.
    totals: [usize; KINDS.len()],
}

impl Biomes {
    pub(super) fn new(raw: &RawBiomes, width: u32, height: u32) -> Option<Self> {
        if raw.step == 0 {
            return None;
        }
        let cols = width.div_ceil(raw.step) as usize;
        let rows = height.div_ceil(raw.step) as usize;
        let mut cells = unpack_terrain(&raw.cells, cols * rows)?;
        let mut totals = [0; KINDS.len()];
        for cell in &mut cells {
            // Written by a newer mod: nothing to say about it.
            if usize::from(*cell) >= KINDS.len() {
                *cell = SKY;
            }
            totals[usize::from(*cell)] += 1;
        }
        Some(Self {
            step: raw.step,
            regions: regions(&cells, cols, raw.step),
            cols,
            rows,
            cells,
            totals,
        })
    }

    pub(super) fn code_of(id: &str) -> Option<u8> {
        KINDS
            .iter()
            .position(|kind| kind.id == id)
            .filter(|&code| code != usize::from(SKY))
            .map(|code| code as u8)
    }

    /// The biomes this world has.
    pub(super) fn present(&self) -> impl Iterator<Item = u8> + '_ {
        let has = |code: &u8| self.regions.iter().any(|region| region.code == *code);
        (SKY + 1..KINDS.len() as u8).filter(has)
    }

    /// The biome at a tile, `None` for the sky and outside the world.
    pub(super) fn at(&self, x: f32, y: f32) -> Option<u8> {
        if x < 0.0 || y < 0.0 {
            return None;
        }
        let (col, row) = (
            (x as u32 / self.step) as usize,
            (y as u32 / self.step) as usize,
        );
        (col < self.cols && row < self.rows)
            .then(|| self.cells[row * self.cols + col])
            .filter(|&code| code != SKY)
    }

    /// Percent of everything below the sky.
    pub(super) fn share(&self, code: u8) -> u32 {
        let ground = self.cells.len() - self.totals[usize::from(SKY)];
        (self.totals[usize::from(code)] * 100).div_ceil(ground.max(1)) as u32
    }

    /// `(x, y, tiles)` of the closest areas. Scraps of a biome that also has large areas
    /// are left out.
    pub(super) fn nearest(&self, code: u8, x: f32, y: f32, most: usize) -> Vec<(f32, f32, u32)> {
        let mut found: Vec<_> = self.regions.iter().filter(|r| r.code == code).collect();
        let least = found.iter().map(|r| r.cells).max().unwrap_or(0) / 20;
        found.retain(|region| region.cells >= least);
        let far = |region: &Region| (region.x - x).hypot(region.y - y);
        found.sort_by(|a, b| far(a).total_cmp(&far(b)));
        let area = self.step * self.step;
        found
            .into_iter()
            .take(most)
            .map(|region| (region.x, region.y, region.cells as u32 * area))
            .collect()
    }
}

fn regions(cells: &[u8], cols: usize, step: u32) -> Vec<Region> {
    let mut seen = vec![false; cells.len()];
    let mut found = Vec::new();
    let mut members = Vec::new();
    for start in 0..cells.len() {
        let code = cells[start];
        if seen[start] || code == SKY {
            continue;
        }
        members.clear();
        members.push(start);
        seen[start] = true;
        let mut next = 0;
        while let Some(&at) = members.get(next) {
            next += 1;
            let col = at % cols;
            let near = [
                (col > 0).then(|| at - 1),
                (col + 1 < cols).then_some(at + 1),
                at.checked_sub(cols),
                Some(at + cols).filter(|&at| at < cells.len()),
            ];
            for at in near.into_iter().flatten() {
                if !seen[at] && cells[at] == code {
                    seen[at] = true;
                    members.push(at);
                }
            }
        }
        if members.len() < LEAST_CELLS {
            continue;
        }
        let count = members.len() as f32;
        let place = |at: usize| ((at % cols) as f32, (at / cols) as f32);
        let sum = members.iter().fold((0.0, 0.0), |sum, &at| {
            (sum.0 + place(at).0, sum.1 + place(at).1)
        });
        let middle = (sum.0 / count, sum.1 / count);
        let far = |at: usize| (place(at).0 - middle.0).hypot(place(at).1 - middle.1);
        let best = members
            .iter()
            .copied()
            .min_by(|&a, &b| far(a).total_cmp(&far(b)));
        let (col, row) = place(best.unwrap_or(start));
        found.push(Region {
            code,
            x: (col + 0.5) * step as f32,
            y: (row + 0.5) * step as f32,
            cells: members.len(),
        });
    }
    found
}

#[cfg(test)]
mod tests {
    use super::{super::tiles::tests::pack_terrain, *};

    /// Ten by ten cells of eight tiles: sky over forest, a jungle on the right.
    fn world() -> Biomes {
        let mut runs = vec![(SKY, 30)];
        for _ in 0..7 {
            runs.extend([(1, 6), (4, 4)]);
        }
        let raw = RawBiomes {
            step: 8,
            cells: pack_terrain(&runs),
        };
        Biomes::new(&raw, 80, 80).unwrap()
    }

    #[test]
    fn points_at_the_middle_of_an_area() {
        let world = world();
        assert_eq!(world.present().collect::<Vec<_>>(), [1, 4]);
        let [(x, y, tiles)] = world.nearest(4, 0.0, 0.0, 3)[..] else {
            panic!("one jungle");
        };
        assert_eq!(world.at(x, y), Some(4));
        assert_eq!((y, tiles), (52.0, 28 * 64));
        assert_eq!(world.share(4), 40);
    }

    #[test]
    fn the_sky_and_the_outside_are_no_biome() {
        let world = world();
        for (x, y) in [(10.0, 10.0), (-1.0, 50.0), (80.0, 50.0), (50.0, 200.0)] {
            assert_eq!(world.at(x, y), None);
        }
        assert_eq!(Biomes::code_of("biome_sky"), None);
        assert_eq!(Biomes::code_of("biome_jungle"), Some(4));
    }

    #[test]
    fn matches_the_scanner() {
        let source = include_str!("../../../mod/AkashicGrimoire/BiomeGrid.cs");
        let list = source
            .split_once("enum Biome : byte\n{")
            .or_else(|| source.split_once("enum Biome : byte\r\n{"));
        let list = list.unwrap().1.split_once('}').unwrap().0;
        let names: Vec<_> = list
            .split(',')
            .map(str::trim)
            .filter(|n| !n.is_empty())
            .collect();
        assert_eq!(names.len(), KINDS.len());
        for (name, kind) in names.iter().zip(&KINDS) {
            let id = kind.id.trim_start_matches("biome_").replace('_', "");
            assert!(id.starts_with(&name.to_lowercase()), "{name} is {id}");
        }
    }
}
