#nullable enable
using System;
using System.Collections.Generic;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using Microsoft.Xna.Framework.Input;
using System.Text.Json;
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
    public override void OnWorldUnload()
    {
        _mapBounds = default;
        _cachedOre = null;
        _scanBytes = Array.Empty<byte>();
        _planGoal = null;
        _planScan = null;
        _hudOreScan = null;
        _destinations.Clear();
        var old = _mapTexture;
        _mapTexture = null;
        if (old != null) Main.QueueMainThreadAction(old.Dispose);
    }

    public override void OnWorldLoad()
    {
        if (Main.dedServ) return;
        ResetHudPlan();
        _mapWheel = Mouse.GetState().ScrollWheelValue;
        _mapUnavailable = false;
        _hudPollCounter = 30;
        _destinations.Clear();
        _hudOreScan = null;
        _hudOreScanMtime = DateTime.MinValue;
        _hudDragging = _prevHudLeftDown = _handlingEscape = false;
        _stock.Reset();
    }

    private HudTrackedGoal? ActiveGoal() => _hudGoals.Find(goal => goal.Active);

    private void DrawNavigationHud()
    {
        _mapBounds = default;
        if (Main.dedServ || Main.gameMenu || Main.LocalPlayer == null) return;
        int scroll = Mouse.GetState().ScrollWheelValue;
        int wheel = scroll - _mapWheel;
        _mapWheel = scroll;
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
        if (goal == null) _planGoal = null;
        bool showCoordinates = ModContent.GetInstance<AkashicConfig>().ShowCoordinates;
        const int width = MapWidth + 20, header = 42, coordinateRow = 24;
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
        UpdatePlan(goal);
        var current = _plan.Current;
        var ore = current == null ? null : _hudOreScan?.Ores.Find(o => o.Id == current.OreId);
        var target = ore == null ? null : FindDestination(ore, tx, ty);
        bool direct = goal.Materials.Count == 1 && goal.Materials[0].ItemType == goal.ItemType;
        bool single = direct && !_plan.NeedsSmelting;
        bool done = _plan.Total > 0 && _plan.Ready == _plan.Total;
        bool navigating = target.HasValue && current != null;
        bool showMap = navigating && !_mapHidden && !_hudCollapsed;
        int missingRows = navigating || single ? 0 : Math.Min(6, _plan.Missing.Count);
        int body = navigating ? (single ? 30 : 40) + coordinateRow + (showMap ? MapHeight + 6 : 0)
            : done || single ? 30 : missingRows * 26 + (_plan.Missing.Count > 6 ? 24 : 0);
        int height = header + (showCoordinates ? coordinateRow : 0) + (_hudCollapsed ? 0 : body) + 6;
        bool pressed = Main.mouseLeft && !_prevHudLeftDown && !_hudDragging;
        bool collapsed = _hudCollapsed;
        var pos = PositionTracker(width, height, header);
        if (collapsed != _hudCollapsed) return;

        int x = pos.X, y = pos.Y;
        if (new Rectangle(x,y,width,height).Contains(Main.mouseX,Main.mouseY))
            Main.LocalPlayer.mouseInterface = true;
        Color accent = done ? Mint : Gold;
        Panel(x, y, width, height);
        Icon(goal.ItemType, x + 10, y + 7, 26);
        long have = single ? _stock.GetOwnedCount(goal.ItemType) : _plan.Ready;
        long need = single ? goal.Materials[0].Count : _plan.Total;
        string progress = single ? $"{have} / {need}" : $"{have} / {need} 种";
        int qtyWidth = Math.Min(98, TextWidth(progress, .77f));
        Label(goal.Name, x + 44, y + 9, width - qtyWidth - 82, Ivory, .85f);
        Label(progress, x + width - qtyWidth - 31, y + 10, qtyWidth, accent, .77f);
        Fill(x + width - 21, y + 18, 10, 2, Muted);
        if (_hudCollapsed) Fill(x + width - 17, y + 14, 2, 10, Muted);
        Progress(x + 10, y + 37, width - 20, have, need, accent);
        int rowY = y + header;
        if (_hudCollapsed)
        {
            if (showCoordinates) CoordinateCell(x, rowY, width, "当前位置", FormatWorldCoord(tx, ty), Mint);
            return;
        }

        if (current != null && target is { } location && ore != null)
        {
            if (!single)
            {
                bool multiple = _plan.PendingMinerals > 1;
                if (multiple && HudButton(x + 10, rowY + 3, 24, "<", pressed)) _plan.Cycle(-1);
                if (multiple && HudButton(x + width - 34, rowY + 3, 24, ">", pressed)) _plan.Cycle(1);
                int left = x + (multiple ? 40 : 10);
                int right = x + width - (multiple ? 40 : 10);
                Icon(current.Item.Type, left, rowY + 4, 20);
                string qty = $"{current.Have} / {current.Item.Count}";
                int qw = Math.Min(90, TextWidth(qty, .72f));
                Label(ore.Name, left + 25, rowY + 5, right - left - qw - 30, Ivory, .76f);
                Label(qty, right - qw, rowY + 5, qw, Gold, .72f);
                Progress(x + 10, rowY + 31, width - 20, current.Have, current.Item.Count, Mint);
                rowY += 40;
            }
            string title = location.Exact ? "最近点位" : "最近矿区";
            bool overMap = showMap && new Rectangle(x + 10, rowY + (single ? 30 : 24), MapWidth, MapHeight)
                .Contains(Main.mouseX, Main.mouseY);
            string hint = showCoordinates && (overMap || !showMap) ? location.Label : location.Direction(tx, ty);
            Label($"{title}  {hint}", x + 10, rowY + 3, width - 72, Gold, .69f);
            if (HudButton(x + width - 60, rowY, 50, _mapHidden ? "展开" : "收起", pressed))
                _mapHidden = !_mapHidden;
            rowY += single ? 30 : 24;
            if (showMap)
            {
                DrawTrackerMap(x + 10, rowY, tx, ty, ore, location, wheel);
                rowY += MapHeight + 6;
            }
        }
        else if (done || single)
        {
            string status = done ? single ? "采集目标已达成" : _plan.NeedsSmelting ? "原料已齐，可冶炼" : "合成材料已备齐"
                : $"还需采集 {Math.Max(0, need - have)} 个";
            Label(status, x + 12, rowY + 4, width - 99, accent, .77f);
            if (HudButton(x + width - 82, rowY + 2, 72, single ? "查物品" : "查合成", pressed))
                AkashicBridge.SendLookup(JsonSerializer.Serialize(new { type = "lookup", target = new { kind = "item", name = goal.Name } }));
            rowY += 30;
        }
        else
        {
            for (int i = 0; i < missingRows; i++)
            {
                var missing = _plan.Missing[i];
                Icon(missing.Item.Type, x + 11, rowY + 2, 19);
                string qty = $"{missing.Have} / {missing.Item.Count}";
                int right = Math.Min(90, TextWidth(qty, .74f));
                Label(missing.Item.Name, x + 38, rowY, width - right - 56, Ivory, .77f);
                Label(qty, x + width - right - 11, rowY, right, Muted, .74f);
                rowY += 26;
            }
            if (_plan.Missing.Count > 6)
            {
                Label($"另缺 {_plan.Missing.Count - 6} 种材料", x + 12, rowY, width - 24, Muted, .72f);
                rowY += 24;
            }
        }
        if (showCoordinates)
            CoordinateCell(x, rowY, width, "当前位置", FormatWorldCoord(tx, ty), Mint);
    }

    private static void Progress(int x, int y, int width, long have, long need, Color color)
    {
        Fill(x, y, width, 2, new Color(65, 78, 78));
        int filled = (int)(width * Math.Clamp((double)have / Math.Max(1, need), 0, 1));
        if (filled > 0) Fill(x, y, filled, 2, color);
    }

    private static bool HudButton(int x, int y, int width, string text, bool pressed)
    {
        bool hover = new Rectangle(x, y, width, 21).Contains(Main.mouseX, Main.mouseY);
        Fill(x, y, width, 21, hover ? new Color(58, 90, 88) : new Color(43, 58, 65));
        Label(text, x + (width - TextWidth(text, .71f)) / 2, y + 1, width, hover ? Mint : Ivory, .71f);
        return hover && pressed;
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
