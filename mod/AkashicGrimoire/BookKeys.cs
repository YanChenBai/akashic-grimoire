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

/// <summary>按住编辑键时的连续触发：先停一下，再快速重复。只有最后按下的那个键会重复。</summary>
internal struct KeyRepeat
{
    private const double Delay = 0.4, Interval = 0.035;
    private int _key;
    private double _next;

    /// <param name="was">上一帧就按着。</param>
    /// <param name="now">秒。</param>
    public bool Take(int key, bool down, bool was, double now)
    {
        if (!down)
        {
            if (_key == key) _key = 0;
            return false;
        }
        if (!was)
        {
            (_key, _next) = (key, now + Delay);
            return true;
        }
        if (_key != key || now < _next) return false;
        _next = now + Interval;
        return true;
    }
}

/// <summary>键盘实际按着、游戏却一直收不到，持续一小会儿就算按键被别处吃掉了。</summary>
internal struct LostKeys
{
    /// <summary>按下到游戏收到本来就差一两帧。</summary>
    private const int Patience = 12;
    /// <summary>处理过一次后隔这么久才再报，免得有的键本来就对不上时一直折腾。</summary>
    private const int Rest = 120;
    private int _missing, _rest;

    /// <param name="pressed">有键实际按着。</param>
    /// <param name="arrived">游戏收到了任何一个按键。</param>
    public bool Take(bool pressed, bool arrived)
    {
        if (_rest > 0) _rest--;
        _missing = pressed && !arrived ? _missing + 1 : 0;
        if (_missing < Patience || _rest > 0) return false;
        _missing = 0;
        _rest = Rest;
        return true;
    }
}
