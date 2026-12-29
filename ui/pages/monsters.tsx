// 怪物图鉴：左边搜索列表，右边是描述、属性、出没环境和掉落。资料由游戏导出，装了什么模组就有什么怪物。
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";
import { HStack, Scroll, TextEditor, useUI, VStack, type EditorHandle } from "@pocketjs/framework/ui";
import { getMonster, playClick, type MonsterKind } from "../bridge.ts";
import { placeId } from "../data/biomes.ts";
import { F } from "../fonts.ts";
import { Button, Chip, Label, Later, Panel, Plate, Rich, Wrap } from "../kit.tsx";
import { SearchShelf } from "../list.tsx";
import { itemMod, MODS } from "../mods.ts";
import { MonsterIcon } from "../sprite.tsx";
import { ALL_SOURCES, app } from "../state.ts";
import { DropGroups, Odds } from "./drops.tsx";

const KINDS: readonly (readonly [MonsterKind, string])[] = [["all", "全部"], ["normal", "普通"], ["boss", "Boss"]];

function SearchBar() {
  const ui = useUI();
  let editor: EditorHandle | undefined;
  const source = app.monsters;
  // 从别的页面跳来搜时，框里的字也要跟着换
  createEffect(() => {
    const query = source.query();
    if (editor && editor.model.value().text !== query) editor.model.setValue(query);
  });
  const trail = app.monsterTrail;
  const go = (step: -1 | 1) => { playClick(); trail.go(step); };
  const mods = () => [["全部", ALL_SOURCES] as const, ...app.monsterMods().map(([key, bit]) => [key === "other" ? "其他模组" : MODS[key].label, bit] as const)];
  return (
    <HStack part="card" variant="well" height={38} padding={[0, 6, 0, 6]} spacing={6}>
      <Button label="←" disabled={!trail.canGo(-1)} onPress={() => go(-1)} />
      <Button label="→" disabled={!trail.canGo(1)} onPress={() => go(1)} />
      <VStack part="well" grow={1} height={26} justify="center" padding={[0, 9, 0, 9]}>
        <TextEditor ui={ui} singleLine handle={(handle) => { editor = handle; }} initial={{ text: source.query() }}
          placeholder="搜索怪物名、拼音、英文名或出没地" onChange={(snapshot) => source.type(snapshot.text)} />
      </VStack>
      <Show when={source.query()}><Button label="清空" onPress={() => { playClick(); editor?.clear(); }} /></Show>
      <VStack width={4} />
      <For each={mods()}>
        {([label, bit]) => <Button label={label} primary={app.monsterMask() === bit} onPress={() => { playClick(); source.refilter(() => app.setMonsterMask(bit)); }} />}
      </For>
      <VStack width={1} height={20} background="#b99763" />
      <For each={KINDS}>
        {([kind, label]) => <Button label={label} primary={app.monsterKind() === kind} onPress={() => { playClick(); source.refilter(() => app.setMonsterKind(kind)); }} />}
      </For>
      <Label text={`${source.results().total} 种`} tone="muted" width={48} align="right" />
    </HStack>
  );
}

const range = (values: readonly number[]) => values.map((value) => String(value).replace(/\B(?=(\d{3})+$)/g, ",")).join("–");
/** 内部名拆成单词：BlueSlime → Blue Slime */
const words = (name: string) => name.replace(/([a-z\d])(?=[A-Z])/g, "$1 ");

function Detail() {
  const monster = app.monster;
  const facts = createMemo(() => {
    const now = monster();
    return now ? [
      ["生命", range(now.life)], ["伤害", range(now.damage)], ["防御", range(now.defense)],
      ["击退抗性", `${now.knockback}%`], ["掉落钱币", now.coins || "无"],
    ] as const : [];
  });
  return (
    <Show when={monster()} keyed fallback={<VStack grow={1} align="center" justify="center"><Label text="从左边选一种怪物" tone="muted" /></VStack>}>
      {(now) => (
        <VStack grow={1} spacing={10}>
          <Later><Plate icon={<MonsterIcon npcType={now.npcType} size={46} />} title={now.name} mod={itemMod(now.id)}
            sub={<Label text={[now.boss ? "Boss" : now.rare ? "稀有怪物" : "怪物", words(now.enName)].join(" · ")} tone="muted" />}>
            <Show when={now.bossId}><Button label="Boss 攻略" primary onPress={() => app.openBoss(now.bossId!)} /></Show>
          </Plate></Later>
          <Scroll grow={1} padding={[8, 8, 18, 1]} spacing={26}>
            <Later><Panel title="图鉴描述">
              <VStack padding={[14, 14, 15, 14]} spacing={16}>
                <Show when={now.text} fallback={<Label text="游戏图鉴里没有它的介绍。" tone="muted" />}><Rich text={now.text} self={now.name} leading={22} /></Show>
                <HStack align="start" spacing={12}>
                  <VStack padding={[3, 0, 0, 0]}><Label text="出没" tone="muted" /></VStack>
                  <VStack grow={1}>
                    <Show when={now.places.length} fallback={<VStack padding={[3, 0, 0, 0]}><Label text="图鉴没有记载，多半由事件或其他怪物召唤" tone="muted" /></VStack>}>
                      <Wrap gap={8}>
                        <For each={now.places}>
                          {(place) => placeId(place)
                            ? <Chip kind="place" target={place} />
                            : <HStack height={25} padding={[0, 9, 0, 9]} background="#e6d2a6" borderColor="#b99763" borderWidth={1}><Label text={place} /></HStack>}
                        </For>
                      </Wrap>
                    </Show>
                  </VStack>
                </HStack>
              </VStack>
            </Panel></Later>
            <Later><Panel title="属性" meta={<Label text={now.variants > 1 ? `普通难度 · ${now.variants} 个变种` : "普通难度"} tone="muted" />}>
              <HStack align="stretch">
                <For each={facts()}>
                  {([label, value], index) => (
                    <>
                      <Show when={index()}><VStack width={1} background="#dcc394" /></Show>
                      <VStack grow={1} padding={[12, 6, 13, 6]} spacing={6} align="center"><Label text={label} tone="muted" /><Label text={value} face={F.strong} /></VStack>
                    </>
                  )}
                </For>
              </HStack>
            </Panel></Later>
            <Later><Panel title="掉落物" meta={<Show when={now.drops.length}><Label text={`共 ${new Set(now.drops.map((drop) => drop.itemType)).size} 种`} tone="muted" /></Show>}>
              <Show when={now.drops.length} fallback={<VStack padding={14}><Label text={now.boss ? "本体不掉东西，战利品在宝藏袋或其他部位上。" : "除了钱币，不掉别的东西。"} tone="muted" /></VStack>}>
                <DropGroups drops={now.drops}>
                  {(drop) => <Chip wide height={34} target={drop.name} id={drop.id} itemType={drop.itemType}><Odds drop={drop} /></Chip>}
                </DropGroups>
              </Show>
            </Panel></Later>
          </Scroll>
        </VStack>
      )}
    </Show>
  );
}

const MOST = 12;
const MOST_PLACES = 8;

/** 物品页的“掉落怪物”，按概率从高到低。 */
export function Droppers(props: { panel: Parameters<typeof Panel>[0]["ref"] }) {
  const [all, setAll] = createSignal("");
  const open = () => all() === app.selectedId();
  const list = () => app.droppers();
  /** 掉率高的怪物在哪出没，同一片地形只列一次 */
  const places = createMemo(() => {
    const found = new Map<string, string>();
    for (const { id } of list().slice(0, MOST)) for (const place of getMonster(id)?.places ?? []) {
      const at = placeId(place);
      if (at && !found.has(at)) found.set(at, place);
    }
    return [...found.values()].slice(0, MOST_PLACES);
  });
  return (
    <Panel ref={props.panel} title="掉落怪物" meta={<Label text={`共 ${new Set(list().map((entry) => entry.id)).size} 种，概率从高到低`} tone="muted" />}
      action={<Show when={list().length > MOST}><Button label={open() ? "收起" : "展开全部"} onPress={() => { playClick(); setAll(open() ? "" : app.selectedId()); }} /></Show>}>
      <Show when={places().length}>
        <HStack align="start" spacing={12} padding={[13, 12, 0, 12]}>
          <VStack padding={[3, 0, 0, 0]}><Label text="去哪找" tone="muted" /></VStack>
          <VStack grow={1}><Wrap gap={8}><For each={places()}>{(place) => <Chip kind="place" target={place} />}</For></Wrap></VStack>
        </HStack>
      </Show>
      <DropGroups drops={open() ? list() : list().slice(0, MOST)}>
        {(entry) => <Chip kind="monster" wide height={34} target={entry.name} id={entry.id} itemType={entry.npcType}><Odds drop={entry} /></Chip>}
      </DropGroups>
    </Panel>
  );
}

export function MonstersPage() {
  return (
    <Show when={app.monsterMods().length} fallback={
      <VStack grow={1} align="center" justify="center" spacing={8}>
        <Label text="还没有怪物资料" face={F.h2} />
        <Show when={app.modVersion() === "旧版"} fallback={
          <Label text="完全退出游戏再打开，加载模组时会自动导出。还是空的话，把 client.log 发给作者。" tone="muted" />
        }>
          <Label text="游戏里加载的是旧版模组，它不会导出怪物。" tone="bad" />
          <Label text="退出游戏，重新运行安装包。联机时服务器也要换新版，否则一进服又会换回旧版。" tone="muted" />
        </Show>
      </VStack>
    }>
      <VStack grow={1} spacing={10}>
        <Later><SearchBar /></Later>
        <HStack grow={1} spacing={14} align="stretch">
          <SearchShelf source={app.monsters} selected={app.monsterTrail.current()} empty="没有找到匹配的怪物" hint="试试缩短关键词，或把来源换成“全部”" onOpen={app.openMonster}
            icon={(item) => <MonsterIcon npcType={item()?.npcType ?? 0} size={28} />} />
          <Later><Detail /></Later>
        </HStack>
      </VStack>
    </Show>
  );
}
