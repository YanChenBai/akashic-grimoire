#nullable enable
using System.Collections.Generic;
using System.Linq;

namespace AkashicGrimoire;

/// <summary>选配方要看的几点。FromBuilt 是墙或平台拆回来，Smelt 是用矿石炼锭。</summary>
internal readonly record struct RecipeFacts(
    int Result, int[] Parts, bool Added, bool Limited = false, bool FromBuilt = false, bool Smelt = false);

/// <summary>选中的配方在前，其余按可用程度排在后面。Convert 表示它只是换一种来路，算材料时到这里为止。</summary>
internal readonly record struct RecipePick(int[] Order, bool Convert);

/// <summary>
/// 一个物品常有好几条配方，书里只展开一条。拆解（铁栅栏变回铁锭）和互换（四柱碎片）
/// 常常排在前面，照顺序取第一条会把材料拆成不相干的东西。
/// </summary>
internal static class RecipeChoice
{
    /// <summary>
    /// active 是能用的配方。hasVanillaRecipe 回答原版有没有这个物品的配方，foundInWorld 回答它是不是
    /// 原版材料或能挖到的矿：这样的物品只有模组加的配方时，平时是找来的。
    /// </summary>
    internal static Dictionary<int, RecipePick> Pick(IReadOnlyList<RecipeFacts> active,
        System.Func<int, bool> hasVanillaRecipe, System.Func<int, (bool Material, bool Ore)> foundInWorld)
    {
        var made = new HashSet<(int Result, int Part)>();
        // 拆回来的不算，不然木材做平台也成了来回转换
        foreach (var recipe in active.Where(recipe => !Undoes(recipe)))
            foreach (int part in recipe.Parts) made.Add((recipe.Result, part));

        // 材料本身又能由成品做出来，就是来回转换
        bool Converts(RecipeFacts recipe) => Undoes(recipe)
            || recipe.Parts.Any(part => part == recipe.Result || made.Contains((part, recipe.Result)));

        static bool Undoes(RecipeFacts recipe) => recipe.Parts.Length == 1 && recipe.FromBuilt;

        var picks = new Dictionary<int, RecipePick>();
        foreach (var group in Enumerable.Range(0, active.Count).GroupBy(index => active[index].Result))
        {
            // OrderBy 保持原来的先后
            int[] order = group.OrderBy(index => Converts(active[index])).ThenBy(index => active[index].Added)
                .ThenBy(index => active[index].Limited).ToArray();
            var best = active[order[0]];
            var (material, ore) = foundInWorld(group.Key);
            bool convert = Converts(best) || ore || material && best.Added && !best.Smelt && !hasVanillaRecipe(group.Key);
            picks[group.Key] = new RecipePick(order, convert);
        }
        return picks;
    }
}
