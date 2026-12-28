#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using Terraria;
using Terraria.ID;

namespace AkashicGrimoire;

public partial class AkashicOverlaySystem
{
    private readonly Dictionary<int, Smelt?> _smelts = new();
    private readonly Dictionary<int, string> _tileOres = new();
    private HudTrackedGoal? _planGoal;
    private int _planOres;
    private int _stockRevision;
    /// <summary>用浮窗的左右按钮换过矿后，不再强制指向点选的那一块。</summary>
    private bool _pinOff;
    private GatheringPlan _plan = new();

    private void ResetHudPlan()
    {
        _planGoal = null;
        _plan = new();
        _smelts.Clear();
        _tileOres.Clear();
        if (Main.dedServ) return;
        var lookup = AkashicOreScanner.BuildOreLookupTable();
        for (int tile = 0; tile < lookup.Length; tile++)
            if (lookup[tile] is { } ore)
                _tileOres[tile] = ore.Id;
    }

    private string? LocateOre(Ingredient item)
    {
        string? id = ContentSamples.ItemsByType.TryGetValue(item.Type, out var sample)
            ? _tileOres.GetValueOrDefault(sample.createTile) : null;
        return AkashicOreNetSync.Ores.FirstOrDefault(o => o.Tiles.Length > 0 && (o.Id == id || o.ItemName == item.Name || o.Name == item.Name))?.Id;
    }

    private Smelt? SmeltingRecipe(Ingredient mat)
    {
        if (_smelts.TryGetValue(mat.Type, out var cached)) return cached;
        _smelts[mat.Type] = null;
        if (!ContentSamples.ItemsByType.TryGetValue(mat.Type, out var item)
            || (item.createTile != TileID.MetalBars && !mat.Name.EndsWith("锭", StringComparison.Ordinal)
                && !mat.Name.EndsWith(" Bar", StringComparison.OrdinalIgnoreCase))) return null;

        // 只采用实际注册的原矿冶炼配方，保留黑曜石等副材料。跳过拆解和锭互换。
        for (int i = 0; i < Recipe.numRecipes; i++)
        {
            var recipe = Main.recipe[i];
            if (recipe.Disabled || recipe.createItem.type != mat.Type || recipe.createItem.stack <= 0) continue;
            var inputs = recipe.requiredItem;
            if (!inputs.Any(input => _tileOres.ContainsKey(input.createTile))
                || inputs.Any(input => input.type == mat.Type || input.createTile == TileID.MetalBars)) continue;
            return _smelts[mat.Type] = new Smelt(recipe.createItem.stack,
                inputs.Select(input => new Ingredient(input.type, input.Name, input.stack)).ToArray());
        }
        return null;
    }

    private void UpdatePlan(HudTrackedGoal goal)
    {
        if (goal == _planGoal && _planOres == AkashicOreNetSync.Version && _stockRevision == _stock.Revision) return;
        if (goal.Id != _planGoal?.Id || goal.OreRequest != _planGoal.OreRequest) _pinOff = false;
        bool same = _planGoal != null && _plan.Current != null && goal.Id == _planGoal.Id && goal.OreRequest == _planGoal.OreRequest;
        string? preferred = same ? _plan.Current?.OreId : goal.PreferredOre;
        var old = _plan;
        _plan = GatheringPlan.Build(goal.Materials.Select(m => new Ingredient(m.ItemType, m.Name, m.Count)),
            _stock.GetOwnedCount, SmeltingRecipe, LocateOre, preferred);
        _planGoal = goal;
        _planOres = AkashicOreNetSync.Version;
        _stockRevision = _stock.Revision;
        if (same && old.Current != null && old.Current.OreId != _plan.Current?.OreId)
            Terraria.Audio.SoundEngine.PlaySound(SoundID.MenuTick);
    }
}
