#nullable enable
using ReLogic.Localization.IME;
using System;
using System.Runtime.InteropServices;
using Microsoft.Xna.Framework.Input;
using ReLogic.OS;
using Terraria;
using Terraria.GameInput;

namespace AkashicGrimoire;

/// <summary>
/// 输入法只在真正打字时接着键盘。不打字时它若还接着，按下的 WASD 会变成看不见的拼音，
/// Esc 和快捷键也先被它吃掉，看起来就像整个键盘失灵。
/// </summary>
internal static class InputMethod
{
    private const int CheckEvery = 60;
    private static int _untilCheck;
    private const int ReconnectFrames = 5;
    private static readonly Keys[] Watched = { Keys.W, Keys.A, Keys.S, Keys.D, Keys.Space, Keys.Escape, Keys.F6 };
    private static bool _focused = true, _ours;
    private static LostKeys _lost, _ignored;
    private static int _reconnect;

    /// <summary>
    /// 每次更新调一次。有玩家切回窗口后偶尔动不了、Esc 也没用，开关一次书就好。开关书会让输入法接上再断开，
    /// 所以这里在切回窗口时和平时隔一会儿就断一次。谁把它接上的还没查实，下面另外盯着按键有没有真的收到。
    /// </summary>
    public static void Update(KeyboardState keyboard)
    {
        var ime = Platform.Get<IImeService>();
        if (Watch(ime, keyboard)) return;
        if (_ours && !AkashicBridge.IsOpen)
        {
            // 交还给游戏：先恢复成它以为的样子，再由它按有没有人打字来决定
            _ours = false;
            ime.Enable();
            Main.instance.HandleIME();
        }

        bool returned = Main.hasFocus && !_focused;
        _focused = Main.hasFocus;
        if (!returned && --_untilCheck > 0) return;
        _untilCheck = CheckEvery;
        if (!_focused || ime.IsEnabled) return;
        // 它记着已经断开时，单独断开什么也不做
        ime.Enable();
        ime.Disable();
    }

    /// <summary>键按着却收不到时，照开关书的样子把输入法接上几帧再断开。返回真表示正在处理。</summary>
    private static bool Watch(IImeService ime, KeyboardState keyboard)
    {
        if (_reconnect > 0)
        {
            if (--_reconnect == 0) ime.Disable();
            return true;
        }
        if (!OperatingSystem.IsWindows() || !Main.hasFocus || Main.gameMenu) return false;

        // 收到了键盘状态，但游戏没有当成操作：是别的东西挡住的，记下来好查
        bool moving = keyboard.IsKeyDown(Keys.A) ^ keyboard.IsKeyDown(Keys.D);
        bool writing = AkashicBridge.IsOpen || Main.drawingPlayerChat || Main.editSign || Main.editChest || Main.CurrentInputTextTakerOverride != null;
        if (_ignored.Take(moving && !writing, PlayerInput.Triggers.Current.KeyStatus.ContainsValue(true)))
            AkashicLog.Warn($"游戏收到按键却没有反应：{State(ime)}");

        // 正在打字时，按键归输入法是对的
        if (ime.IsEnabled) return false;
        bool pressed = Array.Exists(Watched, key => GetAsyncKeyState((int)key) < 0);
        bool arrived = keyboard.GetPressedKeys().Length > 0;
        if (_lost.Take(pressed, arrived))
        {
            AkashicLog.Warn($"按键没有到游戏，重置输入法：{State(ime)}");
            ime.Enable();
            _reconnect = ReconnectFrames;
            return true;
        }
        return false;
    }

    private static string State(IImeService ime) => $"书开着={AkashicBridge.IsOpen} 输入法接着={ime.IsEnabled} 正在拼={ime.CompositionString} "
        + $"聊天={Main.drawingPlayerChat} 告示牌={Main.editSign} 箱子改名={Main.editChest} 屏蔽输入={Main.blockInput} "
        + $"屏蔽键={Main.blockKey} 其他界面={Main.InGameUI.IsVisible} 输入框={Main.CurrentInputTextTakerOverride?.GetType().FullName}";

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int key);

    /// <summary>书开着时由书决定：光标在输入框里才接上。</summary>
    public static void FollowBook(bool typing)
    {
        _ours = true;
        if (_reconnect > 0) return;
        // 让游戏先记成接上，否则它稍后画聊天栏时又会去接
        Main.instance.HandleIME();
        var ime = Platform.Get<IImeService>();
        if (typing) ime.Enable();
        else ime.Disable();
    }
}
