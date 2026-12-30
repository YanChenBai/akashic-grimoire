// 事件：查询、讨伐、入住、占卜的记录，每条都能直接走下一步。
import { createMemo, createSignal, Show } from "solid-js";
import { HStack, Scroll, VStack, ZStack } from "@pocketjs/framework/ui";
import { getItemDetail, itemRef, playClick } from "../bridge.ts";
import { ALL_BOSSES, bossOf } from "../data/bosses.ts";
import { npcOf, PYLONS } from "../data/npcs.ts";
import { F } from "../fonts.ts";
import { At, Box, Button, Gradual, Label, ListButton, Mark, ModTag, TabBar, type Child } from "../kit.tsx";
import { itemMod, modNamed, modStyle, type ModStyle } from "../mods.ts";
import { BossIcon, ItemIcon, NpcIcon } from "../sprite.tsx";
import { app, today, type EventKind, type EventRecord } from "../state.ts";

const KINDS: Record<EventKind, { mark: string; label: string; fill: string; edge: string }> = {
  look: { mark: "查", label: "查询", fill: "#2f6690", edge: "#1a3f5c" },
  boss: { mark: "讨", label: "讨伐", fill: "#8b2323", edge: "#4d1010" },
  home: { mark: "住", label: "入住", fill: "#3f6b47", edge: "#1f3d26" },
  scan: { mark: "占", label: "占卜", fill: "#6b4a94", edge: "#3b2458" },
};
const [filter, setFilter] = createSignal<"all" | EventKind>("all");

interface Told {
  icon: Child;
  name: string;
  mod?: ModStyle;
  note: string;
  actions: Child;
}

function tell(event: EventRecord): Told {
  const name = event.subject;
  if (event.kind === "look") {
    const ref = itemRef(name);
    const item = ref && getItemDetail(ref.id);
    const parts = item?.tree ?? [];
    const base = parts.length
      ? `${item!.station ? `在 ${item!.station}` : "徒手"}合成 · 材料已备齐 ${parts.filter((part) => app.have(part.itemType) >= part.count).length} / ${parts.length} 种`
      : item?.sources?.[0]?.text ?? "查看获取来源";
    return {
      icon: <ItemIcon itemType={ref?.itemType ?? 0} size={34} />,
      name,
      mod: ref ? itemMod(ref.id) : undefined,
      note: base + (event.count > 1 ? ` · 查过 ${event.count} 次` : ""),
      actions: <><Button label={parts.length ? "看合成" : "看来源"} onPress={() => app.openItem(ref?.id)} /><ListButton name={name} /></>,
    };
  }
  if (event.kind === "boss") {
    const boss = bossOf(name);
    const total = ALL_BOSSES.filter((entry) => app.worldDefeated()[entry.id]).length;
    return {
      icon: <BossIcon bossId={name} size={34} />,
      name: event.part ?? boss?.name ?? name,
      mod: boss && modStyle(boss.modKey),
      note: (event.rank ? `第 ${event.rank} 个讨伐的 Boss，共 ${ALL_BOSSES.length} 个` : `已讨伐 ${total} / ${ALL_BOSSES.length} 个 Boss`)
        + (event.count > 1 ? ` · 在这个世界打过 ${event.count} 次` : ""),
      actions: <Button label="看 Boss 流程" onPress={() => app.openBoss(name)} />,
    };
  }
  if (event.kind === "home") {
    const npc = npcOf(name);
    const pylon = PYLONS.find((entry) => entry.combos.some((group) => group.npcs.includes(name)));
    return {
      icon: <NpcIcon name={name} size={34} />,
      name,
      mod: npc && modNamed(npc.mod),
      note: pylon ? `适合住在${pylon.name}附近` : "按喜欢的群系安排",
      actions: <><Show when={pylon}>{(entry) => <Button label="看晶塔" onPress={() => app.openPylon(entry().id)} />}</Show><Button label="看 NPC" onPress={() => app.openNpc(name)} /></>,
    };
  }
  return {
    icon: <VStack width={34} height={34} align="center" justify="center" background="#1f2b40" borderColor="#2b1609" borderWidth={2}><Mark name="diamond" size={14} color="#d4a03a" /></VStack>,
    name: "地脉占卜完成",
    note: `${app.summary().ores.length} 种矿脉 · ${app.summary().structures.length} 处遗迹`,
    actions: <Button label="看地图" onPress={() => app.switchTab("ores")} />,
  };
}

function Row(props: { event: EventRecord }) {
  const told = tell(props.event);
  return (
    <HStack grow={1} spacing={12}>
      {told.icon}
      <VStack grow={1} spacing={2}>
        <HStack spacing={8}><Label text={told.name} face={F.strong} /><Show when={told.mod}>{(mod) => <ModTag mod={mod()} />}</Show></HStack>
        <Label text={told.note} tone="muted" />
      </VStack>
      <HStack spacing={8}>{told.actions}</HStack>
    </HStack>
  );
}

export function EventsPage() {
  const list = createMemo(() => app.events().filter((event) => filter() === "all" || event.kind === filter()));
  const tabs = () => [["all", `全部 (${app.events().length})`], ...(Object.keys(KINDS) as EventKind[]).map((kind) => [kind, `${KINDS[kind].label} (${app.events().filter((event) => event.kind === kind).length})`] as const)] as (readonly ["all" | EventKind, string])[];
  return (
    <VStack grow={1} spacing={12}>
      <TabBar options={tabs()} value={filter()} onSelect={(kind) => { playClick(); setFilter(kind); }}>
        <Show when={app.events().length}><Button label="清空记录" onPress={() => { playClick(); app.setEvents([]); }} /></Show>
      </TabBar>
      <Show when={list().length} fallback={
        <VStack grow={1} align="center" justify="center" spacing={12}>
          <Label text={app.events().length ? "这一类还没有记录" : "还没有记录"} face={F.h1} />
          <Label text="在游戏里把鼠标停在物品上按 K，会记在这里并直接打开合成树。" tone="muted" />
          <Label text="讨伐 Boss、NPC 入住、占卜完成也会记录。" tone="muted" />
        </VStack>
      }>
        <Scroll grow={1} padding={[4, 8, 12, 2]}>
          <Gradual each={list()}>
            {(event, index) => {
              const kind = KINDS[event.kind];
              const past = () => event.day !== undefined && event.day !== today();
              const latest = () => index() === 0;
              const middle = () => latest() ? 17 : 31;
              const last = () => index() === list().length - 1;
              return (
                <ZStack>
                  <HStack align="stretch" padding={[latest() ? 17 : 0, 0, 0, 15]}>
                    <Show when={!last()} fallback={<Box width={3} height={latest() ? 0 : middle()} fill="#c9ab78" />}><VStack width={3} background="#c9ab78" /></Show>
                  </HStack>
                  <VStack padding={[0, 2, latest() ? 24 : 14, 56]}>
                    <Show when={latest()} fallback={
                      <HStack part="card" variant="event" height={62} padding={[0, 14, 0, 12]} spacing={14}><Label width={40} text={past() ? event.day! : event.time} tone="muted" /><Row event={event} /></HStack>
                    }>
                      <VStack part="card" variant="card" padding={2}>
                        <HStack part="card" variant="head.now" height={34} padding={[0, 13, 2, 13]} spacing={8}>
                          <Mark name="diamond" size={8} tone="accent" />
                          <Label text={`最近一次${kind.label}`} face={F.h2} />
                          <Label text={past() ? `${event.day} ${event.time}` : event.time} tone="muted" />
                        </HStack>
                        <HStack padding={[14, 14, 16, 14]}><Row event={event} /></HStack>
                      </VStack>
                    </Show>
                  </VStack>
                  <At x={31} y={middle() - 1}><Box width={25} height={3} fill={latest() ? "#8b2323" : "#c9ab78"} /></At>
                  <At x={2} y={middle() - 15}>
                    <VStack width={29} height={29} align="center" justify="center" background={kind.fill} borderColor={kind.edge} borderWidth={2}><Label text={kind.mark} color="#ffffff" /></VStack>
                  </At>
                </ZStack>
              );
            }}
          </Gradual>
        </Scroll>
      </Show>
    </VStack>
  );
}
