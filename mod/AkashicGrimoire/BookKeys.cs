#nullable enable

namespace AkashicGrimoire;

/// <summary>
/// 一次按键只算一次。游戏在有输入框时会清空所有按键绑定，它自己的键盘状态又比实际晚一帧，
/// 所以书开着时看实际按键，并且要等两边都松开，才算这次按键结束。
/// 实际按键松开后又按下的，总是新的一次，哪怕游戏那边还没看到上一次松开。
/// </summary>
internal struct KeyPress
{
    private bool _down, _held, _used;

    /// <summary>这次按键已经被用掉，还没松开。</summary>
    public readonly bool Used => _used;

    /// <param name="down">实际按键按着。</param>
    /// <param name="seen">游戏记录的按键按着，比实际晚一帧。</param>
    /// <param name="bound">游戏认定绑定的按键刚按下；有别的输入框时不会触发。</param>
    /// <param name="open">书开着。</param>
    public bool Take(bool down, bool seen, bool bound, bool open)
    {
        bool held = down || seen, again = down && !_down;
        bool started = again || (held && !_held);
        _down = down;
        _held = held;
        if (again) _used = false;
        if (!held && !bound)
        {
            _used = false;
            return false;
        }
        if (_used || !(bound || (open && started))) return false;
        return _used = true;
    }
}
