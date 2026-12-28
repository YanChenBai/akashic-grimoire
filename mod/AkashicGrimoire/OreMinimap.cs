#nullable enable
using System;
using Microsoft.Xna.Framework;

namespace AkashicGrimoire;

/// <summary>悬浮窗地图的倍率。0 是一像素一格，每加一级放大一倍，每减一级一像素多盖一倍的格子。</summary>
internal readonly record struct MapZoom(int Level)
{
    /// <summary>一个底图像素盖住几格。</summary>
    public int Step => 1 << Shift;
    /// <summary>一个底图像素画成多大。</summary>
    public int Block => 1 << Math.Max(0, Level);
    private int Shift => Math.Max(0, -Level);

    public MapZoom Turn(int notches) => new(Math.Clamp(Level + notches, -2, 3));

    /// <summary>离玩家这么多格，在底图上是几个像素。</summary>
    public int Pixels(int tiles) => tiles >> Shift;

    /// <summary>离玩家这么多格，在屏幕上是多远。</summary>
    public int Screen(int tiles) => Pixels(tiles) * Block;
}

/// <summary>把一种矿的方块画到底图的像素数组上。</summary>
internal static class OreMinimap
{
    private static readonly Color Outline = new(16, 10, 9);

    /// <param name="left">数组左上角对应的世界坐标。</param>
    public static void Mark(Color[] pixels, int width, int left, int top, int[] tiles, int worldHeight, bool treasure, Color color, MapZoom zoom = default)
    {
        int height = pixels.Length / width;
        int step = zoom.Step, spare = 4 * step;
        // 放大后方块本身够大：不再描边，宝物按实际的两格见方画
        bool large = zoom.Block >= 4;
        // 先描一圈深色边再填色，亮暗地形上都看得清
        for (int pass = large ? 1 : 0; pass < 2; pass++)
            for (int far = -spare; far < width * step + spare; far++)
            {
                int x = zoom.Pixels(far);
                long column = (long)(left + far) * worldHeight;
                if (column < 0 || column > int.MaxValue - worldHeight) continue;
                int from = (int)column + Math.Clamp(top - spare, 0, worldHeight), to = (int)column + Math.Clamp(top + height * step + spare, 0, worldHeight);
                for (int i = OreTiles.LowerBound(tiles, from); i < tiles.Length && tiles[i] < to; i++)
                {
                    int y = zoom.Pixels(tiles[i] - (int)column - top);
                    if (treasure && large) Fill(pixels, width, x, y, 2, 2, color);
                    else if (treasure) Gem(pixels, width, x, y, pass == 0 ? Outline : color, pass == 0 ? 1 : 0);
                    else if (pass == 0) Fill(pixels, width, x - 1, y - 1, 3, 3, Outline);
                    else Fill(pixels, width, x, y, 1, 1, color);
                }
            }
    }

    /// <summary>2×2 的宝物画成 7×7 的菱形。</summary>
    private static void Gem(Color[] pixels, int width, int x, int y, Color color, int grow)
    {
        int radius = 3 + grow;
        for (int i = -radius; i <= radius; i++)
        {
            int half = radius - Math.Abs(i);
            Fill(pixels, width, x + 1 - half, y + 1 + i, 2 * half, 1, color);
        }
    }

    private static void Fill(Color[] pixels, int width, int x, int y, int w, int h, Color color)
    {
        int height = pixels.Length / width;
        for (int row = Math.Max(0, y); row < Math.Min(height, y + h); row++)
            for (int col = Math.Max(0, x); col < Math.Min(width, x + w); col++)
                pixels[row * width + col] = color;
    }
}
