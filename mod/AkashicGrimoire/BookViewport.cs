using System;
using Microsoft.Xna.Framework;

namespace AkashicGrimoire;

internal readonly struct BookViewport(
    int screenWidth,
    int screenHeight,
    int width,
    int height,
    float uiScale = 1f)
{
    // 以 1080p 为基准；4K 下默认封顶 1.5x（匹配 150% DPI，避免在 4K/UIScale=1 时打开过大），
    // 若玩家主动调高游戏内 UIScale（如 1.75x/2.0x）则跟随游戏 UI 缩放。
    private float BaseScale => Math.Max(
        Math.Clamp(screenHeight / 1080f, 1f, 1.5f),
        Math.Clamp(uiScale, 1f, 2f));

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

    /// <summary>屏幕像素中心对应的书页坐标。贴图正好铺满 bounds，画在哪里就点在哪里。</summary>
    public Vector2 ToPage(Rectangle bounds, int x, int y) => new(
        (x + 0.5f - bounds.X) * width / bounds.Width,
        (y + 0.5f - bounds.Y) * height / bounds.Height);

    public int AdjustZoom(int zoom, int steps)
    {
        // 到达屏幕上限后，反向滚动一格就能缩小。
        int limit = Math.Clamp((int)Math.Ceiling(FitScale * 100 / BaseScale), 50, 150);
        return Math.Clamp(Math.Min(limit, zoom) + steps * 5, 50, limit);
    }
}
