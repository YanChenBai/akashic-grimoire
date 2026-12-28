"""Exercise the same overscan buffer sent to the in-game HUD."""
import ctypes as c
import json
from pathlib import Path

from PIL import Image

from verify_map import dll, out, root

draw = dll.akashic_grimoire_hud_map
draw.argtypes = [c.c_char_p, c.c_size_t, c.c_size_t, c.c_int, c.c_int, c.c_float,
                 c.c_void_p, c.c_size_t]
draw.restype = c.c_int
scan = (Path(root.decode()) / "data/ore_scan.json").read_bytes()
world = json.loads(scan)
buffer = c.create_string_buffer(512 * 288 * 4)


def render(index, x, y, scale):
    assert draw(scan, len(scan), index, x, y, scale, buffer, len(buffer)) == 1
    return Image.frombytes("RGBA", (512, 288), buffer.raw)


def verify():
    assert not draw(scan, len(scan), 0, 0, 0, 1, buffer, len(buffer) - 1)
    assert not draw(scan, len(scan), len(world["ores"]), 0, 0, 1, buffer, len(buffer))
    ore = next(i for i, o in enumerate(world["ores"]) if not o.get("points"))
    grid = world["ores"][ore]["grid"]
    peak = grid.index(max(grid))
    x = round((peak % world["gridW"] + .5) * world["maxTilesX"] / world["gridW"])
    y = round((peak // world["gridW"] + .5) * world["maxTilesY"] / world["gridH"])
    for scale in [.5, 1, 2, 4]:
        cached = render(ore, x, y, scale)
        moved = render(ore, x + int(14 * scale), y - int(8 * scale), scale)
        assert cached.crop((142, 64, 398, 208)).tobytes() == moved.crop((128, 72, 384, 216)).tobytes()
        assert any(cached.getpixel((256, 144))[:3])
        if scale == 2:
            cached.save(out / "hud-ore-cache.png")
    point = next(i for i, o in enumerate(world["ores"]) if o.get("points"))
    x, y = world["ores"][point]["points"][:2]
    exact = render(point, x + 1, y + 1, 1)
    assert any(exact.getpixel((256, 144))[:3])
    exact.save(out / "hud-point-cache.png")
    print("HUD: 4 zoom levels, cache translation, exact marker and buffer checks passed")


if __name__ == "__main__":
    verify()
