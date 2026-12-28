//! World tiles as vertical runs, decoded from the scanner's packed column-major list.

use std::collections::HashSet;

/// `len` tiles straight down from `(x, y)`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Run {
    pub x: u32,
    pub y: u32,
    pub len: u32,
}

/// Sorted by column, then by depth. Runs never overlap.
#[derive(Debug, Default)]
pub(super) struct Tiles {
    pub runs: Vec<Run>,
    pub total: u32,
}

/// Reads the next LEB128 value.
fn varint(bytes: &mut std::slice::Iter<'_, u8>) -> Option<u32> {
    let mut value = 0u32;
    for shift in (0..35).step_by(7) {
        let byte = *bytes.next()?;
        value |= u32::from(byte & 0x7f).checked_shl(shift)?;
        if byte < 0x80 {
            return Some(value);
        }
    }
    None
}

fn base64(text: &str) -> Option<Vec<u8>> {
    let mut out = Vec::with_capacity(text.len() / 4 * 3);
    let (mut bits, mut held) = (0u32, 0);
    for byte in text.trim_end_matches('=').bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'a'..=b'z' => byte - b'a' + 26,
            b'0'..=b'9' => byte - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        };
        bits = bits << 6 | u32::from(value);
        held += 6;
        if held >= 8 {
            held -= 8;
            out.push((bits >> held) as u8);
        }
    }
    Some(out)
}

impl Tiles {
    /// Unpacks `(gap, length)` pairs over the index `x * height + y`.
    pub(super) fn unpack(text: &str, width: u32, height: u32) -> Option<Self> {
        let bytes = base64(text)?;
        let mut bytes = bytes.iter();
        let mut tiles = Self::default();
        let mut at = 0u32;
        while !bytes.as_slice().is_empty() {
            at = at.checked_add(varint(&mut bytes)?)?;
            let mut left = varint(&mut bytes)?;
            if at.checked_add(left)? > width.checked_mul(height)? {
                return None;
            }
            tiles.total += left;
            while left > 0 {
                let y = at % height;
                let len = left.min(height - y);
                tiles.runs.push(Run {
                    x: at / height,
                    y,
                    len,
                });
                at += len;
                left -= len;
            }
        }
        Some(tiles)
    }

    /// Every run whose column lies in `from..to`.
    pub(super) fn columns(&self, from: u32, to: u32) -> &[Run] {
        let start = self.runs.partition_point(|run| run.x < from);
        let end = self.runs.partition_point(|run| run.x < to);
        &self.runs[start..end.max(start)]
    }

    fn contains(&self, x: u32, y: u32) -> bool {
        let next = self.runs.partition_point(|run| (run.x, run.y) <= (x, y));
        next > 0 && {
            let run = self.runs[next - 1];
            run.x == x && y < run.y + run.len
        }
    }

    /// The tile closest to `(x, y)` within `reach` columns and rows.
    pub(super) fn nearest(&self, x: f32, y: f32, reach: f32) -> Option<(u32, u32)> {
        let from = (x - reach).floor().max(0.0) as u32;
        let to = (x + reach).ceil().max(0.0) as u32 + 1;
        self.columns(from, to)
            .iter()
            .map(|run| {
                let row = (y.max(0.0) as u32).clamp(run.y, run.y + run.len - 1);
                let (dx, dy) = (run.x as f32 + 0.5 - x, row as f32 + 0.5 - y);
                (dx, dy, (run.x, row))
            })
            .filter(|(dx, dy, _)| dx.abs() <= reach && dy.abs() <= reach)
            .min_by(|a, b| a.0.hypot(a.1).total_cmp(&b.0.hypot(b.1)))
            .map(|(.., tile)| tile)
    }

    /// Tiles touching `start`, diagonals included, up to `most`.
    pub(super) fn vein(&self, start: (u32, u32), most: usize) -> usize {
        let mut seen = HashSet::from([start]);
        let mut open = vec![start];
        while let Some((x, y)) = open.pop() {
            for next in (x.saturating_sub(1)..=x + 1)
                .flat_map(|nx| (y.saturating_sub(1)..=y + 1).map(move |ny| (nx, ny)))
            {
                if seen.len() >= most {
                    return most;
                }
                if self.contains(next.0, next.1) && seen.insert(next) {
                    open.push(next);
                }
            }
        }
        seen.len()
    }
}

/// Expands `(code, length)` pairs into one terrain code per cell.
pub(super) fn unpack_terrain(text: &str, cells: usize) -> Option<Vec<u8>> {
    let bytes = base64(text)?;
    let mut bytes = bytes.iter();
    let mut out = Vec::with_capacity(cells);
    while let Some(&code) = bytes.next() {
        let len = varint(&mut bytes)? as usize;
        if out.len() + len > cells {
            return None;
        }
        out.resize(out.len() + len, code);
    }
    (out.len() == cells).then_some(out)
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    fn encode(bytes: &[u8]) -> String {
        const SET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::new();
        for part in bytes.chunks(3) {
            let bits = part
                .iter()
                .fold(0u32, |bits, &byte| bits << 8 | u32::from(byte))
                << (8 * (3 - part.len()));
            for i in 0..4 {
                out.push(if i <= part.len() {
                    SET[(bits >> (18 - 6 * i) & 63) as usize] as char
                } else {
                    '='
                });
            }
        }
        out
    }

    fn put(out: &mut Vec<u8>, mut value: u32) {
        while value >= 0x80 {
            out.push(value as u8 | 0x80);
            value >>= 7;
        }
        out.push(value as u8);
    }

    /// The scanner's encoding of `(index, length)` runs.
    pub(in crate::ore_map) fn pack(runs: &[(u32, u32)]) -> String {
        let mut out = Vec::new();
        let mut at = 0;
        for &(start, len) in runs {
            put(&mut out, start - at);
            put(&mut out, len);
            at = start + len;
        }
        encode(&out)
    }

    pub(in crate::ore_map) fn pack_terrain(runs: &[(u8, u32)]) -> String {
        let mut out = Vec::new();
        for &(code, len) in runs {
            out.push(code);
            put(&mut out, len);
        }
        encode(&out)
    }

    #[test]
    fn unpacks_runs_and_splits_them_at_columns() {
        let tiles = Tiles::unpack(&pack(&[(3, 2), (298, 4), (900, 1)]), 10, 100).unwrap();
        assert_eq!(tiles.total, 7);
        let run = |x, y, len| Run { x, y, len };
        assert_eq!(
            tiles.runs,
            [run(0, 3, 2), run(2, 98, 2), run(3, 0, 2), run(9, 0, 1)]
        );
        assert!(tiles.contains(2, 99) && !tiles.contains(3, 2));
        assert_eq!(tiles.columns(2, 4).len(), 2);
    }

    #[test]
    fn rejects_damaged_lists() {
        assert!(Tiles::unpack("%", 10, 10).is_none());
        assert!(Tiles::unpack(&pack(&[(95, 6)]), 10, 10).is_none());
        assert!(unpack_terrain(&pack_terrain(&[(1, 5)]), 6).is_none());
    }

    /// The same literal is checked against `OreTiles.Pack` in `mod/tests`.
    #[test]
    fn reads_the_scanner_encoding() {
        let tiles = Tiles::unpack("BQOwCQI=", 4, 400).unwrap();
        let run = |x, y, len| Run { x, y, len };
        assert_eq!(tiles.runs, [run(0, 5, 3), run(3, 8, 2)]);
    }

    #[test]
    fn finds_the_nearest_tile_and_its_vein() {
        // Two diagonal neighbours and one tile far away.
        let tiles = Tiles::unpack(&pack(&[(105, 1), (206, 1), (550, 1)]), 10, 100).unwrap();
        assert_eq!(tiles.nearest(1.4, 5.2, 2.0), Some((1, 5)));
        assert_eq!(tiles.nearest(8.0, 90.0, 2.0), None);
        assert_eq!(tiles.vein((1, 5), 99), 2);
        assert_eq!(tiles.vein((5, 50), 99), 1);
    }
}
