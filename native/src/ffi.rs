//! Safe-to-call C ABI for tModLoader FNA `Texture2D` integration.

use std::{panic, path::PathBuf, slice, str};

use crate::{
    diag,
    engine::{self, FRAME_H, FRAME_W},
};

/// Initializes the PocketJS engine on the calling (FNA main) thread.
///
/// Returns `0` on success, non-zero on failure.
///
/// # Safety
/// `resource_root_utf8` and `pkb_path_utf8` must be valid for reads of their respective byte lengths.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn akashic_grimoire_init(
    resource_root_utf8: *const u8,
    resource_root_len: usize,
    pkb_path_utf8: *const u8,
    pkb_path_len: usize,
) -> i32 {
    panic::catch_unwind(|| {
        // SAFETY: Caller guarantees both UTF-8 slices are valid for their lengths.
        let Some(resource_root) = (unsafe { utf8_from_raw(resource_root_utf8, resource_root_len) })
        else {
            return -1;
        };
        // SAFETY: Caller guarantees both UTF-8 slices are valid for their lengths.
        let Some(pkb_path) = (unsafe { utf8_from_raw(pkb_path_utf8, pkb_path_len) }) else {
            return -2;
        };
        match engine::init_on_current_thread(PathBuf::from(resource_root), PathBuf::from(pkb_path))
        {
            Ok(()) => 0,
            Err(err) => {
                engine::set_last_error(err);
                -3
            }
        }
    })
    .unwrap_or(-99)
}

/// Returns the logical/physical framebuffer width in pixels (`1080`).
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_width() -> u32 {
    FRAME_W
}

/// Returns the logical/physical framebuffer height in pixels (`760`).
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_height() -> u32 {
    FRAME_H
}

/// Advances one 60Hz PocketJS frame synchronously. Returns `1` if the framebuffer changed, `0` otherwise.
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_tick() -> i32 {
    panic::catch_unwind(|| i32::from(engine::tick_frame())).unwrap_or(0)
}

/// Non-blocking async tick for Terraria's 60Hz render thread: queues a background PocketJS frame
/// without blocking the game loop, returning `1` when a newly changed composited frame is ready.
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_tick_async() -> i32 {
    panic::catch_unwind(|| i32::from(engine::tick_frame_async())).unwrap_or(0)
}

/// Copies the current RGBA8888 framebuffer into `dst_rgba` (size `width * height * 4`).
///
/// # Safety
/// `dst_rgba` must be valid for writes of `dst_len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn akashic_grimoire_copy_rgba(dst_rgba: *mut u8, dst_len: usize) -> usize {
    panic::catch_unwind(|| {
        if dst_rgba.is_null() || dst_len == 0 {
            return 0;
        }
        // SAFETY: Caller guarantees `dst_rgba` is writable for `dst_len` bytes.
        let out = unsafe { slice::from_raw_parts_mut(dst_rgba, dst_len) };
        engine::copy_latest_rgba(out)
    })
    .unwrap_or(0)
}

/// Copies ONLY the changed rectangle into `dst_rgba`, tightly packed, for minimal
/// `Texture2D.SetData` uploads. Writes left, top, width and height to `out_rect`.
/// Returns `1` if any pixels were copied.
///
/// # Safety
/// `dst_rgba` must be valid for `dst_len` bytes; `out_rect` must be valid for four `u32` writes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn akashic_grimoire_copy_dirty_rect(
    dst_rgba: *mut u8,
    dst_len: usize,
    force_full: i32,
    out_rect: *mut u32,
) -> i32 {
    panic::catch_unwind(|| {
        if dst_rgba.is_null() || dst_len == 0 || out_rect.is_null() {
            return 0;
        }
        // SAFETY: Caller guarantees `dst_rgba` is writable for `dst_len` bytes.
        let out = unsafe { slice::from_raw_parts_mut(dst_rgba, dst_len) };
        let Some(area) = engine::copy_dirty_rgba(out, force_full != 0) else {
            return 0;
        };
        let rect = [area.x0, area.y0, area.x1 - area.x0, area.y1 - area.y0].map(|v| v as u32);
        // SAFETY: Checked non-null above; the caller guarantees room for four values.
        unsafe { out_rect.cast::<[u32; 4]>().write_unaligned(rect) };
        1
    })
    .unwrap_or(0)
}

/// Forwards mouse position (in overlay-local coordinates) and left-button state.
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_mouse(x: f32, y: f32, pressed: i32) {
    let _ = panic::catch_unwind(|| {
        engine::send_mouse(x, y, pressed != 0);
    });
}

/// Forwards vertical mouse wheel scroll delta (positive scrolls down).
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_wheel(delta_y: f32) {
    let _ = panic::catch_unwind(|| {
        engine::send_wheel(delta_y);
    });
}

/// Forwards committed UTF-8 text input (from keyboard / IME).
///
/// # Safety
/// `utf8` must be valid for reads of `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn akashic_grimoire_text(utf8: *const u8, len: usize) {
    let _ = panic::catch_unwind(|| {
        // SAFETY: Caller guarantees `utf8` is valid for `len` bytes.
        if let Some(s) = unsafe { utf8_from_raw(utf8, len) } {
            engine::send_text_commit(s.to_owned());
        }
    });
}

/// Forwards a special key press (e.g. Backspace = 8, Enter = 13, Escape = 27),
/// plus 0x100 while Control and 0x200 while Shift is held.
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_key_down(key_code: u32) {
    let _ = panic::catch_unwind(|| {
        engine::send_key_down(key_code);
    });
}

/// Pushes a JSON game event (e.g., `K` hovered item lookup or world state) into PocketJS.
///
/// # Safety
/// `json_utf8` must be valid for reads of `json_len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn akashic_grimoire_push_event(json_utf8: *const u8, json_len: usize) {
    let _ = panic::catch_unwind(|| {
        // SAFETY: Caller guarantees `json_utf8` is valid for `json_len` bytes.
        if let Some(s) = unsafe { utf8_from_raw(json_utf8, json_len) } {
            engine::send_game_event(s.to_owned());
        }
    });
}

/// `1` while a text box has the keyboard; only then does the book need the input method.
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_typing() -> u32 {
    u32::from(engine::typing())
}

/// Consume Escape only if the catalog has an open filter.
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_dismiss_filter() -> u32 {
    u32::from(engine::dismiss_filter())
}

/// Atomically drains pending UI sound effect flags (`1 = MenuTick`, `2 = ResearchComplete`, `4 = Item4`).
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_take_sfx() -> u32 {
    panic::catch_unwind(engine::take_pending_sfx).unwrap_or(0)
}

/// Atomically consumes a pending whole-world fuzzy ore scan request (`1` = scan requested, `0` = none).
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_take_scan_request() -> i32 {
    panic::catch_unwind(|| i32::from(engine::take_ore_scan_request())).unwrap_or(0)
}

/// Takes the item type the player asked to craft (`0` = none).
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_take_craft_request() -> i32 {
    panic::catch_unwind(engine::take_craft_request).unwrap_or(0)
}

/// The item type whose page is on screen (`0` = none).
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_watched_item() -> i32 {
    panic::catch_unwind(engine::watched_item).unwrap_or(0)
}

/// Positive keys are items, negative keys are boss icons, zero means idle.
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_poll_sprite_request() -> i32 {
    panic::catch_unwind(crate::sprites::poll_request).unwrap_or(0)
}

/// Uploads raw RGBA8 pixels extracted directly from Terraria's `TextureAssets.Item[item_type]`.
///
/// # Safety
/// If `len > 0`, `rgba` must be valid for reads of `len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn akashic_grimoire_upload_sprite_rgba(
    item_type: i32,
    rgba: *const u8,
    len: usize,
    w: u32,
    h: u32,
) {
    let _ = panic::catch_unwind(|| {
        let pixels = if rgba.is_null() || len == 0 {
            Vec::new()
        } else {
            // SAFETY: Caller guarantees `rgba` is readable for `len` bytes.
            unsafe { slice::from_raw_parts(rgba, len) }.to_vec()
        };
        engine::upload_live_sprite(item_type, pixels, w, h);
    });
}

/// Copies the last error message (UTF-8) into `dst`, returning byte count written.
///
/// # Safety
/// `dst` must be valid for writes of `dst_len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn akashic_grimoire_last_error(dst: *mut u8, dst_len: usize) -> usize {
    panic::catch_unwind(|| {
        if dst.is_null() || dst_len == 0 {
            return 0;
        }
        let msg = engine::last_error();
        let bytes = msg.as_bytes();
        let n = bytes.len().min(dst_len);
        // SAFETY: Caller guarantees `dst` is writable for `dst_len` bytes.
        let out = unsafe { slice::from_raw_parts_mut(dst, dst_len) };
        out[..n].copy_from_slice(&bytes[..n]);
        n
    })
    .unwrap_or(0)
}

/// Copies the oldest log line into `dst`: a level (`I`, `W` or `E`) and the text in UTF-8, cut to
/// fit. Returns its length, `0` when nothing waits.
///
/// # Safety
/// `dst` must be valid for writes of `dst_len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn akashic_grimoire_take_log(dst: *mut u8, dst_len: usize) -> usize {
    // SAFETY: Same contract as this function.
    panic::catch_unwind(|| diag::take().map_or(0, |line| unsafe { copy_text(&line, dst, dst_len) }))
        .unwrap_or(0)
}

/// Describes the frames drawn since the last call, like `akashic_grimoire_take_log`.
///
/// # Safety
/// `dst` must be valid for writes of `dst_len` bytes.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn akashic_grimoire_take_stats(dst: *mut u8, dst_len: usize) -> usize {
    // SAFETY: Same contract as this function.
    panic::catch_unwind(|| unsafe { copy_text(&diag::take_stats(), dst, dst_len) }).unwrap_or(0)
}

/// # Safety
/// `dst` must be null or valid for writes of `dst_len` bytes.
unsafe fn copy_text(text: &str, dst: *mut u8, dst_len: usize) -> usize {
    if dst.is_null() {
        return 0;
    }
    let len = text.floor_char_boundary(dst_len);
    // SAFETY: `len` is at most `dst_len`, and `text` cannot overlap the caller's buffer.
    unsafe { dst.copy_from_nonoverlapping(text.as_ptr(), len) };
    len
}

/// Shuts down the PocketJS runtime cleanly on mod unload.
#[unsafe(no_mangle)]
pub extern "C" fn akashic_grimoire_shutdown() {
    let _ = panic::catch_unwind(engine::shutdown_on_current_thread);
}

unsafe fn utf8_from_raw<'a>(ptr: *const u8, len: usize) -> Option<&'a str> {
    if ptr.is_null() || len == 0 {
        return None;
    }
    // SAFETY: Caller guarantees `ptr` is valid for `len` contiguous bytes.
    let bytes = unsafe { slice::from_raw_parts(ptr, len) };
    str::from_utf8(bytes).ok()
}
