// 书的骨架：顶部书签页签、当前页、下拉框和提示条。封面与纸张由原生合成在底下。
import { batch, createSignal, For, Show, type JSX } from "solid-js";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import { HStack, VStack, ZStack } from "@pocketjs/framework/ui";
import { searchItems, searchMonsters } from "./bridge.ts";
import { CLASS_GUIDES } from "./classes.ts";
import { MOD_GUIDES } from "./data/guides.ts";
import { F } from "./fonts.ts";
import { Gradual, Label } from "./kit.tsx";
import { ClassesPage } from "./pages/classes.tsx";
import { EventsPage } from "./pages/events.tsx";
import { BAR, Stud } from "./pages/flowchart.tsx";
import { FlowsPage } from "./pages/flows.tsx";
import { GuidesPage } from "./pages/guides.tsx";
import { FilterMenu, ItemsPage } from "./pages/items.tsx";
import { MonstersPage } from "./pages/monsters.tsx";
import { NpcsPage } from "./pages/npcs.tsx";
import { OresPage } from "./pages/ores.tsx";
import { TrackerPage } from "./pages/tracker.tsx";
import { ALL_SOURCES, app, type TabId } from "./state.ts";

const TOTAL_ITEMS = searchItems("", ALL_SOURCES, "all", 0, 1).total;
const TOTAL_MONSTERS = searchMonsters("", ALL_SOURCES, "all", 0).total;

interface Tab {
  id: TabId;
  label: string;
  color: string;
  count?: () => number;
  page: () => JSX.Element;
}

const TABS: readonly Tab[] = [
  { id: "items", label: "物品图鉴", color: "#2a628f", count: () => TOTAL_ITEMS, page: ItemsPage },
  { id: "monsters", label: "怪物图鉴", color: "#5b3a6e", count: () => TOTAL_MONSTERS, page: MonstersPage },
  { id: "flows", label: "流程", color: "#9e2a2b", page: FlowsPage },
  { id: "classes", label: "职业流派", color: "#216e75", count: () => CLASS_GUIDES.length, page: ClassesPage },
  { id: "guides", label: "模组手册", color: "#2f6e49", count: () => MOD_GUIDES.length, page: GuidesPage },
  { id: "ores", label: "地脉占卜", color: "#a36617", page: OresPage },
  { id: "npcs", label: "城镇 NPC", color: "#7a4c28", page: NpcsPage },
  { id: "tracker", label: "追踪清单", color: "#8f3f1d", count: () => app.goals().length + (app.place() ? 1 : 0), page: TrackerPage },
  { id: "events", label: "事件", color: "#643ca3", count: () => app.events().length, page: EventsPage },
];

function TabButton(props: { tab: Tab }) {
  const on = () => app.tab() === props.tab.id;
  const text = () => props.tab.count ? `${props.tab.label} (${props.tab.count()})` : props.tab.label;
  return (
    <HStack height={on() ? 45 : 40} padding={[on() ? 7 : 5, on() ? 9 : 7, 14, on() ? 9 : 7]} background={on() ? "#f2e2be" : props.tab.color}
      borderColor="#3a2312" borderWidth={2} pressedBackground="#d8c39b" onPress={() => app.switchTab(props.tab.id)}>
      <Label text={text()} face={on() ? F.strong : F.body} color={on() ? "#362010" : "#fff8eb"} />
    </HStack>
  );
}

export default function App() {
  app.start();
  // 页签先变，隔一帧再换内容，这样点下去马上有反应，不用等新页面建完。
  const [page, setPage] = createSignal(app.tab());
  // 旧页面先藏着，下一帧再拆，新页面能早一点露面
  const [leaving, setLeaving] = createSignal<TabId>();
  let waited = false;
  onFrame(() => {
    if (leaving()) setLeaving(undefined);
    const changed = page() !== app.tab();
    if (changed && waited) batch(() => {
      setLeaving(page());
      setPage(app.tab());
    });
    waited = changed && !waited;
  });
  return (
    <ZStack width={1080} height={760}>
      <HStack anchor="topLeading" height={56} padding={[0, 0, 0, 78]} align="end" spacing={3}>
        <For each={TABS}>{(tab) => <TabButton tab={tab} />}</For>
      </HStack>
      {/* 底色要铺满纸面的合成区域（y 56–686），内容再往里收 4 */}
      <VStack padding={[56, 76, 74, 77]}>
        <VStack grow={1} padding={[4, 0, 2, 0]} background="#edd9b4">
          <For each={TABS.filter((tab) => tab.id === page() || tab.id === leaving())}>
            {(tab) => <VStack grow={1} hidden={tab.id !== page()}>{tab.page()}</VStack>}
          </For>
        </VStack>
      </VStack>
      {/* 斜边图形第一次用要逐像素画。空闲时先画好流程图的菱形钉，打开流程页就不用等。 */}
      <ZStack anchor="topLeading" width={13} height={13} opacity={0}>
        <Gradual each={app.warm() ? Object.values(BAR) : []} first={0} step={1}>{(bar) => <Stud bar={bar} />}</Gradual>
      </ZStack>
      <FilterMenu />
      <Show when={app.toast()}>
        <VStack anchor="bottom" padding={[0, 0, 84, 0]}>
          <HStack part="card" variant="plate" height={34} padding={[0, 16, 0, 16]}><Label text={app.toast()} /></HStack>
        </VStack>
      </Show>
    </ZStack>
  );
}
