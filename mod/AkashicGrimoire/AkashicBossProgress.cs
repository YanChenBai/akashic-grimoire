#nullable enable
using System;
using System.Collections.Generic;
using System.Reflection;
using Terraria;
using Terraria.ModLoader;

namespace AkashicGrimoire;

// The same world flags are loaded from the save in single-player and synchronized
// by Terraria and the installed content mods in multiplayer. Never infer a kill
// from an NPC despawning, a multipart boss segment dying or a manual UI stamp.
public sealed class AkashicBossProgress : ModSystem
{
    private readonly List<(string Id, Func<bool> Read)> _flags = new();

    public override void PostSetupContent()
    {
        if (Main.dedServ) return;

        void Vanilla(string id, Func<bool> read) => _flags.Add((id, read));
        Vanilla("king_slime", () => NPC.downedSlimeKing);
        Vanilla("eye_of_cthulhu", () => NPC.downedBoss1);
        Vanilla("eow_boc", () => NPC.downedBoss2);
        Vanilla("queen_bee", () => NPC.downedQueenBee);
        Vanilla("skeletron", () => NPC.downedBoss3);
        Vanilla("deerclops", () => NPC.downedDeerclops);
        Vanilla("wall_of_flesh", () => Main.hardMode);
        Vanilla("queen_slime", () => NPC.downedQueenSlime);
        Vanilla("mech_bosses", () => NPC.downedMechBoss1 && NPC.downedMechBoss2 && NPC.downedMechBoss3);
        Vanilla("plantera", () => NPC.downedPlantBoss);
        Vanilla("golem", () => NPC.downedGolemBoss);
        Vanilla("duke_fishron", () => NPC.downedFishron);
        Vanilla("empress", () => NPC.downedEmpressOfLight);
        Vanilla("lunatic_cultist", () => NPC.downedAncientCultist);
        Vanilla("moon_lord", () => NPC.downedMoonlord);

        // "+" joins flags that must all be set.
        Bind("CalamityMod", "DownedBossSystem",
            ("desert_scourge", "downedDesertScourge"), ("crabulon", "downedCrabulon"),
            ("hive_mind", "downedHiveMind"), ("hive_mind", "downedPerforator"),
            ("slime_god", "downedSlimeGod"), ("cryogen", "downedCryogen"),
            ("aquatic_scourge", "downedAquaticScourge"), ("brimstone_elemental", "downedBrimstoneElemental"),
            ("calamitas_clone", "downedCalamitasClone"), ("leviathan", "downedLeviathan"),
            ("astrum_aureus", "downedAstrumAureus"), ("plaguebringer", "downedPlaguebringer"),
            ("ravager", "downedRavager"), ("astrum_deus", "downedAstrumDeus"),
            ("profaned_guardians", "downedGuardians"), ("dragonfolly", "downedDragonfolly"),
            ("providence", "downedProvidence"), ("sentinels", "downedCeaselessVoid+downedStormWeaver+downedSignus"),
            ("polterghast", "downedPolterghast"), ("old_duke", "downedBoomerDuke"),
            ("dog", "downedDoG"), ("yharon", "downedYharon"), ("exo_mechs", "downedExoMechs"),
            ("supreme_calamitas", "downedCalamitas"));
        Bind("ThoriumMod", "ThoriumWorld",
            ("grand_thunder_bird", "downedTheGrandThunderBird"), ("queen_jellyfish", "downedQueenJellyfish"),
            ("viscount", "downedViscount"), ("granite_storm", "downedGraniteEnergyStorm"),
            ("buried_champion", "downedBuriedChampion"), ("star_scouter", "downedStarScouter"),
            ("borean_strider", "downedBoreanStrider"), ("fallen_beholder", "downedFallenBeholder"),
            ("lich", "downedLich"), ("forgotten_one", "downedForgottenOne"),
            ("primordials", "downedThePrimordials"));
    }

    private void Bind(string modName, string typeName, params (string Id, string Members)[] entries)
    {
        if (!ModLoader.TryGetMod(modName, out var mod)) return;
        var type = mod.Code.GetType($"{modName}.{typeName}");
        foreach (var (id, members) in entries)
        {
            var reads = Array.ConvertAll(members.Split('+'), member => Reader(type, member));
            if (Array.IndexOf(reads, null) >= 0) Mod.Logger.Warn($"Missing boss flag: {modName}.{typeName}.{members}");
            else _flags.Add((id, () => Array.TrueForAll(reads, read => read!())));
        }
    }

    private static Func<bool>? Reader(Type? type, string member)
    {
        const BindingFlags flags = BindingFlags.Static | BindingFlags.Public;
        if (type?.GetProperty(member, flags)?.GetMethod is { ReturnType: var result } getter && result == typeof(bool))
            return getter.CreateDelegate<Func<bool>>();
        return type?.GetField(member, flags) is { FieldType: var kind } field && kind == typeof(bool)
            ? () => field.GetValue(null) is true : null;
    }

    internal HashSet<string> ReadDefeated()
    {
        var result = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (id, read) in _flags)
            if (read()) result.Add(id);
        return result;
    }
}
