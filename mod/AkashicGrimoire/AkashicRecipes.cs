#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using Terraria;
using Terraria.ID;

namespace AkashicGrimoire;

/// <summary>每个物品能用的配方，书里展开的那条在最前面。图鉴导出和库存计算必须用同一条。</summary>
internal static class AkashicRecipes
{
    internal readonly record struct Choice(List<Recipe> Recipes, bool Convert);

    internal static Dictionary<int, Choice> Choose()
    {
        // 被模组禁用的配方仍留在列表里
        var active = new List<Recipe>();
        var vanilla = new HashSet<int>();
        for (int i = 0; i < Recipe.numRecipes; i++)
        {
            var recipe = Main.recipe[i];
            if (recipe?.createItem == null || recipe.createItem.IsAir) continue;
            if (recipe.Mod == null) vanilla.Add(recipe.createItem.type);
            if (!recipe.Disabled) active.Add(recipe);
        }

        var facts = active.Select(recipe =>
        {
            var parts = recipe.requiredItem.Where(item => item is { IsAir: false }).ToArray();
            return new RecipeFacts(recipe.createItem.type, parts.Select(item => item.type).Distinct().ToArray(),
                recipe.Mod != null, recipe.Conditions.Count > 0,
                parts.Any(item => item.createWall > 0 || Has(TileID.Sets.Platforms, item.createTile)),
                // 有的模组把煤也算作矿，只有炼成锭才是真的冶炼
                recipe.createItem.createTile == TileID.MetalBars && parts.Any(item => Has(TileID.Sets.Ore, item.createTile)));
        }).ToList();

        var picks = RecipeChoice.Pick(facts, vanilla.Contains, type =>
        {
            var item = ContentSamples.ItemsByType[type];
            return (item.ModItem == null && AkashicDataExporter.ClassifyItem(item) == "material", Has(TileID.Sets.Ore, item.createTile));
        });
        return picks.ToDictionary(pick => pick.Key,
            pick => new Choice(pick.Value.Order.Select(index => active[index]).ToList(), pick.Value.Convert));
    }

    /// <summary>
    /// 游戏里启用的全部配方的指纹。配方在加载模组后就不变了，每次加载只算一次；
    /// 模组没换版本、只改了配置时，配方也会不同，要靠它发现。
    /// </summary>
    internal static string Fingerprint => LoadedRecipes.Value;

    private static readonly Lazy<string> LoadedRecipes = new(() =>
    {
        using var bytes = new MemoryStream();
        using var writer = new BinaryWriter(bytes);
        var groups = new SortedSet<int>();
        for (int i = 0; i < Recipe.numRecipes; i++)
        {
            var recipe = Main.recipe[i];
            if (recipe?.createItem == null || recipe.createItem.IsAir || recipe.Disabled) continue;
            Write(recipe.createItem);
            writer.Write(recipe.Mod?.Name ?? "");
            writer.Write(recipe.requiredItem.Count);
            foreach (var item in recipe.requiredItem) Write(item);
            WriteAll(recipe.requiredTile);
            WriteAll(recipe.acceptedGroups);
            groups.UnionWith(recipe.acceptedGroups);
            writer.Write(recipe.Conditions.Count);
            foreach (var condition in recipe.Conditions) writer.Write(condition.Description.Key);
        }
        foreach (int id in groups)
            if (RecipeGroup.recipeGroups.TryGetValue(id, out var group)) WriteAll(group.ValidItems.Order().ToArray());
        writer.Flush();
        return Convert.ToHexString(SHA256.HashData(bytes.GetBuffer().AsSpan(0, (int)bytes.Length)))[..24];

        void Write(Item item)
        {
            writer.Write(item.type);
            writer.Write(item.stack);
        }

        void WriteAll(IReadOnlyCollection<int> values)
        {
            writer.Write(values.Count);
            foreach (int value in values) writer.Write(value);
        }
    });

    private static bool Has(bool[] set, int tile) => (uint)tile < set.Length && set[tile];
}
