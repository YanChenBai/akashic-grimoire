"""Script errors, slow frames and frame times must reach the log of the game.

Run like verify_map.py.
"""
import ctypes as c

from verify_map import TABS, click, dll, pkb, push, root, tick


def text(function):
    buf = c.create_string_buffer(4096)
    size = function(buf, len(buf))
    return buf.raw[:size].decode("utf8")


def lines():
    return list(iter(lambda: text(dll.akashic_grimoire_take_log), ""))


if __name__ == "__main__":
    for function in (dll.akashic_grimoire_take_log, dll.akashic_grimoire_take_stats):
        function.argtypes, function.restype = [c.c_char_p, c.c_size_t], c.c_size_t
    assert dll.akashic_grimoire_init(root, len(root), pkb, len(pkb)) == 0
    try:
        tick(60)
        start = lines()
        assert any(line.startswith("I引擎启动") for line in start), start
        assert not any(line[0] == "E" for line in start), start
        text(dll.akashic_grimoire_take_stats)
        click(*TABS["flows"])
        tick(30)
        stats = text(dll.akashic_grimoire_take_stats)
        assert "flows" in stats, stats
        small = c.create_string_buffer(5)
        tick(1)
        assert dll.akashic_grimoire_take_stats(small, 5) <= 5
        lines()
        # Not a list, so the page script throws.
        push({"type": "craftable", "items": 5})
        tick(20)
        after = lines()
        assert after[0][0] == "E" and "at " in after[0], after
        assert len(after) <= 3, "One failure must not flood the log"
        print(stats)
        print("\n".join(after))
    finally:
        dll.akashic_grimoire_shutdown()
