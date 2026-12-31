#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.ID;
using Terraria.ModLoader;
using static AkashicGrimoire.AkashicOreScanner;

namespace AkashicGrimoire;

public sealed class AkashicOreTiles : GlobalTile
{
    public override void KillTile(int i, int j, int type, ref bool fail, ref bool effectOnly, ref bool noItem)
    {
        if (!fail && !effectOnly) AkashicOreNetSync.Mark(i, j, type);
    }

    public override void PlaceInWorld(int i, int j, int type, Item item) =>
        AkashicOreNetSync.Mark(i, j, type);

    // Covers server-side framing when placement originated on a remote client.
    public override bool TileFrame(int i, int j, int type, ref bool resetFrame, ref bool noBreak)
    {
        AkashicOreNetSync.Mark(i, j, type);
        return true;
    }
}

public sealed class AkashicOreBosses : GlobalNPC
{
    public override void OnKill(NPC npc)
    {
        if (npc.boss && npc.ModNPC != null) AkashicOreNetSync.Schedule();
    }
}

/// <summary>这个模组发的每个包的第一个字节。</summary>
internal enum Message : byte { RequestSnapshot, RequestRescan, Full, Delta, BossKill, Target, FogJoin, FogReady, Fog }

public sealed class AkashicOreNetSync : ModSystem
{
    private const int Chunk = 48 * 1024;
    private static AkashicOreNetSync Instance => ModContent.GetInstance<AkashicOreNetSync>();
    private readonly DirtyTiles dirty = new();
    private readonly MemoryStream incoming = new();
    private CancellationTokenSource? lifetime;
    private volatile WorldIndex? index;
    private Snapshot? current;
    private byte[]? compressed;
    private Task<(Snapshot Snapshot, byte[]? Bytes)>? scan;
    private const int MostFailures = 3;
    private const int FullPublishGap = 30_000;
    private const int SnapshotRetryGap = 5_000;
    private RescanSchedule rescan;
    private int flushIn, activityTicks, revision, scanFailures, publishFailures;
    private bool publishing, scanned, unpublished, published, bookWasOpen, busyShown;
    private long nextRequest, nextSnapshotRequest, nextPublish, awaitingUntil;
    /// <summary>上次写底图时站在哪。</summary>
    private Vector2 drawnFrom;
    private readonly record struct Progress(bool HardMode, int Altars, bool Eye, bool EvilBoss,
        bool Skeletron, bool Destroyer, bool Twins, bool Prime, bool Plantera, bool Golem, bool MoonLord);

    private Progress stage;
    private bool wasDay;

    private static Progress Stage() =>
        new(Main.hardMode, WorldGen.altarCount, NPC.downedBoss1, NPC.downedBoss2, NPC.downedBoss3,
         NPC.downedMechBoss1, NPC.downedMechBoss2, NPC.downedMechBoss3, NPC.downedPlantBoss,
         NPC.downedGolemBoss, NPC.downedMoonlord);

    public override void OnWorldLoad()
    {
        lifetime = new();
        revision = scanFailures = publishFailures = activityTicks = 0;
        rescan.Reset();
        dirty.Reset();
        incoming.SetLength(0);
        publishing = scanned = unpublished = published = bookWasOpen = false;
        nextRequest = nextSnapshotRequest = nextPublish = awaitingUntil = 0;
        flushIn = 120;
    }

    public override void PostWorldLoad()
    {
        stage = Stage();
        wasDay = Main.dayTime;
        if (Main.dedServ) StartScan();
    }

    public override void OnWorldUnload()
    {
        lifetime?.Cancel();
        lifetime?.Dispose();
        lifetime = null;
        current = null;
        compressed = null;
        index = null;
        scan = null;
        rescan.Reset();
        dirty.Reset();
        incoming.SetLength(0);
        nextSnapshotRequest = 0;
    }

    internal static void EnterWorld()
    {
        if (Main.netMode == NetmodeID.MultiplayerClient) Instance.RequestSnapshot(force: true);
        else Instance.StartScan();
    }

    internal static void RequestRescan()
    {
        Instance.scanFailures = 0;
        if (Main.netMode == NetmodeID.MultiplayerClient) Request(Message.RequestRescan);
        else Instance.StartScan();
    }

    private void RequestSnapshot(bool force = false)
    {
        long now = Environment.TickCount64;
        if (!force && now < nextSnapshotRequest) return;
        nextSnapshotRequest = now + SnapshotRetryGap;
        Request(Message.RequestSnapshot);
    }

    private static void Request(Message message)
    {
        // The server may ignore a request that follows another too closely.
        Instance.awaitingUntil = Environment.TickCount64 + 10_000;
        Packet(message).Send();
    }

    internal static ModPacket Packet(Message message, int size = 256)
    {
        var packet = Instance.Mod.GetPacket(size);
        packet.Write((byte)message);
        return packet;
    }

    internal static void Mark(int x, int y, int type)
    {
        if (Main.netMode == NetmodeID.MultiplayerClient || WorldGen.gen ||
            (uint)x >= Main.maxTilesX || (uint)y >= Main.maxTilesY) return;
        if (Instance is not { index: { } lookup } sync || !lookup.Tracks(type)) return;
        int at = x * Main.maxTilesY + y;
        // Any quarter of a 2x2 object may be hit; only its top-left tile is listed.
        if (type is TileID.Heart or TileID.LifeFruit or TileID.PlanteraBulb && x > 0 && y > 0)
            sync.dirty.AddSquare(at, Main.maxTilesY);
        else
            sync.dirty.Add(at);
    }

    internal static void Schedule() => Instance.rescan.Schedule();

    public override void PostUpdateWorld()
    {
        if (Main.netMode == NetmodeID.MultiplayerClient || lifetime == null) return;
        FinishScan();
        if (stage != Stage())
        {
            stage = Stage();
            Schedule();
        }
        // 腐化、猩红和神圣会慢慢蔓延，有的模组还会半夜改地形，每天清晨重看一遍
        if (Main.dayTime && !wasDay) Schedule();
        wasDay = Main.dayTime;
        // 打完血肉墙，新的地形由另一个线程铺上好一会儿，铺完才算数
        if (WorldGen.IsGeneratingHardMode) rescan.Hold();
        if (++activityTicks >= 60)
        {
            activityTicks = 0;
            rescan.NoteBurst(dirty.TakeMarks());
        }
        if (rescan.Tick()) StartScan();
        if (--flushIn > 0) return;
        flushIn = 120;
        if (scan != null || current == null || index is not { } lookup) return;
        dirty.Drain(batch =>
        {
            rescan.NoteBurst(batch.Count);
            var changes = lookup.Compare(batch);
            if (changes.Count == 0) return;
            byte[]? payload = null;
            try
            {
                if (Main.dedServ) payload = Encode(changes);
                else ValidateChanges(changes);
            }
            catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
            {
                AkashicLog.Warn("矿物增量编码异常，放弃本次增量并重新占卜", ex);
                StartScan();
                return;
            }
            Apply(current, changes);
            compressed = null;
            if (Main.dedServ) Send(Message.Delta, payload!, -1);
            else Refresh(changes);
        });
    }

    private static void ValidateChanges(List<Change> changes)
    {
        foreach (var change in changes)
        {
            if (!OreTiles.IsStrictlyIncreasing(change.Added) || !OreTiles.IsStrictlyIncreasing(change.Removed))
                throw new ArgumentException("Tile list must be non-negative and strictly increasing.");
        }
    }

    private void StartScan()
    {
        if (lifetime == null || Main.netMode == NetmodeID.MultiplayerClient) return;
        if (scan != null)
        {
            rescan.Schedule();
            return;
        }
        rescan.Reset();
        var token = lifetime.Token;
        var lookup = index = new WorldIndex();
        dirty.Clear();
        bool server = Main.dedServ;
        scan = Task.Run(() =>
        {
            long start = AkashicLog.Start();
            var result = lookup.Scan(token);
            AkashicLog.Info($"占卜完成：{result.Ores.Sum(ore => ore.Tiles.Length)} 格矿，用了 {System.Diagnostics.Stopwatch.GetElapsedTime(start).TotalMilliseconds:F0} ms");
            byte[]? bytes = server ? Encode(result) : null;
            if (bytes != null)
                Mod.Logger.Info($"Ore snapshot ready: {result.Ores.Sum(o => o.Tiles.Length)} entries, {bytes.Length} gzip bytes");
            return (result, bytes);
        }, token);
    }

    // Empty dedicated servers can suspend world ticks. The completed task holds
    // the compressed snapshot until the first join or world update consumes it.
    private bool FinishScan()
    {
        if (scan is not { IsCompleted: true } done) return false;
        scan = null;
        if (!done.IsCompletedSuccessfully)
        {
            AkashicLog.Error("占卜失败", done.Exception);
            index = null;
            dirty.Clear();
            // Try again after 2, 4 and 8 seconds, then wait for a boss kill or the button.
            if (scanFailures < MostFailures) rescan.Schedule(120 << scanFailures++);
            return false;
        }
        scanFailures = 0;
        (current, compressed) = done.Result;
        revision++;
        if (Main.dedServ) Send(Message.Full, compressed!, -1);
        else Refresh();
        return true;
    }

    /// <summary>矿脉每变一次加一。</summary>
    internal static int Version { get; private set; }

    /// <summary>当前世界的矿脉，还没扫描完时为空。</summary>
    internal static OreSpec[] Ores => Instance.current?.Ores ?? Array.Empty<OreSpec>();

    // The HUD reads the lists directly, only the book needs the file. The first one is
    // written at once so the book never opens on another world's map. While the book is
    // open, edits go to it as the lists of the ores that changed; the file, which also
    // carries the terrain, follows at a slower pace.
    private void Refresh(List<Change>? changes = null)
    {
        Version++;
        unpublished = true;
        if (changes == null)
        {
            scanned = true;
            nextPublish = 0;
            Publish();
            return;
        }
        if (Main.dedServ || !AkashicBridge.IsOpen || !published || current == null) return;
        // The file being written is older than this edit and would undo it.
        if (publishing) return;
        if (nextPublish <= Environment.TickCount64) nextPublish = Environment.TickCount64 + FullPublishGap;
        var ores = changes.Select(change => current.Ores[change.Ore]).ToArray();
        AkashicBridge.PushState(JsonSerializer.Serialize(new { type = "ore_tiles", worldId = Main.worldID, ores }, Json));
    }

    // UpdateUI keeps running while the game is paused.
    public override void UpdateUI(GameTime gameTime)
    {
        if (Main.dedServ || lifetime == null) return;
        if (Main.netMode != NetmodeID.MultiplayerClient) FinishScan();
        bool open = AkashicBridge.IsOpen;
        // 走远了，沿途又探索出一片
        if (open && !bookWasOpen && Vector2.Distance(drawnFrom, Main.LocalPlayer.Center) > 30 * 16) TerrainGrew();
        if (open && !bookWasOpen && publishFailures == 0) nextPublish = 0;
        if (open && unpublished && Environment.TickCount64 >= nextPublish) Publish();

        bool busy = scan != null || (scanned && publishing) || Environment.TickCount64 < awaitingUntil;
        if (open && (!bookWasOpen || busy != busyShown))
        {
            busyShown = busy;
            AkashicBridge.PushState(busy ? "{\"type\":\"ore_scan_state\",\"busy\":true}" : "{\"type\":\"ore_scan_state\",\"busy\":false}");
        }
        bookWasOpen = open;
    }

    /// <summary>探索过的地方多了，占卜底图要跟上。书开着时隔一阵才重写一次。</summary>
    internal static void TerrainGrew()
    {
        var sync = Instance;
        if (sync.current == null) return;
        sync.unpublished = true;
        if (sync.nextPublish <= Environment.TickCount64) sync.nextPublish = Environment.TickCount64 + FullPublishGap;
    }

    private void Publish()
    {
        if (Main.dedServ || lifetime == null || current == null || publishing) return;
        drawnFrom = Main.LocalPlayer.Center;
        publishing = true;
        unpublished = false;
        var token = lifetime.Token;
        var write = PreparePublish(current, token);
        Task.Run(() =>
        {
            bool done = false;
            try
            {
                write();
                done = true;
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                AkashicLog.Warn("占卜结果写不进文件", ex);
            }
            Main.QueueMainThreadAction(() =>
            {
                if (token.IsCancellationRequested) return;
                publishing = false;
                if (done)
                {
                    scanned = false;
                    published = true;
                    publishFailures = 0;
                    // Anything that changed meanwhile was not sent, so write again soon.
                    nextPublish = unpublished ? 0 : nextPublish;
                    AkashicBridge.PushState("{\"type\":\"ore_scan_ready\"}");
                }
                else if (publishFailures < MostFailures)
                {
                    unpublished = true;
                    nextPublish = Environment.TickCount64 + (2000 << publishFailures++);
                }
            });
        });
    }

    private static byte[] Encode<T>(T value)
    {
        using var buffer = new MemoryStream();
        using (var gzip = new GZipStream(buffer, CompressionLevel.Fastest, true))
            JsonSerializer.Serialize(gzip, value, Json);
        return buffer.ToArray();
    }

    // ModPacket uses the same ordered connection as world data. Fragments of a
    // message are sent together on the game thread, never interleaved with edits.
    private void Send(Message kind, byte[] data, int target)
    {
        for (int offset = 0; offset < data.Length; offset += Chunk)
        {
            int length = Math.Min(Chunk, data.Length - offset);
            var packet = Mod.GetPacket(length + 32);
            packet.Write((byte)kind);
            packet.Write(Main.worldID);
            packet.Write(revision);
            packet.Write(offset);
            packet.Write(data.Length);
            packet.Write(data, offset, length);
            packet.Send(target);
        }
    }

    internal static void SendKill(string boss, int npcType)
    {
        var packet = Instance.Mod.GetPacket();
        packet.Write((byte)Message.BossKill);
        packet.Write(boss);
        packet.Write(npcType);
        packet.Send();
    }

    internal static void Receive(BinaryReader reader, int who)
    {
        var sync = Instance;
        if (sync.lifetime == null || reader.BaseStream.Position >= reader.BaseStream.Length) return;
        var kind = (Message)reader.ReadByte();
        if (kind == Message.Target)
        {
            AkashicMapMarks.Receive(reader, who);
            return;
        }
        if (kind is Message.FogJoin or Message.FogReady or Message.Fog)
        {
            AkashicFog.Receive(kind, reader, who);
            return;
        }
        if (Main.dedServ)
        {
            if (kind == Message.RequestSnapshot) AkashicMapMarks.SendAll(who);
            if (kind == Message.RequestSnapshot && sync.FinishScan()) return;
            if (kind == Message.RequestSnapshot && sync.current != null)
            {
                try
                {
                    sync.Send(Message.Full, sync.compressed ??= Encode(sync.current), who);
                }
                catch (Exception ex) when (ex is ArgumentException or InvalidOperationException)
                {
                    AkashicLog.Warn("矿物快照编码异常，重新占卜", ex);
                    sync.compressed = null;
                    sync.StartScan();
                }
            }
            else if (kind == Message.RequestRescan && Environment.TickCount64 >= sync.nextRequest)
            {
                sync.nextRequest = Environment.TickCount64 + 2000;
                sync.StartScan();
            }
            return;
        }
        if (Main.netMode == NetmodeID.MultiplayerClient && kind is Message.Full or Message.Delta)
            sync.ReadFragment(reader, kind);
        else if (Main.netMode == NetmodeID.MultiplayerClient && kind == Message.BossKill)
            AkashicBossKills.Add(reader.ReadString(), reader.ReadInt32());
    }

    private void ReadFragment(BinaryReader reader, Message kind)
    {
        int world = reader.ReadInt32(), generation = reader.ReadInt32();
        int offset = reader.ReadInt32(), size = reader.ReadInt32();
        if (world != Main.worldID || size <= 0 || size > 16 * 1024 * 1024) return;
        if (offset == 0) incoming.SetLength(0);
        if (offset != incoming.Length || offset >= size)
        {
            incoming.SetLength(0);
            RequestSnapshot();
            return;
        }
        int length = Math.Min(Chunk, size - offset);
        byte[] chunk = reader.ReadBytes(length);
        if (chunk.Length != length)
        {
            incoming.SetLength(0);
            RequestSnapshot();
            return;
        }
        incoming.Write(chunk);
        if (incoming.Length != size) return;
        incoming.Position = 0;
        try
        {
            using var gzip = new GZipStream(incoming, CompressionMode.Decompress, true);
            if (kind == Message.Full)
            {
                var snapshot = JsonSerializer.Deserialize<Snapshot>(gzip, Json);
                if (snapshot == null) throw new JsonException("Empty ore snapshot");
                current = snapshot;
                revision = generation;
                awaitingUntil = 0;
                Refresh();
                return;
            }
            if (current == null || generation != revision)
            {
                RequestSnapshot();
                return;
            }
            var changes = JsonSerializer.Deserialize<List<Change>>(gzip, Json);
            if (changes == null || changes.Any(c => (uint)c.Ore >= (uint)current.Ores.Length))
                throw new JsonException("Invalid ore delta");
            Apply(current, changes);
            Refresh(changes);
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or IOException)
        {
            AkashicLog.Warn($"矿物{(kind == Message.Full ? "快照" : "增量")}解码失败，重新请求全量快照", ex);
            RequestSnapshot();
        }
        finally
        {
            incoming.SetLength(0);
        }
    }
}
