// 流程图骨架：左侧一条主线串起序号牌，每一步是横着的一排格子，阶段之间用贯穿的分隔线。
import { createMemo, For, Index, Show } from "solid-js";
import { HStack, Text, VStack, ZStack, type Instance } from "@pocketjs/framework/ui";
import { F } from "../fonts.ts";
import { At, Box, Gradual, Label, Mark, ModTag, type Child, type Progress } from "../kit.tsx";
import type { ModStyle } from "../mods.ts";

export const CHART_WIDTH = 598;
const RAIL = 58;
const SPINE = 19;
const GAP = 16;
const LINE = { done: "#4c8255", now: "#c98a1b", idle: "#c9ab78" } as const;

/** 每行三格，一条横线从主线接到这一行最后一格。 */
export function CellRows<T>(props: { each: readonly T[]; line?: keyof typeof LINE; gapY?: number; children: (item: T) => Child }) {
  const rows = createMemo(() => {
    const out: T[][] = [];
    for (let i = 0; i < props.each.length; i += 3) out.push(props.each.slice(i, i + 3));
    return out;
  });
  const cellWidth = (props.line ? CHART_WIDTH - RAIL - 2 : 0);
  return (
    <VStack spacing={props.gapY ?? 30}>
      <Index each={rows()}>
        {(row) => (
          <ZStack>
            <Show when={props.line}>{(line) => (
              <At x={0} y={26}><Box width={Math.round((row().length - 1) * (cellWidth + GAP) / 3) + 20} height={3} fill={LINE[line()]} /></At>
            )}</Show>
            <HStack align="stretch" spacing={props.line ? GAP : 11}>
              <Gradual each={row()}>{(item) => props.children(item)}</Gradual>
              <For each={[1, 2].slice(row().length - 1)}>{() => <VStack grow={1} />}</For>
            </HStack>
          </ZStack>
        )}
      </Index>
    </VStack>
  );
}

export interface RungProps {
  state: Progress;
  badge: string;
  /** 走到过这里，主线画成绿色 */
  reached: boolean;
  first?: boolean;
  last?: boolean;
  /** 给出后整排放进红头卡片，表示当前这一步 */
  head?: string;
  note?: string;
  /** 从主线接到内容的横线高度；格子行自己画横线 */
  arm?: number;
  children: Child;
  ref?: (instance: Instance) => void;
}

export function Rung(props: RungProps) {
  const badgeY = () => props.head ? 0 : (props.arm ?? 27) - 14;
  const size = () => props.head ? 35 : 29;
  return (
    <ZStack ref={props.ref}>
      <Show when={!props.last} fallback={<At x={SPINE} y={0}><Box width={3} height={20} fill={props.reached ? LINE.done : LINE.idle} /></At>}>
        <HStack align="stretch" padding={[props.first ? 14 : 0, 0, 0, SPINE]}><VStack width={3} background={props.reached ? LINE.done : LINE.idle} /></HStack>
      </Show>
      <Show when={props.head || props.arm !== undefined || props.state}>
        <At x={SPINE + 3} y={props.head ? 16 : (props.arm ?? 26)}>
          <Box width={RAIL - SPINE - 3} height={3} fill={props.head ? "#8b2323" : props.reached ? LINE.done : props.state === "now" ? LINE.now : LINE.idle} />
        </At>
      </Show>
      <VStack padding={[0, 2, props.last ? 20 : 58, RAIL]}>
        <Show when={props.head} fallback={props.children}>
          <VStack part="card" variant="card" padding={2}>
            <HStack part="card" variant="head.now" height={34} padding={[0, 13, 2, 13]} spacing={8}>
              <Mark name="diamond" size={8} tone="accent" />
              <Label text={props.head!} face={F.h2} />
              <Label text={props.note ?? ""} tone="muted" />
            </HStack>
            <VStack padding={[16, 13, 18, 13]}>{props.children}</VStack>
          </VStack>
        </Show>
      </VStack>
      <At x={props.head ? 3 : 6} y={badgeY()}>
        <VStack part="card" variant={`${props.head ? "seal" : "badge"}.${props.state}`} width={size()} height={size()} align="center" justify="center">
          <Label text={props.badge} face={props.head ? F.h2 : F.body} />
        </VStack>
      </At>
    </ZStack>
  );
}

export const BAR = {
  past: { fill: "#8fae84", edge: "#3f6b47" },
  now: { fill: "#d4a03a", edge: "#641617" },
  later: { fill: "#d9b878", edge: "#7a5530" },
} as const;

export const Stud = (props: { bar: { fill: string; edge: string } }) => <Mark name={`stud:${props.bar.fill}:${props.bar.edge}`} size={13} />;

/** 贯穿整幅的分隔线，两端各一颗菱形钉，中间一块切角牌子。 */
export function Divider(props: { state: Progress; title: string; note?: string; reached: boolean; first?: boolean; ref?: (instance: Instance) => void }) {
  const bar = (side: "left" | "right") => (
    <ZStack grow={1} height={28}>
      <VStack padding={side === "left" ? [12, 0, 11, 7] : [12, 7, 11, 0]}>
        <VStack height={5} background={BAR[props.state].fill} borderColor={BAR[props.state].edge} borderWidth={1} />
      </VStack>
      <VStack anchor={side === "left" ? "topLeading" : "topTrailing"} padding={[8, 0, 0, 0]}>
        <Stud bar={BAR[props.state]} />
      </VStack>
    </ZStack>
  );
  return (
    <ZStack ref={props.ref}>
      <HStack align="stretch" padding={[props.first ? 14 : 0, 0, 0, SPINE]}><VStack width={3} background={props.reached ? LINE.done : LINE.idle} /></HStack>
      <VStack padding={[0, 0, 46, 0]}>
        <HStack>
          {bar("left")}
          <HStack part="card" variant={`plaque.${props.state}`} height={28} padding={[1, 16, 0, 16]} spacing={8}>
            <Show when={props.state === "now"}><Mark name="diamond" size={8} tone="accent" /></Show>
            <Label text={props.title} face={F.h2} />
            <Show when={props.note}><Label text={props.note!} /></Show>
            <Show when={props.state === "now"}><Mark name="diamond" size={8} tone="accent" /></Show>
          </HStack>
          {bar("right")}
        </HStack>
      </VStack>
    </ZStack>
  );
}

export const Tick = () => (
  <VStack anchor="topTrailing" width={18} height={18} align="center" justify="center" background="#4c8255"><Label text="✓" face={F.small} color="#ffffff" /></VStack>
);

/** 流程图里的一格：左边整块图标，右边名字和来源。 */
export function Cell(props: { state: Progress; icon: Child; name: string; mod: ModStyle; note?: string; selected: boolean; onPress: () => void }) {
  return (
    <ZStack grow={1} height={54}>
      <HStack part="card" variant={`cell.${props.state}`} selected={props.selected} padding={[0, 7, 0, 7]} spacing={9} onPress={props.onPress}>
        <VStack opacity={props.state === "past" ? 0.8 : 1}>{props.icon}</VStack>
        <VStack grow={1} spacing={2}>
          <Label text={props.name} face={F.strong} />
          <HStack spacing={5}>
            <ModTag mod={props.mod} dim={props.state === "later"} />
            <Show when={props.note}><Label text={props.note!} face={F.small} tone="muted" grow={1} /></Show>
          </HStack>
        </VStack>
      </HStack>
      <Show when={props.state === "past"}><Tick /></Show>
    </ZStack>
  );
}

export function Gate(props: { state: Progress; icon: Child; name: string; mod: ModStyle; note: string; small?: boolean; selected?: boolean; onPress: () => void }) {
  return (
    <ZStack height={props.small ? 44 : 66}>
      <HStack part="card" variant={`gate.${props.state}`} selected={props.selected} padding={[0, 16, 0, 9]} spacing={props.small ? 10 : 13} onPress={props.onPress}>
        {props.icon}
        <VStack grow={1}>
          <HStack spacing={8}>
            <Label text={props.name} face={props.small ? F.strong : F.h1} />
            <ModTag mod={props.mod} />
          </HStack>
          <Show when={!props.small}><Label text={props.note} tone="muted" /></Show>
        </VStack>
        <Show when={props.small}><Label text={props.note} tone="muted" /></Show>
      </HStack>
      <Show when={props.state === "past"}><Tick /></Show>
    </ZStack>
  );
}

export const Heading = (props: { text: string }) => <VStack padding={[16, 0, 4, 0]}><Label text={props.text} face={F.h2} /></VStack>;
export const Note = (props: { text: string }) => <Text role={F.body} tone="muted">{props.text}</Text>;
