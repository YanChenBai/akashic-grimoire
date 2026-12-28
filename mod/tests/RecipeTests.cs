using System;
using System.Collections.Generic;
using System.Linq;
using AkashicGrimoire;

static class RecipeTests
{
    const int Ore = 1, Bar = 2, Fence = 3, Star = 4, Soot = 5, Solar = 6, Vortex = 7, Nebula = 8,
        Copper = 9, Silver = 10, HallowedOre = 11, HallowedBar = 12, Stone = 13, OldWall = 14, ModOre = 15, Soul = 16, Shard = 17, Leather = 18, Wood = 19, Platform = 20;

    public static void Run(Action<bool, string> check)
    {
        List<RecipeFacts> recipes =
        [
            new(Bar, [Fence], false),
            new(Bar, [Ore], false, Smelt: true),
            new(Fence, [Bar], false),
            new(Star, [Soot], true),
            new(Solar, [Vortex, Nebula], false),
            new(Vortex, [Solar, Nebula], false),
            new(Nebula, [Solar, Vortex], false),
            new(Silver, [Copper], false),
            new(Copper, [Silver], false),
            new(HallowedBar, [HallowedOre], true, Smelt: true),
            new(Stone, [OldWall], false, FromBuilt: true),
            new(Platform, [Wood], false),
            new(Wood, [Platform], false, FromBuilt: true),
            new(ModOre, [Soul], true),
            new(Leather, [Soul], true),
            new(Leather, [Shard], false, Limited: true),
            new(Leather, [Stone], false),
        ];
        int[] vanilla = [Bar, Fence, Solar, Vortex, Nebula, Silver, Copper, Stone, Leather, Wood, Platform];
        int[] materials = [.. vanilla, Star, HallowedBar];
        var picks = RecipeChoice.Pick(recipes, vanilla.Contains, type => (materials.Contains(type), type == ModOre));
        int Part(int result) => recipes[picks[result].Order[0]].Parts[0];

        check(Part(Bar) == Ore && !picks[Bar].Convert && picks[Bar].Order.Length == 2, "bars come from ore, not from fences");
        check(!picks[HallowedBar].Convert, "a bar smelted from a mod ore is crafted");
        check(picks[Star].Convert, "a vanilla material is found, not converted from a mod one");
        check(new[] { Solar, Vortex, Nebula, Silver, Copper }.All(type => picks[type].Convert), "exchanges in circles are conversions");
        check(picks[Stone].Convert, "walls and platforms do not make blocks");
        check(!picks[Platform].Convert && picks[Wood].Convert, "platforms are made of wood, not the other way round");
        check(picks[ModOre].Convert, "ore is mined");
        check(Part(Leather) == Stone && picks[Leather].Order.Length == 3, "vanilla recipes without conditions come first");
    }
}
