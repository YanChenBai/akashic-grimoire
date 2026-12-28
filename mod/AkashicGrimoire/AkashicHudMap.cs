#nullable enable
using System;
using AkashicGrimoire.Native;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using Terraria;
using Terraria.GameInput;

namespace AkashicGrimoire;

public partial class AkashicOverlaySystem
{
    private const int MapWidth = 256, MapHeight = 144;
    private byte[] _scanBytes = Array.Empty<byte>();
    private byte[]? _mapPixels;
    private Texture2D? _mapTexture;
    private HudOreEntry? _cachedOre;
    private Rectangle _mapBounds;
    private Point _mapCenter;
    private bool _mapHidden;
    private bool _mapUnavailable;
    private float _tilesPerPixel = 2f;
    private int _mapWheel;

    private void DrawTrackerMap(int x, int y, int tx, int ty, HudOreEntry ore, Destination target, int wheel)
    {
        _mapBounds = new Rectangle(x, y, MapWidth, MapHeight);
        if (_mapBounds.Contains(Main.mouseX, Main.mouseY))
        {
            Main.LocalPlayer.mouseInterface = true;
            PlayerInput.LockVanillaMouseScroll("AkashicGrimoire");
            if (wheel != 0)
            {
                float next = Math.Clamp(_tilesPerPixel * (wheel > 0 ? .5f : 2f), .5f, 4f);
                if (next != _tilesPerPixel) _cachedOre = null;
                _tilesPerPixel = next;
            }
        }

        // 512 × 288 的底图只在缓存边界、换矿、缩放或快照更新后重建。
        float scale = _tilesPerPixel;
        int dx = (int)Math.Round((tx - _mapCenter.X) / scale);
        int dy = (int)Math.Round((ty - _mapCenter.Y) / scale);
        if (!_mapUnavailable && (_cachedOre != ore || _mapTexture == null || _mapTexture.IsDisposed
            || Math.Abs(dx) >= MapWidth / 2 || Math.Abs(dy) >= MapHeight / 2))
        {
            if (RefreshMapTexture(ore, tx, ty))
            {
                _mapCenter = new Point(tx, ty);
                _cachedOre = ore;
                dx = dy = 0;
            }
            else _mapUnavailable = true;
        }
        if (_mapUnavailable || _mapTexture == null)
        {
            Label("请更新客户端运行库", x + 12, y + 56, 216, Gold, .8f);
            return;
        }
        var source = new Rectangle(MapWidth / 2 + dx, MapHeight / 2 + dy, MapWidth, MapHeight);
        Main.spriteBatch.Draw(_mapTexture, _mapBounds, source, Color.White);

        int cx = x + MapWidth / 2, cy = y + MapHeight / 2;
        var delta = new Vector2(target.X - tx, target.Y - ty) / scale;
        float ratio = Math.Max(Math.Abs(delta.X) / (MapWidth / 2 - 9), Math.Abs(delta.Y) / (MapHeight / 2 - 9));
        var end = delta / Math.Max(1f, ratio);
        float length = end.Length();
        if (length > 6)
        {
            var unit = end / length;
            for (float d = 8; d < length - 6; d += 6)
                Fill(cx + (int)(unit.X * d), cy + (int)(unit.Y * d), 2, 2, Gold);
            int ex = cx + (int)end.X, ey = cy + (int)end.Y;
            if (ratio > 1)
            {
                var normal = new Vector2(-unit.Y, unit.X);
                for (int i = 0; i <= 6; i++)
                    for (int j = -i / 2; j <= i / 2; j++)
                    {
                        var offset = normal * j - unit * i;
                        Fill(ex + (int)offset.X, ey + (int)offset.Y, 2, 2, Gold);
                    }
            }
            else
            {
                for (int i = -5; i <= 5; i++)
                {
                    int inset = 5 - Math.Abs(i);
                    Fill(ex + i, ey - inset, 1, 1, Gold);
                    Fill(ex + i, ey + inset, 1, 1, Gold);
                }
            }
        }

        Fill(cx - 5, cy - 1, 11, 3, Color.Black);
        Fill(cx - 1, cy - 5, 3, 11, Color.Black);
        Fill(cx - 5, cy, 11, 1, Ivory);
        Fill(cx, cy - 5, 1, 11, Ivory);
        Fill(cx - 1, cy - 1, 3, 3, new Color(255, 82, 74));
        Fill(x + 5, y + MapHeight - 22, 66, 18, Color.Black * .76f);
        Label($"宽 {MapWidth * scale:0} 格", x + 9, y + MapHeight - 21, 60, Muted, .64f);
    }

    private bool RefreshMapTexture(HudOreEntry ore, int tx, int ty)
    {
        int index = _hudOreScan?.Ores.IndexOf(ore) ?? -1;
        if (index < 0) return false;
        _mapPixels ??= new byte[MapWidth * MapHeight * 16];
        try
        {
            if (AkashicNative.HudMap(_scanBytes, (nuint)_scanBytes.Length, (nuint)index, tx, ty,
                _tilesPerPixel, _mapPixels, (nuint)_mapPixels.Length) != 1) return false;
        }
        catch (Exception ex) when (ex is EntryPointNotFoundException or DllNotFoundException or BadImageFormatException)
        {
            Mod.Logger.Warn("Tracker map unavailable", ex);
            return false;
        }
        if (_mapTexture == null || _mapTexture.IsDisposed)
            _mapTexture = new Texture2D(Main.instance.GraphicsDevice, MapWidth * 2, MapHeight * 2);
        _mapTexture.SetData(_mapPixels);
        return true;
    }
}
