// 职业流派：总览对比表，和每个职业的阶段装备、武器分支、平衡须知。
import { createMemo, For, Show } from "solid-js";
import { HStack, Scroll, VStack } from "@pocketjs/framework/ui";
import { itemRef, playClick } from "../bridge.ts";
import { CLASS_GUIDES, CLASS_STAGES, recommendedStageForDefeated, WHUMMUS_GLOBAL_NOTES, type ClassGuideEntry } from "../classes.ts";
import { F } from "../fonts.ts";
import { nextFrame } from "../frames.ts";
import { ChipStacks, Entry, Gradual, Label, Later, ModTag, Plate, Rich, Section, Segments, Shelf, Stars, type Child } from "../kit.tsx";
import { MODS } from "../mods.ts";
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

function Overview() {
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
      <Later last>
        <Section title="整合包平衡须知" />
        <Notes list={WHUMMUS_GLOBAL_NOTES} />
      </Later>
    </>
  );
}

const Row = (props: { label: string; names: readonly string[] }) => <VStack spacing={7}><Label text={props.label} tone="muted" /><ChipStacks names={props.names} /></VStack>;

function Guide(props: { entry: ClassGuideEntry }) {
  const { entry } = props;
  const recommended = createMemo(() => recommendedStageForDefeated(app.defeated()));
  const stage = () => app.stageId() ?? recommended();
  const loadout = () => entry.loadouts.find((item) => item.stageId === stage()) ?? entry.loadouts[0]!;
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

      <Section title="阶段装备" />
      <Later><Segments options={CLASS_STAGES.map((item) => [item.id, item.shortLabel + (item.id === recommended() ? " · 当前" : "")] as const)} value={stage()} onSelect={(id) => { playClick(); app.setStageId(id); }} /></Later>
      {/* 换阶段时一件件换，不会先空一下 */}
      <VStack spacing={14}>
        <Later><Row label="盔甲" names={loadout().armors} /></Later>
        <Later><Row label="武器" names={loadout().weapons} /></Later>
        <Later><Row label="饰品" names={loadout().accessories} /></Later>
        <Later><Rich text={`思路：${loadout().tip}`} /></Later>
      </VStack>

      <Section title="武器分支" />
      <Later last><Segments options={entry.branches.map((item, index) => [index, item.name] as const)} value={app.branch()} onSelect={(index) => { playClick(); app.setBranch(index); }} /></Later>
      <VStack spacing={14}>
        <Later last><HStack align="start" spacing={12}><VStack padding={[2, 0, 0, 0]}><Label text={branch().shortTag} face={F.strong} tone="warn" /></VStack><Rich grow={1} text={branch().playstyle} /></HStack></Later>
        <Later last><Row label="代表武器" names={branch().weapons} /></Later>
        <Show when={branch().synergyItems?.length}><Later last><Row label="联动饰品" names={branch().synergyItems ?? []} /></Later></Show>
      </VStack>

      <Section title="平衡须知" />
      <Later last><Notes list={entry.balanceNotes} /></Later>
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
