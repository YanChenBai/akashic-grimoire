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
using ReLogic.Localization.IME;
using ReLogic.OS;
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
    private readonly AkashicCrafting _crafting = new();
    private readonly AkashicTooltip _tooltip = new();
    private Texture2D? _texture;
    /// <summary>整页有 13 MB，分几段传，缓冲只留这么多行。</summary>
    private const int UploadRows = 256;
    private byte[]? _rgbaBuffer;
    private int _texW;
    private int _texH;
    private KeyboardState _prevKeyState;
    private int _prevScrollWheel;
    private int _zoomOffset;
    private int _configuredZoom;
    private bool _loggedViewport, _loggedPress;
    private Color[] _spriteColorScratch = Array.Empty<Color>();
    private byte[] _spriteByteScratch = Array.Empty<byte>();
    private List<HudTrackedGoal> _hudGoals = new();
    private DateTime _hudGoalsMtime = DateTime.MinValue;
    private string? _hudGoalsPath;

    private sealed class HudTrackedMat
    {
        public int ItemType { get; set; }
        public string Name { get; set; } = "";
        public int Count { get; set; }
    }

    /// <summary>在占卜地图上点选的那一块矿。</summary>
    private sealed class HudPin
    {
        public int WorldId { get; set; }
        public string Ore { get; set; } = "";
        public int X { get; set; }
        public int Y { get; set; }
    }

    private sealed class HudTrackedGoal
    {
        public HudPin? Pin { get; set; }
        public bool Active { get; set; }
        public string? PreferredOre { get; set; }
        public int OreRequest { get; set; }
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

    private KeyPress _toggleKey, _escapeKey;

    /// <summary>这些界面盖住整个屏幕，书不会画出来，按键应该归它们。</summary>
    private static bool BookHidden => Main.gameMenu || Main.mapFullscreen || Main.ingameOptionsWindow || Main.InGameUI.IsVisible || Main.hideUI;

    private void HandleToggle(KeyboardState keyboard)
    {
        // 模组还在加载时，按键绑定没登记完，一读就出错
        if (Main.gameMenu)
        {
            _toggleKey = default;
            return;
        }
        var binding = AkashicGrimoire.ToggleGrimoireKey;
        bool down = false, seen = binding.Current;
        foreach (string name in binding.GetAssignedKeys())
            // 会打出字的键在书里留给搜索框，这时用 Esc 关书
            if (Enum.TryParse(name, out Keys key) && !TypesText(key))
            {
                down |= keyboard.IsKeyDown(key);
                seen |= Main.keyState.IsKeyDown(key);
            }
        bool chatting = Main.drawingPlayerChat || Main.editSign || Main.editChest;
        if (!_toggleKey.Take(down, seen, binding.JustPressed && !chatting, AkashicBridge.IsOpen) || BookHidden) return;
        AkashicBridge.Toggle();
        Main.LocalPlayer.GetModPlayer<AkashicPlayer>().SyncGameState();
    }

    private static bool TypesText(Keys key) => key is Keys.Space or (>= Keys.D0 and <= Keys.Z)
        or (>= Keys.NumPad0 and <= Keys.Divide) or (>= Keys.OemSemicolon and <= Keys.OemBackslash);

    /// <summary>先收起筛选菜单，再关书。同一次按键不再交给游戏，否则下一帧又会开关背包。</summary>
    private void HandleEscape(KeyboardState keyboard)
    {
        if (_escapeKey.Take(keyboard.IsKeyDown(Keys.Escape), Main.keyState.IsKeyDown(Keys.Escape), false, AkashicBridge.IsOpen) && !AkashicBridge.DismissFilter())
            AkashicBridge.Close();
        WatchInventoryEscape();
        if (!_escapeKey.Used) return;
        PlayerInput.Triggers.Current.Inventory = false;
        PlayerInput.Triggers.JustPressed.Inventory = false;
    }

    private (int Frames, string State)? _escapeWatch;

    /// <summary>
    /// 有玩家偶尔要按两次 Esc 才能关掉背包，还没找到原因。书关着、按了 Esc 而背包几帧后仍开着时，
    /// 把当时的状态写进日志，下次碰到就能看出是谁接走了这次按键。
    /// </summary>
    private void WatchInventoryEscape()
    {
        if (_escapeWatch is { } watch)
        {
            _escapeWatch = watch.Frames > 1 ? (watch.Frames - 1, watch.State) : null;
            if (_escapeWatch == null && Main.playerInventory) AkashicLog.Info($"按了 Esc 但背包仍开着：{watch.State}");
            return;
        }
        if (!Main.playerInventory || Main.gameMenu || !Main.keyState.IsKeyDown(Keys.Escape) || Main.oldKeyState.IsKeyDown(Keys.Escape)) return;
        var player = Main.LocalPlayer;
        _escapeWatch = (4, $"书开着={AkashicBridge.IsOpen} 书用掉了={_escapeKey.Used} 游戏收到={PlayerInput.Triggers.Current.Inventory} "
            + $"可触发={player.releaseInventory} 对话={player.talkNPC} 告示牌={player.sign} 商店={Main.npcShop} 箱子={player.chest} "
            + $"聊天={Main.drawingPlayerChat} 屏蔽输入={Main.blockInput} 屏蔽键={Main.blockKey} 全屏地图={Main.mapFullscreen} "
            + $"设置={Main.ingameOptionsWindow} 其他界面={Main.InGameUI.IsVisible} 输入框={Main.CurrentInputTextTakerOverride?.GetType().FullName}");
    }

    public override void PostUpdateInput()
    {
        if (Main.dedServ) return;

        long start = AkashicLog.Start();
        if (AkashicBridge.IsOpen && BookHidden) AkashicBridge.Close(silent: true);
        var keyboard = Keyboard.GetState();
        HandleToggle(keyboard);
        HandleEscape(keyboard);
        InputMethod.Update(keyboard);
        AkashicLog.Stop(Part.按键, start);
        if (!AkashicBridge.IsOpen)
        {
            _bookCapturesMouse = _bookPressed = false;
            return;
        }

        PlayerInput.LockVanillaMouseScroll("AkashicGrimoire");
        PlayerInput.WritingText = true;
        // 在搜索框按回车不该打开聊天栏
        Main.chatRelease = false;
        UpdateMouseCapture();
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
                RevealMouse();
                if (AkashicBridge.IsOpen)
                {
                    long start = AkashicLog.Start();
                    DrawGrimoireOverlay();
                    AkashicLog.Stop(Part.整本书, start);
                }
                else
                {
                    _prevScrollWheel = Mouse.GetState().ScrollWheelValue;
                    _prevKeyState = Keyboard.GetState();
                    _keyRepeat = default;
                }
                return true;
            },
            InterfaceScaleType.None));

        if (!AkashicBridge.IsOpen || !_bookCapturesMouse) return;
        // These layers run after the book and would name whatever is behind it.
        layers.RemoveAll(layer => layer.Name is "Vanilla: Mouse Over" or "Vanilla: Interact Item Icon");
        layers.Insert(0, new LegacyGameInterfaceLayer(
            "AkashicGrimoire: Mouse Guard",
            delegate
            {
                HideMouse();
                return true;
            },
            InterfaceScaleType.None));
    }

    private void DrawGrimoireOverlay()
    {
        if (!AkashicBridge.EnsureInitialized())
            return;

        long start = AkashicLog.Start();
        DrainLiveSpriteRequests();
        AkashicLog.Stop(Part.图标, start);
        start = AkashicLog.Start();
        // 合成后马上重数材料
        if (_crafting.Update(_stock, AkashicNative.TakeCraftRequest())) _stock.Reset();
        AkashicLog.Stop(Part.合成, start);
        start = AkashicLog.Start();
        _stock.Update(Main.LocalPlayer, pushToUi: true);
        AkashicLog.Stop(Part.库存, start);
        start = AkashicLog.Start();
        _tooltip.Update(AkashicNative.WatchedItem());
        AkashicLog.Stop(Part.说明, start);

        int w = (int)AkashicNative.Width();
        int h = (int)AkashicNative.Height();
        if (w <= 0 || h <= 0)
            return;

        bool needsInitialUpload = false;
        if (_texture == null || _texture.IsDisposed || _texW != w || _texH != h)
        {
            _texture?.Dispose();
            _texture = new Texture2D(Main.graphics.GraphicsDevice, w, h, false, SurfaceFormat.Color);
            _rgbaBuffer = new byte[w * Math.Min(h, UploadRows) * 4];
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
            AkashicLog.Info(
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
        // The guard compares against raw input, which uses Terraria's unscaled screen space.
        float toScreenX = Main.screenWidth / (float)viewW, toScreenY = Main.screenHeight / (float)viewH;
        _bookBounds = new Rectangle((int)(destRect.X * toScreenX), (int)(destRect.Y * toScreenY),
            (int)Math.Ceiling(destRect.Width * toScreenX), (int)Math.Ceiling(destRect.Height * toScreenY));
        _bookVisibleTicks = 3;
        var page = viewport.ToPage(destRect, mx, my);
        bool pressed = mouseState.LeftButton == ButtonState.Pressed;
        if (pressed && !_loggedPress)
            AkashicLog.Info($"点击书页 {page.X:F0},{page.Y:F0}，书接管鼠标 {_bookCapturesMouse}，焦点 {Main.hasFocus}");
        _loggedPress = pressed;
        AkashicNative.Mouse(page.X, page.Y, pressed ? 1 : 0);
        if (destRect.Contains(mx, my))
        {
            Main.LocalPlayer.mouseInterface = true;
            if (scrollDelta != 0)
                AkashicNative.Wheel(-scrollDelta * 0.45f);
        }

        ForwardKeyboard(keyboard);

        // Non-blocking 60Hz tick; only the rectangle that changed is uploaded, nothing on idle frames.
        start = AkashicLog.Start();
        int dirty = AkashicNative.TickAsync();
        if ((dirty != 0 || needsInitialUpload) && _rgbaBuffer != null)
        {
            bool shown = false;
            while (AkashicNative.CopyDirtyRect(_rgbaBuffer, (nuint)_rgbaBuffer.Length, needsInitialUpload ? 1 : 0, out var changed) != 0)
            {
                needsInitialUpload = false;
                shown = true;
                var area = new Rectangle((int)changed.X, (int)changed.Y, (int)changed.Width, (int)changed.Height);
                _texture.SetData(0, area, _rgbaBuffer, 0, area.Width * area.Height * 4);
            }
            if (shown)
            {
                AkashicLog.Stop(Part.上传画面, start);
                AkashicBridge.Shown();
            }
        }

        // Play authentic Terraria vanilla sound effects
        uint sfxMask = AkashicNative.TakeSfx();
        if (sfxMask != 0)
        {
            PlayPendingSfx(sfxMask);
        }

        // Handle user-triggered full-world fuzzy ore scan request on a background thread
        if (AkashicNative.TakeScanRequest() != 0)
        {
            AkashicOreNetSync.RequestRescan();
        }

        Main.spriteBatch.Draw(_texture, destRect, Color.White);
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

    private static readonly JsonSerializerOptions HudJson = new() { PropertyNameCaseInsensitive = true };
    private static string HudAnchorPath => Path.Combine(AkashicBridge.GetResourceRootDir(), "data", "hud_pos.json");

    private static HudAnchor LoadHudAnchor()
    {
        try
        {
            if (File.Exists(HudAnchorPath) && JsonSerializer.Deserialize<HudAnchor>(File.ReadAllText(HudAnchorPath), HudJson) is { } saved)
                return saved;
        }
        catch (Exception ex) when (ex is IOException or JsonException)
        {
            // Fall back to the right edge
        }
        return new HudAnchor { Right = true };
    }

    private static void SaveHudAnchor(HudAnchor anchor)
    {
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(HudAnchorPath)!);
            File.WriteAllText(HudAnchorPath, JsonSerializer.Serialize(anchor));
        }
        catch (IOException)
        {
            // The position just is not remembered
        }
    }

    private void RefreshHudTrackedGoals()
    {
        try
        {
            string path = AkashicSaves.PathOf(AkashicSaves.Goals);
            if (_hudGoalsPath != path)
            {
                _hudGoalsPath = path;
                _hudGoalsMtime = DateTime.MinValue;
            }
            if (!File.Exists(path))
            {
                _hudGoals.Clear();
                _hudGoalsMtime = DateTime.MinValue;
                return;
            }
            DateTime mtime = File.GetLastWriteTimeUtc(path);
            if (mtime == _hudGoalsMtime)
                return;

            string text = File.ReadAllText(path);
            _hudGoals = JsonSerializer.Deserialize<List<HudTrackedGoal>>(text, HudJson) ?? new();
            _hudGoalsMtime = mtime;
        }
        catch
        {
            // Keep previous goals on transient read contention
        }
    }

    // Read back at most four textures, stopping earlier if the GPU is busy.
    /// <summary>图片还在后台加载的图标：编号和已经等了多少帧。</summary>
    private readonly List<(int Key, int Waited)> _loadingSprites = new();
    private const int SpriteWaitLimit = 600;

    /// <summary>
    /// 图片一律让游戏在后台读，读好了才取像素。以前当场读盘解码，搜索出一批新物品时游戏会顿一下。
    /// </summary>
    private int NextLoadedSprite()
    {
        for (int key; _loadingSprites.Count < 16 && (key = AkashicNative.PollSpriteRequest()) != 0;)
        {
            _loadingSprites.Add((key, 0));
            AkashicPortraits.Preload(key);
        }

        for (int i = 0; i < _loadingSprites.Count; i++)
        {
            var (key, waited) = _loadingSprites[i];
            if (AkashicPortraits.IsReady(key) || waited >= SpriteWaitLimit)
            {
                _loadingSprites.RemoveAt(i);
                return key;
            }
        }
        return 0;
    }

    private void DrainLiveSpriteRequests()
    {
        for (int i = 0; i < _loadingSprites.Count; i++)
            _loadingSprites[i] = (_loadingSprites[i].Key, _loadingSprites[i].Waited + 1);

        long start = System.Diagnostics.Stopwatch.GetTimestamp();
        // 从显存读回像素要等显卡，每帧最多两张
        for (int served = 0; served < 2; served++)
        {
            if (served > 0 && System.Diagnostics.Stopwatch.GetElapsedTime(start).TotalMilliseconds >= 1)
                break;
            int key = NextLoadedSprite();
            if (key == 0) break;

            try
            {
                var tex = AkashicPortraits.Find(key, out var frame);

                if (tex == null || tex.IsDisposed || tex.Width <= 0 || tex.Height <= 0)
                {
                    AkashicNative.UploadSpriteRgba(key, Array.Empty<byte>(), 0, 0, 0);
                    continue;
                }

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
                // 怪物的帧四周常留很宽的空，裁掉才看得清
                var used = AkashicPortraits.MonsterOf(key) > 0
                    ? SpriteCrop.Opaque(_spriteColorScratch, fw, fh)
                    : new Rectangle(0, 0, fw, fh);
                int off = 0;
                for (int y = used.Top; y < used.Bottom; y++)
                {
                    for (int x = used.Left; x < used.Right; x++)
                    {
                        Color c = _spriteColorScratch[y * fw + x];
                        _spriteByteScratch[off++] = c.R;
                        _spriteByteScratch[off++] = c.G;
                        _spriteByteScratch[off++] = c.B;
                        _spriteByteScratch[off++] = c.A;
                    }
                }

                AkashicNative.UploadSpriteRgba(
                    key,
                    _spriteByteScratch,
                    (nuint)off,
                    (uint)used.Width,
                    (uint)used.Height);
            }
            catch (Exception ex)
            {
                AkashicLog.Warn($"图标 {key} 读不出来", ex);
                AkashicNative.UploadSpriteRgba(key, Array.Empty<byte>(), 0, 0, 0);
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

    /// <summary>按住会连续触发的编辑键。</summary>
    private static readonly Keys[] EditKeys = { Keys.Back, Keys.Delete, Keys.Left, Keys.Right, Keys.Home, Keys.End };
    private KeyRepeat _keyRepeat;

    private void ForwardKeyboard(KeyboardState ks)
    {
        bool ctrl = ks.IsKeyDown(Keys.LeftControl) || ks.IsKeyDown(Keys.RightControl);
        bool shift = ks.IsKeyDown(Keys.LeftShift) || ks.IsKeyDown(Keys.RightShift);
        // Capture typed text (ASCII / Pinyin / IME) for search input
        InputMethod.FollowBook(AkashicNative.Typing() != 0);
        string typed = "";
        if (ctrl && (ks.IsKeyDown(Keys.C) || ks.IsKeyDown(Keys.X) || ks.IsKeyDown(Keys.Insert)) || shift && ks.IsKeyDown(Keys.Delete))
        {
            // 游戏会把传进去的空字符串复制走，玩家剪贴板里的东西就没了
            Main.oldInputText = Main.inputText = ks;
            Main.keyCount = 0;
        }
        else typed = Main.GetInputText("");
        if (!string.IsNullOrEmpty(typed))
        {
            byte[] utf8 = Encoding.UTF8.GetBytes(typed);
            AkashicNative.Text(utf8, (nuint)utf8.Length);
        }

        // 正在拼音时，这些键归输入法
        bool composing = !string.IsNullOrEmpty(Platform.Get<IImeService>().CompositionString);
        double now = System.Diagnostics.Stopwatch.GetTimestamp() / (double)System.Diagnostics.Stopwatch.Frequency;
        uint modifiers = (ctrl ? 0x100u : 0) | (shift ? 0x200u : 0);
        foreach (var key in EditKeys)
            if (_keyRepeat.Take((int)key, ks.IsKeyDown(key), _prevKeyState.IsKeyDown(key), now) && !composing)
                AkashicNative.KeyDown((uint)key | modifiers);
        if (!composing && ks.IsKeyDown(Keys.Enter) && !_prevKeyState.IsKeyDown(Keys.Enter))
            AkashicNative.KeyDown((uint)Keys.Enter);
        if (ctrl && ks.IsKeyDown(Keys.A) && !_prevKeyState.IsKeyDown(Keys.A))
            AkashicNative.KeyDown((uint)Keys.A | modifiers);
        if (!composing && ctrl && ks.IsKeyDown(Keys.Tab) && !_prevKeyState.IsKeyDown(Keys.Tab))
            AkashicBridge.StepTab(back: shift);

        _prevKeyState = ks;
    }
}
