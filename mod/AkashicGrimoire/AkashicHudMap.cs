#nullable enable
using System;
using System.Globalization;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using Microsoft.Xna.Framework.Input;
using Terraria;
using Terraria.GameInput;
using Terraria.Map;
using static AkashicGrimoire.AkashicOreScanner;

namespace AkashicGrimoire;

public partial class AkashicOverlaySystem
{
    // 滚轮缩放，只在这次游戏里记得
    private MapZoom _mapZoom;
    private int _hudWheel;
    // 底图四周多画一圈，走动时只移动取样范围，走出这一圈才重画。
    private const int MapSpare = 24;
    private const int SheetWidth = TrackerCard.MapWidth + 2 * MapSpare, SheetHeight = TrackerCard.MapHeight + 2 * MapSpare;
    private readonly Color[] _mapPixels = new Color[SheetWidth * SheetHeight];
    private Texture2D? _mapTexture;
    private int[]? _mapTiles;
    private Point _mapCenter;
    private int _mapAge;

    private void DrawTrackerMap(Rectangle area, Point player, OreSpec ore, Point target)
    {
        int dx = _mapZoom.Pixels(player.X - _mapCenter.X), dy = _mapZoom.Pixels(player.Y - _mapCenter.Y);
        if (_mapTexture == null || _mapTexture.IsDisposed || _mapTiles != ore.Tiles || ++_mapAge >= 60
            || Math.Abs(dx) > MapSpare || Math.Abs(dy) > MapSpare)
        {
            RefreshMapTexture(ore, player);
            dx = dy = 0;
        }
        int block = _mapZoom.Block, wide = area.Width / block, high = area.Height / block;
        var source = new Rectangle((SheetWidth - wide) / 2 + dx, (SheetHeight - high) / 2 + dy, wide, high);
        if (block == 1) Main.spriteBatch.Draw(_mapTexture, area, source, Color.White);
        else
        {
            // 放大时保持方块的边清楚
            Main.spriteBatch.End();
            Main.spriteBatch.Begin(SpriteSortMode.Deferred, null, SamplerState.PointClamp, null, null, null, Main.UIScaleMatrix);
            Main.spriteBatch.Draw(_mapTexture, area, source, Color.White);
            Main.spriteBatch.End();
            Main.spriteBatch.Begin(SpriteSortMode.Deferred, null, null, null, null, null, Main.UIScaleMatrix);
        }

        // 自己站的那一格的中间
        var center = new Point(area.Center.X + block / 2, area.Center.Y + block / 2);
        var delta = new Vector2(_mapZoom.Screen(target.X - player.X), _mapZoom.Screen(target.Y - player.Y));
        float ratio = Math.Max(Math.Abs(delta.X) / (area.Width / 2 - 9), Math.Abs(delta.Y) / (area.Height / 2 - 9));
        var end = delta / Math.Max(1f, ratio);
        float length = end.Length();
        var gold = new Color(255, 214, 120);
        if (length > 6)
        {
            var unit = end / length;
            for (float d = 8; d < length - 8; d += 6)
                Fill(new Rectangle(center.X + (int)(unit.X * d), center.Y + (int)(unit.Y * d), 2, 2), gold);
            int ex = center.X + (int)end.X, ey = center.Y + (int)end.Y;
            if (ratio > 1)
            {
                // 目标在图外，箭头贴边指过去
                var normal = new Vector2(-unit.Y, unit.X);
                for (int i = 0; i <= 7; i++)
                    for (int j = -i / 2; j <= i / 2; j++)
                    {
                        var offset = normal * j - unit * i;
                        Fill(new Rectangle(ex + (int)offset.X, ey + (int)offset.Y, 2, 2), gold);
                    }
            }
            else
            {
                // 四个角框住要挖的那一块，不盖住它
                int r = 6 + block / 2;
                foreach (int sx in new[] { -1, 1 })
                    foreach (int sy in new[] { -1, 1 })
                    {
                        Fill(new Rectangle(ex + (sx < 0 ? -r : r - 3), ey + r * sy, 4, 1), gold);
                        Fill(new Rectangle(ex + r * sx, ey + (sy < 0 ? -r : r - 3), 1, 4), gold);
                    }
            }
        }
        foreach (var (friend, tracked) in AkashicMapMarks.Friends())
        {
            // 好友追踪的只标出来，不连线
            if (tracked is { } goal && Inside(goal.At) is { } mark) Diamond(mark, 5);
            var tile = friend.Center / 16f;
            if (!friend.dead && Inside(new Point((int)tile.X, (int)tile.Y)) is { } spot && !AkashicMapMarks.DrawHead(friend, spot.ToVector2(), HeadScale))
                Diamond(spot, 3);
        }
        if (AkashicMapMarks.DrawHead(Main.LocalPlayer, center.ToVector2(), HeadScale)) return;
        Fill(new Rectangle(center.X - 5, center.Y - 1, 11, 3), Color.Black);
        Fill(new Rectangle(center.X - 1, center.Y - 5, 3, 11), Color.Black);
        Fill(new Rectangle(center.X - 4, center.Y, 9, 1), Color.White);
        Fill(new Rectangle(center.X, center.Y - 4, 1, 9), Color.White);
        Fill(new Rectangle(center.X - 1, center.Y - 1, 3, 3), new Color(232, 72, 72));

        Point? Inside(Point tile)
        {
            var at = new Point(center.X + _mapZoom.Screen(tile.X - player.X), center.Y + _mapZoom.Screen(tile.Y - player.Y));
            return new Rectangle(area.X + 8, area.Y + 8, area.Width - 16, area.Height - 16).Contains(at) ? at : null;
        }
    }

    private const float HeadScale = .6f;

    /// <summary>好友用的青色，与占卜地图上的标记相同。</summary>
    private static void Diamond(Point at, int radius)
    {
        for (int grow = 1; grow >= 0; grow--)
            for (int row = -radius - grow; row <= radius + grow; row++)
            {
                int half = radius + grow - Math.Abs(row);
                Fill(new Rectangle(at.X - half, at.Y + row, 2 * half + 1, 1), grow == 1 ? new Color(14, 9, 9) : new Color(146, 232, 240));
            }
    }

    /// <summary>鼠标在地图上时滚轮用来缩放，不再切换快捷栏。</summary>
    private void ZoomMap(bool over)
    {
        int wheel = Mouse.GetState().ScrollWheelValue, turned = wheel - _hudWheel;
        _hudWheel = wheel;
        if (!over) return;
        PlayerInput.LockVanillaMouseScroll("AkashicGrimoire");
        var next = _mapZoom.Turn(turned == 0 ? 0 : Math.Sign(turned) * Math.Max(1, Math.Abs(turned) / 120));
        if (next == _mapZoom) return;
        _mapZoom = next;
        _mapTiles = null;
    }

    private void RefreshMapTexture(OreSpec ore, Point player)
    {
        _mapCenter = player;
        _mapTiles = ore.Tiles;
        _mapAge = 0;
        int step = _mapZoom.Step, left = player.X - SheetWidth / 2 * step, top = player.Y - SheetHeight / 2 * step;
        for (int y = 0; y < SheetHeight; y++)
            for (int x = 0; x < SheetWidth; x++)
                _mapPixels[y * SheetWidth + x] = Terrain(left + x * step, top + y * step);
        OreMinimap.Mark(_mapPixels, SheetWidth, left, top, ore.Tiles, Main.maxTilesY, ore.IsPointTreasure, MarkColor(ore.ColorHex), _mapZoom);
        if (_mapTexture == null || _mapTexture.IsDisposed)
            _mapTexture = new Texture2D(Main.instance.GraphicsDevice, SheetWidth, SheetHeight);
        _mapTexture.SetData(_mapPixels);
    }

    /// <summary>游戏自己的小地图颜色压暗，没探索过的地方不透露地形。</summary>
    private static Color Terrain(int x, int y)
    {
        if ((uint)x >= Main.maxTilesX || (uint)y >= Main.maxTilesY) return Color.Black;
        var tile = Main.Map[x, y];
        if (tile.Light == 0) return new Color(18, 15, 16);
        var color = MapHelper.GetMapTileXnaColor(ref tile);
        return new Color(14 + color.R / 2, 12 + color.G / 2, 12 + color.B / 2);
    }

    /// <summary>与 native/src/ore_map.rs 的 mark_color 相同：偏暗的矿提亮到能从地形里跳出来。</summary>
    private static Color MarkColor(string hex)
    {
        if (!int.TryParse(hex.AsSpan(1), NumberStyles.HexNumber, CultureInfo.InvariantCulture, out int value)) value = 0xf5c84b;
        int r = value >> 16 & 255, g = value >> 8 & 255, b = value & 255;
        float luma = r * .3f + g * .59f + b * .11f;
        float lift = Math.Max(0, (150 - luma) / (255 - luma));
        int Raise(int v) => (int)(v + (255 - v) * lift);
        return new Color(Raise(r), Raise(g), Raise(b));
    }
}
