#nullable enable
using System;
using System.IO;
using System.IO.Compression;

namespace AkashicGrimoire;

/// <summary>地图上 64×64 格的一块：探索过的每一格画什么、多亮。没探索过的格子亮度为 0。</summary>
internal sealed class FogChunk
{
    public const int Side = 64, Tiles = Side * Side;
    private const int Size = 4 * Tiles;

    private readonly byte[] data = new byte[Size];

    public byte Light(int at) => data[2 * Tiles + at];
    public byte Color(int at) => data[3 * Tiles + at];
    public ushort Type(int at) => (ushort)(data[at] | data[Tiles + at] << 8);

    /// <summary>亮度只留十六档，压缩后小得多，地图上看不出差别。</summary>
    public void Set(int at, ushort type, byte light, byte color)
    {
        data[at] = (byte)type;
        data[Tiles + at] = (byte)(type >> 8);
        data[2 * Tiles + at] = Round(light);
        data[3 * Tiles + at] = color;
    }

    private static byte Round(byte light) => light == 0 ? (byte)0 : (byte)(light | 15);

    /// <summary>收到的亮度是不是真的比已知的亮。自己发出去的取整后会略亮，转回来不算。</summary>
    public static bool Brighter(byte received, byte known) => received > Round(known);

    /// <summary>走近时同一格会越来越亮。只在跨过一档时才值得再发一次。</summary>
    public static int Level(byte light) => light switch { 0 => 0, < 96 => 1, < 192 => 2, _ => 3 };

    /// <summary>并入另一块，每格留更亮的。</summary>
    public void Merge(FogChunk other)
    {
        for (int at = 0; at < Tiles; at++)
            if (other.Light(at) > Light(at)) Set(at, other.Type(at), other.Light(at), other.Color(at));
    }

    public byte[] Pack()
    {
        using var buffer = new MemoryStream();
        using (var deflate = new DeflateStream(buffer, CompressionLevel.Fastest, true)) deflate.Write(data);
        return buffer.ToArray();
    }

    /// <summary>数据来自别的玩家，长度不对就不要。</summary>
    public static FogChunk? Unpack(byte[] packed)
    {
        var chunk = new FogChunk();
        try
        {
            using var deflate = new DeflateStream(new MemoryStream(packed), CompressionMode.Decompress);
            if (deflate.ReadAtLeast(chunk.data, Size, false) != Size || deflate.ReadByte() >= 0) return null;
        }
        catch (InvalidDataException)
        {
            return null;
        }
        return chunk;
    }
}

/// <summary>每一格已经和大家共享到哪一档，一格两位。</summary>
internal sealed class FogLedger(int chunks)
{
    private readonly byte[]?[] levels = new byte[]?[chunks];

    public int this[int chunk, int at] => levels[chunk] is { } known ? known[at >> 2] >> (at & 3) * 2 & 3 : 0;

    public void Raise(int chunk, int at, int level)
    {
        if (this[chunk, at] >= level) return;
        var known = levels[chunk] ??= new byte[FogChunk.Tiles / 4];
        int shift = (at & 3) * 2;
        known[at >> 2] = (byte)(known[at >> 2] & ~(3 << shift) | level << shift);
    }
}
