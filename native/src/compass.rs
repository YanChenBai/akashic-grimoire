//! Compass faces for the ore cards. Drawing one in QuickJS took over a second.

/// Degrees between two neighbouring faces.
const STEP: i32 = 5;
const FIRST_KEY: i32 = -20_001;
/// The 46-point dial at two pixels per point, centered in a power-of-two texture.
pub(crate) const SIDE: u32 = 128;
const SUB: i32 = 4;

/// `-20_001 - n` is a compass turned `n * 5` degrees clockwise from east.
pub(crate) fn step_of(key: i32) -> Option<i32> {
    let step = FIRST_KEY - key;
    (0..360 / STEP).contains(&step).then_some(step)
}

pub(crate) fn draw(step: i32) -> Vec<u8> {
    let (sin, cos) = ((step * STEP) as f32).to_radians().sin_cos();
    let mut out = Vec::with_capacity((SIDE * SIDE * 4) as usize);
    for y in 0..SIDE as i32 {
        for x in 0..SIDE as i32 {
            let mut sum = [0u32; 3];
            let mut hits = 0;
            for sample in 0..SUB * SUB {
                let at = |v: i32, s: i32| {
                    (v as f32 + (s as f32 + 0.5) / SUB as f32 - SIDE as f32 / 2.0) / 2.0
                };
                let (px, py) = (at(x, sample % SUB), at(y, sample / SUB));
                if let Some(rgb) = color_at(px, py, sin, cos) {
                    hits += 1;
                    for (total, part) in sum.iter_mut().zip(rgb) {
                        *total += u32::from(part);
                    }
                }
            }
            let mean = |v: u32| (v / hits.max(1)) as u8;
            let alpha = hits * 255 / (SUB * SUB) as u32;
            out.extend([mean(sum[0]), mean(sum[1]), mean(sum[2]), alpha as u8]);
        }
    }
    out
}

/// Color at a point measured from the center, `None` outside the dial.
fn color_at(x: f32, y: f32, sin: f32, cos: f32) -> Option<[u8; 3]> {
    // Squared: a square root for each of the 260,000 samples took 5 ms a face
    let radius = x * x + y * y;
    if radius > 23.0 * 23.0 {
        return None;
    }
    // Along the needle and across it.
    let (along, across) = (x * cos + y * sin, (y * cos - x * sin).abs());
    if (-12.0..=1.0).contains(&along) && across <= (along + 12.0) / 13.0 * 3.0 {
        return Some([0x7a, 0x55, 0x30]);
    }
    if (1.0..=13.0).contains(&along) && across <= (13.0 - along) / 12.0 * 5.5 {
        return Some([0xa3, 0x2a, 0x28]);
    }
    let (near, far) = (x.abs().min(y.abs()), x.abs().max(y.abs()));
    if near <= 1.0 && (16.0..=20.0).contains(&far) {
        return Some([0xd4, 0xa0, 0x3a]);
    }
    Some(match radius {
        r if r <= 17.0 * 17.0 => [0xe9, 0xd5, 0xad],
        r if r <= 21.0 * 21.0 => [0x3b, 0x24, 0x16],
        _ => [0x8d, 0x63, 0x35],
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pixel(face: &[u8], x: f32, y: f32) -> [u8; 4] {
        let at = |v: f32| (SIDE as f32 / 2.0 + v * 2.0) as usize;
        let i = (at(y) * SIDE as usize + at(x)) * 4;
        face[i..i + 4].try_into().unwrap()
    }

    #[test]
    fn the_red_half_points_at_the_target() {
        const RED: [u8; 4] = [0xa3, 0x2a, 0x28, 255];
        for (degrees, x, y) in [
            (0, 6.0, 0.0),
            (90, 0.0, 6.0),
            (180, -6.0, 0.0),
            (270, 0.0, -6.0),
        ] {
            let face = draw(degrees / STEP);
            assert_eq!(pixel(&face, x, y), RED, "{degrees}");
            assert_ne!(pixel(&face, -x, -y), RED, "{degrees}");
            assert_eq!(face[3], 0, "the corners stay clear");
        }
    }

    #[test]
    fn keys_do_not_reach_other_sprites() {
        assert_eq!(step_of(-20_001), Some(0));
        assert_eq!(step_of(-20_072), Some(71));
        for key in [-20_073, -20_000, -10_001, -1_000_001, 5] {
            assert_eq!(step_of(key), None);
        }
    }
}
