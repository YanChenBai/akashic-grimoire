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
using AkashicGrimoire.Native;

namespace AkashicGrimoire;

/// <summary>
/// Renders the PocketJS RGBA8888 framebuffer directly into a FNA <see cref="Texture2D"/>
/// inside Terraria's interface pass (works in exclusive fullscreen, zero external window/taskbar).
/// </summary>
public partial class AkashicOverlaySystem : ModSystem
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
        public bool? Active { get; set; }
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
        public int WorldId { get; set; }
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

    private bool _handlingEscape;

    private void HandleEscape()
    {
        if (_handlingEscape) return;
        _handlingEscape = true;
        if (AkashicBridge.IsOpen && !AkashicBridge.DismissFilter())
            AkashicBridge.Close();
    }

    public override void PostUpdateInput()
    {
        if (Main.dedServ) return;

        // Input updates can outnumber draws. Consume the whole press, including
        // repeats after the book has closed, without taking the next inventory key.
        if (!Keyboard.GetState().IsKeyDown(Keys.Escape) && !Main.keyState.IsKeyDown(Keys.Escape))
            _handlingEscape = false;
        else if (AkashicBridge.IsOpen || _handlingEscape)
        {
            HandleEscape();
            PlayerInput.Triggers.Current.Inventory = false;
            PlayerInput.Triggers.JustPressed.Inventory = false;
            return;
        }

        if (!AkashicBridge.IsOpen) return;
        PlayerInput.LockVanillaMouseScroll("AkashicGrimoire");
        PlayerInput.WritingText = true;
    }

    public override void ModifyInterfaceLayers(List<GameInterfaceLayer> layers)
    {
        if (Main.dedServ) return;

        int mouseTextIdx = layers.FindIndex(layer => layer.Name.Equals("Vanilla: Mouse Text"));
        int insertIdx = mouseTextIdx >= 0 ? mouseTextIdx : layers.Count;

        layers.Insert(insertIdx, new LegacyGameInterfaceLayer(
            "AkashicGrimoire: Navigation HUD",
            delegate
            {
                DrawNavigationHud();
                return true;
            },
            InterfaceScaleType.UI));

        layers.Insert(insertIdx, new LegacyGameInterfaceLayer(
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
        // Paused worlds can still draw the overlay between input updates.
        if (Keyboard.GetState().IsKeyDown(Keys.Escape))
        {
            HandleEscape();
            if (!AkashicBridge.IsOpen) return;
        }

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

    private Point PositionTracker(int cardW, int cardH, int headerH, bool canCollapse = true)
    {
        EnsureHudPosLoaded();
        if (_hudX < 0)
        {
            _hudX = Math.Max(12, Main.screenWidth - cardW - 18);
        }
        int x = Math.Clamp(_hudX, 8, Math.Max(8, Main.screenWidth - cardW - 8));
        int y = Math.Clamp(_hudY, 8, Math.Max(8, Main.screenHeight - cardH - 8));
        _hudX = x;
        _hudY = y;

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
            }
        }
        else if (_hudDragging && releasedNow)
        {
            _hudDragging = false;
            if (_hudDragMoved)
            {
                SaveHudPos(_hudX, _hudY);
            }
            else if (canCollapse && headerRect.Contains(Main.mouseX, Main.mouseY))
            {
                _hudCollapsed = !_hudCollapsed;
                SoundEngine.PlaySound(SoundID.MenuTick);
            }
        }

        return new Point(x, y);
    }

    private static string FormatWorldCoord(int tx, int ty)
    {
        int midX = Main.maxTilesX / 2;
        int surfY = (int)Math.Round(Main.worldSurface);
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

    private Destination? FindDestination(string matName, int playerTx, int playerTy)
    {
        var scan = _hudOreScan;
        if (scan == null || scan.Ores.Count == 0 || scan.MaxTilesX <= 0 || scan.MaxTilesY <= 0)
            return null;

        string? alias = matName.EndsWith("锭", StringComparison.Ordinal) ? matName[..^1] + "矿" : null;
        HudOreEntry? ore = null;
        foreach (var o in scan.Ores)
        {
            if (string.Equals(o.ItemName, matName, StringComparison.OrdinalIgnoreCase)
                || string.Equals(o.Name, matName, StringComparison.OrdinalIgnoreCase)
                || (alias != null && (o.ItemName == alias || o.Name == alias)))
            {
                ore = o;
                break;
            }
        }
        if (ore == null)
            return null;

        if (_destinations.TryGetValue(ore, out var cached)) return cached;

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

        var result = new Destination(bestTx, bestTy, ore.Points is { Length: >= 2 });
        _destinations[ore] = result;
        return result;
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
            var opts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
            var scan = JsonSerializer.Deserialize<HudOreScan>(File.ReadAllText(path), opts);
            _hudOreScan = scan?.WorldId == Main.worldID ? scan : null;
            _destinations.Clear();
            _hudOreScanMtime = mtime;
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

            string text = File.ReadAllText(path);
            var opts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
            _hudGoals = JsonSerializer.Deserialize<List<HudTrackedGoal>>(text, opts) ?? new();
            _hudGoalsMtime = mtime;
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
