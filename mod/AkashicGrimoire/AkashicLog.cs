#nullable enable
using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using Terraria;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>要分开计时的几段。</summary>
internal enum Part { 整本书, 合成, 库存, 说明, 图标, 上传画面, 悬浮窗, 同步进度, 按键 }

/// <summary>
/// 魔典自己的日志，每次启动一个文件，放在 AkashicGrimoireHost/logs，只留最近几份。
/// 只写在本机，不联网。玩家名、世界名和搜索内容都不写，系统用户名会被替换掉。
/// </summary>
internal static class AkashicLog
{
    private const int KeepSessions = 5, KeepReports = 3;
    private const long MostBytes = 4 * 1024 * 1024;
    private const double SlowMs = 25;
    private const int MostSlowPerMinute = 10;

    private struct Timing
    {
        public int Count;
        public long Total, Longest;
    }

    private static readonly object Gate = new();
    private static readonly Timing[] Timings = new Timing[Enum.GetValues<Part>().Length];
    private static StreamWriter? _file;
    private static long _written;
    private static int _slowLines;
    private static string? _last;
    private static int _repeats;

    internal static string Folder => Path.Combine(AkashicBridge.GetHostBaseDir(), "logs");

    internal static void Open()
    {
        if (Main.dedServ) return;
        try
        {
            Directory.CreateDirectory(Folder);
            Prune(@"^akashic-\d{8}-\d{6}-\d+\.log$", KeepSessions - 1);
            string name = $"akashic-{Now("yyyyMMdd-HHmmss")}-{Environment.ProcessId}.log";
            lock (Gate)
            {
                _file = new StreamWriter(new FileStream(Path.Combine(Folder, name), FileMode.Append, FileAccess.Write, FileShare.ReadWrite), new UTF8Encoding(false));
                _written = 0;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 没有日志也不能影响游戏
        }
    }

    internal static void Close()
    {
        lock (Gate)
        {
            try
            {
                _file?.Dispose();
            }
            catch (IOException)
            {
                // 磁盘满了，写不进去也没有办法
            }
            _file = null;
        }
    }

    internal static void Info(string text)
    {
        if (Main.dedServ) ModContent.GetInstance<AkashicGrimoire>().Logger.Info(text);
        else Write("信息", text);
    }

    internal static void Warn(string text, Exception? ex = null)
    {
        ModContent.GetInstance<AkashicGrimoire>()?.Logger.Warn(text, ex);
        Write("警告", ex == null ? text : $"{text}\n{ex}");
    }

    internal static void Error(string text, Exception? ex = null)
    {
        ModContent.GetInstance<AkashicGrimoire>()?.Logger.Error(text, ex);
        Write("错误", ex == null ? text : $"{text}\n{ex}");
        Flush();
    }

    private static void Write(string level, string text)
    {
        lock (Gate)
        {
            if (_file == null || _written > MostBytes) return;
            // 每帧都出的同一条错误只记次数
            if (text == _last)
            {
                _repeats++;
                return;
            }
            if (_repeats > 0) Line($"上一条又重复了 {_repeats} 次");
            _repeats = 0;
            _last = text;
            Line($"[{level}] {Clean(text).ReplaceLineEndings("\n        ")}");
            if (_written > MostBytes) Line("日志太长，到此为止");
        }

        void Line(string line)
        {
            line = $"{Now("HH:mm:ss.fff")} {line}";
            _written += line.Length;
            try
            {
                _file!.WriteLine(line);
            }
            catch (IOException)
            {
                _written = long.MaxValue;
            }
        }
    }

    internal static void Flush()
    {
        lock (Gate)
        {
            try
            {
                _file?.Flush();
            }
            catch (IOException)
            {
                _written = long.MaxValue;
            }
        }
    }

    private static string Clean(string text)
    {
        string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (home.Length < 4) return text;
        return text.Replace(home, "~", StringComparison.OrdinalIgnoreCase)
            .Replace(home.Replace('\\', '/'), "~", StringComparison.OrdinalIgnoreCase);
    }

    private static string Now(string format) => DateTime.Now.ToString(format, CultureInfo.InvariantCulture);

    // ---------- 计时，只在主线程用 ----------

    internal static long Start() => Stopwatch.GetTimestamp();

    internal static void Stop(Part part, long start)
    {
        long took = Stopwatch.GetTimestamp() - start;
        ref var timing = ref Timings[(int)part];
        timing.Count++;
        timing.Total += took;
        timing.Longest = Math.Max(timing.Longest, took);
        if (Ms(took) >= SlowMs && _slowLines++ < MostSlowPerMinute) Info($"{part}一次用了 {Ms(took):F0} ms");
    }

    /// <summary>上次以来每一段的平均、最长和次数，然后重新计。</summary>
    internal static string TakeTimings()
    {
        var text = string.Join("；", Enum.GetValues<Part>().Where(part => Timings[(int)part].Count > 0).Select(part =>
        {
            var timing = Timings[(int)part];
            return $"{part} {Ms(timing.Total) / timing.Count:F2}/{Ms(timing.Longest):F1}×{timing.Count}";
        }));
        Array.Clear(Timings);
        _slowLines = 0;
        return text;
    }

    private static double Ms(long ticks) => ticks * 1000.0 / Stopwatch.Frequency;

    // ---------- 打包 ----------

    /// <summary>把日志和游戏日志里与魔典有关的部分打成一个压缩包。</summary>
    internal static string Pack()
    {
        Flush();
        Directory.CreateDirectory(Folder);
        Prune(@"^akashic-report-\d{8}-\d{6}\.zip$", KeepReports - 1);
        string target = Path.Combine(Folder, $"akashic-report-{Now("yyyyMMdd-HHmmss")}.zip");
        using var zip = ZipFile.Open(target, ZipArchiveMode.Create);
        foreach (string log in Directory.GetFiles(Folder, "akashic-*.log"))
            Add(Path.GetFileName(log), ReadShared(log));

        string data = Path.Combine(AkashicBridge.GetResourceRootDir(), "data");
        if (Directory.Exists(data))
            Add("files.txt", string.Join('\n', new DirectoryInfo(data).GetFiles("*", SearchOption.AllDirectories)
                .Select(file => $"{file.LastWriteTime:yyyy-MM-dd HH:mm:ss} {file.Length,10} {Path.GetRelativePath(data, file.FullName)}")));

        string client = Path.Combine("tModLoader-Logs", "client.log");
        if (File.Exists(client)) Add("client-extract.txt", Extract(ReadShared(client)));
        return target;

        void Add(string name, string text)
        {
            using var writer = new StreamWriter(zip.CreateEntry(name).Open(), new UTF8Encoding(false));
            writer.Write(Clean(text));
        }
    }

    /// <summary>一条记录以时间开头，后面可能跟着好几行堆栈，要么整条留下，要么整条不要。</summary>
    internal static string Extract(string log) => string.Join('\n', Regex.Split(log, @"\r?\n(?=\[)")
        .Where(entry => entry.Contains("Akashic", StringComparison.OrdinalIgnoreCase)));

    private static string ReadShared(string path)
    {
        using var reader = new StreamReader(new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete));
        return reader.ReadToEnd();
    }

    /// <summary>只删自己起的名字，留下最新的几个。</summary>
    private static void Prune(string pattern, int keep)
    {
        foreach (string old in Directory.GetFiles(Folder).Where(path => Regex.IsMatch(Path.GetFileName(path), pattern))
            .OrderByDescending(path => Path.GetFileName(path), StringComparer.Ordinal).Skip(keep))
        {
            try
            {
                File.Delete(old);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                // 另一个游戏还开着它
            }
        }
    }
}
