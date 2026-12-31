using System;
using System.Collections.Generic;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using AkashicGrimoire;
using Microsoft.Xna.Framework;

static class OreTests
{
    public static void Run(Action<bool, string> check)
    {
        // native/src/ore_map/tiles.rs 用同一串数据检查解码
        int[] sample = [5, 6, 7, 1208, 1209];
        check(Convert.ToBase64String(OreTiles.Pack(sample)) == "BQOwCQI=", "tile encoding shared with the renderer");
        check(OreTiles.Unpack(OreTiles.Pack([])).Length == 0, "empty tile list");

        static bool Throws<T>(Action run) where T : Exception
        {
            try { run(); return false; }
            catch (T) { return true; }
        }

        check(Throws<ArgumentException>(() => OreTiles.Pack([100, 100])), "pack rejects duplicate tiles");
        check(Throws<ArgumentException>(() => OreTiles.Pack([100, 100, 102])), "pack rejects duplicate tiles before next run");
        check(Throws<ArgumentException>(() => OreTiles.Pack([100, 101, 101])), "pack rejects duplicate tile after run");
        check(Throws<ArgumentException>(() => OreTiles.Pack([100, 99])), "pack rejects descending tiles");
        check(Throws<ArgumentException>(() => OreTiles.Pack([-1, 5])), "pack rejects negative tiles");
        check(Throws<ArgumentOutOfRangeException>(() => OreTiles.Write(new List<byte>(), -1)), "varint write rejects negative numbers");
        check(OreTiles.IsStrictlyIncreasing([0, 1, 5]) && !OreTiles.IsStrictlyIncreasing([100, 100]) && !OreTiles.IsStrictlyIncreasing([-1]),
            "strict monotonicity check");
        check(Throws<JsonException>(() => OreTiles.Unpack([0x64, 0x01, 0xFF, 0x01])), "unpack rejects damaged negative-gap payload");
        check(Throws<JsonException>(() => OreTiles.Unpack([0x64, 0x00])), "unpack rejects zero-length run");
        check(Throws<JsonException>(() => OreTiles.Unpack([0x80, 0x80, 0x80, 0x80, 0x08, 0x01])), "unpack rejects overflowing varint");

        // 并发写入与主线程双缓冲交换压测（模拟瑟银线程池 + 灾厄主线程同时刷矿）
        var dirty = new DirtyTiles();
        var seen = new HashSet<int>();
        const int workers = 4, perWorker = 8000;
        using var start = new ManualResetEventSlim(false);
        var tasks = Enumerable.Range(0, workers).Select(w => Task.Run(() =>
        {
            start.Wait();
            for (int i = 0; i < perWorker; i++)
            {
                int tile = w * perWorker + i;
                dirty.Add(tile);
                if (i % 10 == 0) dirty.Add(tile); // 重复坐标去重
            }
        })).ToArray();
        start.Set();
        while (!tasks.All(t => t.IsCompleted))
        {
            dirty.Drain(batch =>
            {
                foreach (int tile in batch) seen.Add(tile);
            });
            Thread.Yield();
        }
        Task.WaitAll(tasks);
        dirty.Drain(batch =>
        {
            foreach (int tile in batch) seen.Add(tile);
        });
        check(seen.Count == workers * perWorker && !dirty.Drain(_ => { }),
            "concurrent dirty buffer keeps every tile without corruption");

        dirty.Add(42);
        check(Throws<InvalidOperationException>(() => dirty.Drain(_ => throw new InvalidOperationException("boom"))) &&
            !dirty.Drain(_ => { }),
            "failed drain still clears recycled buffer");

        // 延迟重扫调度：常规 2 秒、异步刷矿顺延、上限防饿死
        var schedule = new RescanSchedule();
        schedule.Schedule();
        int normalTicks = 0;
        while (!schedule.Tick()) normalTicks++;
        check(normalTicks == RescanSchedule.DefaultDelay - 1, "default rescan fires after 120 ticks");

        schedule.Reset();
        schedule.Schedule();
        int firedAt = -1;
        for (int tick = 1; tick <= 20 * 60; tick++)
        {
            // 模拟 13 秒持续异步刷矿
            if (tick % 60 == 0 && tick <= 13 * 60) schedule.NoteBurst(500);
            if (schedule.Tick()) { firedAt = tick; break; }
        }
        check(firedAt == 13 * 60 + RescanSchedule.BurstDelay - 1,
            "prolonged async ore burst delays rescan until quiet");

        schedule.Reset();
        int asyncFiredAt = -1;
        for (int tick = 1; tick <= 10 * 60; tick++)
        {
            if (tick == 60 || tick == 120) schedule.NoteBurst(500);
            if (schedule.Tick()) { asyncFiredAt = tick; break; }
        }
        check(asyncFiredAt == 120 + RescanSchedule.BurstDelay - 1,
            "unscheduled async ore burst still triggers a delayed rescan");

        schedule.Reset();
        int cappedAt = -1;
        for (int tick = 1; tick <= 40 * 60; tick++)
        {
            if (tick % 60 == 0) schedule.NoteBurst(500);
            if (schedule.Tick()) { cappedAt = tick; break; }
        }
        check(cappedAt > RescanSchedule.MaxDeferralTicks && cappedAt <= RescanSchedule.MaxDeferralTicks + RescanSchedule.BurstDelay + 60,
            "continuous bursts still hit max deferral cap");

        const int height = 300, width = 500;
        var random = new Random(7);
        int[] Some(int count) => Enumerable.Range(0, count).Select(_ => random.Next(width * height)).Distinct().Order().ToArray();
        var tiles = Some(4000);
        check(OreTiles.Unpack(OreTiles.Pack(tiles)).SequenceEqual(tiles), "tile list round trip");

        int[] added = Some(300).Except(tiles).ToArray(), removed = tiles.Where(_ => random.Next(10) == 0).ToArray();
        check(OreTiles.Apply(tiles, added, removed).SequenceEqual(tiles.Except(removed).Union(added).Order()), "world edits merge in order");
        check(OreTiles.Apply(tiles, removed, []).SequenceEqual(tiles), "repeated edits change nothing");

        bool nearest = true;
        for (int i = 0; i < 400; i++)
        {
            var list = i % 2 == 0 ? tiles : Some(1 + i / 40);
            int x = random.Next(width), y = random.Next(height);
            long Far(int tile) => (long)(tile / height - x) * (tile / height - x) + (tile % height - y) * (tile % height - y);
            nearest &= Far(OreTiles.Nearest(list, height, x, y)) == list.Min(Far);
        }
        check(nearest && OreTiles.Nearest([], height, 1, 1) == -1, "nearest block matches a full search");

        int[] vein = [50 * height + 40, 50 * height + 41, 51 * height + 41, 90 * height + 40];
        int Follow(int[] left, bool single = false) => OreTiles.Follow(left, height, 50, 41, single);
        check(Follow(vein) == vein[1], "a chosen block is kept while it exists");
        check(Follow([vein[0], vein[3]]) == vein[0], "a mined block hands over to its vein");
        check(Follow([vein[3]]) == -1 && Follow([]) == -1, "a finished vein ends the choice");
        check(Follow([vein[0]], single: true) == -1, "a taken treasure ends the choice");
    }
}
