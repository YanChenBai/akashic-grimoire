// Zero-unsafe managed P/Invoke bindings to akashic_grimoire_native.dll (PocketJS FNA Texture2D host)
#nullable enable
using System.Runtime.InteropServices;

namespace AkashicGrimoire.Native;

internal static class AkashicNative
{
    private const string DllName = "akashic_grimoire_native";

    [DllImport(DllName, EntryPoint = "akashic_grimoire_init", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int Init(byte[] resource_root_utf8, nuint resource_root_len, byte[] pkb_path_utf8, nuint pkb_path_len);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_width", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern uint Width();

    [DllImport(DllName, EntryPoint = "akashic_grimoire_height", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern uint Height();

    [DllImport(DllName, EntryPoint = "akashic_grimoire_tick", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int Tick();

    [DllImport(DllName, EntryPoint = "akashic_grimoire_tick_async", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int TickAsync();

    [DllImport(DllName, EntryPoint = "akashic_grimoire_copy_rgba", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern nuint CopyRgba(byte[] dst_rgba, nuint dst_len);

    [StructLayout(LayoutKind.Sequential)]
    internal readonly record struct DirtyRect(uint X, uint Y, uint Width, uint Height);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_copy_dirty_rect", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int CopyDirtyRect(byte[] dst_rgba, nuint dst_len, int force_full, out DirtyRect rect);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_mouse", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void Mouse(float x, float y, int pressed);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_wheel", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void Wheel(float delta_y);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_text", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void Text(byte[] utf8, nuint len);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_key_down", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void KeyDown(uint key_code);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_push_event", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void PushEvent(byte[] json_utf8, nuint json_len);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_last_error", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern nuint LastError(byte[] dst, nuint dst_len);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_take_sfx", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern uint TakeSfx();

    [DllImport(DllName, EntryPoint = "akashic_grimoire_typing", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern uint Typing();

    [DllImport(DllName, EntryPoint = "akashic_grimoire_dismiss_filter", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern uint DismissFilter();

    [DllImport(DllName, EntryPoint = "akashic_grimoire_take_scan_request", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int TakeScanRequest();

    [DllImport(DllName, EntryPoint = "akashic_grimoire_take_craft_request", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int TakeCraftRequest();

    [DllImport(DllName, EntryPoint = "akashic_grimoire_watched_item", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int WatchedItem();

    [DllImport(DllName, EntryPoint = "akashic_grimoire_poll_sprite_request", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int PollSpriteRequest();

    [DllImport(DllName, EntryPoint = "akashic_grimoire_upload_sprite_rgba", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void UploadSpriteRgba(int item_type, byte[] rgba, nuint len, uint w, uint h);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_take_log", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern nuint TakeLog(byte[] dst, nuint dst_len);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_take_stats", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern nuint TakeStats(byte[] dst, nuint dst_len);

    [DllImport(DllName, EntryPoint = "akashic_grimoire_shutdown", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void Shutdown();
}
