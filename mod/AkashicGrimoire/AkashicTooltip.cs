#nullable enable
using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.CompilerServices;
using System.Text.Json;
using Terraria;
using Terraria.ID;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>
/// 书里正看着的物品现在的说明。和指着它时用同一套方法算，所以各模组按装备、进度和按键填的数字都是真的。
/// </summary>
internal sealed class AkashicTooltip
{
    /// <summary>看着不动时隔这么久再算一次，换了装备也跟得上。</summary>
    private const int Interval = 60;
    /// <summary>说明以外最多的行数，和原版画说明时一样。</summary>
    private const int ExtraLines = 30;

    /// <summary>正在替书问说明，不是玩家指着物品。</summary>
    internal static bool Asking { get; private set; }

    private int _type;
    private int _frames;
    private string? _sent;

    /// <summary>书开着时每帧调用，type 是正看着的物品，0 是没在看。</summary>
    public void Update(int type)
    {
        if (type != _type)
        {
            _type = type;
            _frames = 0;
            _sent = null;
        }
        if (type <= 0 || --_frames > 0) return;
        _frames = Interval;
        if (!ContentSamples.ItemsByType.TryGetValue(type, out var sample)) return;

        try
        {
            string text = Read(sample);
            // 没有要写的，留着导出的那份
            if (text.Length == 0 || text == _sent) return;
            _sent = text;
            AkashicBridge.PushState(JsonSerializer.Serialize(new { type = "tooltip", itemType = type, text }));
        }
        catch (Exception ex)
        {
            // 别的模组算说明时出错：留着导出的那份，换一件再试
            _frames = int.MaxValue;
            AkashicLog.Warn($"没有算出 {sample.Name} 的说明", ex);
        }
    }

    internal static string Read(Item sample)
    {
        var item = sample.Clone();
        int size = ExtraLines + (item.ToolTip?.Lines ?? 0);
        int count = 1, yoyoLogo = -1, researchLine = -1;
        var text = new string[size];
        var names = new string[size];
        bool[] modifier = new bool[size], badModifier = new bool[size];
        Asking = true;
        try
        {
            Main.MouseText_DrawItemTooltip_GetLinesInfo(item, ref yoyoLogo, ref researchLine, item.knockBack, ref count, text, modifier, badModifier, names, out _);
            var lines = Enumerable.Range(0, count).Select(i => VanillaLine(names[i] ?? "", text[i] ?? "")).ToList();
            // 和 ItemLoader.ModifyTooltips 的次序一样，只是一个模组出错时别的照算
            if (item.ModItem is { } own) Try(own.Mod, () => own.ModifyTooltips(lines));
            foreach (var global in item.Globals) Try(global.Mod, () => global.ModifyTooltips(item, lines));
            return Describe(lines, item.ModItem?.Mod.Name);
        }
        finally
        {
            Asking = false;
        }
    }

    /// <summary>原版的一行。各模组按“来自 Terraria”认它，公开的构造方法却只能写自己的模组。</summary>
    [UnsafeAccessor(UnsafeAccessorKind.Constructor)]
    private static extern TooltipLine VanillaLine(string name, string text);

    private static readonly HashSet<string> Failed = new();

    private static void Try(Mod mod, Action add)
    {
        try
        {
            add();
        }
        catch (Exception ex)
        {
            // 每件物品都会再错一次，记一次就够
            if (Failed.Add(mod.Name)) AkashicLog.Warn($"{mod.Name} 没有算出它那部分说明", ex);
        }
    }

    /// <summary>这些模组给每件物品都加上来源、微光、快捷键之类的提示，书里另有地方写。</summary>
    private static readonly HashSet<string> Helpers = new() { "ImproveGame", "BossChecklist", "RecipeBrowser", "ModLoader" };

    /// <summary>职业和弹药已经写在别处；按住某个键才展开的提示，在书里按了也没用。</summary>
    private static readonly HashSet<string> Known = new()
    {
        "ClassTagText", "HealerTag", "ItemTopTooltipHoldShiftText",
        "CalamityMod:AltExpandTooltip", "CalamityMod:HoldShiftExtensionIndicator", "CalamityMod:DonorItem", "CalamityMod:DevItem",
        "FromModTip", "ShimmerResult", "LootDisplay", "UseAmmo", "Ammo",
    };

    /// <summary>名字、伤害这些书里另有地方写，只要说明和各模组加的行。</summary>
    private static string Describe(List<TooltipLine> lines, string? owner) => string.Join("；", lines
        .Where(line => line.Visible && !Known.Contains(line.Name) && (line.Mod == owner || !Helpers.Contains(line.Mod)))
        // 原版的属性都只有一行。瑟银重制把换掉的说明接在击退力后面，换行以后的才是说明。
        // “时装物品”要留着：有几套盔甲缺了配套的模组就只是时装
        .SelectMany(line => AkashicDataExporter.PlainText(line.Text ?? "").Split('\n')
            .Skip(line.Mod == "Terraria" && !line.Name.StartsWith("Tooltip", StringComparison.Ordinal) && line.Name != "Vanity" ? 1 : 0))
        .Select(line => line.Trim())
        .Where(line => line.Length > 0));
}
