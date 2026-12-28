#nullable enable
using System;
using Terraria;
using Terraria.ID;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>每种方块和墙属于哪种地形。原版方块用游戏自己的地形表，模组往表里加的也算。</summary>
internal static class AkashicBiomes
{
    /// <summary>蘑菇草和丛林草只长在边上，分量要比底下的泥土重。</summary>
    internal readonly record struct Vote(Biome Biome, byte Weight);

    internal static Vote[] Tiles()
    {
        var table = new Vote[TileLoader.TileCount];
        for (int type = 0; type < table.Length; type++)
        {
            // 腐化的沙子和冰在几张表里都有，先看是不是被感染的
            table[type] = TileID.Sets.CorruptBiome[type] > 0 ? new(Biome.Corruption, 2)
                : TileID.Sets.CrimsonBiome[type] > 0 ? new(Biome.Crimson, 2)
                : TileID.Sets.HallowBiome[type] > 0 ? new(Biome.Hallow, 2)
                : TileID.Sets.MushroomBiome[type] > 0 ? new(Biome.Mushroom, 6)
                : TileID.Sets.JungleBiome[type] > 0 ? new(Biome.Jungle, 2)
                : TileID.Sets.SnowBiome[type] > 0 ? new(Biome.Snow, 1)
                : TileID.Sets.SandBiome[type] > 0 ? new(Biome.Desert, 1)
                : default;
            if (TileID.Sets.DungeonBiome[type] > 0) table[type] = new(Biome.Dungeon, 2);
        }
        table[TileID.Mud] = new(Biome.Jungle, 1);
        table[TileID.Hive] = new(Biome.Jungle, 1);
        table[TileID.LihzahrdBrick] = new(Biome.Temple, 3);
        table[TileID.Granite] = new(Biome.Granite, 2);
        table[TileID.Marble] = new(Biome.Marble, 2);
        table[TileID.Ash] = table[TileID.AshGrass] = new(Biome.Underworld, 1);
        for (int type = TileID.Count; type < table.Length; type++)
            if (TileLoader.GetTile(type) is { } tile && OfMod(tile.Mod.Name, tile.Name) is var biome and not Biome.Sky)
                table[type] = new(biome, 2);
        return table;
    }

    internal static Biome[] Walls()
    {
        var table = new Biome[WallLoader.WallCount];
        void Set(Biome biome, params int[] types)
        {
            foreach (int type in types) table[type] = biome;
        }
        Set(Biome.Snow, WallID.SnowWallUnsafe, WallID.IceUnsafe);
        Set(Biome.Desert, WallID.Sandstone, WallID.HardenedSand);
        Set(Biome.Jungle, WallID.JungleUnsafe, WallID.JungleUnsafe1, WallID.JungleUnsafe2, WallID.JungleUnsafe3, WallID.JungleUnsafe4,
            WallID.MudUnsafe, WallID.HiveUnsafe);
        Set(Biome.Corruption, WallID.CorruptGrassUnsafe, WallID.EbonstoneUnsafe, WallID.CorruptHardenedSand, WallID.CorruptSandstone);
        Set(Biome.Crimson, WallID.CrimsonGrassUnsafe, WallID.CrimstoneUnsafe, WallID.CrimsonHardenedSand, WallID.CrimsonSandstone);
        Set(Biome.Hallow, WallID.HallowedGrassUnsafe, WallID.HallowHardenedSand, WallID.HallowSandstone);
        Set(Biome.Mushroom, WallID.MushroomUnsafe);
        Set(Biome.Granite, WallID.GraniteUnsafe);
        Set(Biome.Marble, WallID.MarbleUnsafe);
        Set(Biome.Spider, WallID.SpiderUnsafe);
        Set(Biome.Temple, WallID.LihzahrdBrickUnsafe);
        for (int type = 0; type < table.Length; type++)
        {
            if (type < Main.wallDungeon.Length && Main.wallDungeon[type]) table[type] = Biome.Dungeon;
            if (type >= WallID.Count && WallLoader.GetWall(type) is { } wall) table[type] = OfMod(wall.Mod.Name, wall.Name);
        }
        return table;
    }

    /// <summary>只认大地形的方块，家具和砖按名字也会碰上，数量少，不影响结果。</summary>
    private static Biome OfMod(string mod, string name)
    {
        bool Has(string part) => name.Contains(part, StringComparison.OrdinalIgnoreCase);
        return mod switch
        {
            "CalamityMod" when Has("Navystone") || Has("Navyslate") || Has("Eutrophic") || Has("SeaPrism") => Biome.SunkenSea,
            "CalamityMod" when Has("AbyssGravel") || Has("Voidstone") || Has("PlantyMush") || Has("PyreMantle") => Biome.Abyss,
            "CalamityMod" when Has("Sulphurous") => Biome.Sulphur,
            "CalamityMod" when Has("Astral") || Has("NovaeSlag") => Biome.Astral,
            "CalamityMod" when Has("BrimstoneSlag") || Has("Scorched") || Has("InfernalSuevite") => Biome.Crag,
            "ThoriumMod" when Has("Marine") || Has("AquaticDepths") => Biome.AquaticDepths,
            _ => Biome.Sky,
        };
    }
}
