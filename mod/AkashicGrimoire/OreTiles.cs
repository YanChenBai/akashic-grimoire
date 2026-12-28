#nullable enable
using System;
using System.Collections.Generic;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace AkashicGrimoire;

/// <summary>
/// 一种矿的全部方块：按 x * 世界高 + y 升序的下标。数组只整体替换，从不就地修改，
/// 后台线程和悬浮窗可以直接拿着用。
/// </summary>
internal static class OreTiles
{
    /// <summary>（间隔, 连续长度）对，每个数用 7 位变长整数。原生端 ore_map/tiles.rs 按同样的规则解码。</summary>
    public static byte[] Pack(int[] tiles)
    {
        var bytes = new List<byte>(tiles.Length);
        int at = 0;
        for (int i = 0; i < tiles.Length;)
        {
            int start = i++;
            while (i < tiles.Length && tiles[i] == tiles[i - 1] + 1) i++;
            Write(bytes, tiles[start] - at);
            Write(bytes, i - start);
            at = tiles[i - 1] + 1;
        }
        return bytes.ToArray();
    }

    public static int[] Unpack(ReadOnlySpan<byte> bytes)
    {
        var tiles = new List<int>();
        int at = 0;
        while (!bytes.IsEmpty)
        {
            at += Read(ref bytes);
            for (int left = Read(ref bytes); left > 0; left--) tiles.Add(at++);
        }
        return tiles.ToArray();
    }

    public static void Write(List<byte> bytes, int value)
    {
        for (; value > 127; value >>= 7) bytes.Add((byte)(value | 128));
        bytes.Add((byte)value);
    }

    private static int Read(ref ReadOnlySpan<byte> bytes)
    {
        for (int value = 0, shift = 0; ; shift += 7)
        {
            if (bytes.IsEmpty || shift > 28) throw new JsonException("Damaged tile list");
            byte next = bytes[0];
            bytes = bytes[1..];
            value |= (next & 127) << shift;
            if (next < 128) return value;
        }
    }

    /// <summary>三个数组都是升序。</summary>
    public static int[] Apply(int[] tiles, int[] added, int[] removed)
    {
        var next = new List<int>(tiles.Length + added.Length);
        int a = 0, r = 0;
        foreach (int tile in tiles)
        {
            while (r < removed.Length && removed[r] < tile) r++;
            if (r < removed.Length && removed[r] == tile) continue;
            for (; a < added.Length && added[a] < tile; a++) next.Add(added[a]);
            if (a < added.Length && added[a] == tile) a++;
            next.Add(tile);
        }
        for (; a < added.Length; a++) next.Add(added[a]);
        return next.ToArray();
    }

    /// <summary>第一个不小于 value 的位置。</summary>
    public static int LowerBound(int[] tiles, int value)
    {
        int low = 0, high = tiles.Length;
        while (low < high)
        {
            int middle = (low + high) >>> 1;
            if (tiles[middle] < value) low = middle + 1;
            else high = middle;
        }
        return low;
    }

    /// <summary>离 (x, y) 最近的方块下标，没有时返回 -1。从所在列往两边找，横向已经更远就停。</summary>
    public static int Nearest(int[] tiles, int height, int x, int y)
    {
        int best = -1;
        long bestDistance = long.MaxValue;
        bool Try(int tile)
        {
            long dx = tile / height - x, dy = tile % height - y;
            if (dx * dx >= bestDistance) return false;
            long distance = dx * dx + dy * dy;
            if (distance < bestDistance) (best, bestDistance) = (tile, distance);
            return true;
        }
        int start = LowerBound(tiles, x * height + y);
        for (int i = start; i < tiles.Length && Try(tiles[i]); i++) { }
        for (int i = start - 1; i >= 0 && Try(tiles[i]); i--) { }
        return best;
    }

    /// <summary>
    /// 玩家指定的那一块。挖掉后接着指向同一片里剩下的，附近没有了返回 -1。
    /// 距离与 native/src/ore_map.rs 的 FOLLOW 相同；宝藏各自独立，挖掉就算完。
    /// </summary>
    public static int Follow(int[] tiles, int height, int x, int y, bool single)
    {
        int at = Nearest(tiles, height, x, y);
        int reach = single ? 0 : 12;
        return at >= 0 && Math.Abs(at / height - x) <= reach && Math.Abs(at % height - y) <= reach ? at : -1;
    }

    public sealed class Converter : JsonConverter<int[]>
    {
        public override int[] Read(ref Utf8JsonReader reader, Type type, JsonSerializerOptions options) =>
            Unpack(reader.GetBytesFromBase64());

        public override void Write(Utf8JsonWriter writer, int[] value, JsonSerializerOptions options) =>
            writer.WriteBase64StringValue(Pack(value));
    }
}
