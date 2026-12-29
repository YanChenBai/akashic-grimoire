#nullable enable
using System;
using System.Collections.Generic;
using Microsoft.Xna.Framework;

namespace AkashicGrimoire;

/// <summary>
/// 地图上从自己到目标的连线，只留看得见的一段。坐标都是屏幕上的，已经算进地图的位置和缩放。
/// </summary>
internal readonly record struct MapRoute(Vector2 From, Vector2 To, float Length, float Start, float End)
{
    /// <summary>目标在看得见的范围里；不在时 End 是连线离开的地方。</summary>
    public bool Reaches => End >= Length;

    public Vector2 At(float distance) => Length == 0 ? To
        : new(From.X + (To.X - From.X) * distance / Length, From.Y + (To.Y - From.Y) * distance / Length);

    /// <summary>朝目标的方向，画箭头用。</summary>
    public float Angle => MathF.Atan2(To.Y - From.Y, To.X - From.X);

    /// <summary>整条线都在 view 外面时为空。</summary>
    public static MapRoute? Through(Vector2 from, Vector2 to, Rectangle view)
    {
        float dx = to.X - from.X, dy = to.Y - from.Y, enter = 0, leave = 1;
        if (!Cut(-dx, from.X - view.X) || !Cut(dx, view.Right - from.X) || !Cut(-dy, from.Y - view.Y) || !Cut(dy, view.Bottom - from.Y)) return null;
        float length = MathF.Sqrt(dx * dx + dy * dy);
        return new MapRoute(from, to, length, enter * length, leave == 1 ? length : leave * length);

        bool Cut(float slope, float room)
        {
            if (slope == 0) return room >= 0;
            float at = room / slope;
            if (slope < 0) enter = Math.Max(enter, at);
            else leave = Math.Min(leave, at);
            return enter <= leave;
        }
    }

    /// <summary>虚线的点。从自己数起，拖动地图时不会沿着线爬。两头各让出一段给头像和标记。</summary>
    public IEnumerable<Vector2> Dots(float spacing, float head, float mark)
    {
        float from = Math.Max(Start, head), to = Math.Min(End, Length) - mark;
        for (float at = MathF.Ceiling(from / spacing) * spacing; at <= to; at += spacing) yield return At(at);
    }
}

/// <summary>地图标记的图案，每一点放大成几个像素，缩小显示时仍然清楚。自己的比好友的大一号。</summary>
internal static class MapMark
{
    private const int Grid = 13;
    public const int OwnSize = Grid * 3, FriendSize = Grid * 2;
    public static readonly Color Outline = new(14, 9, 9), Own = new(255, 214, 120), Friend = new(146, 232, 240);

    public static Color[] Diamond(Color fill, int size) => Paint(fill, size, (x, y) => Math.Abs(x - 6) + Math.Abs(y - 6) is <= 6 and > 1);

    /// <summary>朝右的箭头。细长、尾部带缺口：接近等边的三角形转过去后分不清哪个是尖。</summary>
    public static Color[] Arrow(Color fill, int size) => Paint(fill, size, (x, y) => x <= 12 && Math.Abs(y - 6) <= (12 - x) * 5 / 11 && x >= 3 - Math.Abs(y - 6));

    /// <summary>图形最外一圈是深色边，亮暗地形上都看得清。</summary>
    private static Color[] Paint(Color fill, int size, Func<int, int, bool> inside)
    {
        var pixels = new Color[size * size];
        for (int i = 0; i < pixels.Length; i++)
        {
            int x = i % size * Grid / size, y = i / size * Grid / size;
            bool core = inside(x, y) && inside(x - 1, y) && inside(x + 1, y) && inside(x, y - 1) && inside(x, y + 1);
            pixels[i] = core ? fill : inside(x, y) ? Outline : new Color(0, 0, 0, 0);
        }
        return pixels;
    }
}
