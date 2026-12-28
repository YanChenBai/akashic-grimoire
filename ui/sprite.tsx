import { createRenderEffect, onCleanup } from "solid-js";
import { getOps } from "@pocketjs/framework";
import { MapGesture } from "./mapGesture.ts";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import { HStack, Text, VStack, ZStack, type Instance } from "@pocketjs/framework/ui";
import {
  ALL_BOSSES,
  bindSprite,
  pollMapGesture,
  renderOreMapInfo,
} from "./bridge.ts";

const NODE_IMAGE = 2;
const P_WIDTH = 1;
const P_HEIGHT = 2;
const P_POS_TYPE = 24;
const P_INSET_T = 25;
const P_INSET_L = 28;
const P_DISPLAY = 29;
const P_HIT_PASS = 32;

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

/** Renders the interactive 1536x768 parchment ore/treasure map with cursor-anchored wheel zoom & left-drag pan. */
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
  const tiles: number[] = [];
  let hostId = 0;
  let alive = true;
  const gesture = new MapGesture();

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
    const handles = oreId ? renderOreMapInfo(oreId, zoom, cx, cy) : [];
    // Round shared edges once so adjacent textures meet even at odd widths.
    const split = Math.round(h * 2 / 3);
    for (let i = 0; i < 6; i++) {
      const id = tiles[i] ?? (tiles[i] = attachNativeImage(hostId));
      const col = i % 3;
      const left = Math.round(w * col / 3);
      ops.setProp(id, P_INSET_L, left);
      ops.setProp(id, P_INSET_T, i < 3 ? 0 : split);
      ops.setProp(id, P_WIDTH, Math.round(w * (col + 1) / 3) - left);
      ops.setProp(id, P_HEIGHT, i < 3 ? split : h - split);
      ops.setProp(id, P_DISPLAY, handles.length === 6 ? 0 : 1);
      ops.setImage(id, handles[i] ?? -1);
    }
  };

  createRenderEffect(paint);

  onFrame(() => {
    if (!alive || !tiles.length) return;
    const events = pollMapGesture(tiles[0]!, props.width, props.height);
    if (!events.length) return;
    const view = gesture.apply(props.zoom, props.centerX, props.centerY, events);
    props.onViewChange(...view);
  });

  onCleanup(() => {
    alive = false;
    pollMapGesture(-1);
    for (const id of tiles) getOps().destroyNode(id);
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

// Image nodes follow Solid ownership, while the native cache owns all texture handles.
function LiveSlot(props: {
  spriteKey: number;
  fallback?: number;
  size: number;
  unframed?: boolean;
  gray?: boolean;
}) {
  let image = 0;
  const update = () => {
    const key = props.spriteKey;
    const fallback = props.fallback ?? 0;
    const size = props.size;
    const pad = props.unframed ? 0 : size >= 40 ? 6 : 3;
    if (!image) return;
    const ops = getOps();
    ops.setImage(image, -1);
    ops.setProp(image, P_INSET_L, pad);
    ops.setProp(image, P_INSET_T, pad);
    ops.setProp(image, P_WIDTH, size - 2 * pad);
    ops.setProp(image, P_HEIGHT, size - 2 * pad);
    ops.setProp(image, P_DISPLAY, 0);
    bindSprite(image, key, fallback);
  };

  createRenderEffect(update);
  onCleanup(() => {
    if (!image) return;
    bindSprite(image, 0);
    getOps().destroyNode(image);
    image = 0;
  });

  return (
    <VStack width={props.size} height={props.size}
      background={props.unframed ? undefined : props.gray ? "#474645" : "#1d2b44"}
      borderColor={props.gray ? "#7d776e" : "#3e2514"}
      borderWidth={props.unframed ? 0 : 2}
      ref={(host: Instance) => {
        image = attachNativeImage(host.node.id);
        update();
      }}
    />
  );
}

export function SpriteSlot(props: { itemType: number; size: number; unframed?: boolean }) {
  return <LiveSlot spriteKey={Math.max(0, props.itemType)} size={props.size} unframed={props.unframed} />;
}

export function BossSlot(props: { bossId: string; fallbackItemType: number; size: number; grayed?: boolean }) {
  const key = () => {
    const index = ALL_BOSSES.findIndex((boss) => boss.id === props.bossId);
    return index < 0 ? props.fallbackItemType : -(index * 2 + (props.grayed ? 2 : 1));
  };
  return <LiveSlot spriteKey={key()} size={props.size} fallback={props.fallbackItemType} gray={props.grayed} />;
}
