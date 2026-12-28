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
    private string? _rules;

    // 与图鉴导出器保持一致，每个产物只取第一条配方。
    public void PrepareRules()
    {
        var seen = new HashSet<int>();
        var yields = new Dictionary<int, int>();
        var groups = new Dictionary<int, List<int>>();
        var members = new Dictionary<int, HashSet<int>>();

        for (int i = 0; i < Recipe.numRecipes; i++)
        {
            var recipe = Main.recipe[i];
            if (recipe?.createItem == null || recipe.createItem.IsAir)
                continue;

            var result = recipe.createItem;
            if (!seen.Add(result.type))
                continue;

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

    /// <summary>悬浮窗和书共用一份库存。书开着时 pushToUi 为真，补发书还没收到的那一版。</summary>
    public void Update(Player player, bool pushToUi)
    {
        if (pushToUi && _pushed < 0) _frames = 0;
        bool firstFrame = _frames == 0;
        if (!firstFrame && --_frames > 0)
            return;

        if (pushToUi && _rules != null)
        {
            AkashicBridge.PushState(_rules);
            _rules = null;
        }

        _current.Clear();

        // 与 Recipe.CollectItemsToCraftWithFrom 相同，排除鼠标槽，虚空袋只计一次。
        Add(player.inventory.AsSpan(0, 58));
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
        if (pushToUi && _pushed != Revision)
        {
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
