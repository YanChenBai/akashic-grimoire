using System;
using System.Linq;
using AkashicGrimoire;
using Microsoft.Xna.Framework;

static class MapTests
{
    public static void Run(Action<bool, string> check)
    {
        // 小地图、叠加地图、全屏地图放得很小和很大
        var views = new[] { new Rectangle(1600, 90, 240, 240), new Rectangle(0, 0, 1920, 1080), new Rectangle(0, 0, 3840, 2160) };
        bool inside = true, straight = true, steady = true, ends = true;
        var random = new Random(11);
        foreach (var view in views)
            for (int i = 0; i < 400; i++)
            {
                float zoom = MathF.Pow(2, random.Next(-4, 5));
                Vector2 Near(float far) => new(view.X + view.Width / 2 + (random.NextSingle() - .5f) * far * zoom, view.Y + view.Height / 2 + (random.NextSingle() - .5f) * far * zoom);
                Vector2 from = Near(200), to = Near(4000);
                bool Seen(Vector2 at) => at.X >= view.X - .1f && at.X <= view.Right + .1f && at.Y >= view.Y - .1f && at.Y <= view.Bottom + .1f;
                if (MapRoute.Through(from, to, view) is not { } route)
                {
                    ends &= !Seen(from) && !Seen(to);
                    continue;
                }
                ends &= route.Reaches == Seen(to) && (route.Reaches || Seen(route.At(route.End)));
                var dots = route.Dots(12, 18, 16).ToArray();
                inside &= dots.All(Seen) && dots.Length < 400;
                straight &= dots.All(at => Math.Abs((at.X - from.X) * (to.Y - from.Y) - (at.Y - from.Y) * (to.X - from.X)) <= Math.Max(1, route.Length) * .5f);
                // 地图拖动后，同一条线上的点跟着地图一起走
                var moved = MapRoute.Through(new(from.X + 7, from.Y), new(to.X + 7, to.Y), new Rectangle(view.X + 7, view.Y, view.Width, view.Height));
                steady &= moved is { } other && Math.Abs(other.Dots(12, 18, 16).Count() - dots.Length) <= 1;
            }
        check(inside, "the line stays on the visible map at every zoom");
        check(straight, "the line runs from the player to the target");
        check(ends, "a target off the map gets an arrow on its edge");
        check(steady, "dragging the map takes the dots along");

        var box = new Rectangle(0, 0, 200, 200);
        var right = MapRoute.Through(new(100, 100), new(900, 100), box)!.Value;
        check(!right.Reaches && right.At(right.End) == new Vector2(200, 100) && right.Angle == 0, "the arrow sits where the line leaves");
        check(MapRoute.Through(new(-50, -50), new(-20, 900), box) == null, "a line that misses the map is not drawn");
        check(MapRoute.Through(new(-50, 100), new(900, 100), box) is { Reaches: false, Start: 50 }, "a line crossing the map shows its middle");
        check(MapRoute.Through(new(50, 50), new(50, 50), box) is { Reaches: true, Length: 0 } here && !here.Dots(12, 18, 16).Any(), "standing on the target draws only the mark");

        var diamond = MapMark.Diamond(MapMark.Own, 39);
        var arrow = MapMark.Arrow(MapMark.Own, 39);
        Color At(Color[] pixels, int x, int y) => pixels[y * 39 + x];
        check(Enumerable.Range(0, diamond.Length).All(i => diamond[i] == diamond[^(i + 1)]) && diamond.Contains(MapMark.Own), "the mark is centered on its block");
        check(Enumerable.Range(0, arrow.Length).All(i => arrow[i] == At(arrow, i % 39, 39 - 1 - i / 39)) && At(arrow, 38, 19) == MapMark.Outline && At(arrow, 38, 0).A == 0, "the arrow points right");
    }
}
