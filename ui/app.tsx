// 书的骨架：顶部书签页签、当前页、下拉框和提示条。封面与纸张由原生合成在底下。
import { createEffect, For, on, Show, type JSX } from "solid-js";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import { HStack, useUI, VStack, ZStack } from "@pocketjs/framework/ui";
import { searchItems, searchMonsters, setTyping } from "./bridge.ts";
import { CLASS_GUIDES } from "./classes.ts";
import { F } from "./fonts.ts";
import { workFrame } from "./frames.ts";
import { atOnce, Label, Mark, Views } from "./kit.tsx";
import { ClassesPage } from "./pages/classes.tsx";
import { EventsPage } from "./pages/events.tsx";
import { BAR, Stud } from "./pages/flowchart.tsx";
import { FlowsPage } from "./pages/flows.tsx";
import { GuidesPage } from "./pages/guides.tsx";
import { ItemsPage } from "./pages/items.tsx";
import { MonstersPage } from "./pages/monsters.tsx";
import { NpcsPage } from "./pages/npcs.tsx";
import { OresPage } from "./pages/ores.tsx";
import { TrackerPage } from "./pages/tracker.tsx";
import { SelectMenu } from "./select.tsx";
import { app, TAB_IDS, type TabId } from "./state.ts";

const TOTAL_ITEMS = searchItems("", [], "all", 0, 1).total;
const TOTAL_MONSTERS = searchMonsters("", [], "all", 0).total;

interface Tab {
  id: TabId;
  label: string;
  color: string;
  count?: () => number;
  page: () => JSX.Element;
}

const TABS: Record<TabId, Tab> = {
  items: { id: "items", label: "物品图鉴", color: "#2a628f", count: () => TOTAL_ITEMS, page: ItemsPage },
  monsters: { id: "monsters", label: "怪物图鉴", color: "#5b3a6e", count: () => TOTAL_MONSTERS, page: MonstersPage },
  flows: { id: "flows", label: "流程", color: "#9e2a2b", page: FlowsPage },
  classes: { id: "classes", label: "职业流派", color: "#216e75", count: () => CLASS_GUIDES.length, page: ClassesPage },
  guides: { id: "guides", label: "模组手册", color: "#2f6e49", count: () => app.guides.length, page: GuidesPage },
  ores: { id: "ores", label: "地脉占卜", color: "#a36617", page: OresPage },
  npcs: { id: "npcs", label: "城镇 NPC", color: "#7a4c28", page: NpcsPage },
  tracker: { id: "tracker", label: "追踪清单", color: "#8f3f1d", count: () => app.goals().length + (app.place() ? 1 : 0), page: TrackerPage },
  events: { id: "events", label: "事件", color: "#643ca3", count: () => app.events().length, page: EventsPage },
};

function TabButton(props: { tab: Tab }) {
  const on = () => app.tab() === props.tab.id;
  const text = () => props.tab.count ? `${props.tab.label} (${props.tab.count()})` : props.tab.label;
  const { down, press } = atOnce(() => app.switchTab(props.tab.id));
  return (
    <HStack height={on() ? 45 : 40} padding={[on() ? 7 : 5, on() ? 9 : 7, 14, on() ? 9 : 7]} background={on() ? "#f2e2be" : props.tab.color}
      borderColor="#3a2312" borderWidth={2} pressedBackground="#d8c39b" onDown={down} onPress={press}>
      <Label text={text()} face={on() ? F.strong : F.body} color={on() ? "#362010" : "#fff8eb"} />
    </HStack>
  );
}

function NavButton(props: { step: -1 | 1; label: string }) {
  const enabled = () => app.canTravel(props.step);
  const { down, press } = atOnce(() => app.travel(props.step));
  return (
    <HStack part="button" variant={enabled() ? "nav" : "nav.off"} width={30} height={40} padding={[0, 0, 19, 0]} justify="center"
      onDown={enabled() ? down : undefined} onPress={enabled() ? press : undefined}>
      <Label text={props.label} face={F.strong} />
    </HStack>
  );
}

export default function App() {
  app.start();
  const ui = useUI();
  // 页面只是停到一边，里面的搜索框要自己放开键盘
  createEffect(on(app.tab, () => ui.input.setTextTarget(null), { defer: true }));
  let booting = true;
  onFrame(() => {
    setTyping(ui.input.textTarget() !== null);
    workFrame(app.warm(), booting);
    booting = false;
  });
  return (
    <ZStack width={1080} height={760}>
      <HStack anchor="topLeading" height={56} padding={[0, 0, 0, 78]} align="end" spacing={3}>
        <For each={TAB_IDS}>{(id) => <TabButton tab={TABS[id]} />}</For>
      </HStack>
      <HStack anchor="topTrailing" height={56} padding={[0, 78, 0, 0]} align="end" spacing={3}>
        <NavButton step={-1} label="←" />
        <NavButton step={1} label="→" />
      </HStack>
      {/* 底色要铺满纸面的合成区域（y 56–686），内容再往里收 4 */}
      <VStack padding={[56, 76, 74, 77]}>
        <VStack grow={1} padding={[4, 0, 2, 0]} background="#edd9b4">
          <Views ids={TAB_IDS} value={app.tab()} ahead={app.warm()}>{(id) => TABS[id].page()}</Views>
        </VStack>
      </VStack>
      {/* 斜边图形第一次用要逐像素画，画好还会让整本书重画一次。启动时先画好流程图的菱形钉和下拉框的箭头。 */}
      <ZStack anchor="topLeading" width={13} height={13} opacity={0}>
        <For each={Object.values(BAR)}>{(bar) => <Stud bar={bar} />}</For>
        <HStack part="button" variant="open" height={13}><Mark name="tipUp" size={9} tone="muted" /></HStack>
      </ZStack>
      <SelectMenu />
      <Show when={app.toast()}>
        <VStack anchor="bottom" padding={[0, 0, 84, 0]}>
          <HStack part="card" variant="plate" height={34} padding={[0, 16, 0, 16]}><Label text={app.toast()} /></HStack>
        </VStack>
      </Show>
    </ZStack>
  );
}
