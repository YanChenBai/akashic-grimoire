#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using Microsoft.Xna.Framework.Graphics;
using Terraria;
using Terraria.GameContent;
using Terraria.GameContent.ItemDropRules;
using Terraria.ID;
using Terraria.Localization;
using Terraria.ModLoader;

namespace AkashicGrimoire;

public class AkashicAutoExportSystem : ModSystem
{
    public override void PostSetupRecipes()
    {
        if (Main.dedServ) return;

        try
        {
            string primaryPath = Path.Combine(AkashicBridge.GetWebRootDir(), "data", "catalog.json");
            if (!File.Exists(primaryPath) || !AkashicDataExporter.CatalogHasSourcesV2(primaryPath))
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
    private const int SourcesSchemaVersion = 4;

    private sealed class SourceRecord
    {
        public required string kind { get; init; }
        public required string text { get; init; }
    }

    public static bool CatalogHasSourcesV2(string path)
    {
        try
        {
            using var fs = File.OpenRead(path);
            byte[] head = new byte[Math.Min(512, fs.Length)];
            int read = fs.Read(head, 0, head.Length);
            string prefix = System.Text.Encoding.UTF8.GetString(head, 0, read);
            return prefix.Contains($"\"sourcesVersion\":{SourcesSchemaVersion}", StringComparison.Ordinal);
        }
        catch
        {
            return false;
        }
    }

    public static (int itemCount, int recipeCount, string primaryPath) ExportFullCatalog()
    {
        var sourcesByType = BuildItemSourcesIndex();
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

            if (!sourcesByType.TryGetValue(type, out var itemSources))
            {
                itemSources = new List<SourceRecord>();
                sourcesByType[type] = itemSources;
            }
            string summaryText = tooltipLines.Count > 0 ? string.Join("；", tooltipLines) : $"{modRaw} 物品（ID: {type}）";
            string damageClass = ClassifyDamageClass(item, summaryText);

            items.Add(new
            {
                id = itemId,
                type,
                name = item.Name,
                enName = item.ModItem?.Name ?? ItemID.Search.GetName(type),
                mod = modKey,
                modName = modRaw,
                category,
                damageClass,
                rarity = $"稀有度 {item.rare}",
                summary = summaryText,
                stats = stats.ToArray(),
                sources = itemSources
            });
        }

        // Export all active recipes (including balance-mod modified recipes and alternative recipes such as Gold/Platinum Crown!)
        var recipesByResult = new Dictionary<string, object>();
        var altCraftTextsByType = new Dictionary<int, List<string>>();
        for (int i = 0; i < Recipe.numRecipes; i++)
        {
            Recipe r = Main.recipe[i];
            if (r == null || r.createItem == null || r.createItem.IsAir)
                continue;
            if (!idByType.TryGetValue(r.createItem.type, out string? resId))
                continue;

            var stations = new List<string>();
            foreach (int tileId in r.requiredTile)
            {
                if (tileId < 0) continue;
                stations.Add(GetFriendlyTileName(tileId));
            }
            if (stations.Count == 0) stations.Add("徒手合成");
            string stationLabel = string.Join(" / ", stations.Distinct());

            var ingredients = new List<object>();
            var ingSummary = new List<string>();
            foreach (Item ing in r.requiredItem)
            {
                if (ing == null || ing.IsAir) continue;
                idByType.TryGetValue(ing.type, out string? ingId);
                string displayIng = ing.Name;
                foreach (int gid in r.acceptedGroups)
                {
                    if (RecipeGroup.recipeGroups.TryGetValue(gid, out RecipeGroup? grp)
                        && grp.ValidItems.Contains(ing.type))
                    {
                        string gName = grp.GetText();
                        if (!string.IsNullOrWhiteSpace(gName))
                        {
                            displayIng = $"{ing.Name}（{gName}）";
                        }
                        break;
                    }
                }
                ingredients.Add(new
                {
                    itemId = ingId,
                    name = ing.Name,
                    count = ing.stack
                });
                ingSummary.Add(ing.stack > 1 ? $"{displayIng} ×{ing.stack}" : displayIng);
            }

            if (!recipesByResult.ContainsKey(resId))
            {
                recipesByResult[resId] = new
                {
                    station = stationLabel,
                    ingredients
                };
            }
            else if (ingSummary.Count > 0)
            {
                // Preserve alternative recipes (e.g. Platinum Crown for Slime Crown!) in item sources
                if (!altCraftTextsByType.TryGetValue(r.createItem.type, out var altList))
                {
                    altList = new List<string>();
                    altCraftTextsByType[r.createItem.type] = altList;
                }
                string altText = $"备选配方：{string.Join(" + ", ingSummary)}（{stationLabel}）";
                if (altList.Count < 3 && !altList.Contains(altText))
                {
                    altList.Add(altText);
                }
            }
        }

        // Attach recorded alternative recipes directly onto item sources so multi-recipe items show every path!
        foreach (var kv in altCraftTextsByType)
        {
            if (!sourcesByType.TryGetValue(kv.Key, out var list))
            {
                list = new List<SourceRecord>();
                sourcesByType[kv.Key] = list;
            }
            foreach (string altText in kv.Value)
            {
                list.Insert(0, new SourceRecord { kind = "craft", text = altText });
            }
        }

        var payload = new
        {
            sourcesVersion = SourcesSchemaVersion,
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

    private static string ClassifyDamageClass(Item item, string summary)
    {
        if (item.damage > 0 && item.DamageType != null)
        {
            string dtName = item.DamageType.Name ?? "";
            if (dtName.Contains("Bard", StringComparison.OrdinalIgnoreCase) ||
                dtName.Contains("Symphonic", StringComparison.OrdinalIgnoreCase))
                return "bard";
            if (dtName.Contains("Healer", StringComparison.OrdinalIgnoreCase) ||
                dtName.Contains("Radiant", StringComparison.OrdinalIgnoreCase))
                return "healer";
            if (dtName.Contains("Rogue", StringComparison.OrdinalIgnoreCase) ||
                dtName.Contains("Throw", StringComparison.OrdinalIgnoreCase) ||
                item.CountsAsClass(DamageClass.Throwing))
                return "rogue";
            if (item.CountsAsClass(DamageClass.Summon) || item.CountsAsClass(DamageClass.SummonMeleeSpeed))
                return "summoner";
            if (item.CountsAsClass(DamageClass.Magic))
                return "mage";
            if (item.CountsAsClass(DamageClass.Ranged))
                return "ranged";
            if (item.CountsAsClass(DamageClass.Melee) || item.CountsAsClass(DamageClass.MeleeNoSpeed))
                return "melee";
        }

        // Armor, accessories & utility items: classify via Chinese tooltip class keywords
        if (summary.Contains("音波") || summary.Contains("灵感值") || summary.Contains("咒音增幅"))
            return "bard";
        if (summary.Contains("光辉伤害") || summary.Contains("治疗法术") || summary.Contains("灵魂精华"))
            return "healer";
        if (summary.Contains("盗贼伤害") || summary.Contains("潜伏") || summary.Contains("投掷伤害") || summary.Contains("技巧值"))
            return "rogue";
        if (summary.Contains("召唤伤害") || summary.Contains("仆从") || summary.Contains("哨兵") || summary.Contains("召唤标记"))
            return "summoner";
        if (summary.Contains("魔法伤害") || summary.Contains("魔力消耗") || summary.Contains("最大魔力"))
            return "mage";
        if (summary.Contains("远程伤害") || summary.Contains("消耗弹药") || summary.Contains("箭矢"))
            return "ranged";
        if (summary.Contains("近战伤害") || summary.Contains("近战攻击速度") || summary.Contains("真近战"))
            return "melee";
        return "";
    }

    /// <summary>
    /// Collects real acquisition sources for all Vanilla + modded items directly from tModLoader's
    /// drop database (Bosses, Enemies, Treasure Bags, Fishing Crates), NPC Shop database, Shimmer
    /// transmutation table, and ore/mineable tiles.
    /// </summary>
    private static Dictionary<int, List<SourceRecord>> BuildItemSourcesIndex()
    {
        var bossDrops = new Dictionary<int, Dictionary<string, float>>();
        var enemyDrops = new Dictionary<int, Dictionary<string, float>>();
        var bagDrops = new Dictionary<int, Dictionary<string, float>>();
        var shopSources = new Dictionary<int, List<string>>();
        var shimmerSources = new Dictionary<int, List<string>>();
        var mineSources = new Dictionary<int, string>();

        // 1. Boss & Enemy Drops from Main.ItemDropsDB
        if (Main.ItemDropsDB != null)
        {
            foreach (var kv in ContentSamples.NpcsByNetId)
            {
                int netId = kv.Key;
                NPC npc = kv.Value;
                if (npc == null) continue;

                string npcName = !string.IsNullOrWhiteSpace(npc.TypeName)
                    ? npc.TypeName
                    : Lang.GetNPCNameValue(netId);
                if (string.IsNullOrWhiteSpace(npcName)) continue;

                bool isBoss = npc.boss || npc.GetBossHeadTextureIndex() >= 0;
                List<IItemDropRule> rules;
                try
                {
                    rules = Main.ItemDropsDB.GetRulesForNPCID(netId, includeGlobalDrops: false);
                }
                catch
                {
                    continue;
                }
                if (rules == null || rules.Count == 0) continue;

                var dropInfos = new List<DropRateInfo>();
                var feed = new DropRateInfoChainFeed(1f);
                foreach (var rule in rules)
                {
                    try { rule.ReportDroprates(dropInfos, feed); } catch { }
                }

                var targetMap = isBoss ? bossDrops : enemyDrops;
                foreach (var info in dropInfos)
                {
                    if (info.itemId <= 0) continue;
                    if (!targetMap.TryGetValue(info.itemId, out var map))
                    {
                        map = new Dictionary<string, float>(StringComparer.Ordinal);
                        targetMap[info.itemId] = map;
                    }
                    float rate = Math.Clamp(info.dropRate, 0f, 1f);
                    if (!map.TryGetValue(npcName, out float prev) || rate > prev)
                        map[npcName] = rate;
                }
            }

            // 2. Boss Treasure Bags, Crates, Lockboxes & Goodie Bags
            foreach (var kv in ContentSamples.ItemsByType)
            {
                int bagType = kv.Key;
                Item bag = kv.Value;
                if (bagType <= 0 || bag == null || string.IsNullOrWhiteSpace(bag.Name)) continue;

                List<IItemDropRule> rules;
                try
                {
                    rules = Main.ItemDropsDB.GetRulesForItemID(bagType);
                }
                catch
                {
                    continue;
                }
                if (rules == null || rules.Count == 0) continue;

                var dropInfos = new List<DropRateInfo>();
                var feed = new DropRateInfoChainFeed(1f);
                foreach (var rule in rules)
                {
                    try { rule.ReportDroprates(dropInfos, feed); } catch { }
                }

                foreach (var info in dropInfos)
                {
                    if (info.itemId <= 0) continue;
                    if (!bagDrops.TryGetValue(info.itemId, out var map))
                    {
                        map = new Dictionary<string, float>(StringComparer.Ordinal);
                        bagDrops[info.itemId] = map;
                    }
                    float rate = Math.Clamp(info.dropRate, 0f, 1f);
                    if (!map.TryGetValue(bag.Name, out float prev) || rate > prev)
                        map[bag.Name] = rate;
                }
            }
        }

        // 3. Town NPC Shops from NPCShopDatabase.AllShops
        try
        {
            foreach (var shop in NPCShopDatabase.AllShops)
            {
                if (shop == null) continue;
                string npcName = Lang.GetNPCNameValue(shop.NpcType);
                if (string.IsNullOrWhiteSpace(npcName)) continue;

                foreach (var entry in shop.ActiveEntries)
                {
                    Item? item = entry?.Item;
                    if (item == null || item.IsAir || item.type <= ItemID.None) continue;

                    int price = item.shopCustomPrice ?? item.value;
                    string priceLabel = price > 0 ? $"（{FormatCoinPrice(price)}）" : "";
                    string text = $"{npcName}出售{priceLabel}";
                    if (!shopSources.TryGetValue(item.type, out var list))
                    {
                        list = new List<string>();
                        shopSources[item.type] = list;
                    }
                    if (!list.Contains(text))
                        list.Add(text);
                }
            }
        }
        catch
        {
            // Ignore shop enumeration edge cases
        }

        // 4. Shimmer Transmutations (ItemID.Sets.ShimmerTransformToItem)
        try
        {
            int[] shimmer = ItemID.Sets.ShimmerTransformToItem;
            for (int srcType = 1; srcType < shimmer.Length; srcType++)
            {
                int dstType = shimmer[srcType];
                if (dstType <= 0) continue;
                string srcName = Lang.GetItemNameValue(srcType);
                if (string.IsNullOrWhiteSpace(srcName)) continue;
                if (!shimmerSources.TryGetValue(dstType, out var list))
                {
                    list = new List<string>();
                    shimmerSources[dstType] = list;
                }
                string label = $"投入「{srcName}」微光转化";
                if (!list.Contains(label))
                    list.Add(label);
            }
        }
        catch
        {
            // Ignore shimmer table edge cases
        }

        // 5. World Mineable Ores & Gems
        foreach (var kv in ContentSamples.ItemsByType)
        {
            int type = kv.Key;
            Item item = kv.Value;
            if (type <= 0 || item == null) continue;
            if (item.createTile >= TileID.Dirt && item.createTile < TileID.Sets.Ore.Length && TileID.Sets.Ore[item.createTile])
            {
                mineSources[type] = "挖掘世界矿脉获得（可在「矿脉占卜」查看分布）";
            }
        }

        // Assemble prioritized compact SourceRecord lists per item type
        var result = new Dictionary<int, List<SourceRecord>>();
        foreach (var kv in ContentSamples.ItemsByType)
        {
            int type = kv.Key;
            if (type <= 0) continue;

            var list = new List<SourceRecord>();

            if (bossDrops.TryGetValue(type, out var bMap) && bMap.Count > 0)
            {
                var ordered = bMap.OrderByDescending(x => x.Value).ThenBy(x => x.Key).ToList();
                string joined = string.Join(" · ", ordered.Take(4).Select(x => $"{x.Key}（{FormatDropRate(x.Value)}）"));
                if (ordered.Count > 4) joined += $" 等 {ordered.Count} 个 Boss";
                list.Add(new SourceRecord { kind = "boss", text = joined });
            }

            if (bagDrops.TryGetValue(type, out var gMap) && gMap.Count > 0)
            {
                var ordered = gMap.OrderByDescending(x => x.Value).ThenBy(x => x.Key).ToList();
                string joined = string.Join(" · ", ordered.Take(3).Select(x => $"开启「{x.Key}」（{FormatDropRate(x.Value)}）"));
                if (ordered.Count > 3) joined += $" 等 {ordered.Count} 种匣/袋";
                list.Add(new SourceRecord { kind = "bag", text = joined });
            }

            if (shopSources.TryGetValue(type, out var sList) && sList.Count > 0)
            {
                list.Add(new SourceRecord { kind = "shop", text = string.Join(" · ", sList.Take(3)) });
            }

            if (shimmerSources.TryGetValue(type, out var shList) && shList.Count > 0)
            {
                list.Add(new SourceRecord { kind = "shimmer", text = string.Join(" · ", shList.Take(2)) });
            }

            if (enemyDrops.TryGetValue(type, out var eMap) && eMap.Count > 0)
            {
                var ordered = eMap.OrderByDescending(x => x.Value).ThenBy(x => x.Key).ToList();
                string joined = string.Join(" · ", ordered.Take(5).Select(x => $"{x.Key}（{FormatDropRate(x.Value)}）"));
                if (ordered.Count > 5) joined += $" 等 {ordered.Count} 种敌怪";
                list.Add(new SourceRecord { kind = "drop", text = joined });
            }

            if (mineSources.TryGetValue(type, out var mText))
            {
                list.Add(new SourceRecord { kind = "mine", text = mText });
            }

            if (list.Count > 0)
            {
                result[type] = list;
            }
        }

        return result;
    }

    private static string FormatDropRate(float rate)
    {
        float pct = rate * 100f;
        if (pct >= 99.95f) return "100%";
        if (pct >= 10f) return $"{pct:0.#}%";
        if (pct >= 1f) return $"{pct:0.##}%";
        if (pct >= 0.01f) return $"{pct:0.##}%";
        return "<0.01%";
    }

    private static string FormatCoinPrice(int copper)
    {
        int plat = copper / 1_000_000;
        int gold = (copper / 10_000) % 100;
        int silver = (copper / 100) % 100;
        int cop = copper % 100;
        var parts = new List<string>(3);
        if (plat > 0) parts.Add($"{plat} 铂");
        if (gold > 0) parts.Add($"{gold} 金");
        if (silver > 0 && plat == 0) parts.Add($"{silver} 银");
        if (cop > 0 && plat == 0 && gold == 0) parts.Add($"{cop} 铜");
        return parts.Count > 0 ? string.Join(" ", parts) : "免费";
    }
}
