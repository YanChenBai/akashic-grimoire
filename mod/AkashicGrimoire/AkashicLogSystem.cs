#nullable enable
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using Terraria;
using Terraria.ID;
using Terraria.Localization;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>写日志的时机：开头的环境、焦点变化、原生引擎的消息，和每分钟一次的性能小结。</summary>
public sealed class AkashicLogSystem : ModSystem
{
    private const long SummaryMs = 60_000, FlushMs = 2_000;
    private long _nextSummary, _nextFlush, _lastDraw;
    private bool _focused = true;
    private (int Frames, long Total, long Longest, int Over33, int Over100) _closed, _open;
    private int[] _collections = new int[3];

    public override void PostSetupContent()
    {
        if (Main.dedServ) return;
        AkashicLog.Info($"阿卡西魔典 {Mod.Version}，tModLoader {BuildInfo.tMLVersion}，{Environment.OSVersion.VersionString}，"
            + $"{Environment.ProcessorCount} 线程，内存 {GC.GetGCMemoryInfo().TotalAvailableMemoryBytes >> 20} MB，语言 {Language.ActiveCulture.Name}");
        AkashicLog.Info("模组：" + string.Join("，", ModLoader.Mods.Select(mod => $"{mod.Name} {mod.Version}")));
    }

    public override void OnWorldLoad()
    {
        _nextSummary = Environment.TickCount64 + SummaryMs;
        _lastDraw = 0;
        _closed = _open = default;
        if (!Main.dedServ) AkashicLog.TakeTimings();
    }

    public override void OnWorldUnload()
    {
        if (Main.dedServ) return;
        Summarize();
        AkashicLog.Info("离开世界");
        AkashicLog.Flush();
    }

    internal static void EnterWorld()
    {
        var adapter = Main.graphics.GraphicsDevice.Adapter;
        var view = Main.graphics.GraphicsDevice.Viewport;
        AkashicLog.Info($"进入世界：{(Main.netMode == NetmodeID.SinglePlayer ? "单人" : "联机")}，{Main.maxTilesX}×{Main.maxTilesY}，"
            + $"{(Main.hardMode ? "困难模式" : "困难模式前")}，画面 {view.Width}×{view.Height}，界面缩放 {Main.UIScale:F2}，"
            + $"书缩放 {ModContent.GetInstance<AkashicConfig>().BookScale}%，自动暂停 {Main.autoPause}，显卡 {adapter.Description}");
    }

    // 游戏暂停时也会运行
    public override void UpdateUI(GameTime gameTime)
    {
        if (Main.dedServ) return;
        AkashicBridge.DrainLog();
        if (_focused != Main.hasFocus)
        {
            _focused = Main.hasFocus;
            _lastDraw = 0;
            AkashicLog.Info(_focused ? "窗口重新获得焦点" : "窗口失去焦点");
        }
        long now = Environment.TickCount64;
        if (now >= _nextFlush)
        {
            _nextFlush = now + FlushMs;
            AkashicLog.Flush();
        }
        if (now < _nextSummary) return;
        _nextSummary = now + SummaryMs;
        Summarize();
    }

    public override void PostDrawInterface(SpriteBatch spriteBatch)
    {
        long now = Stopwatch.GetTimestamp();
        // 切出去再回来的那一下不是卡顿
        if (_lastDraw != 0 && Main.hasFocus)
        {
            ref var frames = ref AkashicBridge.IsOpen ? ref _open : ref _closed;
            long took = now - _lastDraw;
            double ms = took * 1000.0 / Stopwatch.Frequency;
            frames.Frames++;
            frames.Total += took;
            frames.Longest = Math.Max(frames.Longest, took);
            if (ms > 33) frames.Over33++;
            if (ms > 100) frames.Over100++;
        }
        _lastDraw = Main.hasFocus ? now : 0;
    }

    private void Summarize()
    {
        string timings = AkashicLog.TakeTimings();
        string engine = AkashicBridge.TakeStats();
        string game = string.Join("；", new[] { ("书关着", _closed), ("书开着", _open) }.Where(one => one.Item2.Frames > 0).Select(one =>
        {
            var (name, frames) = one;
            double seconds = frames.Total / (double)Stopwatch.Frequency;
            return $"{name} {seconds:F0} 秒，{frames.Frames / seconds:F0} 帧/秒，超过 33 ms {frames.Over33} 次、100 ms {frames.Over100} 次，最长 {frames.Longest * 1000.0 / Stopwatch.Frequency:F0} ms";
        }));
        _closed = _open = default;
        var before = _collections;
        _collections = new[] { GC.CollectionCount(0), GC.CollectionCount(1), GC.CollectionCount(2) };
        string collections = string.Join("/", _collections.Zip(before, (after, old) => after - old));
        long managed = GC.GetTotalMemory(false) >> 20;
        // 查进程内存要几毫秒，不放在主线程
        Task.Run(() =>
        {
            using var process = Process.GetCurrentProcess();
            AkashicLog.Info($"小结\n游戏：{game}\n魔典（平均/最长 ms×次数）：{timings}"
                + (engine == "" ? "" : $"\n界面线程：{engine}")
                + $"\n内存：进程 {process.PrivateMemorySize64 >> 20} MB，托管 {managed} MB，回收 {collections} 次");
        });
    }
}

public class AkashicLogCommand : ModCommand
{
    public override string Command => "akashiclog";
    public override CommandType Type => CommandType.Chat;
    public override string Description => "把阿卡西魔典的日志打包，用于反馈卡顿和问题";

    public override void Action(CommandCaller caller, string input, string[] args)
    {
        try
        {
            string path = AkashicLog.Pack();
            caller.Reply($"[阿卡西魔典] 日志已打包：{Path.GetFileName(path)}，文件夹已打开", new Color(120, 255, 160));
            Utils.OpenFolder(AkashicLog.Folder);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            AkashicLog.Warn("日志打包失败", ex);
            caller.Reply($"[阿卡西魔典] 日志打包失败：{ex.Message}", new Color(255, 100, 100));
        }
    }
}
