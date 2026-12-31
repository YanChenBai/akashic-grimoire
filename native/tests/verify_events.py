"""What the game sends while the book is open: stock, NPC lookups, world changes and mined ore.

Run like verify_map.py. No sprites are uploaded, so frames only differ by what an event changed.
"""
import base64
import ctypes
import json
import os
import tempfile
import time
from pathlib import Path

from PIL import ImageChops

from verify_map import TABS, click, dll, frame, mouse, pkb, push, root, same, tick

TABS["npcs"] = (601, 31)
TABS["events"] = (751, 31)
PAGE = (154, 120, 2008, 1390)
PLATE = (740, 220, 2008, 350)
MAP = (610, 470, 2000, 900)


def tab_is(image, name):
    """The open tab stands taller than the painted ones, in parchment color."""
    r, g, b = image.getpixel((2 * TABS[name][0], 32))[:3]
    return r > 200 and g > 190 and b > 150


def pack(runs):
    out, at = bytearray(), 0
    for start, length in runs:
        for value in (start - at, length):
            while value > 127:
                out.append(value & 127 | 128)
                value >>= 7
            out.append(value)
        at = start + length
    return base64.b64encode(out).decode()


def slowest(count=6):
    worst = 0
    for _ in range(count):
        start = time.perf_counter()
        tick(1)
        worst = max(worst, time.perf_counter() - start)
    return worst * 1000


def verify_saves(world):
    """Goals belong to one character in one world, events to the world; both survive leaving it."""
    data = Path(root.decode()) / "data"
    names = {who: f"saves/goals-test{who}" for who in "ab"}
    records = "saves/records-test"
    files = [data / f"{name}.json" for name in (*names.values(), records)]
    try:
        files[0].parent.mkdir(exist_ok=True)
        files[0].write_text(json.dumps(sample_goals(), ensure_ascii=False), encoding="utf8")

        def join(who, kills=()):
            push({"type": "state", "worldId": world, "enabledMods": [], "defeatedBosses": ["eye_of_cthulhu"], "presentTownNpcs": [],
                  "saves": {"goals": names[who], "records": records}, "bossKills": list(kills)})
            tick(40)

        click(*TABS["tracker"])
        join("a")
        own = frame("saves-a")
        join("b")
        assert not same(own, frame("saves-b"), PAGE), "Another character must not see these goals"
        join("a", [{"boss": "eye_of_cthulhu", "part": None, "time": "20:15", "day": "01/02"}])
        assert same(own, frame(), PAGE), "The goals must come back"
        assert json.loads(files[2].read_text(encoding="utf8"))["events"][0]["day"] == "01/02"
        click(*TABS["events"])
        told = frame("saves-events")
        state(world)
        tick(12)
        assert not same(told, frame(), PAGE)
        join("b")
        assert same(told, frame(), PAGE), "The events of a world must come back"
    finally:
        for file in files:
            file.unlink(missing_ok=True)
    state(world)


def verify_place(world):
    """A trip belongs to one character in one world, and the tracker can end it while the book is closed."""
    names = {who: f"saves/place-test{who}" for who in "ab"}
    files = {who: Path(root.decode()) / "data" / f"{name}.json" for who, name in names.items()}

    def join(who, ended=0):
        push({"type": "state", "worldId": world, "enabledMods": [], "defeatedBosses": [], "presentTownNpcs": [],
              "saves": {"goals": "tracked_goals", "place": names[who], "records": ""}, "placeEnded": ended})
        tick(12)

    try:
        join("a")
        click(*TABS["ores"])
        click(345, 79)
        click(950, 137)
        tick(12)
        trip = json.loads(files["a"].read_text(encoding="utf8"))
        assert trip["worldId"] == world and trip["kind"] == "biomes" and trip["x"] > 0 and trip["y"] > 0, trip
        click(*TABS["tracker"])
        tick(12)
        going = frame("place")
        join("b")
        without = frame("place-none")
        assert not same(going, without, PAGE), "Another character is not on this trip"
        assert not files["b"].exists()
        join("a")
        assert same(going, frame(), PAGE), "The trip must come back"
        join("a", ended=1)
        assert same(without, frame(), PAGE), "The tracker ended the trip"
    finally:
        for file in files.values():
            file.unlink(missing_ok=True)
    click(*TABS["ores"])
    click(120, 79)
    state(world)


def verify_friends(world):
    """Other players show up on the map, and moving them changes nothing else on the page."""
    def marks(friends, bed=None):
        push({"type": "map_marks", "worldId": world["worldId"], "me": 0, "bed": bed, "friends": friends})
        tick(6)

    width, height = world["maxTilesX"], world["maxTilesY"]
    friend = {"slot": 5, "name": "小明", "x": width // 3, "y": height // 2, "target": {"name": "钻石", "x": width // 4, "y": height * 2 // 3}}
    click(*TABS["ores"])
    mouse(700, 740)
    tick(6)
    alone = frame("friends-none")
    marks([friend])
    together = frame("friends")
    assert not same(alone, together, MAP), "The friend is missing on the map"
    below = (610, 1010, 2000, 1390)
    assert same(alone, together, below), "Friends must not touch the reader's own spots"
    marks([{**friend, "x": width // 2}])
    assert not same(together, frame(), MAP), "The friend moved"
    marks([friend], bed=[width // 5, height // 4])
    assert not same(together, frame("friends-bed"), MAP), "The bed is missing"
    marks([])
    assert same(alone, frame(), MAP)


def sample_goals():
    """A goal that has to be crafted and one that is only gathered, whatever this folder has tracked before."""
    catalog = json.loads((Path(root.decode()) / "data/catalog.json").read_text(encoding="utf8"))
    items = {item["name"]: item for item in reversed(catalog["items"])}

    def part(name, count):
        return {"id": items[name]["id"], "itemType": items[name]["type"], "name": name, "count": count}

    def goal(name, parts, active):
        return {"id": items[name]["id"], "itemType": items[name]["type"], "name": name, "materials": parts, "active": active}

    return [
        goal("黑曜石风衣", [part("丝绸", 1), part("黑曜石", 20), part("暗影鳞片", 10)], True),
        goal("钻石", [part("钻石", 50)], False),
    ]


def verify_quantity(goals):
    """The - and + of the goal on screen: a click is one step, holding keeps going until it is let go."""
    minus, plus = (426, 155), (522, 155)

    def amounts():
        listed = json.loads(goals.read_text(encoding="utf8"))
        return {goal["id"]: (goal.get("quantity"), [part["count"] for part in goal["materials"]]) for goal in listed}

    def hold(at, frames, to=None):
        """Presses for that many frames, the last ones at another place, and tells the quantity afterwards."""
        mouse(*at)
        tick(1)
        mouse(*at, True)
        tick(min(frames, 4))
        mouse(*(to or at), True)
        tick(frames - min(frames, 4))
        mouse(*(to or at))
        tick(12)
        return amounts()[chosen][0]

    old = amounts()
    click(*plus)
    changed = [key for key, value in amounts().items() if value != old[key]]
    assert len(changed) == 1, "Only the goal on screen may change"
    chosen = changed[0]
    assert hold(minus, 900) == 1, "Holding - must stop at 1"
    single = amounts()[chosen][1]
    click(*plus)
    assert amounts()[chosen][0] == 2, "A click is one step"
    assert hold(plus, 20) == 3, "So is a slow click"
    walked = hold(plus, 60)
    assert walked == 13, f"Holding must repeat, and letting go must not add one more: {walked}"
    assert all(now > before for now, before in zip(amounts()[chosen][1], single)), "The materials must follow"
    tick(60)
    assert amounts()[chosen][0] == walked, "Nothing may change after letting go"
    assert hold(plus, 60, (plus[0] + 9, plus[1])) == 23, "A shaky hand must not stop it"
    assert hold(plus, 60, (plus[0] + 60, plus[1])) == 23, "Leaving the button must stop it"
    assert hold(minus, 60) == 13
    far = hold(plus, 300)
    assert far > 1000 and far % 100 == 0, f"Holding must speed up: {far}"
    assert hold(plus, 720) == 9999, "Holding + must stop at 9999"
    click(*minus)
    assert amounts()[chosen][0] == 9998, "The click after a hold counts"
    assert hold(minus, 900) == 1
    assert amounts()[chosen][1] == single


def state(world):
    push({"type": "state", "worldId": world, "enabledMods": [], "defeatedBosses": [], "presentTownNpcs": []})
    tick(4)


def read_scan():
    tick(1)
    time.sleep(0.5)
    tick(20)


def verify_closed(goals):
    """With the book closed no frames are asked for, but the goals must follow the stock: the tracker reads them."""
    silk = next(part for part in sample_goals()[0]["materials"] if part["name"] == "丝绸")

    def silk_needed(counts, expected):
        push({"type": "crafting_stock", "counts": counts})
        # The engine notices after half a second without a frame that the book is closed
        for _ in range(40):
            time.sleep(0.1)
            goal = json.loads(goals.read_text(encoding="utf8"))[0]
            if [part["count"] for part in goal["materials"] if part["name"] == "丝绸"] == expected:
                return
        raise AssertionError(f"The goals did not follow the stock while the book was closed: {goal['materials']}")

    silk_needed({}, [])
    silk_needed({str(silk["itemType"]): 1}, [1])
    push({"type": "crafting_stock", "counts": {}})
    tick(12)


def verify_tooltip():
    """The game is told which item is on screen, and what it sends takes the place of the exported description."""
    click(*TABS["catalog"])
    push({"type": "lookup", "target": {"kind": "item", "name": "黑曜石风衣"}})
    tick(150)
    mouse(700, 740)
    tick(4)
    kind = sample_goals()[0]["itemType"]
    assert dll.akashic_grimoire_watched_item() == kind
    exported = frame("tooltip-exported")
    push({"type": "tooltip", "itemType": kind + 1, "text": "别的物品"})
    tick(12)
    assert same(exported, frame(), PAGE), "The description of another item changes nothing here"
    push({"type": "tooltip", "itemType": kind, "text": "每秒恢复 7 点生命"})
    tick(12)
    assert not same(exported, frame("tooltip-live"), PAGE), "The live description must show"
    clauses = "每秒恢复 7 点生命；移动速度提高 5%; 增加 2 点防御"
    push({"type": "tooltip", "itemType": kind, "text": clauses})
    tick(12)
    wrapped = frame("tooltip-clauses")
    push({"type": "tooltip", "itemType": kind, "text": "每秒恢复 7 点生命；\n移动速度提高 5%;\n增加 2 点防御"})
    tick(12)
    assert same(wrapped, frame(), PAGE), "Semicolons must break lines exactly once"
    click(*TABS["events"])
    assert dll.akashic_grimoire_watched_item() == 0, "Nobody looks at an item on another page"


def verify(world):
    tick(30)
    state(world["worldId"])
    mouse(700, 740)
    verify_saves(world["worldId"])
    verify_place(world["worldId"])
    verify_friends(world)
    verify_closed(Path(root.decode()) / "data/tracked_goals.json")
    click(*TABS["catalog"])
    mouse(700, 740)

    # The arrow keys move the caret: "ac", left, "b" is the same search as "abc".
    dll.akashic_grimoire_key_down.argtypes = [ctypes.c_uint32]
    click(350, 79)
    dll.akashic_grimoire_text(b"iron", 4)
    tick(40)
    whole = frame("arrow-whole").crop((160, 230, 660, 1390))
    dll.akashic_grimoire_key_down(0x141)
    dll.akashic_grimoire_key_down(8)
    dll.akashic_grimoire_text(b"irn", 3)
    tick(40)
    area = (0, 0, *whole.size)
    assert not same(whole, frame().crop((160, 230, 660, 1390)), area)
    dll.akashic_grimoire_key_down(37)
    dll.akashic_grimoire_text(b"o", 1)
    tick(40)
    assert same(whole, frame("arrow-fixed").crop((160, 230, 660, 1390)), area), "The arrow key must move the caret"
    dll.akashic_grimoire_key_down(0x141)
    dll.akashic_grimoire_key_down(8)
    tick(30)

    # Control+A selects what was typed, and one Backspace clears it all.
    dll.akashic_grimoire_key_down.argtypes = [ctypes.c_uint32]
    click(350, 79)
    dll.akashic_grimoire_text(b"xhd", 3)
    tick(30)
    typed = frame("typed")
    dll.akashic_grimoire_key_down(0x141)
    dll.akashic_grimoire_key_down(8)
    tick(30)
    cleared = frame("cleared")
    assert not same(typed, cleared, PAGE)
    dll.akashic_grimoire_key_down(8)
    tick(30)
    assert same(cleared.crop((0, 230, 660, 1390)), frame().crop((0, 230, 660, 1390)), (0, 0, 660, 1160)), "Nothing may be left after select all and delete"
    mouse(700, 740)

    # Owned materials show up next to the ingredients.
    before = frame()
    push({"type": "crafting_rules", "yields": {}, "groups": {}, "members": {}})
    push({"type": "crafting_stock", "counts": {"154": 999, "331": 999, "209": 999}})
    tick(12)
    assert not same(before, frame("stock"), PAGE), "The stock must reach the item page"

    # What the game can craft right here gets a button; a click asks for it once.
    kind = int(shown["itemType"])
    push({"type": "crafting_stock", "counts": {}})
    push({"type": "lookup", "target": {"kind": "item", "name": shown["name"]}})
    tick(150)
    mouse(700, 740)
    without = frame()
    push({"type": "craftable", "items": [kind]})
    tick(12)
    ready = frame("craftable")
    assert not same(without, ready, PLATE)
    changed = ImageChops.difference(without.crop(PLATE).convert("RGB"), ready.crop(PLATE).convert("RGB")).getbbox()
    x, y = (PLATE[0] + (changed[0] + changed[2]) / 2) / 2, (PLATE[1] + (changed[1] + changed[3]) / 2) / 2
    click(x, y)
    assert dll.akashic_grimoire_take_craft_request() == kind, "The button must ask for the item"
    assert dll.akashic_grimoire_take_craft_request() == 0, "One click crafts once"

    # Holding it crafts on and on, but only after the game answered the last one.
    def press_craft(frames, answer):
        """Holds the button and plays the game: answers each request as `answer(nth)` says."""
        asked = 0
        push({"type": "crafted", "text": "已合成"})
        for _ in range(frames):
            mouse(x, y, True)
            tick(1)
            if dll.akashic_grimoire_take_craft_request():
                asked += 1
                if text := answer(asked):
                    push({"type": "crafted", "text": text})
        mouse(x, y)
        tick(12)
        return asked, dll.akashic_grimoire_take_craft_request()

    asked, late = press_craft(120, lambda nth: "已合成：火把 ×3")
    assert 15 < asked < 40 and late == 0, f"Holding must repeat, and letting go must not craft again: {asked}"
    assert press_craft(120, lambda nth: None) == (1, 0), "Without an answer there is no next one"
    assert press_craft(120, lambda nth: "已合成" if nth < 4 else "先放下手上的东西") == (4, 0), "A full hand must stop it"
    click(x, y)
    assert dll.akashic_grimoire_take_craft_request() == kind, "The click after a hold counts"
    push({"type": "crafted", "text": "已合成"})
    push({"type": "craftable", "items": []})
    mouse(700, 740)
    tick(150)
    assert same(without, frame(), PLATE), "Without materials the button must be gray again"
    click(x, y)
    assert dll.akashic_grimoire_take_craft_request() == 0, "The gray button must do nothing"
    push({"type": "crafting_stock", "counts": {"154": 999, "331": 999, "209": 999}})
    tick(12)

    # Goals follow the recipe and the stock, whatever an older version saved.
    listed = json.loads(goals.read_text(encoding="utf8"))
    assert all(part["count"] != 7777 for goal in listed for part in goal["materials"]), "Goals must be worked out again"

    # A looked up NPC opens its own page, not an item with a similar name.
    push({"type": "lookup", "target": {"kind": "npc", "name": "向导", "town": "向导"}})
    tick(12)
    assert tab_is(frame("lookup-npc"), "npcs")
    push({"type": "lookup", "target": {"kind": "npc", "name": "Eye", "boss": "eye_of_cthulhu"}})
    tick(12)
    assert tab_is(frame("lookup-boss"), "flows")
    push({"type": "lookup", "target": {"kind": "npc", "name": "克苏鲁之脑"}})
    tick(12)
    assert tab_is(frame(), "flows")
    # An ordinary enemy opens its page, the one of its own mod when names collide.
    push({"type": "lookup", "target": {"kind": "npc", "name": "僵尸", "mod": "Vanilla"}})
    tick(12)
    vanilla = frame("lookup-monster")
    assert tab_is(vanilla, "monsters")
    push({"type": "lookup", "target": {"kind": "npc", "name": "僵尸", "mod": "CalamityMod"}})
    tick(12)
    assert not same(vanilla, frame("lookup-monster-mod"), PAGE)

    # Every kill is recorded, also of a boss that was beaten before.
    click(*TABS["events"])
    boss = {"type": "state", "worldId": world["worldId"], "enabledMods": [], "presentTownNpcs": []}
    kill = {"boss": "eye_of_cthulhu", "part": None, "time": "20:15"}
    empty = frame("kills-none")
    push({**boss, "defeatedBosses": ["eye_of_cthulhu"], "bossKills": [kill]})
    tick(12)
    first = frame("kills-first")
    assert not same(empty, first, PAGE), "The first kill must be recorded"
    push({**boss, "defeatedBosses": ["eye_of_cthulhu"]})
    tick(12)
    assert same(first, frame(), PAGE), "Progress alone is no kill"
    push({**boss, "defeatedBosses": ["eye_of_cthulhu"], "bossKills": [kill, kill]})
    tick(12)
    assert not same(first, frame("kills-again"), PAGE), "Later kills must be counted"
    push({**boss, "defeatedBosses": ["eye_of_cthulhu"], "bossKills": [{"boss": "mech_bosses", "part": "毁灭者", "time": "20:31"}]})
    tick(12)
    frame("kills-part")

    # Walking with the map open stays smooth although every compass turns.
    click(*TABS["ores"])
    worst = 0
    for step in range(12):
        push({"type": "player_pos", "x": 0.2 + step * 0.05, "y": 0.3})
        worst = max(worst, slowest())
    assert worst < 400, f"a step took {worst:.0f} ms"

    # Mined out: the ore leaves the map without a new scan file.
    ore = world["ores"][1]
    click(180, 224)
    mouse(700, 740)
    tick(10)
    full = frame("tiles-before")
    height, column = world["maxTilesY"], world["maxTilesX"] * 3 // 5
    push({"type": "ore_tiles", "worldId": world["worldId"] + 1, "ores": [{**ore, "tiles": pack([(column * height + 900, 1)])}]})
    tick(10)
    assert same(full, frame(), MAP), "Edits of another world must be ignored"
    edit = {"type": "ore_tiles", "worldId": world["worldId"], "ores": [{**ore, "tiles": pack([(column * height + 900, 1)])}]}
    push(edit)
    tick(10)
    edited = frame("tiles-after")
    assert not same(full, edited, MAP)
    # The scan is read in the background, and what comes in meanwhile belongs on top of it.
    push({"type": "ore_scan_ready"})
    push(edit)
    push({"type": "player_pos", "x": 0.2 + 11 * 0.05 + 0.001, "y": 0.3})
    push({"type": "player_pos", "x": 0.2 + 11 * 0.05, "y": 0.3})
    read_scan()
    assert same(edited, frame(), MAP), "An edit during the reading must not be lost"
    push({"type": "ore_scan_ready"})
    push({"type": "player_pos", "x": 0.2 + 11 * 0.05 + 0.001, "y": 0.3})
    push({"type": "player_pos", "x": 0.2 + 11 * 0.05, "y": 0.3})
    read_scan()
    assert same(full, frame("tiles-reloaded"), MAP)

    # The old map disappears in another world until its own scan arrives.
    state(world["worldId"] + 1)
    tick(10)
    assert not same(full, frame("other-world"), MAP)
    push({"type": "ore_scan_state", "busy": True})
    tick(10)
    busy = frame("other-world-busy")
    tick(300)
    assert same(busy, frame(), MAP), "Scanning lasts until the game says it is over"
    state(world["worldId"])
    push({"type": "ore_scan_state", "busy": False})
    tick(20)
    assert not same(busy, frame("back"), MAP)

    verify_tooltip()

    # Removing the goal on screen, then all of them.
    click(*TABS["tracker"])
    push({"type": "crafting_stock", "counts": {}})
    tick(6)
    verify_quantity(goals)
    mouse(700, 740)
    tick(12)
    listed = frame("tracker-before")
    click(858, 82)
    assert not same(listed, frame("tracker-removed"), PAGE)
    removed = frame("tracker-removed")
    click(273, 670)
    assert not same(removed, frame("tracker-cleared"), PAGE)
    print(f"stock, lookups, mined tiles and world change work; slowest step {worst:.0f} ms")


if __name__ == "__main__":
    scan = json.loads((Path(root.decode()) / "data/ore_scan.json").read_text(encoding="utf8"))
    goals = Path(root.decode()) / "data/tracked_goals.json"
    saved = goals.read_bytes() if goals.exists() else None
    old = sample_goals()
    wrong = old[0]
    wrong["materials"][0]["count"] = 7777
    shown = wrong
    goals.write_text(json.dumps(old, ensure_ascii=False), encoding="utf8")
    assert dll.akashic_grimoire_init(root, len(root), pkb, len(pkb)) == 0
    # The UI runtime reports script errors on stderr and carries on.
    with tempfile.TemporaryFile() as log:
        stderr = os.dup(2)
        os.dup2(log.fileno(), 2)
        try:
            verify(scan)
        finally:
            dll.akashic_grimoire_shutdown()
            os.dup2(stderr, 2)
            goals.write_bytes(saved) if saved is not None else goals.unlink()
        log.seek(0)
        errors = log.read().decode("utf8", "replace")
    assert "PocketUI:" not in errors, errors[:1500]
