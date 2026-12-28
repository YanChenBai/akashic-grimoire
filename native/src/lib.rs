//! AkashicGrimoire PocketJS (`@pocketjs/framework/ui` + `pocket-runtime` + `pocket-raster`) native DLL
//! for Terraria tModLoader FNA `Texture2D` in-game rendering.

mod catalog;
mod compass;
mod diag;
mod engine;
pub mod ffi;
mod font;
mod monsters;
mod ore_map;
#[allow(dead_code, clippy::all)]
#[path = "generated/pocket_profile.rs"]
mod pocket_profile;
mod sprites;
