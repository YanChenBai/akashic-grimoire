"""Run from the repo root after building UI and DLL: uv run --with pillow python native/tests/verify_map.py"""
import ctypes as c
import os
from pathlib import Path

from PIL import Image, ImageChops

out = Path("dist")
out.mkdir(exist_ok=True)
dll = c.CDLL(str(Path("native/target/release/akashic_grimoire_native.dll").resolve()))
resources = Path.home() / "Documents/My Games/Terraria/tModLoader/AkashicGrimoireHost/resources"
root = os.environ.get("AKASHIC_RESOURCES", str(resources)).encode()
pkb = str(Path("ui/dist/ui.pkb").resolve()).encode()


def tick(count=5):
    for _ in range(count):
        dll.akashic_grimoire_tick()


def mouse(x, y, pressed=False):
    dll.akashic_grimoire_mouse(c.c_float(x), c.c_float(y), int(pressed))


def frame(name):
    buf = c.create_string_buffer(2160 * 1520 * 4)
    dll.akashic_grimoire_copy_rgba(buf, len(buf))
    image = Image.frombytes("RGBA", (2160, 1520), buf.raw)
    image.save(out / f"{name}.png")
    return image


def marker(image):
    # Sample the red ring of the player crosshair in the right-hand map.
    pixels = image.load()
    points = [(x, y) for x in range(1400, 1800) for y in range(360, 600)
              if pixels[x, y][:3] == (235, 58, 58)]
    assert points, "Open a world with an ore scan before running this test"
    return tuple((min(axis) + max(axis)) / 2 for axis in zip(*points))


def click(x, y):
    mouse(x, y, True)
    tick(2)
    mouse(x, y)
    tick(12)


def verify_filters():
    before = frame("catalog-initial")
    click(540, 70)
    mouse(530, 193)
    tick()
    opened = frame("catalog-popover")
    # The catalog must not reflow when the anchored menu opens.
    for area in [(154, 188, 940, 1360), (1270, 188, 1980, 1360)]:
        diff = ImageChops.difference(before.crop(area), opened.crop(area))
        assert not diff.convert("RGB").getbbox()
    click(530, 193)
    click(530, 223)
    assert dll.akashic_grimoire_dismiss_filter() == 1
    tick()
    assert dll.akashic_grimoire_dismiss_filter() == 0
    click(540, 70)
    click(670, 70)
    click(670, 138)
    assert dll.akashic_grimoire_dismiss_filter() == 0
    click(784, 70)
    click(135, 120)
    assert dll.akashic_grimoire_dismiss_filter() == 0
    click(894, 70)
    toolbar = (948, 112, 2008, 168)
    reset = frame("catalog-reset")
    assert not ImageChops.difference(before.crop(toolbar), reset.crop(toolbar)).convert("RGB").getbbox()
    for x in (956, 1224, 1492, 1760):
        borders = [y for y in range(108, 174) if max(reset.getpixel((x, y))[:3]) < 180]
        assert borders == [112, 113, 166, 167], (x, borders)


def verify():
    assert (dll.akashic_grimoire_width(), dll.akashic_grimoire_height()) == (2160, 1520)
    tick(15)
    verify_filters()
    mouse(505, 32, True)
    tick()
    mouse(505, 32)
    tick(12)
    event = b'{"type":"player_pos","x":0.75,"y":0.375}'
    dll.akashic_grimoire_push_event(event, len(event))
    tick(12)
    atlas = frame("atlas")
    for x in [1473, 1523, 1595, 1645, 1760, 1847]:
        # Exclude the buttons' drop shadows.
        rows = [y for y in range(205, 264) if max(atlas.getpixel((x, y))[:3]) < 200]
        assert (min(rows), max(rows)) == (210, 257), (x, rows)

    for left in (1460, 1588):
        border = [x for x in range(left - 4, left + 52) if max(atlas.getpixel((x, 210))[:3]) < 200]
        assert border == list(range(left, left + 48)), "Zoom buttons must be square"

    anchor = marker(atlas)
    mouse(335 + 655 * 0.75, 135 + 328 * 0.375)
    for n in [-5, 3, -2, 4, -7]:
        for _ in range(abs(n)):
            dll.akashic_grimoire_wheel(c.c_float(-54 if n < 0 else 54))
            dll.akashic_grimoire_tick_async()
        tick()
        zoomed = frame("zoom")
        assert marker(zoomed) == anchor
        if n == -5:
            assert ImageChops.difference(atlas, zoomed).convert("RGB").getbbox()

    mouse(975, 450, True)
    mouse(1100, 490, True)
    mouse(925, 420, True)
    mouse(925, 420)
    tick()
    dragged = frame("drag")
    x, y = marker(dragged)
    # Texture tiles and the physical framebuffer round independently.
    assert abs(x - anchor[0] + 100) <= 2 and abs(y - anchor[1] + 60) <= 2
    mouse(425, 155)
    tick()
    assert marker(frame("released")) == (x, y)
    # Returning to full zoom overrides the cursor anchor after panning.
    dll.akashic_grimoire_wheel(c.c_float(54 * 12))
    tick(10)
    full = frame("full-after-pan")
    area = (670, 270, 1980, 926)
    assert not ImageChops.difference(atlas.crop(area), full.crop(area)).convert("RGB").getbbox()
    click(806, 116)
    mouse(700, 360, True)
    tick()
    mouse(520, 210)
    tick()
    click(741, 116)
    via_button = frame("full-after-minus")
    assert not ImageChops.difference(atlas.crop(area), via_button.crop(area)).convert("RGB").getbbox()
    click(806, 116)
    click(150, 208)
    ore = frame("ore-switch")
    zoom_label = (1512, 214, 1582, 252)
    assert not ImageChops.difference(atlas.crop(zoom_label), ore.crop(zoom_label)).convert("RGB").getbbox()
    click(806, 116)
    click(655, 32)
    frame("tracker")
    click(505, 32)
    back = frame("ore-return")
    assert not ImageChops.difference(ore.crop(area), back.crop(area)).convert("RGB").getbbox()
    print(f"2160x1520, toolbar 6 x 48px, anchor {anchor}, drag {(x, y)}, release stable")


if __name__ == "__main__":
    assert dll.akashic_grimoire_init(root, len(root), pkb, len(pkb)) == 0
    try:
        verify()
    finally:
        dll.akashic_grimoire_shutdown()
