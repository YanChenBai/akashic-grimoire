#nullable enable
using Microsoft.Xna.Framework;

namespace AkashicGrimoire;

internal static class SpriteCrop
{
    /// <summary>有内容的最小范围；整张全透明时原样返回。</summary>
    internal static Rectangle Opaque(Color[] pixels, int width, int height)
    {
        int left = width, top = height, right = 0, bottom = 0;
        for (int y = 0; y < height; y++)
        {
            for (int x = 0; x < width; x++)
            {
                if (pixels[y * width + x].A == 0) continue;
                if (x < left) left = x;
                if (x >= right) right = x + 1;
                if (y < top) top = y;
                bottom = y + 1;
            }
        }
        return right > left ? new Rectangle(left, top, right - left, bottom - top) : new Rectangle(0, 0, width, height);
    }
}
