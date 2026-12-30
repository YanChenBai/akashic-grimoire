#nullable enable
using System;
using System.Collections.Generic;
using System.Text.Json;
using Terraria;
using Terraria.ModLoader;

namespace AkashicGrimoire;

internal sealed class CraftingStock
{
    private Dictionary<int, long> _last = new();
    private Dictionary<int, long> _current = new();
    private int _frames;
    public int Revision { get; private set; }
    private int _pushed = -1;
    /// <summary>书合着时隔这么多次清点才往书里送一次，约两秒。挖矿时库存一直在变，不必次次重算清单。</summary>
    private const int QuietCounts = 8;
    private int _quiet;
    private string? _rules;
    /// <summary>每个物品在书里展开的那条配方，Main.recipe 里的位置。</summary>
    public Dictionary<int, int> Shown { get; } = new();

    // 与图鉴导出器用同一条配方。
    public void PrepareRules()
    {
        Shown.Clear();
        var yields = new Dictionary<int, int>();
        var groups = new Dictionary<int, List<int>>();
        var members = new Dictionary<int, HashSet<int>>();

        foreach (var choice in AkashicRecipes.Choose().Values)
        {
            var recipe = choice.Recipes[0];
            var result = recipe.createItem;
            Shown[result.type] = recipe.RecipeIndex;
            if (result.stack > 1)
                yields[result.type] = result.stack;

            if (recipe.acceptedGroups.Count == 0)
                continue;

            groups[result.type] = recipe.acceptedGroups;
            foreach (int id in recipe.acceptedGroups)
                members[id] = RecipeGroup.recipeGroups[id].ValidItems;
        }

        _rules = JsonSerializer.Serialize(new { type = "crafting_rules", yields, groups, members });
    }

    public void Reset()
    {
        _frames = 0;
    }

    /// <summary>
    /// 悬浮窗和书共用一份库存。书开着时 pushToUi 为真，补发书还没收到的那一版。
    /// 书合着也要送，只是送得少：清单里的材料由书来算，做出半成品后不重算，悬浮窗的进度就是错的。
    /// </summary>
    public void Update(Player player, bool pushToUi)
    {
        if (pushToUi && _pushed != Revision) _frames = 0;
        bool firstFrame = _frames == 0;
        if (!firstFrame && --_frames > 0)
            return;

        _current.Clear();

        // 与 Recipe.CollectItemsToCraftWithFrom 相同，虚空袋只计一次。
        Add(player.inventory.AsSpan(0, 58));
        // 比它多算手上拿着的：在书里合成的东西先到手上，不算的话进度就不动
        Count(Main.mouseItem);
        if (player.useVoidBag() && player.chest != -5)
            Add(player.bank4.item);

        var chest = player.chest switch
        {
            -2 => player.bank,
            -3 => player.bank2,
            -4 => player.bank3,
            -5 => player.bank4,
            >= 0 when player.chest < Main.chest.Length => Main.chest[player.chest],
            _ => null
        };
        if (chest != null)
            Add(chest.item);

        foreach (var (items, _) in PlayerLoader.GetModdedCraftingMaterials(player))
            foreach (var item in items)
                Count(item);

        if (firstFrame || _last.Count != _current.Count || !MatchesLast())
        {
            Revision++;
            (_last, _current) = (_current, _last);
        }
        if (_quiet > 0) _quiet--;
        if (_pushed != Revision && (pushToUi || (_quiet == 0 && AkashicBridge.KnowsWorld)))
        {
            if (_rules != null) AkashicBridge.PushState(_rules);
            _rules = null;
            _quiet = QuietCounts;
            _pushed = Revision;
            AkashicBridge.PushState(JsonSerializer.Serialize(new { type = "crafting_stock", counts = _last }));
        }
        _frames = 15;
    }

    public long GetOwnedCount(int itemType) => _last.GetValueOrDefault(itemType);

    private bool MatchesLast()
    {
        foreach (var (type, count) in _current)
            if (_last.GetValueOrDefault(type) != count)
                return false;

        return true;
    }

    private void Add(ReadOnlySpan<Item> slots)
    {
        foreach (var item in slots)
            Count(item);
    }

    private void Count(Item item)
    {
        if (item != null && !item.IsAir)
            _current[item.type] = _current.GetValueOrDefault(item.type) + item.stack;
    }
}
