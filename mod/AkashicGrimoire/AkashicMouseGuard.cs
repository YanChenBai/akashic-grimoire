#nullable enable
using Microsoft.Xna.Framework;
using Terraria;
using Terraria.GameInput;

namespace AkashicGrimoire;

// The book draws last, but Terraria and other mods hit-test their UI earlier in the
// update and draw passes. While the book owns the cursor, they see it off screen.
public partial class AkashicOverlaySystem
{
    private const int OffScreen = -100;
    private Rectangle _bookBounds;
    private int _bookVisibleTicks;
    private bool _bookCapturesMouse;
    private bool _bookPressed;
    private bool _prevBookMouseDown;

    private void UpdateMouseCapture()
    {
        bool down = PlayerInput.MouseInfo.LeftButton == Microsoft.Xna.Framework.Input.ButtonState.Pressed;
        // The fullscreen map and settings skip our layer, so the capture must expire there.
        bool visible = !Main.gameMenu && _bookVisibleTicks > 0;
        if (visible) _bookVisibleTicks--;
        bool over = visible && _bookBounds.Contains(PlayerInput.MouseX, PlayerInput.MouseY);
        if (!down) _bookPressed = false;
        else if (!_prevBookMouseDown) _bookPressed = over;
        _prevBookMouseDown = down;

        _bookCapturesMouse = over || (visible && _bookPressed);
        if (!_bookCapturesMouse) return;
        Main.LocalPlayer.mouseInterface = true;
        HideMouse();
    }

    private static void HideMouse() => MoveMouse(OffScreen, OffScreen);

    private void RevealMouse()
    {
        if (_bookCapturesMouse) MoveMouse(PlayerInput.MouseX, PlayerInput.MouseY);
    }

    // Terraria restores Main.mouseX from this cache every time it switches zoom.
    private static void MoveMouse(int x, int y)
    {
        Main.mouseX = x;
        Main.mouseY = y;
        PlayerInput.CacheMousePositionForZoom();
    }
}
