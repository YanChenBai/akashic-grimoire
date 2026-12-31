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
        long at = 0;
        for (int i = 0; i < tiles.Length;)
        {
            if (tiles[i] < at)
                throw new ArgumentException($"Tile list must be non-negative and strictly increasing (index {i}: {tiles[i]} < {at}).", nameof(tiles));
            int start = i++;
            while (i < tiles.Length && tiles[i] == tiles[i - 1] + 1) i++;
            Write(bytes, (int)(tiles[start] - at));
            Write(bytes, i - start);
            at = (long)tiles[i - 1] + 1;
        }
        return bytes.ToArray();
    }

    public static bool IsStrictlyIncreasing(int[] tiles)
    {
        long at = 0;
        foreach (int tile in tiles)
        {
            if (tile < at) return false;
            at = (long)tile + 1;
        }
        return true;
    }

    public static int[] Unpack(ReadOnlySpan<byte> bytes)
    {
        var tiles = new List<int>();
        long at = 0;
        while (!bytes.IsEmpty)
        {
            at += Read(ref bytes);
            int left = Read(ref bytes);
            if (left <= 0 || at + left > (long)int.MaxValue + 1) throw new JsonException("Damaged tile list");
            for (; left > 0; left--) tiles.Add((int)at++);
        }
        return tiles.ToArray();
    }

    public static void Write(List<byte> bytes, int value)
    {
        if (value < 0) throw new ArgumentOutOfRangeException(nameof(value), value, "Tile list value must be non-negative.");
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
            if (shift == 28 && next > 7) throw new JsonException("Damaged tile list");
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

/// <summary>
/// 线程安全的双缓冲脏格集合。模组可能在线程池里生成矿物，写入只拿很短的锁，
/// 主线程定期交换缓冲区后在锁外排序、比较和编码。
/// </summary>
internal sealed class DirtyTiles
{
    private readonly object gate = new();
    private HashSet<int> active = new();
    private HashSet<int> spare = new();
    private int marks;

    public void Add(int tile)
    {
        lock (gate)
        {
            active.Add(tile);
            marks++;
        }
    }

    public void AddSquare(int tile, int height)
    {
        lock (gate)
        {
            active.Add(tile);
            active.Add(tile - 1);
            active.Add(tile - height);
            active.Add(tile - height - 1);
            marks++;
        }
    }

    /// <summary>取出并清零最近一段时间的标记次数，用于判断异步刷矿是否还在进行。</summary>
    public int TakeMarks()
    {
        lock (gate)
        {
            int count = marks;
            marks = 0;
            return count;
        }
    }

    /// <summary>仅限主线程调用：加锁交换缓冲区，在锁外消费，结束后清空复用的缓冲区。</summary>
    public bool Drain(Action<HashSet<int>> consume)
    {
        HashSet<int> batch;
        lock (gate)
        {
            if (active.Count == 0) return false;
            batch = active;
            active = spare;
            spare = batch;
        }
        try
        {
            consume(batch);
        }
        finally
        {
            int count = batch.Count;
            batch.Clear();
            if (count > 8192) batch.TrimExcess();
        }
        return true;
    }

    public void Clear()
    {
        lock (gate)
        {
            active.Clear();
            marks = 0;
        }
    }

    public void Reset()
    {
        lock (gate)
        {
            active.Clear();
            active.TrimExcess();
            spare.Clear();
            spare.TrimExcess();
            marks = 0;
        }
    }
}

/// <summary>
/// 全量重扫的延迟调度：常规触发等 2 秒；遇到批量刷矿（如异步矿物生成）时顺延到安静 3 秒后再扫，
/// 同时设上限避免持续改动导致永远扫不上。
/// </summary>
internal struct RescanSchedule
{
    public const int DefaultDelay = 120;
    public const int BurstDelay = 180;
    public const int BurstThreshold = 128;
    public const int MaxDeferralTicks = 30 * 60;

    private int remaining;
    private int deferred;

    public bool Pending => remaining > 0;

    public void Reset() => remaining = deferred = 0;

    /// <summary>预约一次重扫；若已预约更晚的时间则保留更晚的。</summary>
    public void Schedule(int delay = DefaultDelay)
    {
        if (remaining == 0) deferred = 0;
        if (remaining < delay) remaining = delay;
    }

    /// <summary>硬模式铺地形期间一直往后推，不计入批量顺延上限。</summary>
    public void Hold(int delay = DefaultDelay)
    {
        if (remaining < delay) remaining = delay;
        deferred = 0;
    }

    /// <summary>收到批量矿物改动时触发或顺延重扫，直到安静下来或达到最长顺延时间。</summary>
    public void NoteBurst(int count)
    {
        if (count < BurstThreshold) return;
        if (remaining == 0)
        {
            remaining = BurstDelay;
            deferred = 0;
        }
        else if (deferred < MaxDeferralTicks && remaining < BurstDelay)
        {
            remaining = BurstDelay;
        }
    }

    /// <summary>每 tick 推进一次，到点返回 true 并清零。</summary>
    public bool Tick()
    {
        if (remaining <= 0) return false;
        deferred++;
        if (--remaining > 0) return false;
        deferred = 0;
        return true;
    }
}
