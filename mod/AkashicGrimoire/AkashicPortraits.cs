#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using ReLogic.Content;
using Terraria;
using Terraria.GameContent;
using Terraria.ID;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>
/// 界面用一个整数向游戏要图标。编号分段与 ui/sprite.tsx、native/src/sprites.rs 相同；
/// 置灰由原生端完成，这里只需找到原图。
/// </summary>
internal static class AkashicPortraits
{
    private const int FirstNpc = -10_001;
    private const int GrayItems = -1_000_000;
    /// <summary>怪物是 Monsters 减去 NPC 编号，一直到 GrayItems 为止。</summary>
    private const int Monsters = -40_000;
    /// <summary>模组图标是 ModIcons 减去它在 ModLoader.Mods 里的次序，一直到 Monsters 为止。</summary>
    private const int ModIcons = -31_001;
    private static readonly Dictionary<int, Asset<Texture2D>?> Icons = new();

    // 顺序与 ui/data/bosses.ts 的 ALL_BOSSES 一致。一个条目写了多个名字时用第一张找得到的头像。
    private static readonly (string Id, string[] Npcs)[] Bosses =
    {
        ("grand_thunder_bird", new[] { "ThoriumMod/TheGrandThunderBird" }),
        ("king_slime", new[] { "KingSlime" }),
        ("desert_scourge", new[] { "CalamityMod/DesertScourgeHead" }),
        ("eye_of_cthulhu", new[] { "EyeofCthulhu" }),
        ("crabulon", new[] { "CalamityMod/Crabulon" }),
        ("eow_boc", new[] { "EaterofWorldsHead" }),
        ("queen_jellyfish", new[] { "ThoriumMod/QueenJellyfish" }),
        ("viscount", new[] { "ThoriumMod/Viscount" }),
        ("hive_mind", new[] { "CalamityMod/HiveMind", "CalamityMod/PerforatorHive" }),
        ("queen_bee", new[] { "QueenBee" }),
        ("skeletron", new[] { "SkeletronHead" }),
        ("deerclops", new[] { "Deerclops" }),
        ("granite_storm", new[] { "ThoriumMod/GraniteEnergyStorm" }),
        ("buried_champion", new[] { "ThoriumMod/BuriedChampion" }),
        ("slime_god", new[] { "CalamityMod/SlimeGodCore" }),
        ("star_scouter", new[] { "ThoriumMod/StarScouter" }),
        ("wall_of_flesh", new[] { "WallofFlesh" }),
        ("borean_strider", new[] { "ThoriumMod/BoreanStrider" }),
        ("fallen_beholder", new[] { "ThoriumMod/FallenBeholder" }),
        ("queen_slime", new[] { "QueenSlimeBoss" }),
        ("cryogen", new[] { "CalamityMod/Cryogen" }),
        ("aquatic_scourge", new[] { "CalamityMod/AquaticScourgeHead" }),
        ("mech_bosses", new[] { "SkeletronPrime" }),
        ("brimstone_elemental", new[] { "CalamityMod/BrimstoneElemental" }),
        ("lich", new[] { "ThoriumMod/Lich" }),
        ("calamitas_clone", new[] { "CalamityMod/CalamitasClone" }),
        ("plantera", new[] { "Plantera" }),
        ("leviathan", new[] { "CalamityMod/Leviathan", "CalamityMod/Anahita" }),
        ("astrum_aureus", new[] { "CalamityMod/AstrumAureus" }),
        ("golem", new[] { "GolemHead", "Golem" }),
        ("forgotten_one", new[] { "ThoriumMod/ForgottenOne" }),
        ("duke_fishron", new[] { "DukeFishron" }),
        ("plaguebringer", new[] { "CalamityMod/PlaguebringerGoliath" }),
        ("empress", new[] { "HallowBoss" }),
        ("ravager", new[] { "CalamityMod/RavagerBody" }),
        ("lunatic_cultist", new[] { "CultistBoss" }),
        ("astrum_deus", new[] { "CalamityMod/AstrumDeusHead" }),
        ("moon_lord", new[] { "MoonLordHead", "MoonLordCore" }),
        ("profaned_guardians", new[] { "CalamityMod/ProfanedGuardianCommander" }),
        ("dragonfolly", new[] { "CalamityMod/Dragonfolly" }),
        ("providence", new[] { "CalamityMod/Providence" }),
        ("primordials", new[] { "ThoriumMod/DreamEater", "ThoriumMod/SlagFury" }),
        ("sentinels", new[] { "CalamityMod/Signus", "CalamityMod/CeaselessVoid" }),
        ("polterghast", new[] { "CalamityMod/Polterghast" }),
        ("old_duke", new[] { "CalamityMod/OldDuke" }),
        ("dog", new[] { "CalamityMod/DevourerofGodsHead" }),
        ("yharon", new[] { "CalamityMod/Yharon" }),
        ("exo_mechs", new[] { "CalamityMod/AresBody", "CalamityMod/ThanatosHead", "CalamityMod/Apollo" }),
        ("supreme_calamitas", new[] { "CalamityMod/SupremeCalamitas" }),
    };

    // 顺序与 ui/data/npcs.ts 的 TOWN_NPCS 一致。
    private static readonly (string Name, string Npc)[] TownNpcs =
    {
        ("商人", "Merchant"), ("护士", "Nurse"), ("军火商", "ArmsDealer"), ("树妖", "Dryad"), ("向导", "Guide"),
        ("爆破专家", "Demolitionist"), ("服装商", "Clothier"), ("哥布林工匠", "GoblinTinkerer"), ("巫师", "Wizard"),
        ("机械师", "Mechanic"), ("圣诞老人", "SantaClaus"), ("松露人", "Truffle"), ("蒸汽朋克人", "Steampunker"),
        ("染料商", "DyeTrader"), ("派对女孩", "PartyGirl"), ("机器侠", "Cyborg"), ("油漆工", "Painter"),
        ("巫医", "WitchDoctor"), ("海盗", "Pirate"), ("发型师", "Stylist"), ("渔夫", "Angler"), ("税官", "TaxCollector"),
        ("酒馆老板", "DD2Bartender"), ("高尔夫球手", "Golfer"), ("动物学家", "BestiaryGirl"), ("公主", "Princess"),
        ("大法师", "CalamityMod/Archmage"), ("强盗", "CalamityMod/Bandit"), ("硫磺火女巫", "CalamityMod/BrimstoneWitch"),
        ("海王", "CalamityMod/SeaKing"),
        ("铁匠", "ThoriumMod/Blacksmith"), ("鞋匠", "ThoriumMod/Cobbler"), ("迷途僵尸", "ThoriumMod/ConfusedZombie"),
        ("厨师", "ThoriumMod/Cook"), ("荒漠侍僧", "ThoriumMod/DesertAcolyte"), ("潜水员", "ThoriumMod/Diverman"),
        ("德鲁伊", "ThoriumMod/Druid"), ("牧师", "ThoriumMod/Spiritualist"), ("赏金猎人", "ThoriumMod/Tracker"),
        ("武器大师", "ThoriumMod/WeaponMaster"),
        ("自动机", "MagicStorage/Golem"),
    };

    /// <summary>找到原图；frame 是要用的那一帧，物品和怪物的贴图常有好几帧叠在一起。</summary>
    internal static Texture2D? Find(int key, out Rectangle frame)
    {
        var texture = Find(key);
        frame = texture?.Bounds ?? default;
        if (texture == null) return null;
        int item = ItemOf(key), npc = MonsterOf(key);
        if (item > 0 && Main.itemAnimations[item] is { } animation) frame = animation.GetFrame(texture, 0);
        if (npc > 0) frame = new Rectangle(0, 0, texture.Width, texture.Height / Math.Max(1, Main.npcFrameCount[npc]));
        return texture;
    }

    private static Texture2D? Find(int key)
    {
        int item = ItemOf(key);
        if (item > 0)
        {
            if (item >= TextureAssets.Item.Length) return null;
            Main.instance.LoadItem(item);
            return TextureAssets.Item[item]?.Value;
        }
        int npc = MonsterOf(key);
        if (npc > 0)
        {
            if (npc >= TextureAssets.Npc.Length) return null;
            Main.instance.LoadNPC(npc);
            return TextureAssets.Npc[npc]?.Value;
        }
        var head = HeadOf(key);
        head?.Wait();
        return head?.Value;
    }

    private static int ItemOf(int key) => key > 0 ? key : key <= GrayItems ? GrayItems - key : 0;

    internal static int MonsterOf(int key) => key < Monsters && key > GrayItems ? Monsters - key : 0;

    private static Asset<Texture2D>? HeadOf(int key) =>
        key <= ModIcons ? ModIcon(ModIcons - key) : key <= FirstNpc ? TownHead(FirstNpc - key) : BossHead((-key - 1) / 2);

    /// <summary>模组自带的 icon.png，和游戏的模组列表里那张一样。</summary>
    private static Asset<Texture2D>? ModIcon(int index)
    {
        if (Icons.TryGetValue(index, out var icon)) return icon;
        if (index < ModLoader.Mods.Length && ModLoader.Mods[index] is var mod && mod.FileExists("icon.png"))
        {
            try
            {
                icon = Main.Assets.CreateUntracked<Texture2D>(new MemoryStream(mod.GetFileBytes("icon.png")), ".png");
            }
            catch (Exception error)
            {
                AkashicLog.Info($"读不出 {mod.Name} 的图标：{error.Message}");
            }
        }
        return Icons[index] = icon;
    }

    /// <summary>重新加载模组后次序会变。</summary>
    internal static void Unload() => Icons.Clear();

    private static Asset<Texture2D>? AssetOf(int key)
    {
        int item = ItemOf(key);
        if (item > 0) return item < TextureAssets.Item.Length ? TextureAssets.Item[item] : null;
        int npc = MonsterOf(key);
        if (npc > 0) return npc < TextureAssets.Npc.Length ? TextureAssets.Npc[npc] : null;
        return HeadOf(key);
    }

    /// <summary>让游戏在后台开始读这张图，不等它。</summary>
    internal static void Preload(int key)
    {
        // 原版物品和怪物是用到才读，模组的和头像由游戏自己在加载
        int item = ItemOf(key), npc = MonsterOf(key);
        bool vanilla = item > 0 && item < ItemID.Count || npc > 0 && npc < NPCID.Count;
        if (vanilla && AssetOf(key) is { State: AssetState.NotLoaded } asset)
            Main.Assets.Request<Texture2D>(asset.Name, AssetRequestMode.AsyncLoad);
    }

    /// <summary>现在取这张图不用等。没有这张图也算，取的时候会得到空。</summary>
    internal static bool IsReady(int key) => AssetOf(key) is not { IsLoaded: false };

    private static Asset<Texture2D>? BossHead(int index)
    {
        if ((uint)index >= Bosses.Length) return null;
        foreach (string name in Bosses[index].Npcs)
        {
            int type = NpcType(name);
            if (type <= 0) continue;
            int head = ContentSamples.NpcsByNetId.TryGetValue(type, out var npc) ? npc.GetBossHeadTextureIndex() : -1;
            if (head < 0 && type < NPCID.Sets.BossHeadTextures.Length) head = NPCID.Sets.BossHeadTextures[type];
            if ((uint)head < TextureAssets.NpcHeadBoss.Length) return TextureAssets.NpcHeadBoss[head];
        }
        return null;
    }

    private const int TownTypes = 1000;

    private static Asset<Texture2D>? TownHead(int index)
    {
        // 从游戏里导出的 NPC 直接给种类
        int type = index >= TownTypes ? index - TownTypes : (uint)index < TownNpcs.Length ? NpcType(TownNpcs[index].Npc) : 0;
        int head = type > 0 ? NPC.TypeToDefaultHeadIndex(type) : 0;
        return head > 0 && head < TextureAssets.NpcHead.Length ? TextureAssets.NpcHead[head] : null;
    }

    /// <summary>这个 NPC 在书里对应的 Boss 或城镇 NPC，都不是时两项为空。</summary>
    internal static (string? Boss, string? Town) Entry(NPC npc)
    {
        // 长虫的身体跟着头走
        int head = npc.realLife >= 0 && npc.realLife < Main.maxNPCs ? Main.npc[npc.realLife].type : npc.type;
        foreach (var (id, names) in Bosses)
            foreach (string name in names)
                if (NpcType(name) is > 0 and var type && (type == npc.type || type == head)) return (id, null);
        foreach (var (name, id) in TownNpcs)
            if (NpcType(id) is > 0 and var type && type == npc.type) return (null, name);
        return default;
    }

    private static int NpcType(string name) => name.Contains('/')
        ? ModContent.TryFind<ModNPC>(name, out var found) ? found.Type : 0
        : NPCID.Search.TryGetId(name, out int type) ? type : 0;
}
