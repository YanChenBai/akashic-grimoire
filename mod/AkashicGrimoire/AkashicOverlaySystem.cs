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
    private int _hudPollCounter;
    private bool _hudCollapsed;
    private bool _prevHudLeftDown;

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
        if (!AkashicBridge.IsOpen)
            return;

        // Completely lock Terraria's hotbar scroll wheel & hotbar number keys while grimoire is open
        PlayerInput.LockVanillaMouseScroll("AkashicGrimoire");
        PlayerInput.WritingText = true;
    }

    public override void ModifyInterfaceLayers(List<GameInterfaceLayer> layers)
    {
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

        if (destRect.Contains(mx, my))
        {
            Main.LocalPlayer.mouseInterface = true;
            float localX = (mx - destRect.X) * (float)LogicalW / destRect.Width;
            float localY = (my - destRect.Y) * (float)LogicalH / destRect.Height;
            AkashicNative.wiki_pocket_mouse(localX, localY, mouseState.LeftButton == ButtonState.Pressed ? 1 : 0);

            if (scrollDelta != 0)
            {
                AkashicNative.wiki_pocket_wheel(-scrollDelta * 0.45f);
            }
        }
        else
        {
            AkashicNative.wiki_pocket_mouse(-1f, -1f, 0);
        }

        ForwardKeyboard(keyboard);

        // Advance PocketJS 60Hz tick & upload 2x Retina 2160x1520 Texture2D ONLY when dirty
        int dirty = AkashicNative.wiki_pocket_tick();
        if ((dirty != 0 || needsInitialUpload) && _rgbaBuffer != null)
        {
            AkashicNative.wiki_pocket_copy_rgba(_rgbaBuffer, (nuint)_rgbaBuffer.Length);
            _texture.SetData(_rgbaBuffer);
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
            AkashicOreScanner.ScanWorldAsync();
        }

        Main.spriteBatch.Draw(_texture, destRect, Color.White);
    }

    /// <summary>
    /// Draws a compact, collapsible antique-parchment Crafting Checklist HUD in the right margin
    /// while the main grimoire is closed, synced live with backpack + Magic Storage counts.
    /// </summary>
    private void DrawCornerTrackerHud()
    {
        if (Main.dedServ || Main.gameMenu || Main.LocalPlayer == null)
            return;

        if (++_hudPollCounter >= 30)
        {
            _hudPollCounter = 0;
            RefreshHudTrackedGoals();
        }
        if (_hudGoals.Count == 0)
            return;

        _stock.Update(Main.LocalPlayer, pushToUi: false);

        var goal = _hudGoals[0];
        var missing = new List<(HudTrackedMat mat, long have)>(6);
        int readyCount = 0;
        foreach (var m in goal.Materials)
        {
            long have = _stock.GetOwnedCount(m.ItemType);
            if (have >= m.Count) readyCount++;
            else if (missing.Count < 6) missing.Add((m, have));
        }

        const int pad = 8;
        const int cardW = 246;
        int rowH = 22;
        int headerH = 28;
        int cardH = _hudCollapsed
            ? headerH
            : headerH + pad + Math.Max(1, missing.Count) * rowH + 18;
        int x = Math.Max(12, Main.screenWidth - cardW - 18);
        int y = Math.Clamp(295, 16, Math.Max(16, Main.screenHeight - cardH - 18));
        var cardRect = new Rectangle(x, y, cardW, cardH);
        var headerRect = new Rectangle(x, y, cardW, headerH);

        bool leftDown = Main.mouseLeft;
        bool clicked = leftDown && !_prevHudLeftDown;
        _prevHudLeftDown = leftDown;

        if (headerRect.Contains(Main.mouseX, Main.mouseY))
        {
            Main.LocalPlayer.mouseInterface = true;
            if (clicked)
            {
                _hudCollapsed = !_hudCollapsed;
                SoundEngine.PlaySound(SoundID.MenuTick);
            }
        }

        Texture2D px = TextureAssets.MagicPixel.Value;
        // Dark leather border + warm translucent parchment fill
        Main.spriteBatch.Draw(px, new Rectangle(x - 2, y - 2, cardW + 4, cardH + 4), new Color(52, 32, 18, 225));
        Main.spriteBatch.Draw(px, cardRect, new Color(244, 230, 198, 220));
        Main.spriteBatch.Draw(px, headerRect, new Color(158, 42, 43, 228));
        Main.spriteBatch.Draw(px, new Rectangle(x, y + headerH - 1, cardW, 1), new Color(78, 32, 22, 220));

        var font = FontAssets.MouseText.Value;
        string title = $"★ {goal.Name} ({readyCount}/{goal.Materials.Count})";
        ChatManager.DrawColorCodedStringWithShadow(
            Main.spriteBatch, font, title, new Vector2(x + 8, y + 5),
            new Color(255, 248, 232), 0f, Vector2.Zero, new Vector2(0.76f));

        string toggleGlyph = _hudCollapsed ? "[+]" : "[-]";
        ChatManager.DrawColorCodedStringWithShadow(
            Main.spriteBatch, font, toggleGlyph, new Vector2(x + cardW - 28, y + 5),
            new Color(255, 228, 160), 0f, Vector2.Zero, new Vector2(0.74f));

        if (_hudCollapsed)
            return;

        int ry = y + headerH + 6;
        if (missing.Count == 0)
        {
            ChatManager.DrawColorCodedStringWithShadow(
                Main.spriteBatch, font, "✓ 材料已备齐！按 F6 查看合成",
                new Vector2(x + 10, ry), new Color(31, 108, 60), 0f, Vector2.Zero, new Vector2(0.75f));
        }
        else
        {
            foreach (var (m, have) in missing)
            {
                if (m.ItemType > ItemID.None && m.ItemType < TextureAssets.Item.Length)
                {
                    Main.instance.LoadItem(m.ItemType);
                    var itex = TextureAssets.Item[m.ItemType]?.Value;
                    if (itex != null && !itex.IsDisposed)
                    {
                        var anim = Main.itemAnimations[m.ItemType];
                        Rectangle src = anim != null ? anim.GetFrame(itex, 0) : itex.Bounds;
                        float s = Math.Min(16f / Math.Max(1, src.Width), 16f / Math.Max(1, src.Height));
                        int dw = Math.Max(4, (int)Math.Round(src.Width * s));
                        int dh = Math.Max(4, (int)Math.Round(src.Height * s));
                        Main.spriteBatch.Draw(itex, new Rectangle(x + 8 + (16 - dw) / 2, ry + (16 - dh) / 2, dw, dh), src, Color.White);
                    }
                }
                string label = m.Name.Length > 10 ? m.Name[..10] + "…" : m.Name;
                ChatManager.DrawColorCodedStringWithShadow(
                    Main.spriteBatch, font, label, new Vector2(x + 30, ry + 1),
                    new Color(54, 32, 16), 0f, Vector2.Zero, new Vector2(0.72f));
                string qty = $"{have}/{m.Count}";
                Vector2 qSize = font.MeasureString(qty) * 0.72f;
                ChatManager.DrawColorCodedStringWithShadow(
                    Main.spriteBatch, font, qty, new Vector2(x + cardW - qSize.X - 8, ry + 1),
                    new Color(162, 44, 33), 0f, Vector2.Zero, new Vector2(0.72f));
                ry += rowH;
            }
        }

        string footer = _hudGoals.Count > 1
            ? $"还有 {_hudGoals.Count - 1} 个追踪目标 · 按 F6 管理"
            : "点击标题栏可折叠 · 按 F6 管理";
        ChatManager.DrawColorCodedStringWithShadow(
            Main.spriteBatch, font, footer, new Vector2(x + 8, y + cardH - 18),
            new Color(112, 76, 44), 0f, Vector2.Zero, new Vector2(0.64f));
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
