#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Runtime.CompilerServices;
using Terraria;
using Terraria.ID;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>
/// 找出装着的模组互相改了什么：谁改了配方，谁改了物品的数值。
/// 不认具体的模组，全靠前后对比，所以换了模组或模组更新后仍然是对的。
/// </summary>
internal static class AkashicChanges
{
    /// <summary>一个模组对一件物品做的改动，每行一条。</summary>
    internal sealed record Note(string mod, string[] lines);

    private const string Vanilla = "Vanilla";
    /// <summary>同一个模组给同一件物品加了很多配方时，只列前几条。</summary>
    private const int MostRecipes = 3;

    // ---------- 配方 ----------

    private sealed record Shot(bool Off, int Result, int Count, (int Type, int Count)[] Parts, int[] Tiles, string[] Conditions);

    private static readonly Dictionary<Recipe, Shot> Recipes = new(ReferenceEqualityComparer.Instance);
    private static readonly List<(string Mod, string Author, Shot Before, Shot After)> Edits = new();
    private static List<(int Type, string Mod, string Line)>? _recipeNotes;

    /// <summary>
    /// 游戏让模组一个个地改配方，每个模组改完就看一遍哪些变了。
    /// 第一轮里模组的物品还会在这个方法之后接着改，所以要等下一个模组开始时才能看上一个。
    /// </summary>
    internal static void Watch()
    {
        string? previous = null;
        foreach (string step in new[] { "AddRecipes", "PostAddRecipes" })
        {
            var method = typeof(SystemLoader).GetMethod(step, BindingFlags.Static | BindingFlags.NonPublic, new[] { typeof(Mod) });
            if (method == null)
            {
                AkashicLog.Warn($"这个版本的游戏里没有 {step}，图鉴里看不到配方改动");
                continue;
            }
            bool first = step == "AddRecipes";
            MonoModHooks.Add(method, (Action<Mod> run, Mod mod) =>
            {
                if (previous != null) Look(previous);
                previous = first ? mod.Name : null;
                run(mod);
                if (!first) Look(mod.Name);
            });
        }
    }

    private static void Look(string mod)
    {
        for (int i = 0; i < Recipe.numRecipes; i++)
        {
            var recipe = Main.recipe[i];
            if (recipe?.createItem == null || recipe.createItem.IsAir) continue;
            if (Recipes.TryGetValue(recipe, out var before))
            {
                if (Same(before, recipe)) continue;
                Edits.Add((mod, recipe.Mod?.Name ?? Vanilla, before, Take(recipe)));
            }
            Recipes[recipe] = Take(recipe);
        }
    }

    private static Shot Take(Recipe recipe) => new(recipe.Disabled, recipe.createItem.type, recipe.createItem.stack,
        recipe.requiredItem.Select(item => (item.type, item.stack)).ToArray(), recipe.requiredTile.ToArray(),
        recipe.Conditions.Select(condition => condition.Description.Key).ToArray());

    private static bool Same(Shot shot, Recipe recipe)
    {
        if (shot.Off != recipe.Disabled || shot.Result != recipe.createItem.type || shot.Count != recipe.createItem.stack
            || shot.Parts.Length != recipe.requiredItem.Count || shot.Tiles.Length != recipe.requiredTile.Count
            || shot.Conditions.Length != recipe.Conditions.Count) return false;
        for (int i = 0; i < shot.Parts.Length; i++)
            if (shot.Parts[i] != (recipe.requiredItem[i].type, recipe.requiredItem[i].stack)) return false;
        for (int i = 0; i < shot.Tiles.Length; i++)
            if (shot.Tiles[i] != recipe.requiredTile[i]) return false;
        for (int i = 0; i < shot.Conditions.Length; i++)
            if (shot.Conditions[i] != recipe.Conditions[i].Description.Key) return false;
        return true;
    }

    private static void AddRecipes(Action<int, string, string> add)
    {
        foreach (var (mod, author, before, after) in Edits)
        {
            // 模组改自己加的配方，只是它加配方的方式
            if (mod == author) continue;
            foreach (string line in Differences(before, after)) add(after.Result, mod, line);
        }

        var extra = new Dictionary<(int, string), int>();
        foreach (var (recipe, shot) in Recipes)
        {
            string author = recipe.Mod?.Name ?? Vanilla;
            if (author == Vanilla || recipe.Disabled || author == OwnerOf(shot.Result)) continue;
            int count = extra[(shot.Result, author)] = extra.GetValueOrDefault((shot.Result, author)) + 1;
            if (count <= MostRecipes) add(shot.Result, author, Fresh + Whole(shot));
            else if (count == MostRecipes + 1) add(shot.Result, author, "还有更多新增配方，见获取来源");
        }
    }

    private static IEnumerable<string> Differences(Shot before, Shot after)
    {
        if (after.Off && !before.Off)
        {
            yield return Dropped + Whole(before);
            yield break;
        }
        if (after.Off) yield break;
        if (before.Off) yield return "恢复配方：" + Whole(after);

        var old = Totals(before.Parts);
        var now = Totals(after.Parts);
        var gone = old.Where(part => !now.ContainsKey(part.Key)).Select(part => (part.Key, part.Value)).ToArray();
        var come = now.Where(part => !old.ContainsKey(part.Key)).Select(part => (part.Key, part.Value)).ToArray();
        if (gone.Length > 0) yield return $"配方去掉：{Ingredients(gone)}";
        if (come.Length > 0) yield return $"配方加入：{Ingredients(come)}";
        foreach (var (type, count) in now)
            if (old.TryGetValue(type, out int was) && was != count) yield return $"配方用量：{Lang.GetItemNameValue(type)} {was} → {count}";
        if (!before.Tiles.ToHashSet().SetEquals(after.Tiles)) yield return $"制作站：{Stations(before.Tiles)} → {Stations(after.Tiles)}";
        if (before.Count != after.Count) yield return $"一次做出：{before.Count} → {after.Count}";
        if (!before.Conditions.SequenceEqual(after.Conditions)) yield return $"合成条件：{Conditions(before.Conditions)} → {Conditions(after.Conditions)}";
    }

    private static Dictionary<int, int> Totals((int Type, int Count)[] parts) =>
        parts.GroupBy(part => part.Type).ToDictionary(group => group.Key, group => group.Sum(part => part.Count));

    private static string Ingredients((int Type, int Count)[] parts) => parts.Length == 0 ? "不用材料"
        : string.Join("、", parts.Select(part => Lang.GetItemNameValue(part.Type) + (part.Count > 1 ? $" ×{part.Count}" : "")));

    private const string Dropped = "停用配方：";
    private const string Fresh = "新增配方：";

    private static string Whole(Shot shot) =>
        $"{Ingredients(shot.Parts)}（{Stations(shot.Tiles)}{(shot.Conditions.Length > 0 ? "，" + Conditions(shot.Conditions) : "")}）";

    private static string Stations(int[] tiles) =>
        tiles.Length == 0 ? "徒手" : string.Join("、", tiles.Select(AkashicDataExporter.GetFriendlyTileName).Distinct());

    private static string Conditions(string[] keys) =>
        keys.Length == 0 ? "没有" : string.Join("、", keys.Select(key => Terraria.Localization.Language.GetTextValue(key)));

    // ---------- 数值 ----------

    private sealed record Stat(string Label, Func<Item, float> Read, string Unit = "");

    private static readonly Stat[] Stats =
    {
        new("伤害", item => item.damage),
        new("防御", item => item.defense),
        new("暴击率", item => item.crit, "%"),
        new("使用时间", item => item.useAnimation, " 帧"),
        new("击退", item => item.knockBack),
        new("弹速", item => item.shootSpeed),
        new("护甲穿透", item => item.ArmorPenetration),
        new("魔力消耗", item => item.mana),
        new("回复生命", item => item.healLife),
        new("回复魔力", item => item.healMana),
        new("镐力", item => item.pick, "%"),
        new("斧力", item => item.axe * 5, "%"),
        new("锤力", item => item.hammer, "%"),
        new("大小", item => MathF.Round(item.scale * 100), "%"),
        // 瑟银的诗人和牧师物品把这些写在自己的类里
        new("灵感消耗", item => Extra(item, "InspirationCost")),
        new("治疗量", item => Extra(item, "healAmount")),
        new("消耗生命", item => Extra(item, "radiantLifeCost")),
    };

    private static readonly Dictionary<(Type, string), Func<object, float>?> ExtraReaders = new();

    private static float Extra(Item item, string name)
    {
        if (item.ModItem is not { } mod) return 0;
        if (!ExtraReaders.TryGetValue((mod.GetType(), name), out var read))
        {
            const BindingFlags all = BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.FlattenHierarchy;
            if (mod.GetType().GetProperty(name, all) is { CanRead: true } property && property.PropertyType == typeof(int)) read = it => (int)property.GetValue(it)!;
            else if (mod.GetType().GetField(name, all) is { } field && field.FieldType == typeof(int)) read = it => (int)field.GetValue(it)!;
            ExtraReaders[(mod.GetType(), name)] = read;
        }
        return read?.Invoke(mod) ?? 0;
    }

    private readonly record struct Values(float[] Stats, int UseTime, DamageClass? Kind, bool Auto, bool Used);

    private static Values Read(Item item) =>
        new(Stats.Select(stat => stat.Read(item)).ToArray(), item.useTime, item.damage > 0 ? item.DamageType : null, item.autoReuse, item.consumable);

    private static IEnumerable<string> Differences(Values old, Values now, bool weapon)
    {
        for (int i = 0; i < Stats.Length; i++)
        {
            var stat = Stats[i];
            if (MathF.Abs(old.Stats[i] - now.Stats[i]) < 0.005f) continue;
            // 不攻击的东西，出手快慢没有意义
            if (!weapon && stat.Label is "使用时间" or "弹速" or "击退") continue;
            yield return $"{stat.Label}：{old.Stats[i]:0.##} → {now.Stats[i]:0.##}{stat.Unit}";
        }
        int animation = Array.FindIndex(Stats, stat => stat.Label == "使用时间");
        if (weapon && old.UseTime != now.UseTime && ((int)old.Stats[animation], (int)now.Stats[animation]) != (old.UseTime, now.UseTime))
            yield return $"发射间隔：{old.UseTime} → {now.UseTime} 帧";
        if (old.Kind != null && now.Kind != null && old.Kind != now.Kind) yield return $"伤害类型：{NameOf(old.Kind)} → {NameOf(now.Kind)}";
        if (weapon && now.Auto && !old.Auto) yield return "可以按住连续使用";
        if (old.Used != now.Used && weapon) yield return now.Used ? "用一次少一个" : "不再消耗";
    }

    private static string NameOf(DamageClass kind) => kind.DisplayName.Value.Trim();

    [UnsafeAccessor(UnsafeAccessorKind.Field, Name = "_globals")]
    private static extern ref GlobalItem[] GlobalsOf(Item item);

    [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "set_ModItem")]
    private static extern void SetModItem(Item item, ModItem? mod);

    [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "ApplyItemAnimationCompensationsToVanillaItems")]
    private static extern void CompensateAnimation(Item item);

    [UnsafeAccessor(UnsafeAccessorKind.Method, Name = "RestoreMeleeSpeedBehaviorOnVanillaItems")]
    private static extern void RestoreMeleeSpeed(Item item);

    /// <summary>游戏分先后两批让模组改数值，同一批里再按加载顺序。顺序错了，谁最后说了算就会弄反。</summary>
    private static readonly Lazy<GlobalItem[][][]> Order = new(() =>
    {
        var loader = typeof(GlobalItem).Assembly.GetType("Terraria.ModLoader.Core.GlobalLoaderUtils`2", true)!.MakeGenericType(typeof(GlobalItem), typeof(Item));
        return new[] { "HookSetDefaultsEarly", "HookSetDefaultsLate" }
            .Select(name => (GlobalItem[][])loader.GetField(name, BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public)!.GetValue(null)!).ToArray();
    });

    /// <summary>
    /// 游戏先给物品填上它本来的数值，再让每个模组依次修改。这里照样重来一遍，每个模组改完都比一比。
    /// 顺便检查：最后得到的必须和游戏里的一样，不一样就说明猜错了，这件不写。
    /// </summary>
    private static bool AddStats(int type, Action<int, string, string> add)
    {
        var item = new Item();
        item.SetDefaults(type, noMatCheck: true);
        if (item.type != type) return true;
        var final = Read(item);
        var mod = item.ModItem;
        var globals = GlobalsOf(item);
        string owner = OwnerOf(type);

        item.ResetStats(type);
        SetModItem(item, mod);
        GlobalsOf(item) = globals;
        if (mod == null)
        {
            if (ItemID.Sets.IsFood[type]) return true;
            if (type <= 1000) item.SetDefaults1(type);
            else if (type <= 2001) item.SetDefaults2(type);
            else if (type <= 3000) item.SetDefaults3(type);
            else if (type <= 3989) item.SetDefaults4(type);
            else item.SetDefaults5(type);
            CompensateAnimation(item);
            RestoreMeleeSpeed(item);
            if (Main.projHook[item.shoot]) item.useStyle = item.useTime = item.useAnimation = 0;
            if (ItemID.Sets.IsDrill[type] || ItemID.Sets.IsChainsaw[type] || type == ItemID.ChlorophyteJackhammer)
            {
                item.useTime = Math.Max(1, (int)(item.useTime * 0.6));
                item.useAnimation = Math.Max(1, (int)(item.useAnimation * 0.6));
            }
        }
        else
        {
            mod.AutoDefaults();
            mod.SetDefaults();
        }

        var lines = new List<(string Mod, string Line)>();
        var before = Read(item);
        foreach (var hook in Order.Value.SelectMany(batch => batch[type]))
        {
            var global = hook.PerEntityIndex >= 0 ? globals[hook.PerEntityIndex] : hook;
            global.SetDefaults(item);
            var after = Read(item);
            if (global.Mod.Name != owner)
                foreach (string line in Differences(before, after, item.damage > 0 && item.useStyle != ItemUseStyleID.None)) lines.Add((global.Mod.Name, line));
            before = after;
        }
        if (Differences(before, final, true).Any()) return false;
        foreach (var (name, line) in lines) add(type, name, line);
        return true;
    }

    // ---------- 汇总 ----------

    private static string OwnerOf(int type) => ContentSamples.ItemsByType.TryGetValue(type, out var item) ? item.ModItem?.Mod.Name ?? Vanilla : Vanilla;

    /// <summary>PackBuilder 只是照别的模组带来的数据文件去改，改动要算在带文件的模组头上。</summary>
    private static string Behind(string mod, Lazy<string?> packs) => mod == "PackBuilder" ? packs.Value ?? mod : mod;

    private static string? PackAuthor()
    {
        var authors = ModLoader.Mods.Where(mod => mod.Name != "PackBuilder" && mod.GetFileNames() is { } files
            && files.Any(file => file.EndsWith(".itemmod.json", StringComparison.Ordinal) || file.EndsWith(".recipemod.json", StringComparison.Ordinal))).ToArray();
        return authors.Length == 1 ? authors[0].Name : null;
    }

    /// <summary>每件物品被别的模组改了什么。</summary>
    internal static Dictionary<int, Note[]> Collect()
    {
        // 个别模组的代码在加载时不能跑，跳过那件就好，不要吓到看日志的人
        Logging.IgnoreExceptionContents($"{nameof(AkashicGrimoire)}.{nameof(AkashicChanges)}");
        var packs = new Lazy<string?>(PackAuthor);
        var recipes = new Dictionary<int, List<(string Mod, string Line)>>();
        var stats = new Dictionary<int, List<(string Mod, string Line)>>();
        Action<int, string, string> Into(Dictionary<int, List<(string Mod, string Line)>> found) => (type, mod, line) =>
        {
            if (!found.TryGetValue(type, out var list)) found[type] = list = new();
            var entry = (Behind(mod, packs), line);
            if (!list.Contains(entry)) list.Add(entry);
        };

        var addRecipe = Into(recipes);
        foreach (var (type, mod, line) in Settle()) addRecipe(type, mod, line);
        // 停用一条又原样加回来，等于没改
        foreach (var list in recipes.Values)
            list.RemoveAll(entry => entry.Line.StartsWith(Dropped, StringComparison.Ordinal) && list.Contains((entry.Mod, Fresh + entry.Line[Dropped.Length..]))
                || entry.Line.StartsWith(Fresh, StringComparison.Ordinal) && list.Contains((entry.Mod, Dropped + entry.Line[Fresh.Length..])));

        int skipped = 0, failed = 0;
        var addStat = Into(stats);
        for (int type = 1; type < ItemLoader.ItemCount; type++)
        {
            try
            {
                if (!AddStats(type, addStat)) skipped++;
            }
            catch (Exception)
            {
                failed++;
            }
        }
        if (skipped + failed > 0) AkashicLog.Info($"有 {skipped} 件物品的数值对不上，{failed} 件算不出来，没有写改动");

        // 几个模组先后改同一个数值，要按改的先后排，最后一个才是游戏里的样子
        var none = new List<(string Mod, string Line)>();
        return recipes.Keys.Union(stats.Keys).Select(type =>
        {
            var made = recipes.GetValueOrDefault(type, none);
            var values = stats.GetValueOrDefault(type, none);
            var order = made.Select(entry => entry.Mod).Except(values.Select(entry => entry.Mod)).Concat(values.Select(entry => entry.Mod)).Distinct();
            return (type, notes: order.Select(mod => new Note(mod, made.Concat(values).Where(entry => entry.Mod == mod).Select(entry => entry.Line).ToArray())).ToArray());
        }).Where(pair => pair.notes.Length > 0).ToDictionary(pair => pair.type, pair => pair.notes);
    }

    /// <summary>配方都加载完了，只留下结论，一万多条配方的快照不再占内存。</summary>
    internal static IReadOnlyList<(int Type, string Mod, string Line)> Settle()
    {
        if (_recipeNotes != null) return _recipeNotes;
        _recipeNotes = new();
        AddRecipes((type, mod, line) => _recipeNotes.Add((type, mod, line)));
        Recipes.Clear();
        Recipes.TrimExcess();
        Edits.Clear();
        return _recipeNotes;
    }
}
