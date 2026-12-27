#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.Audio;
using Terraria.ID;
using Terraria.Map;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>
/// Scans the active Terraria world's tile map on a background thread and aggregates ALL Vanilla,
/// Calamity, Thorium, and dynamically discovered modded ores into an intentionally coarse (72x28)
/// fuzzy density grid.
///
/// In SinglePlayer, scans <see cref="Main.tile"/> directly on the client.
/// In Host &amp; Play Multiplayer (keeping <c>side = NoSync</c>), the local server
/// (<see cref="Main.dedServ"/>) scans the full world's ores into <c>server_ores.json</c> (ores only,
/// zero terrain), while the client merges those full-world ores with its own explored-only
/// <see cref="Main.Map"/> fog-of-war so unexplored areas stay dark yet still show all ore veins!
/// </summary>
public static class AkashicOreScanner
{
    public const int GridW = 144;
    public const int GridH = 56;
    public const int BiomeW = 256;
    public const int BiomeH = 112;

    private static int _scanning;
    private static int _serverScanning;

    private sealed class OreSpec
    {
        public required string Id;
        public required string Name;
        public required string ItemName;
        public required string ModKey;
        public required string ColorHex;
        public required int Tier;
        public required int[] Grid;
        public bool IsPointTreasure;
        public List<int>? Points;
        public HashSet<long>? PointKeys;
        public int TotalTiles;
    }

    private sealed class ServerOreRecord
    {
        public string Id { get; set; } = "";
        public string Name { get; set; } = "";
        public string ItemName { get; set; } = "";
        public string ModKey { get; set; } = "";
        public string Color { get; set; } = "#f5c84b";
        public int Tier { get; set; }
        public int TotalTiles { get; set; }
        public int[] Grid { get; set; } = Array.Empty<int>();
        public List<int>? Points { get; set; }
    }

    private sealed class ServerOrePayload
    {
        public int WorldId { get; set; }
        public long UtcTicks { get; set; }
        public string WorldName { get; set; } = "";
        public int MaxTilesX { get; set; }
        public int MaxTilesY { get; set; }
        public int GridW { get; set; }
        public int GridH { get; set; }
        public float SurfaceY { get; set; }
        public float RockY { get; set; }
        public float HellY { get; set; }
        public float SpawnX { get; set; }
        public float SpawnY { get; set; }
        public List<ServerOreRecord> Ores { get; set; } = new();
        public List<ServerOreRecord> Structures { get; set; } = new();
    }

    private static string GetDataDir() => Path.Combine(AkashicBridge.GetWebRootDir(), "data");
    internal static string GetServerOrePath() => Path.Combine(GetDataDir(), "server_ores.json");
    internal static string GetServerRequestFlagPath() => Path.Combine(GetDataDir(), "ore_scan_req.txt");

    /// <summary>
    /// Runs on the local Host &amp; Play dedicated server (<see cref="Main.dedServ"/>) where the
    /// entire world's <see cref="Main.tile"/> is loaded in memory, exporting full-world ore grids
    /// without revealing any unexplored terrain.
    /// </summary>
    public static void ScanServerWorldAsync()
    {
        if (!Main.dedServ || Main.maxTilesX <= 0 || Main.maxTilesY <= 0)
            return;

        if (Interlocked.CompareExchange(ref _serverScanning, 1, 0) != 0)
            return;

        int worldId = Main.worldID;
        int maxX = Main.maxTilesX;
        int maxY = Main.maxTilesY;
        string worldName = string.IsNullOrWhiteSpace(Main.worldName) ? "当前世界" : Main.worldName;
        float surfaceY = (float)(Main.worldSurface / maxY);
        float rockY = (float)(Main.rockLayer / maxY);
        float hellY = Math.Clamp((maxY - 200f) / maxY, rockY + 0.05f, 0.98f);
        float spawnX = Math.Clamp((float)Main.spawnTileX / maxX, 0f, 1f);
        float spawnY = Math.Clamp((float)Main.spawnTileY / maxY, 0f, 1f);
        var tileTable = BuildOreLookupTable();
        var exposedGemSpecs = BuildExposedGemLookup(tileTable);
        var (structTileTable, shimmerSpec, allStructSpecs) = BuildStructureLookupTable();

        Task.Run(() =>
        {
            try
            {
                for (int x = 10; x < maxX - 10; x += 2)
                {
                    int gx = Math.Clamp(x * GridW / maxX, 0, GridW - 1);
                    for (int y = 10; y < maxY - 10; y += 2)
                    {
                        Tile tile = Main.tile[x, y];
                        int gy = Math.Clamp(y * GridH / maxY, 0, GridH - 1);

                        if (tile.LiquidAmount > 80 && tile.LiquidType == LiquidID.Shimmer)
                        {
                            shimmerSpec.Grid[gy * GridW + gx] += 4;
                            shimmerSpec.TotalTiles += 4;
                        }

                        if (!tile.HasTile)
                            continue;

                        ushort t = tile.TileType;
                        if (t < structTileTable.Length)
                        {
                            OreSpec? stSpec = structTileTable[t];
                            if (stSpec != null)
                            {
                                stSpec.Grid[gy * GridW + gx] += 4;
                                stSpec.TotalTiles += 4;
                            }
                        }

                        if (t == TileID.ExposedGems)
                        {
                            int gemIdx = tile.TileFrameX / 18;
                            if ((uint)gemIdx < (uint)exposedGemSpecs.Length && exposedGemSpecs[gemIdx] is { } gemSpec)
                            {
                                gemSpec.Grid[gy * GridW + gx] += 4;
                                gemSpec.TotalTiles += 4;
                            }
                            continue;
                        }

                        if (t >= tileTable.Length)
                            continue;
                        OreSpec? spec = tileTable[t];
                        if (spec == null)
                            continue;

                        if (spec.IsPointTreasure)
                        {
                            RecordPointTreasure(spec, tile, x, y, maxX, maxY);
                        }
                        else
                        {
                            spec.Grid[gy * GridW + gx] += 4;
                            spec.TotalTiles += 4;
                        }
                    }
                }

                var discovered = tileTable
                    .Where(s => s != null && s.TotalTiles > 0)
                    .Distinct()
                    .OrderBy(s => s!.Tier)
                    .ThenByDescending(s => s!.TotalTiles)
                    .Select(s => new ServerOreRecord
                    {
                        Id = s!.Id,
                        Name = s.Name,
                        ItemName = s.ItemName,
                        ModKey = s.ModKey,
                        Color = s.ColorHex,
                        Tier = s.Tier,
                        TotalTiles = s.TotalTiles,
                        Grid = s.Grid,
                        Points = s.Points
                    })
                    .ToList();

                var discoveredStructs = allStructSpecs
                    .Where(s => s.TotalTiles >= 16)
                    .OrderBy(s => s.Tier)
                    .Select(s => new ServerOreRecord
                    {
                        Id = s.Id,
                        Name = s.Name,
                        ItemName = s.ItemName,
                        ModKey = s.ModKey,
                        Color = s.ColorHex,
                        Tier = s.Tier,
                        TotalTiles = s.TotalTiles,
                        Grid = s.Grid
                    })
                    .ToList();

                var payload = new ServerOrePayload
                {
                    WorldId = worldId,
                    UtcTicks = DateTime.UtcNow.Ticks,
                    WorldName = worldName,
                    MaxTilesX = maxX,
                    MaxTilesY = maxY,
                    GridW = GridW,
                    GridH = GridH,
                    SurfaceY = surfaceY,
                    RockY = rockY,
                    HellY = hellY,
                    SpawnX = spawnX,
                    SpawnY = spawnY,
                    Ores = discovered,
                    Structures = discoveredStructs
                };

                string outDir = GetDataDir();
                Directory.CreateDirectory(outDir);
                string outPath = GetServerOrePath();
                string tmpPath = outPath + ".tmp";
                var opts = new JsonSerializerOptions
                {
                    PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
                    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
                };
                File.WriteAllText(tmpPath, JsonSerializer.Serialize(payload, opts));
                File.Move(tmpPath, outPath, overwrite: true);
            }
            catch
            {
                // Ignore transient server shutdown errors
            }
            finally
            {
                Interlocked.Exchange(ref _serverScanning, 0);
            }
        });
    }

    public static void ScanWorldAsync(bool silent = false)
    {
        if (Main.dedServ || Main.maxTilesX <= 0 || Main.maxTilesY <= 0)
            return;

        if (Interlocked.CompareExchange(ref _scanning, 1, 0) != 0)
            return;

        // Snapshot world metadata, player position, and active ore tile table on the main thread
        bool isMultiplayerClient = Main.netMode == NetmodeID.MultiplayerClient;
        int worldId = Main.worldID;
        int maxX = Main.maxTilesX;
        int maxY = Main.maxTilesY;
        string worldName = string.IsNullOrWhiteSpace(Main.worldName) ? "当前世界" : Main.worldName;
        float surfaceY = (float)(Main.worldSurface / maxY);
        float rockY = (float)(Main.rockLayer / maxY);
        float hellY = Math.Clamp((maxY - 200f) / maxY, rockY + 0.05f, 0.98f);
        float spawnX = Math.Clamp((float)Main.spawnTileX / maxX, 0f, 1f);
        float spawnY = Math.Clamp((float)Main.spawnTileY / maxY, 0f, 1f);
        var player = Main.LocalPlayer;
        float playerX = player != null ? Math.Clamp(player.Center.X / (maxX * 16f), 0f, 1f) : spawnX;
        float playerY = player != null ? Math.Clamp(player.Center.Y / (maxY * 16f), 0f, 1f) : spawnY;
        var tileTable = BuildOreLookupTable();
        var exposedGemSpecs = BuildExposedGemLookup(tileTable);
        var (structTileTable, shimmerSpec, allStructSpecs) = BuildStructureLookupTable();
        byte[] tileBiomeClass = BuildBiomeClassTable();
        long requestTicks = DateTime.UtcNow.Ticks;

        if (isMultiplayerClient)
        {
            // Ask the local Host & Play server (if running on this PC) to refresh full-world ores
            try
            {
                Directory.CreateDirectory(GetDataDir());
                File.WriteAllText(GetServerRequestFlagPath(), $"{worldId}:{requestTicks}");
            }
            catch
            {
                // Non-fatal if remote server or directory busy
            }
        }

        Task.Run(() =>
        {
            try
            {
                // Coarse 256x112 terrain/biome vote table (only counts explored tiles where Main.Map[x,y].Light > 0!)
                int[] biomeVotes = new int[BiomeW * BiomeH * 11];
                int[] exploredCounts = new int[BiomeW * BiomeH];
                int surfaceTileY = (int)Main.worldSurface;
                int hellTileY = maxY - 200;

                // Step by 2 in X and Y (~45ms on a Large world, still hits every 2x2 ore cluster / crystal)
                for (int x = 10; x < maxX - 10; x += 2)
                {
                    int gx = Math.Clamp(x * GridW / maxX, 0, GridW - 1);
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

                        int gy = Math.Clamp(y * GridH / maxY, 0, GridH - 1);
                        if (tile.LiquidAmount > 80 && tile.LiquidType == LiquidID.Shimmer)
                        {
                            shimmerSpec.Grid[gy * GridW + gx] += 4;
                            shimmerSpec.TotalTiles += 4;
                        }

                        if (!tile.HasTile)
                            continue;

                        ushort t = tile.TileType;
                        if (t < structTileTable.Length)
                        {
                            OreSpec? stSpec = structTileTable[t];
                            if (stSpec != null)
                            {
                                stSpec.Grid[gy * GridW + gx] += 4;
                                stSpec.TotalTiles += 4;
                            }
                        }

                        if (t == TileID.ExposedGems)
                        {
                            int gemIdx = tile.TileFrameX / 18;
                            if ((uint)gemIdx < (uint)exposedGemSpecs.Length && exposedGemSpecs[gemIdx] is { } gemSpec)
                            {
                                gemSpec.Grid[gy * GridW + gx] += 4;
                                gemSpec.TotalTiles += 4;
                            }
                            continue;
                        }

                        if (t >= tileTable.Length)
                            continue;
                        OreSpec? spec = tileTable[t];
                        if (spec == null)
                            continue;

                        if (spec.IsPointTreasure)
                        {
                            RecordPointTreasure(spec, tile, x, y, maxX, maxY);
                        }
                        else
                        {
                            spec.Grid[gy * GridW + gx] += 4;
                            spec.TotalTiles += 4;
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
                string biomeMap = new string(biomeChars);

                // In MultiplayerClient mode, merge full-world ore grids produced by the local Host & Play server
                // so unexplored regions STILL show all ore veins while keeping terrain hidden under black fog!
                ServerOrePayload? serverOres = null;
                if (isMultiplayerClient)
                {
                    serverOres = WaitForServerOres(worldId, requestTicks, maxWaitMs: 1400);
                }

                object oresOut;
                object structuresOut;
                if (serverOres != null && serverOres.Ores.Count > 0 &&
                    serverOres.GridW == GridW && serverOres.GridH == GridH)
                {
                    oresOut = serverOres.Ores.Select(s => new
                    {
                        id = s.Id,
                        name = s.Name,
                        itemName = s.ItemName,
                        modKey = s.ModKey,
                        color = s.Color,
                        tier = s.Tier,
                        totalTiles = s.TotalTiles,
                        grid = s.Grid,
                        points = s.Points
                    }).ToList();
                    structuresOut = serverOres.Structures.Select(s => new
                    {
                        id = s.Id,
                        name = s.Name,
                        itemName = s.ItemName,
                        modKey = s.ModKey,
                        color = s.Color,
                        tier = s.Tier,
                        totalTiles = s.TotalTiles,
                        grid = s.Grid
                    }).ToList();
                }
                else
                {
                    oresOut = tileTable
                        .Where(s => s != null && s.TotalTiles > 0)
                        .Distinct()
                        .OrderBy(s => s!.Tier)
                        .ThenByDescending(s => s!.TotalTiles)
                        .Select(s => new
                        {
                            id = s!.Id,
                            name = s.Name,
                            itemName = s.ItemName,
                            modKey = s.ModKey,
                            color = s.ColorHex,
                            tier = s.Tier,
                            totalTiles = s.TotalTiles,
                            grid = s.Grid,
                            points = s.Points
                        })
                        .ToList();
                    structuresOut = allStructSpecs
                        .Where(s => s.TotalTiles >= 16)
                        .OrderBy(s => s.Tier)
                        .Select(s => new
                        {
                            id = s.Id,
                            name = s.Name,
                            itemName = s.ItemName,
                            modKey = s.ModKey,
                            color = s.ColorHex,
                            tier = s.Tier,
                            totalTiles = s.TotalTiles,
                            grid = s.Grid
                        })
                        .ToList();
                }

                var payload = new
                {
                    worldName,
                    maxTilesX = maxX,
                    maxTilesY = maxY,
                    gridW = GridW,
                    gridH = GridH,
                    biomeW = BiomeW,
                    biomeH = BiomeH,
                    biomeMap,
                    surfaceY,
                    rockY,
                    hellY,
                    spawnX,
                    spawnY,
                    playerX,
                    playerY,
                    scannedAt = DateTime.Now.ToString("HH:mm:ss"),
                    ores = oresOut,
                    structures = structuresOut
                };

                string outDir = GetDataDir();
                Directory.CreateDirectory(outDir);
                string outPath = Path.Combine(outDir, "ore_scan.json");
                string tmpPath = outPath + ".tmp";
                var jsonOpts = new JsonSerializerOptions
                {
                    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
                };
                string json = JsonSerializer.Serialize(payload, jsonOpts);
                File.WriteAllText(tmpPath, json);
                File.Move(tmpPath, outPath, overwrite: true);

                Main.QueueMainThreadAction(() =>
                {
                    if (!silent)
                        SoundEngine.PlaySound(SoundID.Item4);
                    AkashicBridge.PushState("{\"type\":\"ore_scan_ready\"}");
                });
            }
            catch
            {
                // Ignore transient errors if player exits world mid-scan
            }
            finally
            {
                Interlocked.Exchange(ref _scanning, 0);
            }
        });
    }

    private static ServerOrePayload? WaitForServerOres(int worldId, long minTicks, int maxWaitMs)
    {
        string path = GetServerOrePath();
        var opts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
        ServerOrePayload? fallback = null;
        int waited = 0;

        while (waited <= maxWaitMs)
        {
            if (File.Exists(path))
            {
                try
                {
                    string text = File.ReadAllText(path);
                    var parsed = JsonSerializer.Deserialize<ServerOrePayload>(text, opts);
                    if (parsed != null && parsed.WorldId == worldId && parsed.Ores.Count > 0)
                    {
                        if (parsed.UtcTicks >= minTicks)
                            return parsed;
                        fallback = parsed;
                    }
                }
                catch
                {
                    // Server may be mid-replace; retry next poll
                }
            }

            if (waited >= maxWaitMs)
                break;
            Thread.Sleep(60);
            waited += 60;
        }

        return fallback;
    }

    private static void RecordPointTreasure(OreSpec spec, Tile tile, int x, int y, int maxX, int maxY)
    {
        // Both TileID.Heart (Life Crystal) and TileID.LifeFruit are 2x2 multi-tiles (18px frame step).
        // Normalize any hit sub-tile back to its exact top-left tile so every crystal is recorded once!
        int cx = Math.Clamp(x - ((tile.TileFrameX % 36) / 18), 0, maxX - 1);
        int cy = Math.Clamp(y - ((tile.TileFrameY % 36) / 18), 0, maxY - 1);
        long key = ((long)cx << 20) | (uint)cy;
        if (spec.PointKeys != null && spec.PointKeys.Add(key))
        {
            spec.Points!.Add(cx);
            spec.Points.Add(cy);
            int gx = Math.Clamp(cx * GridW / maxX, 0, GridW - 1);
            int gy = Math.Clamp(cy * GridH / maxY, 0, GridH - 1);
            spec.Grid[gy * GridW + gx] += 4;
            spec.TotalTiles += 4;
        }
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
                PointKeys = isPointTreasure ? new HashSet<long>() : null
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

        return modKey switch
        {
            "calamity" => "#f43f5e",
            "thorium" => "#38bdf8",
            _ => "#eab308"
        };
    }
}

/// <summary>
/// Server-side companion for Host &amp; Play multiplayer (<c>side = NoSync</c>): scans full-world
/// ores on world load and whenever the local client writes <c>ore_scan_req.txt</c>.
/// </summary>
public class AkashicServerOreSystem : ModSystem
{
    private int _pollCounter;

    public override void OnWorldLoad()
    {
        if (Main.dedServ)
        {
            AkashicOreScanner.ScanServerWorldAsync();
        }
    }

    public override void PostUpdateWorld()
    {
        if (!Main.dedServ)
            return;

        _pollCounter++;
        if (_pollCounter < 15)
            return;
        _pollCounter = 0;

        string flagPath = AkashicOreScanner.GetServerRequestFlagPath();
        if (!File.Exists(flagPath))
            return;

        try
        {
            File.Delete(flagPath);
        }
        catch
        {
            // Another tick will clean up if momentarily locked
        }

        AkashicOreScanner.ScanServerWorldAsync();
    }
}
