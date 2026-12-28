import { createRenderEffect, onCleanup } from "solid-js";
import { getOps } from "@pocketjs/framework";
import { MapGesture } from "./mapGesture.ts";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import { VStack, type Instance } from "@pocketjs/framework/ui";
import {
  bindSprite,
  itemRef,
  pollMapGesture,
  renderOreMapInfo,
} from "./bridge.ts";
import { PLACE_ICONS } from "./data/biomes.ts";
import { ALL_BOSSES } from "./data/bosses.ts";
import { TOWN_NPCS } from "./data/npcs.ts";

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

/** 矿脉地图：原生画成六块贴图拼接，滚轮以光标为中心缩放，左键拖动，点一下选中矿块。 */
export function OreMap(props: {
  oreId: string;
  rev: number;
  width: number;
  height: number;
  zoom: number;
  centerX: number;
  centerY: number;
  wide: number;
  /** 用金角框住的矿块 [x, y]，路线也改为指向它 */
  focus?: number[];
  onViewChange: (zoom: number, cx: number, cy: number) => void;
  /** 在地图上原地点了一下，u、v 是占窗口的比例 */
  onTap?: (u: number, v: number) => void;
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
    const wide = props.wide;
    const focus = props.focus;
    void _rev;
    if (!alive || hostId === 0) return;

    const ops = getOps();
    const handles = oreId ? renderOreMapInfo(oreId, zoom, cx, cy, wide, focus) : [];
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
    const view = gesture.apply(props.zoom, props.centerX, props.centerY, events, props.wide);
    props.onViewChange(...view);
    if (gesture.tap) props.onTap?.(...gesture.tap);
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

/** 图标节点跟着组件走，贴图句柄归原生缓存。 */
function Slot(props: { spriteKey: number; size: number; frame?: number; pad?: number }) {
  let image = 0;
  const update = () => {
    const { spriteKey, size } = props;
    const frame = props.frame ?? 0;
    const inset = frame + (props.pad ?? 0);
    if (!image) return;
    const ops = getOps();
    ops.setImage(image, -1);
    ops.setProp(image, P_INSET_L, inset);
    ops.setProp(image, P_INSET_T, inset);
    ops.setProp(image, P_WIDTH, size - 2 * inset);
    ops.setProp(image, P_HEIGHT, size - 2 * inset);
    ops.setProp(image, P_DISPLAY, 0);
    bindSprite(image, spriteKey || UNKNOWN);
  };

  createRenderEffect(update);
  onCleanup(() => {
    if (!image) return;
    bindSprite(image, 0);
    getOps().destroyNode(image);
    image = 0;
  });

  return (
    <VStack
      width={props.size}
      height={props.size}
      background={props.frame === undefined ? undefined : "#1f2b40"}
      borderColor={props.frame ? "#2b1609" : undefined}
      borderWidth={props.frame ?? 0}
      ref={(host: Instance) => {
        image = attachNativeImage(host.node.id);
        update();
      }}
    />
  );
}

const slotFrame = (size: number) => size >= 28 ? { frame: 2, pad: size >= 40 ? 4 : 2 } : { frame: 1, pad: 1 };

// 贴图编号的分段见 native/src/sprites.rs 的 is_gray。
const GRAY_ITEMS = -1_000_000;
const NPC_HEADS = -10_001;
const COMPASSES = -20_001;
const MONSTERS = -40_000;
/** 问号，没有图时用它占位，空着像坏了。游戏里没有对应贴图时，原生端也会换成它。 */
const UNKNOWN = -30_001;

/** 罗盘，红针指向 angle（正东为 0，顺时针）。原生端按 5° 一档画好；贴图四周留了 9 的空边。 */
export function Compass(props: { angle: number }) {
  return <Slot spriteKey={COMPASSES - (Math.round(props.angle / 5) + 72) % 72} size={46} pad={-9} />;
}

export function ItemIcon(props: { itemType: number; size: number; gray?: boolean; bare?: boolean }) {
  const key = () => props.itemType <= 0 ? 0 : props.gray ? GRAY_ITEMS - props.itemType : props.itemType;
  return <Slot spriteKey={key()} size={props.size} {...(props.bare ? {} : slotFrame(props.size))} />;
}

export function BossIcon(props: { bossId: string; size: number; gray?: boolean }) {
  const key = () => {
    const index = ALL_BOSSES.findIndex((boss) => boss.id === props.bossId);
    return index < 0 ? 0 : -(index * 2 + (props.gray ? 2 : 1));
  };
  return <Slot spriteKey={key()} size={props.size} {...slotFrame(props.size)} />;
}

/** 地形、空岛这类地方，用代表它的物品。 */
export const PlaceIcon = (props: { id: string; size: number }) => <ItemIcon itemType={itemRef(PLACE_ICONS[props.id] ?? "")?.itemType ?? 0} size={props.size} />;

/** 怪物贴图的第一帧。 */
export function MonsterIcon(props: { npcType: number; size: number }) {
  return <Slot spriteKey={props.npcType > 0 ? MONSTERS - props.npcType : 0} size={props.size} {...slotFrame(props.size)} />;
}

export function NpcIcon(props: { name: string; size: number }) {
  const key = () => {
    const index = TOWN_NPCS.findIndex((npc) => npc.name === props.name);
    return index < 0 ? 0 : NPC_HEADS - index;
  };
  return <Slot spriteKey={key()} size={props.size} {...slotFrame(props.size)} />;
}
