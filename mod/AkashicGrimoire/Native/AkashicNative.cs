// Zero-unsafe managed P/Invoke bindings to akashic_grimoire_native.dll (PocketJS FNA Texture2D host)
#nullable enable
using System.Runtime.InteropServices;

namespace AkashicGrimoire.Native;

internal static class AkashicNative
{
    // Keep the published C entry points compatible with existing client installs.
    private const string DllName = "akashic_grimoire_native";

    [DllImport(DllName, EntryPoint = "wiki_pocket_init", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int Init(byte[] web_root_utf8, nuint web_root_len, byte[] pkb_path_utf8, nuint pkb_path_len);

    [DllImport(DllName, EntryPoint = "wiki_pocket_width", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern uint Width();

    [DllImport(DllName, EntryPoint = "wiki_pocket_height", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern uint Height();

    [DllImport(DllName, EntryPoint = "wiki_pocket_tick", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int Tick();

    [DllImport(DllName, EntryPoint = "wiki_pocket_tick_async", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int TickAsync();

    [DllImport(DllName, EntryPoint = "wiki_pocket_copy_rgba", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern nuint CopyRgba(byte[] dst_rgba, nuint dst_len);

    [DllImport(DllName, EntryPoint = "wiki_pocket_copy_dirty_rgba", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int CopyDirtyRgba(byte[] dst_rgba, nuint dst_len, int force_full, out uint out_y0, out uint out_y1);

    [DllImport(DllName, EntryPoint = "wiki_pocket_mouse", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void Mouse(float x, float y, int pressed);

    [DllImport(DllName, EntryPoint = "wiki_pocket_wheel", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void Wheel(float delta_y);

    [DllImport(DllName, EntryPoint = "wiki_pocket_text", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void Text(byte[] utf8, nuint len);

    [DllImport(DllName, EntryPoint = "wiki_pocket_key_down", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void KeyDown(uint key_code);

    [DllImport(DllName, EntryPoint = "wiki_pocket_push_event", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void PushEvent(byte[] json_utf8, nuint json_len);

    [DllImport(DllName, EntryPoint = "wiki_pocket_last_error", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern nuint LastError(byte[] dst, nuint dst_len);

    [DllImport(DllName, EntryPoint = "wiki_pocket_take_sfx", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern uint TakeSfx();

    [DllImport(DllName, EntryPoint = "wiki_pocket_dismiss_filter", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern uint DismissFilter();

    [DllImport(DllName, EntryPoint = "wiki_pocket_take_scan_request", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int TakeScanRequest();

    [DllImport(DllName, EntryPoint = "wiki_pocket_set_live_sprites", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void SetLiveSprites(int enabled);

    [DllImport(DllName, EntryPoint = "wiki_pocket_poll_sprite_request", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern int PollSpriteRequest();

    [DllImport(DllName, EntryPoint = "wiki_pocket_upload_sprite_rgba", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void UploadSpriteRgba(int item_type, byte[] rgba, nuint len, uint w, uint h);

    [DllImport(DllName, EntryPoint = "wiki_pocket_shutdown", CallingConvention = CallingConvention.Cdecl, ExactSpelling = true)]
    internal static extern void Shutdown();
}
