using System;
using System.Collections.Generic;
using System.Linq;
using AkashicGrimoire;

static class BossTests
{
    public static void Run(Action<bool, string> check)
    {
        // Kills the NPCs in order and lists the bosses that were finished on the way.
        string Fight(params string[] deaths)
        {
            var alive = deaths.ToList();
            var done = new List<string>();
            foreach (string npc in deaths)
            {
                alive.Remove(npc);
                if (BossKills.Finished(npc, alive.Contains) is var (id, part)) done.Add(part ? id + ":" + npc : id);
            }
            return string.Join(" ", done);
        }

        check(Fight("EyeofCthulhu") == "eye_of_cthulhu", "a boss counts when it dies");
        check(Fight("EyeofCthulhu", "EyeofCthulhu") == "eye_of_cthulhu eye_of_cthulhu", "two summoned at once count twice");
        check(Fight("ServantofCthulhu", "GolemHead", "SkeletronHand") == "", "minions and limbs do not count");
        check(Fight("EaterofWorldsBody", "EaterofWorldsHead", "EaterofWorldsTail") == "eow_boc:EaterofWorldsTail", "a worm counts with its last segment");
        check(Fight("Retinazer", "Spazmatism", "TheDestroyer") == "mech_bosses:Spazmatism mech_bosses:TheDestroyer", "twins count once, other mechs apart");
        check(Fight("CalamityMod/Leviathan", "CalamityMod/Anahita") == "leviathan", "a pair counts once");
        check(Fight("CalamityMod/AstrumDeusHead", "CalamityMod/AstrumDeusHead") == "astrum_deus", "a boss that splits counts once");
        check(Fight("ThoriumMod/SlagFury", "ThoriumMod/Aquaius", "ThoriumMod/Omnicide", "ThoriumMod/DreamEater") == "primordials", "the last phase finishes the fight");
        check(Fight("ThoriumMod/BoreanStrider", "ThoriumMod/BoreanStriderPopped") == "borean_strider", "an earlier phase does not count");
    }
}
