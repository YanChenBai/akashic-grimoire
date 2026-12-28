#nullable enable
using System;
using System.Collections.Generic;
using Microsoft.Xna.Framework;

namespace AkashicGrimoire;

internal enum Align { Left, Center, Right }

/// <summary>悬浮窗需要的绘制能力。游戏里画到屏幕，测试里记录每一笔。</summary>
internal interface IHudCanvas
{
    void Fill(Rectangle area, Color color);
    /// <summary>单行文字，在 area 里垂直居中，放不下时末尾用省略号。</summary>
    void Text(string text, Rectangle area, Color color, float scale, Align align = Align.Left);
    int Measure(string text, float scale);
    void Item(int type, Rectangle area);
    /// <summary>以玩家为中心、1 像素 1 格的矿脉图。</summary>
    void Map(Rectangle area);
}

internal sealed record HudItem(int Type, string Name, long Have, long Need);

/// <summary>目标离玩家的格数，右和下为正。</summary>
internal readonly record struct HudRoute(int Dx, int Dy, string Coordinates)
{
    public string Direction
    {
        get
        {
            if (Math.Abs(Dx) <= 2 && Math.Abs(Dy) <= 2) return "就在附近";
            string side = Dx == 0 ? "" : $"{(Dx < 0 ? "向西" : "向东")} {Math.Abs(Dx)} 格";
            string depth = Dy == 0 ? "" : $"{(Dy < 0 ? "向上" : "向下")} {Math.Abs(Dy)} 格";
            return $"{side}  {depth}".Trim();
        }
    }
}

internal sealed record HudModel
{
    /// <summary>为空时只显示一行当前位置。</summary>
    public HudItem? Goal { get; init; }
    /// <summary>数量后面的单位，种类进度用“种”。</summary>
    public string Unit { get; init; } = "";
    public bool Done { get; init; }
    public bool Collapsed { get; init; }
    /// <summary>正在找的矿；目标本身就是这种矿时为空。</summary>
    public HudItem? Ore { get; init; }
    public bool CanCycle { get; init; }
    /// <summary>正在前往的地点，路线指向它；没有物品目标时和 Goal 是同一个。</summary>
    public HudItem? Place { get; init; }
    public HudRoute? Route { get; init; }
    public bool MapHidden { get; init; }
    public string? Status { get; init; }
    public string Lookup { get; init; } = "";
    public IReadOnlyList<HudItem> Missing { get; init; } = Array.Empty<HudItem>();
    public string? Position { get; init; }
}

internal enum HudAction { None, Collapse, Previous, Next, ToggleMap, Lookup, EndPlace }

/// <summary>追踪悬浮窗的排版和样式，与魔典同一套木框、红色标题和金线。</summary>
internal sealed class TrackerCard
{
    public const int MapWidth = 256, MapHeight = MapWidth;
    public const int Width = MapWidth + 2 * Side;
    private const int Side = 10, HeaderHeight = 38, MostMissing = 6;

    private static readonly Color Edge = new(31, 16, 8), Wood = new(59, 36, 22), WoodLight = new(107, 69, 42), WoodDark = new(40, 23, 12);
    private static readonly Color Bronze = new(141, 99, 53), Gold = new(212, 160, 58), Red = new(139, 35, 35), RedLight = new(201, 76, 76);
    private static readonly Color Ivory = new(255, 243, 220), Sand = new(222, 196, 152), Amber = new(247, 203, 125), Mint = new(159, 216, 168);
    private static readonly Color Paper = new(245, 230, 200), PaperLight = new(255, 251, 240), PaperDark = new(181, 141, 89), Ink = new(58, 35, 18);
    private static readonly Color Green = new(76, 130, 85), GreenDark = new(63, 107, 71), Slot = new(31, 43, 64);

    private readonly HudModel model;
    private readonly List<(Rectangle Area, HudAction Action)> buttons = new();
    private readonly List<Action<IHudCanvas>> paint = new();
    private Point mouse;

    public int Height { get; }
    /// <summary>可以按住拖动的标题。</summary>
    public Rectangle Handle { get; }
    /// <summary>地图在卡片里的位置，没有显示时为空。</summary>
    public Rectangle MapArea { get; private set; }

    public TrackerCard(HudModel model)
    {
        this.model = model;
        if (model.Goal is not { } goal)
        {
            Height = 32;
            Handle = new Rectangle(0, 0, Width, Height);
            paint.Add(canvas => Position(canvas, 0));
            return;
        }
        Handle = new Rectangle(0, 0, Width, HeaderHeight);
        paint.Add(canvas => Header(canvas, goal));
        int y = HeaderHeight + 7;
        if (!model.Collapsed) y = Body(y);
        if (model.Position != null)
        {
            int top = y - (model.Collapsed ? 5 : 1);
            paint.Add(canvas => Position(canvas, top));
            y = top + 30;
        }
        else if (model.Collapsed) y = HeaderHeight + 4;
        Height = y + 2;
    }

    private int Body(int y)
    {
        if (model.Route is { } route)
        {
            if (model.Place is { } place)
            {
                int row = y;
                var end = new Rectangle(Width - Side - 48, row + 2, 48, 24);
                Button(end, "结束", HudAction.EndPlace);
                paint.Add(canvas =>
                {
                    if (place == model.Goal)
                    {
                        canvas.Text($"已追踪 · 直线 {Math.Sqrt((double)route.Dx * route.Dx + (double)route.Dy * route.Dy):F0} 格",
                            new Rectangle(Side + 2, row, end.X - Side - 10, 28), Sand, .78f);
                        return;
                    }
                    Icon(canvas, place.Type, new Rectangle(Side, row + 2, 24, 24));
                    canvas.Text($"已追踪 {place.Name}", new Rectangle(Side + 31, row, end.X - Side - 39, 28), Ivory, .8f);
                });
                y += 34;
            }
            else if (model.Ore is { } ore)
            {
                int row = y;
                if (model.CanCycle)
                {
                    Button(new Rectangle(Side, row + 2, 24, 24), "<", HudAction.Previous);
                    Button(new Rectangle(Width - Side - 24, row + 2, 24, 24), ">", HudAction.Next);
                }
                int inset = Side + (model.CanCycle ? 32 : 0);
                paint.Add(canvas => Entry(canvas, ore, inset, row, Width - 2 * inset, ore.Have >= ore.Need ? Mint : Amber));
                y += 34;
            }
            int line = y;
            var toggle = new Rectangle(Width - Side - 48, line + 1, 48, 24);
            Button(toggle, model.MapHidden ? "展开" : "收起", HudAction.ToggleMap);
            paint.Add(canvas =>
            {
                // 指着地图时改为目标坐标，地图收起后一直显示方向
                string text = MapArea.Contains(mouse) ? $"目标 {route.Coordinates}" : route.Direction;
                Diamond(canvas, Side + 4, line + 13, 4, Gold);
                canvas.Text(text, new Rectangle(Side + 14, line, toggle.X - Side - 22, 26), Amber, .78f);
            });
            y += 32;
            if (!model.MapHidden)
            {
                var area = MapArea = new Rectangle(Side, y, MapWidth, MapHeight);
                paint.Add(canvas =>
                {
                    Frame(canvas, new Rectangle(area.X - 2, area.Y - 2, area.Width + 4, area.Height + 4), Edge, 1);
                    Frame(canvas, new Rectangle(area.X - 1, area.Y - 1, area.Width + 2, area.Height + 2), Bronze, 1);
                    canvas.Map(area);
                });
                y += MapHeight + 8;
            }
            return y;
        }
        if (model.Status is { } status)
        {
            int row = y;
            var lookup = new Rectangle(Width - Side - 64, row + 1, 64, 24);
            Button(lookup, model.Lookup, HudAction.Lookup);
            paint.Add(canvas => canvas.Text(status, new Rectangle(Side + 2, row, lookup.X - Side - 10, 26), model.Done ? Mint : Amber, .8f));
            return y + 33;
        }
        for (int i = 0; i < Math.Min(MostMissing, model.Missing.Count); i++)
        {
            var item = model.Missing[i];
            int row = y;
            paint.Add(canvas => Entry(canvas, item, Side, row, Width - 2 * Side, Sand));
            y += 32;
        }
        if (model.Missing.Count > MostMissing)
        {
            int row = y;
            paint.Add(canvas => canvas.Text($"另缺 {model.Missing.Count - MostMissing} 种材料", new Rectangle(Side + 2, row, Width - 2 * Side, 20), Sand, .74f));
            y += 26;
        }
        return y;
    }

    /// <summary>画在 (x, y)，返回这一帧按下的按钮。</summary>
    public HudAction Draw(IHudCanvas canvas, int x, int y, Point cursor, bool pressed)
    {
        mouse = new Point(cursor.X - x, cursor.Y - y);
        var placed = new Shifted(canvas, x, y);
        Notched(placed, new Rectangle(3, 4, Width, Height), new Color(0, 0, 0, 90), 2);
        Notched(placed, new Rectangle(0, 0, Width, Height), Edge, 2);
        Notched(placed, new Rectangle(1, 1, Width - 2, Height - 2), Bronze, 2);
        Notched(placed, new Rectangle(2, 2, Width - 4, Height - 4), Wood, 1);
        placed.Fill(new Rectangle(3, Height - 4, Width - 6, 2), WoodDark);
        foreach (var part in paint) part(placed);
        var hit = HudAction.None;
        foreach (var (area, action) in buttons)
            if (area.Contains(mouse) && pressed) hit = action;
        return hit;
    }

    public bool OverButton(Point local) => buttons.Exists(button => button.Area.Contains(local));

    private void Header(IHudCanvas canvas, HudItem goal)
    {
        Color fill = model.Done ? GreenDark : Red;
        canvas.Fill(new Rectangle(2, 2, Width - 4, HeaderHeight - 2), fill);
        canvas.Fill(new Rectangle(3, 2, Width - 6, 1), model.Done ? new Color(127, 174, 134) : RedLight);
        canvas.Fill(new Rectangle(2, HeaderHeight, Width - 4, 1), Edge);
        // 标题下的金线同时是进度条
        canvas.Fill(new Rectangle(2, HeaderHeight - 3, Width - 4, 3), new Color(74, 44, 23));
        canvas.Fill(new Rectangle(2, HeaderHeight - 3, Share(goal, Width - 4), 3), Gold);

        Icon(canvas, goal.Type, new Rectangle(8, 6, 26, 26));
        // 地点没有数量
        string count = goal.Need == 0 ? "" : $"{goal.Have} / {goal.Need}{model.Unit}";
        int countWidth = Math.Min(110, canvas.Measure(count, .78f));
        int right = Width - 28;
        canvas.Text(goal.Name, new Rectangle(42, 4, right - countWidth - 50, 30), Ivory, .9f);
        if (count.Length > 0) canvas.Text(count, new Rectangle(right - countWidth, 4, countWidth, 30), model.Done ? Ivory : Amber, .78f, Align.Right);
        // 三角：展开时朝下，折叠时朝右
        for (int i = 0; i < 5; i++)
            canvas.Fill(model.Collapsed ? new Rectangle(Width - 18 + i, 14 + i, 1, 9 - 2 * i) : new Rectangle(Width - 20 + i, 16 + i, 9 - 2 * i, 1), Ivory);
    }

    private void Position(IHudCanvas canvas, int y)
    {
        if (model.Position is not { } position) return;
        if (model.Goal != null) canvas.Fill(new Rectangle(Side, y, Width - 2 * Side, 1), WoodLight);
        // 卡片底部有一条深色木边，按它上面看得见的部分居中
        Diamond(canvas, Side + 4, y + 14, 4, Mint);
        canvas.Text("当前位置", new Rectangle(Side + 14, y, 70, 29), Sand, .74f);
        canvas.Text(position, new Rectangle(Side + 86, y, Width - 2 * Side - 88, 29), Ivory, .8f, Align.Right);
    }

    private static void Entry(IHudCanvas canvas, HudItem item, int x, int y, int width, Color accent)
    {
        Icon(canvas, item.Type, new Rectangle(x, y + 2, 24, 24));
        string count = $"{item.Have} / {item.Need}";
        int countWidth = Math.Min(100, canvas.Measure(count, .75f));
        canvas.Text(item.Name, new Rectangle(x + 31, y, width - countWidth - 39, 23), Ivory, .8f);
        canvas.Text(count, new Rectangle(x + width - countWidth, y, countWidth, 23), accent, .75f, Align.Right);
        canvas.Fill(new Rectangle(x + 31, y + 23, width - 31, 3), WoodDark);
        canvas.Fill(new Rectangle(x + 31, y + 23, Share(item, width - 31), 3), Green);
    }

    private static int Share(HudItem item, int width) =>
        (int)(width * Math.Clamp((double)item.Have / Math.Max(1, item.Need), 0, 1));

    private void Button(Rectangle area, string text, HudAction action)
    {
        buttons.Add((area, action));
        paint.Add(canvas =>
        {
            bool hover = area.Contains(mouse);
            canvas.Fill(area, Edge);
            canvas.Fill(new Rectangle(area.X + 1, area.Y + 1, area.Width - 2, area.Height - 2), PaperDark);
            canvas.Fill(new Rectangle(area.X + 1, area.Y + 1, area.Width - 3, area.Height - 3), PaperLight);
            canvas.Fill(new Rectangle(area.X + 2, area.Y + 2, area.Width - 4, area.Height - 4), hover ? PaperLight : Paper);
            canvas.Text(text, area, hover ? Red : Ink, .74f, Align.Center);
        });
    }

    private static void Icon(IHudCanvas canvas, int type, Rectangle area)
    {
        canvas.Fill(area, Edge);
        canvas.Fill(new Rectangle(area.X + 1, area.Y + 1, area.Width - 2, area.Height - 2), Slot);
        canvas.Item(type, new Rectangle(area.X + 3, area.Y + 3, area.Width - 6, area.Height - 6));
    }

    private static void Frame(IHudCanvas canvas, Rectangle area, Color color, int size)
    {
        canvas.Fill(new Rectangle(area.X, area.Y, area.Width, size), color);
        canvas.Fill(new Rectangle(area.X, area.Bottom - size, area.Width, size), color);
        canvas.Fill(new Rectangle(area.X, area.Y + size, size, area.Height - 2 * size), color);
        canvas.Fill(new Rectangle(area.Right - size, area.Y + size, size, area.Height - 2 * size), color);
    }

    /// <summary>四角各缺 cut 像素的方块。</summary>
    private static void Notched(IHudCanvas canvas, Rectangle area, Color color, int cut)
    {
        canvas.Fill(new Rectangle(area.X + cut, area.Y, area.Width - 2 * cut, cut), color);
        canvas.Fill(new Rectangle(area.X, area.Y + cut, area.Width, area.Height - 2 * cut), color);
        canvas.Fill(new Rectangle(area.X + cut, area.Bottom - cut, area.Width - 2 * cut, cut), color);
    }

    private static void Diamond(IHudCanvas canvas, int x, int y, int radius, Color color)
    {
        for (int i = -radius; i <= radius; i++)
        {
            int half = radius - Math.Abs(i);
            canvas.Fill(new Rectangle(x - half, y + i, 2 * half + 1, 1), color);
        }
    }

    private sealed class Shifted(IHudCanvas target, int x, int y) : IHudCanvas
    {
        private Rectangle Move(Rectangle area) => new(area.X + x, area.Y + y, area.Width, area.Height);
        public void Fill(Rectangle area, Color color) { if (area.Width > 0 && area.Height > 0) target.Fill(Move(area), color); }
        public void Text(string text, Rectangle area, Color color, float scale, Align align) => target.Text(text, Move(area), color, scale, align);
        public int Measure(string text, float scale) => target.Measure(text, scale);
        public void Item(int type, Rectangle area) => target.Item(type, Move(area));
        public void Map(Rectangle area) => target.Map(Move(area));
    }
}

/// <summary>
/// 悬浮窗停靠的位置。横向记到较近一侧屏幕边的距离，换分辨率或界面缩放后仍贴着原来那一侧。
/// </summary>
internal sealed record HudAnchor
{
    private const int Margin = 8;
    public int X { get; init; } = 18;
    public int Y { get; init; } = 295;
    public bool Right { get; init; }

    public Point Place(int screenWidth, int screenHeight, int width, int height) => new(
        Math.Clamp(Right ? screenWidth - width - X : X, Margin, Math.Max(Margin, screenWidth - width - Margin)),
        Math.Clamp(Y, Margin, Math.Max(Margin, screenHeight - height - Margin)));

    public static HudAnchor At(Point corner, int screenWidth, int width)
    {
        bool right = corner.X + width / 2 > screenWidth / 2;
        return new HudAnchor { X = right ? screenWidth - width - corner.X : corner.X, Y = corner.Y, Right = right };
    }
}
