#nullable enable
using System.Collections.Generic;
using System.Reflection;
using Terraria;

namespace AkashicGrimoire;

/// <summary>让游戏重画地图的某几块。游戏只提供整张重画，所以改的是它自己的记录。</summary>
internal static class MapRedraw
{
    private static readonly FieldInfo? Sections = Field("data"), Left = Field("mapSectionsLeft"), Search = Field("prevMap");
    private static readonly MethodInfo? Restart = Search?.FieldType.GetMethod("Reset");

    private static FieldInfo? Field(string name) => typeof(WorldSections).GetField(name, BindingFlags.Instance | BindingFlags.NonPublic);

    /// <summary>
    /// 游戏从玩家那一块一圈圈往外找没画的，玩家不换块就从上次停下的地方接着找，不回头。
    /// 所以重新打开已经画过的块时必须让它从头找，否则它找不到，会一直找下去，游戏卡死。
    /// </summary>
    /// <returns>取不到游戏的记录时什么也不改，返回 false。</returns>
    public static bool Reopen(WorldSections map, IEnumerable<(int X, int Y)> stale, int columns)
    {
        if (Sections?.GetValue(map) is not BitsByte[] sections || Left?.GetValue(map) is not int left
            || Search?.GetValue(map) is not { } search || Restart == null) return false;
        int before = left;
        foreach (var (x, y) in stale)
        {
            int at = y * columns + x;
            if (x >= columns || at >= sections.Length || !sections[at][WorldSections.BitIndex_SectionMapDrawn]) continue;
            sections[at][WorldSections.BitIndex_SectionMapDrawn] = false;
            left++;
        }
        if (left == before) return true;
        Restart.Invoke(search, null);
        Search.SetValue(map, search);
        Left.SetValue(map, left);
        return true;
    }
}
