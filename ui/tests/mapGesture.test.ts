import { expect, test } from "bun:test";
import { MapGesture } from "../mapGesture.ts";

function event(localX: number, localY: number, pressed = false, wheel = 0) {
  return { localX, localY, width: 655, height: 328, pressed, wheel };
}

test("cursor world position survives rapid wheel input at center and edges", () => {
  for (const [x, y] of [[1, 2], [654, 327], [434, 256], [320, 164]]) {
    const gesture = new MapGesture();
    let view: [number, number, number] = [1, 0.5, 0.5];
    for (const wheel of [-54, -108, -540, 54, 108, -54, 540]) {
      view = gesture.apply(...view, [event(x, y, false, wheel)]);
      const [zoom, cx, cy] = view;
      expect(((x / 655 - cx) * zoom + 0.5) * 655).toBeCloseTo(x, 9);
      expect(((y / 328 - cy) * zoom + 0.5) * 328).toBeCloseTo(y, 9);
    }
  }
});

test("batched down, exit, return and release pan exactly once", () => {
  for (const [x, y] of [[1, 1], [654, 327], [321, 160]]) {
    const gesture = new MapGesture();
    const view = gesture.apply(4, 0.5, 0.5, [
      event(x, y, true), event(2800, 1400, true), event(x, y, true),
      event(x - 15, y + 27), event(25, 26),
    ]);
    expect((view[1] - 0.5) * 4 * 655).toBeCloseTo(15, 9);
    expect((view[2] - 0.5) * 4 * 328).toBeCloseTo(-27, 9);
    expect(gesture.apply(...view, [event(-4, 0, true), event(123, 20, true), event(30, 30)])).toEqual(view);
  }
});

test("wheel during capture rebases the subsequent movement", () => {
  const gesture = new MapGesture();
  const first = gesture.apply(2, 0.5, 0.5, [event(30, 70, true), event(45, 85, true, -54)]);
  const next = gesture.apply(...first, [event(46, 85, true), event(46, 85)]);
  expect((first[1] - next[1]) * next[0] * 655).toBeCloseTo(1, 9);
  expect(next[2]).toBe(first[2]);
});

test("zooming out after a pan restores the full world, including in a wheel batch", () => {
  const gesture = new MapGesture();
  const view = gesture.apply(2, 0.5, 0.5, [
    event(450, 235, true), event(60, 22), event(12, 16, false, 216),
  ]);
  expect(view).toEqual([1, 0.5, 0.5]);
  expect(gesture.apply(1.25, 0.94, 0.73, [event(390, 20, false, 54)])).toEqual(view);
  const zoomIn = event(307, 144, false, -54);
  expect(gesture.apply(2, 0.9, 0.1, [event(30, 70, false, 216), zoomIn]))
    .toEqual(gesture.apply(...view, [zoomIn]));
});
