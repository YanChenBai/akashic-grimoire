#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Text.Json;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.GameInput;
using Terraria.ID;
using Terraria.ModLoader;

namespace AkashicGrimoire;

public class AkashicHoverTracker : GlobalItem
{
    public static Item? LastHoveredItem { get; private set; }
    public static uint LastHoverFrame { get; private set; }

    public override void ModifyTooltips(Item item, List<TooltipLine> tooltips)
    {
        // 书自己在问说明，不是玩家指着它
        if (item != null && !item.IsAir && !AkashicTooltip.Asking)
        {
            LastHoveredItem = item;
            LastHoverFrame = Main.GameUpdateCount;
        }
    }
}

public class AkashicPlayer : ModPlayer
{
    public override void OnEnterWorld()
    {
        if (Main.dedServ) return;

        Main.NewText("[阿卡西魔典] 已就绪：按 F6 翻开/合上，悬停物品按 K 直查合成（也可输入 /akashic）", 255, 232, 160);

        // Usually done while loading. The book reads the files once, so this comes first.
        if (AkashicAutoExportSystem.Ensure() is { } problem) Main.NewText($"[阿卡西魔典] {problem}", 255, 110, 110);

        AkashicLogSystem.EnterWorld();
        AkashicBridge.KnowsWorld = false;
        AkashicSaves.EnterWorld();
        // Usually under way since the world began to load
        AkashicBridge.PrewarmAsync();
        _lastState = null;
        _untilFirstSync = 60;
        AkashicBossKills.EnterWorld();
        AkashicOreNetSync.EnterWorld();
        AkashicMapMarks.EnterWorld();
        AkashicFog.Join();
    }

    public override void PlayerDisconnect()
    {
        AkashicMapMarks.Leave(Player.whoAmI);
        AkashicFog.Leave(Player.whoAmI);
    }

    public override void ProcessTriggers(TriggersSet triggersSet)
    {
        if (Main.dedServ) return;

        if (AkashicGrimoire.LookupHoveredKey.JustPressed)
        {
            SyncGameState();
            LookupHoveredTarget();
        }
    }

    private string? _lastState;
    private bool _wasOpen;
    /// <summary>进世界后隔几帧先送一次进度，趁书合着让各页更新好，不拖慢第一次翻开。</summary>
    private int _untilFirstSync;

    public override void PostUpdate()
    {
        if (Main.dedServ || Player.whoAmI != Main.myPlayer) return;
        bool open = AkashicBridge.IsOpen;
        if (open && (!_wasOpen || Main.GameUpdateCount % 30 == 0))
        {
            long start = AkashicLog.Start();
            SyncGameState();
            AkashicBridge.PushPlayerPosition();
            AkashicLog.Stop(Part.同步进度, start);
        }
        else if (_untilFirstSync > 0 && AkashicBridge.IsReady && --_untilFirstSync == 0) SyncGameState(ahead: true);
        _wasOpen = open;
    }

    internal void SyncGameState(bool ahead = false)
    {
        if (!AkashicBridge.IsOpen && !ahead) return;
        var defeated = ModContent.GetInstance<AkashicBossProgress>().ReadDefeated();
        var presentTownNpcs = new HashSet<string>(StringComparer.Ordinal);
        for (int i = 0; i < Main.maxNPCs; i++)
        {
            NPC npc = Main.npc[i];
            if (npc == null || !npc.active || !npc.townNPC) continue;
            if (npc.type >= NPCID.None && npc.type < NPCID.Sets.IsTownPet.Length && NPCID.Sets.IsTownPet[npc.type]) continue;
            string n = !string.IsNullOrWhiteSpace(npc.TypeName) ? npc.TypeName : Lang.GetNPCNameValue(npc.type);
            if (!string.IsNullOrWhiteSpace(n)) presentTownNpcs.Add(n);
        }

        // Only what the player carries; banks do not dig.
        var pick = Player.inventory.Take(58).Where(item => item is { IsAir: false, pick: > 0 }).MaxBy(item => item.pick);
        var stateObj = new
        {
            type = "state",
            modVersion = Mod.Version.ToString(),
            worldId = Main.worldID,
            saves = new { goals = AkashicSaves.Goals, place = AkashicSaves.Place, records = AkashicSaves.Records },
            placeEnded = AkashicOverlaySystem.PlaceEnded,
            worldName = Main.worldName ?? "",
            isHardmode = Main.hardMode,
            enabledMods = ModLoader.Mods.Select(m => m.Name).ToArray(),
            modKeys = ModKeys(),
            defeatedBosses = defeated.ToArray(),
            presentTownNpcs = presentTownNpcs.ToArray(),
            bestPick = pick == null ? null : new { itemType = pick.type, name = pick.Name, power = pick.pick }
        };

        string state = JsonSerializer.Serialize(stateObj);
        var kills = AkashicBossKills.Take();
        if (_lastState == state && kills.Length == 0) return;
        _lastState = state;
        // In one message with the progress, so that a first kill is not also seen as a new flag.
        AkashicBridge.PushState(kills.Length == 0 ? state
            : $"{state[..^1]},\"bossKills\":{JsonSerializer.Serialize(kills)}}}");
        AkashicBridge.KnowsWorld = AkashicBridge.IsReady;
    }

    [UnsafeAccessor(UnsafeAccessorKind.StaticField, Name = "modKeybinds")]
    private static extern ref IDictionary<string, ModKeybind> KeybindsOf(KeybindLoader? loader);

    /// <summary>每个模组的快捷键和玩家现在给它设的键，没设的键是空的。</summary>
    private static Dictionary<string, object[]> ModKeys() => KeybindsOf(null)
        .GroupBy(pair => pair.Key[..pair.Key.IndexOf('/')])
        .ToDictionary(group => group.Key, group => group.Select(pair => (object)new
        {
            name = AkashicDataExporter.PlainText(pair.Value.DisplayName.Value),
            key = string.Join(" / ", pair.Value.GetAssignedKeys())
        }).ToArray());

    private static void LookupHoveredTarget()
    {
        Item? targetItem = null;
        if (Main.HoverItem != null && !Main.HoverItem.IsAir)
        {
            targetItem = Main.HoverItem;
        }
        else if (AkashicHoverTracker.LastHoveredItem != null &&
                 !AkashicHoverTracker.LastHoveredItem.IsAir &&
                 Main.GameUpdateCount - AkashicHoverTracker.LastHoverFrame <= 15)
        {
            targetItem = AkashicHoverTracker.LastHoveredItem;
        }

        if (targetItem != null)
        {
            string modName = targetItem.ModItem?.Mod?.Name ?? "Vanilla";
            string internalName = targetItem.ModItem?.Name ?? targetItem.type.ToString();
            string queryName = targetItem.Name;
            string json = JsonSerializer.Serialize(new
            {
                type = "lookup",
                target = new
                {
                    kind = "item",
                    mod = modName,
                    name = queryName,
                    internalName
                }
            });
            AkashicBridge.SendLookup(json);
            return;
        }

        Vector2 mouseWorld = Main.MouseWorld;
        for (int i = 0; i < Main.maxNPCs; i++)
        {
            NPC npc = Main.npc[i];
            if (npc.active && npc.Hitbox.Contains((int)mouseWorld.X, (int)mouseWorld.Y))
            {
                string modName = npc.ModNPC?.Mod?.Name ?? "Vanilla";
                string internalName = npc.ModNPC?.Name ?? npc.type.ToString();
                string queryName = !string.IsNullOrWhiteSpace(npc.TypeName) ? npc.TypeName : npc.FullName;
                var (boss, town) = AkashicPortraits.Entry(npc);
                string json = JsonSerializer.Serialize(new
                {
                    type = "lookup",
                    target = new
                    {
                        kind = "npc",
                        mod = modName,
                        name = queryName,
                        internalName,
                        boss,
                        town
                    }
                });
                AkashicBridge.SendLookup(json);
                return;
            }
        }

        AkashicBridge.Toggle();
    }
}

public class OpenGrimoireCommand : ModCommand
{
    public override CommandType Type => CommandType.Chat;
    public override string Command => "akashic";
    public override string Description => "翻开或合上阿卡西魔典多模组内置图鉴";

    public override void Action(CommandCaller caller, string input, string[] args)
    {
        AkashicBridge.Toggle();
    }
}
