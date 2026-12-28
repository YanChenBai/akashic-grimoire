#nullable enable

namespace AkashicGrimoire;

/// <summary>
/// 一次按键只算一次。游戏在有输入框时会清空所有按键绑定，它自己的键盘状态又比实际晚一帧，
/// 所以书开着时看实际按键，并且要等两边都松开，才算这次按键结束。
/// </summary>
internal struct KeyPress
{
    private bool _held, _used;

    /// <summary>这次按键已经被用掉，还没松开。</summary>
    public readonly bool Used => _used;

    /// <param name="held">实际按键或游戏记录的按键，任意一个还按着。</param>
    /// <param name="bound">游戏认定绑定的按键刚按下；有别的输入框时不会触发。</param>
    /// <param name="open">书开着。</param>
    public bool Take(bool held, bool bound, bool open)
    {
        bool started = held && !_held;
        _held = held;
        if (!held && !bound)
        {
            _used = false;
            return false;
        }
        if (_used || !(bound || (open && started))) return false;
        return _used = true;
    }
}
