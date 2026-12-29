// 城镇 NPC：晶塔最佳室友，和每位 NPC 的入住条件、邻居偏好、售货。
import { createMemo, For, Show } from "solid-js";
import { HStack, Scroll, VStack, type ScrollHandle } from "@pocketjs/framework/ui";
import { itemRef, playClick } from "../bridge.ts";
import { bossOf } from "../data/bosses.ts";
import { NO_PYLON_SHOP, npcOf, PYLONS, TOWN_NPCS, type Pylon, type PylonGroup, type TownNpc } from "../data/npcs.ts";
import { F } from "../fonts.ts";
import { nextFrame } from "../frames.ts";
import { Button, Chip, Chips, Entry, Gradual, Label, Later, ModTag, Panel, Plate, Rich, Section, Shelf, Steps, TabBar, Views, Wrap, type Child, type Step } from "../kit.tsx";
import { MODS, NPC_MODS, type NpcMod } from "../mods.ts";
import { chosen, Select, type Option } from "../select.tsx";
import { ItemIcon, NpcIcon } from "../sprite.tsx";
import { app } from "../state.ts";

const MOD_FILTER: readonly Option<NpcMod>[] = NPC_MODS.map((mod) => [mod, MODS[mod].label, TOWN_NPCS.filter((npc) => npc.modKey === mod).length]);
const home = (name: string) => Boolean(app.presentNpcs()[name]);
const percent = (price: number) => `${Math.round(price * 100)}%`;
const PylonIcon = (props: { pylon: Pylon; size: number }) => <ItemIcon itemType={itemRef(props.pylon.name)?.itemType ?? 0} size={props.size} />;
const conditions = (npc: TownNpc) => npc.condition.split(/\s*\+\s*/);
const needs = (npc: TownNpc) => Boolean(npc.items?.length || npc.bosses?.length);

/** 入住要用到的物品和要先打的 Boss。 */
const Needs = (props: { npc: TownNpc }) => (
  <Wrap gap={9}>
    <For each={props.npc.items}>{(item) => <Chip target={item.name}><Show when={item.tag}><Label text={item.tag!} face={F.small} tone="muted" /></Show></Chip>}</For>
    <For each={props.npc.bosses?.filter(bossOf)}>
      {(id) => <Chip kind="boss" target={id}><Label text={app.defeated()[id] ? "已击败" : "未击败"} face={F.small} tone={app.defeated()[id] ? "good" : "bad"} /></Chip>}
    </For>
  </Wrap>
);

function Combo(props: { pylon: Pylon; group: PylonGroup; index: number }) {
  const mods = () => [...new Set(props.group.npcs.map((name) => npcOf(name)?.modKey))].filter((mod) => mod && mod !== "vanilla");
  const inside = () => props.group.npcs.filter(home).length;
  const title = () => mods().length ? "加入模组 NPC" : props.pylon.modKey === "calamity" ? "原版 NPC" : "原版组合";
  return (
    <VStack part="card" variant="combo" selected={app.combo() === props.index} padding={[11, 13, 13, 15]} spacing={10} onPress={() => { playClick(); app.setCombo(props.index); }}>
      <HStack spacing={6}>
        <Label text={title()} face={F.strong} />
        <For each={mods()}>{(mod) => <ModTag mod={MODS[mod!]} />}</For>
        <VStack grow={1} />
        <Label text={`已入住 ${inside()} / ${props.group.npcs.length}`} tone={inside() === props.group.npcs.length ? "good" : "muted"} />
      </HStack>
      <Wrap gap={9}>
        <Gradual each={props.group.npcs} step={2}>
          {(name, index) => <Chip kind="npc" target={name}><Label text={percent(props.group.prices[index()]!)} face={F.strong} tone={props.group.sellers.includes(name) ? "good" : "muted"} /></Chip>}
        </Gradual>
      </Wrap>
    </VStack>
  );
}

const Line = (props: { name: string; children: Child }) => (
  <HStack align="start" spacing={12}><VStack width={66} padding={[2, 0, 0, 0]}><Label text={props.name} face={F.strong} /></VStack><VStack grow={1}>{props.children}</VStack></HStack>
);

function PylonDetail(props: { pylon: Pylon }) {
  const { pylon } = props;
  let scroll: ScrollHandle | undefined;
  const group = () => pylon.combos[app.combo()] ?? pylon.combos[0];
  const steps = createMemo<Step[]>(() => {
    const now = group();
    return now ? now.npcs.map((name, index) => {
      const npc = npcOf(name)!;
      const inside = home(name);
      const why = now.why[index]!.join(" · ");
      return {
        id: name,
        state: inside ? "past" : "now",
        title: name,
        mod: MODS[npc.modKey],
        icon: () => <NpcIcon name={name} size={34} />,
        eyebrow: inside ? "✓ 已入住" : "待入住",
        note: (inside ? "已入住" : "待入住") + (why && ` · ${why}`),
        action: () => <Button label="查看 NPC" onPress={() => app.openNpc(name)} />,
        body: conditions(npc).join("，并且"),
        tips: why ? [`同住效果：${why}`] : [],
        footLabel: "需要",
        foot: needs(npc) ? () => <Needs npc={npc} /> : undefined,
      } satisfies Step;
    }) : [];
  });
  return (
    <Scroll grow={1} padding={[0, 10, 16, 0]} spacing={16} handle={(handle) => { scroll = handle; }}>
      <Later><Plate icon={<PylonIcon pylon={pylon} size={46} />} title={pylon.name} mod={MODS[pylon.modKey]} sub={<Label text={`放在${pylon.place}`} tone="muted" />}>
        <Button label="晶塔详情" onPress={() => app.openItemNamed(pylon.name)} />
      </Plate></Later>
      <Show when={group()} fallback={<Rich text="这座晶塔 NPC 不卖。它生成在灾厄的地狱群系里，找到后敲下来就能用。" face={F.lead} />}>
        <Section title="选一组室友" note="百分比是他们的售价，绿色的会卖这座晶塔" />
        <VStack spacing={12}><Gradual each={pylon.combos}>{(entry, index) => <Combo pylon={pylon} group={entry} index={index()} />}</Gradual></VStack>
        <Section title="这一组怎么凑齐" />
        <Show when={`${pylon.id}.${app.combo()}`} keyed>
          {(key) => <Steps name={`pylon.${key}`} steps={steps()} initial={steps().find((step) => step.state === "now")?.id} scroll={() => scroll} />}
        </Show>
      </Show>
      <Section title={pylon.rule === "find" ? "怎么使用" : "怎么买到"} />
      <Later last><VStack spacing={12}>
        <Show when={pylon.rule !== "find"}>
          <Line name="购买">
            <Rich text={pylon.rule === "any"
              ? `带着组合里的 NPC 住在${pylon.place}，附近有另一位 NPC 就卖，不看快乐度。`
              : `在${pylon.place}和 NPC 对话，售价在 90% 以下就卖。住得近的不超过 3 人，再加上喜欢的群系和邻居就能达到。`} />
          </Line>
        </Show>
        <Show when={pylon.rule === "happy"}>
          <Line name="不卖晶塔">
            <VStack spacing={8}><Chips kind="npc" names={NO_PYLON_SHOP} /><Label text="他们只能当邻居。" tone="muted" /></VStack>
          </Line>
        </Show>
        <Line name="传送"><Rich text="晶塔附近有任意 2 位城镇 NPC 就能用，不看快乐度。" /></Line>
      </VStack></Later>
    </Scroll>
  );
}

const Bar = (props: { children: Child }) => <><VStack height={1} background="#dcc394" />{props.children}</>;

function Side(props: { good?: boolean; title: string; rows: readonly (readonly [string, readonly string[], "npc" | "biome"])[] }) {
  const shown = () => props.rows.filter(([, names]) => names.length);
  return (
    <VStack grow={1} padding={[12, 14, 15, 14]} spacing={12}>
      <HStack spacing={7}>
        <VStack width={4} height={14} background={props.good ? "#4c8255" : "#a32a28"} />
        <Label text={props.title} face={F.strong} tone={props.good ? "good" : "bad"} />
      </HStack>
      <For each={shown()} fallback={<Label text="没有" tone="muted" />}>
        {([label, names, kind]) => (
          <HStack align="start" spacing={8}>
            <VStack width={44} padding={[3, 0, 0, 0]}><Label text={label} tone="muted" /></VStack>
            <VStack grow={1}>
              <Show when={kind === "npc"} fallback={<VStack padding={[3, 0, 0, 0]}><Label text={names.join("、")} face={F.strong} lines={2} /></VStack>}><Chips kind="npc" names={names} /></Show>
            </VStack>
          </HStack>
        )}
      </For>
    </VStack>
  );
}

function NpcDetail(props: { npc: TownNpc }) {
  const { npc } = props;
  const inside = () => home(npc.name);
  const pylons = PYLONS.flatMap((pylon) => pylon.combos.map((group, index) => ({ pylon, group, index }))).filter(({ group }) => group.npcs.includes(npc.name));
  const taste = [npc.biomes.length ? `喜欢住 ${npc.biomes.join("、")}` : "", npc.avoid.length ? `不喜欢 ${npc.avoid.join("、")}` : ""].filter(Boolean).join("　·　");
  return (
    <Scroll grow={1} padding={[0, 10, 18, 0]} spacing={18}>
      <Later><Plate icon={<NpcIcon name={npc.name} size={46} />} title={npc.name} mod={MODS[npc.modKey]} sub={<Label text={taste || "对群系没有偏好"} tone="muted" />}>
        <Label text={inside() ? "已入住" : "未入住"} face={F.strong} tone={inside() ? "good" : "warn"} />
      </Plate></Later>
      <Later><Panel title="入住条件" meta={<Label text={inside() ? "已满足" : "全部满足就会搬来"} tone="muted" />}>
        <VStack padding={[14, 14, 14, 14]} spacing={12}>
          <For each={conditions(npc)}>
            {(text) => (
              <HStack align="start" spacing={10}>
                <VStack padding={[3, 0, 0, 0]}>
                  <VStack width={16} height={16} align="center" justify="center" background={inside() ? "#4c8255" : "#fffaf0"} borderColor={inside() ? "#2c5636" : "#8d6335"} borderWidth={1}>
                    <Show when={inside()}><Label text="✓" face={F.small} color="#ffffff" /></Show>
                  </VStack>
                </VStack>
                <Rich grow={1} text={text} self={npc.name} />
              </HStack>
            )}
          </For>
        </VStack>
        <Show when={npc.detail}><Bar><VStack padding={[12, 14, 13, 14]}><Rich text={npc.detail} self={npc.name} tone="muted" /></VStack></Bar></Show>
        <Show when={needs(npc)}>
          <HStack part="card" variant="footer" padding={[10, 14, 11, 14]} spacing={14}><Label text="需要" tone="muted" /><VStack grow={1}><Needs npc={npc} /></VStack></HStack>
        </Show>
      </Panel></Later>
      <Later><Panel title="和谁住" meta={<Label text="住得近的人和所在群系会影响售价" tone="muted" />}>
        <Show when={npc.name !== "公主"} fallback={<VStack padding={14}><Label text="喜欢和所有人同住，放哪一组都行。" /></VStack>}>
          <HStack align="stretch">
            <Side good title="适合" rows={[["最爱", npc.love, "npc"], ["喜欢", npc.like, "npc"], ["群系", npc.biomes, "biome"]]} />
            <VStack width={1} background="#dcc394" />
            <Side title="避开" rows={[["讨厌", npc.hate, "npc"], ["不喜欢", npc.dislike, "npc"], ["群系", npc.avoid, "biome"]]} />
          </HStack>
        </Show>
      </Panel></Later>
      <Later last><Panel title="适合的晶塔" meta={<Show when={pylons.length}><Label text={`${pylons.length} 种组合`} tone="muted" /></Show>}>
        <Show when={!pylons.length}><VStack padding={14}><Label text="不在推荐组合里，按喜欢的群系安排即可。" tone="muted" /></VStack></Show>
        <Gradual each={pylons}>
          {({ pylon, group, index }, at) => (
            <>
              <Show when={at()}><VStack height={1} background="#dcc394" /></Show>
              <HStack padding={[11, 14, 11, 14]} spacing={10}>
                <Chip kind="pylon" target={pylon.id} onPress={() => app.openPylon(pylon.id, index)} />
                <Label text="同住" tone="muted" />
                <VStack grow={1}><Chips kind="npc" names={group.npcs.filter((name) => name !== npc.name)} /></VStack>
                <Label text="售价" tone="muted" />
                <Label text={percent(group.prices[group.npcs.indexOf(npc.name)]!)} face={F.strong} tone={group.sellers.includes(npc.name) ? "good" : "muted"} />
              </HStack>
            </>
          )}
        </Gradual>
      </Panel></Later>
      <Show when={npc.goods.length}><Later last><Panel title="出售"><VStack padding={14}><Chips names={npc.goods} /></VStack></Panel></Later></Show>
    </Scroll>
  );
}

export function NpcsPage() {
  const pylon = () => PYLONS.find((entry) => entry.id === app.pylonId()) ?? PYLONS[0]!;
  const list = createMemo(() => TOWN_NPCS.filter((npc) => app.npcMod() === "all" || npc.modKey === app.npcMod()));
  const npc = () => list().find((entry) => entry.name === app.npcName()) ?? list()[0]!;
  const [npcShown, pylonShown] = [nextFrame(npc), nextFrame(pylon)];
  return (
    <VStack grow={1} spacing={14}>
      <TabBar options={[["list", `全部 NPC (${TOWN_NPCS.length})`], ["pylons", "晶塔最佳室友"]] as const} value={app.npcMode()} onSelect={(mode) => { playClick(); app.setNpcMode(mode); }}>
        <Label text={`已入住 ${TOWN_NPCS.filter((entry) => home(entry.name)).length} / ${TOWN_NPCS.length}`} />
      </TabBar>
      <Views ids={["list", "pylons"]} value={app.npcMode()} ahead={app.warm()}>
        {(mode) => mode === "list" ? (
        <HStack grow={1} spacing={16} align="stretch">
          <VStack width={236} spacing={9}>
            <Select id="npcs.source" label="来源" options={MOD_FILTER} value={chosen(app.npcMod())} onChange={([mod]) => app.setNpcMod(mod ?? "all")} />
            <Shelf grow={1}>
              <Gradual each={list()} step={2}>
                {(entry) => (
                  <Entry icon={<NpcIcon name={entry.name} size={28} />} title={entry.name} mod={MODS[entry.modKey]} selected={npc() === entry} dim={home(entry.name)}
                    trailing={<Show when={home(entry.name)}><Label text="✓" face={F.strong} tone="good" /></Show>} onPress={() => app.openNpc(entry.name)} />
                )}
              </Gradual>
            </Shelf>
          </VStack>
          <Show when={npcShown()} keyed>{(entry) => <NpcDetail npc={entry} />}</Show>
        </HStack>
        ) : (
        <HStack grow={1} spacing={16} align="stretch">
          <Shelf width={236}>
            <Gradual each={PYLONS} step={2}>
              {(entry) => <Entry icon={<PylonIcon pylon={entry} size={28} />} title={entry.name} mod={MODS[entry.modKey]} selected={pylon() === entry} onPress={() => app.openPylon(entry.id)} />}
            </Gradual>
          </Shelf>
          <Show when={pylonShown()} keyed>{(entry) => <PylonDetail pylon={entry} />}</Show>
        </HStack>
        )}
      </Views>
    </VStack>
  );
}
