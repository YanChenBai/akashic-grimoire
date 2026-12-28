#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using Terraria;
using Terraria.ID;
using Terraria.Map;
using Terraria.ModLoader;

namespace AkashicGrimoire;

/// <summary>
/// 联机时共享地图探索。写进的就是游戏自己的地图，所以全屏地图、小地图、悬浮窗和占卜底图
/// 用的是同一份。服务器把大家探索过的合在一起，后进来的人先收下已有的，再补上自己多出来的。
/// </summary>
public sealed class AkashicFog : ModSystem
{
    private const int Side = FogChunk.Side;
    /// <summary>每秒 60 次。服务器给每个新来的人、玩家给服务器，平均每次最多这么多字节。</summary>
    private const int DownloadBudget = 4096, UploadBudget = 2048;

    private static AkashicFog Instance => ModContent.GetInstance<AkashicFog>();
    private static int Columns => (Main.maxTilesX + Side - 1) / Side;
    private static int Rows => (Main.maxTilesY + Side - 1) / Side;

    // 服务器：压缩好的每一块，谁在共享，新来的人收到了第几块
    private byte[]?[] store = Array.Empty<byte[]?>();
    private readonly HashSet<int> sharing = new();
    private readonly Dictionary<int, (int Next, int Budget)> joining = new();

    // 玩家
    private FogLedger? ledger;
    private bool ready, swept;
    private int budget, sweep, near, ticks;
    private readonly HashSet<(int X, int Y)> stale = new();

    public override void OnWorldLoad() => Reset();

    public override void OnWorldUnload() => Reset();

    private void Reset()
    {
        store = Array.Empty<byte[]?>();
        sharing.Clear();
        joining.Clear();
        stale.Clear();
        ledger = null;
        ready = false;
    }

    /// <summary>进入世界或改了设置后，告诉服务器要不要共享。</summary>
    internal static void Join()
    {
        if (Main.netMode != NetmodeID.MultiplayerClient) return;
        var fog = Instance;
        bool share = Main.mapEnabled && ModContent.GetInstance<AkashicConfig>().ShareExploration;
        if (!share && fog.ledger == null) return;
        fog.ready = fog.swept = false;
        fog.sweep = fog.near = fog.budget = 0;
        fog.ledger = share ? new FogLedger(Columns * Rows) : null;
        var packet = AkashicOreNetSync.Packet(Message.FogJoin);
        packet.Write(share);
        packet.Send();
    }

    internal static void Leave(int who)
    {
        Instance.sharing.Remove(who);
        Instance.joining.Remove(who);
    }

    internal static void Receive(Message kind, BinaryReader reader, int who)
    {
        var fog = Instance;
        if (kind == Message.FogJoin)
        {
            if (!Main.dedServ) return;
            Leave(who);
            if (!reader.ReadBoolean()) return;
            fog.sharing.Add(who);
            fog.joining[who] = (0, 0);
        }
        else if (kind == Message.FogReady) fog.ready = fog.ledger != null;
        else
        {
            int at = reader.ReadUInt16();
            byte[] packed = reader.ReadBytes(reader.ReadUInt16());
            if (at >= Columns * Rows || (Main.dedServ ? !fog.sharing.Contains(who) : fog.ledger == null)) return;
            if (FogChunk.Unpack(packed) is not { } chunk) return;
            if (Main.dedServ) fog.Keep(at, chunk, packed, who);
            else fog.Reveal(at, chunk);
        }
    }

    private static void Send(int at, byte[] packed, int target = -1)
    {
        var packet = AkashicOreNetSync.Packet(Message.Fog, packed.Length + 16);
        packet.Write((ushort)at);
        packet.Write((ushort)packed.Length);
        packet.Write(packed);
        packet.Send(target);
    }

    private void Keep(int at, FogChunk chunk, byte[] packed, int from)
    {
        foreach (int who in sharing)
            if (who != from) Send(at, packed, who);
        if (store.Length == 0) store = new byte[]?[Columns * Rows];
        if (store[at] is { } old && FogChunk.Unpack(old) is { } known)
        {
            known.Merge(chunk);
            packed = known.Pack();
        }
        store[at] = packed;
    }

    public override void PostUpdateEverything()
    {
        if (Main.dedServ) SendStore();
        else if (Main.netMode == NetmodeID.MultiplayerClient && ledger != null)
        {
            if (++ticks % 60 == 0) Redraw();
            if (ready && !Main.loadMap) Share();
        }
    }

    private void SendStore()
    {
        if (joining.Count == 0) return;
        foreach (int who in new List<int>(joining.Keys))
        {
            var (next, left) = joining[who];
            left = Math.Min(left + DownloadBudget, 4 * DownloadBudget);
            for (; next < store.Length && left > 0; next++)
            {
                if (store[next] is not { } packed) continue;
                Send(next, packed, who);
                left -= packed.Length;
            }
            if (next < store.Length)
            {
                joining[who] = (next, left);
                continue;
            }
            joining.Remove(who);
            AkashicOreNetSync.Packet(Message.FogReady).Send(who);
        }
    }

    /// <summary>身边的约每秒看一遍，其余的慢慢轮。只发别人还没有的格子。</summary>
    private void Share()
    {
        budget = Math.Min(budget + UploadBudget, 8 * UploadBudget);
        if (ticks % 4 == 0)
        {
            var center = Main.LocalPlayer.Center / 16f;
            int column = (int)center.X / Side + near % 5 - 2, row = (int)center.Y / Side + near / 5 - 1;
            near = (near + 1) % 15;
            if ((uint)column < Columns && (uint)row < Rows) Share(row * Columns + column);
        }
        for (int i = swept ? ticks % 4 == 1 ? 1 : 0 : 2; i > 0 && budget > 0; i--)
        {
            Share(sweep);
            if (++sweep < Columns * Rows) continue;
            sweep = 0;
            swept = true;
        }
    }

    private void Share(int at)
    {
        int left = at % Columns * Side, top = at / Columns * Side;
        FogChunk? fresh = null;
        for (int i = 0; i < FogChunk.Tiles; i++)
        {
            int x = left + i % Side, y = top + i / Side;
            if (x >= Main.maxTilesX || y >= Main.maxTilesY) continue;
            var tile = Main.Map[x, y];
            if (FogChunk.Level(tile.Light) <= ledger![at, i]) continue;
            (fresh ??= new()).Set(i, tile.Type, tile.Light, tile.Color);
            ledger.Raise(at, i, FogChunk.Level(fresh.Light(i)));
        }
        if (fresh == null) return;
        byte[] packed = fresh.Pack();
        budget -= packed.Length;
        Send(at, packed);
    }

    private void Reveal(int at, FogChunk chunk)
    {
        int left = at % Columns * Side, top = at / Columns * Side;
        bool grew = false;
        for (int i = 0; i < FogChunk.Tiles; i++)
        {
            byte light = chunk.Light(i);
            int x = left + i % Side, y = top + i / Side;
            if (light == 0 || x >= Main.maxTilesX || y >= Main.maxTilesY || chunk.Type(i) >= MapHelper.LookupCount()) continue;
            ledger!.Raise(at, i, FogChunk.Level(light));
            var known = Main.Map[x, y];
            if (known.Light >= light) continue;
            // 自己见过的保留自己见到的样子，只补亮度
            var tile = known.Light > 0 ? known.WithLight(light) : MapTile.Create(chunk.Type(i), light, chunk.Color(i));
            Main.Map.SetTile(x, y, ref tile);
            stale.Add((x / Main.sectionWidth, y / Main.sectionHeight));
            grew |= known.Light == 0;
        }
        if (grew) AkashicOreNetSync.TerrainGrew();
    }

    private static readonly FieldInfo? Sections = typeof(WorldSections).GetField("data", BindingFlags.Instance | BindingFlags.NonPublic);
    private static readonly FieldInfo? SectionsLeft = typeof(WorldSections).GetField("mapSectionsLeft", BindingFlags.Instance | BindingFlags.NonPublic);

    /// <summary>让游戏重画变过的那几块地图。取不到它的记录时整张重画，只是慢一些。</summary>
    private void Redraw()
    {
        if (stale.Count == 0) return;
        if (Sections?.GetValue(Main.sectionManager) is BitsByte[] sections && SectionsLeft?.GetValue(Main.sectionManager) is int waiting)
        {
            foreach (var (x, y) in stale)
            {
                int at = y * Main.maxSectionsX + x;
                if (at >= sections.Length || !sections[at][WorldSections.BitIndex_SectionMapDrawn]) continue;
                sections[at][WorldSections.BitIndex_SectionMapDrawn] = false;
                waiting++;
            }
            SectionsLeft.SetValue(Main.sectionManager, waiting);
        }
        else Main.refreshMap = Main.updateMap = true;
        stale.Clear();
    }
}
