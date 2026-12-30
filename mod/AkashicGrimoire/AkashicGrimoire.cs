#nullable enable
using System;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using Terraria;
using Terraria.Audio;
using Terraria.ID;
using Terraria.ModLoader;
using AkashicGrimoire.Native;

namespace AkashicGrimoire;

public class AkashicGrimoire : Mod
{
    public static ModKeybind ToggleGrimoireKey { get; private set; } = null!;
    public static ModKeybind LookupHoveredKey { get; private set; } = null!;

    public override void HandlePacket(BinaryReader reader, int whoAmI) =>
        AkashicOreNetSync.Receive(reader, whoAmI);

    public override void Load()
    {
        if (Main.dedServ) return;

        AkashicLog.Open();
        ToggleGrimoireKey = KeybindLoader.RegisterKeybind(this, "ToggleAkashicGrimoire", "F6");
        LookupHoveredKey = KeybindLoader.RegisterKeybind(this, "LookupHoveredItem", "K");
        AkashicBridge.RegisterResolver();
        AkashicChanges.Watch();
    }

    public override void Unload()
    {
        if (Main.dedServ) return;

        ToggleGrimoireKey = null!;
        LookupHoveredKey = null!;
        AkashicBridge.Shutdown();
        AkashicPortraits.Unload();
        AkashicLog.Close();
    }
}

public static class AkashicBridge
{
    private static readonly object _initLock = new();
    private static bool _resolverRegistered;
    private static volatile bool _initialized;
    private static bool _prewarmStarted;
    private static IntPtr _loadedDllHandle;
    private static bool _incompatibleEngine;
    private static bool _mismatchReported;

    public static bool IsOpen { get; private set; }
    public static bool IsReady => _initialized;
    /// <summary>书已经知道现在是哪个角色、哪个世界。在那之前送库存，会算到上一个角色的清单上。</summary>
    internal static bool KnowsWorld { get; set; }

    private static readonly byte[] LogBuffer = new byte[8192];
    /// <summary>按下按键的时刻，等书画出第一帧时算用了多久。</summary>
    private static long _openedAt;
    private static bool _reportedCrash;

    /// <summary>原生引擎的消息，第一个字母是级别。只在主线程调用。</summary>
    internal static void DrainLog()
    {
        if (!_initialized) return;
        for (string line; (line = ReadText(AkashicNative.TakeLog)) != "";)
        {
            string text = "[引擎] " + line[1..];
            if (line[0] == 'E')
            {
                AkashicLog.Error(text);
                if (!_reportedCrash && IsOpen)
                    Main.NewText("[阿卡西魔典] 界面出错了。输入 /akashiclog 打包日志反馈，重启游戏后恢复。", 255, 110, 110);
                _reportedCrash |= IsOpen;
            }
            else if (line[0] == 'W') AkashicLog.Warn(text);
            else AkashicLog.Info(text);
        }
    }

    internal static string TakeStats() => _initialized ? ReadText(AkashicNative.TakeStats) : "";

    private static string ReadText(Func<byte[], nuint, nuint> read) =>
        Encoding.UTF8.GetString(LogBuffer, 0, (int)read(LogBuffer, (nuint)LogBuffer.Length));

    private static void Opened()
    {
        if (IsOpen) return;
        IsOpen = true;
        _openedAt = AkashicLog.Start();
        AkashicLog.Info("打开书");
    }

    internal static void Shown()
    {
        if (_openedAt == 0) return;
        AkashicLog.Info($"书显示出来用了 {System.Diagnostics.Stopwatch.GetElapsedTime(_openedAt).TotalMilliseconds:F0} ms");
        _openedAt = 0;
    }

    public static bool DismissFilter()
    {
        if (!_initialized || Main.dedServ) return false;
        return AkashicNative.DismissFilter() != 0;
    }

    public static string GetHostBaseDir() =>
        Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments),
            "My Games", "Terraria", "tModLoader", "AkashicGrimoireHost");

    public static string GetResourceRootDir() => Path.Combine(GetHostBaseDir(), "resources");
    private static string GetPocketDir() => Path.Combine(GetHostBaseDir(), "pocket");
    private static string GetNativeDllPath() => Path.Combine(GetPocketDir(), "akashic_grimoire_native.dll");
    private static string GetPkbPath() => Path.Combine(GetPocketDir(), "ui.pkb");

    public static void RegisterResolver()
    {
        if (_resolverRegistered || Main.dedServ)
            return;

        _resolverRegistered = true;
        try
        {
            NativeLibrary.SetDllImportResolver(typeof(AkashicNative).Assembly, ResolveNativeLibrary);
        }
        catch
        {
            // Resolver may already be registered on hot reload
        }
    }

    private static IntPtr ResolveNativeLibrary(string libraryName, Assembly assembly, DllImportSearchPath? searchPath)
    {
        if (!string.Equals(libraryName, "akashic_grimoire_native", StringComparison.OrdinalIgnoreCase))
            return IntPtr.Zero;

        if (_loadedDllHandle != IntPtr.Zero)
            return _loadedDllHandle;

        string dllPath = GetNativeDllPath();
        if (File.Exists(dllPath) && NativeLibrary.TryLoad(dllPath, out IntPtr handle))
        {
            _loadedDllHandle = handle;
            return handle;
        }

        return IntPtr.Zero;
    }

    /// <summary>
    /// Pre-initializes the Rust catalog cache, Pinyin inverted index, CJK fonts, QuickJS runtime,
    /// and first rendered frame on a background thread so pressing F6 opens instantaneously.
    /// </summary>
    public static void PrewarmAsync()
    {
        if (_initialized || Main.dedServ)
            return;

        lock (_initLock)
        {
            if (_initialized || _prewarmStarted)
                return;
            _prewarmStarted = true;
        }

        Task.Run(() => EnsureInitialized(silent: true));
    }

    public static bool EnsureInitialized(bool silent = false)
    {
        if (_initialized)
            return true;

        if (Main.dedServ)
            return false;

        lock (_initLock)
        {
            if (_initialized)
                return true;

            if (_incompatibleEngine)
                return ReportEngineMismatch(silent);

            string dllPath = GetNativeDllPath();
            if (!File.Exists(dllPath))
            {
                AkashicLog.Warn("未找到原生引擎组件");
                if (!silent)
                    Main.NewText($"[阿卡西魔典] 未找到原生引擎组件: {dllPath}", 255, 110, 110);
                return false;
            }

            string pkbPath = GetPkbPath();
            if (!File.Exists(pkbPath))
            {
                AkashicLog.Warn("未找到界面资源包");
                if (!silent)
                    Main.NewText($"[阿卡西魔典] 未找到界面资源包: {pkbPath}", 255, 110, 110);
                return false;
            }

            try
            {
                // Multiplayer can replace the tmod without replacing the external DLL.
                // Validate every binding before the render loop calls any of them.
                var handle = ResolveNativeLibrary("akashic_grimoire_native", typeof(AkashicNative).Assembly, null);
                if (handle == IntPtr.Zero)
                    throw new DllNotFoundException(dllPath);
                foreach (var method in typeof(AkashicNative).GetMethods(BindingFlags.NonPublic | BindingFlags.Static))
                {
                    var import = method.GetCustomAttribute<DllImportAttribute>();
                    if (import != null && !NativeLibrary.TryGetExport(handle, import.EntryPoint ?? method.Name, out _))
                        return ReportEngineMismatch(silent);
                }

                long start = AkashicLog.Start();
                byte[] resourceBytes = Encoding.UTF8.GetBytes(GetResourceRootDir());
                byte[] pkbBytes = Encoding.UTF8.GetBytes(pkbPath);
                int rc = AkashicNative.Init(
                    resourceBytes, (nuint)resourceBytes.Length,
                    pkbBytes, (nuint)pkbBytes.Length);
                if (rc == 0)
                {
                    _initialized = true;
                    AkashicLog.Info($"引擎就绪，用了 {System.Diagnostics.Stopwatch.GetElapsedTime(start).TotalMilliseconds:F0} ms");
                    PushState("{\"type\":\"ore_scan_ready\"}");
                    return true;
                }

                byte[] errBuf = new byte[4096];
                nuint errLen = AkashicNative.LastError(errBuf, (nuint)errBuf.Length);
                string errMsg = errLen > 0 ? Encoding.UTF8.GetString(errBuf, 0, (int)errLen) : $"code={rc}";
                AkashicLog.Error($"引擎初始化失败：{errMsg}");
                if (!silent)
                {
                    Main.NewText($"[阿卡西魔典] PocketJS 初始化失败: {errMsg}", 255, 110, 110);
                }
            }
            catch (EntryPointNotFoundException)
            {
                return ReportEngineMismatch(silent);
            }
            catch (Exception ex)
            {
                AkashicLog.Error("加载原生引擎失败", ex);
                if (!silent)
                    Main.NewText($"[阿卡西魔典] 加载 akashic_grimoire_native.dll 失败: {ex.Message}", 255, 110, 110);
            }

            return false;
        }
    }

    private static bool ReportEngineMismatch(bool silent)
    {
        if (!_incompatibleEngine) AkashicLog.Error("模组和原生库版本不匹配");
        _incompatibleEngine = true;
        if (!silent && !_mismatchReported)
        {
            _mismatchReported = true;
            Main.NewText("[阿卡西魔典] 模组和原生库版本不匹配。请退出游戏，安装与服务器一致的完整客户端包。", 255, 110, 110);
        }
        return false;
    }

    public static void Toggle()
    {
        if (IsOpen)
        {
            Close();
            return;
        }

        if (EnsureInitialized())
        {
            Opened();
            SoundEngine.PlaySound(SoundID.MenuOpen);
            PushPlayerPosition();
        }
    }

    public static void Close(bool silent = false)
    {
        if (!IsOpen) return;
        IsOpen = false;
        AkashicLog.Info(silent ? "书被别的界面关上" : "关上书");
        // 留着展开的筛选菜单，下次打开后第一下 Esc 会用在它身上
        DismissFilter();
        if (!silent) SoundEngine.PlaySound(SoundID.MenuClose);
    }

    public static void PushPlayerPosition()
    {
        if (!_initialized || Main.dedServ || Main.maxTilesX <= 0 || Main.maxTilesY <= 0)
            return;
        var player = Main.LocalPlayer;
        if (player == null)
            return;

        float px = Math.Clamp(player.Center.X / (Main.maxTilesX * 16f), 0f, 1f);
        float py = Math.Clamp(player.Center.Y / (Main.maxTilesY * 16f), 0f, 1f);
        string json = FormattableString.Invariant($"{{\"type\":\"player_pos\",\"x\":{px:F4},\"y\":{py:F4}}}");
        SendEventInternal(json);
    }

    public static void PushState(string stateJson)
    {
        if (!_initialized)
            return;

        SendEventInternal(stateJson);
    }

    public static void SendLookup(string lookupJson)
    {
        if (!EnsureInitialized())
            return;

        SendEventInternal(lookupJson);
        Opened();
    }

    /// <summary>翻到后一个或前一个书签页。</summary>
    public static void StepTab(bool back) => SendEventInternal($"{{\"type\":\"step_tab\",\"by\":{(back ? -1 : 1)}}}");

    private static void SendEventInternal(string json)
    {
        try
        {
            byte[] utf8 = Encoding.UTF8.GetBytes(json);
            AkashicNative.PushEvent(utf8, (nuint)utf8.Length);
        }
        catch (Exception ex)
        {
            AkashicLog.Warn("消息没有送到界面", ex);
        }
    }

    public static void Shutdown()
    {
        IsOpen = false;
        lock (_initLock)
        {
            _prewarmStarted = false;
            _incompatibleEngine = false;
            _mismatchReported = false;
            KnowsWorld = false;
            if (_initialized)
            {
                try
                {
                    AkashicNative.Shutdown();
                }
                catch
                {
                    // Ignore unload errors
                }
                _initialized = false;
            }
        }

        if (_loadedDllHandle != IntPtr.Zero)
        {
            try
            {
                NativeLibrary.Free(_loadedDllHandle);
            }
            catch
            {
                // Ignore
            }
            _loadedDllHandle = IntPtr.Zero;
        }
    }
}
