// 物品图鉴：搜索筛选、左侧列表，右侧获取来源、原材料、合成树和向上升级。
import { batch, createComputed, createEffect, createMemo, createSignal, For, on, Show } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { HStack, Scroll, Text, TextEditor, useUI, VStack, ZStack, type Instance, type ScrollHandle } from "@pocketjs/framework/ui";
import { filterPointer, getUpgrades, playClick, type ItemSource, type TreeNode, type Upgrade } from "../bridge.ts";
import type { Requirement } from "../crafting.ts";
import { ALL_BOSSES } from "../data/bosses.ts";
import { F } from "../fonts.ts";
import { Button, Chip, contentTop, Gradual, Grid, Label, Later, ListButton, Mark, Panel, Plate, Rich, TabBar, type Child } from "../kit.tsx";
import { SearchShelf } from "../list.tsx";
import { itemMod, MODS, type ModKey } from "../mods.ts";
import { ItemIcon } from "../sprite.tsx";
import { ALL_SOURCES, app, type CatId, type ClassFilterId, type FilterId } from "../state.ts";
import { Droppers } from "./monsters.tsx";

const SOURCE_BITS: readonly ModKey[] = ["vanilla", "calamity", "thorium", "magicstorage", "other"];
const CATEGORIES: readonly (readonly [CatId, string])[] = [["all", "全部"], ["weapon", "武器"], ["accessory", "饰品"], ["tool", "工具"], ["material", "材料"]];
const CLASSES: readonly (readonly [ClassFilterId, string])[] = [
  ["all", "全部"], ["melee", "战士"], ["ranged", "射手"], ["mage", "法师"], ["summoner", "召唤师"], ["rogue", "盗贼"], ["bard", "诗人"], ["healer", "牧师"],
];
const FILTERS: readonly (readonly [FilterId, string])[] = [["source", "来源"], ["category", "分类"], ["class", "职业"]];
const nameOf = <T,>(list: readonly (readonly [T, string])[], id: T | undefined) => list.find((entry) => entry[0] === id)?.[1] ?? "";

const KINDS: Record<string, readonly [string, string]> = {
  craft: ["合成", "#2a628f"],
  boss: ["Boss 掉落", "#9e2a2b"],
  bag: ["宝藏袋/匣", "#643ca3"],
  shop: ["NPC 商店", "#2f6e49"],
  shimmer: ["微光转化", "#a14a86"],
  drop: ["敌怪掉落", "#8f4a1d"],
  mine: ["世界挖掘", "#5d6570"],
  info: ["获取方式", "#7a5530"],
};

const DROPPED_BY = new Map<string, string[]>();
for (const boss of ALL_BOSSES) for (const drop of boss.drops) DROPPED_BY.set(drop, [...(DROPPED_BY.get(drop) ?? []), boss.name]);

// ---------------------------------------------------------------------------
// 筛选
// ---------------------------------------------------------------------------

const buttons = new Map<FilterId, Instance>();

function sourceValue(): string {
  if (app.sources() === ALL_SOURCES) return "全部";
  const chosen = SOURCE_BITS.filter((_, bit) => app.sources() & (1 << bit));
  return chosen.length === 1 ? MODS[chosen[0]!].label : `${chosen.length} 项`;
}
const filterValue = (id: FilterId) =>
  id === "source" ? sourceValue() : id === "category" ? nameOf(CATEGORIES, app.category()) : nameOf(CLASSES, app.classFilter());

const FilterButton = (props: { id: FilterId; label: string }) => {
  const open = () => app.menu() === props.id;
  const value = () => filterValue(props.id);
  return (
    <HStack part="button" variant={open() ? "open" : value() === "全部" ? undefined : "set"} height={26} width={112} padding={[0, 9, 0, 9]} spacing={6}
      ref={(instance: Instance) => buttons.set(props.id, instance)}
      onPress={() => { playClick(); app.setMenu(open() ? null : props.id); }}>
      <Label text={props.label} tone="muted" />
      <Label text="|" tone="faint" />
      <Label text={value()} face={F.strong} grow={1} align="center" />
      <Mark name={open() ? "tipUp" : "tip"} size={9} tone="muted" />
    </HStack>
  );
};

/** 下拉框。位置从按钮的实际矩形取，不写死坐标。 */
export function FilterMenu() {
  const dismiss = () => {
    const [x, y] = filterPointer() ?? [-1, -1];
    const over = FILTERS.find(([id]) => {
      const box = buttons.get(id)!.frame();
      return x! >= box.x && x! < box.x + box.w && y! >= box.y && y! < box.y + box.h;
    });
    app.setMenu(over && over[0] !== app.menu() ? over[0] : null);
  };
  const row = (label: string, on: () => boolean, press: () => void, mark = false) => (
    <HStack part="card" variant="menuItem" selected={on()} height={29} padding={[0, 14, 0, 12]} spacing={8} onPress={() => { playClick(); press(); }}>
      <Show when={mark}><Label text={on() ? "✓" : "　"} /></Show>
      <Label text={label} face={on() ? F.strong : F.body} />
    </HStack>
  );
  const close = (change: () => void) => {
    app.items.refilter(change);
    app.setMenu(null);
  };
  return (
    <Show when={app.menu()} keyed>
      {(id) => {
        const box = buttons.get(id)!.frame();
        return (
          <ZStack width={1080} height={760} onPress={dismiss} focusable={false}>
            <VStack anchor="topLeading" padding={[box.y + box.h + 4, 0, 0, box.x]}>
              <VStack part="card" variant="popover" minWidth={box.w} padding={2} onPress={() => {}}>
                <Show when={id === "source"}>
                  {row("全部", () => app.sources() === ALL_SOURCES, () => close(() => app.setSources(ALL_SOURCES)), true)}
                  <For each={SOURCE_BITS}>
                    {(key, index) => {
                      const bit = 1 << index();
                      // “全部”是不限来源，第一次点直接只看那一个
                      return row(MODS[key].label, () => app.sources() !== ALL_SOURCES && (app.sources() & bit) !== 0,
                        () => app.items.refilter(() => app.setSources((mask) => mask === ALL_SOURCES ? bit : (mask ^ bit) || ALL_SOURCES)), true);
                    }}
                  </For>
                </Show>
                <Show when={id === "category"}>
                  <For each={CATEGORIES}>{([value, label]) => row(label, () => app.category() === value, () => close(() => app.setCategory(value)))}</For>
                </Show>
                <Show when={id === "class"}>
                  <For each={CLASSES}>{([value, label]) => row(label, () => app.classFilter() === value, () => close(() => app.setClassFilter(value)))}</For>
                </Show>
              </VStack>
            </VStack>
          </ZStack>
        );
      }}
    </Show>
  );
}

function SearchBar() {
  const ui = useUI();
  let editor: { clear(): void } | undefined;
  return (
    <HStack part="card" variant="well" height={38} padding={[0, 6, 0, 6]} spacing={6}>
      <Button label="←" disabled={!app.trail.canGo(-1)} onPress={() => app.travel(-1)} />
      <Button label="→" disabled={!app.trail.canGo(1)} onPress={() => app.travel(1)} />
      <VStack part="well" grow={1} height={26} justify="center" padding={[0, 9, 0, 9]}>
        <TextEditor ui={ui} singleLine handle={(handle) => { editor = handle; }} initial={{ text: app.items.query() }}
          placeholder="搜索物品名、拼音、英文名或描述" onChange={(snapshot) => app.items.type(snapshot.text)} />
      </VStack>
      <Show when={app.items.query()}><Button label="清空" onPress={() => { playClick(); editor?.clear(); }} /></Show>
      <For each={FILTERS}>{([id, label]) => <FilterButton id={id} label={label} />}</For>
      <Button label="重置" onPress={() => {
        playClick();
        editor?.clear();
        app.items.refilter(() => {
          app.setSources(ALL_SOURCES);
          app.setCategory("all");
          app.setClassFilter("all");
        });
      }} />
      <Label text={`${app.items.results().total} 件`} tone="muted" width={56} align="right" />
    </HStack>
  );
}

// ---------------------------------------------------------------------------
// 树
// ---------------------------------------------------------------------------

interface TreeRow {
  path: string;
  /** 每一级祖先后面还有没有兄弟，决定竖线画不画 */
  rails: readonly boolean[];
  depth: number;
  last: boolean;
  open: boolean;
  branches: boolean;
  id?: string;
  itemType: number;
  name: string;
  count?: number;
  station?: string;
  more?: number;
}

const ROW = 48;
/** 开关占的宽度。没有分支的行也留着，同一层才对得齐 */
const TOGGLE = 23;
/** 条目左边到图标正中 */
const ICON = 12;
/** 竖线到下一层开关的距离 */
const ARM = 12;
/** 最外层没有上级图标，竖线只离面板边一点 */
const ROOT_RAIL = 9;

/** 内容没变的行沿用原对象，展开一枝时其余的条目和图标不重建。 */
function keepRows() {
  let kept = new Map<string, TreeRow>();
  return (rows: TreeRow[]): TreeRow[] => {
    const next = new Map<string, TreeRow>();
    const out = rows.map((row) => {
      const key = JSON.stringify(row);
      const same = kept.get(key) ?? row;
      next.set(key, same);
      return same;
    });
    kept = next;
    return out;
  };
}

function TreeLine(props: { row: TreeRow; color: string; onToggle: () => void; children: Child }) {
  const { row } = props;
  // 竖线从上级图标的正中往下走
  const gutter = (rail: number, line: boolean, arm: boolean) => (
    <ZStack width={rail + ARM}>
      <HStack align="stretch" padding={[0, 0, 0, rail]}>
        <Show when={line && !(arm && row.last)}><VStack width={1} background={props.color} /></Show>
        <Show when={arm && row.last}><VStack width={1} height={ROW / 2} alignSelf="start" background={props.color} /></Show>
      </HStack>
      <Show when={arm}><VStack anchor="topLeading" padding={[ROW / 2 - 1, 0, 0, rail]}><VStack width={ARM} height={1} background={props.color} /></VStack></Show>
    </ZStack>
  );
  return (
    <HStack height={ROW} align="stretch">
      <For each={row.rails}>{(line, level) => gutter(level() ? TOGGLE + ICON : ROOT_RAIL, line, false)}</For>
      <Show when={row.depth > 0}>{gutter(row.depth > 1 ? TOGGLE + ICON : ROOT_RAIL, true, true)}</Show>
      <Show when={row.branches} fallback={
        <VStack width={TOGGLE} padding={[ROW / 2 - 1, 0, 0, 0]}><VStack width={TOGGLE} height={1} background={props.color} /></VStack>
      }>
        <ZStack width={TOGGLE}>
          <VStack anchor="topLeading" padding={[ROW / 2 - 1, 0, 0, 0]}><VStack width={TOGGLE} height={1} background={props.color} /></VStack>
          <VStack anchor="leading" part="card" variant="toggle" width={18} height={18} align="center" justify="center" onPress={props.onToggle}>
            <Label text={row.open ? "−" : "+"} />
          </VStack>
        </ZStack>
      </Show>
      <ZStack>
        <Show when={row.open}>
          <VStack anchor="topLeading" padding={[ROW / 2, 0, 0, ICON]}><VStack width={1} height={ROW / 2} background={props.color} /></VStack>
        </Show>
        <HStack anchor="leading">{props.children}</HStack>
      </ZStack>
    </HStack>
  );
}

const [craftOpen, setCraftOpen] = createStore<Record<string, boolean>>({});
const [upgradeOpen, setUpgradeOpen] = createStore<Record<string, boolean>>({});
const [upgradeLimit, setUpgradeLimit] = createSignal(12);
const UPGRADE_CHILDREN = 12;
const UPGRADE_DEPTH = 6;
const EXPAND_ROWS = 160;
const CRAFT_LINE = "#9c7446";
const UPGRADE_LINE = "#4f7f96";

const craftIsOpen = (root: string, path: string, gathered?: boolean) => craftOpen[`${root}/${path}`] ?? (!gathered && path.split(".").length < 2);
/** 平时直接找来的材料，下面只是另一种来路，要说清楚 */
const craftStation = ({ station, gathered }: TreeNode) => !gathered ? station ?? undefined
  : !station || station === "徒手合成" ? "也能徒手合成" : `也能在「${station}」合成`;

function craftRows(root: string, nodes: readonly TreeNode[]): TreeRow[] {
  const out: TreeRow[] = [];
  const walk = (list: readonly TreeNode[], parent: string, rails: readonly boolean[], depth: number) => list.forEach((node, index) => {
    const path = parent ? `${parent}.${index}` : String(index);
    const last = index === list.length - 1;
    const branches = node.children.length > 0;
    const open = branches && craftIsOpen(root, path, node.gathered);
    out.push({ path, rails, depth, last, open, branches, id: node.id ?? undefined, itemType: node.itemType, name: node.name, count: node.count, station: branches ? craftStation(node) : undefined });
    if (open) walk(node.children, path, [...rails, !last], depth + 1);
  });
  walk(nodes, "", [], 1);
  return out;
}

const upgradeCache = new Map<string, Upgrade[]>();
const upgradesOf = (id: string): Upgrade[] => {
  let list = upgradeCache.get(id);
  if (!list) upgradeCache.set(id, list = getUpgrades(id));
  return list;
};

function upgradeRows(root: string): TreeRow[] {
  const out: TreeRow[] = [];
  const walk = (id: string, trail: readonly string[], parent: string, rails: readonly boolean[]) => {
    const depth = trail.length + 1;
    const list = upgradesOf(id).filter((up) => up.id !== root && !trail.includes(up.id)).slice(0, depth === 1 ? upgradeLimit() : UPGRADE_CHILDREN);
    list.forEach((up, index) => {
      const path = parent ? `${parent}.${up.itemType}` : String(up.itemType);
      const last = index === list.length - 1;
      const branches = up.uses > 0 && depth < UPGRADE_DEPTH;
      const open = branches && (upgradeOpen[`${root}/${path}`] ?? (depth < 3 && up.uses < 6));
      out.push({ path, rails, depth, last, open, branches, id: up.id, itemType: up.itemType, name: up.name, station: up.station, more: branches && !open ? up.uses : undefined });
      if (open) walk(up.id, [...trail, id], path, [...rails, !last]);
    });
  };
  walk(root, [], "", []);
  return out;
}

function CraftTree() {
  const keep = keepRows();
  const rows = createMemo(() => keep(craftRows(app.selectedId(), app.detail()?.tree ?? [])));
  return (
    <Gradual each={rows()}>
      {(row) => (
        <TreeLine row={row} color={CRAFT_LINE} onToggle={() => { playClick(); setCraftOpen(`${app.selectedId()}/${row.path}`, !row.open); }}>
          <Chip target={row.name} id={row.id} itemType={row.itemType} count={row.count}>
            <Show when={app.stock()}><Label text={`${app.have(row.itemType)} / ${row.count}`} face={F.strong} tone={app.have(row.itemType) >= row.count! ? "good" : "bad"} /></Show>
            <Show when={row.station}><Label text={row.station!} face={F.small} tone="muted" /></Show>
          </Chip>
        </TreeLine>
      )}
    </Gradual>
  );
}

function UpgradeTree() {
  const keep = keepRows();
  const rows = createMemo(() => keep(upgradeRows(app.selectedId())));
  const total = () => upgradesOf(app.selectedId()).length;
  return (
    <>
      <Gradual each={rows()}>
        {(row) => (
          <TreeLine row={row} color={UPGRADE_LINE} onToggle={() => { playClick(); setUpgradeOpen(`${app.selectedId()}/${row.path}`, !row.open); }}>
            <Chip target={row.name} id={row.id} itemType={row.itemType}>
              <Label text={row.station || "徒手合成"} face={F.small} tone="muted" />
              <Show when={row.more}><Label text={`还能做成 ${row.more} 种`} face={F.small} color="#2d6480" /></Show>
            </Chip>
          </TreeLine>
        )}
      </Gradual>
      <Show when={total() > upgradeLimit()}>
        <HStack padding={[6, 0, 6, 0]}>
          <Button label={`再显示 ${Math.min(24, total() - upgradeLimit())} 种（共 ${total()} 种）`} onPress={() => { playClick(); setUpgradeLimit((n) => n + 24); }} />
        </HStack>
      </Show>
    </>
  );
}

function expandCraft(open: boolean) {
  playClick();
  const root = app.selectedId();
  const next: Record<string, boolean> = {};
  const walk = (nodes: readonly TreeNode[], parent: string) => nodes.forEach((node, index) => {
    if (!node.children.length) return;
    const path = parent ? `${parent}.${index}` : String(index);
    next[`${root}/${path}`] = open;
    walk(node.children, path);
  });
  walk(app.detail()?.tree ?? [], "");
  setCraftOpen(next);
}

function expandUpgrades(open: boolean) {
  playClick();
  const root = app.selectedId();
  batch(() => {
    if (!open) return setUpgradeOpen(Object.fromEntries(upgradeRows(root).filter((row) => row.branches).map((row) => [`${root}/${row.path}`, false])));
    // 一层层展开，行数够多就停，免得铁锭这类材料铺出几千行
    for (let level = 0; level < UPGRADE_DEPTH; level++) {
      const rows = upgradeRows(root);
      const closed = rows.filter((row) => row.branches && !row.open);
      if (!closed.length || rows.length > EXPAND_ROWS) break;
      let room = EXPAND_ROWS - rows.length;
      const next: Record<string, boolean> = {};
      for (const row of closed) {
        if (room <= 0) break;
        next[`${root}/${row.path}`] = true;
        room -= Math.min(UPGRADE_CHILDREN, row.more ?? 0);
      }
      setUpgradeOpen(next);
    }
  });
}

// ---------------------------------------------------------------------------
// 详情
// ---------------------------------------------------------------------------

function Sources(props: { panel: (instance: Instance) => void }) {
  const [all, setAll] = createSignal(false);
  createEffect(on(app.selectedId, () => setAll(false), { defer: true }));
  const list = createMemo<ItemSource[]>(() => {
    const item = app.detail();
    if (!item) return [];
    const out = [...(item.sources ?? [])];
    const bosses = DROPPED_BY.get(item.name);
    if (bosses && !out.some((source) => source.kind === "boss" || source.kind === "craft")) out.push({ kind: "boss", text: bosses.join("、") });
    const ore = app.oreNamed(item.name);
    if (ore && (ore.name === item.name || ore.itemName === item.name) && !out.some((source) => source.kind === "mine")) out.push({ kind: "mine", text: "在世界里挖到，点上方“占卜矿脉”看位置" });
    return out.length ? out : [{ kind: "info", text: "探索、宝箱、钓鱼或敌怪掉落获取" }];
  });
  return (
    <Panel ref={props.panel} title="获取来源" meta={<Show when={list().length > 1}><Label text={`共 ${list().length} 种途径`} tone="muted" /></Show>}
      action={<Show when={list().length > 4}><Button label={all() ? "收起" : "展开全部"} onPress={() => { playClick(); setAll(!all()); }} /></Show>}>
      <Gradual each={all() ? list() : list().slice(0, 4)}>
        {(source, index) => {
          const [label, color] = KINDS[source.kind] ?? KINDS.info!;
          return (
            <HStack minHeight={42} padding={[6, 12, 6, 12]} spacing={14} background={index() % 2 ? "#f3e4c2" : "#fbf1d9"}>
              <VStack width={76} height={24} align="center" justify="center" background={color} borderColor="#00000055" borderWidth={1}><Label text={label} color="#fff8eb" /></VStack>
              <Rich grow={1} text={source.text} self={app.detail()?.name} monsters={app.droppers()} />
            </HStack>
          );
        }}
      </Gradual>
    </Panel>
  );
}

function Material(props: { need: Requirement }) {
  const have = () => props.need.available ?? 0;
  const ready = () => have() >= props.need.count;
  const known = () => props.need.available !== undefined;
  const share = () => Math.min(1, have() / props.need.count);
  return (
    <ZStack height={34} onPress={() => app.openItem(props.need.id)}>
      <Chip wide height={34} target={props.need.name} id={props.need.id ?? undefined} itemType={props.need.itemType}>
        <Label text={known() ? `${have()} / ${props.need.count}` : `×${props.need.count}`} face={F.strong} tone={known() ? ready() ? "good" : "bad" : undefined} />
        <Show when={known()}>
          <Label text={ready() ? "✓ 备齐" : `还差 ${props.need.count - have()}`} face={F.small} tone={ready() ? "good" : "muted"} width={54} align="right" />
        </Show>
      </Chip>
      <Show when={known()}>
        <HStack anchor="bottomLeading" width="fill" height={6} padding={[0, 2, 2, 2]} align="stretch">
          <VStack grow={share()} background={ready() ? "#4c8255" : "#c98a1b"} />
          <VStack grow={1 - share()} background="#d3b98a" />
        </HStack>
      </Show>
    </ZStack>
  );
}

function Materials(props: { panel: (instance: Instance) => void }) {
  const [open, setOpen] = createSignal(true);
  const ready = () => app.materials().filter((need) => (need.available ?? 0) >= need.count).length;
  const total = () => app.materials().length;
  // 背包一变整张单子都是新的。按物品合并，只改变了的数字
  const [kept, keep] = createStore<{ needs: Requirement[] }>({ needs: [] });
  createComputed(() => keep("needs", reconcile(app.materials().map((need) => ({ ...need })), { key: "itemType" })));
  const needs = createMemo(() => [...kept.needs]);
  return (
    <Panel ref={props.panel} title="所需原材料"
      meta={<Show when={app.stock()}><Label text={ready() === total() ? "✓ 全部备齐" : `已备齐 ${ready()} / ${total()} 种`} tone={ready() === total() ? "good" : "muted"} /></Show>}
      action={<Button label={open() ? "收起" : "展开"} onPress={() => { playClick(); setOpen(!open()); }} />}>
      <Show when={open()}>
        <Grid columns={2} gap={12} padding={12}><Gradual each={needs()} step={2}>{(need) => <Material need={need} />}</Gradual></Grid>
      </Show>
    </Panel>
  );
}

type SectionId = "sources" | "materials" | "droppers" | "tree" | "upgrades";

function Detail() {
  const item = app.detail;
  const [section, setSection] = createSignal<SectionId>("sources");
  const panels = new Map<SectionId, Instance>();
  const keep = (id: SectionId) => (instance: Instance) => { panels.set(id, instance); };
  let scroll: ScrollHandle | undefined;
  /** 点标签滚动的途中不跟着改选中项 */
  let target: number | null = null;
  const upgrades = createMemo(() => upgradesOf(app.selectedId()).length);
  const crafted = () => (item()?.tree.length ?? 0) > 0;
  const sections = createMemo<(readonly [SectionId, string])[]>(() => [
    ["sources", "获取来源"],
    ...(crafted() ? [["materials", `原材料 ${app.materials().length}`]] as const : []),
    ...(app.droppers().length ? [["droppers", `掉落怪物 ${new Set(app.droppers().map((entry) => entry.id)).size}`]] as const : []),
    ...(crafted() ? [["tree", "合成树"]] as const : []),
    ...(upgrades() ? [["upgrades", `向上升级 ${upgrades()}`]] as const : []),
  ]);
  createEffect(on(app.selectedId, () => {
    target = null;
    setSection("sources");
    setUpgradeLimit(12);
  }));
  /** 还没搭好的那几块先不算 */
  const placed = (id: SectionId) => Boolean(panels.get(id)?.placed);
  const topOf = (id: SectionId) => Math.max(0, contentTop(panels.get(id)!, scroll!) - 6);
  const jump = (id: SectionId) => {
    playClick();
    if (!scroll || !placed(id)) return;
    setSection(id);
    target = Math.min(scroll!.max(), id === "sources" ? 0 : topOf(id));
    scroll!.scrollTo(target);
  };
  const follow = (offset: number) => {
    if (!scroll) return;
    if (target !== null) {
      if (Math.abs(offset - target) < 2) target = null;
      return;
    }
    const ids = sections().map(([id]) => id).filter(placed);
    const passed = ids.filter((id) => topOf(id) <= offset + 60);
    const end = offset > 4 && offset >= scroll.max() - 4;
    setSection(end ? ids[ids.length - 1] ?? "sources" : passed[passed.length - 1] ?? "sources");
  };
  const facts = () => {
    const now = item();
    return now ? [nameOf(CATEGORIES, now.category as CatId), now.classKey ? nameOf(CLASSES, now.classKey as ClassFilterId) : "", now.rarity, ...now.stats].filter(Boolean).join(" · ") : "";
  };
  const summary = () => {
    const text = item()?.summary ?? "";
    return /物品（ID: \d+）$/.test(text) ? "" : text;
  };
  const ore = () => item() && app.oreNamed(item()!.name);

  return (
    <Show when={item()} fallback={<VStack grow={1} align="center" justify="center"><Label text="从左边选一件物品" tone="muted" /></VStack>}>
      <VStack grow={1} spacing={8}>
        <Later><Plate icon={<ItemIcon itemType={item()!.itemType} size={46} />} title={item()!.name} mod={itemMod(item()!.id)} sub={<Label text={facts()} tone="muted" />}>
          <Show when={crafted() || app.canCraft(item()!.itemType)}><Button label="合成" primary disabled={!app.canCraft(item()!.itemType)} onPress={() => app.craft(item()!.itemType)} /></Show>
          <Show when={ore()}>{(found) => <Button label="占卜矿脉" onPress={() => app.showOre(found().id)} />}</Show>
          <ListButton name={item()!.name} primary />
        </Plate></Later>
        <Later><TabBar options={sections()} value={section()} onSelect={jump} /></Later>
        <Scroll grow={1} padding={[8, 8, 18, 1]} spacing={26} onScroll={follow} handle={(handle) => { scroll = handle; app.setDetailScroll(handle); }}>
          <Show when={summary()}><Text role={F.body} tone="muted">{summary()}</Text></Show>
          <Later><Sources panel={keep("sources")} /></Later>
          <Show when={crafted()}>
            <Later><Materials panel={keep("materials")} /></Later>
          </Show>
          <Show when={app.droppers().length}><Later last><Droppers panel={keep("droppers")} /></Later></Show>
          <Show when={crafted()}>
            <Later last><Panel ref={keep("tree")} title="完整合成树" meta={<Label text={`在 ${item()!.station || "徒手"} 合成`} tone="muted" />}
              action={<HStack spacing={8}><Button label="全部展开" onPress={() => expandCraft(true)} /><Button label="全部收起" onPress={() => expandCraft(false)} /></HStack>}>
              <VStack padding={[6, 14, 8, 6]}><CraftTree /></VStack>
            </Panel></Later>
          </Show>
          <Show when={upgrades()}>
            <Later last><Panel ref={keep("upgrades")} title="向上升级" meta={<Label text={`可做成 ${upgrades()} 种`} tone="muted" />}
              action={<HStack spacing={8}><Button label="展开升级链" onPress={() => expandUpgrades(true)} /><Button label="收起" onPress={() => expandUpgrades(false)} /></HStack>}>
              <VStack padding={[6, 14, 8, 6]}><UpgradeTree /></VStack>
            </Panel></Later>
          </Show>
        </Scroll>
      </VStack>
    </Show>
  );
}

export function ItemsPage() {
  return (
    <VStack grow={1} spacing={10}>
      <Later><SearchBar /></Later>
      <HStack grow={1} spacing={14} align="stretch">
        <SearchShelf source={app.items} selected={app.selectedId()} empty="没有找到匹配的物品" hint="试试缩短关键词，或点“重置”" onOpen={app.openItem}
          icon={(item) => <ItemIcon itemType={item()?.itemType ?? 0} size={28} />} />
        <Later><Detail /></Later>
      </HStack>
    </VStack>
  );
}
