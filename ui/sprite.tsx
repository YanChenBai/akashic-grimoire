// Native PocketJS image primitives supporting:
// 1. Pre-compiled layered book PNGs (`book-cover.png`, `book-paper.png`).
// 2. Live in-game FNA `TextureAssets.Item` extraction (zero disk PNGs) + offline fallback.
// 3. Per-frame upload budgeting + JS cache so search/filtering stays 60 FPS smooth.
import { createRenderEffect, onCleanup } from "solid-js";
import { getOps } from "@pocketjs/framework";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import { HStack, Text, VStack, ZStack, type Instance } from "@pocketjs/framework/ui";
import {
  getSpriteRevision,
  loadAssetInfo,
  loadBossInfo,
  loadSpriteGrayInfo,
  loadSpriteLookup,
  pollMapGesture,
  renderOreMapInfo,
  type TextureInfo,
} from "./bridge.ts";

const NODE_IMAGE = 2;
const P_WIDTH = 1;
const P_HEIGHT = 2;
const P_POS_TYPE = 24;
const P_INSET_T = 25;
const P_INSET_L = 28;
const P_DISPLAY = 29;
const P_HIT_PASS = 32;

const MAX_UPLOADS_PER_FRAME = 4;
const spriteCache = new Map<number, TextureInfo | null>();
const pendingQueue: (() => void)[] = [];
const waitingForGame = new Set<() => void>();
let uploadsThisFrame = 0;
let lastSpriteRev = 0;

/** Drops any queued off-screen/replaced sprite loads (e.g. when typing or switching tabs/filters). */
export function clearPendingSprites(): void {
  pendingQueue.length = 0;
}

/** Call once per frame from App's `onFrame` to drain queued sprite requests & live game uploads. */
export function pumpSpriteLoads(paused = false): void {
  uploadsThisFrame = 0;

  // Whenever C# uploads a batch of live FNA TextureAssets.Item sprites, wake waiting slots!
  const rev = getSpriteRevision();
  if (rev !== lastSpriteRev && waitingForGame.size > 0) {
    lastSpriteRev = rev;
    const jobs = Array.from(waitingForGame);
    waitingForGame.clear();
    for (const job of jobs) job();
  }

  if (paused) return;

  while (uploadsThisFrame < MAX_UPLOADS_PER_FRAME && pendingQueue.length > 0) {
    const job = pendingQueue.shift();
    job?.();
  }
}

function attachNativeImage(parentId: number): number {
  const ops = getOps();
  const imgId = ops.createNode(NODE_IMAGE);
  ops.setProp(imgId, P_POS_TYPE, 1);
  ops.setProp(imgId, P_HIT_PASS, 1);
  ops.setProp(imgId, P_DISPLAY, 1);
  ops.insertBefore(parentId, imgId, 0);
  return imgId;
}

// 地图同色的像素圆章。单独绘制外圈，避免带圈数字被字体行框截断。
const pinTextures = new Map<boolean, number>();

function pinTexture(first: boolean): number {
  const cached = pinTextures.get(first);
  if (cached !== undefined) return cached;

  const pixels = new Uint8Array(32 * 32 * 4);
  const fill = first ? [178, 36, 32, 255] : [92, 58, 30, 255];
  const rim = first ? [255, 228, 138, 255] : [235, 214, 168, 255];
  const outline = [38, 18, 10, 255];
  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const radius = Math.hypot(x - 15.5, y - 15.5);
      if (radius > 13) continue;
      pixels.set(radius < 10 ? fill : radius < 12 ? rim : outline, (y * 32 + x) * 4);
    }
  }

  const handle = getOps().uploadTexture(pixels, 32, 32, 0);
  pinTextures.set(first, handle);
  return handle;
}

export function OrePin(props: { rank: number }) {
  let image = 0;
  onCleanup(() => {
    if (image) getOps().destroyNode(image);
  });

  return (
    <ZStack width={32} height={32}>
      <VStack width={32} height={32} ref={(host: Instance) => {
        const ops = getOps();
        image = attachNativeImage(host.node.id);
        ops.setProp(image, P_WIDTH, 32);
        ops.setProp(image, P_HEIGHT, 32);
        ops.setProp(image, P_DISPLAY, 0);
        ops.setImage(image, pinTexture(props.rank === 1));
      }} />
      <HStack width={32} height={32} align="center" justify="center">
        <Text role="strong" color="#fffaec">{props.rank}</Text>
      </HStack>
    </ZStack>
  );
}

/** Positioned transparent PNG layer (e.g. `book-cover.png` or `book-paper.png`). */
export function AssetBackdrop(props: {
  name: string;
  width: number;
  height: number;
  offsetY?: number;
}) {
  let imgId = 0;

  onCleanup(() => {
    if (imgId > 0) {
      getOps().destroyNode(imgId);
      imgId = 0;
    }
  });

  return (
    <VStack
      width={props.width}
      height={props.height + (props.offsetY ?? 0)}
      ref={(inst: Instance) => {
        if (imgId === 0) imgId = attachNativeImage(inst.node.id);
        const info = loadAssetInfo(props.name);
        if (info) {
          const ops = getOps();
          ops.setProp(imgId, P_INSET_L, 0);
          ops.setProp(imgId, P_INSET_T, props.offsetY ?? 0);
          ops.setProp(imgId, P_WIDTH, props.width);
          ops.setProp(imgId, P_HEIGHT, props.height);
          ops.setProp(imgId, P_DISPLAY, 0);
          ops.setImage(imgId, info.handle);
        }
      }}
    />
  );
}

function clampMapView(zoom: number, cx: number, cy: number): [number, number, number] {
  const z = Math.max(1, Math.min(8, zoom));
  const half = 0.5 / z;
  return [z, Math.max(half, Math.min(1 - half, cx)), Math.max(half, Math.min(1 - half, cy))];
}

/** Renders the interactive 512x256 parchment ore/treasure map with cursor-anchored wheel zoom & left-drag pan. */
export function OreHeatmapCanvas(props: {
  oreId: string;
  rev: number;
  width: number;
  height: number;
  zoom: number;
  centerX: number;
  centerY: number;
  onViewChange: (zoom: number, cx: number, cy: number) => void;
}) {
  let imgId = 0;
  let hostId = 0;
  let alive = true;
  let dragging = false;
  let prevPressed = false;
  let dragStartX = 0;
  let dragStartY = 0;
  let dragStartCx = 0.5;
  let dragStartCy = 0.5;

  const paint = () => {
    const oreId = props.oreId;
    const _rev = props.rev;
    const w = props.width;
    const h = props.height;
    const zoom = props.zoom;
    const cx = props.centerX;
    const cy = props.centerY;
    void _rev;
    if (!alive || hostId === 0) return;

    const ops = getOps();
    if (imgId === 0) imgId = attachNativeImage(hostId);
    const info = oreId ? renderOreMapInfo(oreId, zoom, cx, cy) : null;
    if (!info) {
      ops.setImage(imgId, -1);
      ops.setProp(imgId, P_DISPLAY, 1);
      return;
    }
    ops.setProp(imgId, P_INSET_L, 0);
    ops.setProp(imgId, P_INSET_T, 0);
    ops.setProp(imgId, P_WIDTH, w);
    ops.setProp(imgId, P_HEIGHT, h);
    ops.setProp(imgId, P_DISPLAY, 0);
    ops.setImage(imgId, info.handle);
  };

  createRenderEffect(paint);

  onFrame(() => {
    if (!alive || hostId <= 0) return;
    const g = pollMapGesture(hostId);
    if (!g || g.width <= 0 || g.height <= 0) return;

    const inside = g.localX >= 0 && g.localX <= g.width && g.localY >= 0 && g.localY <= g.height;
    let zoom = props.zoom;
    let cx = props.centerX;
    let cy = props.centerY;
    let changed = false;

    // 1. Cursor-anchored smooth wheel zoom
    if (Math.abs(g.wheel) > 0.01 && inside) {
      const u = Math.max(0, Math.min(1, g.localX / g.width));
      const v = Math.max(0, Math.min(1, g.localY / g.height));
      const oldSpan = 1 / zoom;
      const wx = cx - oldSpan * 0.5 + u * oldSpan;
      const wy = cy - oldSpan * 0.5 + v * oldSpan;
      const steps = Math.max(-3, Math.min(3, Math.round(g.wheel / 40)));
      const factor = g.wheel < 0 ? Math.pow(1.22, Math.max(1, -steps)) : Math.pow(1 / 1.22, Math.max(1, steps));
      const [nz, ncx, ncy] = clampMapView(
        zoom * factor,
        wx - (u - 0.5) / Math.max(1, Math.min(8, zoom * factor)),
        wy - (v - 0.5) / Math.max(1, Math.min(8, zoom * factor)),
      );
      zoom = nz;
      cx = ncx;
      cy = ncy;
      changed = true;
    }

    // 2. Left-button drag panning (1:1 world travel with cursor)
    if (g.pressed && !prevPressed && inside) {
      dragging = true;
      dragStartX = g.localX;
      dragStartY = g.localY;
      dragStartCx = cx;
      dragStartCy = cy;
    } else if (!g.pressed) {
      dragging = false;
    } else if (dragging && g.pressed && zoom > 1.001) {
      const dx = g.localX - dragStartX;
      const dy = g.localY - dragStartY;
      const span = 1 / zoom;
      const [, ncx, ncy] = clampMapView(
        zoom,
        dragStartCx - (dx / g.width) * span,
        dragStartCy - (dy / g.height) * span,
      );
      if (Math.abs(ncx - cx) > 0.0004 || Math.abs(ncy - cy) > 0.0004) {
        cx = ncx;
        cy = ncy;
        changed = true;
      }
    }
    prevPressed = g.pressed;

    if (changed) {
      props.onViewChange(zoom, cx, cy);
    }
  });

  onCleanup(() => {
    alive = false;
    pollMapGesture(-1);
    if (imgId > 0) {
      getOps().destroyNode(imgId);
      imgId = 0;
    }
  });

  return (
    <VStack
      width={props.width}
      height={props.height}
      background="#4a3726"
      borderColor="#3e2514"
      borderWidth={2}
      ref={(inst: Instance) => {
        hostId = inst.node.id;
        paint();
      }}
    />
  );
}

const bossCache = new Map<string, TextureInfo>();
const grayItemCache = new Map<number, TextureInfo>();

/** Displays the genuine in-game Boss Head icon (`TextureAssets.NpcHeadBoss`), with optional defeated grayscale. */
export function BossSlot(props: {
  bossId: string;
  fallbackItemType: number;
  size: number;
  grayed?: boolean;
}) {
  let imgId = 0;
  let hostId = 0;
  let alive = true;

  const applyBoss = () => {
    const bossId = props.bossId;
    const size = props.size;
    const fallbackType = props.fallbackItemType;
    const gray = Boolean(props.grayed);
    if (!alive || hostId === 0) return;

    const cacheKey = `${bossId}:${gray ? 1 : 0}`;
    let info: TextureInfo | null = bossCache.get(cacheKey) ?? null;
    if (!info) {
      info = loadBossInfo(bossId, gray);
      if (info) bossCache.set(cacheKey, info);
    }
    if (!info && fallbackType > 0) {
      if (gray) {
        info = grayItemCache.get(fallbackType) ?? loadSpriteGrayInfo(fallbackType);
        if (info) grayItemCache.set(fallbackType, info);
      } else {
        const cachedItem = spriteCache.get(fallbackType);
        if (cachedItem !== undefined) {
          info = cachedItem;
        } else {
          const res = loadSpriteLookup(fallbackType);
          if (res.kind === "ready") {
            spriteCache.set(fallbackType, res.info);
            info = res.info;
          }
        }
      }
    }

    const ops = getOps();
    if (imgId === 0) imgId = attachNativeImage(hostId);
    if (!info) {
      ops.setImage(imgId, -1);
      ops.setProp(imgId, P_DISPLAY, 1);
      return;
    }
    const pad = size >= 40 ? 5 : 3;
    const maxDim = Math.max(8, size - pad * 2);
    const scale = Math.min(maxDim / info.width, maxDim / info.height);
    const drawW = Math.max(4, Math.round(info.width * scale));
    const drawH = Math.max(4, Math.round(info.height * scale));
    const left = Math.floor((size - drawW) / 2);
    const top = Math.floor((size - drawH) / 2);

    ops.setProp(imgId, P_INSET_L, left);
    ops.setProp(imgId, P_INSET_T, top);
    ops.setProp(imgId, P_WIDTH, drawW);
    ops.setProp(imgId, P_HEIGHT, drawH);
    ops.setProp(imgId, P_DISPLAY, 0);
    ops.setImage(imgId, info.handle);
  };

  createRenderEffect(applyBoss);

  onCleanup(() => {
    alive = false;
    if (imgId > 0) {
      getOps().destroyNode(imgId);
      imgId = 0;
    }
  });

  return (
    <VStack
      width={props.size}
      height={props.size}
      background={props.grayed ? "#474645" : "#1d2b44"}
      borderColor={props.grayed ? "#7d776e" : "#3e2514"}
      borderWidth={2}
      ref={(inst: Instance) => {
        hostId = inst.node.id;
        applyBoss();
      }}
    />
  );
}

/** Dark-navy pixel item slot displaying the real Terraria item texture with preserved aspect ratio. */
export function SpriteSlot(props: { itemType: number; size: number; unframed?: boolean }) {
  let imgId = 0;
  let hostId = 0;
  let alive = true;
  let generation = 0;
  let currentWaiter: (() => void) | null = null;

  const clearWaiter = () => {
    if (currentWaiter) {
      waitingForGame.delete(currentWaiter);
      currentWaiter = null;
    }
  };

  const applyTexture = (info: TextureInfo | null, size: number) => {
    if (!alive || hostId === 0) return;
    const ops = getOps();
    if (imgId === 0) imgId = attachNativeImage(hostId);
    if (!info) {
      ops.setImage(imgId, -1);
      ops.setProp(imgId, P_DISPLAY, 1);
      return;
    }
    const pad = props.unframed ? 0 : size >= 40 ? 6 : 3;
    const maxDim = Math.max(8, size - pad * 2);
    const scale = Math.min(maxDim / info.width, maxDim / info.height);
    const drawW = Math.max(4, Math.round(info.width * scale));
    const drawH = Math.max(4, Math.round(info.height * scale));
    const left = Math.floor((size - drawW) / 2);
    const top = Math.floor((size - drawH) / 2);

    ops.setProp(imgId, P_INSET_L, left);
    ops.setProp(imgId, P_INSET_T, top);
    ops.setProp(imgId, P_WIDTH, drawW);
    ops.setProp(imgId, P_HEIGHT, drawH);
    ops.setProp(imgId, P_DISPLAY, 0);
    ops.setImage(imgId, info.handle);
  };

  const resolveNow = (itemType: number, size: number, myGen: number) => {
    if (!alive || myGen !== generation) return;
    const res = loadSpriteLookup(itemType);
    if (res.kind === "ready") {
      spriteCache.set(itemType, res.info);
      applyTexture(res.info, size);
      return;
    }
    if (res.kind === "missing") {
      spriteCache.set(itemType, null);
      applyTexture(null, size);
      return;
    }
    // Live game mode: FNA main thread will upload TextureAssets.Item[itemType] next frame
    applyTexture(null, size);
    const waiter = () => {
      currentWaiter = null;
      resolveNow(itemType, size, myGen);
    };
    currentWaiter = waiter;
    waitingForGame.add(waiter);
  };

  const update = () => {
    // Always read reactive props BEFORE the hostId guard so Solid tracks them!
    const itemType = props.itemType;
    const size = props.size;
    clearWaiter();
    if (!alive || hostId === 0) return;

    const myGen = ++generation;
    if (itemType <= 0) {
      applyTexture(null, size);
      return;
    }

    // Fast path: already cached in JS (zero FFI call, instant display!)
    if (spriteCache.has(itemType)) {
      applyTexture(spriteCache.get(itemType) ?? null, size);
      return;
    }

    // Cache miss: always defer PNG decode to the frame-budgeted queue so search/filter/tab frames
    // do ZERO synchronous image decoding and unshown/replaced items are cancelled before loading.
    applyTexture(null, size);
    pendingQueue.push(() => {
      if (!alive || myGen !== generation) return;
      if (spriteCache.has(itemType)) {
        applyTexture(spriteCache.get(itemType) ?? null, size);
        return;
      }
      uploadsThisFrame++;
      resolveNow(itemType, size, myGen);
    });
  };

  createRenderEffect(update);

  onCleanup(() => {
    alive = false;
    clearWaiter();
    if (imgId > 0) {
      getOps().destroyNode(imgId);
      imgId = 0;
    }
  });

  return (
    <VStack
      width={props.size}
      height={props.size}
      background={props.unframed ? undefined : "#1d2b44"}
      borderColor="#3e2514"
      borderWidth={props.unframed ? 0 : 2}
      ref={(inst: Instance) => {
        hostId = inst.node.id;
        update();
      }}
    />
  );
}
