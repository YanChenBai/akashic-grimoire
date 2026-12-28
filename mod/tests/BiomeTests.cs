using System;
using AkashicGrimoire;

static class BiomeTests
{
    private const int Width = 2400, Height = 1200, Surface = 400;

    public static void Run(Action<bool, string> check)
    {
        static bool In(int x, int y, int left, int top, int right, int bottom) => x >= left && x < right && y >= top && y < bottom;
        var grid = new BiomeGrid(Width, Height, Surface);
        for (int x = 0; x < Width; x++)
        {
            for (int y = 0; y < Height; y++)
            {
                bool island = In(x, y, 1200, 150, 1300, 190), cave = In(x, y, 900, 600, 940, 640), sea = In(x, y, 0, 300, 200, 360);
                bool solid = (y >= 300 || island) && !cave && !sea;
                var vote = !solid ? Biome.Sky
                    : In(x, y, 0, 300, 300, 400) ? Biome.Desert
                    : In(x, y, 700, 300, 1100, 900) ? Biome.Jungle
                    : In(x, y, 1500, 700, 1600, 760) ? Biome.Mushroom
                    // 蘑菇地底下的泥，还有别处的一小块泥
                    : In(x, y, 1500, 760, 1600, 800) || In(x, y, 2000, 700, 2016, 716) ? Biome.Jungle
                    : Biome.Sky;
                grid.Add(y, vote, 2, solid, sea, false);
            }
            grid.EndColumn(x);
        }
        var map = grid.Finish();
        Biome At(int x, int y) => map[y / BiomeGrid.Step * (Width / BiomeGrid.Step) + x / BiomeGrid.Step];

        check(At(1800, 350) == Biome.Forest && At(1800, 500) == Biome.Cavern && At(1800, 1100) == Biome.Underworld, "plain ground is told apart by depth");
        check(At(800, 350) == Biome.Jungle && At(900, 620) == Biome.Jungle, "a cave belongs to the biome around it");
        check(At(100, 330) == Biome.Ocean && At(250, 350) == Biome.Ocean, "sand and water at the edge of the world are the ocean");
        check(At(1250, 170) == Biome.Sky && At(1800, 100) == Biome.Sky, "a floating island is not a forest");
        check(At(1550, 730) == Biome.Mushroom && At(1550, 780) == Biome.Mushroom, "the mud below glowing mushrooms is no jungle");
        check(At(2008, 708) == Biome.Cavern, "a few blocks do not make a biome");
        check(grid.Pack().Cells.Length < 4000, "the packed map stays small");
    }
}
