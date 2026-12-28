using System;
using AkashicGrimoire;
using Microsoft.Xna.Framework;

static class CropTests
{
    public static void Run(Action<bool, string> check)
    {
        var pixels = new Color[5 * 4];
        check(SpriteCrop.Opaque(pixels, 5, 4) == new Rectangle(0, 0, 5, 4), "a fully transparent frame is kept whole");
        pixels[1 * 5 + 2] = new Color(9, 9, 9, 255);
        check(SpriteCrop.Opaque(pixels, 5, 4) == new Rectangle(2, 1, 1, 1), "a frame is cropped to its only pixel");
        pixels[3 * 5 + 4] = new Color(9, 9, 9, 1);
        check(SpriteCrop.Opaque(pixels, 5, 4) == new Rectangle(2, 1, 3, 3), "faint pixels on the edge count");
    }
}
