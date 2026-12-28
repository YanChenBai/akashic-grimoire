"""Run from the repo root after building UI and DLL: uv run --with pillow python -B native/tests/verify_map.py

Every position is checked against the framebuffer, so a drift between what is drawn and
what reacts to the mouse fails here.
"""
import base64
import ctypes as c
import json
import os
from collections import Counter
from pathlib import Path

from PIL import Image, ImageChops

out = Path("dist")
out.mkdir(exist_ok=True)
dll = c.CDLL(str(Path("native/target/release/akashic_grimoire_native.dll").resolve()))
resources = Path.home() / "Documents/My Games/Terraria/tModLoader/AkashicGrimoireHost/resources"
root = os.environ.get("AKASHIC_RESOURCES", str(resources)).encode()
pkb = str(Path("ui/dist/ui.pkb").resolve()).encode()

# Logical positions on the 1080x760 page; the framebuffer has two pixels per unit.
TABS = {"catalog": (120, 30), "monsters": (243, 31), "flows": (312, 30), "ores": (535, 31), "tracker": (678, 31)}
BIOMES = (370, 79)
SOURCE, RESET = (595, 79), (914, 79)
MAP = (305, 182, 697, 320)
MINUS, PLUS, LOCATE, FIT = (833, 203), (895, 203), (931, 203), (975, 203)
# "Track this one" in the selection bar; the same place cancels it.
TRACK = (715, 203)
PLAYER = (0.75, 0.375)
RED = (235, 58, 58)


def tick(count=5):
    for _ in range(count):
        dll.akashic_grimoire_tick()


def mouse(x, y, pressed=False):
    dll.akashic_grimoire_mouse(c.c_float(x), c.c_float(y), int(pressed))


def wheel(delta):
    dll.akashic_grimoire_wheel(c.c_float(delta))


def push(event):
    data = json.dumps(event).encode()
    dll.akashic_grimoire_push_event(data, len(data))


def frame(name=None):
    buf = c.create_string_buffer(2160 * 1520 * 4)
    dll.akashic_grimoire_copy_rgba(buf, len(buf))
    image = Image.frombytes("RGBA", (2160, 1520), buf.raw)
    if name:
        image.save(out / f"{name}.png")
    return image


def same(a, b, area):
    return not ImageChops.difference(a.crop(area), b.crop(area)).convert("RGB").getbbox()


def click(x, y):
    mouse(x, y, True)
    tick(2)
    mouse(x, y)
    tick(12)


def map_area(margin=0):
    x, y, w, h = MAP
    # Leave out the toolbar above and the legend below, which cover part of the map.
    return tuple(2 * v for v in (x + margin, y + 50, x + w - margin, y + h - 40))


def marker(image):
    """Center of the red player ring in framebuffer pixels."""
    left, top, right, bottom = map_area()
    pixels = image.load()
    points = [(x, y) for x in range(left, right) for y in range(top, bottom) if pixels[x, y][:3] == RED]
    assert points, "The player marker must be visible on the map"
    return tuple((min(axis) + max(axis)) / 2 for axis in zip(*points))


def expected(world, zoom, center, target):
    """Where a normalized world position lands on screen."""
    x, y, w, h = MAP
    wide = max(1, world["maxTilesX"] / world["maxTilesY"] / (w / h))
    span = (1 / zoom, min(1, wide / zoom))
    return tuple(2 * (o + ((t - m) / s + 0.5) * size) for o, size, t, m, s in zip((x, y), (w, h), target, center, span))


def near(actual, wanted, slack):
    assert all(abs(a - b) <= slack for a, b in zip(actual, wanted)), (actual, wanted)


def tiles(entry):
    """Sorted x*height+y indices from varint (gap, length) runs."""
    data, at, value, shift, numbers = base64.b64decode(entry["tiles"]), 0, 0, 0, []
    for byte in data:
        value |= (byte & 127) << shift
        shift += 7
        if byte < 128:
            numbers.append(value)
            value = shift = 0
    for gap, length in zip(numbers[::2], numbers[1::2]):
        at += gap
        yield from range(at, at + length)
        at += length


def verify_filters():
    before = frame("catalog-initial")
    click(*SOURCE)
    mouse(590, 171)
    tick()
    opened = frame("catalog-popover")
    # The catalog must not reflow when the anchored menu opens.
    for area in [(154, 220, 1060, 1360), (1320, 220, 2000, 1360)]:
        assert same(before, opened, area)
    click(590, 171)
    click(590, 200)
    assert dll.akashic_grimoire_dismiss_filter() == 1
    tick()
    assert dll.akashic_grimoire_dismiss_filter() == 0
    assert not same(before, frame("catalog-filtered"), (154, 220, 660, 1360))
    click(*RESET)
    mouse(700, 740)
    tick(12)
    assert same(before, frame("catalog-reset"), (154, 220, 660, 1360))


def verify_map(world):
    click(*TABS["ores"])
    push({"type": "player_pos", "x": PLAYER[0], "y": PLAYER[1]})
    tick(12)
    atlas = frame("atlas")
    whole = (0.5, 0.5)
    anchor = marker(atlas)
    near(anchor, expected(world, 1, whole, PLAYER), 3)

    # Position updates must not rebuild the ore list and blank its icons.
    icons = (180, 320, 280, 1340)
    before = atlas.crop(icons).tobytes()
    for step in range(4):
        push({"type": "player_pos", "x": 0.7 + step / 100, "y": PLAYER[1]})
        for _ in range(4):
            tick(1)
            assert frame().crop(icons).tobytes() == before, "ore icons flickered"
    push({"type": "player_pos", "x": PLAYER[0], "y": PLAYER[1]})
    tick(12)

    # The spot below the cursor stays below the cursor at every zoom.
    # Aim at the exact position: half a pixel of rounding would grow with the zoom.
    exact = expected(world, 1, whole, PLAYER)
    mouse(exact[0] / 2, exact[1] / 2)
    for n in [-12, 3, -6, 4, -5]:
        for _ in range(abs(n)):
            wheel(-54 if n < 0 else 54)
            dll.akashic_grimoire_tick_async()
        tick()
        zoomed = frame("zoom")
        near(marker(zoomed), exact, 3)
    assert not same(atlas, zoomed, map_area())

    # A drag moves the world by exactly the distance the cursor moved.
    start = marker(zoomed)
    mouse(640, 380, True)
    tick(2)
    mouse(700, 420, True)
    tick(2)
    mouse(590, 350, True)
    tick(2)
    mouse(590, 350)
    tick()
    dragged = marker(frame("drag"))
    near(dragged, (start[0] - 100, start[1] - 60), 3)
    mouse(320, 480)
    tick()
    assert marker(frame()) == dragged, "The map must not follow a released button"

    # Every way back to 1x shows the same whole world.
    wheel(54 * 40)
    tick(10)
    mouse(700, 740)
    tick()
    assert same(atlas, frame("full-after-pan"), map_area())
    click(*PLUS)
    assert not same(atlas, frame(), map_area())
    click(*MINUS)
    mouse(700, 740)
    tick()
    assert same(atlas, frame("full-after-minus"), map_area())
    click(*LOCATE)
    x, y, w, h = MAP
    near(marker(frame("locate")), (2 * x + w, 2 * y + h), 3)
    click(*FIT)
    mouse(700, 740)
    tick()
    assert same(atlas, frame("full-after-fit"), map_area())
    return anchor, dragged


def verify_blocks(world):
    """Zoomed in on an ore, colored pixels are exactly where its blocks are."""
    ores = world["ores"]
    index, ore = next((i, o) for i, o in enumerate(ores[:9]) if not o["isPointTreasure"])
    click(180, 175 + 49 * index)
    height = world["maxTilesY"]
    marked = set(tiles(ore))
    # Stand on a vein, over half a view (8x) from the world border so the view can center on it.
    col, row = next((t // height, t % height) for t in sorted(marked)
                    if 600 < t // height < world["maxTilesX"] - 600 and 300 < t % height < height - 300
                    and {t + 1, t + 2, t + height, t + height + 1} <= marked)
    size = (world["maxTilesX"], height)
    here = ((col + 0.5) / size[0], (row + 0.5) / size[1])
    push({"type": "player_pos", "x": here[0], "y": here[1]})
    tick(6)
    click(*LOCATE)
    x, y, w, h = MAP
    mouse(x + w / 2, y + h / 2)
    for _ in range(10):
        wheel(-54)
        tick(2)
    # Walk away so the marker does not cover the vein.
    push({"type": "player_pos", "x": 0.01, "y": 0.01})
    mouse(700, 740)
    tick(12)
    picture = frame("blocks")
    pixels = picture.load()
    color = tuple(int(ore["color"][i:i + 2], 16) for i in (1, 3, 5))
    luma = color[0] * 0.3 + color[1] * 0.59 + color[2] * 0.11
    lift = max(0, (150 - luma) / (255 - luma))
    color = [v + (255 - v) * lift for v in color]
    wrong = checked = found = 0
    for dx in range(-12, 13):
        for dy in range(-5, 11):
            at = (col + dx, row + dy)
            px, py = expected(world, 32, here, ((at[0] + 0.5) / size[0], (at[1] + 0.5) / size[1]))
            seen = pixels[round(px), round(py)][:3]
            is_ore = sum(abs(a - b) for a, b in zip(seen, color)) < 60
            wrong += is_ore != (at[0] * height + at[1] in marked)
            checked += 1
            found += is_ore and at[0] * height + at[1] in marked
    # Numbered pins may cover a few blocks.
    assert wrong <= checked * 0.06, f"{ore['name']}: {wrong} of {checked} blocks are wrong"
    assert found >= 4, f"{ore['name']}: the vein under the player is not drawn"
    return ore, checked, wrong, (col, row, here, size)


def verify_pick(ore, col, row, here, size):
    """Clicking a block selects exactly that one, and tracking it saves its position."""
    def center(at):
        px, py = expected({"maxTilesX": size[0], "maxTilesY": size[1]}, 32, here, ((at[0] + 0.5) / size[0], (at[1] + 0.5) / size[1]))
        return px / 2, py / 2

    goals = Path(root.decode()) / "data/tracked_goals.json"
    kept = goals.read_bytes() if goals.exists() else None
    try:
        plain = frame()
        # Buttons on top of the map are not the map.
        click(*LOCATE)
        click(*FIT)
        assert goals.exists() == (kept is not None) and (kept is None or goals.read_bytes() == kept)
        push({"type": "player_pos", "x": here[0], "y": here[1]})
        tick(6)
        click(*LOCATE)
        mouse(MAP[0] + MAP[2] / 2, MAP[1] + MAP[3] / 2)
        for _ in range(10):
            wheel(-54)
            tick(2)
        push({"type": "player_pos", "x": 0.01, "y": 0.01})
        mouse(700, 740)
        tick(12)
        assert same(plain, frame(), map_area()), "Buttons must not select a block"
        click(*center((col + 1, row + 1)))
        mouse(700, 740)
        tick(12)
        assert not same(plain, frame("picked"), map_area())
        click(*TRACK)
        pin = next(goal for goal in json.loads(goals.read_text(encoding="utf8")) if goal["active"])["pin"]
        assert (pin["ore"], pin["x"], pin["y"]) == (ore["id"], col + 1, row + 1), pin
        click(*TRACK)
        assert not any(goal.get("pin") for goal in json.loads(goals.read_text(encoding="utf8")))
    finally:
        if kept is None:
            goals.unlink(missing_ok=True)
        else:
            goals.write_bytes(kept)


def biome_cells(world):
    """(column, row) of cells whose surroundings are all the same biome, by code."""
    packed, step = base64.b64decode(world["biomes"]["cells"]), world["biomes"]["step"]
    cells, at = [], 0
    while at < len(packed):
        code, value, shift = packed[at], 0, 0
        while True:
            at += 1
            value |= (packed[at] & 127) << shift
            shift += 7
            if packed[at] < 128:
                break
        at += 1
        cells += [code] * value
    cols, rows = -(-world["maxTilesX"] // step), -(-world["maxTilesY"] // step)
    inside = {}
    for row in range(3, rows - 3):
        for col in range(3, cols - 3):
            code = cells[row * cols + col]
            if all(cells[(row + dy) * cols + col + dx] == code for dx in (-3, 0, 3) for dy in (-3, 0, 3)):
                inside.setdefault(code, []).append((col, row))
    return inside, step


def verify_biomes(world):
    """The chosen biome is lit, and a click on another one chooses that."""
    if "biomes" not in world:
        return 0
    inside, step = biome_cells(world)
    size = (world["maxTilesX"], world["maxTilesY"])
    left, top, right, bottom = map_area(20)

    def place(cell):
        px, py = expected(world, 1, (0.5, 0.5), tuple((v + 0.5) * step / s for v, s in zip(cell, size)))
        return round(px), round(py)

    push({"type": "player_pos", "x": 0.5, "y": 0.01})
    click(*BIOMES)
    shown = {code: [(x, y) for x, y in map(place, cells) if left < x < right and top < y < bottom] for code, cells in inside.items()}
    checked = 0
    for code, spots in sorted(shown.items()):
        if code == 0 or not spots:
            continue
        x, y = spots[len(spots) // 2]
        click(x / 2, y / 2)
        mouse(700, 740)
        tick(3)
        pixels = frame("biome").load()
        color = Counter(pixels[at][:3] for at in spots).most_common(1)[0][0]
        others = Counter(pixels[at][:3] for other in shown if other != code for at in shown[other])
        # Pins and the route cover a few cells.
        assert sum(pixels[at][:3] == color for at in spots) >= len(spots) * 0.6, f"biome {code} is not lit evenly"
        assert others[color] == 0 and max(max(rgb) for rgb, _ in others.most_common(3)) < max(color), f"biome {code} does not stand out"
        checked += 1
    assert checked > 3
    return checked


def verify():
    assert (dll.akashic_grimoire_width(), dll.akashic_grimoire_height()) == (2160, 1520)
    world = json.loads((Path(root.decode()) / "data/ore_scan.json").read_text(encoding="utf8"))
    tick(15)
    verify_filters()
    anchor, dragged = verify_map(world)
    ore, checked, wrong, place = verify_blocks(world)
    verify_pick(ore, *place)
    biomes = verify_biomes(world)
    print(f"2160x1520, player {anchor}, dragged {dragged}, {ore["name"]} {checked - wrong}/{checked} blocks match, {biomes} biomes")


if __name__ == "__main__":
    assert dll.akashic_grimoire_init(root, len(root), pkb, len(pkb)) == 0
    try:
        verify()
    finally:
        dll.akashic_grimoire_shutdown()
