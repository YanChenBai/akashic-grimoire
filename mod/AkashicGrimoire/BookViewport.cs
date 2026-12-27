using System;
using Microsoft.Xna.Framework;

namespace AkashicGrimoire;

internal readonly struct BookViewport(int screenWidth, int screenHeight, int width, int height)
{
    // 以 1080p 为基准。逻辑画布始终保持原尺寸，只有最终绘制矩形随分辨率变化。
    private float BaseScale => Math.Max(1f, screenHeight / 1080f);

    private float FitScale => Math.Min(
        Math.Max(1, screenWidth - 40) / (float)width,
        Math.Max(1, screenHeight - 40) / (float)height);

    public Rectangle Bounds(int zoom)
    {
        float scale = Math.Min(FitScale, BaseScale * zoom / 100f);
        int w = Math.Max(1, (int)Math.Round(width * scale));
        int h = Math.Max(1, (int)Math.Round(height * scale));
        return new Rectangle((screenWidth - w) / 2, (screenHeight - h) / 2, w, h);
    }

    public int AdjustZoom(int zoom, int steps)
    {
        // 到达屏幕上限后，反向滚动一格就能缩小。
        int limit = Math.Clamp((int)Math.Ceiling(FitScale * 100 / BaseScale), 50, 150);
        return Math.Clamp(Math.Min(limit, zoom) + steps * 5, 50, limit);
    }
}
