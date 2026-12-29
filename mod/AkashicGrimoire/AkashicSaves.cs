#nullable enable
using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Terraria;

namespace AkashicGrimoire;

/// <summary>
/// 清单按“角色 + 世界”分开存，事件和讨伐记录按世界存。这里决定各自的文件名，
/// 书由进度消息得知，悬浮窗直接读。名字相对于 resources/data，不带扩展名。
/// </summary>
internal static class AkashicSaves
{
    private const string Shared = "tracked_goals";

    internal static string Goals { get; private set; } = Shared;
    /// <summary>正在前往的地点，和清单一样属于这个角色在这个世界。</summary>
    internal static string Place { get; private set; } = "";
    internal static string Records { get; private set; } = "";
    internal static string Kills { get; private set; } = "";

    internal static string PathOf(string name) => Path.Combine(AkashicBridge.GetResourceRootDir(), "data", name + ".json");

    /// <summary>进入世界时，在引擎启动和悬浮窗读清单之前调用。</summary>
    internal static void EnterWorld()
    {
        string character = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(Main.ActivePlayerFileData.GetFileName(false))))[..12];
        // 复制出来的世界编号相同，唯一标识也一样，只能当作同一个；很旧的世界没有唯一标识
        var unique = Main.ActiveWorldFileData.UniqueId;
        string world = unique == Guid.Empty ? $"{(uint)Main.worldID:x}" : unique.ToString("N");
        Goals = $"saves/goals-{character}-{world}";
        Place = $"saves/place-{character}-{world}";
        Records = $"saves/records-{world}";
        Kills = $"saves/kills-{world}";

        // 以前全部角色共用一份清单，归更新后第一个进入世界的角色
        string shared = PathOf(Shared), own = PathOf(Goals);
        try
        {
            if (!File.Exists(shared) || File.Exists(own)) return;
            Directory.CreateDirectory(Path.GetDirectoryName(own)!);
            File.Move(shared, own);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 留在原处，下次进入世界再试
        }
    }

    internal static T? Read<T>(string name, JsonSerializerOptions? options = null) where T : class
    {
        try
        {
            // 还没存过很平常，不必让游戏记下一次异常
            string path = PathOf(name);
            return File.Exists(path) ? JsonSerializer.Deserialize<T>(File.ReadAllText(path), options) : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            return null;
        }
    }

    internal static void Write<T>(string name, T data)
    {
        try
        {
            string path = PathOf(name);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path, JsonSerializer.Serialize(data));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 只是退出游戏后不再记得
        }
    }

    internal static void Delete(string name)
    {
        try
        {
            File.Delete(PathOf(name));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 下次写入时会覆盖
        }
    }
}
