"""Exercise the game texture bridge without relying on exported icons."""
import ctypes as c
import json
import re
import subprocess
from pathlib import Path

from verify_map import TABS, click, dll, frame, mouse, pkb, push, root, tick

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


GOALS = [{"id": f"Vanilla:{kind}", "itemType": kind, "name": name, "active": kind == 1, "quantity": 1,
          "materials": [{"id": "Vanilla:22", "itemType": 22, "name": "铁锭", "count": 12},
                        {"id": "Vanilla:9", "itemType": 9, "name": "木材", "count": 4}]}
         for kind, name in [(1, "铁镐"), (4, "铁阔剑")]]
# The columns of icons in the list, the materials and the open step.
GOAL_ICONS = [(186, 170, 266, 430), (720, 450, 764, 700), (846, 660, 914, 800)]


def verify_amount():
    """Changing the amount only changes numbers: no icon may go away, not even for a frame."""
    push({"type": "crafting_stock", "counts": {"9": 1}})
    click(*TABS["tracker"])
    settle()
    before = frame("tracker")
    for _ in range(3):
        mouse(522, 155, True)
        tick(1)
        mouse(522, 155)
        for _ in range(6):
            tick(1)
            now = frame()
            for area in GOAL_ICONS:
                assert now.crop(area).tobytes() == before.crop(area).tobytes(), ("icons were rebuilt", area)
    after = frame("tracker-amount")
    numbers = (892, 280, 1004, 340)
    assert after.crop(numbers).tobytes() != before.crop(numbers).tobytes(), "the amount did not change"
    assert not settle()


def verify():
    # Negative request keys are positions in these lists, so both sides need the same order.
    source = Path("mod/AkashicGrimoire/AkashicPortraits.cs").read_text(encoding="utf8")
    tables = [re.findall(r'\("([^"]+)", (?:new|")', part) for part in source.split(" TownNpcs =")]
    script = ('import {ALL_BOSSES} from "./ui/data/bosses.ts"; import {TOWN_NPCS} from "./ui/data/npcs.ts";'
              "console.log(JSON.stringify([ALL_BOSSES.map(b => b.id), TOWN_NPCS.map(n => n.name)]))")
    shown = json.loads(subprocess.run(["bun", "-e", script], capture_output=True, check=True).stdout)
    assert tables == shown, "The portrait order differs between C# and the UI"
    bosses = shown[0]
    tick(15)
    # A tab switch must replace outstanding requests before the game reads them.
    click(*TABS["flows"])
    heads = {key for key in settle() if key < 0}
    assert 0 < len(heads) < len(bosses) and min(heads) >= -2 * len(bosses)
    click(*TABS["catalog"])
    initial = settle()
    assert 1 in initial and 0 < len(initial) < 80
    assert frame("sprite-bridge").getpixel((212, 280))[:3] == (255, 17, 34)
    click(*TABS["flows"])
    assert not settle()
    click(*TABS["catalog"])
    assert not settle()
    seen = initial.copy()
    for _ in range(40):
        scroll(610)
        seen.update(settle())
    assert len(seen) > 384, len(seen)
    scroll(-40000)
    returned = settle()
    assert returned & initial, "expected evicted icons to be requested again"
    assert 4956 not in returned, "the permanently visible detail icon was evicted"
    verify_amount()
    print(f"items {len(initial)}, bosses {len(heads)}, unique {len(seen)}, reloaded {len(returned)}")


if __name__ == "__main__":
    goals = Path(root.decode()) / "data/tracked_goals.json"
    kept = goals.read_bytes() if goals.exists() else None
    goals.write_text(json.dumps(GOALS), encoding="utf8")
    try:
        assert dll.akashic_grimoire_init(root, len(root), pkb, len(pkb)) == 0
        verify()
    finally:
        dll.akashic_grimoire_shutdown()
        if kept is None:
            goals.unlink(missing_ok=True)
        else:
            goals.write_bytes(kept)
