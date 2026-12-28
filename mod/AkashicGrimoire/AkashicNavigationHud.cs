#nullable enable
using System;
using System.IO;
using System.Linq;
using System.Text.Json;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using ReLogic.Graphics;
using Terraria;
using Terraria.Audio;
using Terraria.GameContent;
using Terraria.ID;
using Terraria.ModLoader;
using static AkashicGrimoire.AkashicOreScanner;

namespace AkashicGrimoire;

/// <summary>
/// 追踪悬浮窗。这一层用 InterfaceScaleType.UI：Main.mouseX、Main.screenWidth 和绘制坐标都在
/// 同一个缩放后的空间里，换分辨率或界面缩放都不需要另外换算。
/// </summary>
public partial class AkashicOverlaySystem
{
    private int _hudPollCounter;
    private bool _hudCollapsed, _mapHidden;
    private bool _prevHudLeftDown;
    private HudAnchor? _hudAnchor;
    private Point? _hudGrab;
    private Point _hudGrabStart;
    private bool _hudDragMoved;
    // 最近的一块矿只在走动、换矿或矿被挖掉时重找
    private (int[] Tiles, Point From, Point To)? _nearest;
    private (OreSpec Ore, Point Player, Point Target)? _hudMap;
    private HudPlace? _place;
    private bool _placeShared;
    private (string Path, DateTime Written) _placeFile;

    /// <summary>在悬浮窗上结束过几次导航。书看到它变了，就知道地点已经没了。</summary>
    internal static int PlaceEnded { get; private set; }

    /// <summary>在占卜地图上选的地点：一片地形或一处遗迹，由书写进存档。</summary>
    private sealed class HudPlace
    {
        public int WorldId { get; set; }
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public int ItemType { get; set; }
        public int X { get; set; }
        public int Y { get; set; }

        public HudItem Item => new(ItemType, Name, 0, 0);
        /// <summary>悬浮窗的地图上只画路线，不标方块。</summary>
        public OreSpec Mark => new() { Id = Id, Name = Name, ItemName = "", ModKey = "", ColorHex = "#ffffff", Tier = 0 };
    }

    private void RefreshPlace()
    {
        string path = AkashicSaves.PathOf(AkashicSaves.Place);
        // 没有这个文件时是一个固定的很早的时间
        var written = File.GetLastWriteTimeUtc(path);
        if (_placeFile == (path, written)) return;
        _placeFile = (path, written);
        var place = AkashicSaves.Read<HudPlace>(AkashicSaves.Place, IgnoreCase);
        _place = place?.WorldId == Main.worldID ? place : null;
    }

    private static readonly JsonSerializerOptions IgnoreCase = new() { PropertyNameCaseInsensitive = true };

    private void EndPlace()
    {
        AkashicSaves.Delete(AkashicSaves.Place);
        _place = null;
        PlaceEnded++;
    }

    public override void OnWorldLoad()
    {
        if (Main.dedServ) return;
        ResetHudPlan();
        _hudPollCounter = 30;
        _hudGrab = null;
        _prevHudLeftDown = false;
        _toggleKey = _escapeKey = default;
        _stock.Reset();
        _crafting.Reset();
    }

    public override void OnWorldUnload()
    {
        // 掉线或被踢时书可能还开着，别带进下一个世界
        AkashicBridge.Close(silent: true);
        _planGoal = null;
        _nearest = null;
        _hudMap = null;
        _mapTiles = null;
        var old = _mapTexture;
        _mapTexture = null;
        if (old != null) Main.QueueMainThreadAction(old.Dispose);
    }

    private HudTrackedGoal? ActiveGoal() => _hudGoals.Find(goal => goal.Active);

    /// <summary>要去的矿和那一块。点选过的优先，它那一片挖完后回到清单里最近的一块。</summary>
    private (OreSpec Ore, Point Target)? FindRoute(HudTrackedGoal goal, Point player)
    {
        static OreSpec? Find(string? id) => AkashicOreNetSync.Ores.FirstOrDefault(ore => ore.Id == id);
        string? current = _plan.Current?.OreId;
        if (goal.Pin is { } pin && pin.WorldId == Main.worldID && (!_pinOff || current == pin.Ore) && Find(pin.Ore) is { } chosen)
        {
            int at = OreTiles.Follow(chosen.Tiles, Main.maxTilesY, pin.X, pin.Y, chosen.IsPointTreasure);
            if (at >= 0) return (chosen, TileTarget(chosen, at));
        }
        return Find(current) is { } ore && FindTarget(ore, player) is { } target ? (ore, target) : null;
    }

    /// <summary>宝藏是两格见方，指向中间。</summary>
    private static Point TileTarget(OreSpec ore, int at)
    {
        int middle = ore.IsPointTreasure ? 1 : 0;
        return new Point(at / Main.maxTilesY + middle, at % Main.maxTilesY + middle);
    }

    private Point? FindTarget(OreSpec ore, Point player)
    {
        if (_nearest is not { } known || known.Tiles != ore.Tiles || known.From != player)
        {
            int at = OreTiles.Nearest(ore.Tiles, Main.maxTilesY, player.X, player.Y);
            if (at < 0) return null;
            _nearest = known = (ore.Tiles, player, TileTarget(ore, at));
        }
        return known.To;
    }

    private void DrawNavigationHud()
    {
        long start = AkashicLog.Start();
        DrawTracker();
        AkashicLog.Stop(Part.悬浮窗, start);
    }

    private void DrawTracker()
    {
        if (Main.dedServ || Main.gameMenu || Main.LocalPlayer == null) return;
        if (++_hudPollCounter >= 30)
        {
            _hudPollCounter = 0;
            RefreshHudTrackedGoals();
            RefreshPlace();
        }

        bool down = Main.mouseLeft, pressed = down && !_prevHudLeftDown;
        _prevHudLeftDown = down;
        var goal = ActiveGoal();
        if (goal == null) _planGoal = null;
        bool showCoordinates = ModContent.GetInstance<AkashicConfig>().ShowCoordinates;
        // 书开着时不重算矿，只跟上在书里选的地点
        if (_place is { } chosen) AkashicMapMarks.Tracking = new(chosen.Name, new Point(chosen.X, chosen.Y));
        else if (goal == null || _placeShared) AkashicMapMarks.Tracking = null;
        _placeShared = _place != null;
        if (AkashicBridge.IsOpen || (goal == null && _place == null && !showCoordinates))
        {
            _hudGrab = null;
            ZoomMap(false);
            return;
        }

        var tile = Main.LocalPlayer.Center / 16f;
        var player = new Point((int)tile.X, (int)tile.Y);
        var card = new TrackerCard(Describe(goal, player, showCoordinates ? FormatWorldCoord(player.X, player.Y) : null));
        var mouse = new Point(Main.mouseX, Main.mouseY);
        var corner = Move(card, mouse, pressed, down, goal != null || _place != null);

        bool over = new Rectangle(corner.X, corner.Y, TrackerCard.Width, card.Height).Contains(mouse);
        if (over || _hudGrab != null) Main.LocalPlayer.mouseInterface = true;
        ZoomMap(_hudGrab == null && card.MapArea.Contains(new Point(mouse.X - corner.X, mouse.Y - corner.Y)));
        // 从别处按住拖进来的不算点击
        var action = card.Draw(new GameCanvas(this), corner.X, corner.Y, _hudGrab == null ? mouse : new Point(-1, -1), pressed);
        if (action == HudAction.None) return;
        SoundEngine.PlaySound(SoundID.MenuTick);
        if (action is HudAction.Previous or HudAction.Next)
        {
            _pinOff = true;
            _plan.Cycle(action == HudAction.Next ? 1 : -1);
        }
        else if (action == HudAction.EndPlace) EndPlace();
        else if (action == HudAction.ToggleMap) _mapHidden = !_mapHidden;
        else if (action == HudAction.Lookup)
            AkashicBridge.SendLookup(JsonSerializer.Serialize(new { type = "lookup", target = new { kind = "item", name = goal!.Name } }));
    }

    private HudModel Describe(HudTrackedGoal? goal, Point player, string? position)
    {
        _hudMap = null;
        if (_place is { } place)
        {
            // 去地点和攒物品互不影响：进度照常显示，地图和路线先给地点
            var to = new Point(place.X, place.Y);
            _hudMap = (place.Mark, player, to);
            return (goal == null ? new HudModel { Goal = place.Item, Collapsed = _hudCollapsed, Position = position } : Progress(goal, position)) with
            {
                Place = place.Item,
                Route = new HudRoute(to.X - player.X, to.Y - player.Y, FormatWorldCoord(to.X, to.Y)),
                MapHidden = _mapHidden,
            };
        }
        AkashicMapMarks.Tracking = null;
        if (goal == null) return new HudModel { Position = position };

        var model = Progress(goal, position);
        bool single = model.Unit.Length == 0;
        if (FindRoute(goal, player) is var (ore, target))
        {
            var mineral = _plan.Minerals.Find(m => m.OreId == ore.Id);
            _hudMap = (ore, player, target);
            AkashicMapMarks.Tracking = new(ore.Name, target);
            return model with
            {
                Ore = single || mineral == null ? null : new HudItem(mineral.Item.Type, ore.Name, mineral.Have, mineral.Item.Count),
                CanCycle = _plan.PendingMinerals > 1,
                Route = new HudRoute(target.X - player.X, target.Y - player.Y, FormatWorldCoord(target.X, target.Y)),
                MapHidden = _mapHidden,
            };
        }
        if (model.Done || single)
            return model with
            {
                Status = !model.Done ? $"还需采集 {Math.Max(0, model.Goal!.Need - model.Goal.Have)} 个"
                    : single ? "采集目标已达成" : _plan.NeedsSmelting ? "原料已齐，可冶炼" : "合成材料已备齐",
            };
        return model with { Missing = _plan.Missing.Select(m => new HudItem(m.Item.Type, m.Item.Name, m.Have, m.Item.Count)).ToArray() };
    }

    /// <summary>目标和它的进度，还没有路线。</summary>
    private HudModel Progress(HudTrackedGoal goal, string? position)
    {
        _stock.Update(Main.LocalPlayer, pushToUi: false);
        UpdatePlan(goal);
        bool direct = goal.Materials.Count == 1 && goal.Materials[0].ItemType == goal.ItemType;
        bool single = direct && !_plan.NeedsSmelting;
        long have = single ? _stock.GetOwnedCount(goal.ItemType) : _plan.Ready;
        long need = single ? goal.Materials[0].Count : _plan.Total;
        return new HudModel
        {
            Goal = new HudItem(goal.ItemType, goal.Name, have, need),
            Unit = single ? "" : " 种",
            Done = _plan.Total > 0 && _plan.Ready == _plan.Total,
            Collapsed = _hudCollapsed,
            Position = position,
            Lookup = single ? "查物品" : "查合成",
        };
    }

    /// <summary>按住标题拖动，轻点标题折叠。返回卡片左上角。</summary>
    private Point Move(TrackerCard card, Point mouse, bool pressed, bool down, bool canCollapse)
    {
        _hudAnchor ??= LoadHudAnchor();
        Point Place() => _hudAnchor.Place(Main.screenWidth, Main.screenHeight, TrackerCard.Width, card.Height);
        var corner = Place();
        var local = new Point(mouse.X - corner.X, mouse.Y - corner.Y);
        if (pressed && card.Handle.Contains(local))
        {
            _hudGrab = local;
            _hudGrabStart = mouse;
            _hudDragMoved = false;
            return corner;
        }
        if (_hudGrab is not { } grab) return corner;
        if (down)
        {
            _hudDragMoved |= Math.Abs(mouse.X - _hudGrabStart.X) >= 4 || Math.Abs(mouse.Y - _hudGrabStart.Y) >= 4;
            if (!_hudDragMoved) return corner;
            // 先夹回屏幕内再记下来，拖出边界后往回拖立刻跟手
            _hudAnchor = new HudAnchor { X = mouse.X - grab.X, Y = mouse.Y - grab.Y };
            _hudAnchor = HudAnchor.At(Place(), Main.screenWidth, TrackerCard.Width);
            return Place();
        }
        _hudGrab = null;
        if (_hudDragMoved) SaveHudAnchor(_hudAnchor);
        else if (canCollapse)
        {
            _hudCollapsed = !_hudCollapsed;
            SoundEngine.PlaySound(SoundID.MenuTick);
        }
        return corner;
    }

    private static void Fill(Rectangle area, Color color) =>
        Main.spriteBatch.Draw(TextureAssets.MagicPixel.Value, area, new Rectangle(0, 0, 1, 1), color);

    private sealed class GameCanvas(AkashicOverlaySystem owner) : IHudCanvas
    {
        private static DynamicSpriteFont Font => FontAssets.MouseText.Value;

        public void Fill(Rectangle area, Color color) => AkashicOverlaySystem.Fill(area, color);

        public int Measure(string text, float scale) => (int)Math.Ceiling(Font.MeasureString(text).X * scale);

        public void Text(string text, Rectangle area, Color color, float scale, Align align)
        {
            if (area.Width <= 0 || text.Length == 0) return;
            if (Measure(text, scale) > area.Width)
            {
                int n = text.Length;
                while (n > 0 && Measure(text[..n] + "…", scale) > area.Width) n--;
                text = text[..n] + "…";
            }
            int slack = area.Width - Measure(text, scale);
            int x = area.X + (align == Align.Left ? 0 : align == Align.Right ? slack : slack / 2);
            // MouseText 的行框比字高，字集中在上半部分：汉字占 -1 到 18，数字占 2 到 17，中线都在 9 附近。
            int y = area.Y + (int)Math.Round(area.Height / 2f - 9 * scale);
            Main.spriteBatch.DrawString(Font, text, new Vector2(x, y), color, 0f, Vector2.Zero, scale, SpriteEffects.None, 0f);
        }

        public void Item(int type, Rectangle area)
        {
            if (type <= ItemID.None || type >= TextureAssets.Item.Length) return;
            Main.instance.LoadItem(type);
            var texture = TextureAssets.Item[type]?.Value;
            if (texture == null || texture.IsDisposed) return;
            var frame = Main.itemAnimations[type]?.GetFrame(texture, 0) ?? texture.Bounds;
            float scale = Math.Min((float)area.Width / frame.Width, (float)area.Height / frame.Height);
            int w = Math.Max(1, (int)Math.Round(frame.Width * scale)), h = Math.Max(1, (int)Math.Round(frame.Height * scale));
            Main.spriteBatch.Draw(texture, new Rectangle(area.X + (area.Width - w) / 2, area.Y + (area.Height - h) / 2, w, h), frame, Color.White);
        }

        public void Map(Rectangle area)
        {
            if (owner._hudMap is { } map) owner.DrawTrackerMap(area, map.Player, map.Ore, map.Target);
        }
    }
}
