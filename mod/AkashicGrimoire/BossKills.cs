#nullable enable
using System;

namespace AkashicGrimoire;

/// <summary>
/// 哪些 NPC 倒下才算打完一个 Boss。只列最后一个阶段；没打完时游戏也会让一部分先死，
/// 所以同一行里还有别的活着就不算。城镇和头像用的名单在 AkashicPortraits。
/// </summary>
internal static class BossKills
{
    // 编号与 ui/data/bosses.ts 相同。同一个编号占几行时，几行是分开打的 Boss。
    internal static readonly (string Id, string[] Npcs)[] Fights =
    {
        ("grand_thunder_bird", new[] { "ThoriumMod/TheGrandThunderBird" }),
        ("king_slime", new[] { "KingSlime" }),
        ("desert_scourge", new[] { "CalamityMod/DesertScourgeHead" }),
        ("eye_of_cthulhu", new[] { "EyeofCthulhu" }),
        ("crabulon", new[] { "CalamityMod/Crabulon" }),
        // 每一节都会单独倒下
        ("eow_boc", new[] { "EaterofWorldsHead", "EaterofWorldsBody", "EaterofWorldsTail" }),
        ("eow_boc", new[] { "BrainofCthulhu" }),
        ("queen_jellyfish", new[] { "ThoriumMod/QueenJellyfish" }),
        ("viscount", new[] { "ThoriumMod/Viscount" }),
        ("hive_mind", new[] { "CalamityMod/HiveMind" }),
        ("hive_mind", new[] { "CalamityMod/PerforatorHive" }),
        ("queen_bee", new[] { "QueenBee" }),
        ("skeletron", new[] { "SkeletronHead" }),
        ("deerclops", new[] { "Deerclops" }),
        ("granite_storm", new[] { "ThoriumMod/GraniteEnergyStorm" }),
        ("buried_champion", new[] { "ThoriumMod/BuriedChampion" }),
        ("slime_god", new[] { "CalamityMod/SlimeGodCore" }),
        ("star_scouter", new[] { "ThoriumMod/StarScouter" }),
        ("wall_of_flesh", new[] { "WallofFlesh" }),
        ("borean_strider", new[] { "ThoriumMod/BoreanStriderPopped" }),
        ("fallen_beholder", new[] { "ThoriumMod/FallenBeholder", "ThoriumMod/FallenBeholder2" }),
        ("queen_slime", new[] { "QueenSlimeBoss" }),
        ("cryogen", new[] { "CalamityMod/Cryogen" }),
        ("aquatic_scourge", new[] { "CalamityMod/AquaticScourgeHead" }),
        ("mech_bosses", new[] { "TheDestroyer" }),
        ("mech_bosses", new[] { "Retinazer", "Spazmatism" }),
        ("mech_bosses", new[] { "SkeletronPrime" }),
        ("brimstone_elemental", new[] { "CalamityMod/BrimstoneElemental" }),
        ("lich", new[] { "ThoriumMod/Lich", "ThoriumMod/LichHeadless" }),
        ("calamitas_clone", new[] { "CalamityMod/CalamitasClone" }),
        ("plantera", new[] { "Plantera" }),
        ("leviathan", new[] { "CalamityMod/Leviathan", "CalamityMod/Anahita" }),
        ("astrum_aureus", new[] { "CalamityMod/AstrumAureus" }),
        ("golem", new[] { "Golem" }),
        ("forgotten_one", new[] { "ThoriumMod/ForgottenOneCracked", "ThoriumMod/ForgottenOneReleased" }),
        ("duke_fishron", new[] { "DukeFishron" }),
        ("plaguebringer", new[] { "CalamityMod/PlaguebringerGoliath" }),
        ("empress", new[] { "HallowBoss" }),
        ("ravager", new[] { "CalamityMod/RavagerBody" }),
        ("lunatic_cultist", new[] { "CultistBoss" }),
        ("astrum_deus", new[] { "CalamityMod/AstrumDeusHead" }),
        ("moon_lord", new[] { "MoonLordCore" }),
        ("profaned_guardians", new[] { "CalamityMod/ProfanedGuardianCommander" }),
        ("dragonfolly", new[] { "CalamityMod/Dragonfolly" }),
        ("providence", new[] { "CalamityMod/Providence" }),
        // 专家模式里三个都倒下后才出现噬梦者
        ("primordials", new[] { "ThoriumMod/SlagFury", "ThoriumMod/Aquaius", "ThoriumMod/Omnicide", "ThoriumMod/DreamEater" }),
        ("sentinels", new[] { "CalamityMod/CeaselessVoid" }),
        ("sentinels", new[] { "CalamityMod/StormWeaverHead" }),
        ("sentinels", new[] { "CalamityMod/Signus" }),
        ("polterghast", new[] { "CalamityMod/Polterghast" }),
        ("old_duke", new[] { "CalamityMod/OldDuke" }),
        ("dog", new[] { "CalamityMod/DevourerofGodsHead" }),
        ("yharon", new[] { "CalamityMod/Yharon" }),
        // 阿尔忒弥斯和阿波罗一起倒下，只看阿波罗
        ("exo_mechs", new[] { "CalamityMod/AresBody", "CalamityMod/ThanatosHead", "CalamityMod/Apollo" }),
        ("supreme_calamitas", new[] { "CalamityMod/SupremeCalamitas" }),
    };

    /// <summary>
    /// 这个 NPC 倒下时打完了哪个 Boss，没有打完时为空。othersAlive 回答除它以外还有没有这种 NPC。
    /// Part 表示这个编号下有几个分开打的 Boss，记录里要写明是哪一个。
    /// </summary>
    internal static (string Id, bool Part)? Finished(string npc, Func<string, bool> othersAlive)
    {
        foreach (var (id, npcs) in Fights)
        {
            if (Array.IndexOf(npcs, npc) < 0) continue;
            // 只有一种 NPC、又不会分身的 Boss 可以同时召唤几个，各算一次
            bool several = npcs.Length > 1 || id == "astrum_deus";
            if (several && Array.Exists(npcs, othersAlive.Invoke)) return null;
            return (id, Array.FindAll(Fights, fight => fight.Id == id).Length > 1);
        }
        return null;
    }
}
