//! Players on the map: their heads, where friends are heading, and where one wakes up.

use std::collections::HashMap;

use serde::Deserialize;

use super::{MAP_H, MAP_W, MapViewport, RawOreScan, raster::pin_center};

/// Sprite keys from here down are pictures for the map, not icons of the page.
/// `AkashicMapMarks` in the mod counts the same way.
const FIRST_ICON: i32 = -2_000_000_000;
/// About the size of a head, which is what the pictures should look like next to it.
const HOME_SIZE: u32 = 44;

pub(crate) fn icon_slot(key: i32) -> Option<u16> {
    u16::try_from(FIRST_ICON.checked_sub(key)?).ok()
}

/// Premultiplied pixels.
#[derive(PartialEq, Eq)]
pub(super) struct Icon {
    pub w: i32,
    pub h: i32,
    pub rgba: Vec<u8>,
}

/// Positions are in tiles.
#[derive(Default, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Marks {
    world_id: i32,
    /// Icon slot of the reader's own head.
    pub me: u16,
    /// The reader's own bed, absent when they wake up at the world's spawn.
    pub bed: Option<(f32, f32)>,
    friends: Vec<Friend>,
}

#[derive(PartialEq, Deserialize)]
pub(super) struct Friend {
    pub slot: u16,
    name: String,
    x: f32,
    y: f32,
    target: Option<Target>,
}

#[derive(PartialEq, Deserialize)]
struct Target {
    name: String,
    x: f32,
    y: f32,
}

impl Friend {
    /// As a fraction of the world.
    pub(super) fn at(&self, scan: &RawOreScan) -> (f32, f32) {
        share(scan, self.x, self.y)
    }

    /// What they track and where, as a fraction of the world.
    pub(super) fn target(&self, scan: &RawOreScan) -> Option<(&str, (f32, f32))> {
        let target = self.target.as_ref()?;
        Some((&target.name, share(scan, target.x, target.y)))
    }
}

fn share(scan: &RawOreScan, x: f32, y: f32) -> (f32, f32) {
    (x / scan.max_tiles_x as f32, y / scan.max_tiles_y as f32)
}

#[derive(Default)]
pub(super) struct Crowd {
    pub marks: Marks,
    icons: HashMap<u16, Icon>,
    /// Goes up with every change that shows on the map.
    pub rev: u32,
}

impl Crowd {
    pub(super) const BED: u16 = 1000;
    pub(super) const SPAWN: u16 = 1001;

    pub(super) fn set_marks(&mut self, json: &str) -> bool {
        let Ok(marks) = serde_json::from_str::<Marks>(json) else {
            return false;
        };
        let changed = marks != self.marks;
        if changed {
            self.marks = marks;
            self.rev = self.rev.wrapping_add(1);
        }
        changed
    }

    pub(super) fn set_icon(&mut self, slot: u16, rgba: &[u8], w: u32, h: u32) {
        let area = u64::from(w) * u64::from(h);
        if area == 0 || area * 4 > rgba.len() as u64 {
            return;
        }
        // Homes are tiny pictures; whole steps keep their pixels square.
        let scale = if slot >= Self::BED {
            (HOME_SIZE / w.max(h)).max(1)
        } else {
            1
        };
        let mut out = Vec::with_capacity((area as u32 * scale * scale * 4) as usize);
        for y in 0..h * scale {
            for x in 0..w * scale {
                let at = ((y / scale * w + x / scale) * 4) as usize;
                out.extend_from_slice(&rgba[at..at + 4]);
            }
        }
        let icon = Icon {
            w: (w * scale) as i32,
            h: (h * scale) as i32,
            rgba: out,
        };
        if self.icons.get(&slot) != Some(&icon) {
            self.icons.insert(slot, icon);
            self.rev = self.rev.wrapping_add(1);
        }
    }

    pub(super) fn icon(&self, slot: u16) -> Option<&Icon> {
        self.icons.get(&slot)
    }

    /// The marks, unless they belong to a world the reader has not scanned yet.
    pub(super) fn marks_in(&self, scan: &RawOreScan) -> Option<&Marks> {
        (self.marks.world_id == scan.world_id).then_some(&self.marks)
    }

    pub(super) fn friends(&self, scan: &RawOreScan) -> std::slice::Iter<'_, Friend> {
        self.marks_in(scan)
            .map_or(&[][..], |marks| &marks.friends)
            .iter()
    }

    /// Names the friend, or their goal, under a point given as a fraction of the map window.
    pub(super) fn label(
        &self,
        scan: &RawOreScan,
        view: MapViewport,
        u: f32,
        v: f32,
    ) -> Option<String> {
        let to_px = |(x, y): (f32, f32)| view.to_px(x, y);
        let near = |(x, y): (i32, i32)| {
            let (dx, dy) = (u * MAP_W as f32 - x as f32, v * MAP_H as f32 - y as f32);
            dx.hypot(dy) <= 22.0
        };
        let mut heads = self.friends(scan).rev();
        if let Some(friend) = heads.find(|friend| near(to_px(friend.at(scan)))) {
            return Some(friend.name.clone());
        }
        self.friends(scan).rev().find_map(|friend| {
            let (what, at) = friend.target(scan)?;
            let (x, tip) = to_px(at);
            near((x, pin_center(tip))).then(|| format!("{} 已追踪：{what}", friend.name))
        })
    }
}
