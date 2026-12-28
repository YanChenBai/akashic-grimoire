#nullable enable
using System;
using System.Collections.Generic;
using Terraria;
using Terraria.ID;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>
/// 记下打完的 Boss，交给书里的事件页。击杀只在单人游戏和服务器上发生，服务器再告诉每个玩家；
/// 书关着时先攒着，下次同步进度时一起送去。
/// </summary>
public sealed class AkashicBossKills : GlobalNPC
{
    internal readonly record struct Kill(string boss, string? part, string time);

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
        Waiting.Add(new Kill(id, type > 0 ? Lang.GetNPCNameValue(type) : null, DateTime.Now.ToString("HH:mm", System.Globalization.CultureInfo.InvariantCulture)));
    }

    internal static Kill[] Take()
    {
        var kills = Waiting.ToArray();
        Waiting.Clear();
        return kills;
    }

    internal static void Clear() => Waiting.Clear();

    private static string NameOf(NPC npc) =>
        npc.ModNPC?.FullName ?? (NPCID.Search.TryGetName(npc.type, out string name) ? name : "");
}
