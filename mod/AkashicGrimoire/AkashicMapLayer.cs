#nullable enable
using System;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Graphics;
using Terraria;
using Terraria.DataStructures;
using Terraria.GameContent;
using Terraria.Map;
using Terraria.ModLoader;
using Terraria.UI;

namespace AkashicGrimoire;

/// <summary>
/// 把追踪的目标标在游戏自己的地图上：小地图、叠加地图和全屏地图都经过这里。
/// 位置跟着地图的缩放，标记大小和晶塔、出生点一样用 DrawScale。
/// </summary>
public sealed class AkashicMapLayer : ModMapLayer
{
    private Texture2D? own, friend, arrow;

    public override void Unload()
    {
        var made = new[] { own, friend, arrow };
        own = friend = arrow = null;
        if (!Main.dedServ) Main.QueueMainThreadAction(() => { foreach (var texture in made) texture?.Dispose(); });
    }

    public override void Draw(ref MapOverlayDrawContext context, ref string text)
    {
        foreach (var (player, tracked) in AkashicMapMarks.Friends())
            // 好友追踪的只标出来，不连线
            if (tracked is { } goal && Mark(ref context, Texture(ref friend, MapMark.Diamond, MapMark.Friend, MapMark.FriendSize), Middle(goal.At)))
                text = $"{player.name} 已追踪 {goal.Name}";
        if (AkashicMapMarks.Tracking is { } mine && DrawRoute(ref context, Middle(mine.At))) text = $"已追踪 {mine.Name}";
    }

    /// <summary>从自己连到目标；目标在图外时，在边上用箭头指过去。返回鼠标是不是指着它。</summary>
    private bool DrawRoute(ref MapOverlayDrawContext context, Vector2 target)
    {
        float scale = context.DrawScale;
        // 只有小地图有裁剪范围，另外两种铺满屏幕
        var view = context.ClippingRectangle ?? Main.spriteBatch.GraphicsDevice.Viewport.Bounds;
        int margin = (int)(MapMark.OwnSize * scale / 2 + 2);
        view.Inflate(-margin, -margin);
        if (MapRoute.Through(Screen(context, Main.LocalPlayer.Center / 16f), Screen(context, target), view) is not { } route) return false;

        int dot = Math.Max(2, (int)MathF.Round(4 * scale));
        foreach (var at in route.Dots(3 * dot, 18 * scale, 22 * scale))
        {
            var area = new Rectangle((int)at.X - dot / 2, (int)at.Y - dot / 2, dot, dot);
            Fill(new Rectangle(area.X - 1, area.Y - 1, dot + 2, dot + 2), MapMark.Outline * .7f);
            Fill(area, MapMark.Own);
        }
        if (route.Reaches) return Mark(ref context, Texture(ref own, MapMark.Diamond, MapMark.Own, MapMark.OwnSize), target);

        var tip = route.At(route.End);
        Main.spriteBatch.Draw(Texture(ref arrow, MapMark.Arrow, MapMark.Own, MapMark.OwnSize), tip, null, Color.White, route.Angle,
            new Vector2(MapMark.OwnSize / 2f), scale, SpriteEffects.None, 0f);
        return Vector2.Distance(tip, Main.MouseScreen) <= MapMark.OwnSize * scale / 2;
    }

    private static bool Mark(ref MapOverlayDrawContext context, Texture2D texture, Vector2 tile) =>
        context.Draw(texture, tile, Color.White, new SpriteFrame(1, 1), 1f, 1.25f, Alignment.Center).IsMouseOver;

    /// <summary>与 MapOverlayDrawContext.Draw 相同的换算。</summary>
    private static Vector2 Screen(in MapOverlayDrawContext context, Vector2 tile) =>
        (tile - context.MapPosition) * context.MapScale + context.MapOffset;

    private static Vector2 Middle(Point tile) => new(tile.X + .5f, tile.Y + .5f);

    private static void Fill(Rectangle area, Color color) =>
        Main.spriteBatch.Draw(TextureAssets.MagicPixel.Value, area, new Rectangle(0, 0, 1, 1), color);

    private static Texture2D Texture(ref Texture2D? kept, Func<Color, int, Color[]> paint, Color color, int size)
    {
        if (kept is { IsDisposed: false }) return kept;
        kept = new Texture2D(Main.instance.GraphicsDevice, size, size);
        kept.SetData(paint(color, size));
        return kept;
    }
}
