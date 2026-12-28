#nullable enable
using System;
using Microsoft.Xna.Framework;

namespace AkashicGrimoire;

/// <summary>把一种矿的方块画到 1 像素 1 格的像素数组上。</summary>
internal static class OreMinimap
{
    private static readonly Color Outline = new(16, 10, 9);

    /// <param name="left">数组左上角对应的世界坐标。</param>
    public static void Mark(Color[] pixels, int width, int left, int top, int[] tiles, int worldHeight, bool treasure, Color color)
    {
        int height = pixels.Length / width;
        // 先描一圈深色边再填色，亮暗地形上都看得清
        for (int pass = 0; pass < 2; pass++)
            for (int x = -4; x < width + 4; x++)
            {
                long column = (long)(left + x) * worldHeight;
                if (column < 0 || column > int.MaxValue - worldHeight) continue;
                int from = (int)column + Math.Clamp(top - 4, 0, worldHeight), to = (int)column + Math.Clamp(top + height + 4, 0, worldHeight);
                for (int i = OreTiles.LowerBound(tiles, from); i < tiles.Length && tiles[i] < to; i++)
                {
                    int y = tiles[i] - (int)column - top;
                    if (treasure) Gem(pixels, width, x, y, pass == 0 ? Outline : color, pass == 0 ? 1 : 0);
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
