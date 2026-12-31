// 全书共用的组件。物品、Boss、NPC 和晶塔只有 Chip 一种写法：左右排（默认）、上下排、正文里的小号。
import { type Accessor, createComputed, createMemo, createSignal, For, Index, onCleanup, Show, untrack, type JSX } from "solid-js";
import { pointer } from "@pocketjs/framework/input";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import { Glyph, HStack, Scroll, Text, VStack, ZStack, type Face, type GlyphName, type Instance, type ScrollHandle, type Tone } from "@pocketjs/framework/ui";
import { itemRef, monsterNamed, unseen, type MonsterHit } from "./bridge.ts";
import { placeId } from "./data/biomes.ts";
import { bossOf } from "./data/bosses.ts";
import { npcOf, PYLONS } from "./data/npcs.ts";
import { Grid, Prose, Wrap } from "./flow.ts";
import { F } from "./fonts.ts";
import { fillIn, later, restThisFrame, Shown, useShown } from "./frames.ts";
import { HoldRepeat, type Pace } from "./holdRepeat.ts";
import { breakClauses, linkify, type LinkKind } from "./links.ts";
import { itemMod, modNamed, modStyle, type ModStyle } from "./mods.ts";
import { BossIcon, ItemIcon, MonsterIcon, NpcIcon, PlaceIcon } from "./sprite.tsx";
import { app } from "./state.ts";
import type { MarkName } from "./theme.ts";

export type Progress = "past" | "now" | "later";
export type Child = JSX.Element;

/**
 * 和 Show 一样，但内容拿到的值在消失那一刻仍是最后一次的。
 * 扫描结果随时会变少，内容里的计算可能比它自己被移除先跑，直接用 Show 会读到空值报错。
 */
export function Held<T extends object>(props: { when: T | undefined; fallback?: Child; children: (value: () => T) => Child }) {
  const last = createMemo<T | undefined>((before) => props.when ?? before);
  return <Show when={props.when !== undefined} fallback={props.fallback}>{props.children(last as () => T)}</Show>;
}

/** 稍后再搭的一块。`last` 用在首屏以下，等看得见的都搭完才轮到它。 */
export function Later(props: { last?: boolean; children: Child }) {
  const [ready, setReady] = createSignal(false);
  let waiting = props.last;
  onCleanup(later(() => {
    if (waiting) {
      waiting = false;
      return "later";
    }
    setReady(true);
  }, useShown()));
  return <Show when={ready()}>{props.children}</Show>;
}

/** 分帧搭的列表，每次摆上 step 个。换了内容也一个个换，没轮到的先留着原来的。 */
export function Gradual<T>(props: { each: readonly T[]; step?: number; /** 又摆上几个之后 */ onFill?: () => void; children: (item: T, index: Accessor<number>) => Child }) {
  const shown = useShown();
  // 传进来的条件表达式每读一次都会新建一个不释放的计算，所以只在这里读
  const each = createMemo(() => props.each);
  const [placed, setPlaced] = createSignal<readonly T[]>([]);
  let cancel: (() => void) | undefined;
  const fill = () => {
    setPlaced((old) => fillIn(each(), old, props.step ?? 1));
    props.onFill?.();
    if (placed() !== each()) return "later";
    cancel = undefined;
  };
  createComputed(() => {
    const all = each();
    if (untrack(() => setPlaced((old) => fillIn(all, old, 0))) !== all) cancel ??= later(fill, shown);
  });
  onCleanup(() => cancel?.());
  return <For each={placed()}>{props.children}</For>;
}

/**
 * 一组只露出一页的页面。搭好的停在原处，换回来马上就能看；`ahead` 为真时，空闲时把没看过的也搭好。
 * 页面里的子页等这一页露过面才搭：流程的几张图很占内存，不去看就不用搭。
 */
export function Views<T extends string>(props: { ids: readonly T[]; value: T; ahead?: boolean; children: (id: T) => Child }) {
  const outer = useShown();
  const value = createMemo(() => props.value);
  const [built, setBuilt] = createSignal<readonly T[]>([]);
  const build = (id: T) => { if (!built().includes(id)) setBuilt((ids) => [...ids, id]); };
  createComputed(() => {
    const id = value();
    untrack(() => {
      if (built().length && outer()) restThisFrame();
      build(id);
    });
  });
  let cancel: (() => void) | undefined;
  createComputed(() => {
    if (props.ahead && outer()) cancel ??= later(() => {
      const next = props.ids.find((id) => !built().includes(id));
      if (next === undefined) return;
      build(next);
      return "later";
    }, () => false);
  });
  onCleanup(() => cancel?.());
  return (
    <ZStack grow={1}>
      <For each={built()}>
        {(id) => (
          <VStack parked={value() !== id}>
            <Shown.Provider value={() => outer() && value() === id}><Later>{props.children(id)}</Later></Shown.Provider>
          </VStack>
        )}
      </For>
    </ZStack>
  );
}

/** 按下就算，不等松开。跟着来的那次点击不重复算；手柄确认没有按下这一步，仍走 onPress。 */
export function atOnce(run: () => void) {
  let taken = false;
  return {
    down: () => {
      taken = true;
      run();
    },
    press: () => {
      if (!taken) run();
      taken = false;
    },
  };
}

export const Mark = (props: { name: MarkName | `stud:${string}`; size: number; color?: string; tone?: Tone }) => (
  <Glyph glyph={props.name as GlyphName} size={props.size} color={props.color} tone={props.tone} />
);

export const Label = (props: { text: string | number; face?: Face; tone?: Tone; color?: string; lines?: number; align?: "left" | "center" | "right"; width?: number; grow?: number }) => (
  <Text role={props.face ?? F.body} tone={props.tone} color={props.color} lines={props.lines ?? 1} align={props.align} width={props.width} grow={props.grow}>
    {props.text}
  </Text>
);

export const Note = (props: { text: string }) => <Text role={F.body} tone="muted">{breakClauses(props.text)}</Text>;

/** 没有中文名的模组只有内部名，太长会把旁边的物品名挤没 */
const brief = (label: string) => label.length > 12 ? `${label.slice(0, 11)}…` : label;
export function ModTag(props: { mod: ModStyle; dim?: boolean }) {
  return (
    <HStack height={16} padding={[0, 4, 0, 4]} background={props.mod.fill} borderColor={props.mod.border} borderWidth={1} opacity={props.dim ? 0.7 : 1}>
      <Label text={brief(props.mod.label)} face={F.small} color={props.mod.ink} />
    </HStack>
  );
}

export function Button(props: { label: string; onPress: () => void; onDown?: () => void; primary?: boolean; disabled?: boolean; width?: number; small?: boolean; ref?: (instance: Instance) => void }) {
  return (
    <HStack part="button" variant={props.primary ? "filled" : undefined} height={props.small ? 20 : 26} width={props.width} padding={props.width ? 0 : props.small ? [0, 6, 0, 6] : [0, 9, 0, 9]} justify="center"
      disabled={props.disabled} onPress={props.onPress} onDown={props.onDown} ref={props.ref}>
      <Label text={props.label} face={props.small ? (props.primary ? F.smallBold : F.small) : props.primary ? F.strong : F.body} />
    </HStack>
  );
}

/** 点一下走一步，按住就连续走，越按越快。松手、移出按钮或到头就停。`nth` 是按住后的第几次，点一下是 0。 */
export function HoldButton(props: { label: string; disabled: boolean; primary?: boolean; width?: number; pace?: Pace; onStep: (step: number, nth: number) => void }) {
  const repeat = new HoldRepeat(props.pace);
  const shown = useShown();
  let button: Instance | undefined;
  let held = false;
  // 手抖几个像素框架就当成拖动，不再算按着，所以按下之后自己看鼠标还在不在按钮上
  const over = () => {
    const at = pointer();
    if (!at?.buttons) return false;
    const { x, y, w, h } = button!.frame();
    return at.x >= x && at.x < x + w && at.y >= y && at.y < y + h;
  };
  onFrame(() => {
    if (!button) return;
    held = (held || button.pressed) && !props.disabled && shown() && !unseen() && over();
    const step = repeat.frame(held);
    if (step) props.onStep(step, repeat.count);
  });
  return <Button label={props.label} width={props.width} primary={props.primary} disabled={props.disabled} ref={(instance) => { button = instance; }}
    onPress={() => { if (repeat.clicked()) props.onStep(1, 0); }} />;
}

/** 一排互斥的按钮。 */
export function Segments<T extends string | number>(props: { options: readonly (readonly [T, string])[]; value: T; onSelect: (value: T) => void }) {
  return (
    <Wrap gap={8}>
      <Index each={props.options}>
        {(option) => {
          const { down, press } = atOnce(() => props.onSelect(option()[0]));
          return <Button label={option()[1]} primary={props.value === option()[0]} onDown={down} onPress={press} />;
        }}
      </Index>
    </Wrap>
  );
}

/** 二级标签：切角书签，底下一条分割线，选中项深红底。 */
export function TabBar<T extends string>(props: { options: readonly (readonly [T, string])[]; value: T; onSelect: (value: T) => void; children?: Child }) {
  return (
    <VStack>
      <HStack height={33} align="end" spacing={5}>
        <Index each={props.options}>
          {(option) => {
            const on = () => props.value === option()[0];
            const { down, press } = atOnce(() => props.onSelect(option()[0]));
            return (
              <HStack part="card" variant="tab" selected={on()} height={on() ? 30 : 26} padding={on() ? [1, 13, 0, 11] : [1, 13, 0, 13]} spacing={6} onDown={down} onPress={press}>
                <Show when={on()}><Mark name="diamond" size={8} tone="accent" /></Show>
                <Label text={option()[1]} face={on() ? F.strong : F.body} />
              </HStack>
            );
          }}
        </Index>
        <HStack grow={1} height={33} justify="end" spacing={8}>{props.children}</HStack>
      </HStack>
      <VStack height={1} background="#8d6335" />
    </VStack>
  );
}

export type ChipKind = LinkKind;
export interface ChipProps {
  kind?: ChipKind;
  /** 物品名、怪物名、Boss id、NPC 名、晶塔 id 或地名 */
  target: string;
  /** 显示的名字，默认用正式名称 */
  label?: string;
  /** 已知物品或怪物编号时直接给，省一次按名字查找 */
  id?: string;
  itemType?: number;
  form?: "row" | "stack" | "inline";
  /** 左右排时撑满整行，children 靠右 */
  wide?: boolean;
  count?: number;
  noMod?: boolean;
  height?: number;
  onPress?: () => void;
  children?: Child;
}

interface Subject {
  label: string;
  mod?: ModStyle;
  icon: (size: number) => Child;
  open?: () => void;
}

function subjectOf(props: ChipProps): Subject {
  const { target } = props;
  const item = (name: string, open: (id: string) => void): Subject => {
    const ref = props.id ? { id: props.id, itemType: props.itemType ?? 0 } : itemRef(name);
    return {
      label: name,
      mod: ref ? itemMod(ref.id) : undefined,
      icon: (size) => <Show when={ref?.itemType}><ItemIcon itemType={ref!.itemType} size={size} /></Show>,
      open: ref ? () => open(ref.id) : undefined,
    };
  };
  switch (props.kind ?? "item") {
    case "boss": {
      const boss = bossOf(target);
      return { label: boss?.name ?? target, mod: boss && modStyle(boss.modKey), icon: (size) => <BossIcon bossId={target} size={size} />, open: () => app.openBoss(target) };
    }
    case "npc": {
      const npc = npcOf(target);
      return { label: target, mod: npc && modNamed(npc.mod), icon: (size) => <NpcIcon name={target} size={size} />, open: () => app.openNpc(target) };
    }
    case "monster": {
      const found = props.id ? { id: props.id, npcType: props.itemType ?? 0 } : monsterNamed(target);
      return {
        label: target,
        mod: found ? itemMod(found.id) : undefined,
        icon: (size) => <MonsterIcon npcType={found?.npcType ?? 0} size={size} />,
        open: found ? () => app.openMonster(found.id) : undefined,
      };
    }
    case "place":
      return { label: target, icon: (size) => <PlaceIcon id={placeId(target) ?? ""} size={size} />, open: () => app.showPlace(target) };
    case "pylon": {
      const pylon = PYLONS.find((entry) => entry.id === target)!;
      return item(pylon.name, () => app.openPylon(target));
    }
    default:
      return item(target, app.openItem);
  }
}

export function Chip(props: ChipProps) {
  const subject = createMemo(() => subjectOf(props));
  const label = () => props.label ?? subject().label;
  const press = () => props.onPress ?? subject().open;
  if (props.form === "stack") {
    return (
      <VStack part="card" variant="item" width={92} padding={[8, 4, 7, 4]} spacing={5} align="center" onPress={press()}>
        {subject().icon(26)}
        <Text role={F.body} align="center" lines={2}>{label()}</Text>
        <Show when={!props.noMod && subject().mod}>{(mod) => <ModTag mod={mod()} />}</Show>
        {props.children}
      </VStack>
    );
  }
  const inline = props.form === "inline";
  const height = props.height ?? (inline ? 22 : 25);
  const roomy = height >= 32;
  const icon = inline ? 16 : roomy ? 24 : 18;
  return (
    <HStack part="card" variant={inline ? "inline" : "item"} height={height} width={props.wide ? "fill" : undefined}
      padding={[0, inline ? 5 : roomy ? 11 : 6, 0, Math.floor((height - icon) / 2)]} spacing={inline ? 4 : roomy ? 9 : 5} onPress={press()}>
      {subject().icon(icon)}
      <Label text={label()} face={inline ? F.body : F.strong} />
      <Show when={props.count !== undefined}><Label text={`×${props.count}`} tone="muted" /></Show>
      <Show when={!inline && !props.noMod && subject().mod}>{(mod) => <ModTag mod={mod()} />}</Show>
      <Show when={props.wide}><VStack grow={1} /></Show>
      {props.children}
    </HStack>
  );
}

export const Chips = (props: { names: readonly string[]; kind?: ChipKind }) => (
  <Wrap gap={9}><Gradual each={props.names} step={2}>{(name) => <Chip kind={props.kind} target={name} />}</Gradual></Wrap>
);
export const ChipStacks = (props: { names: readonly string[] }) => (
  <Wrap gap={9} even><Gradual each={props.names} step={2}>{(name) => <Chip target={name} form="stack" />}</Gradual></Wrap>
);

/** 正文。提到的物品、怪物、Boss、NPC、晶塔自动变成条目。`monsters` 是已知会提到的怪物，不同模组有同名怪时以它为准。 */
export function Rich(props: { text: string; face?: Face; tone?: Tone; leading?: number; self?: string; grow?: number; monsters?: readonly MonsterHit[] }) {
  const parts = createMemo(() => linkify(breakClauses(props.text), props.self).map((part) => {
    if (typeof part === "string") return part;
    const monster = part.kind === "monster" ? props.monsters?.find((one) => one.name === part.target) : undefined;
    return (<Chip kind={part.kind} target={part.target} label={part.label} id={monster?.id} itemType={monster?.npcType} form="inline" />) as unknown as ReturnType<typeof Prose>;
  }));
  return <Prose parts={parts()} face={props.face} tone={props.tone} leading={props.leading} grow={props.grow} />;
}

/** 绝对定位的一小块。 */
export const At = (props: { x: number; y: number; children: Child }) => (
  <VStack anchor="topLeading" padding={[props.y, 0, 0, props.x]}>{props.children}</VStack>
);
const Box = (props: { width: number; height: number; fill: string }) => <VStack width={props.width} height={props.height} background={props.fill} />;

/** 页头深色牌子。 */
export function Plate(props: { icon: Child; title: string; mod?: ModStyle; sub?: Child; children?: Child }) {
  return (
    <HStack part="card" variant="plate" height={62} padding={[0, 10, 0, 8]} spacing={11}>
      {props.icon}
      <VStack grow={1}>
        <HStack spacing={8}>
          <Label text={props.title} face={F.h1} />
          <Show when={props.mod}>{(mod) => <ModTag mod={mod()} />}</Show>
        </HStack>
        <HStack spacing={6}>{props.sub}</HStack>
      </VStack>
      {props.children}
    </HStack>
  );
}

/** 带标题栏的面板。 */
export function Panel(props: { title: string; meta?: Child; action?: Child; children: Child; ref?: (instance: Instance) => void }) {
  return (
    <VStack part="card" variant="panel" padding={2} ref={props.ref}>
      <HStack part="card" variant="panelHead" height={34} padding={[0, 6, 2, 11]} spacing={9}>
        <Mark name="diamond" size={8} tone="accent" />
        <Label text={props.title} face={F.h2} />
        <HStack grow={1} spacing={8}>{props.meta}</HStack>
        {props.action}
      </HStack>
      {props.children}
    </VStack>
  );
}

/** 小节标题，后面拖一条细线。 */
export const Section = (props: { title: string; note?: string; children?: Child }) => (
  <HStack spacing={10} height={26}>
    <Label text={props.title} face={F.h2} />
    <VStack grow={1} height={1} background="#b99763" />
    <Show when={props.note}><Label text={props.note!} face={F.small} tone="muted" /></Show>
    {props.children}
  </HStack>
);

/** 条目和滚动条之间留的空，和条目左边一样宽。 */
export const SHELF_GAP = [0, 8, 0, 0] as const;

/** 侧栏木框。 */
export const Shelf = (props: { width?: number; grow?: number; children: Child }) => (
  <ShelfFrame width={props.width} grow={props.grow}>
    <Scroll grow={1} spacing={9} padding={SHELF_GAP}>{props.children}</Scroll>
  </ShelfFrame>
);
export const ShelfFrame = (props: { width?: number; grow?: number; children: Child }) => (
  <VStack part="card" variant="shelf" width={props.width} grow={props.grow} padding={[12, 5, 12, 8]}>{props.children}</VStack>
);

export function Entry(props: { icon?: Child; title: string; selected: boolean; dim?: boolean; /** 上下多留一些空，给带进度的条目用 */ roomy?: boolean; mod?: ModStyle; sub?: Child; trailing?: Child; onPress: () => void }) {
  const [top, bottom] = props.roomy ? [10, 11] : [5, 6];
  // 下面要读好几次，换选中项时整列都会重算
  const selected = createMemo(() => props.selected);
  return (
    <HStack part="card" variant="entry" selected={selected()} tone={props.dim ? "faint" : undefined} minHeight={40}
      padding={[top, props.roomy ? 12 : 8, bottom, (selected() ? 11 : 7) + (props.roomy ? 3 : 0)]} spacing={props.roomy ? 12 : 10} onPress={props.onPress}>
      <Show when={props.icon}><VStack opacity={props.dim && !selected() ? 0.55 : 1}>{props.icon}</VStack></Show>
      <VStack grow={1} spacing={props.roomy ? 8 : 3} opacity={props.dim && !selected() ? 0.6 : 1}>
        <Show when={props.roomy} fallback={<Label text={props.title} face={selected() ? F.strong : F.body} />}>
          <HStack spacing={8}>
            <Label grow={1} text={props.title} face={selected() ? F.strong : F.body} />
            <Show when={props.mod}>{(mod) => <ModTag mod={mod()} />}</Show>
          </HStack>
        </Show>
        {props.sub}
      </VStack>
      {props.trailing}
      <Show when={!props.roomy && props.mod}>{(mod) => <ModTag mod={mod()} dim={props.dim && !selected()} />}</Show>
    </HStack>
  );
}

/** 正在追踪的条目：外面一圈金框，底部一条写明状态。 */
export function Tracked(props: { on: boolean; label?: string; children: Child }) {
  return (
    <VStack background={props.on ? "#e8b64a" : undefined} borderColor={props.on ? "#5a3210" : undefined} borderWidth={props.on ? 1 : 0} padding={props.on ? 3 : 0}>
      {props.children}
      <Show when={props.on}>
        <HStack height={23} padding={[1, 0, 0, 12]} spacing={6}>
          <Mark name="diamond" size={8} color="#8b2323" />
          <Label text={props.label ?? "正在追踪"} face={F.smallBold} color="#3b2010" />
        </HStack>
      </Show>
    </VStack>
  );
}

export const Meter = (props: { value: number; height?: number; width?: number; grow?: number }) => (
  <HStack width={props.width} grow={props.grow} height={props.height ?? 6} background="#c7a975" borderColor="#8d6335" borderWidth={1} padding={1} align="stretch">
    <VStack grow={Math.max(0, Math.min(1, props.value))} background="#4c8255" />
    <VStack grow={1 - Math.max(0, Math.min(1, props.value))} />
  </HStack>
);

export const Stars = (props: { value: number; dark?: boolean }) => (
  <HStack spacing={0}>
    <Label text={"★".repeat(props.value)} color={props.dark ? "#e8b64a" : "#c07f12"} />
    <Label text={"★".repeat(Math.max(0, 5 - props.value))} color={props.dark ? "#6b4b2c" : "#c4a672"} />
  </HStack>
);

/** 已有 / 需要 */
export const Need = (props: { itemType: number; count: number }) => (
  <Label text={`${app.have(props.itemType)} / ${props.count}`} face={F.strong} tone={app.have(props.itemType) >= props.count ? "good" : "bad"} />
);

export function ListButton(props: { name: string; primary?: boolean }) {
  const ref = createMemo(() => itemRef(props.name));
  return (
    <Show when={ref()}>
      {(item) => (
        <Show when={app.goalOf(item().id)} fallback={<Button label="加入清单" primary={props.primary} onPress={() => app.addGoal(item().id)} />}>
          <Button label="在清单中 · 去看" onPress={() => { app.setGoalId(item().id); app.switchTab("tracker"); }} />
        </Show>
      )}
    </Show>
  );
}

export const Fact = (props: { name: string; children: Child }) => (
  <HStack align="start" padding={[6, 0, 6, 0]}>
    <VStack width={74} padding={[2, 0, 0, 0]}><Label text={props.name} tone="muted" /></VStack>
    <VStack grow={1} align="start">{props.children}</VStack>
  </HStack>
);

// ---------------------------------------------------------------------------
// 步骤列表
// ---------------------------------------------------------------------------

export interface Step {
  id: string;
  state: Progress;
  title: string;
  mod?: ModStyle;
  /** 展开后标题上方的小字 */
  eyebrow: string;
  /** 收起时右侧的说明 */
  note?: string;
  icon?: () => Child;
  action?: () => Child;
  body: string;
  tips?: readonly string[];
  /** 底栏，左边是 footLabel */
  foot?: () => Child;
  footLabel?: string;
}

const RAIL = 54;
const lineColor = "#a98350";

/** 同时只展开一步：展开的是整张卡片，其余退成一行。 */
export function Steps(props: { name: string; steps: readonly Step[]; initial?: string; scroll?: () => ScrollHandle | undefined }) {
  const open = () => {
    const chosen = app.openSteps[props.name];
    return chosen === undefined ? props.initial : chosen;
  };
  const toggle = (step: Step, card: Instance | undefined) => {
    app.setOpenSteps(props.name, open() === step.id ? null : step.id);
    const handle = props.scroll?.();
    if (!handle || !card) return;
    // 展开要等下一次排版才有高度
    queueMicrotask(() => handle.reveal({ y: contentTop(card, handle), h: Math.min(card.h, visibleHeight(handle) - 28) }, 14));
  };
  return (
    <VStack>
      <Gradual each={props.steps}>
        {(step, index) => {
          const isOpen = () => open() === step.id;
          const badge = () => step.state === "past" ? "✓" : String(index() + 1);
          let row: Instance | undefined;
          const center = () => isOpen() ? (index() ? 45 : 31) : 26;
          return (
            <ZStack ref={(instance: Instance) => { row = instance; }}>
              <HStack align="stretch" padding={[index() ? 0 : center(), 0, 0, 18]}>
                <Show when={index() < props.steps.length - 1} fallback={<VStack width={2} height={index() ? center() : 0} alignSelf="start" background={lineColor} />}>
                  <VStack width={2} background={lineColor} />
                </Show>
              </HStack>
              <Show when={isOpen()} fallback={
                <HStack part="card" variant="stepRow" height={52} padding={[0, 10, 0, 7]} spacing={9} onPress={() => toggle(step, row)}>
                  <VStack part="card" variant={`badge.${step.state}`} width={24} height={24} align="center" justify="center">
                    <Label text={badge()} />
                  </VStack>
                  <HStack grow={1} padding={[0, 0, 0, RAIL - 40]} spacing={9}>
                    <Label text={step.title} tone={step.state === "now" ? undefined : "muted"} />
                    <Show when={step.mod}>{(mod) => <ModTag mod={mod()} />}</Show>
                    <Label grow={1} text={step.note ?? ""} face={F.small} tone="faint" />
                    <Label text="展开" face={F.small} tone="faint" />
                  </HStack>
                </HStack>
              }>
                <VStack padding={[index() ? 18 : 4, 4, 30, RAIL]}>
                  <VStack part="card" variant="card" padding={2}>
                    <HStack part="card" variant={`head.${step.state}`} minHeight={56} padding={[5, 12, 8, 12]} spacing={12} onPress={() => toggle(step, row)}>
                      {step.icon?.()}
                      <VStack grow={1}>
                        <Label text={step.eyebrow} tone="accent" />
                        <HStack spacing={8}>
                          <Label text={step.title} face={F.h1} />
                          <Show when={step.mod}>{(mod) => <ModTag mod={mod()} />}</Show>
                        </HStack>
                      </VStack>
                      {step.action?.()}
                      <Label text="收起" face={F.small} tone="faint" />
                    </HStack>
                    <VStack padding={[12, 14, 14, 14]} spacing={12}>
                      <Rich text={step.body} face={F.lead} leading={26} />
                      <Show when={step.tips?.length}>
                        <VStack spacing={8}>
                          <For each={step.tips}>
                            {(tip) => (
                              <HStack align="start" spacing={9}>
                                <VStack padding={[8, 0, 0, 0]}><Mark name="diamond" size={7} color="#c98a1b" /></VStack>
                                <Rich grow={1} text={tip} />
                              </HStack>
                            )}
                          </For>
                        </VStack>
                      </Show>
                    </VStack>
                    <Show when={step.foot}>
                      <HStack part="card" variant="footer" padding={[10, 14, 10, 14]} spacing={14}>
                        <Label text={step.footLabel ?? "相关物品"} tone="muted" />
                        <VStack grow={1}>{step.foot?.()}</VStack>
                      </HStack>
                    </Show>
                  </VStack>
                </VStack>
                <At x={35} y={center() - 1}><Box width={RAIL - 35} height={3} fill={step.state === "past" ? "#3f6b47" : step.state === "later" ? "#6b5038" : "#8b2323"} /></At>
                <At x={2} y={center() - 17}>
                  <VStack part="card" variant={`seal.${step.state}`} width={34} height={34} align="center" justify="center">
                    <Label text={badge()} face={F.h2} />
                  </VStack>
                </At>
              </Show>
            </ZStack>
          );
        }}
      </Gradual>
    </VStack>
  );
}

/** 一个实例的上沿在它所在滚动区内容里的位置。 */
export function contentTop(instance: Instance, handle: ScrollHandle): number {
  let y = instance.y;
  for (let parent = instance.parent; parent && parent !== (handle as unknown as Instance); parent = parent.parent) y += parent.y;
  return y;
}

export const visibleHeight = (handle: ScrollHandle): number => (handle as unknown as Instance).h;

export { Box, Grid, Prose, Wrap };
