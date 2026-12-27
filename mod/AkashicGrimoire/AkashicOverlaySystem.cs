#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.Json;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using Microsoft.Xna.Framework.Input;
using ReLogic.Graphics;
using Terraria;
using Terraria.Audio;
using Terraria.GameContent;
using Terraria.GameInput;
using Terraria.ID;
using Terraria.ModLoader;
using Terraria.UI;
using Terraria.UI.Chat;
using AkashicGrimoire.Native;

namespace AkashicGrimoire;

/// <summary>
/// Renders the PocketJS RGBA8888 framebuffer directly into a FNA <see cref="Texture2D"/>
/// inside Terraria's interface pass (works in exclusive fullscreen, zero external window/taskbar).
/// </summary>
public class AkashicOverlaySystem : ModSystem
{
    private const int LogicalW = 1080;
    private const int LogicalH = 760;

    private readonly CraftingStock _stock = new();
    private Texture2D? _texture;
    private byte[]? _rgbaBuffer;
    private int _texW;
    private int _texH;
    private KeyboardState _prevKeyState;
    private int _prevScrollWheel;
    private int _zoomOffset;
    private int _configuredZoom;
    private bool _liveSpritesEnabled;
    private bool _loggedViewport;
    private Color[] _spriteColorScratch = Array.Empty<Color>();
    private byte[] _spriteByteScratch = Array.Empty<byte>();
    private List<HudTrackedGoal> _hudGoals = new();
    private DateTime _hudGoalsMtime = DateTime.MinValue;
    private HudOreScan? _hudOreScan;
    private DateTime _hudOreScanMtime = DateTime.MinValue;
    private int _hudPollCounter;
    private bool _hudCollapsed;
    private bool _prevHudLeftDown;
    private int _hudX = -1;
    private int _hudY = 295;
    private bool _hudPosLoaded;
    private bool _hudDragging;
    private bool _hudDragMoved;
    private int _hudDragStartMouseX;
    private int _hudDragStartMouseY;
    private int _hudDragStartX;
    private int _hudDragStartY;

    private sealed class HudTrackedMat
    {
        public int ItemType { get; set; }
        public string Name { get; set; } = "";
        public int Count { get; set; }
    }

    private sealed class HudTrackedGoal
    {
        public string Id { get; set; } = "";
        public int ItemType { get; set; }
        public string Name { get; set; } = "";
        public List<HudTrackedMat> Materials { get; set; } = new();
    }

    private sealed class HudOreEntry
    {
        public string Name { get; set; } = "";
        public string ItemName { get; set; } = "";
        public int[] Grid { get; set; } = Array.Empty<int>();
        public int[]? Points { get; set; }
    }

    private sealed class HudOreScan
    {
        public int MaxTilesX { get; set; }
        public int MaxTilesY { get; set; }
        public int GridW { get; set; }
        public int GridH { get; set; }
        public float SurfaceY { get; set; }
        public float RockY { get; set; }
        public float HellY { get; set; }
        public List<HudOreEntry> Ores { get; set; } = new();
    }

    private sealed class HudPosRecord
    {
        public int X { get; set; }
        public int Y { get; set; }
    }

    public override void PostSetupRecipes()
    {
        if (!Main.dedServ)
            _stock.PrepareRules();
    }

    public override void Unload()
    {
        if (!Main.dedServ)
        {
            var tex = _texture;
            _texture = null;
            Main.QueueMainThreadAction(() => tex?.Dispose());
        }
        _rgbaBuffer = null;
    }

    public override void PostUpdateInput()
    {
        if (Main.dedServ || !AkashicBridge.IsOpen)
            return;

        // Completely lock Terraria's hotbar scroll wheel & hotbar number keys while grimoire is open
        PlayerInput.LockVanillaMouseScroll("AkashicGrimoire");
        PlayerInput.WritingText = true;
    }

    public override void ModifyInterfaceLayers(List<GameInterfaceLayer> layers)
    {
        if (Main.dedServ) return;

        int mouseTextIdx = layers.FindIndex(layer => layer.Name.Equals("Vanilla: Mouse Text"));
        int insertIdx = mouseTextIdx >= 0 ? mouseTextIdx : layers.Count;

        layers.Insert(insertIdx, new LegacyGameInterfaceLayer(
            "AkashicGrimoire: Corner Tracker HUD",
            delegate
            {
                if (!AkashicBridge.IsOpen)
                {
                    DrawCornerTrackerHud();
                }
                return true;
            },
            InterfaceScaleType.UI));

        layers.Insert(insertIdx + 1, new LegacyGameInterfaceLayer(
            "AkashicGrimoire: Grimoire Overlay",
            delegate
            {
                if (AkashicBridge.IsOpen)
                {
                    DrawGrimoireOverlay();
                }
                else
                {
                    _prevScrollWheel = Mouse.GetState().ScrollWheelValue;
                    _prevKeyState = Keyboard.GetState();
                }
                return true;
            },
            InterfaceScaleType.None));
    }

    private void DrawGrimoireOverlay()
    {
        if (!AkashicBridge.EnsureInitialized())
            return;

        if (!_liveSpritesEnabled)
        {
            AkashicNative.wiki_pocket_set_live_sprites(1);
            _liveSpritesEnabled = true;
        }

        _stock.Update(Main.LocalPlayer);
        DrainLiveSpriteRequests();

        int w = (int)AkashicNative.wiki_pocket_width();
        int h = (int)AkashicNative.wiki_pocket_height();
        if (w <= 0 || h <= 0)
            return;

        bool needsInitialUpload = false;
        if (_texture == null || _texture.IsDisposed || _texW != w || _texH != h)
        {
            _texture?.Dispose();
            _texture = new Texture2D(Main.graphics.GraphicsDevice, w, h, false, SurfaceFormat.Color);
            _rgbaBuffer = new byte[w * h * 4];
            _texW = w;
            _texH = h;
            needsInitialUpload = true;
        }

        // Use GraphicsDevice.Viewport directly under InterfaceScaleType.None (Matrix.Identity),
        // and map Terraria's DPI-aware Main.mouseX/Y into that exact viewport space so 4K High-DPI
        // and borderless fullscreen never drift or clip off-center.
        var vp = Main.graphics.GraphicsDevice.Viewport;
        int viewW = vp.Width > 0 ? vp.Width : Main.screenWidth;
        int viewH = vp.Height > 0 ? vp.Height : Main.screenHeight;

        var mouseState = Mouse.GetState();
        int scrollDelta = mouseState.ScrollWheelValue - _prevScrollWheel;
        _prevScrollWheel = mouseState.ScrollWheelValue;

        int mx = Main.screenWidth > 0
            ? (int)Math.Round(Main.mouseX * (viewW / (float)Main.screenWidth))
            : Main.mouseX;
        int my = Main.screenHeight > 0
            ? (int)Math.Round(Main.mouseY * (viewH / (float)Main.screenHeight))
            : Main.mouseY;

        int configuredZoom = ModContent.GetInstance<AkashicConfig>().BookScale;
        if (_configuredZoom != configuredZoom)
        {
            _configuredZoom = configuredZoom;
            _zoomOffset = 0;
        }

        var keyboard = Keyboard.GetState();
        bool ctrl = keyboard.IsKeyDown(Keys.LeftControl) || keyboard.IsKeyDown(Keys.RightControl);
        var viewport = new BookViewport(viewW, viewH, LogicalW, LogicalH, Main.UIScale);
        int zoom = configuredZoom + _zoomOffset;
        var destRect = viewport.Bounds(zoom);

        if (!_loggedViewport)
        {
            _loggedViewport = true;
            Mod.Logger.Info(
                $"[AkashicGrimoire] Viewport={viewW}x{viewH}, Main.screen={Main.screenWidth}x{Main.screenHeight}, UIScale={Main.UIScale:F2}, dest={destRect}");
        }

        // 缩小时鼠标可能离开书页，按缩放前的范围拦截滚轮，再用新范围计算命中。
        if (ctrl && scrollDelta != 0 && destRect.Contains(mx, my))
        {
            int steps = Math.Sign(scrollDelta) * Math.Max(1, Math.Abs(scrollDelta) / 120);
            int next = viewport.AdjustZoom(zoom, steps);
            _zoomOffset = next - configuredZoom;
            destRect = viewport.Bounds(next);
            scrollDelta = 0;
        }

        // Preserve capture outside the book, including the actual release coordinate.
        float localX = (mx - destRect.X) * (float)LogicalW / destRect.Width;
        float localY = (my - destRect.Y) * (float)LogicalH / destRect.Height;
        AkashicNative.wiki_pocket_mouse(localX, localY, mouseState.LeftButton == ButtonState.Pressed ? 1 : 0);
        if (destRect.Contains(mx, my))
        {
            Main.LocalPlayer.mouseInterface = true;
            if (scrollDelta != 0)
                AkashicNative.wiki_pocket_wheel(-scrollDelta * 0.45f);
        }

        ForwardKeyboard(keyboard);

        // Non-blocking async 60Hz tick & partial-rect GPU upload (0 bytes uploaded on idle frames,
        // minimal dirty row band when typing/scrolling, zero main-thread blocking on worker frames!)
        int dirty = AkashicNative.wiki_pocket_tick_async();
        if ((dirty != 0 || needsInitialUpload) && _rgbaBuffer != null)
        {
            if (AkashicNative.wiki_pocket_copy_dirty_rgba(
                    _rgbaBuffer,
                    (nuint)_rgbaBuffer.Length,
                    needsInitialUpload ? 1 : 0,
                    out uint y0,
                    out uint y1) != 0 && y1 > y0 && y1 <= (uint)_texH)
            {
                int stride = _texW * 4;
                int startByte = (int)y0 * stride;
                int byteCount = (int)(y1 - y0) * stride;
                if (y0 == 0 && y1 == (uint)_texH)
                {
                    _texture.SetData(_rgbaBuffer);
                }
                else
                {
                    _texture.SetData(
                        0,
                        new Rectangle(0, (int)y0, _texW, (int)(y1 - y0)),
                        _rgbaBuffer,
                        startByte,
                        byteCount);
                }
            }
        }

        // Play authentic Terraria vanilla sound effects
        uint sfxMask = AkashicNative.wiki_pocket_take_sfx();
        if (sfxMask != 0)
        {
            PlayPendingSfx(sfxMask);
        }

        // Handle user-triggered full-world fuzzy ore scan request on a background thread
        if (AkashicNative.wiki_pocket_take_scan_request() != 0)
        {
            AkashicOreNetSync.RequestRescan();
        }

        Main.spriteBatch.Draw(_texture, destRect, Color.White);
    }

    /// <summary>
    /// Draws a crisp, draggable dark-mahogany Crafting Checklist HUD while the main grimoire is closed,
    /// showing live backpack + Magic Storage counts, live player coordinates, and nearest mineral hints.
    /// </summary>
    private void DrawCornerTrackerHud()
    {
        if (Main.dedServ || Main.gameMenu || Main.LocalPlayer == null)
            return;

        if (++_hudPollCounter >= 30)
        {
            _hudPollCounter = 0;
            RefreshHudTrackedGoals();
            RefreshHudOreScan();
        }
        if (_hudGoals.Count == 0)
            return;

        EnsureHudPosLoaded();
        _stock.Update(Main.LocalPlayer, pushToUi: false);

        var goal = _hudGoals[0];
        var missing = new List<(HudTrackedMat mat, long have, string? oreHint)>(6);
        int readyCount = 0;
        int playerTx = Math.Clamp((int)(Main.LocalPlayer.Center.X / 16f), 0, Math.Max(1, Main.maxTilesX - 1));
        int playerTy = Math.Clamp((int)(Main.LocalPlayer.Center.Y / 16f), 0, Math.Max(1, Main.maxTilesY - 1));

        foreach (var m in goal.Materials)
        {
            long have = _stock.GetOwnedCount(m.ItemType);
            if (have >= m.Count) readyCount++;
            else if (missing.Count < 6)
            {
                string? hint = FindNearestOreHintForHud(m.Name, playerTx, playerTy);
                missing.Add((m, have, hint));
            }
        }

        const int cardW = 286;
        const int headerH = 30;
        const int coordBarH = 22;
        const int matRowH = 23;
        const int hintRowH = 18;
        const int footerH = 22;

        int bodyH = 0;
        if (missing.Count == 0)
        {
            bodyH = 28;
        }
        else
        {
            foreach (var item in missing)
            {
                bodyH += matRowH + (item.oreHint != null ? hintRowH : 0);
            }
        }

        int cardH = _hudCollapsed
            ? headerH
            : headerH + coordBarH + 6 + bodyH + footerH;

        if (_hudX < 0)
        {
            _hudX = Math.Max(12, Main.screenWidth - cardW - 18);
        }
        int x = Math.Clamp(_hudX, 8, Math.Max(8, Main.screenWidth - cardW - 8));
        int y = Math.Clamp(_hudY, 8, Math.Max(8, Main.screenHeight - cardH - 8));
        _hudX = x;
        _hudY = y;

        var cardRect = new Rectangle(x, y, cardW, cardH);
        var headerRect = new Rectangle(x, y, cardW, headerH);

        // Drag title bar to reposition anywhere; quick click on title bar toggles collapse!
        bool leftDown = Main.mouseLeft;
        bool pressedNow = leftDown && !_prevHudLeftDown;
        bool releasedNow = !leftDown && _prevHudLeftDown;
        _prevHudLeftDown = leftDown;

        if (headerRect.Contains(Main.mouseX, Main.mouseY) || _hudDragging)
        {
            Main.LocalPlayer.mouseInterface = true;
        }

        if (pressedNow && headerRect.Contains(Main.mouseX, Main.mouseY))
        {
            _hudDragging = true;
            _hudDragMoved = false;
            _hudDragStartMouseX = Main.mouseX;
            _hudDragStartMouseY = Main.mouseY;
            _hudDragStartX = x;
            _hudDragStartY = y;
        }
        else if (_hudDragging && leftDown)
        {
            int dx = Main.mouseX - _hudDragStartMouseX;
            int dy = Main.mouseY - _hudDragStartMouseY;
            if (Math.Abs(dx) >= 4 || Math.Abs(dy) >= 4)
            {
                _hudDragMoved = true;
                _hudX = Math.Clamp(_hudDragStartX + dx, 8, Math.Max(8, Main.screenWidth - cardW - 8));
                _hudY = Math.Clamp(_hudDragStartY + dy, 8, Math.Max(8, Main.screenHeight - cardH - 8));
                x = _hudX;
                y = _hudY;
                cardRect = new Rectangle(x, y, cardW, cardH);
                headerRect = new Rectangle(x, y, cardW, headerH);
            }
        }
        else if (_hudDragging && releasedNow)
        {
            _hudDragging = false;
            if (_hudDragMoved)
            {
                SaveHudPos(_hudX, _hudY);
            }
            else if (headerRect.Contains(Main.mouseX, Main.mouseY))
            {
                _hudCollapsed = !_hudCollapsed;
                SoundEngine.PlaySound(SoundID.MenuTick);
            }
        }

        Texture2D px = TextureAssets.MagicPixel.Value;
        // High-contrast dark antique mahogany card + warm brass trim (razor-sharp with Terraria MouseText!)
        Main.spriteBatch.Draw(px, new Rectangle(x - 2, y - 2, cardW + 4, cardH + 4), new Color(18, 12, 8, 240));
        Main.spriteBatch.Draw(px, new Rectangle(x - 1, y - 1, cardW + 2, cardH + 2), new Color(196, 154, 84, 235));
        Main.spriteBatch.Draw(px, cardRect, new Color(28, 20, 15, 228));
        Main.spriteBatch.Draw(px, headerRect, new Color(142, 34, 34, 240));
        Main.spriteBatch.Draw(px, new Rectangle(x, y + headerH - 1, cardW, 1), new Color(212, 168, 92, 220));

        var font = FontAssets.MouseText.Value;
        string goalName = goal.Name.Length > 10 ? goal.Name[..10] + "…" : goal.Name;
        string title = $"★ {goalName} ({readyCount}/{goal.Materials.Count})";
        ChatManager.DrawColorCodedStringWithShadow(
            Main.spriteBatch, font, title, new Vector2(x + 9, y + 6),
            new Color(255, 248, 232), 0f, Vector2.Zero, new Vector2(0.84f));

        string toggleGlyph = _hudCollapsed ? "[+]" : "[-]";
        ChatManager.DrawColorCodedStringWithShadow(
            Main.spriteBatch, font, toggleGlyph, new Vector2(x + cardW - 30, y + 6),
            new Color(255, 224, 148), 0f, Vector2.Zero, new Vector2(0.82f));

        if (_hudCollapsed)
            return;

        // Live player compass + depth coordinates strip
        int coordY = y + headerH;
        Main.spriteBatch.Draw(px, new Rectangle(x, coordY, cardW, coordBarH), new Color(42, 30, 22, 225));
        Main.spriteBatch.Draw(px, new Rectangle(x, coordY + coordBarH - 1, cardW, 1), new Color(110, 82, 52, 180));
        string playerCoord = FormatWorldCoord(playerTx, playerTy);
        ChatManager.DrawColorCodedStringWithShadow(
            Main.spriteBatch, font, $"当前坐标: {playerCoord}", new Vector2(x + 9, coordY + 3),
            new Color(255, 224, 142), 0f, Vector2.Zero, new Vector2(0.76f));

        int ry = coordY + coordBarH + 5;
        if (missing.Count == 0)
        {
            ChatManager.DrawColorCodedStringWithShadow(
                Main.spriteBatch, font, "✓ 全部材料已备齐！按 F6 查看合成",
                new Vector2(x + 10, ry + 2), new Color(122, 232, 152), 0f, Vector2.Zero, new Vector2(0.80f));
        }
        else
        {
            foreach (var (m, have, oreHint) in missing)
            {
                if (m.ItemType > ItemID.None && m.ItemType < TextureAssets.Item.Length)
                {
                    Main.instance.LoadItem(m.ItemType);
                    var itex = TextureAssets.Item[m.ItemType]?.Value;
                    if (itex != null && !itex.IsDisposed)
                    {
                        var anim = Main.itemAnimations[m.ItemType];
                        Rectangle src = anim != null ? anim.GetFrame(itex, 0) : itex.Bounds;
                        float s = Math.Min(18f / Math.Max(1, src.Width), 18f / Math.Max(1, src.Height));
                        int dw = Math.Max(4, (int)Math.Round(src.Width * s));
                        int dh = Math.Max(4, (int)Math.Round(src.Height * s));
                        Main.spriteBatch.Draw(itex, new Rectangle(x + 8 + (18 - dw) / 2, ry + (18 - dh) / 2, dw, dh), src, Color.White);
                    }
                }
                string label = m.Name.Length > 11 ? m.Name[..11] + "…" : m.Name;
                ChatManager.DrawColorCodedStringWithShadow(
                    Main.spriteBatch, font, label, new Vector2(x + 32, ry + 1),
                    new Color(252, 242, 222), 0f, Vector2.Zero, new Vector2(0.82f));
                string qty = $"{have}/{m.Count}";
                Vector2 qSize = font.MeasureString(qty) * 0.82f;
                ChatManager.DrawColorCodedStringWithShadow(
                    Main.spriteBatch, font, qty, new Vector2(x + cardW - qSize.X - 9, ry + 1),
                    new Color(255, 146, 128), 0f, Vector2.Zero, new Vector2(0.82f));
                ry += matRowH;

                if (oreHint != null)
                {
                    ChatManager.DrawColorCodedStringWithShadow(
                        Main.spriteBatch, font, oreHint, new Vector2(x + 32, ry - 2),
                        new Color(240, 200, 118), 0f, Vector2.Zero, new Vector2(0.72f));
                    ry += hintRowH;
                }
            }
        }

        string footer = _hudGoals.Count > 1
            ? $"拖动顶栏移动 · 共 {_hudGoals.Count} 项追踪 · F6 管理"
            : "拖动顶栏移动 · 点击折叠 · F6 管理";
        ChatManager.DrawColorCodedStringWithShadow(
            Main.spriteBatch, font, footer, new Vector2(x + 9, y + cardH - footerH + 3),
            new Color(196, 174, 140), 0f, Vector2.Zero, new Vector2(0.72f));
    }

    private static string FormatWorldCoord(int tx, int ty)
    {
        int midX = Main.maxTilesX / 2;
        int surfY = (int)Main.worldSurface;
        int rockY = (int)Main.rockLayer;
        int hellY = Math.Max(rockY + 50, Main.maxTilesY - 200);
        int dx = tx - midX;
        int dy = ty - surfY;
        string h = Math.Abs(dx) < 15 ? "中心" : (dx < 0 ? $"西{Math.Abs(dx)}" : $"东{dx}");
        string v = ty >= hellY ? $"地狱{Math.Abs(dy)}"
            : ty >= rockY ? $"洞穴{Math.Abs(dy)}"
            : dy >= 0 ? $"地下{dy}"
            : $"高空{Math.Abs(dy)}";
        return $"{h} · {v}";
    }

    private string? FindNearestOreHintForHud(string matName, int playerTx, int playerTy)
    {
        var scan = _hudOreScan;
        if (scan == null || scan.Ores.Count == 0 || scan.MaxTilesX <= 0 || scan.MaxTilesY <= 0)
            return null;

        HudOreEntry? ore = null;
        foreach (var o in scan.Ores)
        {
            if (string.Equals(o.ItemName, matName, StringComparison.OrdinalIgnoreCase)
                || string.Equals(o.Name, matName, StringComparison.OrdinalIgnoreCase)
                || (o.Name.Contains(matName, StringComparison.OrdinalIgnoreCase) && matName.Length >= 2))
            {
                ore = o;
                break;
            }
        }
        if (ore == null)
            return null;

        int bestTx = -1;
        int bestTy = -1;
        double bestDist2 = double.MaxValue;

        if (ore.Points is { Length: >= 2 })
        {
            for (int i = 0; i + 1 < ore.Points.Length; i += 2)
            {
                int tx = ore.Points[i] + 1;
                int ty = ore.Points[i + 1] + 1;
                double d2 = (double)(tx - playerTx) * (tx - playerTx) + (double)(ty - playerTy) * (ty - playerTy);
                if (d2 < bestDist2)
                {
                    bestDist2 = d2;
                    bestTx = tx;
                    bestTy = ty;
                }
            }
        }
        else if (ore.Grid.Length >= scan.GridW * scan.GridH && scan.GridW > 0 && scan.GridH > 0)
        {
            // Pick nearest rich cell (preferring cells >= 25% of max density, fallback to nearest nonzero)
            int maxV = 0;
            for (int i = 0; i < ore.Grid.Length; i++)
                if (ore.Grid[i] > maxV) maxV = ore.Grid[i];
            int thresh = Math.Max(4, maxV / 4);

            for (int pass = 0; pass < 2 && bestTx < 0; pass++)
            {
                int minV = pass == 0 ? thresh : 1;
                for (int gy = 0; gy < scan.GridH; gy++)
                {
                    int row = gy * scan.GridW;
                    for (int gx = 0; gx < scan.GridW; gx++)
                    {
                        if (ore.Grid[row + gx] < minV) continue;
                        int tx = (int)((gx + 0.5f) / scan.GridW * scan.MaxTilesX);
                        int ty = (int)((gy + 0.5f) / scan.GridH * scan.MaxTilesY);
                        double d2 = (double)(tx - playerTx) * (tx - playerTx) + (double)(ty - playerTy) * (ty - playerTy);
                        if (d2 < bestDist2)
                        {
                            bestDist2 = d2;
                            bestTx = tx;
                            bestTy = ty;
                        }
                    }
                }
            }
        }

        if (bestTx < 0)
            return null;

        int dx = bestTx - playerTx;
        int dy = bestTy - playerTy;
        int rx = ((Math.Abs(dx) + 5) / 10) * 10;
        int ry = ((Math.Abs(dy) + 5) / 10) * 10;
        string rel = (rx < 10, ry < 10) switch
        {
            (true, true) => "就在附近",
            (false, true) => dx < 0 ? $"西{rx}格" : $"东{rx}格",
            (true, false) => dy < 0 ? $"上{ry}格" : $"下{ry}格",
            (false, false) => $"{(dx < 0 ? $"西{rx}" : $"东{rx}")}·{(dy < 0 ? $"上{ry}" : $"下{ry}")}"
        };
        return $"→ {rel} ({FormatWorldCoord(bestTx, bestTy)})";
    }

    private void EnsureHudPosLoaded()
    {
        if (_hudPosLoaded)
            return;
        _hudPosLoaded = true;
        try
        {
            string path = Path.Combine(AkashicBridge.GetWebRootDir(), "data", "hud_pos.json");
            if (!File.Exists(path)) return;
            var rec = JsonSerializer.Deserialize<HudPosRecord>(
                File.ReadAllText(path),
                new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            if (rec != null && rec.X >= 0 && rec.Y >= 0)
            {
                _hudX = rec.X;
                _hudY = rec.Y;
            }
        }
        catch
        {
            // Use default right-margin position
        }
    }

    private static void SaveHudPos(int x, int y)
    {
        try
        {
            string dir = Path.Combine(AkashicBridge.GetWebRootDir(), "data");
            Directory.CreateDirectory(dir);
            string path = Path.Combine(dir, "hud_pos.json");
            File.WriteAllText(path, JsonSerializer.Serialize(new HudPosRecord { X = x, Y = y }));
        }
        catch
        {
            // Non-fatal
        }
    }

    private void RefreshHudOreScan()
    {
        try
        {
            string path = Path.Combine(AkashicBridge.GetWebRootDir(), "data", "ore_scan.json");
            if (!File.Exists(path)) return;
            DateTime mtime = File.GetLastWriteTimeUtc(path);
            if (mtime == _hudOreScanMtime) return;
            _hudOreScanMtime = mtime;
            var opts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
            _hudOreScan = JsonSerializer.Deserialize<HudOreScan>(File.ReadAllText(path), opts);
        }
        catch
        {
            // Ignore transient scan write contention
        }
    }

    private void RefreshHudTrackedGoals()
    {
        try
        {
            string path = Path.Combine(AkashicBridge.GetWebRootDir(), "data", "tracked_goals.json");
            if (!File.Exists(path))
            {
                _hudGoals.Clear();
                return;
            }
            DateTime mtime = File.GetLastWriteTimeUtc(path);
            if (mtime == _hudGoalsMtime)
                return;
            _hudGoalsMtime = mtime;

            string text = File.ReadAllText(path);
            var opts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
            _hudGoals = JsonSerializer.Deserialize<List<HudTrackedGoal>>(text, opts) ?? new();
        }
        catch
        {
            // Keep previous goals on transient read contention
        }
    }

    /// <summary>
    /// Serves item textures not found on disk directly from Terraria's live `TextureAssets.Item`
    /// at a 1-per-frame GPU readback budget (prevents GPU pipeline stalls while covering 100% of mods).
    /// </summary>
    private void DrainLiveSpriteRequests()
    {
        for (int served = 0; served < 1; served++)
        {
            int itemType = AkashicNative.wiki_pocket_poll_sprite_request();
            if (itemType <= 0)
                break;

            if (itemType >= TextureAssets.Item.Length)
            {
                AkashicNative.wiki_pocket_upload_sprite_rgba(itemType, Array.Empty<byte>(), 0, 0, 0);
                continue;
            }

            try
            {
                Main.instance.LoadItem(itemType);
                var asset = TextureAssets.Item[itemType];
                var tex = asset?.Value;
                if (tex == null || tex.IsDisposed || tex.Width <= 0 || tex.Height <= 0)
                {
                    AkashicNative.wiki_pocket_upload_sprite_rgba(itemType, Array.Empty<byte>(), 0, 0, 0);
                    continue;
                }

                // For animated items (Souls, Gels, Calamity weapons, etc.), extract Frame 0 only
                var anim = Main.itemAnimations[itemType];
                Rectangle frame = anim != null ? anim.GetFrame(tex, 0) : tex.Bounds;
                int fw = Math.Clamp(frame.Width, 1, tex.Width);
                int fh = Math.Clamp(frame.Height, 1, tex.Height);
                int fx = Math.Clamp(frame.X, 0, tex.Width - fw);
                int fy = Math.Clamp(frame.Y, 0, tex.Height - fh);
                var safeRect = new Rectangle(fx, fy, fw, fh);

                int pixelCount = fw * fh;
                if (_spriteColorScratch.Length < pixelCount)
                    _spriteColorScratch = new Color[pixelCount];
                int byteCount = pixelCount * 4;
                if (_spriteByteScratch.Length < byteCount)
                    _spriteByteScratch = new byte[byteCount];

                tex.GetData(0, safeRect, _spriteColorScratch, 0, pixelCount);
                for (int i = 0; i < pixelCount; i++)
                {
                    Color c = _spriteColorScratch[i];
                    int off = i * 4;
                    _spriteByteScratch[off] = c.R;
                    _spriteByteScratch[off + 1] = c.G;
                    _spriteByteScratch[off + 2] = c.B;
                    _spriteByteScratch[off + 3] = c.A;
                }

                AkashicNative.wiki_pocket_upload_sprite_rgba(
                    itemType,
                    _spriteByteScratch,
                    (nuint)byteCount,
                    (uint)fw,
                    (uint)fh);
            }
            catch
            {
                AkashicNative.wiki_pocket_upload_sprite_rgba(itemType, Array.Empty<byte>(), 0, 0, 0);
            }
        }
    }

    private static void PlayPendingSfx(uint sfxMask)
    {
        if ((sfxMask & 1u) != 0)
        {
            SoundEngine.PlaySound(SoundID.MenuTick);
        }
        if ((sfxMask & 2u) != 0)
        {
            SoundEngine.PlaySound(SoundID.ResearchComplete);
        }
        if ((sfxMask & 4u) != 0)
        {
            SoundEngine.PlaySound(SoundID.Item4);
        }
    }

    private void ForwardKeyboard(KeyboardState ks)
    {
        bool escPressed = ks.IsKeyDown(Keys.Escape) && !_prevKeyState.IsKeyDown(Keys.Escape);
        bool f6Pressed = ks.IsKeyDown(Keys.F6) && !_prevKeyState.IsKeyDown(Keys.F6);
        if (escPressed || f6Pressed)
        {
            AkashicBridge.Close();
            _prevKeyState = ks;
            return;
        }

        // Capture typed text (ASCII / Pinyin / IME) for search input
        Main.instance.HandleIME();
        string typed = Main.GetInputText("");
        if (!string.IsNullOrEmpty(typed))
        {
            byte[] utf8 = Encoding.UTF8.GetBytes(typed);
            AkashicNative.wiki_pocket_text(utf8, (nuint)utf8.Length);
        }

        if (ks.IsKeyDown(Keys.Back) && !_prevKeyState.IsKeyDown(Keys.Back))
            AkashicNative.wiki_pocket_key_down(8);
        if (ks.IsKeyDown(Keys.Enter) && !_prevKeyState.IsKeyDown(Keys.Enter))
            AkashicNative.wiki_pocket_key_down(13);
        if (ks.IsKeyDown(Keys.Delete) && !_prevKeyState.IsKeyDown(Keys.Delete))
            AkashicNative.wiki_pocket_key_down(46);

        _prevKeyState = ks;
    }
}
