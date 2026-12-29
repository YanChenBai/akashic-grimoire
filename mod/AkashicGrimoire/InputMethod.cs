#nullable enable
using ReLogic.Localization.IME;
using ReLogic.OS;
using Terraria;

namespace AkashicGrimoire;

/// <summary>
/// 输入法只在真正打字时接着键盘。不打字时它若还接着，按下的 WASD 会变成看不见的拼音，
/// Esc 和快捷键也先被它吃掉，看起来就像整个键盘失灵。
/// </summary>
internal static class InputMethod
{
    private const int CheckEvery = 60;
    private static int _untilCheck;
    private static bool _focused = true, _ours;

    /// <summary>
    /// 每次更新调一次。游戏窗口每回得到焦点，SDL 都会把输入法重新接上，而游戏以为它一直断着，不会再去断开。
    /// 一闪而过的焦点变化这里看不到，所以隔一会儿也断一次。
    /// </summary>
    public static void Update()
    {
        var ime = Platform.Get<IImeService>();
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

    /// <summary>书开着时由书决定：光标在输入框里才接上。</summary>
    public static void FollowBook(bool typing)
    {
        _ours = true;
        // 让游戏先记成接上，否则它稍后画聊天栏时又会去接
        Main.instance.HandleIME();
        var ime = Platform.Get<IImeService>();
        if (typing) ime.Enable();
        else ime.Disable();
    }
}
