using System;
using System.Linq;
using AkashicGrimoire;
using Microsoft.Xna.Framework;

static class OreTests
{
    public static void Run(Action<bool, string> check)
    {
        // native/src/ore_map/tiles.rs 用同一串数据检查解码
        int[] sample = [5, 6, 7, 1208, 1209];
        check(Convert.ToBase64String(OreTiles.Pack(sample)) == "BQOwCQI=", "tile encoding shared with the renderer");
        check(OreTiles.Unpack(OreTiles.Pack([])).Length == 0, "empty tile list");

        const int height = 300, width = 500;
        var random = new Random(7);
        int[] Some(int count) => Enumerable.Range(0, count).Select(_ => random.Next(width * height)).Distinct().Order().ToArray();
        var tiles = Some(4000);
        check(OreTiles.Unpack(OreTiles.Pack(tiles)).SequenceEqual(tiles), "tile list round trip");

        int[] added = Some(300).Except(tiles).ToArray(), removed = tiles.Where(_ => random.Next(10) == 0).ToArray();
        check(OreTiles.Apply(tiles, added, removed).SequenceEqual(tiles.Except(removed).Union(added).Order()), "world edits merge in order");
        check(OreTiles.Apply(tiles, removed, []).SequenceEqual(tiles), "repeated edits change nothing");

        bool nearest = true;
        for (int i = 0; i < 400; i++)
        {
            var list = i % 2 == 0 ? tiles : Some(1 + i / 40);
            int x = random.Next(width), y = random.Next(height);
            long Far(int tile) => (long)(tile / height - x) * (tile / height - x) + (tile % height - y) * (tile % height - y);
            nearest &= Far(OreTiles.Nearest(list, height, x, y)) == list.Min(Far);
        }
        check(nearest && OreTiles.Nearest([], height, 1, 1) == -1, "nearest block matches a full search");

        int[] vein = [50 * height + 40, 50 * height + 41, 51 * height + 41, 90 * height + 40];
        int Follow(int[] left, bool single = false) => OreTiles.Follow(left, height, 50, 41, single);
        check(Follow(vein) == vein[1], "a chosen block is kept while it exists");
        check(Follow([vein[0], vein[3]]) == vein[0], "a mined block hands over to its vein");
        check(Follow([vein[3]]) == -1 && Follow([]) == -1, "a finished vein ends the choice");
        check(Follow([vein[0]], single: true) == -1, "a taken treasure ends the choice");

        Color ore = new(200, 100, 50), ground = new(90, 90, 90);
        var pixels = Enumerable.Repeat(ground, 40 * 20).ToArray();
        OreMinimap.Mark(pixels, 40, 100, 50, [90 * height + 60, 100 * height + 50, 110 * height + 60, 111 * height + 60], height, false, ore);
        var marked = Enumerable.Range(0, pixels.Length).Where(i => pixels[i] == ore).ToArray();
        check(marked.SequenceEqual(new[] { 0, 10 * 40 + 10, 10 * 40 + 11 }), "minimap marks exactly the visible blocks");
        MapZoom far = new(-1), near = new(2);
        check(new MapZoom(0).Turn(9).Block == 8 && new MapZoom(0).Turn(-9).Step == 4 && new MapZoom(1).Turn(-1) == default, "the wheel stops at both ends");
        check(far.Screen(9) == 4 && far.Screen(-1) == -1 && near.Screen(-3) == -12 && near.Step == 1, "distances follow the zoom");
        var shrunk = Enumerable.Repeat(ground, 40 * 20).ToArray();
        OreMinimap.Mark(shrunk, 40, 100, 50, [120 * height + 70, 121 * height + 71, 179 * height + 89], height, false, ore, far);
        check(Enumerable.Range(0, shrunk.Length).Where(i => shrunk[i] == ore).SequenceEqual([10 * 40 + 10, 19 * 40 + 39]), "zoomed out, blocks share a pixel and none is lost");
        var large = Enumerable.Repeat(ground, 40 * 20).ToArray();
        OreMinimap.Mark(large, 40, 100, 50, [110 * height + 60], height, true, ore, near);
        check(large.Count(c => c == ore) == 4 && large.Count(c => c == ground) == large.Length - 4, "zoomed in, a treasure is its two by two tiles");
        check(pixels[9 * 40 + 9] != ground && pixels[8 * 40 + 8] == ground, "minimap blocks have a one pixel outline");
    }
}
