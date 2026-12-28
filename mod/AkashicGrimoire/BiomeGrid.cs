#nullable enable
using System;
using System.Collections.Generic;

namespace AkashicGrimoire;

/// <summary>编号写进扫描文件，native/src/ore_map/biomes.rs 按同样的顺序读。只能往后加。</summary>
internal enum Biome : byte
{
    Sky, Forest, Snow, Desert, Jungle, Corruption, Crimson, Hallow, Ocean, Mushroom, Granite, Marble, Dungeon, Temple,
    Spider, Cavern, Underworld, SunkenSea, Sulphur, Abyss, Astral, Crag, AquaticDepths,
}

/// <summary>整张世界的地形，每格 <see cref="Step"/>×<see cref="Step"/> 块，一行一行按（编号, 连续长度）压缩。</summary>
internal sealed record BiomeMap(int Step, byte[] Cells);

/// <summary>
/// 把方块归成地形。先看每格里哪种地形的方块最多，再参考周围：游戏判断地形也是数一大片方块，
/// 零星一点泥土或沙子不算，洞里的空地则算在周围的地形里。
/// </summary>
internal sealed class BiomeGrid
{
    public const int Step = 8;
    private const int Codes = (int)Biome.AquaticDepths + 1;
    /// <summary>一格里至少这么多分才算有特征。</summary>
    private const int LeastVotes = 6;
    /// <summary>不到这么多格的一小片不单独标出来。</summary>
    private const int LeastArea = 12;
    /// <summary>离世界边缘这么近的沙子和水是海，和游戏的 WorldGen.beachDistance 一样。</summary>
    private const int Beach = 380;

    private readonly int width, height, columns, rows;
    private readonly int surface, sky, hell;
    private readonly Biome[] cells;
    private readonly ushort[] votes;
    private readonly byte[] solid, water, walled;

    public BiomeGrid(int width, int height, double surface)
    {
        (this.width, this.height) = (width, height);
        this.surface = (int)surface;
        sky = (int)(surface * 0.35);
        hell = height - 200;
        columns = (width + Step - 1) / Step;
        rows = (height + Step - 1) / Step;
        cells = new Biome[columns * rows];
        votes = new ushort[rows * Codes];
        solid = new byte[rows];
        water = new byte[rows];
        walled = new byte[rows];
    }

    /// <summary>逐列扫描时记一块，<paramref name="vote"/> 为 Sky 表示看不出是哪种地形。</summary>
    public void Add(int y, Biome vote, int weight, bool isSolid, bool isWater, bool hasWall)
    {
        int row = y / Step;
        if (vote != Biome.Sky) votes[row * Codes + (int)vote] += (ushort)weight;
        if (isSolid) solid[row]++;
        if (isWater) water[row]++;
        if (hasWall) walled[row]++;
    }

    /// <summary>一列扫完后调用，凑满一格宽就结算。</summary>
    public void EndColumn(int x)
    {
        if (x % Step != Step - 1 && x != width - 1) return;
        bool coast = x < Beach || x >= width - Beach;
        for (int row = 0; row < rows; row++)
        {
            var tally = votes.AsSpan(row * Codes, Codes);
            int best = 0;
            for (int code = 1; code < Codes; code++)
                if (tally[code] > tally[best]) best = code;
            int y = row * Step;
            var biome = tally[best] >= LeastVotes ? (Biome)best : Biome.Cavern;
            if (coast && y < surface + 60 && (biome == Biome.Desert || biome == Biome.Cavern && water[row] >= 16)) biome = Biome.Ocean;
            else if (biome == Biome.Cavern && y < surface && (solid[row] < 8 && walled[row] < 8 || y < sky)) biome = Biome.Sky;
            cells[row * columns + x / Step] = biome;
        }
        Array.Clear(votes);
        Array.Clear(solid);
        Array.Clear(water);
        Array.Clear(walled);
    }

    public Biome[] Finish()
    {
        var result = new Biome[cells.Length];
        Span<int> near = stackalloc int[Codes];
        for (int row = 0; row < rows; row++)
        for (int column = 0; column < columns; column++)
        {
            var own = cells[row * columns + column];
            if (own == Biome.Sky) continue;
            near.Clear();
            for (int r = Math.Max(0, row - 2); r <= Math.Min(rows - 1, row + 2); r++)
            for (int c = Math.Max(0, column - 2); c <= Math.Min(columns - 1, column + 2); c++)
                near[(int)cells[r * columns + c]]++;
            near[(int)Biome.Sky] = near[(int)Biome.Cavern] = 0;
            int best = 0;
            for (int code = 1; code < Codes; code++)
                if (near[code] > near[best]) best = code;
            int y = row * Step;
            result[row * columns + column] =
                own != Biome.Cavern && near[(int)own] >= 5 ? own
                : near[best] >= 8 ? (Biome)best
                : Plain(row);
        }
        Tidy(result);
        return result;
    }

    /// <summary>没有特征的地方只看深度。</summary>
    private Biome Plain(int row) => row * Step >= hell ? Biome.Underworld : row * Step < surface ? Biome.Forest : Biome.Cavern;

    /// <summary>
    /// 按连成一片的大小收拾：零星几格并回周围；蘑菇地底下也是泥，跟着蘑菇地走，不算丛林；
    /// 悬在半空的草地是空岛，不算森林。
    /// </summary>
    private void Tidy(Biome[] map)
    {
        var seen = new bool[map.Length];
        var areas = new List<(int[] Cells, bool Fungal, int Bottom)>();
        var most = new int[Codes];
        for (int start = 0; start < map.Length; start++)
        {
            if (seen[start] || map[start] == Biome.Sky) continue;
            var biome = map[start];
            var area = new List<int> { start };
            bool fungal = false;
            int bottom = 0;
            seen[start] = true;
            for (int i = 0; i < area.Count; i++)
            {
                int at = area[i], column = at % columns;
                bottom = Math.Max(bottom, at / columns);
                foreach (int next in (ReadOnlySpan<int>)[column > 0 ? at - 1 : -1, column + 1 < columns ? at + 1 : -1, at - columns, at + columns])
                {
                    if (next < 0 || next >= map.Length) continue;
                    fungal |= map[next] == Biome.Mushroom;
                    if (seen[next] || map[next] != biome) continue;
                    seen[next] = true;
                    area.Add(next);
                }
            }
            most[(int)biome] = Math.Max(most[(int)biome], area.Count);
            areas.Add((area.ToArray(), fungal, bottom));
        }
        foreach (var (area, fungal, bottom) in areas)
        {
            var biome = map[area[0]];
            bool minor = area.Length * 10 < most[(int)biome];
            bool scrap = area.Length < LeastArea || (biome == Biome.Jungle && minor);
            foreach (int at in area)
            {
                if (biome == Biome.Jungle && minor && fungal) map[at] = Biome.Mushroom;
                else if (scrap) map[at] = Plain(at / columns);
                if (map[at] == Biome.Forest && (minor || scrap) && bottom * Step < surface * 0.75) map[at] = Biome.Sky;
            }
        }
    }

    public BiomeMap Pack()
    {
        var bytes = new List<byte>();
        var map = Finish();
        for (int i = 0; i < map.Length;)
        {
            int start = i++;
            while (i < map.Length && map[i] == map[start]) i++;
            bytes.Add((byte)map[start]);
            OreTiles.Write(bytes, i - start);
        }
        return new BiomeMap(Step, bytes.ToArray());
    }
}
