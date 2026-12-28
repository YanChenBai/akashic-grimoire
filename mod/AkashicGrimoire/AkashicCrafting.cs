#nullable enable
using System;
using System.Linq;
using System.Text.Json;
using Terraria;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>
/// 书里的“合成”按钮。能不能做、扣哪些材料全由游戏决定，和背包左边那一列用同一套方法，
/// 所以工作站、环境、模组条件和打开的箱子都照原版算。成品也和原版一样拿在鼠标上，连点会叠起来。
/// </summary>
internal sealed class AkashicCrafting
{
    private const int Interval = 15;
    private int _frames;
    private int[]? _sent;

    public void Reset()
    {
        _frames = 0;
        _sent = null;
    }

    /// <summary>书开着时每帧调用。合成了东西就返回 true。</summary>
    public bool Update(CraftingStock stock, int requested)
    {
        bool crafted = false;
        if (requested > 0)
        {
            Refresh();
            crafted = Craft(stock, requested, out string text);
            AkashicLog.Info($"合成 {requested}：{text}");
            AkashicBridge.PushState(JsonSerializer.Serialize(new { type = "crafted", text }));
            _frames = 0;
        }
        if (--_frames > 0) return crafted;
        _frames = Interval;

        Refresh();
        var items = Available().Select(index => Main.recipe[index].createItem.type).Distinct().Order().ToArray();
        if (_sent != null && items.AsSpan().SequenceEqual(_sent)) return crafted;
        _sent = items;
        AkashicBridge.PushState(JsonSerializer.Serialize(new { type = "craftable", items }));
        return crafted;
    }

    private static void Refresh()
    {
        // 游戏只在背包打开时查看附近的工作站
        if (!Main.playerInventory) Main.LocalPlayer.AdjTiles();
        Recipe.FindRecipes();
    }

    /// <summary>向导的格子里放着东西时，游戏列出的是它的用途，不是能做的配方。</summary>
    /// <summary>规则同 Main.TryAllowingToCraftRecipe：手上空着，或者叠得进同一种东西。</summary>
    private static bool CanHold(Item held, Item result) =>
        held.IsAir || (!(held.maxStack > 1 && held.AllowReforgeForStackableItem && held.prefix > 0)
            && held.type == result.type && held.stack + result.stack <= held.maxStack && ItemLoader.CanStack(held, result));

    private static int[] Available() =>
        Main.guideItem.IsAir ? Main.availableRecipe[..Main.numAvailableRecipes] : Array.Empty<int>();

    private static bool Craft(CraftingStock stock, int type, out string text)
    {
        var player = Main.LocalPlayer;
        var usable = Available().Where(index => Main.recipe[index].createItem.type == type).ToArray();
        if (usable.Length == 0)
        {
            text = "现在做不了：材料、工作站或条件不够";
            return false;
        }
        if (player.dead || player.ghost || !player.ItemTimeIsZero || player.itemAnimation != 0 || player.HasLockedInventory())
        {
            text = "手上正忙，等一下再合成";
            return false;
        }

        // 有几条都能做时，用书里展开的那条
        int chosen = stock.Shown.TryGetValue(type, out int shown) && usable.Contains(shown) ? shown : usable[0];
        var recipe = Main.recipe[chosen];
        var result = recipe.createItem;
        if (!CanHold(Main.mouseItem, result))
        {
            text = "先放下手上的东西";
            return false;
        }

        // 背包关着时，游戏会马上把手上的东西收进背包
        Main.playerInventory = true;
        Main.CraftItem(recipe);
        text = $"已合成：{result.Name}" + (result.stack > 1 ? $" ×{result.stack}" : "");
        return true;
    }
}
