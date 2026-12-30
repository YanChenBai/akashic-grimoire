#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.Xna.Framework;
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
        Ensure();
    }

    /// <summary>
    /// 单人读地图时、联机收到世界信息后都会来到这里，离进入世界还有几秒到几十秒，正好把书准备好。
    /// 资料还要重新导出时不能先开引擎，它只读一次文件；那时等进了世界再说。
    /// </summary>
    public override void OnWorldLoad()
    {
        if (!Main.dedServ && AkashicMonsterExporter.IsCurrent() && AkashicDataExporter.IsCurrent(CatalogPath)) AkashicBridge.PrewarmAsync();
    }

    private static string CatalogPath => Path.Combine(AkashicBridge.GetResourceRootDir(), "data", "catalog.json");

    /// <summary>资料缺了或过期就导出。两份各自处理，一份出错不耽误另一份。返回出错的原因。</summary>
    internal static string? Ensure()
    {
        // 换了模组，物品编号会跟着变，物品和怪物要一起重新导出才对得上
        bool stale = !AkashicMonsterExporter.IsCurrent();
        string? error = null;
        if (stale || !AkashicDataExporter.IsCurrent(CatalogPath))
            Try("物品", () => AkashicDataExporter.ExportFullCatalog().itemCount);
        if (stale) Try("怪物", AkashicMonsterExporter.Export);
        AkashicChanges.Settle();
        return error;

        void Try(string kind, Func<int> export)
        {
            long start = AkashicLog.Start();
            try
            {
                int count = export();
                AkashicLog.Info($"导出 {count} 种{kind}的资料，用了 {System.Diagnostics.Stopwatch.GetElapsedTime(start).TotalMilliseconds:F0} ms");
            }
            catch (Exception ex)
            {
                AkashicLog.Error($"{kind}资料导出失败", ex);
                error = $"{kind}资料导出失败：{ex.Message}";
            }
        }
    }
}

public class AkashicExportCommand : ModCommand
{
    public override string Command => "akashicexport";
    public override CommandType Type => CommandType.Chat;
    public override string Description => "导出当前已加载的所有原版与 Mod 物品、合成配方和怪物资料到阿卡西魔典图鉴库";

    public override void Action(CommandCaller caller, string input, string[] args)
    {
        try
        {
            var (itemCount, recipeCount, outPath) = AkashicDataExporter.ExportFullCatalog();
            int monsterCount = AkashicMonsterExporter.Export();
            caller.Reply($"[阿卡西魔典] 全量导出成功！共 {itemCount} 件物品、{recipeCount} 条配方、{monsterCount} 种怪物 -> {outPath}", new Color(120, 255, 160));
        }
        catch (Exception ex)
        {
            AkashicLog.Warn("魔典数据导出失败", ex);
            caller.Reply($"[阿卡西魔典] 导出失败: {ex.Message}", new Color(255, 100, 100));
        }
    }
}

public static class AkashicDataExporter
{
    private const int SourcesSchemaVersion = 8;

    /// <summary>魔典版本、导出格式和游戏配方，任何一样变了，导出过的图鉴就作废。</summary>
    private static string Stamp => $"{ModContent.GetInstance<AkashicGrimoire>().Version}-{SourcesSchemaVersion}-{AkashicRecipes.Fingerprint}";

    private sealed class SourceRecord
    {
        public required string kind { get; init; }
        public required string text { get; init; }
    }

    public static bool IsCurrent(string path)
    {
        if (!File.Exists(path)) return false;
        try
        {
            using var fs = File.OpenRead(path);
            byte[] head = new byte[Math.Min(512, fs.Length)];
            int read = fs.Read(head, 0, head.Length);
            string prefix = System.Text.Encoding.UTF8.GetString(head, 0, read);
            return prefix.StartsWith($"{{\"stamp\":\"{Stamp}\"", StringComparison.Ordinal);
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
        var changes = AkashicChanges.Collect();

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
            string summaryText = tooltipLines.Count > 0 ? PlainText(string.Join("；", tooltipLines)) : $"{modRaw} 物品（ID: {type}）";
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
                sources = itemSources,
                changes = changes.GetValueOrDefault(type)
            });
        }

        // Export all active recipes (including balance-mod modified recipes and alternative recipes such as Gold/Platinum Crown!)
        var recipesByResult = new Dictionary<string, object>();
        var altCraftTextsByType = new Dictionary<int, List<string>>();
        var choices = AkashicRecipes.Choose();
        foreach (Recipe r in choices.Values.SelectMany(choice => choice.Recipes))
        {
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
            string conditions = string.Join("、", r.Conditions.Select(condition => condition.Description.Value).Where(text => !string.IsNullOrWhiteSpace(text)).Distinct());
            if (conditions != "") stationLabel += $"（{conditions}）";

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
                    ingredients,
                    convert = choices[r.createItem.type].Convert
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
            stamp = Stamp,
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

        string hostData = Path.Combine(AkashicBridge.GetResourceRootDir(), "data");
        Directory.CreateDirectory(hostData);
        string primaryPath = Path.Combine(hostData, "catalog.json");
        File.WriteAllText(primaryPath, json);

        return (items.Count, recipesByResult.Count, primaryPath);
    }

    internal static string GetFriendlyTileName(int tileId)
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
            _ when PlacingItem.Value.TryGetValue(tileId, out string? itemName) => itemName,
            _ => TileID.Search.TryGetName(tileId, out string? tn) && !string.IsNullOrWhiteSpace(tn)
                ? tn
                : $"制作站#{tileId}"
        };
    }

    /// <summary>模组制作站只有内部名，用放置它的物品名代替。</summary>
    private static readonly Lazy<Dictionary<int, string>> PlacingItem = new(() =>
    {
        var names = new Dictionary<int, string>();
        for (int type = 1; type < ItemLoader.ItemCount; type++)
            if (ContentSamples.ItemsByType.TryGetValue(type, out var item) && item.createTile >= 0 && !string.IsNullOrWhiteSpace(item.Name))
                names.TryAdd(item.createTile, item.Name);
        return names;
    });

    internal static string ClassifyItem(Item item)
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

    private static readonly Regex IconTag = new(@"\[i[^\]:]*:([^\]]+)\]", RegexOptions.Compiled);
    private static readonly Regex TextTag = new(@"\[[cC]\w*/[^:\]]+:([^\]]*)\]", RegexOptions.Compiled);
    private static readonly Regex BuffTag = new(@"\[\w*buff\w*:([^\]]+)\]", RegexOptions.Compiled);
    private static readonly Regex KeyTag = new(@"\s*\[KEY\]\s*键", RegexOptions.Compiled);

    /// <summary>去掉聊天框才认识的颜色标记，物品图标和状态图标换成名字。</summary>
    internal static string PlainText(string text)
    {
        if (!text.Contains('[')) return text;
        text = IconTag.Replace(text, tag =>
        {
            string name = tag.Groups[1].Value;
            int type = int.TryParse(name, out int number) || ItemID.Search.TryGetId(name, out number) ? number : 0;
            return type > 0 && type < ItemLoader.ItemCount ? $"「{Lang.GetItemNameValue(type)}」" : "";
        });
        text = BuffTag.Replace(text, tag =>
        {
            string name = tag.Groups[1].Value;
            return int.TryParse(name, out int buff) || BuffID.Search.TryGetId(name, out buff) ? $"「{Lang.GetBuffName(buff)}」" : name[(name.IndexOf('/') + 1)..];
        });
        return KeyTag.Replace(TextTag.Replace(text, "$1"), "快捷键");
    }

    internal static string FormatCoinPrice(int copper)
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
