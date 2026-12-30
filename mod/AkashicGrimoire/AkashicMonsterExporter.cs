#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text.Json;
using Terraria;
using Terraria.GameContent;
using Terraria.GameContent.Bestiary;
using Terraria.GameContent.ItemDropRules;
using Terraria.GameContent.Personalities;
using Terraria.ID;
using Terraria.Localization;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>把怪物的图鉴描述、属性、出没环境和完整掉落，城镇 NPC 的喜好和售货，以及装了哪些模组写成 monsters.json，原版和模组一视同仁。</summary>
internal static class AkashicMonsterExporter
{
    private const int Version = 3;

    private sealed record Drop(int item, float rate, int min, int max, string condition, bool some);

    private sealed class Variant
    {
        public required int NetId { get; init; }
        public required NPC Npc { get; init; }
        public required BestiaryEntry Entry { get; init; }
        public required List<DropRateInfo> Drops { get; init; }
        public bool Listed => Entry.Info.Count > 0;
    }

    internal static string FilePath => Path.Combine(AkashicBridge.GetResourceRootDir(), "data", "monsters.json");

    /// <summary>换了模组、模组版本或语言，资料就过期了。</summary>
    private static string Signature => $"{Version}|{Language.ActiveCulture.Name}|"
        // 自己更新了资料照样能用，但要占一个位置：图标是按次序取的
        + string.Join(',', ModLoader.Mods.Select(mod => mod.Name == nameof(AkashicGrimoire) ? mod.Name : $"{mod.Name}@{mod.Version}"));

    internal static bool IsCurrent()
    {
        if (!File.Exists(FilePath)) return false;
        try
        {
            using var reader = new StreamReader(FilePath);
            var head = new char[JsonSerializer.Serialize(Signature).Length + 13];
            int read = reader.ReadBlock(head);
            return new string(head, 0, read) == $"{{\"signature\":{JsonSerializer.Serialize(Signature)}";
        }
        catch (IOException)
        {
            return false;
        }
    }

    internal static int Export()
    {
        var groups = new Dictionary<(string Mod, string Name), List<Variant>>();
        foreach (var (netId, npc) in ContentSamples.NpcsByNetId.OrderBy(pair => pair.Key <= 0).ThenBy(pair => Math.Abs(pair.Key)))
        {
            if (npc == null || netId == 0 || npc.townNPC || NPCID.Sets.ActsLikeTownNPC[npc.type] || NPCID.Sets.CountsAsCritter[npc.type]) continue;
            string name = npc.TypeName;
            if (string.IsNullOrWhiteSpace(name)) continue;

            // 找不到时返回的是同一个空条目，要另存一份
            var entry = Main.BestiaryDB.FindEntryByNPCID(netId);
            if (entry.Info.Count == 0) entry = new BestiaryEntry();
            var drops = DropsOf(netId);
            if (entry.Info.Count == 0 && drops.Count == 0) continue;

            var key = (npc.ModNPC?.Mod.Name ?? "Vanilla", name.Trim());
            if (!groups.TryGetValue(key, out var list)) groups[key] = list = new List<Variant>();
            list.Add(new Variant { NetId = netId, Npc = npc, Entry = entry, Drops = drops });
        }

        var monsters = groups.Select(pair => Describe(pair.Key.Mod, pair.Key.Name, pair.Value)).ToArray();
        string path = FilePath;
        Directory.CreateDirectory(Path.GetDirectoryName(path)!);
        File.WriteAllText(path, JsonSerializer.Serialize(new { signature = Signature, monsters, towns = Towns(), mods = Mods() }));
        return monsters.Length;
    }

    private static object Describe(string mod, string name, List<Variant> variants)
    {
        // 图鉴里有的那只最能代表它，其余是大小、装束不同的变种或身体部件
        var main = variants.Find(variant => variant.Listed && Flavor(variant.Entry) != null) ?? variants.Find(variant => variant.Listed) ?? variants[0];
        var npc = main.Npc;
        var kin = main.Listed ? variants.Where(variant => variant.Listed).ToList() : variants;
        return new
        {
            id = npc.ModNPC != null ? $"{mod}:{npc.ModNPC.Name}" : $"Vanilla:{main.NetId}",
            type = npc.type,
            name,
            enName = npc.ModNPC?.Name ?? NPCID.Search.GetName(main.NetId),
            mod,
            boss = variants.Any(variant => variant.Npc.boss || variant.Npc.GetBossHeadTextureIndex() >= 0 || NPCID.Sets.ShouldBeCountedAsBoss[variant.Npc.type]),
            bossId = variants.Select(variant => AkashicPortraits.Entry(variant.Npc).Boss).FirstOrDefault(id => id != null),
            rare = npc.rarity > 0,
            life = Range(kin, variant => variant.lifeMax),
            damage = Range(kin, variant => variant.damage),
            defense = Range(kin, variant => variant.defense),
            // knockBackResist 是承受击退的比例，1 为完全承受
            knockback = (int)Math.Round((1 - Math.Clamp(npc.knockBackResist, 0, 1)) * 100),
            coins = npc.value >= 1 ? AkashicDataExporter.FormatCoinPrice((int)npc.value) : "",
            text = Flavor(main.Entry) ?? "",
            places = kin.SelectMany(variant => Places(variant.Entry)).Distinct().ToArray(),
            variants = kin.Count,
            drops = Merge(variants, kin.Count),
        };
    }

    private static int[] Range(List<Variant> variants, Func<NPC, int> value)
    {
        int low = variants.Min(variant => value(variant.Npc)), high = variants.Max(variant => value(variant.Npc));
        return low == high ? new[] { low } : new[] { low, high };
    }

    private static readonly FieldInfo? FlavorKey =
        typeof(FlavorTextBestiaryInfoElement).GetField("_key", BindingFlags.Instance | BindingFlags.NonPublic);

    private static string? Flavor(BestiaryEntry entry)
    {
        foreach (var element in entry.Info.OfType<FlavorTextBestiaryInfoElement>())
        {
            if (FlavorKey?.GetValue(element) is not string key) continue;
            string text = Language.GetTextValue(key).Trim();
            // 没有译文时拿到的就是键名本身
            if (text.Length > 0 && !(text == key && !text.Contains(' ') && text.Contains('.'))) return text;
        }
        return null;
    }

    private static IEnumerable<string> Places(BestiaryEntry entry)
    {
        foreach (var element in entry.Info)
        {
            string? key = element switch
            {
                FilterProviderInfoElement place => place.GetDisplayNameKey(),
                ModBiomeBestiaryInfoElement biome => biome.GetDisplayNameKey(),
                _ => null,
            };
            if (string.IsNullOrEmpty(key)) continue;
            string name = Language.GetTextValue(key);
            if (!string.IsNullOrWhiteSpace(name) && name != "???") yield return name;
        }
    }

    private static List<DropRateInfo> DropsOf(int netId)
    {
        var infos = new List<DropRateInfo>();
        foreach (var rule in Main.ItemDropsDB.GetRulesForNPCID(netId, includeGlobalDrops: false))
        {
            // 个别模组的规则在标题界面取概率会出错，跳过那一条就好
            try { rule.ReportDroprates(infos, new DropRateInfoChainFeed(1f)); } catch { }
        }
        infos.RemoveAll(info => info.itemId <= 0 || info.dropRate <= 0 || info.conditions?.Any(condition => !Shown(condition)) == true);
        return infos;
    }

    private static bool Shown(IItemDropRuleCondition condition)
    {
        try { return condition.CanShowItemDropInUI(); } catch { return true; }
    }

    private static string ConditionText(DropRateInfo info)
    {
        var parts = new List<string>();
        foreach (var condition in info.conditions ?? new List<IItemDropRuleCondition>())
        {
            string? text = null;
            try { text = condition.GetConditionDescription(); } catch { }
            if (!string.IsNullOrWhiteSpace(text) && !parts.Contains(text.Trim())) parts.Add(text.Trim());
        }
        return string.Join("，", parts);
    }

    /// <summary>同一物品、同一条件合成一行，概率取最高的；只有部分变种会掉的另外注明。</summary>
    private static Drop[] Merge(List<Variant> variants, int kin) => variants
        .SelectMany(variant => variant.Drops.Select(info => (variant.NetId, Info: info, Condition: ConditionText(info))))
        .GroupBy(entry => (entry.Info.itemId, entry.Condition))
        .Select(group =>
        {
            var best = group.MaxBy(entry => entry.Info.dropRate).Info;
            return new Drop(best.itemId, Math.Clamp(best.dropRate, 0, 1), best.stackMin, best.stackMax, group.Key.Condition,
                group.Select(entry => entry.NetId).Distinct().Count() < kin);
        })
        .OrderByDescending(drop => drop.rate)
        .ThenBy(drop => drop.item)
        .ToArray();

    // ---------- 城镇 NPC ----------

    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_database")]
    private static extern ref PersonalityDatabase DatabaseOf(ShopHelper helper);

    private sealed record Goods(int item, string price, string condition);

    /// <summary>会搬来住的和会做买卖的 NPC，装了哪个模组就有哪个模组的。</summary>
    private static object[] Mods() => ModLoader.Mods.Select(mod => new
    {
        id = mod.Name,
        name = AkashicDataExporter.PlainText(mod.DisplayNameClean).Trim(),
        version = mod.Version.ToString(),
        about = About(mod)
    }).ToArray<object>();

    private const int AboutLength = 700;

    /// <summary>模组作者写的介绍，太长只留开头。tModLoader 自己和读不出来的留空。</summary>
    private static string About(Mod mod)
    {
        try
        {
            if (!mod.FileExists("Info")) return "";
            var properties = typeof(Mod).Assembly.GetType("Terraria.ModLoader.Core.BuildProperties");
            var read = properties?.GetMethod("ReadFromStream", BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public);
            var description = properties?.GetField("description", BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public);
            using var info = new MemoryStream(mod.GetFileBytes("Info"));
            if (description?.GetValue(read?.Invoke(null, new object[] { info })) is not string text) return "";
            var lines = AkashicDataExporter.PlainText(text).Trim('\uFEFF').Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
            string about = string.Join('\n', lines);
            return about.Length <= AboutLength ? about : about[..AboutLength].TrimEnd() + "…";
        }
        catch (Exception error)
        {
            AkashicLog.Info($"读不出 {mod.Name} 的介绍：{(error.InnerException ?? error).Message}");
            return "";
        }
    }

    private static object[] Towns()
    {
        var shops = NPCShopDatabase.AllShops.Where(shop => shop != null).ToLookup(shop => shop.NpcType);
        var towns = new List<object>();
        foreach (var (netId, npc) in ContentSamples.NpcsByNetId.OrderBy(pair => pair.Key))
        {
            if (netId <= 0 || npc == null || !npc.townNPC && !NPCID.Sets.ActsLikeTownNPC[npc.type]) continue;
            if (NPCID.Sets.IsTownPet[npc.type] || string.IsNullOrWhiteSpace(npc.TypeName)) continue;
            var traits = DatabaseOf(Main.ShopHelper).TryGetProfileByNPCID(npc.type, out var profile) ? profile.ShopModifiers : new List<IShopPersonalityTrait>();
            var goods = shops[npc.type].SelectMany(GoodsOf).Distinct().ToArray();
            string? known = AkashicPortraits.Entry(npc).Town;
            // 被绑着的、还没救出来的那种，既不做买卖也没有喜好
            if (known == null && goods.Length == 0 && traits.Count == 0) continue;

            string[] Neighbors(AffectionLevel level) => traits.OfType<NPCPreferenceTrait>().Where(trait => trait.Level == level)
                .Select(trait => TownName(trait.NpcId)).Distinct().ToArray();
            string[] Homes(params AffectionLevel[] levels) => traits.OfType<BiomePreferenceListTrait>().SelectMany(list => list.Preferences)
                .Where(one => levels.Contains(one.Affection)).Select(one => ShopHelper.BiomeNameByKey(one.Biome.NameKey)).Distinct().ToArray();
            towns.Add(new
            {
                type = npc.type,
                name = known ?? npc.TypeName.Trim(),
                mod = npc.ModNPC?.Mod.Name ?? "Vanilla",
                arrive = Arrival(npc),
                head = NPC.TypeToDefaultHeadIndex(npc.type) > 0,
                love = Neighbors(AffectionLevel.Love),
                like = Neighbors(AffectionLevel.Like),
                dislike = Neighbors(AffectionLevel.Dislike),
                hate = Neighbors(AffectionLevel.Hate),
                biomes = Homes(AffectionLevel.Love, AffectionLevel.Like),
                avoid = Homes(AffectionLevel.Dislike, AffectionLevel.Hate),
                goods,
            });
        }
        return towns.ToArray();
    }

    /// <summary>模组给别的模组准备的入住条件，大多数带 NPC 的模组都写了。</summary>
    private static string Arrival(NPC npc)
    {
        if (npc.ModNPC is not { } mod) return "";
        string key = mod.GetLocalizationKey("Census.SpawnCondition");
        return Language.Exists(key) ? AkashicDataExporter.PlainText(Language.GetTextValue(key)).Trim() : "";
    }

    /// <summary>书里已有的 NPC 用书里的名字，别处才对得上。</summary>
    private static string TownName(int type) =>
        ContentSamples.NpcsByNetId.TryGetValue(type, out var npc) && AkashicPortraits.Entry(npc).Town is { } known ? known : Lang.GetNPCNameValue(type);

    private static IEnumerable<Goods> GoodsOf(AbstractNPCShop shop)
    {
        foreach (var entry in shop.ActiveEntries)
        {
            if (entry?.Item is not { IsAir: false } item) continue;
            var conditions = entry.Conditions.Select(condition => condition.Description.Value.Trim()).Where(text => text.Length > 0).Distinct();
            int price = item.shopCustomPrice ?? item.value;
            // 用专门的货币买的，标价不是钱
            string label = item.shopSpecialCurrency >= 0 || price <= 0 ? "" : AkashicDataExporter.FormatCoinPrice(price);
            yield return new Goods(item.type, label, string.Join("，", conditions));
        }
    }
}
