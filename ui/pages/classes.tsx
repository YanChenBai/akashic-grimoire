// 职业流派：总览对比表，和每个职业的阶段装备、武器分支、平衡须知。
import { createMemo, For, Show } from "solid-js";
import { HStack, Scroll, VStack } from "@pocketjs/framework/ui";
import { itemRef, playClick, searchItems } from "../bridge.ts";
import { CLASS_GUIDES, CLASS_STAGES, COMMON_GEAR, PACK_CLASS_NOTES, recommendedStageForDefeated, type ClassGuideEntry } from "../classes.ts";
import { F } from "../fonts.ts";
import { nextFrame } from "../frames.ts";
import { Button, ChipStacks, Entry, Gradual, Label, Later, ModTag, Plate, Rich, Section, Segments, Shelf, Stars, Wrap, type Child } from "../kit.tsx";
import { modNamed, MODS } from "../mods.ts";
import { ItemIcon } from "../sprite.tsx";
import { app } from "../state.ts";

const modOf = (id: string) => id === "rogue" ? MODS.calamity : id === "bard" || id === "healer" ? MODS.thorium : MODS.vanilla;
const icon = (name: string, size: number) => <ItemIcon itemType={itemRef(name)?.itemType ?? 0} size={size} />;
const RATINGS = [["difficulty", "上手难度"], ["survivability", "生存容错"], ["solo", "单人"], ["coop", "联机价值"]] as const;
const open = (id: string) => {
  playClick();
  app.setClassId(id);
  app.setStageId(null);
  app.setBranch(0);
};

const Notes = (props: { list: readonly string[] }) => (
  <VStack spacing={11}><Gradual each={props.list}>{(note) => <Rich text={`• ${note}`} tone="muted" />}</Gradual></VStack>
);

const TableCell = (props: { width: number; children: Child }) => (
  <HStack align="stretch" width={props.width}>
    <VStack width={1} background="#d3b98a" />
    <VStack grow={1} align="center" justify="center">{props.children}</VStack>
  </HStack>
);

/** 正在看的阶段：自己选过就用选的，没选过跟着打过的首领走。 */
function useStage() {
  const recommended = createMemo(() => recommendedStageForDefeated(app.defeated()));
  return { recommended, stage: () => app.stageId() ?? recommended() };
}
type Stage = ReturnType<typeof useStage>;
const StageTabs = (props: Stage) => (
  <Segments
    options={CLASS_STAGES.map((item) => [item.id, item.shortLabel + (item.id === props.recommended() ? " · 当前" : "")] as const)}
    value={props.stage()}
    onSelect={(id) => { playClick(); app.setStageId(id); }}
  />
);
const rangeOf = (id: string) => CLASS_STAGES.find((item) => item.id === id)!.range;

const counted = new Map<string, readonly { label: string; open: () => void }[]>();
/** 这个职业有多少武器，每个模组又改了它多少件，点一下就在图鉴里列出来。 */
function parts(kind: ClassGuideEntry["id"]) {
  let list = counted.get(kind);
  if (!list) {
    const total = (category: string, changedBy: readonly string[]) => searchItems("", [], category, 0, 1, kind, changedBy).total;
    list = [
      { label: `全部武器 ${total("weapon", [])} 件`, open: () => app.showItems({ category: "weapon", kind }) },
      ...app.changingMods
        .map(({ id }) => ({ id, count: total("all", [id]) }))
        .filter(({ count }) => count)
        .sort((a, b) => b.count - a.count)
        .map(({ id, count }) => ({ label: `${modNamed(id).label}改了 ${count} 件`, open: () => app.showItems({ changedBy: [id], kind }) })),
    ];
    counted.set(kind, list);
  }
  return list;
}
const Parts = (props: { kind: ClassGuideEntry["id"] }) => (
  <Wrap gap={9}><For each={parts(props.kind)}>{(part) => <Button label={`${part.label} · 去看`} onPress={part.open} />}</For></Wrap>
);

function Overview() {
  const at = useStage();
  return (
    <>
      <Later><Plate icon={icon("泰拉刃", 46)} title="全职业对比总览" sub={<Label text="点任意一行看详细路线" tone="muted" />} /></Later>
      <VStack borderColor="#4a2c17" borderWidth={2} padding={2}>
        <HStack part="card" variant="tableHead" height={31} padding={[0, 8, 1, 12]} align="stretch">
          <VStack grow={1} justify="center"><Label text="职业" /></VStack>
          <For each={RATINGS}>{([, label]) => <TableCell width={78}><Label text={label} /></TableCell>}</For>
          <TableCell width={52}><Label text="流派" /></TableCell>
        </HStack>
        <Gradual each={CLASS_GUIDES}>
          {(entry, index) => (
            <HStack part="card" variant={`table.${index() % 2}`} height={58} padding={[0, 8, 0, 12]} align="stretch" onPress={() => open(entry.id)}>
              <HStack grow={1} spacing={12}>
                {icon(entry.iconItem, 34)}
                <VStack grow={1} spacing={3}>
                  <HStack spacing={7}><Label text={entry.name} face={F.strong} /><ModTag mod={modOf(entry.id)} /></HStack>
                  <Label text={entry.suitableFor} face={F.small} tone="muted" />
                </VStack>
              </HStack>
              <For each={RATINGS}>{([key]) => <TableCell width={78}><Stars value={entry.ratings[key]} /></TableCell>}</For>
              <TableCell width={52}><Label text={`${entry.branches.length} 种`} /></TableCell>
            </HStack>
          )}
        </Gradual>
      </VStack>
      <Later>
        <Section title="各职业通用" note={rangeOf(at.stage())} />
        <StageTabs {...at} />
      </Later>
      <VStack spacing={14}>
        <Later><Row label="鞋、盾和项链" names={COMMON_GEAR[at.stage()].items} /></Later>
        <Later><Rich text={`思路：${COMMON_GEAR[at.stage()].tip}`} /></Later>
      </VStack>
      <Later last>
        <Section title="这套模组的职业规则" />
        <Notes list={PACK_CLASS_NOTES} />
      </Later>
    </>
  );
}

const Row = (props: { label: string; names: readonly string[] }) => <VStack spacing={7}><Label text={props.label} tone="muted" /><ChipStacks names={props.names} /></VStack>;

function Guide(props: { entry: ClassGuideEntry }) {
  const { entry } = props;
  const at = useStage();
  const loadout = () => entry.loadouts.find((item) => item.stageId === at.stage()) ?? entry.loadouts[0]!;
  const branch = () => entry.branches[app.branch()] ?? entry.branches[0]!;
  return (
    <>
      <Later><Plate icon={icon(entry.iconItem, 46)} title={entry.name} mod={modOf(entry.id)} sub={<Label text={`${entry.enName} · ${entry.badges.join(" · ")}`} tone="muted" />}>
        <For each={RATINGS}>
          {([key, label]) => <VStack align="center" padding={[0, 0, 0, 4]}><Label text={label} face={F.small} tone="muted" /><Stars value={entry.ratings[key]} dark /></VStack>}
        </For>
      </Plate></Later>
      <Later><Rich text={entry.summary} face={F.lead} /></Later>
      <HStack spacing={14}><Label text="核心资源" tone="muted" /><Label text={entry.coreResource} /></HStack>

      <Section title="阶段装备" note={rangeOf(at.stage())} />
      <Later><StageTabs {...at} /></Later>
      {/* 换阶段时一件件换，不会先空一下 */}
      <VStack spacing={14}>
        <Later><Row label="头盔（其他部位配同一套）" names={loadout().armors} /></Later>
        <Later><Row label="武器" names={loadout().weapons} /></Later>
        <Show when={loadout().healing}>{(names) => <Later><Row label="治疗法术" names={names()} /></Later>}</Show>
        <Later><Row label="饰品" names={loadout().accessories} /></Later>
        <Later><Rich text={`思路：${loadout().tip}`} /></Later>
      </VStack>

      <Section title="武器分支" />
      <Later last><Segments options={entry.branches.map((item, index) => [index, item.name] as const)} value={app.branch()} onSelect={(index) => { playClick(); app.setBranch(index); }} /></Later>
      <VStack spacing={14}>
        <Later last><HStack align="start" spacing={12}><VStack padding={[2, 0, 0, 0]}><Label text={branch().shortTag} face={F.strong} tone="warn" /></VStack><Rich grow={1} text={branch().playstyle} /></HStack></Later>
        <Later last><Row label={entry.id === "healer" && branch().name === "治疗与复活" ? "代表法术" : "代表武器"} names={branch().weapons} /></Later>
        <Show when={branch().synergyItems?.length}><Later last><Row label="联动饰品" names={branch().synergyItems ?? []} /></Later></Show>
      </VStack>

      <Section title="这套模组里的不同" />
      <Later last><Notes list={entry.balanceNotes} /></Later>
      <Later last><Parts kind={entry.id} /></Later>
    </>
  );
}

export function ClassesPage() {
  const active = () => CLASS_GUIDES.find((entry) => entry.id === app.classId());
  const shown = nextFrame(() => app.classId());
  return (
    <HStack grow={1} spacing={18} align="stretch">
      <Shelf width={214}>
        <Entry title="全职业对比总览" selected={!active()} onPress={() => open("overview")} />
        <Gradual each={CLASS_GUIDES} step={2}>
          {(entry) => <Entry icon={icon(entry.iconItem, 28)} title={entry.name} mod={modOf(entry.id)} selected={active() === entry} onPress={() => open(entry.id)} />}
        </Gradual>
      </Shelf>
      <Show when={shown()} keyed>
        {(id) => (
          <Scroll grow={1} padding={[0, 10, 16, 0]} spacing={16}>
            <Show when={CLASS_GUIDES.find((entry) => entry.id === id)} fallback={<Overview />} keyed>{(entry) => <Guide entry={entry} />}</Show>
          </Scroll>
        )}
      </Show>
    </HStack>
  );
}
