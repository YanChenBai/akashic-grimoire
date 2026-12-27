#nullable enable
using System;
using System.Collections.Generic;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using ReLogic.Graphics;
using Terraria;
using Terraria.GameContent;
using Terraria.ID;
using Terraria.ModLoader;

namespace AkashicGrimoire;

public partial class AkashicOverlaySystem
{
    private readonly record struct Destination(int X, int Y, bool Exact)
    {
        public string Label => (Exact ? "" : "约 ") + FormatWorldCoord(X, Y);

        public string Direction(int x, int y)
        {
            int dx = X - x, dy = Y - y;
            if (Math.Abs(dx) <= 2 && Math.Abs(dy) <= 2) return "就在附近";
            string horizontal = dx == 0 ? "" : $"{(dx < 0 ? "向西" : "向东")} {Math.Abs(dx)} 格";
            string vertical = dy == 0 ? "" : $"{(dy < 0 ? "向上" : "向下")} {Math.Abs(dy)} 格";
            return $"{horizontal}   {vertical}".Trim();
        }
    }

    private static readonly Color Ivory = new(250, 243, 222);
    private static readonly Color Mint = new(134, 219, 184);
    private static readonly Color Gold = new(247, 203, 125);
    private static readonly Color Muted = new(181, 195, 192);
    private readonly Dictionary<HudOreEntry, Destination> _destinations = new();
    private Point _lastTile;
    private readonly List<(HudTrackedMat Item, long Have, Destination? Target)> _missing = new(6);

    public override void OnWorldLoad()
    {
        _hudPollCounter = 30;
        _destinations.Clear();
        _hudOreScan = null;
        _hudOreScanMtime = DateTime.MinValue;
        _hudDragging = _prevHudLeftDown = _handlingEscape = false;
        _stock.Reset();
    }

    private HudTrackedGoal? ActiveGoal()
    {
        // Legacy lists displayed the first item. A list of explicit false flags has no target.
        bool legacy = true;
        foreach (var goal in _hudGoals)
        {
            if (goal.Active == true) return goal;
            if (goal.Active.HasValue) legacy = false;
        }
        return legacy && _hudGoals.Count > 0 ? _hudGoals[0] : null;
    }

    private void DrawNavigationHud()
    {
        if (Main.dedServ || Main.gameMenu || Main.LocalPlayer == null) return;

        if (++_hudPollCounter >= 30)
        {
            _hudPollCounter = 0;
            RefreshHudTrackedGoals();
            RefreshHudOreScan();
        }

        var player = Main.LocalPlayer;
        int tx = (int)Math.Round(player.Center.X / 16f);
        int ty = (int)Math.Round(player.Center.Y / 16f);
        if (_lastTile.X != tx || _lastTile.Y != ty)
        {
            _lastTile = new Point(tx, ty);
            _destinations.Clear();
        }

        var goal = ActiveGoal();
        bool showCoordinates = ModContent.GetInstance<AkashicConfig>().ShowCoordinates;
        const int width = 264, header = 42, coordinateRow = 24;
        if (AkashicBridge.IsOpen || (goal == null && !showCoordinates))
        {
            _hudDragging = false;
            _prevHudLeftDown = Main.mouseLeft;
            return;
        }

        // Without a goal the same draggable card shrinks to one position row.
        if (goal == null)
        {
            const int compactHeight = coordinateRow + 8;
            var compact = PositionTracker(width, compactHeight, compactHeight, canCollapse: false);
            Panel(compact.X, compact.Y, width, compactHeight);
            CoordinateCell(compact.X, compact.Y + 4, width, "当前位置", FormatWorldCoord(tx, ty), Mint);
            return;
        }

        _stock.Update(player, pushToUi: false);
        var target = FindDestination(goal.Name, tx, ty);
        Destination? materialTarget = null;
        bool direct = goal.Materials.Count == 1 && goal.Materials[0].ItemType == goal.ItemType;
        _missing.Clear();
        long have = 0;
        long need = goal.Materials.Count;
        if (direct)
        {
            have = _stock.GetOwnedCount(goal.ItemType);
            need = goal.Materials[0].Count;
        }
        else
        {
            foreach (var mat in goal.Materials)
            {
                long count = _stock.GetOwnedCount(mat.ItemType);
                if (count >= mat.Count) have++;
                else
                {
                    var materialLocation = FindDestination(mat.Name, tx, ty);
                    materialTarget ??= materialLocation;
                    if (_missing.Count < 6) _missing.Add((mat, count, materialLocation));
                }
            }
        }

        var primaryTarget = target ?? materialTarget;
        int coordinates = showCoordinates ? coordinateRow * (primaryTarget.HasValue ? 2 : 1) : 0;
        int body = target.HasValue ? 26 : 0;
        foreach (var row in _missing) body += row.Target.HasValue ? 44 : 26;
        if (body == 0) body = 26;
        int height = header + coordinates + (_hudCollapsed ? 0 : body) + 4;
        bool collapsed = _hudCollapsed;
        var pos = PositionTracker(width, height, header);
        if (collapsed != _hudCollapsed) return;

        int x = pos.X, y = pos.Y;
        Color accent = have >= need ? Mint : Gold;
        Panel(x, y, width, height);
        Icon(goal.ItemType, x + 10, y + 7, 26);
        string progress = direct ? $"{have} / {need}" : $"{have} / {need} 种";
        int qtyWidth = Math.Min(86, TextWidth(progress, .77f));
        Label(goal.Name, x + 44, y + 9, width - qtyWidth - 82, Ivory, .85f);
        Label(progress, x + width - qtyWidth - 31, y + 10, qtyWidth, accent, .77f);
        Fill(x + width - 21, y + 18, 10, 2, Muted);
        if (_hudCollapsed) Fill(x + width - 17, y + 14, 2, 10, Muted);
        Fill(x + 10, y + 37, width - 20, 2, new Color(65, 78, 78));
        int filled = (int)((width - 20) * Math.Clamp((double)have / Math.Max(1, need), 0, 1));
        if (filled > 0) Fill(x + 10, y + 37, filled, 2, accent);
        int rowY = y + header;
        if (showCoordinates)
        {
            CoordinateCell(x, rowY, width, "当前位置", FormatWorldCoord(tx, ty), Mint);
            rowY += coordinateRow;
            if (primaryTarget is { } point)
            {
                CoordinateCell(x, rowY, width, target.HasValue ? "追踪目标" : "所需材料", point.Label, Gold);
                rowY += coordinateRow;
            }
        }
        if (_hudCollapsed) return;

        rowY += 2;
        if (target is { } location)
        {
            Label(showCoordinates ? location.Direction(tx, ty) : location.Label,
                x + 12, rowY, width - 24, Gold, .78f);
            rowY += 26;
        }
        else if (_missing.Count == 0)
        {
            string status = direct ? (have >= need ? "采集目标已达成" : $"还需采集 {need - have} 个") : "合成材料已备齐";
            Label(status, x + 12, rowY, width - 24, accent, .78f);
        }
        foreach (var (mat, count, destination) in _missing)
        {
            Icon(mat.ItemType, x + 11, rowY, 19);
            string qty = $"{count} / {mat.Count}";
            int right = Math.Min(88, TextWidth(qty, .74f));
            Label(mat.Name, x + 38, rowY, width - right - 56, Ivory, .77f);
            Label(qty, x + width - right - 11, rowY, right, Muted, .74f);
            if (destination is { } hint)
            {
                Label(showCoordinates && hint == materialTarget && !target.HasValue ? hint.Direction(tx, ty) : hint.Label,
                    x + 38, rowY + 19, width - 50, Gold, .71f);
                rowY += 18;
            }
            rowY += 26;
        }
    }

    private static void CoordinateCell(int x, int y, int width, string title, string value, Color color)
    {
        Fill(x + 11, y + 6, 2, 12, color);
        Label(title, x + 20, y + 3, 58, color, .72f);
        Label(value, x + 84, y + 2, width - 94, Ivory, .8f);
    }

    private static void Panel(int x, int y, int w, int h)
    {
        Fill(x + 2, y + 3, w - 4, h, Color.Black * .32f);
        Fill(x + 2, y, w - 4, h, new Color(92, 105, 99));
        Fill(x, y + 2, w, h - 4, new Color(92, 105, 99));
        Fill(x + 1, y + 2, w - 2, h - 4, new Color(23, 32, 38));
        Fill(x + 2, y + 1, w - 4, h - 2, new Color(23, 32, 38));
    }

    private static void Fill(int x, int y, int width, int height, Color color) =>
        Main.spriteBatch.Draw(TextureAssets.MagicPixel.Value, new Rectangle(x, y, width, height), color);

    private static int TextWidth(string text, float scale) =>
        (int)Math.Ceiling(FontAssets.MouseText.Value.MeasureString(text).X * scale);

    private static void Label(string text, int x, int y, int width, Color color, float scale)
    {
        if (width <= 0 || text.Length == 0) return;
        var font = FontAssets.MouseText.Value;
        if (TextWidth(text, scale) > width)
        {
            int n = text.Length;
            while (n > 0 && TextWidth(text[..n] + "…", scale) > width) n--;
            text = text[..n] + "…";
        }
        Main.spriteBatch.DrawString(font, text, new Vector2(x, y), color, 0f, Vector2.Zero, scale, SpriteEffects.None, 0f);
    }

    private static void Icon(int type, int x, int y, int size)
    {
        if (type <= ItemID.None || type >= TextureAssets.Item.Length) return;
        Main.instance.LoadItem(type);
        var tex = TextureAssets.Item[type]?.Value;
        if (tex == null || tex.IsDisposed) return;
        var src = Main.itemAnimations[type]?.GetFrame(tex, 0) ?? tex.Bounds;
        float scale = (float)size / Math.Max(1, Math.Max(src.Width, src.Height));
        int w = Math.Max(1, (int)Math.Round(src.Width * scale));
        int h = Math.Max(1, (int)Math.Round(src.Height * scale));
        Main.spriteBatch.Draw(tex, new Rectangle(x + (size - w) / 2, y + (size - h) / 2, w, h), src, Color.White);
    }
}
