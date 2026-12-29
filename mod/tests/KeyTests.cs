using System;
using AkashicGrimoire;

static class KeyTests
{
    public static void Run(Action<bool, string> check)
    {
        // 按 Main.DoUpdate_HandleInput 的顺序模拟：绑定用上一帧的键盘状态，有输入框时绑定失效
        bool open = false, last = false, before = false, writing = false;
        KeyPress key = default;
        int presses = 0;
        void Frame(bool down, bool otherInput = false)
        {
            bool bound = !(writing || otherInput) && last && !before;
            if (key.Take(down, last, bound, open)) { open = !open; presses++; }
            writing = open;
            (before, last) = (last, down);
        }
        void Hold(int frames, bool otherInput = false)
        {
            for (int i = 0; i < frames; i++) Frame(true, otherInput);
            for (int i = 0; i < 3; i++) Frame(false, otherInput);
        }

        bool toggles = true;
        foreach (int frames in new[] { 1, 2, 3, 20 })
            for (int i = 0; i < 4; i++)
            {
                bool expected = !open;
                Hold(frames);
                toggles &= open == expected;
            }
        check(toggles && presses == 16, "the book key opens and closes, once per press");
        Hold(5, otherInput: true);
        check(!open, "the book key is ignored while typing elsewhere");

        // Esc 关书后，同一次按键不能再交给游戏
        KeyPress escape = default;
        bool book = true, leaked = false;
        last = false;
        foreach (bool down in new[] { true, true, true, false, false, false })
        {
            if (escape.Take(down, last, false, book)) book = false;
            bool game = last;
            leaked |= game && !escape.Used;
            last = down;
        }
        check(!book && !leaked && !escape.Used, "Esc closes the book without reaching the inventory");

        // 掉帧时连按两次：中间只有一帧是松开的，第二次仍要交给游戏
        escape = default;
        (book, last) = (true, false);
        bool passed = false;
        foreach (bool down in new[] { true, false, true, true, false, false })
        {
            if (escape.Take(down, last, false, book)) book = false;
            passed |= last && !escape.Used;
            last = down;
        }
        check(!book && passed, "a second Esc right after closing the book reaches the game");
        escape = default;
        check(!escape.Take(true, false, false, false) && !escape.Used, "the next Esc belongs to the game");

        // 每秒 60 帧按住 1 秒：先一次，停 0.4 秒后每 0.035 秒左右一次
        KeyRepeat repeat = default;
        int Held(int key, int frames, bool was = false)
        {
            int count = 0;
            for (int i = 0; i < frames; i++)
                if (repeat.Take(key, true, was || i > 0, i / 60.0)) count++;
            repeat.Take(key, false, true, frames / 60.0);
            return count;
        }
        check(Held(8, 20) == 1, "a short press deletes once");
        check(Held(8, 60) is > 10 and < 20, "holding a key repeats it");
        check(Held(8, 60, was: true) == 0, "a key held before the book opened does nothing");

        LostKeys lost = default;
        int Lost(int frames, bool pressed, bool arrived)
        {
            int count = 0;
            for (int i = 0; i < frames; i++)
                if (lost.Take(pressed, arrived)) count++;
            return count;
        }
        check(Lost(600, true, true) == 0 && Lost(600, false, false) == 0, "working keys are left alone");
        check(Lost(3, true, false) == 0 && Lost(1, true, true) == 0, "a key that arrives a few frames late is not lost");
        check(Lost(12, true, false) == 1, "a key that never arrives is noticed within a fifth of a second");
        check(Lost(60, true, false) == 0, "the repair gets time to work");
        check(Lost(120, true, false) == 1, "it is tried again if the keys stay lost");
    }
}
