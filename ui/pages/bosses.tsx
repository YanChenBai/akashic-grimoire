// Boss 流程：左边流程图，右边选中 Boss 的召唤、掉落和盖章。
import { createEffect, createMemo, For, on, Show } from "solid-js";
import { HStack, Scroll, VStack, type Instance, type ScrollHandle } from "@pocketjs/framework/ui";
import { getItemDetail, itemRef, monsterOfBoss, playClick } from "../bridge.ts";
import { bossOf, BOSS_STAGES, type BossEntry, type BossStage } from "../data/bosses.ts";
import { bossProgress, isGate, visibleRows } from "../data/progress.ts";
import { nextFrame, useShown } from "../frames.ts";
import { Button, Chip, Chips, contentTop, Fact, Gradual, Label, Later, ListButton, ModTag, Need, Plate, Rich, Wrap, type Progress } from "../kit.tsx";
import { MODS, modStyle } from "../mods.ts";
import { BossIcon } from "../sprite.tsx";
import { app } from "../state.ts";
import { Cell, CellRows, CHART_WIDTH, Divider, Gate, Heading, Note, Rung } from "./flowchart.tsx";

const cellName = (name: string) => name.split("：")[0]!.replace("腐巢意志 /", "腐巢 /");

interface Line {
  stage: BossStage;
  /** 没有就是阶段之间的分隔线 */
  row?: BossEntry[];
}
/** 图上从上到下的每一条。同一排一直用同一个对象，进度变了只改颜色和序号，不重搭。 */
const lineOf = (() => {
  const kept = new Map<string, Line>();
  return (stage: BossStage, row?: BossEntry[]): Line => {
    const key = `${stage.id}/${row?.map((boss) => boss.id).join() ?? ""}`;
    let line = kept.get(key);
    if (!line) kept.set(key, line = { stage, row });
    return line;
  };
})();

export function BossFlow() {
  const chart = createMemo(() => {
    const defeated = app.defeated();
    const stages = BOSS_STAGES.map((stage) => ({ stage, rows: visibleRows(stage, app.flowMods()) })).filter(({ rows }) => rows.length);
    const rows = stages.flatMap((entry) => entry.rows);
    const states = bossProgress(rows, defeated);
    const current = rows.find((row) => row.some((boss) => states.get(boss.id) === "now"));
    const lines = stages.flatMap(({ stage, rows }) => [lineOf(stage), ...rows.map((row) => lineOf(stage, row))]);
    return { stages, rows, states, lines, current: current && lineOf(stages.find((entry) => entry.rows.includes(current))!.stage, current) };
  });
  const stateOf = (id: string): Progress => chart().states.get(id) ?? (app.defeated()[id] ? "past" : "later");
  const selected = createMemo(() => bossOf(app.bossId()) ?? chart().current?.row?.[0] ?? BOSS_STAGES[0]!.rows[0]![0]!);
  const opened = nextFrame(selected);
  let scroll: ScrollHandle | undefined;
  const marks = new Map<Line, Instance>();
  /** 停在当前这一步。 */
  const settle = () => queueMicrotask(() => {
    const now = chart().current;
    if (!scroll || !now) return;
    const at = marks.get(now);
    if (!at?.placed) return;
    const top = marks.get(lineOf(now.stage));
    scroll.scrollTo(Math.max(top?.placed ? contentTop(top, scroll) - 8 : 0, contentTop(at, scroll) - 330, 0), false);
  });
  let filling = true;
  const shown = useShown();
  // 没在看的时候打赢了，回来停在新的一步
  createEffect(on(createMemo(() => chart().current), () => { if (!shown()) settle(); }, { defer: true }));
  const pick = (id: string) => { playClick(); app.setBossId(id); };

  const Stage = (props: { line: Line }) => {
    const { stage } = props.line;
    const all = createMemo(() => chart().stages.find((entry) => entry.stage === stage)?.rows.flat() ?? []);
    const beaten = () => all().filter((boss) => app.defeated()[boss.id]).length;
    const state = (): Progress => beaten() === all().length ? "past" : all().some((boss) => stateOf(boss.id) === "now") ? "now" : "later";
    return <Divider state={state()} title={stage.title} note={`${beaten()} / ${all().length}`} reached={state() !== "later"} first={chart().lines[0] === props.line}
      ref={(instance) => { marks.set(props.line, instance); }} />;
  };
  const Fight = (props: { line: Line; row: BossEntry[] }) => {
    const { line, row } = props;
    const { stage } = line;
    const done = () => row.every((boss) => app.defeated()[boss.id]);
    const some = () => row.some((boss) => app.defeated()[boss.id]);
    const now = () => row.some((boss) => stateOf(boss.id) === "now");
    const current = createMemo(() => chart().current === line);
    const fights = createMemo(() => chart().lines.filter((entry) => entry.row));
    const number = () => fights().indexOf(line) + 1;
    const next = () => chart().stages[chart().stages.findIndex((entry) => entry.stage === stage) + 1]?.stage;
    const gate = isGate(stage, row);
    const first = row[0]!;
    return (
      <Rung state={done() ? "past" : now() ? "now" : "later"} badge={done() ? "✓" : String(number())} reached={some()} last={number() === fights().length}
        head={current() ? "建议先打" : undefined} note={row.length > 1 ? "难度相近，先打哪个都行" : ""} arm={gate ? 32 : undefined}
        ref={(instance) => { marks.set(line, instance); }}>
        <Show when={gate} fallback={
          <CellRows line={current() ? undefined : some() ? "done" : now() ? "now" : "idle"} each={row}>
            {(boss) => (
              <Cell state={stateOf(boss.id)} icon={<BossIcon bossId={boss.id} size={38} gray={stateOf(boss.id) === "later"} />} name={cellName(boss.name)}
                mod={modStyle(boss.modKey)} selected={selected().id === boss.id} onPress={() => pick(boss.id)} />
            )}
          </CellRows>
        }>
          <Gate state={stateOf(first.id)} icon={<BossIcon bossId={first.id} size={46} gray={stateOf(first.id) === "later"} />} name={first.name}
            mod={modStyle(first.modKey)} note={next() ? `关底 Boss · 打完进入「${next()!.title}」` : "最终 Boss"} selected={selected().id === first.id} onPress={() => pick(first.id)} />
        </Show>
      </Rung>
    );
  };

  return (
    <HStack grow={1} spacing={15} align="stretch">
      <Scroll width={612} padding={[4, 4, 0, 0]} handle={(handle) => { scroll = handle; }}>
        <VStack width={CHART_WIDTH}>
          <Gradual each={chart().lines} onFill={() => {
            if (!filling) return;
            filling = marks.size < chart().lines.length;
            settle();
          }}>
            {(line) => line.row ? <Fight line={line} row={line.row} /> : <Stage line={line} />}
          </Gradual>
        </VStack>
      </Scroll>
      <Show when={opened()} keyed>{(boss) => <Later><BossDetail boss={boss} state={stateOf(boss.id)} rows={chart().rows} /></Later>}</Show>
    </HStack>
  );
}

function BossDetail(props: { boss: BossEntry; state: Progress; rows: readonly BossEntry[][] }) {
  const { boss } = props;
  const before = () => {
    const at = props.rows.findIndex((row) => row.includes(boss));
    return at > 0 ? props.rows[at - 1]!.filter((entry) => !app.defeated()[entry.id]) : [];
  };
  const stamped = () => Boolean(app.defeated()[boss.id]);
  return (
    <VStack part="card" variant="sheet" grow={1}>
      <Plate icon={<BossIcon bossId={boss.id} size={46} />} title={boss.name}
        sub={<><ModTag mod={MODS[boss.modKey]} /><Label text={{ past: "已讨伐", now: "可以挑战", later: "还没到" }[props.state]} tone="muted" /></>}>
        <Show when={monsterOfBoss(boss.id)}>{(found) => <Button label="怪物资料" onPress={() => app.openMonster(found().id)} />}</Show>
      </Plate>
      <Scroll grow={1} padding={[8, 8, 18, 14]} spacing={6}>
        <Later>
          <Show when={boss.desc}><Rich text={boss.desc!} self={boss.name} /></Show>
          <Fact name="召唤方式"><Rich text={boss.summon} self={boss.name} /></Fact>
          <Show when={boss.biome}><Fact name="出没地形"><Rich text={boss.biome} /></Fact></Show>
        </Later>
        <Gradual each={boss.summonItems ?? []}>
          {(name) => {
            const ref = itemRef(name);
            const parts = ref ? getItemDetail(ref.id)?.tree ?? [] : [];
            return (
              <VStack spacing={8}>
                <Heading text="召唤物品" />
                <HStack align="start" spacing={8}><Chip target={name} /><VStack grow={1} /><ListButton name={name} /></HStack>
                <For each={parts} fallback={<Note text="探索或敌怪掉落获取，点开看来源。" />}>
                  {(part) => <Chip wide target={part.name} id={part.id ?? undefined} itemType={part.itemType}><Need itemType={part.itemType} count={part.count} /></Chip>}
                </For>
              </VStack>
            );
          }}
        </Gradual>
        <Later><Show when={boss.tips?.length}>
          <Heading text="讨伐要点" />
          <For each={boss.tips}>{(tip) => <Rich text={`• ${tip}`} self={boss.name} />}</For>
        </Show></Later>
        <Later>
          <Heading text="核心掉落" />
          <Show when={boss.drops.length} fallback={<Note text="图鉴里没有它的掉落记录。" />}><Chips names={boss.drops} /></Show>
        </Later>
        <Later><Show when={props.state === "later" && before().length}>
          <Heading text="建议先打" />
          <Wrap gap={9}><For each={before()}>{(entry) => <Chip kind="boss" target={entry.id} />}</For></Wrap>
        </Show></Later>
      </Scroll>
      <VStack height={1} background="#d6bd8b" />
      <HStack height={48} padding={[0, 14, 0, 14]} spacing={8}>
        <Show when={app.worldDefeated()[boss.id]} fallback={
          <Button label={stamped() ? "撤销讨伐印章" : "盖章击败"} primary={!stamped()} onPress={() => app.toggleStamp(boss.id)} />
        }><Label text="✓ 这个世界已经击败" tone="good" /></Show>
      </HStack>
    </VStack>
  );
}
