// 流程：Boss 与矿物是流程图，其余三条是步骤列表。
import { createMemo, Show } from "solid-js";
import { Scroll, Text, VStack, type ScrollHandle } from "@pocketjs/framework/ui";
import { playClick } from "../bridge.ts";
import { ALL_BOSSES, bossOf } from "../data/bosses.ts";
import { ORE_TIERS } from "../data/ores.ts";
import { FLOW_TABS, FLOWS, flowState, type Flow } from "../data/flows.ts";
import { F } from "../fonts.ts";
import { Button, Chips, Label, Later, Steps, TabBar, Views, type Step } from "../kit.tsx";
import { modEnabled, MODS, stepMod, type PlayMod } from "../mods.ts";
import { Select } from "../select.tsx";
import { app } from "../state.ts";
import { BossFlow } from "./bosses.tsx";
import { OreFlow } from "./oreflow.tsx";

function Line(props: { flow: Flow }) {
  let scroll: ScrollHandle | undefined;
  const steps = createMemo<Step[]>(() => {
    const list = props.flow.steps.filter((step) => app.flowShows(stepMod(step.mod)) && modEnabled(stepMod(step.mod), app.enabledMods()));
    const first = list.find((step) => flowState(step, app.defeated()) === "now");
    return list.map((step) => {
      const state = flowState(step, app.defeated());
      const note = state === "past" ? "已过阶段" : state === "now" ? "现在可做" : `击败${bossOf(step.unlock!)?.name ?? ""}后解锁`;
      return {
        id: step.id,
        state,
        title: step.title,
        mod: MODS[stepMod(step.mod)],
        eyebrow: step === first ? "◆ 建议先做" : note,
        note,
        body: step.desc,
        tips: step.tips,
        action: step.boss ? () => <Button label="查看 Boss" onPress={() => app.openBoss(step.boss!)} /> : undefined,
        foot: step.items?.length ? () => <Chips names={step.items!} /> : undefined,
      };
    });
  });
  const initial = () => steps().find((step) => step.eyebrow.startsWith("◆"))?.id;
  return (
    <Scroll grow={1} padding={[4, 6, 10, 0]} spacing={16} handle={(handle) => { scroll = handle; }}>
      <Text role={F.body} tone="muted">{props.flow.intro}</Text>
      <Steps name={props.flow.id} steps={steps()} initial={initial()} scroll={() => scroll} />
    </Scroll>
  );
}

/** 流程里写到了哪些来源就列哪些。 */
const SOURCES = [...new Set([
  ...ALL_BOSSES.map((boss) => boss.modKey as PlayMod),
  ...ORE_TIERS.flatMap((tier) => tier.ores.map((ore) => ore.mod)),
  ...FLOWS.flatMap((flow) => flow.steps.map((step) => stepMod(step.mod))),
])].sort((a, b) => Object.keys(MODS).indexOf(a) - Object.keys(MODS).indexOf(b));

export function FlowsPage() {
  const mods = () => SOURCES.filter((mod) => modEnabled(mod, app.enabledMods()));
  const beaten = () => ALL_BOSSES.filter((boss) => app.defeated()[boss.id]).length;
  return (
    <VStack grow={1} spacing={12}>
      <Later><TabBar options={FLOW_TABS.map((tab) => [tab.id, tab.label] as const)} value={app.flowId()} onSelect={(id) => { playClick(); app.setFlowId(id); }}>
        <Show when={app.flowId() === "bosses"}><Label text={`已讨伐 ${beaten()} / ${ALL_BOSSES.length}`} /></Show>
        <Select id="flows.source" label="来源" multi width={132} options={mods().map((mod) => [mod, MODS[mod].label] as const)} value={app.flowMods()} onChange={app.setFlowMods} />
      </TabBar></Later>
      <Views ids={FLOW_TABS.map((tab) => tab.id)} value={app.flowId()} ahead={app.warm()}>
        {(id) => id === "bosses" ? <BossFlow /> : id === "ores" ? <OreFlow /> : <Line flow={FLOWS.find((flow) => flow.id === id)!} />}
      </Views>
    </VStack>
  );
}
