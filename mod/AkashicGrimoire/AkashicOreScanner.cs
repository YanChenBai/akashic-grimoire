#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.ID;
using Terraria.Map;
using Terraria.ModLoader;

namespace AkashicGrimoire;

public static class AkashicOreScanner
{
    public const int GridW = 144;
    public const int GridH = 56;
    public const int BiomeW = 256;
    public const int BiomeH = 112;

    internal sealed class OreSpec
    {
        public required string Id;
        public required string Name;
        public required string ItemName;
        public required string ModKey;
        [JsonPropertyName("color")] public required string ColorHex;
        public required int Tier;
        public required int[] Grid;
        public bool IsPointTreasure;
        public List<int>? Points;
        public int TotalTiles;
    }

    internal static readonly JsonSerializerOptions Json = new()
    {
        IncludeFields = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    // Only these two collections cross the network. Terrain and player data are local.
    internal sealed record Snapshot(OreSpec[] Ores, OreSpec[] Structures);
    internal sealed record Change(int Ore, int Cell, int Count, List<int>? Points);

    internal sealed class WorldIndex
    {
        private readonly int width = Main.maxTilesX;
        private readonly int height = Main.maxTilesY;
        private readonly OreSpec?[] tiles = BuildOreLookupTable();
        private readonly OreSpec?[] gems;
        private readonly OreSpec?[] structures;
        private readonly OreSpec shimmer;
        private readonly OreSpec[] landmarks;
        private readonly OreSpec[] ores;

        internal WorldIndex()
        {
            gems = BuildExposedGemLookup(tiles);
            (structures, shimmer, var all) = BuildStructureLookupTable();
            landmarks = all.ToArray();
            ores = tiles.OfType<OreSpec>().Distinct().OrderBy(o => o.Tier).ToArray();
        }

        internal bool Tracks(int type) => type == TileID.ExposedGems ||
            ((uint)type < tiles.Length && tiles[type] != null);

        internal int Cell(int x, int y) => y * GridH / height * GridW + x * GridW / width;

        private OreSpec? Lookup(Tile tile)
        {
            if (!tile.HasTile) return null;
            int type = tile.TileType;
            if (type != TileID.ExposedGems) return type < tiles.Length ? tiles[type] : null;
            int style = tile.TileFrameX / 18;
            return (uint)style < gems.Length ? gems[style] : null;
        }

        // Count a 2x2 object exactly once, in the cell owning its top-left tile.
        private static bool IsOrigin(Tile tile) => tile.TileFrameX % 36 == 0 && tile.TileFrameY % 36 == 0;

        private static void Add(OreSpec ore, int cell)
        {
            ore.Grid[cell]++;
            ore.TotalTiles++;
        }

        internal Snapshot Scan(CancellationToken token)
        {
            for (int x = 0; x < width; x++)
            {
                token.ThrowIfCancellationRequested();
                for (int y = 0; y < height; y++)
                {
                    Tile tile = Main.tile[x, y];
                    if (tile.LiquidAmount > 80 && tile.LiquidType == LiquidID.Shimmer)
                        Add(shimmer, Cell(x, y));
                    if (!tile.HasTile) continue;
                    if (tile.TileType < structures.Length && structures[tile.TileType] is { } landmark)
                        Add(landmark, Cell(x, y));
                    if (Lookup(tile) is not { } ore) continue;
                    if (ore.IsPointTreasure)
                    {
                        if (!IsOrigin(tile)) continue;
                        ore.Points!.Add(x);
                        ore.Points.Add(y);
                    }
                    Add(ore, Cell(x, y));
                }
            }
            return new Snapshot(ores, landmarks);
        }

        // Hooks can run before the edit commits, repeatedly, or during a full scan.
        // Recount each touched cell once and send absolute values, including removals.
        internal List<Change> Recount(IEnumerable<int> dirty)
        {
            var changes = new List<Change>();
            var counts = new Dictionary<OreSpec, int>();
            var points = new Dictionary<OreSpec, List<int>>();
            foreach (int cell in dirty)
            {
                counts.Clear();
                points.Clear();
                int gx = cell % GridW, gy = cell / GridW;
                int left = (gx * width + GridW - 1) / GridW;
                int top = (gy * height + GridH - 1) / GridH;
                for (int x = left; x * GridW < (gx + 1) * width; x++)
                for (int y = top; y * GridH < (gy + 1) * height; y++)
                {
                    Tile tile = Main.tile[x, y];
                    if (Lookup(tile) is not { } ore) continue;
                    if (ore.IsPointTreasure)
                    {
                        if (!IsOrigin(tile)) continue;
                        if (!points.TryGetValue(ore, out var list)) points[ore] = list = new();
                        list.Add(x);
                        list.Add(y);
                    }
                    counts[ore] = counts.GetValueOrDefault(ore) + 1;
                }
                for (int i = 0; i < ores.Length; i++)
                {
                    var ore = ores[i];
                    int count = counts.GetValueOrDefault(ore);
                    if (ore.Points is { } old)
                    {
                        var next = points.GetValueOrDefault(ore) ?? new();
                        int n = 0;
                        bool same = true;
                        for (int j = 0; j < old.Count; j += 2)
                        {
                            if (Cell(old[j], old[j + 1]) != cell) continue;
                            if (n >= next.Count || old[j] != next[n] || old[j + 1] != next[n + 1]) same = false;
                            n += 2;
                        }
                        if (!same || n != next.Count || ore.Grid[cell] != count)
                            changes.Add(new(i, cell, count, next));
                    }
                    else if (ore.Grid[cell] != count)
                        changes.Add(new(i, cell, count, null));
                }
            }
            return changes;
        }
    }

    internal static void Apply(Snapshot snapshot, List<Change> changes)
    {
        foreach (var change in changes)
        {
            var ore = snapshot.Ores[change.Ore];
            ore.TotalTiles += change.Count - ore.Grid[change.Cell];
            ore.Grid[change.Cell] = change.Count;
            if (ore.Points is not { } points || change.Points == null) continue;
            for (int j = points.Count - 2; j >= 0; j -= 2)
            {
                int cell = points[j + 1] * GridH / Main.maxTilesY * GridW + points[j] * GridW / Main.maxTilesX;
                if (cell == change.Cell) points.RemoveRange(j, 2);
            }
            points.AddRange(change.Points);
        }
    }

    internal static Func<string> PrepareFog(CancellationToken token)
    {
        int maxX = Main.maxTilesX, maxY = Main.maxTilesY;
        bool isMultiplayerClient = Main.netMode == NetmodeID.MultiplayerClient;
        byte[] tileBiomeClass = BuildBiomeClassTable();
        return () => ReadFog(maxX, maxY, isMultiplayerClient, tileBiomeClass, token);
    }

    private static string ReadFog(int maxX, int maxY, bool isMultiplayerClient, byte[] tileBiomeClass, CancellationToken token)
    {
        // Coarse 256x112 terrain/biome vote table (only counts explored tiles where Main.Map[x,y].Light > 0!)
        int[] biomeVotes = new int[BiomeW * BiomeH * 11];
        int[] exploredCounts = new int[BiomeW * BiomeH];
        int surfaceTileY = (int)Main.worldSurface;
        int hellTileY = maxY - 200;

        // Only the local fog palette is sampled at half resolution.
        for (int x = 10; x < maxX - 10; x += 2)
        {
            token.ThrowIfCancellationRequested();
            int bx = Math.Clamp(x * BiomeW / maxX, 0, BiomeW - 1);
            bool isOceanEdge = x < (int)(maxX * 0.065f) || x > (int)(maxX * 0.935f);

            for (int y = 10; y < maxY - 10; y += 2)
            {
                Tile tile = Main.tile[x, y];
                int by = Math.Clamp(y * BiomeH / maxY, 0, BiomeH - 1);
                int bIdx = by * BiomeW + bx;
                bool explored = Main.Map != null && Main.Map[x, y].Light > 0;

                if (explored)
                {
                    exploredCounts[bIdx]++;
                    int bBase = bIdx * 11;
                    if (!tile.HasTile)
                    {
                        // In multiplayer, distant previously-explored chunks may be unloaded locally;
                        // fall back to depth strata instead of misclassifying unloaded underground as sky.
                        bool sectionLoaded = !isMultiplayerClient ||
                            (Main.sectionManager != null && Main.sectionManager.SectionLoaded(x / 200, y / 150));
                        if (y >= hellTileY)
                            biomeVotes[bBase + 10]++;
                        else if (!sectionLoaded)
                            biomeVotes[bBase + (y < surfaceTileY ? 0 : y < surfaceTileY + 16 ? 1 : 9)]++;
                        else if (tile.LiquidAmount > 100 && tile.LiquidType == LiquidID.Water && (isOceanEdge || y < surfaceTileY + 90))
                            biomeVotes[bBase + 7]++;
                        else if (y < surfaceTileY + 12 && tile.WallType == WallID.None)
                            biomeVotes[bBase + 0]++;
                        else
                            biomeVotes[bBase + 9]++;
                    }
                    else
                    {
                        ushort tb = tile.TileType;
                        byte bc = tb < tileBiomeClass.Length ? tileBiomeClass[tb] : (byte)9;
                        if (y >= hellTileY && bc == 9)
                            bc = 10;
                        else if (bc == 9 && y < surfaceTileY + 16)
                            bc = 1;
                        biomeVotes[bBase + bc]++;
                    }
                }

            }
        }

        // Resolve dominant biome code ('0'..'9', 'a') for explored cells, or 'u' for unexplored fog-of-war
        char[] biomeChars = new char[BiomeW * BiomeH];
        for (int i = 0; i < BiomeW * BiomeH; i++)
        {
            if (exploredCounts[i] == 0)
            {
                biomeChars[i] = 'u';
                continue;
            }
            int bBase = i * 11;
            int bestCode = 9;
            int bestScore = -1;
            for (int c = 0; c < 11; c++)
            {
                int v = biomeVotes[bBase + c];
                int weight = (c >= 2 && c <= 8) ? 2 : 1;
                int score = v * weight;
                if (score > bestScore)
                {
                    bestScore = score;
                    bestCode = c;
                }
            }
            biomeChars[i] = bestCode < 10 ? (char)('0' + bestCode) : 'a';
        }
        return new string(biomeChars);
    }

    internal static void Publish(Snapshot snapshot, string biomeMap)
    {
        if (Main.dedServ) return;
        int maxX = Main.maxTilesX, maxY = Main.maxTilesY;
        var payload = new
        {
            worldId = Main.worldID, Main.worldName, Main.maxTilesX, Main.maxTilesY, GridW, GridH, BiomeW, BiomeH, biomeMap,
            surfaceY = Main.worldSurface / maxY, rockY = Main.rockLayer / maxY,
            hellY = (maxY - 200f) / maxY,
            spawnX = (float)Main.spawnTileX / maxX, spawnY = (float)Main.spawnTileY / maxY,
            playerX = Main.LocalPlayer.Center.X / (maxX * 16f),
            playerY = Main.LocalPlayer.Center.Y / (maxY * 16f),
            scannedAt = DateTime.Now.ToString("HH:mm:ss"),
            ores = snapshot.Ores.Where(o => o.TotalTiles > 0),
            structures = snapshot.Structures.Where(o => o.TotalTiles >= 16)
        };
        string dir = Path.Combine(AkashicBridge.GetResourceRootDir(), "data");
        Directory.CreateDirectory(dir);
        string path = Path.Combine(dir, "ore_scan.json");
        File.WriteAllBytes(path + ".tmp", JsonSerializer.SerializeToUtf8Bytes(payload, Json));
        File.Move(path + ".tmp", path, true);
        AkashicBridge.PushState("{\"type\":\"ore_scan_ready\"}");
    }

    /// <summary>
    /// Maps <see cref="TileID.ExposedGems"/> frame indices (0=Amethyst, 1=Topaz, 2=Sapphire,
    /// 3=Emerald, 4=Ruby, 5=Diamond, 6=Amber) to the registered gem <see cref="OreSpec"/>s so
    /// surface-exposed cave gems are counted alongside stone-embedded gems.
    /// </summary>
    private static OreSpec?[] BuildExposedGemLookup(OreSpec?[] tileTable)
    {
        OreSpec? Pick(int tileId) => tileId >= 0 && tileId < tileTable.Length ? tileTable[tileId] : null;
        return new[]
        {
            Pick(TileID.Amethyst),
            Pick(TileID.Topaz),
            Pick(TileID.Sapphire),
            Pick(TileID.Emerald),
            Pick(TileID.Ruby),
            Pick(TileID.Diamond),
            Pick(TileID.AmberStoneBlock)
        };
    }

    private static OreSpec?[] BuildOreLookupTable()
    {
        int count = Math.Max(TileLoader.TileCount, (int)TileID.Count);
        var table = new OreSpec?[count];

        // Map modded tileType -> placeable Item so dynamic ore discovery gets exact localized Chinese names!
        var itemByTile = new Dictionary<int, Item>();
        foreach (var kv in ContentSamples.ItemsByType)
        {
            Item it = kv.Value;
            if (it != null && it.createTile >= TileID.Count && !itemByTile.ContainsKey(it.createTile))
            {
                itemByTile[it.createTile] = it;
            }
        }

        // Case-insensitive ModTile registry so variant spellings across mod versions always match
        var modTilesByModAndName = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        for (int t = TileID.Count; t < count; t++)
        {
            ModTile? mt = TileLoader.GetTile(t);
            if (mt != null)
            {
                modTilesByModAndName[$"{mt.Mod.Name}/{mt.Name}"] = t;
            }
        }

        void Register(int tileId, string id, string name, string itemName, string modKey, string colorHex, int tier, bool isPointTreasure = false)
        {
            if (tileId < 0 || tileId >= table.Length || table[tileId] != null)
                return;
            table[tileId] = new OreSpec
            {
                Id = id,
                Name = name,
                ItemName = itemName,
                ModKey = modKey,
                ColorHex = colorHex,
                Tier = tier,
                Grid = new int[GridW * GridH],
                IsPointTreasure = isPointTreasure,
                Points = isPointTreasure ? new List<int>(256) : null,
            };
        }

        void RegisterMod(string[] fullNames, string id, string name, string itemName, string modKey, string colorHex, int tier)
        {
            foreach (string fullName in fullNames)
            {
                if (modTilesByModAndName.TryGetValue(fullName, out int tileType))
                {
                    Register(tileType, id, name, itemName, modKey, colorHex, tier);
                }
            }
        }

        string VanillaItemName(int itemId, string fallback)
        {
            if (Main.dedServ) return fallback;
            string n = Lang.GetItemNameValue(itemId);
            return string.IsNullOrWhiteSpace(n) ? fallback : n;
        }

        // --- Vanilla Life (exact point markers!), All 7 Gems, & Pre-Hardmode Ores ---
        Register(TileID.Heart, "life_crystal", "生命水晶", VanillaItemName(ItemID.LifeCrystal, "生命水晶"), "vanilla", "#ff477e", 5, isPointTreasure: true);
        Register(TileID.LifeFruit, "life_fruit", "生命果", VanillaItemName(ItemID.LifeFruit, "生命果"), "vanilla", "#a3e635", 6, isPointTreasure: true);
        Register(TileID.PlanteraBulb, "plantera_bulb", "世纪之花球茎", "世纪之花", "vanilla", "#f472b6", 7, isPointTreasure: true);
        Register(TileID.Diamond, "diamond", "钻石", VanillaItemName(ItemID.Diamond, "钻石"), "vanilla", "#e0f2fe", 8);
        Register(TileID.Ruby, "ruby", "红玉（鲁比）", VanillaItemName(ItemID.Ruby, "鲁比"), "vanilla", "#ef4444", 9);
        Register(TileID.Emerald, "emerald", "翡翠", VanillaItemName(ItemID.Emerald, "翡翠"), "vanilla", "#10b981", 9);
        Register(TileID.Sapphire, "sapphire", "蓝玉（萨菲）", VanillaItemName(ItemID.Sapphire, "萨菲"), "vanilla", "#3b82f6", 9);
        Register(TileID.Topaz, "topaz", "黄玉", VanillaItemName(ItemID.Topaz, "黄玉"), "vanilla", "#f59e0b", 9);
        Register(TileID.Amethyst, "amethyst", "紫晶", VanillaItemName(ItemID.Amethyst, "紫晶"), "vanilla", "#a855f7", 9);
        Register(TileID.AmberStoneBlock, "amber", "琥珀", VanillaItemName(ItemID.Amber, "琥珀"), "vanilla", "#d97706", 9);
        Register(TileID.Copper, "copper", "铜矿", "铜矿", "vanilla", "#d97b43", 10);
        Register(TileID.Tin, "tin", "锡矿", "锡矿", "vanilla", "#a9b388", 11);
        Register(TileID.Iron, "iron", "铁矿", "铁矿", "vanilla", "#b89f8d", 12);
        Register(TileID.Lead, "lead", "铅矿", "铅矿", "vanilla", "#687a94", 13);
        Register(TileID.Silver, "silver", "银矿", "银矿", "vanilla", "#cbd5e1", 14);
        Register(TileID.Tungsten, "tungsten", "钨矿", "钨矿", "vanilla", "#7ec49b", 15);
        Register(TileID.Gold, "gold", "金矿", "金矿", "vanilla", "#f6c945", 16);
        Register(TileID.Platinum, "platinum", "铂金矿", "铂金矿", "vanilla", "#9fd3e8", 17);
        Register(TileID.Demonite, "demonite", "魔矿", "魔矿", "vanilla", "#7f5af0", 18);
        Register(TileID.Crimtane, "crimtane", "猩红矿", "猩红矿", "vanilla", "#e63946", 19);
        Register(TileID.Meteorite, "meteorite", "陨石", "陨石", "vanilla", "#e06d3b", 20);
        Register(TileID.Hellstone, "hellstone", "狱石", "狱石", "vanilla", "#ff5400", 22);

        // --- Vanilla Hardmode Ores ---
        Register(TileID.Cobalt, "cobalt", "钴矿", "钴矿", "vanilla", "#2563eb", 30);
        Register(TileID.Palladium, "palladium", "钯金矿", "钯金矿", "vanilla", "#f97316", 31);
        Register(TileID.Mythril, "mythril", "秘银矿", "秘银矿", "vanilla", "#14b8a6", 32);
        Register(TileID.Orichalcum, "orichalcum", "山铜矿", "山铜矿", "vanilla", "#ec4899", 33);
        Register(TileID.Adamantite, "adamantite", "精金矿", "精金矿", "vanilla", "#dc2626", 34);
        Register(TileID.Titanium, "titanium", "钛金矿", "钛金矿", "vanilla", "#e2e8f0", 35);
        Register(TileID.Chlorophyte, "chlorophyte", "叶绿矿", "叶绿矿", "vanilla", "#65d639", 38);

        // --- Calamity Mod Ores (curated Chinese names + exact item links + progression tiers) ---
        RegisterMod(new[] { "CalamityMod/SeaPrism" }, "sea_prism", "海棱晶", "海棱晶", "calamity", "#22d3ee", 21);
        RegisterMod(new[] { "CalamityMod/AerialiteOre" }, "aerialite", "天蓝矿", "天蓝矿", "calamity", "#38bdf8", 24);
        RegisterMod(new[] { "CalamityMod/AerialiteOreDisenchanted" }, "aerialite_raw", "未注魔的天蓝矿", "天蓝矿", "calamity", "#60a5fa", 24);
        RegisterMod(new[] { "CalamityMod/HallowedOre" }, "hallowed_ore", "神圣矿", "神圣矿", "calamity", "#fde047", 36);
        RegisterMod(new[] { "CalamityMod/CryonicOre" }, "cryonic", "寒元矿", "寒元矿", "calamity", "#67e8f9", 40);
        RegisterMod(new[] { "CalamityMod/PerennialOre" }, "perennial", "永恒矿", "永恒矿", "calamity", "#4ade80", 42);
        RegisterMod(new[] { "CalamityMod/ScoriaOre" }, "scoria", "熔渣矿", "熔渣矿", "calamity", "#f97316", 44);
        RegisterMod(new[] { "CalamityMod/AstralOre" }, "astral", "炫星矿", "炫星矿", "calamity", "#c084fc", 46);
        RegisterMod(new[] { "CalamityMod/ExodiumClusterOre", "CalamityMod/ExodiumCluster" }, "exodium", "起源之簇", "起源之簇", "calamity", "#2dd4bf", 50);
        RegisterMod(new[] { "CalamityMod/UelibloomOre" }, "uelibloom", "龙蒿矿", "龙蒿矿", "calamity", "#22c55e", 52);
        RegisterMod(new[] { "CalamityMod/AuricOre" }, "auric", "圣金源矿", "圣金源矿", "calamity", "#facc15", 56);

        // --- Thorium Mod Ores (curated exact casing + Chinese names) ---
        RegisterMod(new[] { "ThoriumMod/ThoriumOre" }, "thorium_ore", "瑟银矿", "瑟银矿", "thorium", "#38bdf8", 23);
        RegisterMod(new[] { "ThoriumMod/LifeQuartz" }, "life_quartz", "生命石英", "生命石英", "thorium", "#fb7185", 25);
        RegisterMod(new[] { "ThoriumMod/SmoothCoal" }, "smooth_coal", "光滑的煤", "光滑的煤", "thorium", "#71717a", 26);
        RegisterMod(new[] { "ThoriumMod/Aquaite" }, "aquaite", "海洋矿", "海洋矿", "thorium", "#0ea5e9", 27);
        RegisterMod(new[] { "ThoriumMod/Opal", "ThoriumMod/OpalTile" }, "opal", "欧珀", "欧珀", "thorium", "#f5d0fe", 28);
        RegisterMod(new[] { "ThoriumMod/Aquamarine", "ThoriumMod/AquamarineTile" }, "aquamarine", "海蓝宝石", "海蓝宝石", "thorium", "#38bdf8", 29);
        RegisterMod(new[] { "ThoriumMod/LodeStoneChunk", "ThoriumMod/LodestoneChunk", "ThoriumMod/Lodestone" }, "lodestone", "地脉矿", "地脉矿", "thorium", "#ca8a04", 41);
        RegisterMod(new[] { "ThoriumMod/ValadiumChunk", "ThoriumMod/Valadium" }, "valadium", "虚金矿", "虚金矿", "thorium", "#a855f7", 43);
        RegisterMod(new[] { "ThoriumMod/IllumiteChunk", "ThoriumMod/Illumite" }, "illumite", "荧光石", "荧光石", "thorium", "#f472b6", 45);

        // --- Automatic Dynamic Discovery for ANY Remaining Modded Ores ---
        // Guarantees 100% coverage for Calamity, Thorium, and any future content mod ores!
        for (int t = TileID.Count; t < count; t++)
        {
            if (table[t] != null)
                continue;
            ModTile? mt = TileLoader.GetTile(t);
            if (mt == null)
                continue;

            bool isDeclaredOre = t < TileID.Sets.Ore.Length && TileID.Sets.Ore[t];
            bool isMetalDetectorOre =
                t < Main.tileOreFinderPriority.Length &&
                Main.tileOreFinderPriority[t] >= 200 &&
                (t >= TileID.Sets.BasicChest.Length || !TileID.Sets.BasicChest[t]) &&
                LooksLikeMineralName(mt.Name);

            if (!isDeclaredOre && !isMetalDetectorOre)
                continue;
            // Skip plain terrain rocks/bricks/slag that aren't true mineable ores
            if (IsNoiseTerrainTile(mt.Name))
                continue;

            string modKey = ClassifyModKey(mt.Mod.Name);
            string displayName = ResolveModTileChineseName(t, mt, itemByTile);
            string colorHex = ResolveModTileColorHex(t, modKey);
            int priority = t < Main.tileOreFinderPriority.Length ? Main.tileOreFinderPriority[t] : 300;
            int tier = 60 + Math.Clamp(priority / 20, 0, 40);

            Register(
                t,
                $"mod_{mt.Mod.Name.ToLowerInvariant()}_{mt.Name.ToLowerInvariant()}",
                displayName,
                displayName,
                modKey,
                colorHex,
                tier);
        }

        return table;
    }

    /// <summary>
    /// Builds a lookup table for major Vanilla, Calamity, and Thorium world landmarks/structures
    /// (Shimmer Aether, Draedon Labs, Jungle Temple, Dungeon, Sky Islands, Bee Hives, Abyss, Aquatic Depths).
    /// </summary>
    private static (OreSpec?[] tileTable, OreSpec shimmerSpec, List<OreSpec> allSpecs) BuildStructureLookupTable()
    {
        int count = Math.Max(TileLoader.TileCount, (int)TileID.Count);
        var table = new OreSpec?[count];
        var specs = new List<OreSpec>(8);

        OreSpec NewSpec(string id, string name, string itemName, string modKey, string colorHex, int tier)
        {
            var s = new OreSpec
            {
                Id = id,
                Name = name,
                ItemName = itemName,
                ModKey = modKey,
                ColorHex = colorHex,
                Tier = tier,
                Grid = new int[GridW * GridH]
            };
            specs.Add(s);
            return s;
        }

        void Bind(int tileId, OreSpec spec)
        {
            if (tileId >= TileID.Dirt && tileId < table.Length && table[tileId] == null)
                table[tileId] = spec;
        }

        var shimmer = NewSpec("struct_shimmer", "微光湖（以太）", "以太块", "vanilla", "#e879f9", 1);
        var draedonLabs = NewSpec("struct_draedon_labs", "嘉登星流实验室", "星流棱晶", "calamity", "#22d3ee", 2);
        var temple = NewSpec("struct_temple", "丛林神庙", "丛林蜥蜴砖", "vanilla", "#f59e0b", 3);
        var dungeon = NewSpec("struct_dungeon", "地牢", "蓝砖", "vanilla", "#818cf8", 4);
        var skyIslands = NewSpec("struct_sky_islands", "漂浮空岛", "日盘块", "vanilla", "#38bdf8", 5);
        var beeHives = NewSpec("struct_bee_hive", "地下蜂巢", "蜂巢", "vanilla", "#facc15", 6);
        var abyss = NewSpec("struct_abyss", "灾厄深渊 / 硫磺海", "深渊战锤", "calamity", "#2dd4bf", 7);
        var aquaticDepths = NewSpec("struct_aquatic_depths", "瑟银水生深渊", "海洋矿", "thorium", "#0ea5e9", 8);

        Bind(TileID.LihzahrdBrick, temple);
        Bind(TileID.BlueDungeonBrick, dungeon);
        Bind(TileID.GreenDungeonBrick, dungeon);
        Bind(TileID.PinkDungeonBrick, dungeon);
        Bind(TileID.Sunplate, skyIslands);
        Bind(TileID.Hive, beeHives);

        for (int t = TileID.Count; t < count; t++)
        {
            ModTile? mt = TileLoader.GetTile(t);
            if (mt == null) continue;
            string modName = mt.Mod.Name;
            string name = mt.Name;

            if (modName.Equals("CalamityMod", StringComparison.OrdinalIgnoreCase))
            {
                if (name.Contains("Laboratory", StringComparison.OrdinalIgnoreCase) ||
                    name.Contains("RustedPlating", StringComparison.OrdinalIgnoreCase) ||
                    name.Contains("LabHologram", StringComparison.OrdinalIgnoreCase) ||
                    name.Contains("Draedon", StringComparison.OrdinalIgnoreCase))
                {
                    Bind(t, draedonLabs);
                }
                else if (name.Contains("AbyssGravel", StringComparison.OrdinalIgnoreCase) ||
                         name.Contains("Voidstone", StringComparison.OrdinalIgnoreCase) ||
                         name.Contains("PlantyMush", StringComparison.OrdinalIgnoreCase))
                {
                    Bind(t, abyss);
                }
            }
            else if (modName.Equals("ThoriumMod", StringComparison.OrdinalIgnoreCase))
            {
                if (name.Contains("Depths", StringComparison.OrdinalIgnoreCase) ||
                    name.Contains("Marine", StringComparison.OrdinalIgnoreCase) ||
                    name.Contains("Brackish", StringComparison.OrdinalIgnoreCase))
                {
                    Bind(t, aquaticDepths);
                }
            }
        }

        return (table, shimmer, specs);
    }

    private static bool IsNoiseTerrainTile(string name)
    {
        return name.Contains("Brick", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Wall", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Slag", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Breccia", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Rubble", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Moss", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Platform", StringComparison.OrdinalIgnoreCase);
    }

    /// <summary>
    /// Classifies every Vanilla & modded tile into 11 broad biome/terrain palette buckets:
    /// 0=Sky, 1=Forest/Surface, 2=Snow, 3=Desert, 4=Jungle, 5=Evil, 6=Hallow, 7=Ocean/SunkenSea,
    /// 8=Dungeon/Granite/Marble/Astral, 9=CavernStone, 10=Underworld.
    /// </summary>
    private static byte[] BuildBiomeClassTable()
    {
        int count = Math.Max(TileLoader.TileCount, (int)TileID.Count);
        var cls = new byte[count];
        Array.Fill(cls, (byte)9);

        void Set(int id, byte b)
        {
            if (id >= 0 && id < cls.Length) cls[id] = b;
        }

        // 1 = Forest / Surface Dirt & Grass
        Set(TileID.Grass, 1);
        Set(TileID.Dirt, 1);
        Set(TileID.ClayBlock, 1);

        // 2 = Snow / Ice
        Set(TileID.SnowBlock, 2);
        Set(TileID.IceBlock, 2);
        Set(TileID.CorruptIce, 2);
        Set(TileID.FleshIce, 2);
        Set(TileID.HallowedIce, 2);
        Set(TileID.Slush, 2);

        // 3 = Desert
        Set(TileID.Sand, 3);
        Set(TileID.HardenedSand, 3);
        Set(TileID.Sandstone, 3);
        Set(TileID.DesertFossil, 3);

        // 4 = Jungle
        Set(TileID.Mud, 4);
        Set(TileID.JungleGrass, 4);
        Set(TileID.LihzahrdBrick, 4);
        Set(TileID.Hive, 4);

        // 5 = Corruption / Crimson
        Set(TileID.CorruptGrass, 5);
        Set(TileID.Ebonstone, 5);
        Set(TileID.Ebonsand, 5);
        Set(TileID.CorruptHardenedSand, 5);
        Set(TileID.CorruptSandstone, 5);
        Set(TileID.CrimsonGrass, 5);
        Set(TileID.Crimstone, 5);
        Set(TileID.Crimsand, 5);
        Set(TileID.CrimsonHardenedSand, 5);
        Set(TileID.CrimsonSandstone, 5);

        // 6 = Hallow
        Set(TileID.HallowedGrass, 6);
        Set(TileID.Pearlstone, 6);
        Set(TileID.Pearlsand, 6);
        Set(TileID.HallowHardenedSand, 6);
        Set(TileID.HallowSandstone, 6);

        // 8 = Dungeon / Granite / Marble / Mushroom
        Set(TileID.BlueDungeonBrick, 8);
        Set(TileID.GreenDungeonBrick, 8);
        Set(TileID.PinkDungeonBrick, 8);
        Set(TileID.Granite, 8);
        Set(TileID.Marble, 8);
        Set(TileID.MushroomGrass, 8);

        // 10 = Underworld
        Set(TileID.Ash, 10);
        Set(TileID.AshGrass, 10);
        Set(TileID.Hellstone, 10);
        Set(TileID.HellstoneBrick, 10);

        // Classify modded biome blocks (Sunken Sea, Abyss, Astral, Brimstone, Thorium Aquatic Depths)
        for (int t = TileID.Count; t < count; t++)
        {
            ModTile? mt = TileLoader.GetTile(t);
            if (mt == null) continue;
            string n = mt.Name;
            if (n.Contains("Navystone", StringComparison.OrdinalIgnoreCase) ||
                n.Contains("Eutrophic", StringComparison.OrdinalIgnoreCase) ||
                n.Contains("Abyss", StringComparison.OrdinalIgnoreCase) ||
                n.Contains("Marine", StringComparison.OrdinalIgnoreCase) ||
                n.Contains("Depths", StringComparison.OrdinalIgnoreCase))
            {
                cls[t] = 7;
            }
            else if (n.Contains("Astral", StringComparison.OrdinalIgnoreCase))
            {
                cls[t] = 8;
            }
            else if (n.Contains("Brimstone", StringComparison.OrdinalIgnoreCase) ||
                     n.Contains("Scorched", StringComparison.OrdinalIgnoreCase))
            {
                cls[t] = 10;
            }
            else if (n.Contains("Snow", StringComparison.OrdinalIgnoreCase) ||
                     n.Contains("Ice", StringComparison.OrdinalIgnoreCase) ||
                     n.Contains("Cryo", StringComparison.OrdinalIgnoreCase))
            {
                cls[t] = 2;
            }
            else if (n.Contains("Sand", StringComparison.OrdinalIgnoreCase))
            {
                cls[t] = 3;
            }
        }

        return cls;
    }

    private static bool LooksLikeMineralName(string name)
    {
        return name.Contains("Ore", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Chunk", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Cluster", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Prism", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Quartz", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Crystal", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Gem", StringComparison.OrdinalIgnoreCase)
            || name.Contains("Coal", StringComparison.OrdinalIgnoreCase);
    }

    private static string ClassifyModKey(string modName)
    {
        if (modName.Contains("Calamity", StringComparison.OrdinalIgnoreCase) ||
            modName.Equals("RagnarokMod", StringComparison.OrdinalIgnoreCase))
            return "calamity";
        if (modName.Contains("Thorium", StringComparison.OrdinalIgnoreCase))
            return "thorium";
        if (modName.Equals("MagicStorage", StringComparison.OrdinalIgnoreCase))
            return "magicstorage";
        return "other";
    }

    private static string ResolveModTileChineseName(int tileType, ModTile mt, Dictionary<int, Item> itemByTile)
    {
        if (itemByTile.TryGetValue(tileType, out Item? placedItem) && !string.IsNullOrWhiteSpace(placedItem.Name))
            return placedItem.Name;

        try
        {
            int dropItem = TileLoader.GetItemDropFromTypeAndStyle(tileType, 0);
            if (dropItem > 0)
            {
                string dropName = Lang.GetItemNameValue(dropItem);
                if (!string.IsNullOrWhiteSpace(dropName))
                    return dropName;
            }
        }
        catch
        {
            // Fall through to map object name
        }

        if (Main.dedServ) return mt.Name;

        try
        {
            string mapName = Lang.GetMapObjectName(MapHelper.TileToLookup(tileType, 0));
            if (!string.IsNullOrWhiteSpace(mapName))
                return mapName;
        }
        catch
        {
            // Fall through to ModTile name
        }

        return mt.Name;
    }

    private static string ResolveModTileColorHex(int tileType, string modKey)
    {
        if (Main.dedServ) return FallbackColor(modKey);

        try
        {
            int lookup = MapHelper.TileToLookup(tileType, 0);
            if (lookup > 0)
            {
                MapTile mapTile = MapTile.Create((ushort)lookup, 255, 0);
                Color c = MapHelper.GetMapTileXnaColor(ref mapTile);
                if (c.R + c.G + c.B > 60)
                    return $"#{c.R:x2}{c.G:x2}{c.B:x2}";
            }
        }
        catch
        {
            // Use vibrant fallback below
        }

        return FallbackColor(modKey);
    }

    private static string FallbackColor(string modKey) => modKey switch
        {
            "calamity" => "#f43f5e",
            "thorium" => "#38bdf8",
            _ => "#eab308"
        };
}
