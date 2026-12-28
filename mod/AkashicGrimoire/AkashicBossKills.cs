#nullable enable
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using Terraria;
using Terraria.ID;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>
/// 记下打完的 Boss，交给书里的事件页。击杀只在单人游戏和服务器上发生，服务器再告诉每个玩家；
/// 书关着时先攒着并存盘，下次同步进度时一起送去，中途退出也不会丢。
/// </summary>
public sealed class AkashicBossKills : GlobalNPC
{
    internal readonly record struct Kill(string boss, string? part, string time, string day);

    private const int MostWaiting = 60;
    private static readonly List<Kill> Waiting = new();
    private static (string Id, uint Tick) _last;

    public override void OnKill(NPC npc)
    {
        if (Main.netMode == NetmodeID.MultiplayerClient) return;
        bool Others(string name)
        {
            foreach (var other in Main.ActiveNPCs)
                if (other.whoAmI != npc.whoAmI && NameOf(other) == name) return true;
            return false;
        }
        if (BossKills.Finished(NameOf(npc), Others) is not var (id, part)) return;
        // 有的 Boss 会在自己倒下时连带打死分身，同一刻会报好几次
        if (_last == (id, Main.GameUpdateCount)) return;
        _last = (id, Main.GameUpdateCount);
        int type = part ? npc.type : 0;
        if (Main.dedServ) AkashicOreNetSync.SendKill(id, type);
        else Add(id, type);
    }

    internal static void Add(string id, int type)
    {
        if (Waiting.Count == MostWaiting) Waiting.RemoveAt(0);
        var now = DateTime.Now;
        Waiting.Add(new Kill(id, type > 0 ? Lang.GetNPCNameValue(type) : null,
            now.ToString("HH:mm", CultureInfo.InvariantCulture), now.ToString("MM/dd", CultureInfo.InvariantCulture)));
        AkashicSaves.Write(AkashicSaves.Kills, Waiting);
    }

    internal static Kill[] Take()
    {
        if (Waiting.Count == 0) return Array.Empty<Kill>();
        var kills = Waiting.ToArray();
        Waiting.Clear();
        AkashicSaves.Delete(AkashicSaves.Kills);
        return kills;
    }

    internal static void EnterWorld()
    {
        Waiting.Clear();
        Waiting.AddRange((AkashicSaves.Read<List<Kill>>(AkashicSaves.Kills) ?? new()).TakeLast(MostWaiting));
    }

    private static string NameOf(NPC npc) =>
        npc.ModNPC?.FullName ?? (NPCID.Search.TryGetName(npc.type, out string name) ? name : "");
}
