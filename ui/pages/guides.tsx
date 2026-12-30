// 模组手册：装了的模组每个一篇。数量、版本和快捷键从游戏里读，用法是写好的；没写到的用作者自己的介绍。
import { createMemo, For, Show } from "solid-js";
import { HStack, Scroll, VStack, type ScrollHandle } from "@pocketjs/framework/ui";
import { itemRef, playClick } from "../bridge.ts";
import { GUIDE_GROUPS, PACK, type GuidePage } from "../data/guides.ts";
import { TOWN_NPCS } from "../data/npcs.ts";
import { F } from "../fonts.ts";
import { nextFrame } from "../frames.ts";
import { Button, Chips, Entry, Gradual, Label, Later, Plate, Rich, Section, Shelf, Steps, Wrap } from "../kit.tsx";
import { modNamed } from "../mods.ts";
import { ItemIcon, ModIcon } from "../sprite.tsx";
import { app } from "../state.ts";

const title = (page: GuidePage) => page.id === PACK ? "整套模组怎么玩" : modNamed(page.id).label;
const icon = (page: GuidePage, size: number) => page.slot < 0
  ? <ItemIcon itemType={itemRef(page.steps[0]?.items?.[0] ?? "天顶剑")?.itemType ?? 0} size={size} />
  : <ModIcon slot={page.slot} size={size} />;
/** 游戏里的名字和书里的一样时不重复写 */
const subtitle = ({ mod, tag, ...page }: GuidePage) => mod ? `${mod.name === modNamed(page.id).label ? "" : `${mod.name} · `}版本 ${mod.version}` : tag;

const count = (mods: readonly { id: string; count: number }[], id: string) => mods.find((mod) => mod.id === id)?.count ?? 0;

/** 这个模组有多少东西，点一下去对应的页只看它的。 */
function Contents(props: { id: string }) {
  const { id } = props;
  const parts = [
    ["物品", count(app.itemMods, id), "件", () => app.showItems({ mods: [id] })],
    ["怪物", count(app.monsterMods, id), "种", () => app.showMonsters(id)],
    ["城镇 NPC", TOWN_NPCS.filter((npc) => npc.mod === id).length, "位", () => app.showNpcs(id)],
    ["改动其他物品", count(app.changingMods, id), "件", () => app.showItems({ changedBy: [id] })],
  ] as const;
  const some = parts.filter(([, amount]) => amount);
  return (
    <Show when={some.length} fallback={<Label text="没有自己的物品和怪物，也没有改动别的物品" tone="muted" />}>
      <Wrap gap={9}>
        <For each={some}>{([name, amount, unit, open]) => <Button label={`${name} ${amount} ${unit} · 去看`} onPress={open} />}</For>
      </Wrap>
    </Show>
  );
}

/** 游戏里按键的内部名换成键盘上写的。 */
const KEY_NAMES: Record<string, string> = {
  OemTilde: "~", OemOpenBrackets: "[", OemCloseBrackets: "]", OemQuotes: "'", OemQuestion: "/", OemPipe: "\\", OemSemicolon: ";",
  OemComma: ",", OemPeriod: ".", OemMinus: "-", OemPlus: "=", Mouse1: "鼠标左键", Mouse2: "鼠标右键", Mouse3: "鼠标中键", Mouse4: "鼠标侧键 1",
  Mouse5: "鼠标侧键 2", LeftControl: "左 Ctrl", RightControl: "右 Ctrl", LeftShift: "左 Shift", RightShift: "右 Shift", LeftAlt: "左 Alt",
  RightAlt: "右 Alt", CapsLock: "Caps Lock", Space: "空格", Back: "退格", Enter: "回车",
};
const keyName = (key: string) => key.split(" / ").map((one) => KEY_NAMES[one] ?? one.replace(/^NumPad/, "小键盘 ").replace(/^D(\d)$/, "$1")).join(" 或 ");

const Keys = (props: { id: string }) => (
  <Show when={app.modKeys()[props.id]?.length}>
    <Section title="快捷键" note="在 设置 › 控制 › 键位绑定 里修改" />
    <Wrap gap={9}>
      <For each={app.modKeys()[props.id]}>
        {(bind) => (
          <HStack part="card" variant="item" height={28} padding={[0, 5, 0, 9]} spacing={9}>
            <Label text={bind.name} />
            <HStack part="well" height={20} padding={[0, 7, 0, 7]}><Label text={bind.key ? keyName(bind.key) : "未设置"} face={bind.key ? F.strong : F.small} tone={bind.key ? undefined : "faint"} /></HStack>
          </HStack>
        )}
      </For>
    </Wrap>
  </Show>
);

function Guide(props: { page: GuidePage }) {
  const { page } = props;
  let scroll: ScrollHandle | undefined;
  return (
    <Scroll grow={1} padding={[0, 10, 16, 0]} spacing={16} handle={(handle) => { scroll = handle; }}>
      <Later><Plate icon={icon(page, 46)} title={title(page)} sub={<Label text={subtitle(page)} tone="muted" />} /></Later>
      <Show when={page.id !== PACK}><Later><Contents id={page.id} /></Later></Show>
      <Show when={page.summary} fallback={
        <Later>
          <Section title="作者的介绍" />
          <VStack spacing={9}><For each={(page.mod?.about || "这个模组没有写介绍。").split("\n")}>{(line) => <Rich text={line} />}</For></VStack>
        </Later>
      }>
        <Later><Rich text={page.summary} face={F.lead} /></Later>
      </Show>
      <Later><Keys id={page.id} /></Later>
      <Show when={page.steps.length}>
        <Later><Steps name={`guide.${page.id}`} initial="0" scroll={() => scroll} steps={page.steps.map((step, index) => ({
          id: String(index),
          state: "now" as const,
          title: step.title,
          eyebrow: `第 ${index + 1} 节`,
          body: step.desc,
          foot: step.items?.length ? () => <Chips names={step.items!} /> : undefined,
        }))} /></Later>
      </Show>
    </Scroll>
  );
}

export function GuidesPage() {
  const chosen = createMemo(() => app.guides.find((page) => page.id === app.guide()));
  const page = nextFrame(chosen);
  /** 每一类的第一篇上面写类别 */
  const heads = new Map(GUIDE_GROUPS.map(([group, name]) => [app.guides.find((one) => one.group === group), name]));
  return (
    <HStack grow={1} spacing={18} align="stretch">
      <Shelf width={232}>
        <Gradual each={app.guides} step={2}>
          {(one) => (
            <VStack spacing={9}>
              <Show when={heads.get(one)}>{(name) => <HStack padding={[6, 0, 0, 4]}><Label text={name()} face={F.strong} tone="muted" /></HStack>}</Show>
              <Entry icon={icon(one, 28)} title={title(one)} sub={<Label text={one.tag} face={F.small} tone="muted" />} selected={chosen() === one} onPress={() => { playClick(); app.setGuide(one.id); }} />
            </VStack>
          )}
        </Gradual>
      </Shelf>
      <Show when={page()} keyed>{(page) => <Guide page={page} />}</Show>
    </HStack>
  );
}
