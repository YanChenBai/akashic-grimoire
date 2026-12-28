using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using AkashicGrimoire;
using Microsoft.Xna.Framework;

static class HudTests
{
    private sealed record Stroke(string Kind, Rectangle Area, Color Color = default, string Text = "", float Scale = 0, Align Align = default, int Type = 0);

    private sealed class Recorder : IHudCanvas
    {
        public readonly List<Stroke> Strokes = new();
        public void Fill(Rectangle area, Color color) => Strokes.Add(new("fill", area, color));
        public void Text(string text, Rectangle area, Color color, float scale, Align align) => Strokes.Add(new("text", area, color, text, scale, align));
        /// <summary>按 MouseText 的字宽取偏大的估计：汉字约 20，数字和字母约 11。</summary>
        public int Measure(string text, float scale) => (int)Math.Ceiling(text.Sum(c => c > 0x2000 ? 20.0 : c == ' ' ? 6 : 11) * scale);
        public void Item(int type, Rectangle area) => Strokes.Add(new("item", area, Type: type));
        public void Map(Rectangle area) => Strokes.Add(new("map", area));
    }

    private static readonly HudRoute Route = new(-1254, 803, "西1023 · 洞穴812");
    private static readonly HudItem Craft = new(3, "制作单元", 2, 4), Ore = new(9, "未注魔的天蓝矿", 126, 9999);
    private static readonly HudItem Spot = new(23, "地下发光蘑菇地", 0, 0);
    private static readonly HudItem[] Parts = Enumerable.Range(1, 9).Select(i => new HudItem(i, $"第 {i} 种材料", i * 3, 30)).ToArray();
    private const string Here = "西3802 · 地狱1204";

    private static readonly (string Name, HudModel Model)[] Cards =
    [
        ("position", new() { Position = Here }),
        ("mining", new() { Goal = new(9, "生命水晶", 3, 10), Route = Route, Position = Here }),
        ("materials", new() { Goal = Craft, Unit = " 种", Ore = Ore, CanCycle = true, Route = Route, Position = Here }),
        ("one ore", new() { Goal = Craft, Unit = " 种", Ore = Ore, Route = Route }),
        ("map hidden", new() { Goal = Craft, Unit = " 种", Ore = Ore, CanCycle = true, Route = Route, MapHidden = true, Position = Here }),
        ("collapsed", new() { Goal = Craft, Unit = " 种", Collapsed = true, Position = Here }),
        ("collapsed bare", new() { Goal = Craft, Unit = " 种", Collapsed = true }),
        ("missing", new() { Goal = Craft, Unit = " 种", Missing = Parts, Position = Here }),
        ("done", new() { Goal = Craft with { Have = 4 }, Unit = " 种", Done = true, Status = "合成材料已备齐", Lookup = "查合成", Position = Here }),
        ("long name", new() { Goal = new(5, "一个名字长得离谱的模组终局武器", 12345, 99999), Status = "还需采集 87654 个", Lookup = "查物品" }),
        ("place", new() { Goal = Spot, Place = Spot, Route = Route, Position = Here }),
        ("goal and place", new() { Goal = Craft, Unit = " 种", Place = Spot, Route = Route, Position = Here }),
        ("place without map", new() { Goal = Craft, Unit = " 种", Place = Spot, Route = Route, MapHidden = true }),
    ];

    public static void Run(Action<bool, string> check)
    {
        foreach (var (name, model) in Cards)
        {
            var card = new TrackerCard(model);
            var canvas = new Recorder();
            card.Draw(canvas, 0, 0, new Point(-1, -1), false);
            var whole = new Rectangle(0, 0, TrackerCard.Width, card.Height);
            var shadow = new Rectangle(0, 0, whole.Width + 3, whole.Height + 4);
            var texts = canvas.Strokes.Where(s => s.Kind == "text").ToArray();
            bool apart = true;
            for (int i = 0; i < texts.Length; i++)
                for (int j = 0; j < i; j++) apart &= !texts[i].Area.Intersects(texts[j].Area);
            check(canvas.Strokes.All(s => (s.Kind == "fill" ? shadow : whole).Contains(s.Area)) && apart
                && texts.All(t => t.Area.Width > 0 && t.Area.Height >= 20 * t.Scale), $"card '{name}' keeps everything inside and apart");
            if (canvas.Strokes.Find(s => s.Kind == "map") is { } map)
                check(map.Area is { Width: TrackerCard.MapWidth, Height: TrackerCard.MapHeight }
                    && texts.All(t => !t.Area.Intersects(map.Area)), $"card '{name}' leaves the map uncovered");
        }

        foreach (int index in new[] { 0, 1 })
        {
            var card = new TrackerCard(Cards[index].Model);
            var canvas = new Recorder();
            card.Draw(canvas, 0, 0, new Point(-1, -1), false);
            var text = canvas.Strokes.Last(s => s.Text == Here).Area;
            // 上沿是顶边或分割线，下沿是底部的深色木边
            int top = index == 0 ? 2 : canvas.Strokes.Last(s => s.Kind == "fill" && s.Area.Height == 1 && s.Area.Width == TrackerCard.Width - 20).Area.Bottom;
            check(Math.Abs((text.Y + text.Bottom) / 2.0 - (top + card.Height - 4) / 2.0) <= 0.5, $"position text is centered in card '{Cards[index].Name}'");
        }

        // 每个按钮：画在哪里就能点到，且只有那里能点
        var cycling = new TrackerCard(Cards[2].Model);
        var hits = new Dictionary<HudAction, Rectangle>();
        for (int y = 0; y < cycling.Height; y++)
            for (int x = 0; x < TrackerCard.Width; x++)
            {
                var action = cycling.Draw(new Recorder(), 700, 90, new Point(700 + x, 90 + y), true);
                if (action == HudAction.None) continue;
                if (!hits.TryGetValue(action, out var area)) area = new Rectangle(x, y, 1, 1);
                hits[action] = new Rectangle(Math.Min(area.X, x), Math.Min(area.Y, y), Math.Max(area.Right, x + 1) - Math.Min(area.X, x), Math.Max(area.Bottom, y + 1) - Math.Min(area.Y, y));
            }
        var drawn = new Recorder();
        cycling.Draw(drawn, 0, 0, new Point(-1, -1), false);
        check(hits.Count == 3 && hits.Values.All(hit => drawn.Strokes.Any(s => s.Kind == "text" && s.Align == Align.Center && s.Area == hit)), "buttons react exactly where they are drawn");
        check(hits.Values.All(hit => !hit.Intersects(cycling.Handle)), "buttons never sit on the drag handle");

        // 停靠：任何分辨率和界面缩放下都完整可见，改回来位置不变
        bool visible = true, kept = true;
        foreach (var (w, h) in new[] { (1280, 720), (1366, 768), (1920, 1080), (2560, 1440), (3440, 1440), (3840, 2160) })
            for (float ui = 1; ui <= 2; ui += .25f)
            {
                int sw = (int)(w / ui), sh = (int)(h / ui);
                foreach (var corner in new[] { new Point(8, 8), new Point(sw - TrackerCard.Width - 8, 200), new Point(300, sh - 60) })
                {
                    var anchor = HudAnchor.At(corner, sw, TrackerCard.Width);
                    kept &= anchor.Place(sw, sh, TrackerCard.Width, 40) == corner;
                    foreach (var (ow, oh) in new[] { (640, 360), (1920, 1080), (3840, 2160) })
                    {
                        var at = anchor.Place(ow, oh, TrackerCard.Width, 280);
                        visible &= new Rectangle(0, 0, ow, oh).Contains(new Rectangle(at.X, at.Y, TrackerCard.Width, 280));
                    }
                }
            }
        check(visible, "card stays on screen after resolution and UI scale changes");
        check(kept, "a dragged card comes back to the same place");
        var docked = HudAnchor.At(new Point(1920 - TrackerCard.Width - 18, 300), 1920, TrackerCard.Width);
        check(docked.Place(2560, 1440, TrackerCard.Width, 280).X == 2560 - TrackerCard.Width - 18, "card stays docked to the right edge");
    }

    /// <summary>把每种卡片的绘制指令写成 JSON，供脚本画成图片查看。</summary>
    public static void Preview(string file)
    {
        var cards = Cards.Select(entry =>
        {
            var card = new TrackerCard(entry.Model);
            var canvas = new Recorder();
            card.Draw(canvas, 0, 0, new Point(-1, -1), false);
            return new { entry.Name, Width = TrackerCard.Width, card.Height, canvas.Strokes };
        });
        File.WriteAllText(file, JsonSerializer.Serialize(cards));
    }
}
