#nullable enable
using System;
using System.Collections.Generic;

namespace AkashicGrimoire;

internal readonly record struct Ingredient(int Type, string Name, long Count);
internal sealed record Smelt(int Yield, Ingredient[] Inputs);
internal sealed record Requirement(Ingredient Item, long Have, string? OreId)
{
    public bool Ready => Have >= Item.Count;
}

// 合并原矿和冶炼需求后再读取库存，避免同一组矿石抵扣两次。
internal sealed class GatheringPlan
{
    public readonly List<Requirement> Minerals = new();
    public readonly List<Requirement> Missing = new();
    public int PendingMinerals { get; private set; }
    public int Ready { get; private set; }
    public int Total { get; private set; }
    public bool NeedsSmelting { get; private set; }
    public int Selected { get; private set; } = -1;
    public Requirement? Current => Selected < 0 ? null : Minerals[Selected];

    public static GatheringPlan Build(IEnumerable<Ingredient> materials, Func<int, long> owned,
        Func<Ingredient, Smelt?> smelt, Func<Ingredient, string?> locate, string? preferred)
    {
        var plan = new GatheringPlan();
        var requested = new Dictionary<int, Ingredient>();
        var totals = new Dictionary<int, Ingredient>();
        static void Add(Dictionary<int, Ingredient> items, Ingredient item)
        {
            if (item.Count > 0)
                items[item.Type] = item with { Count = items.GetValueOrDefault(item.Type).Count + item.Count };
        }

        foreach (var mat in materials) Add(requested, mat);
        foreach (var mat in requested.Values)
        {
            long missing = mat.Count - owned(mat.Type);
            if (missing <= 0 || smelt(mat) is not { Yield: > 0 } recipe)
            {
                Add(totals, mat);
                continue;
            }
            plan.NeedsSmelting = true;
            long runs = (missing + recipe.Yield - 1) / recipe.Yield;
            foreach (var input in recipe.Inputs)
                Add(totals, input with { Count = runs * input.Count });
        }

        int start = 0;
        foreach (var mat in totals.Values)
        {
            var req = new Requirement(mat, owned(mat.Type), locate(mat));
            plan.Total++;
            if (req.Ready) plan.Ready++;
            if (req.OreId != null)
            {
                if (req.OreId == preferred) start = plan.Minerals.Count;
                plan.Minerals.Add(req);
                if (!req.Ready) plan.PendingMinerals++;
            }
            else if (!req.Ready) plan.Missing.Add(req);
        }
        plan.Selected = start - 1;
        plan.Cycle(1);
        return plan;
    }

    public void Cycle(int step)
    {
        int count = Minerals.Count;
        for (int i = 0; i < count; i++)
        {
            Selected = (Selected + step + count) % count;
            if (!Minerals[Selected].Ready) return;
        }
        Selected = -1;
    }
}
