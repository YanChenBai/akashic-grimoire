// Boss 流程：左边流程图，右边选中 Boss 的召唤、掉落和盖章。
import { createMemo, For, Show } from "solid-js";
import { HStack, Scroll, VStack, type Instance, type ScrollHandle } from "@pocketjs/framework/ui";
import { getItemDetail, itemRef, monsterOfBoss, playClick } from "../bridge.ts";
import { bossOf, BOSS_STAGES, type BossEntry } from "../data/bosses.ts";
import { bossProgress, isGate, visibleRows } from "../data/progress.ts";
import { Button, Chip, Chips, contentTop, Fact, Gradual, Label, ListButton, ModTag, Need, Plate, Rich, Wrap, type Progress } from "../kit.tsx";
import { MODS, modStyle } from "../mods.ts";
import { BossIcon } from "../sprite.tsx";
import { app } from "../state.ts";
import { Cell, CellRows, CHART_WIDTH, Divider, Gate, Heading, Note, Rung } from "./flowchart.tsx";

const cellName = (name: string) => name.split("：")[0]!.replace("腐巢意志 /", "腐巢 /");

export function BossFlow() {
  const chart = createMemo(() => {
    const defeated = app.defeated();
    const stages = BOSS_STAGES.map((stage) => ({ stage, rows: visibleRows(stage, app.flowMods()) })).filter(({ rows }) => rows.length);
    const rows = stages.flatMap((entry) => entry.rows);
    const states = bossProgress(rows, defeated);
    const current = rows.find((row) => row.some((boss) => states.get(boss.id) === "now"));
    return { stages, rows, states, current };
  });
  const stateOf = (id: string): Progress => chart().states.get(id) ?? (app.defeated()[id] ? "past" : "later");
  const selected = () => bossOf(app.bossId()) ?? chart().current?.[0] ?? BOSS_STAGES[0]!.rows[0]![0]!;
  let scroll: ScrollHandle | undefined;
  let stageMark: Instance | undefined;
  let currentMark: Instance | undefined;
  /** 第一次打开停在当前这一步。 */
  const settle = (handle: ScrollHandle) => {
    scroll = handle;
    queueMicrotask(() => queueMicrotask(() => {
      if (!scroll || !currentMark?.placed) return;
      const step = contentTop(currentMark, scroll);
      const title = stageMark?.placed ? contentTop(stageMark, scroll) - 8 : 0;
      scroll.scrollTo(Math.max(title, step - 330, 0), false);
    }));
  };
  const pick = (id: string) => { playClick(); app.setBossId(id); };

  return (
    <HStack grow={1} spacing={15} align="stretch">
      <Scroll width={612} padding={[4, 4, 0, 0]} handle={settle}>
        <VStack width={CHART_WIDTH}>
          {/* 当前这一步要能滚到位，所以先建到它的下一阶段 */}
          <Gradual each={chart().stages} first={chart().stages.findIndex(({ rows }) => rows.includes(chart().current!)) + 2} step={1}>
            {({ stage, rows }, stageIndex) => {
              const all = rows.flat();
              const beaten = all.filter((boss) => app.defeated()[boss.id]).length;
              const state: Progress = beaten === all.length ? "past" : all.some((boss) => chart().states.get(boss.id) === "now") ? "now" : "later";
              const next = chart().stages[stageIndex() + 1]?.stage;
              return (
                <>
                  <Divider state={state} title={stage.title} note={`${beaten} / ${all.length}`} reached={state !== "later"} first={stageIndex() === 0}
                    ref={(instance) => { if (rows.includes(chart().current!)) stageMark = instance; }} />
                  <For each={rows}>
                    {(row) => {
                      const done = row.every((boss) => app.defeated()[boss.id]);
                      const some = row.some((boss) => app.defeated()[boss.id]);
                      const now = row.some((boss) => stateOf(boss.id) === "now");
                      const current = row === chart().current;
                      const state: Progress = done ? "past" : now ? "now" : "later";
                      const number = chart().rows.indexOf(row) + 1;
                      const gate = isGate(stage, row);
                      return (
                        <Rung state={state} badge={done ? "✓" : String(number)} reached={done || some} last={number === chart().rows.length}
                          head={current ? "建议先打" : undefined} note={row.length > 1 ? "难度相近，先打哪个都行" : ""} arm={gate ? 32 : undefined}
                          ref={(instance) => { if (current) currentMark = instance; }}>
                          <Show when={gate} fallback={
                            <CellRows line={current ? undefined : done || some ? "done" : now ? "now" : "idle"} cells={row.map((boss) => (
                              <Cell state={stateOf(boss.id)} icon={<BossIcon bossId={boss.id} size={38} gray={stateOf(boss.id) === "later"} />} name={cellName(boss.name)}
                                mod={modStyle(boss.modKey)} selected={selected().id === boss.id} onPress={() => pick(boss.id)} />
                            ))} />
                          }>
                            <Gate state={stateOf(row[0]!.id)} icon={<BossIcon bossId={row[0]!.id} size={46} gray={stateOf(row[0]!.id) === "later"} />} name={row[0]!.name}
                              mod={modStyle(row[0]!.modKey)} note={next ? `关底 Boss · 打完进入「${next.title}」` : "最终 Boss"} selected={selected().id === row[0]!.id} onPress={() => pick(row[0]!.id)} />
                          </Show>
                        </Rung>
                      );
                    }}
                  </For>
                </>
              );
            }}
          </Gradual>
        </VStack>
      </Scroll>
      <Show when={selected()} keyed>{(boss) => <BossDetail boss={boss} state={stateOf(boss.id)} rows={chart().rows} />}</Show>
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
        <Show when={boss.desc}><Rich text={boss.desc!} self={boss.name} /></Show>
        <Fact name="召唤方式"><Rich text={boss.summon} self={boss.name} /></Fact>
        <Show when={boss.biome}><Fact name="出没地形"><Rich text={boss.biome} /></Fact></Show>
        <For each={boss.summonItems}>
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
        </For>
        <Show when={boss.tips?.length}>
          <Heading text="讨伐要点" />
          <For each={boss.tips}>{(tip) => <Rich text={`• ${tip}`} self={boss.name} />}</For>
        </Show>
        <Heading text="核心掉落" />
        <Show when={boss.drops.length} fallback={<Note text="图鉴里没有它的掉落记录。" />}><Chips names={boss.drops} /></Show>
        <Show when={props.state === "later" && before().length}>
          <Heading text="建议先打" />
          <Wrap gap={9}><For each={before()}>{(entry) => <Chip kind="boss" target={entry.id} />}</For></Wrap>
        </Show>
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
