#nullable enable
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.Json;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using Terraria;
using Terraria.GameContent;
using Terraria.ID;
using Terraria.ModLoader;
using AkashicGrimoire.Native;

namespace AkashicGrimoire;

/// <summary>正在追踪的那一处，坐标是格数。</summary>
internal readonly record struct Tracked(string Name, Point At);

/// <summary>游戏地图用的玩家头像，由游戏每帧开头画好。</summary>
internal sealed class PlayerHeads : INeedRenderTargetContent
{
    private readonly PlayerHeadDrawRenderTargetContent?[] heads = new PlayerHeadDrawRenderTargetContent?[Main.maxPlayers];

    public bool IsReady => true;

    /// <summary>要一直要，隔一帧没要就得重画；刚开始要的那一帧还没有。</summary>
    public Texture2D? Get(Player player)
    {
        var head = heads[player.whoAmI] ??= new();
        head.UsePlayer(player);
        head.UseColor(Main.GetPlayerHeadBordersColor(player));
        head.Request();
        return head.IsReady ? head.GetTarget() : null;
    }

    public void PrepareRenderTarget(GraphicsDevice device, SpriteBatch spriteBatch)
    {
        foreach (var head in heads) head?.PrepareRenderTarget(device, spriteBatch);
    }

    public void Reset()
    {
        foreach (var head in heads) head?.Reset();
    }

    public void Dispose()
    {
        foreach (var head in heads) head?.GetTarget()?.Dispose();
    }
}

/// <summary>地图上的人：自己和好友的头像、好友追踪的地方、自己的床。</summary>
public sealed class AkashicMapMarks : ModSystem
{
    // 与 native/src/ore_map/crowd.rs 相同
    private const int FirstIcon = -2_000_000_000, Bed = 1000, WorldSpawn = 1001;

    private static AkashicMapMarks Instance => ModContent.GetInstance<AkashicMapMarks>();
    private readonly Tracked?[] targets = new Tracked?[Main.maxPlayers];
    private readonly Dictionary<int, byte[]> uploaded = new();
    private PlayerHeads? heads;
    private Color[] pixels = Array.Empty<Color>();
    private Tracked? sent;
    private bool introduced, wasOpen;
    private int ticks, turn;
    private string? lastMarks;

    /// <summary>自己正在追踪的，由悬浮窗得出。</summary>
    internal static Tracked? Tracking { get; set; }

    public override void Load()
    {
        if (Main.dedServ) return;
        var made = heads = new PlayerHeads();
        Main.QueueMainThreadAction(() => Main.ContentThatNeedsRenderTargets.Add(made));
    }

    public override void Unload()
    {
        if (heads is not { } old) return;
        heads = null;
        Main.QueueMainThreadAction(() =>
        {
            Main.ContentThatNeedsRenderTargets.Remove(old);
            old.Dispose();
        });
    }

    public override void OnWorldUnload()
    {
        Array.Clear(targets);
        Tracking = null;
        introduced = false;
    }

    internal static void EnterWorld() => Instance.introduced = false;

    internal static void Leave(int who) => Instance.targets[who] = null;

    /// <summary>和游戏地图一样：开着 PvP 时只看得到同队的人。</summary>
    internal static IEnumerable<(Player Player, Tracked? Target)> Friends()
    {
        if (Main.netMode != NetmodeID.MultiplayerClient) yield break;
        var me = Main.LocalPlayer;
        for (int i = 0; i < Main.maxPlayers; i++)
        {
            var player = Main.player[i];
            if (i == Main.myPlayer || player is not { active: true }) continue;
            bool team = me.team != 0 && me.team == player.team;
            if (!team && (me.hostile || player.hostile)) continue;
            yield return (player, Instance.targets[i]);
        }
    }

    /// <summary>在悬浮窗上画头像，还没准备好时返回假。</summary>
    internal static bool DrawHead(Player player, Vector2 center, float scale)
    {
        if (Instance.heads?.Get(player) is not { IsDisposed: false } head) return false;
        Main.spriteBatch.Draw(head, center, null, Color.White, 0f, new Vector2(head.Width, head.Height) / 2f, scale, SpriteEffects.None, 0f);
        return true;
    }

    // 暂停时也在走
    public override void UpdateUI(GameTime gameTime)
    {
        if (Main.dedServ || Main.gameMenu) return;
        ticks++;
        if (Main.netMode == NetmodeID.MultiplayerClient && ticks % 60 == 0 && (!introduced || sent != Tracking))
        {
            introduced = true;
            SendTarget(Main.myPlayer, sent = Tracking);
        }

        bool open = AkashicBridge.IsOpen;
        if (open && !wasOpen || ticks % 600 == 0)
        {
            uploaded.Clear();
            lastMarks = null;
        }
        wasOpen = open;
        if (!open) return;
        UploadHead();
        if (ticks % 30 == 0 || lastMarks == null) PushMarks();
    }

    private void PushMarks()
    {
        Upload(Bed, TextureAssets.SpawnBed.Value);
        Upload(WorldSpawn, TextureAssets.SpawnPoint.Value);
        var me = Main.LocalPlayer;
        string marks = JsonSerializer.Serialize(new
        {
            type = "map_marks",
            worldId = Main.worldID,
            me = Main.myPlayer,
            bed = me.SpawnX >= 0 ? new[] { me.SpawnX, me.SpawnY } : null,
            friends = Friends().Where(friend => !friend.Player.dead).Select(friend => new
            {
                slot = friend.Player.whoAmI,
                name = friend.Player.name,
                x = (int)(friend.Player.Center.X / 16f),
                y = (int)(friend.Player.Center.Y / 16f),
                target = friend.Target is { } target ? new { name = target.Name, x = target.At.X, y = target.At.Y } : null,
            }).ToArray(),
        });
        if (marks == lastMarks) return;
        lastMarks = marks;
        AkashicBridge.PushState(marks);
    }

    /// <summary>一次一个人：这一帧要，下一帧读。读回像素要等显卡，隔一会儿才换下一个。</summary>
    private void UploadHead()
    {
        if (ticks % 15 > 3) return;
        var people = Friends().Select(friend => friend.Player).Prepend(Main.LocalPlayer).ToArray();
        var player = people[turn % people.Length];
        if (heads?.Get(player) is not { IsDisposed: false } head) return;
        if (ticks % 15 != 3) return;
        turn++;
        if (Upload(player.whoAmI, head)) lastMarks = null;
    }

    /// <summary>变了才送，返回有没有送。</summary>
    private bool Upload(int slot, Texture2D picture)
    {
        int size = picture.Width * picture.Height;
        // 床的图不会变
        if (slot >= Bed && uploaded.ContainsKey(slot)) return false;
        if (pixels.Length != size) pixels = new Color[size];
        picture.GetData(pixels);
        var bytes = MemoryMarshal.AsBytes(pixels.AsSpan());
        if (uploaded.TryGetValue(slot, out var old) && bytes.SequenceEqual(old)) return false;
        byte[] copy = uploaded[slot] = bytes.ToArray();
        AkashicNative.UploadSpriteRgba(FirstIcon - slot, copy, (nuint)copy.Length, (uint)picture.Width, (uint)picture.Height);
        return true;
    }

    private static void SendTarget(int who, Tracked? target, int to = -1, int except = -1)
    {
        var packet = AkashicOreNetSync.Packet(Message.Target);
        packet.Write((byte)who);
        packet.Write(target != null);
        if (target is { } at)
        {
            packet.Write(at.Name);
            packet.Write(at.At.X);
            packet.Write(at.At.Y);
        }
        packet.Send(to, except);
    }

    /// <summary>新来的人要知道大家已经在追踪什么。</summary>
    internal static void SendAll(int to)
    {
        var all = Instance.targets;
        for (int i = 0; i < all.Length; i++)
            if (i != to && all[i] != null) SendTarget(i, all[i], to);
    }

    internal static void Receive(BinaryReader reader, int from)
    {
        int who = reader.ReadByte();
        Tracked? target = null;
        if (reader.ReadBoolean())
        {
            string name = reader.ReadString();
            target = new(name.Length > 40 ? name[..40] : name, new Point(reader.ReadInt32(), reader.ReadInt32()));
        }
        // 只能替自己说话
        if (Main.dedServ) who = from;
        if (who >= Main.maxPlayers) return;
        Instance.targets[who] = target;
        if (Main.dedServ) SendTarget(who, target, except: from);
    }
}
