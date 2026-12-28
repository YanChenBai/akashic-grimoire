import { expect, test } from "bun:test";
import { mapCenter, MapGesture, mapSpan } from "../mapGesture.ts";

function event(localX: number, localY: number, pressed = false, wheel = 0) {
  return { localX, localY, width: 655, height: 328, pressed, wheel };
}

test("tiles stay under the cursor when the world is wider than the map", () => {
  const wide = 1.6;
  for (const [x, y] of [[1, 2], [654, 327], [434, 256]] as const) {
    const gesture = new MapGesture();
    let view: [number, number, number] = [3, 0.4, 0.6];
    const world = () => [view[1] + (x / 655 - 0.5) * mapSpan(view[0], wide)[0], view[2] + (y / 328 - 0.5) * mapSpan(view[0], wide)[1]];
    const [wx, wy] = world();
    for (const wheel of [-54, -540, 108, -54]) {
      view = gesture.apply(...view, [event(x, y, false, wheel)], wide);
      expect(world()[0]).toBeCloseTo(wx!, 9);
      expect(world()[1]).toBeCloseTo(wy!, 9);
    }
  }
});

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

test("buttons never show anything outside the world", () => {
  expect(mapCenter(1, 0.9, 0.1, 1.6)).toEqual([0.5, 0.5]);
  expect(mapCenter(4, 0, 1, 1.6)).toEqual([0.125, 0.8]);
  // 宽度已放大而高度仍完整时，上下不动
  expect(mapCenter(1.5, 1, 0.1, 1.6)[1]).toBe(0.5);
});

test("a press that stays put is a tap, a drag or a wheel is not", () => {
  const taps = (...events: ReturnType<typeof event>[]) => {
    const gesture = new MapGesture();
    gesture.apply(4, 0.5, 0.5, events);
    return gesture.tap;
  };
  expect(taps(event(131, 82, true), event(132, 83, true), event(132, 83))).toEqual([0.2, 0.25]);
  expect(taps(event(131, 82, true), event(160, 82, true), event(131, 82))).toBeUndefined();
  expect(taps(event(131, 82, true), event(131, 82, true, -54), event(131, 82))).toBeUndefined();
  expect(taps(event(-5, 82, true), event(1, 82))).toBeUndefined();
  // 点击只报一次
  const gesture = new MapGesture();
  const view = gesture.apply(4, 0.5, 0.5, [event(131, 82, true), event(131, 82)]);
  expect(gesture.tap).toBeDefined();
  gesture.apply(...view, [event(131, 82)]);
  expect(gesture.tap).toBeUndefined();
});

test("a button on top of the map moves the view without the drag pulling it back", () => {
  const gesture = new MapGesture();
  const at = (pressed: boolean) => [{ localX: 90, localY: 10, width: 100, height: 100, pressed, wheel: 0 }];
  expect(gesture.apply(1, 0.5, 0.5, at(true))).toEqual([1, 0.5, 0.5]);
  // The button jumps to the player while the mouse is still down.
  expect(gesture.apply(8, 0.75, 0.375, at(true))).toEqual([8, 0.75, 0.375]);
  expect(gesture.apply(8, 0.75, 0.375, at(false))).toEqual([8, 0.75, 0.375]);
  // The next press drags as usual.
  gesture.apply(8, 0.75, 0.375, at(true));
  const [, x] = gesture.apply(8, 0.75, 0.375, [{ localX: 80, localY: 10, width: 100, height: 100, pressed: true, wheel: 0 }]);
  expect(x).toBeCloseTo(0.7625);
});
