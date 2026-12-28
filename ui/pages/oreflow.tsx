// 矿物流程：按镐力分档，每一档先挖什么、再做哪把镐，过关还要先打谁。
import { createMemo, createSignal, For, Show } from "solid-js";
import { HStack, Scroll, VStack, type Instance, type ScrollHandle } from "@pocketjs/framework/ui";
import { getItemDetail, getUpgrades, itemRef, playClick } from "../bridge.ts";
import { bossOf } from "../data/bosses.ts";
import { ORE_TIERS, type FlowOre } from "../data/ores.ts";
import { F } from "../fonts.ts";
import { Button, Chip, contentTop, Fact, Gradual, Label, ListButton, ModTag, Need, Plate, Rich, Wrap, type Child, type Progress } from "../kit.tsx";
import { MODS, modStyle, type PlayMod } from "../mods.ts";
import { BossIcon, ItemIcon } from "../sprite.tsx";
import { app } from "../state.ts";
import { Cell, CellRows, CHART_WIDTH, Divider, Gate, Heading, Note, Rung } from "./flowchart.tsx";
import { ALL_ORES, allPicks, type TieredPick } from "./pickaxes.ts";

const FEW = 6;
/** 还没收到背包时按铜镐算 */
const STARTER = { itemType: 3509, name: "铜镐", power: 35 };
const own = () => app.bestPick() ?? STARTER;
const typeOf = (name: string) => itemRef(name)?.itemType ?? 0;
const shown = (mod: string) => app.flowMods()[mod as PlayMod] ?? false;
const ready = (pick: TieredPick) => pick.craftable && pick.materials.length > 0 && pick.materials.every(([type, count]) => app.have(type) >= count);

const [expanded, setExpanded] = createSignal<Record<number, boolean>>({});

function oreState(ore: FlowOre & { tier: number }): Progress {
  if (ore.boss && !app.defeated()[ore.boss]) return "later";
  return ore.pick > own().power ? "later" : ore.tier === 0 ? "past" : "now";
}

function PickCell(props: { pick: TieredPick; next?: number }) {
  const { pick } = props;
  const isReady = () => ready(pick);
  const digsNext = props.next !== undefined && pick.power >= props.next;
  return (
    <HStack part="card" variant={isReady() ? "pick.ready" : "pick"} selected={app.orePick()?.name === pick.name} grow={1} height={44} padding={[0, 8, 0, 6]} spacing={7}
      onPress={() => { playClick(); app.setOrePick({ kind: "pick", name: pick.name }); }}>
      <ItemIcon itemType={pick.itemType} size={28} gray={!isReady()} />
      <VStack grow={1} spacing={1}>
        <Label text={pick.name} face={F.strong} />
        <HStack spacing={5}>
          <Show when={isReady()} fallback={<Label text={MODS[pick.modKey as PlayMod].label} face={F.small} tone="muted" />}><ModTag mod={modStyle(pick.modKey)} /></Show>
          <Label text={isReady() ? "材料齐" : pick.craftable ? "" : "掉落"} face={F.small} tone={isReady() ? "warn" : "muted"} />
        </HStack>
      </VStack>
      <Label text={`${pick.power}%`} face={F.strong} tone={digsNext ? "good" : "muted"} />
    </HStack>
  );
}

function PickList(props: { tier: number; picks: readonly TieredPick[]; next?: number }) {
  const sorted = () => [...props.picks].sort((a, b) => {
    const digs = (pick: TieredPick) => Number(props.next !== undefined && pick.power >= props.next);
    return Number(ready(b)) - Number(ready(a)) || digs(b) - digs(a);
  });
  const all = () => expanded()[props.tier];
  return (
    <VStack spacing={11}>
      <CellRows gapY={18} cells={(all() ? sorted() : sorted().slice(0, FEW)).map((pick) => <PickCell pick={pick} next={props.next} />)} />
      <Show when={props.picks.length > FEW}>
        <HStack justify="center" height={24} onPress={() => { playClick(); setExpanded((now) => ({ ...now, [props.tier]: !now[props.tier] })); }}>
          <Label text={all() ? "收起" : `还有 ${props.picks.length - FEW} 把，点开看全部`} tone="warn" />
        </HStack>
      </Show>
    </VStack>
  );
}

export function OreFlow() {
  const tiers = createMemo(() => ORE_TIERS.map((tier, index) => ({
    tier,
    index,
    ores: ALL_ORES.filter((ore) => ore.tier === index && shown(ore.mod)),
    picks: allPicks().filter((pick) => pick.tier === index && shown(pick.modKey)),
  })).filter((entry) => entry.ores.length || entry.picks.length));
  const reached = createMemo(() => ORE_TIERS.reduce((best, tier, index) => tier.pick <= own().power ? index : best, 0));
  let currentMark: Instance | undefined;
  const settle = (handle: ScrollHandle) => queueMicrotask(() => queueMicrotask(() => {
    if (currentMark?.placed) handle.scrollTo(Math.max(0, contentTop(currentMark, handle) - 8), false);
  }));

  return (
    <HStack grow={1} spacing={15} align="stretch">
      <Scroll width={612} padding={[4, 4, 0, 0]} handle={settle}>
        <VStack width={CHART_WIDTH}>
          {/* 当前这一档要能滚到顶上，所以先建到它后面两档 */}
          <Gradual each={tiers()} first={tiers().findIndex(({ index }) => index === reached()) + 3} step={1}>
            {({ tier, index, ores, picks }, at) => {
              const next = ORE_TIERS[index + 1];
              const state: Progress = index < reached() ? "past" : index === reached() ? "now" : "later";
              const passed = state !== "later";
              const last = at() === tiers().length - 1;
              const gate = next?.gate && next.gate !== tier.gate ? bossOf(next.gate) : undefined;
              const better = next ? picks.filter((pick) => pick.power >= next.pick).length : 0;
              return (
                <>
                  <Divider state={state} title={tier.pick ? `${tier.pick}% 镐力` : "任意镐"} note={state === "past" ? "✓" : state === "now" ? "你在这里" : undefined}
                    reached={passed} first={at() === 0} ref={(instance) => { if (state === "now") currentMark = instance; }} />
                  <Show when={ores.length}>
                    <Rung state={state} badge="挖" reached={passed} last={last && !picks.length}>
                      <CellRows line={passed ? "done" : "idle"} cells={ores.map((ore) => {
                        const own = oreState(ore);
                        return (
                          <Cell state={state === "past" && own === "now" ? "past" : own} icon={<ItemIcon itemType={typeOf(ore.name)} size={38} gray={own === "later"} />} name={ore.name}
                            mod={MODS[ore.mod]} note={own === "later" && ore.boss ? ore.hint : undefined} selected={app.orePick()?.name === ore.name}
                            onPress={() => { playClick(); app.setOrePick({ kind: "ore", name: ore.name }); }} />
                        );
                      })} />
                    </Rung>
                  </Show>
                  <Show when={picks.length}>
                    <Rung state={state} badge="做" reached={state === "past"} last={last}
                      head={state === "now" ? next ? `下一步：换一把 ${next.pick}% 以上的镐` : "可做的镐" : undefined} note={next ? "绿色数字的都可以" : ""}>
                      <Show when={state === "now"} fallback={
                        <VStack part="card" variant="pickTray" padding={[12, 14, 16, 14]} spacing={13}>
                          <HStack spacing={10}>
                            <Label text="可做的镐" face={F.strong} />
                            <Label text={!next ? "已是最高档" : better ? `绿色数字能挖下一档 ${next.pick}% 的矿` : "这一档的镐还挖不动下一档"} tone="muted" />
                          </HStack>
                          <PickList tier={index} picks={picks} next={next?.pick} />
                        </VStack>
                      }><PickList tier={index} picks={picks} next={next?.pick} /></Show>
                    </Rung>
                  </Show>
                  <Show when={gate} keyed>
                    {(boss) => {
                      const beaten = () => Boolean(app.defeated()[boss.id]);
                      return (
                        <Rung state={beaten() ? "past" : "later"} badge="打" reached={beaten()} arm={21}>
                          <Gate small state={beaten() ? "past" : "later"} icon={<BossIcon bossId={boss.id} size={30} gray={!beaten()} />} name={boss.name} mod={modStyle(boss.modKey)}
                            note={beaten() ? "已击败" : `打完才有 ${next!.pick}% 的矿`} onPress={() => app.openBoss(boss.id)} />
                        </Rung>
                      );
                    }}
                  </Show>
                </>
              );
            }}
          </Gradual>
        </VStack>
      </Scroll>
      <Detail />
    </HStack>
  );
}

function Detail() {
  const chosen = createMemo(() => {
    const pick = app.orePick();
    if (pick?.kind === "pick") {
      const found = allPicks().find((entry) => entry.name === pick.name);
      if (found) return { pick: found };
    }
    const tier = ORE_TIERS.reduce((best, entry, index) => entry.pick <= own().power ? index : best, 0);
    return { ore: ALL_ORES.find((ore) => ore.name === pick?.name) ?? ALL_ORES.find((ore) => ore.tier === tier && shown(ore.mod)) ?? ALL_ORES[0]! };
  });
  return (
    <VStack part="card" variant="sheet" grow={1}>
      <Show when={chosen()} keyed>{(entry) => entry.pick ? <PickDetail pick={entry.pick} /> : <OreDetail ore={entry.ore!} />}</Show>
    </VStack>
  );
}

const Foot = (props: { children: Child }) => (
  <>
    <VStack height={1} background="#d6bd8b" />
    <VStack padding={[11, 12, 11, 12]}><Wrap gap={6}>{props.children}</Wrap></VStack>
  </>
);

const pickChip = (pick: TieredPick, wide = false) => (
  <Chip wide={wide} target={pick.name} id={pick.id} itemType={pick.itemType} onPress={() => { playClick(); app.setOrePick({ kind: "pick", name: pick.name }); }}>
    <Label text={`${pick.power}%`} face={F.strong} />
  </Chip>
);
const oreChip = (ore: FlowOre) => (
  <Chip wide target={ore.name} onPress={() => { playClick(); app.setOrePick({ kind: "ore", name: ore.name }); }}><Label text={`${ore.pick}%`} tone="muted" /></Chip>
);

function OreDetail(props: { ore: FlowOre & { tier: number } }) {
  const { ore } = props;
  const ref = itemRef(ore.name);
  const makes = () => allPicks().filter((pick) => pick.craftable && pick.tier === ore.tier && shown(pick.modKey) && pick.ores.includes(ore.name));
  const uses = createMemo(() => ref ? getUpgrades(ref.id).slice(0, 6) : []);
  const next = ORE_TIERS[ore.tier + 1];
  const toNext = () => next ? allPicks().filter((pick) => pick.power >= next.pick && pick.tier <= ore.tier && pick.tier >= ore.tier - 1 && shown(pick.modKey)).slice(0, 4) : [];
  const scanned = () => app.oreNamed(ore.name);
  const short = () => ore.pick - own().power;
  return (
    <>
      <Plate icon={<ItemIcon itemType={ref?.itemType ?? 0} size={46} />} title={ore.name}
        sub={<><ModTag mod={MODS[ore.mod]} /><Label text={ore.pick ? `需要 ${ore.pick}% 镐力` : "任意镐都能挖"} tone="muted" /></>} />
      <Scroll grow={1} padding={[8, 8, 18, 14]} spacing={6}>
        <Fact name="在哪里"><Rich text={ore.where} /></Fact>
        <Fact name="生成条件"><Rich text={ore.unlock} /></Fact>
        <Fact name="你的镐">
          <HStack spacing={6}>
            <Chip form="inline" target={own().name} />
            <Label text={`${own().power}%，${short() <= 0 ? "挖得动" : `还差 ${short()}%`}`} tone={short() <= 0 ? "good" : "bad"} />
          </HStack>
        </Fact>
        <Show when={makes().length}>
          <Heading text="能做的镐" />
          <VStack spacing={8}><For each={makes()}>{(pick) => pickChip(pick, true)}</For></VStack>
        </Show>
        <Show when={uses().length}>
          <Heading text="直接用途" />
          <Wrap gap={9}><For each={uses()}>{(use) => <Chip target={use.name} id={use.id} itemType={use.itemType} />}</For></Wrap>
        </Show>
        <Show when={next && (next.gate || toNext().length)}>
          <Heading text={`通往 ${next!.pick}% 档`} />
          <Wrap gap={9}>
            <Show when={next!.gate}>
              <Chip kind="boss" target={next!.gate!}><Label text={app.defeated()[next!.gate!] ? "✓" : "未击败"} face={F.small} tone={app.defeated()[next!.gate!] ? "good" : "bad"} /></Chip>
            </Show>
            <For each={toNext()}>{(pick) => pickChip(pick)}</For>
          </Wrap>
        </Show>
        <Show when={app.summary().available && !scanned()}><VStack padding={[12, 0, 0, 0]}><Note text="这个世界还没扫描到它。" /></VStack></Show>
      </Scroll>
      <Foot>
        <Show when={ref}>
          {(item) => app.goalOf(item().id)
            ? <Button label="在清单中 · 去看" onPress={() => { app.setGoalId(item().id); app.switchTab("tracker"); }} />
            : <Button label="加入追踪" primary onPress={() => app.trackOre(ore.name)} />}
        </Show>
        <Show when={scanned()}>{(found) => <Button label="占卜位置" onPress={() => app.showOre(found().id)} />}</Show>
        <Button label="图鉴" onPress={() => app.openItemNamed(ore.name)} />
      </Foot>
    </>
  );
}

function PickDetail(props: { pick: TieredPick }) {
  const { pick } = props;
  const item = getItemDetail(pick.id);
  const unlocks = () => ALL_ORES.filter((ore) => ore.pick <= pick.power && ore.pick > own().power && shown(ore.mod));
  return (
    <>
      <Plate icon={<ItemIcon itemType={pick.itemType} size={46} />} title={pick.name}
        sub={<><ModTag mod={modStyle(pick.modKey)} /><Label text={`镐力 ${pick.power}%`} tone="muted" /></>} />
      <Scroll grow={1} padding={[8, 8, 18, 14]} spacing={8}>
        <Show when={item?.tree.length} fallback={
          <>
            <Heading text="获取来源" />
            <For each={item?.sources?.slice(0, 5)} fallback={<Note text="探索获取。" />}>{(source) => <Rich text={source.text} self={pick.name} />}</For>
          </>
        }>
          <Fact name="制作站"><Rich text={item!.station || "徒手合成"} /></Fact>
          <Heading text="材料" />
          <For each={item!.tree}>{(part) => <Chip wide target={part.name} id={part.id ?? undefined} itemType={part.itemType}><Need itemType={part.itemType} count={part.count} /></Chip>}</For>
        </Show>
        <Heading text="换上后能新挖到" />
        <For each={unlocks()} fallback={<Note text={`没有新矿，你现在的镐是 ${own().power}%。`} />}>{oreChip}</For>
      </Scroll>
      <Foot>
        <ListButton name={pick.name} primary />
        <Button label="合成树" onPress={() => app.openItem(pick.id)} />
      </Foot>
    </>
  );
}
