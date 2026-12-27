#nullable enable
using System;
using System.Collections.Generic;
using System.Text;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using Microsoft.Xna.Framework.Input;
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
public class AkashicOverlaySystem : ModSystem
{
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
    private Color[] _spriteColorScratch = Array.Empty<Color>();
    private byte[] _spriteByteScratch = Array.Empty<byte>();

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
            Main.QueueMainThreadAction(() =>
            {
                tex?.Dispose();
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
                    _stock.Reset();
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

        Main.spriteBatch.Draw(_texture, destRect, Color.White);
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
