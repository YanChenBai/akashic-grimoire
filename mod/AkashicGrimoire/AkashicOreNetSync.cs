#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Text.Json;
using System.Threading;
using System.Threading.Tasks;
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

public sealed class AkashicOreNetSync : ModSystem
{
    private enum Message : byte { RequestSnapshot, RequestRescan, Full, Delta }
    private const int Chunk = 48 * 1024;
    private static AkashicOreNetSync Instance => ModContent.GetInstance<AkashicOreNetSync>();
    private readonly HashSet<int> dirty = new();
    private readonly MemoryStream incoming = new();
    private CancellationTokenSource? lifetime;
    private WorldIndex? index;
    private Snapshot? current;
    private byte[]? compressed;
    private Task<(Snapshot Snapshot, byte[]? Bytes)>? scan;
    private int rescanIn, flushIn, revision, fogVersion;
    private long nextRequest;
    private readonly record struct Progress(bool HardMode, int Altars, bool Eye, bool EvilBoss,
        bool Skeletron, bool Destroyer, bool Twins, bool Prime, bool Plantera, bool Golem, bool MoonLord);

    private Progress stage;

    private static Progress Stage() =>
        new(Main.hardMode, WorldGen.altarCount, NPC.downedBoss1, NPC.downedBoss2, NPC.downedBoss3,
         NPC.downedMechBoss1, NPC.downedMechBoss2, NPC.downedMechBoss3, NPC.downedPlantBoss,
         NPC.downedGolemBoss, NPC.downedMoonlord);

    public override void OnWorldLoad()
    {
        lifetime = new();
        revision = rescanIn = fogVersion = 0;
        nextRequest = 0;
        flushIn = 120;
    }

    public override void PostWorldLoad()
    {
        stage = Stage();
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
        dirty.Clear();
        incoming.SetLength(0);
    }

    internal static void EnterWorld()
    {
        if (Main.netMode == NetmodeID.MultiplayerClient) Request(Message.RequestSnapshot);
        else Instance.StartScan();
    }

    internal static void RequestRescan()
    {
        if (Main.netMode == NetmodeID.MultiplayerClient) Request(Message.RequestRescan);
        else Instance.StartScan();
    }

    private static void Request(Message message)
    {
        var packet = Instance.Mod.GetPacket();
        packet.Write((byte)message);
        packet.Send();
    }

    internal static void Mark(int x, int y, int type)
    {
        if (Main.netMode == NetmodeID.MultiplayerClient || WorldGen.gen ||
            (uint)x >= Main.maxTilesX || (uint)y >= Main.maxTilesY) return;
        var sync = Instance;
        if (sync.index is not { } lookup || !lookup.Tracks(type)) return;
        sync.dirty.Add(lookup.Cell(x, y));
        if (type is TileID.Heart or TileID.LifeFruit or TileID.PlanteraBulb)
        {
            sync.dirty.Add(lookup.Cell(x - 1, y));
            sync.dirty.Add(lookup.Cell(x, y - 1));
            sync.dirty.Add(lookup.Cell(x - 1, y - 1));
        }
    }

    internal static void Schedule() => Instance.rescanIn = 120;

    public override void PostUpdateWorld()
    {
        if (Main.netMode == NetmodeID.MultiplayerClient || lifetime == null) return;
        FinishScan();
        if (stage != Stage())
        {
            stage = Stage();
            Schedule();
        }
        if (rescanIn > 0 && --rescanIn == 0) StartScan();
        if (--flushIn > 0) return;
        flushIn = 120;
        if (scan != null || current == null || index == null || dirty.Count == 0) return;
        var changes = index.Recount(dirty);
        dirty.Clear();
        if (changes.Count == 0) return;
        Apply(current, changes);
        compressed = null;
        if (Main.dedServ) Send(Message.Delta, Encode(changes), -1);
        else Refresh();
    }

    private void StartScan()
    {
        if (lifetime == null || Main.netMode == NetmodeID.MultiplayerClient) return;
        if (scan != null)
        {
            rescanIn = 120;
            return;
        }
        var token = lifetime.Token;
        var lookup = index = new WorldIndex();
        dirty.Clear();
        bool server = Main.dedServ;
        scan = Task.Run(() =>
        {
            var result = lookup.Scan(token);
            byte[]? bytes = server ? Encode(result) : null;
            if (bytes != null)
                Mod.Logger.Info($"Ore snapshot ready: {result.Ores.Sum(o => o.TotalTiles)} entries, {bytes.Length} gzip bytes");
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
            Mod.Logger.Error("Ore scan failed", done.Exception);
            index = null;
            Schedule();
            return false;
        }
        (current, compressed) = done.Result;
        revision++;
        if (Main.dedServ) Send(Message.Full, compressed!, -1);
        else Refresh();
        return true;
    }

    private void Refresh()
    {
        if (Main.dedServ || lifetime == null) return;
        var token = lifetime.Token;
        var read = PrepareFog(token);
        int version = ++fogVersion;
        Task.Run(() =>
        {
            try
            {
                string map = read();
                Main.QueueMainThreadAction(() =>
                {
                    if (token.IsCancellationRequested || version != fogVersion || current == null) return;
                    try { Publish(current, map); }
                    catch (IOException ex) { Mod.Logger.Warn("Could not publish ore scan", ex); }
                });
            }
            catch (Exception ex) when (!token.IsCancellationRequested)
            {
                Mod.Logger.Warn("Could not read explored map", ex);
            }
        }, token);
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

    internal static void Receive(BinaryReader reader, int who)
    {
        var sync = Instance;
        if (sync.lifetime == null || reader.BaseStream.Position >= reader.BaseStream.Length) return;
        var kind = (Message)reader.ReadByte();
        if (Main.dedServ)
        {
            if (kind == Message.RequestSnapshot && sync.FinishScan()) return;
            if (kind == Message.RequestSnapshot && sync.current != null)
                sync.Send(Message.Full, sync.compressed ??= Encode(sync.current), who);
            else if (kind == Message.RequestRescan && Environment.TickCount64 >= sync.nextRequest)
            {
                sync.nextRequest = Environment.TickCount64 + 2000;
                sync.StartScan();
            }
            return;
        }
        if (Main.netMode == NetmodeID.MultiplayerClient && kind is Message.Full or Message.Delta)
            sync.ReadFragment(reader, kind);
    }

    private void ReadFragment(BinaryReader reader, Message kind)
    {
        int world = reader.ReadInt32(), generation = reader.ReadInt32();
        int offset = reader.ReadInt32(), size = reader.ReadInt32();
        if (world != Main.worldID || size <= 0 || size > 16 * 1024 * 1024) return;
        if (offset == 0) incoming.SetLength(0);
        if (offset != incoming.Length || offset >= size) return;
        int length = Math.Min(Chunk, size - offset);
        incoming.Write(reader.ReadBytes(length));
        if (incoming.Length != size) return;
        incoming.Position = 0;
        using var gzip = new GZipStream(incoming, CompressionMode.Decompress, true);
        if (kind == Message.Full)
        {
            current = JsonSerializer.Deserialize<Snapshot>(gzip, Json);
            revision = generation;
        }
        else if (current != null && generation == revision)
        {
            Apply(current, JsonSerializer.Deserialize<List<Change>>(gzip, Json)!);
        }
        else
        {
            Request(Message.RequestSnapshot);
            return;
        }
        Refresh();
    }
}
