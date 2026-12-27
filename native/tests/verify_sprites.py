"""Exercise the game texture bridge without relying on exported icons."""
import ctypes as c
import re
from pathlib import Path

from verify_map import click, dll, frame, mouse, pkb, root, tick

poll = dll.akashic_grimoire_poll_sprite_request
upload = dll.akashic_grimoire_upload_sprite_rgba
upload.argtypes = [c.c_int, c.c_char_p, c.c_size_t, c.c_uint, c.c_uint]
upload.restype = None
pixels = bytes([255, 17, 34, 255]) * 16 * 16


def settle():
    keys = set()
    idle = 0
    for _ in range(60):
        tick(1)
        idle += 1
        for _ in range(4):
            key = poll()
            if not key:
                break
            idle = 0
            assert key not in keys, ("duplicate", key)
            keys.add(key)
            upload(key, pixels, len(pixels), 16, 16)
        if idle >= 4:
            return keys
    raise AssertionError("sprite queue did not settle")


def scroll(delta):
    mouse(165, 210)
    dll.akashic_grimoire_wheel(c.c_float(delta))
    tick(6)


def verify():
    # Negative request keys use the position in the shared Boss flowchart.
    source = Path("mod/AkashicGrimoire/AkashicDataExporter.cs").read_text(encoding="utf8")
    bosses = re.findall(r'\("([a-z_]+)", (?:NPCID\.|0,)', source)
    bridge = Path("ui/bridge.ts").read_text(encoding="utf8")
    entries = re.findall(r'^          id: "([a-z_]+)"', bridge, re.MULTILINE)
    assert bosses == entries and len(bosses) == 22
    tick(15)
    # A tab switch must replace outstanding requests before the game reads them.
    click(235, 30)
    heads = settle()
    assert 0 < len(heads) < len(bosses) and all(k < 0 for k in heads)
    click(120, 30)
    initial = settle()
    assert 1 in initial and 0 < len(initial) < 80
    assert frame("sprite-bridge").getpixel((206, 244))[:3] == (255, 17, 34)
    click(235, 30)
    assert not settle()
    click(120, 30)
    assert not settle()
    seen = initial.copy()
    for _ in range(24):
        scroll(610)
        seen.update(settle())
    assert len(seen) > 384, len(seen)
    scroll(-20000)
    returned = settle()
    assert returned & initial, "expected evicted icons to be requested again"
    assert 4956 not in returned, "the permanently visible detail icon was evicted"
    print(f"items {len(initial)}, bosses {len(heads)}, unique {len(seen)}, reloaded {len(returned)}")


if __name__ == "__main__":
    assert dll.akashic_grimoire_init(root, len(root), pkb, len(pkb)) == 0
    try:
        verify()
    finally:
        dll.akashic_grimoire_shutdown()
