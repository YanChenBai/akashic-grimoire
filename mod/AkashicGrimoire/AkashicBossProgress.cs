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

        _flags.Add(("king_slime", () => NPC.downedSlimeKing));
        _flags.Add(("eye_of_cthulhu", () => NPC.downedBoss1));
        _flags.Add(("eow_boc", () => NPC.downedBoss2));
        _flags.Add(("skeletron", () => NPC.downedBoss3));
        _flags.Add(("wall_of_flesh", () => Main.hardMode));
        _flags.Add(("mech_bosses", () => NPC.downedMechBoss1 && NPC.downedMechBoss2 && NPC.downedMechBoss3));
        _flags.Add(("plantera", () => NPC.downedPlantBoss));
        _flags.Add(("golem", () => NPC.downedGolemBoss));
        _flags.Add(("lunatic_cultist", () => NPC.downedAncientCultist));
        _flags.Add(("moon_lord", () => NPC.downedMoonlord));

        Bind("CalamityMod", "DownedBossSystem",
            ("desert_scourge", "downedDesertScourge"), ("crabulon", "downedCrabulon"),
            ("hive_mind", "downedHiveMind"), ("hive_mind", "downedPerforator"),
            ("slime_god", "downedSlimeGod"), ("cryogen", "downedCryogen"),
            ("calamitas_clone", "downedCalamitasClone"), ("providence", "downedProvidence"),
            ("dog", "downedDoG"), ("yharon", "downedYharon"), ("supreme_calamitas", "downedCalamitas"));
        Bind("ThoriumMod", "ThoriumWorld",
            ("grand_thunder_bird", "downedTheGrandThunderBird"),
            ("queen_jellyfish", "downedQueenJellyfish"), ("queen_jellyfish", "downedGraniteEnergyStorm"));
    }

    private void Bind(string modName, string typeName, params (string Id, string Member)[] entries)
    {
        if (!ModLoader.TryGetMod(modName, out var mod)) return;
        var type = mod.Code.GetType($"{modName}.{typeName}");
        const BindingFlags flags = BindingFlags.Static | BindingFlags.Public;
        foreach (var (id, member) in entries)
        {
            if (type?.GetProperty(member, flags)?.GetMethod is { ReturnType: var result } getter && result == typeof(bool))
                _flags.Add((id, getter.CreateDelegate<Func<bool>>()));
            else if (type?.GetField(member, flags) is { FieldType: var fieldType } field && fieldType == typeof(bool))
                _flags.Add((id, () => field.GetValue(null) is true));
            else
                Mod.Logger.Warn($"Missing boss flag: {modName}.{typeName}.{member}");
        }
    }

    internal HashSet<string> ReadDefeated()
    {
        var result = new HashSet<string>(StringComparer.Ordinal);
        foreach (var (id, read) in _flags)
            if (read()) result.Add(id);
        return result;
    }
}
