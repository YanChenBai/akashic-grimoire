#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.Json;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using Microsoft.Xna.Framework.Input;
using ReLogic.Content;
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
    private readonly CraftingStock _stock = new();
    private Texture2D? _texture;
    private Texture2D? _bookCover4k;
    private Texture2D? _bookPaper4k;
    private bool _owns4kTextures;
    private bool _triedLoad4kBackdrop;
    private byte[]? _rgbaBuffer;
    private int _texW;
    private int _texH;
    private KeyboardState _prevKeyState;
    private int _prevScrollWheel;
    private int _zoomOffset;
    private int _configuredZoom;
    private bool _liveSpritesEnabled;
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
            var cover = _owns4kTextures ? _bookCover4k : null;
            var paper = _owns4kTextures ? _bookPaper4k : null;
            _texture = null;
            _bookCover4k = null;
            _bookPaper4k = null;
            _owns4kTextures = false;
            _triedLoad4kBackdrop = false;
            Main.QueueMainThreadAction(() =>
            {
                tex?.Dispose();
                cover?.Dispose();
                paper?.Dispose();
            });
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
            "AkashicGrimoire: Grimoire Overlay",
            delegate
            {
                if (AkashicBridge.IsOpen)
                {
                    DrawGrimoireOverlay();
                }
                else
                {
                    DrawCornerTrackerHud();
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

        // Read raw mouse & scroll delta directly so LockVanillaMouseScroll doesn't zero our scroll
        var mouseState = Mouse.GetState();
        int scrollDelta = mouseState.ScrollWheelValue - _prevScrollWheel;
        _prevScrollWheel = mouseState.ScrollWheelValue;

        int mx = mouseState.X;
        int my = mouseState.Y;
        int configuredZoom = ModContent.GetInstance<AkashicConfig>().BookScale;
        if (_configuredZoom != configuredZoom)
        {
            _configuredZoom = configuredZoom;
            _zoomOffset = 0;
        }

        var keyboard = Keyboard.GetState();
        bool ctrl = keyboard.IsKeyDown(Keys.LeftControl) || keyboard.IsKeyDown(Keys.RightControl);
        var viewport = new BookViewport(Main.screenWidth, Main.screenHeight, w, h);
        int zoom = configuredZoom + _zoomOffset;
        var destRect = viewport.Bounds(zoom);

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
            float localX = (mx - destRect.X) * (float)w / destRect.Width;
            float localY = (my - destRect.Y) * (float)h / destRect.Height;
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

        // Advance PocketJS 60Hz tick & upload Texture2D ONLY when dirty (or on initial F6 reveal)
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

        Ensure4kBackdropLoaded();
        if (_bookCover4k != null && !_bookCover4k.IsDisposed && _bookPaper4k != null && !_bookPaper4k.IsDisposed)
        {
            // 4-Pass Native 4K GPU Book Composition (2160x1488 cover & paper stay razor-sharp on 4K displays!)
            // Layer 1 (Back): 4K leather cover + brass corners (logical y=16..760)
            // Layer 2: Bookmark tabs strip (logical y=0..56) sitting in front of the leather cover
            // Layer 3: 4K cream parchment paper (logical y=16..760) overlapping the tab bottoms cleanly
            // Layer 4 (Front): UI page content (logical y=56..760)
            int coverTopPx = (int)Math.Round(destRect.Height * (16.0 / h));
            var bookRect = new Rectangle(
                destRect.X,
                destRect.Y + coverTopPx,
                destRect.Width,
                destRect.Height - coverTopPx);
            int tabSplitH = Math.Min(56, h);
            int tabDestH = (int)Math.Round(destRect.Height * (tabSplitH / (double)h));
            var tabSrc = new Rectangle(0, 0, w, tabSplitH);
            var tabDest = new Rectangle(destRect.X, destRect.Y, destRect.Width, tabDestH);
            var bodySrc = new Rectangle(0, tabSplitH, w, h - tabSplitH);
            var bodyDest = new Rectangle(destRect.X, destRect.Y + tabDestH, destRect.Width, destRect.Height - tabDestH);

            Main.spriteBatch.Draw(_bookCover4k, bookRect, Color.White);
            Main.spriteBatch.Draw(_texture, tabDest, tabSrc, Color.White);
            Main.spriteBatch.Draw(_bookPaper4k, bookRect, Color.White);
            Main.spriteBatch.Draw(_texture, bodyDest, bodySrc, Color.White);
        }
        else
        {
            Main.spriteBatch.Draw(_texture, destRect, Color.White);
        }
    }

    private void Ensure4kBackdropLoaded()
    {
        if (_triedLoad4kBackdrop)
            return;
        _triedLoad4kBackdrop = true;
        try
        {
            if (ModContent.HasAsset("AkashicGrimoire/Assets/book-cover-4k")
                && ModContent.HasAsset("AkashicGrimoire/Assets/book-paper-4k"))
            {
                _bookCover4k = ModContent.Request<Texture2D>(
                    "AkashicGrimoire/Assets/book-cover-4k",
                    AssetRequestMode.ImmediateLoad).Value;
                _bookPaper4k = ModContent.Request<Texture2D>(
                    "AkashicGrimoire/Assets/book-paper-4k",
                    AssetRequestMode.ImmediateLoad).Value;
                _owns4kTextures = false;
                Mod.Logger.Info($"[AkashicGrimoire] Loaded embedded 4K book backdrop ({_bookCover4k.Width}x{_bookCover4k.Height}).");
                return;
            }

            string assetsDir = Path.Combine(AkashicBridge.GetWebRootDir(), "assets");
            string coverPath = Path.Combine(assetsDir, "book-cover-4k.png");
            string paperPath = Path.Combine(assetsDir, "book-paper-4k.png");
            if (!File.Exists(coverPath) || !File.Exists(paperPath))
            {
                Mod.Logger.Warn($"[AkashicGrimoire] 4K book backdrop assets missing at {assetsDir}");
                return;
            }

            using (var fs = File.OpenRead(coverPath))
                _bookCover4k = Texture2D.FromStream(Main.graphics.GraphicsDevice, fs);
            using (var fs = File.OpenRead(paperPath))
                _bookPaper4k = Texture2D.FromStream(Main.graphics.GraphicsDevice, fs);
            _owns4kTextures = true;
            Mod.Logger.Info($"[AkashicGrimoire] Loaded external 4K book backdrop ({_bookCover4k.Width}x{_bookCover4k.Height}).");
        }
        catch (Exception ex)
        {
            Mod.Logger.Warn($"[AkashicGrimoire] Failed to load 4K book backdrop: {ex}");
            if (_owns4kTextures)
            {
                _bookCover4k?.Dispose();
                _bookPaper4k?.Dispose();
            }
            _bookCover4k = null;
            _bookPaper4k = null;
            _owns4kTextures = false;
        }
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

        var ms = Mouse.GetState();
        bool leftDown = ms.LeftButton == ButtonState.Pressed;
        bool clicked = leftDown && !_prevHudLeftDown;
        _prevHudLeftDown = leftDown;

        if (headerRect.Contains(ms.X, ms.Y))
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
