#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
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
        if (item != null && !item.IsAir)
        {
            LastHoveredItem = item;
            LastHoverFrame = Main.GameUpdateCount;
        }
    }
}

public class AkashicPlayer : ModPlayer
{
    private static bool _checkedIconsThisSession;

    public override void OnEnterWorld()
    {
        Main.NewText("[阿卡西魔典] 已就绪：按 F6 翻开/合上，悬停物品按 K 直查合成（也可输入 /akashic）", 255, 232, 160);

        if (!Main.dedServ && !_checkedIconsThisSession)
        {
            _checkedIconsThisSession = true;
            try
            {
                // Extract all 22 official in-game map Boss Head icons (~15ms) BEFORE prewarming UI
                AkashicDataExporter.ExportBossHeadIcons();

                string hostSprites = Path.Combine(AkashicBridge.GetWebRootDir(), "sprites", "items");
                int existing = Directory.Exists(hostSprites)
                    ? Directory.GetFiles(hostSprites, "*.png").Length
                    : 0;
                if (existing < Terraria.ID.ContentSamples.ItemsByType.Count - 50)
                {
                    Main.NewText("[阿卡西魔典] 正在补全剩余自定义贴图物品的 PNG 图标...", 255, 230, 120);
                    int count = AkashicDataExporter.ExportAllItemIcons();
                    Main.NewText($"[阿卡西魔典] 全量图标补齐完成！共 {count} 张本地 PNG！", 120, 255, 160);
                }
            }
            catch
            {
                // User can manually run /akashicexporticons anytime
            }
        }

        // Pre-warm PocketJS runtime, catalog binary cache, CJK fonts, and first frame in background
        AkashicBridge.PrewarmAsync();
        // Run an initial silent background ore divination for the entered world (~35ms)
        AkashicOreScanner.ScanWorldAsync(silent: true);
        SyncGameState();
    }

    public override void ProcessTriggers(TriggersSet triggersSet)
    {
        if (AkashicGrimoire.ToggleGrimoireKey.JustPressed)
        {
            AkashicBridge.Toggle();
            SyncGameState();
        }

        if (AkashicGrimoire.LookupHoveredKey.JustPressed)
        {
            SyncGameState();
            LookupHoveredTarget();
        }
    }

    private static void SyncGameState()
    {
        var defeated = new List<string>();
        if (NPC.downedSlimeKing) defeated.Add("king-slime");
        if (NPC.downedBoss1) defeated.Add("eye-of-cthulhu");
        if (NPC.downedBoss2) defeated.Add("evil-boss");
        if (NPC.downedBoss3) defeated.Add("skeletron");
        if (Main.hardMode) defeated.Add("wall-of-flesh");
        if (NPC.downedMechBoss1 && NPC.downedMechBoss2 && NPC.downedMechBoss3) defeated.Add("mech-bosses");
        if (NPC.downedPlantBoss) defeated.Add("plantera");
        if (NPC.downedGolemBoss) defeated.Add("golem-plaguebringer");
        if (NPC.downedMoonlord) defeated.Add("moon-lord");

        var presentTownNpcs = new HashSet<string>(StringComparer.Ordinal);
        for (int i = 0; i < Main.maxNPCs; i++)
        {
            NPC npc = Main.npc[i];
            if (npc == null || !npc.active || !npc.townNPC) continue;
            if (npc.type >= NPCID.None && npc.type < NPCID.Sets.IsTownPet.Length && NPCID.Sets.IsTownPet[npc.type]) continue;
            string n = !string.IsNullOrWhiteSpace(npc.TypeName) ? npc.TypeName : Lang.GetNPCNameValue(npc.type);
            if (!string.IsNullOrWhiteSpace(n)) presentTownNpcs.Add(n);
        }

        var stateObj = new
        {
            type = "state",
            worldName = Main.worldName ?? "",
            isHardmode = Main.hardMode,
            enabledMods = ModLoader.Mods.Select(m => m.Name).ToArray(),
            defeatedBosses = defeated.ToArray(),
            presentTownNpcs = presentTownNpcs.ToArray()
        };

        AkashicBridge.PushState(JsonSerializer.Serialize(stateObj));
    }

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
                string json = JsonSerializer.Serialize(new
                {
                    type = "lookup",
                    target = new
                    {
                        kind = "npc",
                        mod = modName,
                        name = queryName,
                        internalName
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

public class OpenGrimoireAliasCommand : ModCommand
{
    public override CommandType Type => CommandType.Chat;
    public override string Command => "wiki";
    public override string Description => "翻开或合上阿卡西魔典（/akashic 快捷别名）";

    public override void Action(CommandCaller caller, string input, string[] args)
    {
        AkashicBridge.Toggle();
    }
}
