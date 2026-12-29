using System;
using System.Linq;
using AkashicGrimoire;

static class FogTests
{
    public static void Run(Action<bool, string> check)
    {
        var mine = new FogChunk();
        mine.Set(5, 700, 40, 3);
        mine.Set(4095, 65000, 255, 127);
        var copy = FogChunk.Unpack(mine.Pack())!;
        check(copy.Type(5) == 700 && copy.Light(5) == 47 && copy.Color(5) == 3 && copy.Type(4095) == 65000 && copy.Light(4095) == 255, "explored tiles survive the trip");
        check(Enumerable.Range(0, FogChunk.Tiles).Count(at => copy.Light(at) > 0) == 2, "nothing else is revealed");

        var theirs = new FogChunk();
        theirs.Set(5, 9, 200, 0);
        theirs.Set(4095, 9, 30, 0);
        copy.Merge(theirs);
        check(copy.Type(5) == 9 && copy.Type(4095) == 65000, "the brighter view of a tile wins");

        check(FogChunk.Unpack(mine.Pack()[..^3]) == null && FogChunk.Unpack(new byte[] { 1, 2, 3, 4 }) == null, "damaged map pieces are dropped");
        check(FogChunk.Unpack(Pack(new byte[4 * FogChunk.Tiles + 1])) == null, "oversized map pieces are dropped");

        var ledger = new FogLedger(3);
        ledger.Raise(1, 6, 2);
        ledger.Raise(1, 7, 3);
        ledger.Raise(1, 6, 1);
        check(ledger[1, 6] == 2 && ledger[1, 7] == 3 && ledger[1, 5] == 0 && ledger[2, 6] == 0, "shared levels only go up");
        // 收到的格子不该再发回去
        check(Enumerable.Range(1, 255).All(light => { var one = new FogChunk(); one.Set(0, 1, (byte)light, 0); return FogChunk.Level(one.Light(0)) >= FogChunk.Level((byte)light); }), "rounding never dims a tile");

        check(Enumerable.Range(0, 256).All(light => { var one = new FogChunk(); one.Set(0, 1, (byte)light, 0); return !FogChunk.Brighter(one.Light(0), (byte)light); }), "a tile sent and returned is not redrawn");
        check(FogChunk.Brighter(15, 0) && FogChunk.Brighter(63, 47) && !FogChunk.Brighter(47, 63), "new and brighter tiles are taken");

        // 一块全探索过的地图也不大
        var full = new FogChunk();
        var random = new Random(1);
        for (int at = 0; at < FogChunk.Tiles; at++) full.Set(at, (ushort)(at / 64 % 9 < 5 ? 1 + at / 200 : 900), (byte)(100 + random.Next(156)), 0);
        check(full.Pack().Length < 6000, "a fully explored piece stays small");
    }

    private static byte[] Pack(byte[] data)
    {
        using var buffer = new System.IO.MemoryStream();
        using (var deflate = new System.IO.Compression.DeflateStream(buffer, System.IO.Compression.CompressionLevel.Fastest, true)) deflate.Write(data);
        return buffer.ToArray();
    }
}
