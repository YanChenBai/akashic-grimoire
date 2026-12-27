// Smooth anti-aliased cubic Bezier connectors for the Boss Progression Flowchart.
import { createRenderEffect, onCleanup } from "solid-js";
import { getOps } from "@pocketjs/framework";
import { VStack, type Instance } from "@pocketjs/framework/ui";

const NODE_IMAGE = 2;
const P_WIDTH = 1;
const P_HEIGHT = 2;
const P_POS_TYPE = 24;
const P_INSET_T = 25;
const P_INSET_L = 28;
const P_DISPLAY = 29;
const P_HIT_PASS = 32;

const TEX_RGBA8 = 0;
const IMG_FLAG_LINEAR = 1;

const BOX_W = 684;
const BOX_H = 42;
const TEX_W = 512;
const TEX_H = 64;

const texCache = new Map<string, number>();

function slotCenters(count: number): number[] {
  const mid = BOX_W / 2;
  if (count === 1) return [mid];
  if (count === 2) return [mid - 120, mid + 120];
  return [mid - 240, mid, mid + 240];
}

function edgePairs(fromCount: number, toCount: number): [number, number][] {
  const from = slotCenters(fromCount);
  const to = slotCenters(toCount);
  if (fromCount === toCount) {
    return from.map((x, i) => [x, to[i]!]);
  }
  if (fromCount === 1) {
    return to.map((tx) => [from[0]!, tx]);
  }
  if (toCount === 1) {
    return from.map((fx) => [fx, to[0]!]);
  }
  if (fromCount === 3 && toCount === 2) {
    return [
      [from[0]!, to[0]!],
      [from[1]!, to[0]!],
      [from[1]!, to[1]!],
      [from[2]!, to[1]!],
    ];
  }
  // 2 -> 3
  return [
    [from[0]!, to[0]!],
    [from[0]!, to[1]!],
    [from[1]!, to[1]!],
    [from[1]!, to[2]!],
  ];
}

function getBezierTexture(fromCount: number, toCount: number, active: boolean): number {
  const key = `${fromCount}->${toCount}:${active ? 1 : 0}`;
  const cached = texCache.get(key);
  if (cached !== undefined) return cached;

  const buf = new Uint8Array(TEX_W * TEX_H * 4);

  // Color: crisp thin forest green when unlocked, delicate warm dashed parchment-brown otherwise
  const r = active ? 0x3f : 0xb0;
  const g = active ? 0x7d : 0x91;
  const b = active ? 0x52 : 0x62;
  const halfThick = active ? 0.85 : 0.65;

  const sx = TEX_W / BOX_W;
  const sy = TEX_H / BOX_H;
  const pairs = edgePairs(fromCount, toCount);

  for (const [fx, tx] of pairs) {
    const x0 = fx * sx;
    const x1 = tx * sx;
    const y0 = 0;
    const y1 = TEX_H - 1;
    const cy0 = TEX_H * 0.52;
    const cy1 = TEX_H * 0.48;

    const steps = 240;
    let arcLen = 0;
    let prevX = x0;
    let prevY = y0;

    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const mt = 1 - t;
      const mt2 = mt * mt;
      const t2 = t * t;
      // Cubic Bezier: P0=(x0,y0), P1=(x0,cy0), P2=(x1,cy1), P3=(x1,y1)
      const px = (mt2 * mt + 3 * mt2 * t) * x0 + (3 * mt * t2 + t2 * t) * x1;
      const py = mt2 * mt * y0 + 3 * mt2 * t * cy0 + 3 * mt * t2 * cy1 + t2 * t * y1;

      arcLen += Math.hypot((px - prevX) / sx, (py - prevY) / sy);
      prevX = px;
      prevY = py;

      if (!active && arcLen % 8.5 > 4.5) continue;

      const minX = Math.max(0, Math.floor(px - halfThick - 1));
      const maxX = Math.min(TEX_W - 1, Math.ceil(px + halfThick + 1));
      const minY = Math.max(0, Math.floor(py - halfThick - 1));
      const maxY = Math.min(TEX_H - 1, Math.ceil(py + halfThick + 1));

      for (let iy = minY; iy <= maxY; iy++) {
        for (let ix = minX; ix <= maxX; ix++) {
          // Measure distance in logical pixels so vertical & horizontal strokes have identical thinness!
          const dist = Math.hypot((ix - px) / sx, (iy - py) / sy);
          const cov = Math.max(0, Math.min(1, halfThick + 0.55 - dist));
          if (cov <= 0) continue;
          const a = Math.round(cov * 255);
          const off = (iy * TEX_W + ix) * 4;
          if (a > buf[off + 3]!) {
            buf[off] = r;
            buf[off + 1] = g;
            buf[off + 2] = b;
            buf[off + 3] = a;
          }
        }
      }
    }
  }

  const handle = getOps().uploadTexture(buf, TEX_W, TEX_H, TEX_RGBA8);
  texCache.set(key, handle);
  return handle;
}

/** Smooth curved connector row between two Boss Flowchart tiers. */
export function BezierConnector(props: { fromCount: number; toCount: number; active: boolean }) {
  let imgId = 0;
  let hostId = 0;

  const update = () => {
    const f = props.fromCount;
    const t = props.toCount;
    const act = props.active;
    if (hostId === 0) return;
    const ops = getOps();
    if (imgId === 0) {
      imgId = ops.createNode(NODE_IMAGE);
      ops.setProp(imgId, P_POS_TYPE, 1);
      ops.setProp(imgId, P_HIT_PASS, 1);
      ops.setProp(imgId, P_INSET_L, 0);
      ops.setProp(imgId, P_INSET_T, 0);
      ops.setProp(imgId, P_WIDTH, BOX_W);
      ops.setProp(imgId, P_HEIGHT, BOX_H);
      ops.insertBefore(hostId, imgId, 0);
    }
    const handle = getBezierTexture(f, t, act);
    ops.setProp(imgId, P_DISPLAY, handle >= 0 ? 0 : 1);
    ops.setImage(imgId, handle);
  };

  createRenderEffect(update);

  onCleanup(() => {
    if (imgId > 0) {
      getOps().destroyNode(imgId);
      imgId = 0;
    }
  });

  return (
    <VStack
      width={BOX_W}
      height={BOX_H}
      ref={(inst: Instance) => {
        hostId = inst.node.id;
        update();
      }}
    />
  );
}
