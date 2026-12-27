#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using Microsoft.Xna.Framework.Graphics;
using Terraria;
using Terraria.GameContent;
using Terraria.ID;
using Terraria.Localization;
using Terraria.ModLoader;

namespace AkashicGrimoire;

public class AkashicAutoExportSystem : ModSystem
{
    public override void PostSetupRecipes()
    {
        try
        {
            string primaryPath = Path.Combine(AkashicBridge.GetWebRootDir(), "data", "catalog.json");
            if (!File.Exists(primaryPath))
            {
                AkashicDataExporter.ExportFullCatalog();
            }
            AkashicDataExporter.ExportItemFrames();
        }
        catch (Exception ex)
        {
            Mod.Logger.Warn("魔典物品数据导出失败", ex);
        }
    }
}

public class AkashicExportCommand : ModCommand
{
    public override string Command => "akashicexport";
    public override CommandType Type => CommandType.Chat;
    public override string Description => "导出当前已加载的所有原版与 Mod 物品和合成配方到阿卡西魔典图鉴库";

    public override void Action(CommandCaller caller, string input, string[] args)
    {
        try
        {
            var (itemCount, recipeCount, outPath) = AkashicDataExporter.ExportFullCatalog();
            Main.NewText($"[阿卡西魔典] 全量导出成功！共 {itemCount} 件物品、{recipeCount} 条配方 -> {outPath}", 120, 255, 160);
        }
        catch (Exception ex)
        {
            Main.NewText($"[阿卡西魔典] 导出失败: {ex.Message}", 255, 100, 100);
        }
    }
}

public class AkashicExportIconsCommand : ModCommand
{
    public override string Command => "akashicexporticons";
    public override CommandType Type => CommandType.Chat;
    public override string Description => "导出当前已加载的所有原版与 Mod 物品 PNG 图标到阿卡西魔典本地素材目录";

    public override void Action(CommandCaller caller, string input, string[] args)
    {
        try
        {
            Main.NewText("[阿卡西魔典] 正在导出全量物品与 Boss 头像图标（可能需要几秒）...", 255, 230, 120);
            int count = AkashicDataExporter.ExportAllItemIcons();
            int bossCount = AkashicDataExporter.ExportBossHeadIcons(forceOverwrite: true);
            Main.NewText($"[阿卡西魔典] 图标导出完成！共导出 {count} 张物品图标、{bossCount} 张真实 Boss 头像！", 120, 255, 160);
        }
        catch (Exception ex)
        {
            Main.NewText($"[阿卡西魔典] 图标导出失败: {ex.Message}", 255, 100, 100);
        }
    }
}

public static class AkashicDataExporter
{
    public static (int itemCount, int recipeCount, string primaryPath) ExportFullCatalog()
    {
        var items = new List<object>(ContentSamples.ItemsByType.Count);
        var idByType = new Dictionary<int, string>(ContentSamples.ItemsByType.Count);

        foreach (var kv in ContentSamples.ItemsByType)
        {
            int type = kv.Key;
            Item item = kv.Value;
            if (type <= 0 || item == null || string.IsNullOrWhiteSpace(item.Name))
                continue;

            string modRaw = item.ModItem?.Mod?.Name ?? "Vanilla";
            string modKey = modRaw switch
            {
                "CalamityMod" => "calamity",
                "ThoriumMod" => "thorium",
                "MagicStorage" => "magicstorage",
                "Vanilla" => "vanilla",
                _ => "other"
            };
            string itemId = item.ModItem != null
                ? $"{modRaw}:{item.ModItem.Name}"
                : $"Vanilla:{type}";
            idByType[type] = itemId;

            string category = ClassifyItem(item);
            var tooltipLines = new List<string>();
            var tt = Lang.GetTooltip(type);
            if (tt != null)
            {
                for (int i = 0; i < tt.Lines; i++)
                {
                    string line = tt.GetLine(i);
                    if (!string.IsNullOrWhiteSpace(line))
                        tooltipLines.Add(line.Trim());
                }
            }

            var stats = new List<string>();
            if (item.damage > 0) stats.Add($"伤害 {item.damage}");
            if (item.defense > 0) stats.Add($"防御 +{item.defense}");
            if (item.pick > 0) stats.Add($"镐力 {item.pick}%");
            if (item.axe > 0) stats.Add($"斧力 {item.axe * 5}%");
            if (item.hammer > 0) stats.Add($"锤力 {item.hammer}%");
            if (item.healLife > 0) stats.Add($"回复生命 +{item.healLife}");
            if (item.healMana > 0) stats.Add($"回复魔力 +{item.healMana}");

            items.Add(new
            {
                id = itemId,
                type,
                name = item.Name,
                enName = item.ModItem?.Name ?? ItemID.Search.GetName(type),
                mod = modKey,
                modName = modRaw,
                category,
                rarity = $"稀有度 {item.rare}",
                summary = tooltipLines.Count > 0 ? string.Join("；", tooltipLines) : $"{modRaw} 物品（ID: {type}）",
                stats = stats.ToArray()
            });
        }

        // Export all active recipes (including balance-mod modified recipes!)
        var recipesByResult = new Dictionary<string, object>();
        for (int i = 0; i < Recipe.numRecipes; i++)
        {
            Recipe r = Main.recipe[i];
            if (r == null || r.createItem == null || r.createItem.IsAir)
                continue;
            if (!idByType.TryGetValue(r.createItem.type, out string? resId))
                continue;
            if (recipesByResult.ContainsKey(resId))
                continue;

            var stations = new List<string>();
            foreach (int tileId in r.requiredTile)
            {
                if (tileId < 0) continue;
                stations.Add(GetFriendlyTileName(tileId));
            }
            if (stations.Count == 0) stations.Add("徒手合成");

            var ingredients = new List<object>();
            foreach (Item ing in r.requiredItem)
            {
                if (ing == null || ing.IsAir) continue;
                idByType.TryGetValue(ing.type, out string? ingId);
                ingredients.Add(new
                {
                    itemId = ingId,
                    name = ing.Name,
                    count = ing.stack
                });
            }

            recipesByResult[resId] = new
            {
                station = string.Join(" / ", stations.Distinct()),
                ingredients
            };
        }

        var payload = new
        {
            exportedAt = DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"),
            mods = ModLoader.Mods.Select(m => m.Name).ToArray(),
            items,
            recipes = recipesByResult
        };

        string json = JsonSerializer.Serialize(payload, new JsonSerializerOptions
        {
            WriteIndented = false
        });

        string hostWebData = Path.Combine(AkashicBridge.GetWebRootDir(), "data");
        Directory.CreateDirectory(hostWebData);
        string primaryPath = Path.Combine(hostWebData, "catalog.json");
        File.WriteAllText(primaryPath, json);

        // Also mirror to local dev project if present
        string devPublicData = @"c:\Users\bycrx\MyCode\terraria-wiki-hub\public\data";
        if (Directory.Exists(@"c:\Users\bycrx\MyCode\terraria-wiki-hub\public"))
        {
            Directory.CreateDirectory(devPublicData);
            File.WriteAllText(Path.Combine(devPublicData, "catalog.json"), json);
        }

        return (items.Count, recipesByResult.Count, primaryPath);
    }

    // 由当前模组组合决定物品编号，每次加载都要刷新，不能沿用上次的帧数。
    public static void ExportItemFrames()
    {
        var frames = new Dictionary<int, int>();
        for (int type = 1; type < Main.itemAnimations.Length; type++)
        {
            if (Main.itemAnimations[type] is { FrameCount: > 1 } animation)
                frames[type] = animation.FrameCount;
        }

        var directory = Path.Combine(AkashicBridge.GetWebRootDir(), "data");
        Directory.CreateDirectory(directory);
        File.WriteAllText(Path.Combine(directory, "item_frames.json"), JsonSerializer.Serialize(frames));
    }

    public static int ExportAllItemIcons()
    {
        string hostSprites = Path.Combine(AkashicBridge.GetWebRootDir(), "sprites", "items");
        Directory.CreateDirectory(hostSprites);

        string devSprites = @"c:\Users\bycrx\MyCode\terraria-wiki-hub\public\sprites\items";
        bool mirrorDev = Directory.Exists(@"c:\Users\bycrx\MyCode\terraria-wiki-hub\public");
        if (mirrorDev) Directory.CreateDirectory(devSprites);

        int exported = 0;
        foreach (var kv in ContentSamples.ItemsByType)
        {
            int type = kv.Key;
            if (type <= 0 || type >= TextureAssets.Item.Length) continue;
            string outFile = Path.Combine(hostSprites, $"{type}.png");
            if (File.Exists(outFile))
            {
                if (mirrorDev)
                {
                    string devFile = Path.Combine(devSprites, $"{type}.png");
                    if (!File.Exists(devFile)) File.Copy(outFile, devFile, true);
                }
                exported++;
                continue;
            }

            try
            {
                Main.instance.LoadItem(type);
                Texture2D? tex = TextureAssets.Item[type]?.Value;
                if (tex == null || tex.IsDisposed || tex.Width <= 0 || tex.Height <= 0) continue;

                using (var fs = File.OpenWrite(outFile))
                {
                    tex.SaveAsPng(fs, tex.Width, tex.Height);
                }
                if (mirrorDev)
                {
                    File.Copy(outFile, Path.Combine(devSprites, $"{type}.png"), true);
                }
                exported++;
            }
            catch
            {
                // Skip unreadable textures
            }
        }

        return exported;
    }

    /// <summary>
    /// Extracts the genuine in-game map Boss Head textures (`TextureAssets.NpcHeadBoss`)
    /// for all 22 Vanilla / Calamity / Thorium flowchart bosses into `web/sprites/bosses/{bossId}.png`.
    /// </summary>
    public static int ExportBossHeadIcons(bool forceOverwrite = false)
    {
        string hostBosses = Path.Combine(AkashicBridge.GetWebRootDir(), "sprites", "bosses");
        Directory.CreateDirectory(hostBosses);

        (string BossId, int VanillaNpcId, string[] ModCandidates)[] bossMap =
        {
            ("king_slime", NPCID.KingSlime, Array.Empty<string>()),
            ("grand_thunder_bird", 0, new[] { "ThoriumMod/TheGrandThunderBird", "ThoriumMod/TheGrandThunderBirdv2", "ThunderBird" }),
            ("eye_of_cthulhu", NPCID.EyeofCthulhu, Array.Empty<string>()),
            ("desert_scourge", 0, new[] { "CalamityMod/DesertScourgeHead", "DesertScourge" }),
            ("crabulon", 0, new[] { "CalamityMod/Crabulon", "Crabulon" }),
            ("eow_boc", NPCID.EaterofWorldsHead, Array.Empty<string>()),
            ("queen_jellyfish", 0, new[] { "ThoriumMod/QueenJellyfish", "QueenJellyfish" }),
            ("hive_mind", 0, new[] { "CalamityMod/HiveMind", "HiveMind" }),
            ("skeletron", NPCID.SkeletronHead, Array.Empty<string>()),
            ("slime_god", 0, new[] { "CalamityMod/SlimeGodCore", "SlimeGod" }),
            ("wall_of_flesh", NPCID.WallofFlesh, Array.Empty<string>()),
            ("mech_bosses", NPCID.SkeletronPrime, Array.Empty<string>()),
            ("cryogen", 0, new[] { "CalamityMod/Cryogen", "Cryogen" }),
            ("calamitas_clone", 0, new[] { "CalamityMod/CalamitasClone", "CalamitasClone" }),
            ("plantera", NPCID.Plantera, Array.Empty<string>()),
            ("golem", NPCID.Golem, Array.Empty<string>()),
            ("lunatic_cultist", NPCID.CultistBoss, Array.Empty<string>()),
            ("moon_lord", NPCID.MoonLordCore, Array.Empty<string>()),
            ("providence", 0, new[] { "CalamityMod/Providence", "Providence" }),
            ("dog", 0, new[] { "CalamityMod/DevourerofGodsHead", "DevourerofGods" }),
            ("yharon", 0, new[] { "CalamityMod/Yharon", "Yharon" }),
            ("supreme_calamitas", 0, new[] { "CalamityMod/SupremeCalamitas", "SupremeCalamitas" }),
        };

        int exported = 0;
        foreach (var entry in bossMap)
        {
            string outFile = Path.Combine(hostBosses, $"{entry.BossId}.png");
            if (!forceOverwrite && File.Exists(outFile))
            {
                exported++;
                continue;
            }

            try
            {
                int npcType = ResolveBossNpcType(entry.VanillaNpcId, entry.ModCandidates);
                if (npcType <= 0)
                    continue;

                int headIdx = -1;
                if (ContentSamples.NpcsByNetId.TryGetValue(npcType, out NPC? sampleNpc) && sampleNpc != null)
                {
                    headIdx = sampleNpc.GetBossHeadTextureIndex();
                }
                if (headIdx < 0 && npcType < NPCID.Sets.BossHeadTextures.Length)
                {
                    headIdx = NPCID.Sets.BossHeadTextures[npcType];
                }

                Texture2D? tex = null;
                if (headIdx >= 0 && headIdx < TextureAssets.NpcHeadBoss.Length)
                {
                    var headAsset = TextureAssets.NpcHeadBoss[headIdx];
                    headAsset?.Wait();
                    tex = headAsset?.Value;
                }
                if (tex == null || tex.IsDisposed || tex.Width <= 0 || tex.Height <= 0)
                {
                    Main.instance.LoadNPC(npcType);
                    var npcAsset = npcType < TextureAssets.Npc.Length ? TextureAssets.Npc[npcType] : null;
                    npcAsset?.Wait();
                    tex = npcAsset?.Value;
                }
                if (tex == null || tex.IsDisposed || tex.Width <= 0 || tex.Height <= 0)
                    continue;

                using var fs = File.Create(outFile);
                tex.SaveAsPng(fs, tex.Width, tex.Height);
                exported++;
            }
            catch
            {
                // Skip unavailable boss texture
            }
        }

        return exported;
    }

    private static int ResolveBossNpcType(int vanillaNpcId, string[] modCandidates)
    {
        if (vanillaNpcId > 0)
            return vanillaNpcId;

        foreach (string candidate in modCandidates)
        {
            if (candidate.Contains('/') && ModContent.TryFind<ModNPC>(candidate, out var exact))
                return exact.Type;
        }

        foreach (string keyword in modCandidates)
        {
            if (keyword.Contains('/'))
                continue;
            foreach (var npc in ContentSamples.NpcsByNetId.Values)
            {
                if (npc?.ModNPC == null)
                    continue;
                if (npc.GetBossHeadTextureIndex() >= 0 &&
                    npc.ModNPC.Name.Contains(keyword, StringComparison.OrdinalIgnoreCase))
                {
                    return npc.type;
                }
            }
        }

        return 0;
    }

    private static string GetFriendlyTileName(int tileId)
    {
        return tileId switch
        {
            TileID.WorkBenches => "工作台",
            TileID.Anvils => "铁砧 / 铅砧",
            TileID.MythrilAnvil => "秘银砧 / 山铜砧",
            TileID.Furnaces => "熔炉",
            TileID.Hellforge => "地狱熔炉",
            TileID.AdamantiteForge => "精金 / 钛金熔炉",
            TileID.DemonAltar => "恶魔 / 猩红祭坛",
            TileID.TinkerersWorkbench => "工匠作坊",
            TileID.LunarCraftingStation => "远古操纵机",
            TileID.HeavyWorkBench => "重型工作台",
            TileID.Bottles => "玻璃瓶 / 炼药桌",
            TileID.AlchemyTable => "炼药桌",
            TileID.Loom => "织布机",
            TileID.Sawmill => "锯木机",
            TileID.CrystalBall => "水晶球",
            TileID.Autohammer => "自动锤炼机",
            TileID.Solidifier => "固化机",
            TileID.CookingPots => "烹饪锅",
            TileID.DyeVat => "染缸",
            TileID.ImbuingStation => "灌注站",
            TileID.TinkerersWorkbench + 10000 => "工匠作坊",
            _ => TileID.Search.TryGetName(tileId, out string? tn) && !string.IsNullOrWhiteSpace(tn)
                ? tn
                : $"制作站#{tileId}"
        };
    }

    private static string ClassifyItem(Item item)
    {
        if (item.accessory) return "accessory";
        if (item.damage > 0 && item.pick == 0 && item.axe == 0 && item.hammer == 0 && item.ammo == 0) return "weapon";
        if (item.pick > 0 || item.axe > 0 || item.hammer > 0 || item.mountType != MountID.None) return "tool";
        return "material";
    }
}
