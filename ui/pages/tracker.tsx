// 追踪清单：左边目标和进度，右边材料缺口和下一步。
import { createMemo, createSignal, For, mapArray, Show } from "solid-js";
import { HStack, Scroll, TextEditor, useUI, VStack, type ScrollHandle } from "@pocketjs/framework/ui";
import { getItemDetail, itemRef, playClick, type OreSummaryItem, type TrackedGoal, type TrackedMaterial, type TrackedPlace } from "../bridge.ts";
import { F } from "../fonts.ts";
import { Button, Chip, Entry, Label, Meter, Need, Plate, Section, Shelf, Steps, Tracked, Wrap, type Step } from "../kit.tsx";
import { itemMod } from "../mods.ts";
import { Compass, ItemIcon } from "../sprite.tsx";
import { app, PLACE_GOAL } from "../state.ts";

const enough = (material: TrackedMaterial) => app.have(material.itemType) >= material.count;
const readyOf = (goal: TrackedGoal) => goal.materials.filter(enough).length;
const doneOf = (goal: TrackedGoal) => app.isGathering(goal)
  ? Math.min(1, app.have(goal.itemType) / goal.materials[0]!.count)
  : goal.materials.length ? readyOf(goal) / goal.materials.length : 1;
const progressOf = (goal: TrackedGoal) => app.isGathering(goal)
  ? `${app.have(goal.itemType)} / ${goal.materials[0]!.count}`
  : `${readyOf(goal)} / ${goal.materials.length} 种`;

export function spotText(ore: OreSummaryItem): string {
  const spot = ore.spots[0];
  return spot ? wayText(spot) : "";
}

export function wayText(spot: { dx: number; dy: number; layer: string }): string {
  return `${spot.dx < 0 ? "西" : "东"} ${Math.abs(spot.dx)} 格 · ${spot.dy > 0 ? "下" : "上"} ${Math.abs(spot.dy)} 格 · ${spot.layer}`;
}

/** 数量：加减各一，点数字可直接输入。 */
function Quantity(props: { goal: TrackedGoal }) {
  const ui = useUI();
  const [typing, setTyping] = createSignal(false);
  let draft = "";
  const value = () => app.quantityOf(props.goal);
  const submit = () => {
    setTyping(false);
    if (draft.trim()) app.setQuantity(props.goal, Number(draft));
  };
  return (
    <HStack spacing={7}>
      <Button label="−" width={26} disabled={value() <= 1} onPress={() => app.setQuantity(props.goal, value() - 1)} />
      <Show when={typing()} fallback={
        <HStack part="well" width={56} height={26} justify="center" onPress={() => { draft = ""; setTyping(true); }}><Label text={value()} face={F.strong} /></HStack>
      }>
        <VStack part="well" width={56} height={26} padding={[0, 6, 0, 6]} justify="center">
          <TextEditor ui={ui} singleLine maxLength={4} placeholder={String(value())} handle={(editor) => editor.focus()} onChange={(snapshot) => { draft = snapshot.text; }} onSubmit={submit} />
        </VStack>
        <Button label="确定" primary onPress={submit} />
      </Show>
      <Button label="+" width={26} disabled={value() >= 9999} onPress={() => app.setQuantity(props.goal, value() + 1)} />
    </HStack>
  );
}

function GoalDetail(props: { goal: TrackedGoal }) {
  let scroll: ScrollHandle | undefined;
  const goal = () => props.goal;
  const gathering = () => app.isGathering(goal());
  const item = createMemo(() => getItemDetail(goal().id));
  const lacking = createMemo(() => goal().materials.filter((material) => !enough(material)));
  // 每种材料一张卡，跟着材料留着，数量和方位变了只换字
  const steps = mapArray(lacking, (material): Step => {
    const ore = createMemo(() => app.oreFor(material));
    const detail = createMemo(() => material.id ? getItemDetail(material.id) : null);
    const crafted = () => Boolean(detail()?.tree.length && !detail()!.gathered);
    const target = () => ore()?.itemName ?? material.name;
    const ref = createMemo(() => ore() ? itemRef(ore()!.itemName) : null);
    const missing = () => material.count - app.have(material.itemType);
    const guiding = createMemo(() => Boolean(ore() && goal().active && goal().preferredOre === ore()!.id));
    const block = createMemo(() => {
      const pin = guiding() ? app.pin() : undefined;
      return pin && pin.ore === ore()!.id ? app.blockOf(pin.ore, pin.x, pin.y) : undefined;
    });
    const pinned = createMemo(() => Boolean(block()));
    const say = () => {
      const [at, mine] = [block(), ore()];
      if (at) return `点选的那一处在 ${wayText(at)}`;
      if (mine) return mine.spots.length ? `最近的一处在 ${spotText(mine)}` : "这个世界还没扫描到它。";
      if (crafted()) return detail()!.station ? `在 ${detail()!.station} 合成` : "徒手合成";
      return detail()?.sources?.[0]?.text ?? "看图鉴里的来源";
    };
    return {
      id: String(material.itemType),
      state: "now",
      get title() { return `${ore() ? "去挖 " : crafted() ? "先做 " : "去找 "}${target()}`; },
      get mod() { return ref() ? itemMod(ref()!.id) : material.id ? itemMod(material.id) : undefined; },
      icon: () => <ItemIcon itemType={ref()?.itemType ?? material.itemType} size={34} />,
      get eyebrow() { return guiding() ? pinned() ? "◆ 导航中 · 点选的一处" : "◆ 导航中" : `还差 ${missing()} 个${ore() && target() !== material.name ? ` ${material.name}` : ""}`; },
      get note() { return say(); },
      get body() { return say(); },
      action: () => (
        <Show when={ore()} fallback={<Button label={crafted() ? "看合成" : "看来源"} onPress={() => app.openItem(material.id)} />}>
          <HStack spacing={7}>
            <Button label="看地图" onPress={() => app.showOre(ore()!.id)} />
            <Show when={pinned()}><Button label="改去最近的" onPress={() => app.navigateGoal(goal(), ore()!)} /></Show>
            <Show when={!guiding()}><Button label="导航到这" onPress={() => app.navigateGoal(goal(), ore()!)} /></Show>
          </HStack>
        </Show>
      ),
      footLabel: "材料",
      get foot() {
        return !ore() && crafted() ? () => (
          <Wrap gap={9}>
            <For each={detail()!.tree}>{(part) => <Chip target={part.name} id={part.id ?? undefined} itemType={part.itemType}><Need itemType={part.itemType} count={part.count * missing()} /></Chip>}</For>
          </Wrap>
        ) : undefined;
      },
    };
  });
  return (
    <Scroll grow={1} padding={[0, 10, 18, 0]} spacing={16} handle={(handle) => { scroll = handle; }}>
      <Plate icon={<ItemIcon itemType={goal().itemType} size={46} />} title={goal().name} mod={itemMod(goal().id)}
        sub={<Label text={goal().active ? "◆ 追踪中 · 游戏内悬浮窗显示这一项" : "未追踪"} tone={goal().active ? "warn" : "muted"} />}>
        <Button label="查图鉴" onPress={() => app.openItem(goal().id)} />
        <Button label="移除" onPress={() => app.removeGoal(goal().id)} />
        <Button label={goal().active ? "取消追踪" : "开始追踪"} primary={!goal().active} onPress={() => app.setActiveGoal(goal().active ? null : goal().id)} />
      </Plate>
      <HStack spacing={10}>
        <Label text={gathering() ? "采集数量" : "制作数量"} face={F.strong} />
        <Quantity goal={goal()} />
        <Meter grow={1} height={8} value={doneOf(goal())} />
        <Label text={gathering() ? progressOf(goal()) : `已备齐 ${progressOf(goal())}`} tone="muted" />
      </HStack>
      <Section title={gathering() ? "采集目标" : "材料"} />
      <VStack spacing={10}>
        <For each={goal().materials}>
          {(material) => (
            <Chip wide height={34} target={material.name} id={material.id ?? undefined} itemType={material.itemType}>
              <Meter width={120} value={app.have(material.itemType) / material.count} />
              <HStack width={78} justify="end"><Need itemType={material.itemType} count={material.count} /></HStack>
              <HStack width={70} justify="end">
                <Label text={enough(material) ? "✓ 备齐" : `还差 ${material.count - app.have(material.itemType)}`} face={F.small} tone={enough(material) ? "good" : "muted"} />
              </HStack>
            </Chip>
          )}
        </For>
      </VStack>
      <Section title="下一步" />
      <Show when={steps().length} fallback={
        <Label text={gathering() ? "已经采够了。" : `材料齐了，${item()?.station ? `去 ${item()!.station} 制作` : "徒手就能做"}。`} tone="good" />
      }>
        <Steps name={`goal.${goal().id}`} steps={steps()} initial={steps()[0]?.id} scroll={() => scroll} />
      </Show>
    </Scroll>
  );
}

function PlaceDetail(props: { place: TrackedPlace }) {
  const way = app.placeWay;
  const distance = () => Math.round(Math.hypot(way()?.dx ?? 0, way()?.dy ?? 0));
  return (
    <VStack grow={1} padding={[0, 10, 0, 0]} spacing={16}>
      <Plate icon={<ItemIcon itemType={props.place.itemType} size={46} />} title={props.place.name}
        sub={<Label text="◆ 导航中 · 游戏内悬浮窗指向这里" tone="warn" />}>
        <Show when={props.place.kind === "biomes"}><Button label="看这里的怪物" onPress={() => app.monstersAt(props.place.id)} /></Show>
        <Button label="看地图" onPress={() => app.showOnMap(props.place.kind, props.place.id)} />
        <Button label="结束导航" primary onPress={app.endPlace} />
      </Plate>
      <Section title="怎么走" />
      <Show when={way()} fallback={<Label text="打开地脉占卜后，这里会显示方向。" tone="muted" />}>
        <HStack spacing={16}>
          <Compass angle={(Math.atan2(way()?.dy ?? 0, way()?.dx ?? 0) * 180) / Math.PI} />
          <VStack grow={1} spacing={6}>
            <Label text={wayText(way() ?? { dx: 0, dy: 0, layer: "" })} face={F.strong} />
            <Label text={`直线 ${distance()} 格`} tone="muted" />
          </VStack>
        </HStack>
      </Show>
      <Label text="地点导航只带路，不影响物品清单。改去挖矿或结束导航后，悬浮窗回到清单里的目标。" tone="muted" />
    </VStack>
  );
}

export function TrackerPage() {
  const onPlace = () => Boolean(app.place() && (app.goalId() === PLACE_GOAL || !app.goals().length));
  // 和清单一样，结束导航时留着最后一处给详情读
  const place = createMemo<TrackedPlace | undefined>((before) => app.place() ?? before);
  const chosen = () => app.goals().find((goal) => goal.id === app.goalId()) ?? app.goals().find((goal) => goal.active) ?? app.goals()[0];
  // 清空清单时，详情里的计算可能比详情自己被移除先跑，留着最后一项给它读
  const shown = createMemo<TrackedGoal | undefined>((before) => chosen() ?? before);
  return (
    <Show when={app.goals().length || app.place()} fallback={
      <VStack grow={1} align="center" justify="center" spacing={12}>
        <Label text="清单还是空的" face={F.h1} />
        <Label text="在图鉴点“加入清单”，或在地脉、矿物流程点“加入追踪”。想去某片地形或遗迹，在地脉占卜点“导航”。" tone="muted" />
        <Button label="添加物品" primary onPress={() => app.switchTab("items")} />
      </VStack>
    }>
      <HStack grow={1} spacing={16} align="stretch" padding={[4, 0, 0, 0]}>
        <VStack width={262} spacing={9}>
          <Show when={app.place()}>
            <Label text="地点导航" face={F.strong} />
            <Tracked on label="正在导航"><Entry roomy icon={<ItemIcon itemType={place()!.itemType} size={36} />} title={place()!.name} selected={onPlace()}
              sub={<Label text={app.placeWay() ? wayText(app.placeWay()!) : "正在找路"} face={F.small} tone="muted" />}
              onPress={() => { playClick(); app.setGoalId(PLACE_GOAL); }} /></Tracked>
            <Label text="物品清单" face={F.strong} />
          </Show>
          <Shelf grow={1}>
            <For each={app.goals()} fallback={<Label text="还没有物品" tone="muted" />}>
              {(goal) => (
                <Tracked on={goal.active}><Entry roomy icon={<ItemIcon itemType={goal.itemType} size={36} />} title={goal.name} mod={itemMod(goal.id)} selected={!onPlace() && chosen() === goal}
                  sub={
                    <HStack spacing={10}>
                      <Meter grow={1} value={doneOf(goal)} />
                      <Label text={progressOf(goal)} face={F.small} tone="muted" />
                    </HStack>
                  }
                  onPress={() => { playClick(); app.setGoalId(goal.id); }} /></Tracked>
              )}
            </For>
          </Shelf>
          <HStack justify="between">
            <Button label="添加物品" onPress={() => app.switchTab("items")} />
            <Button label="清空清单" onPress={app.clearGoals} />
          </HStack>
        </VStack>
        <Show when={onPlace()} fallback={<Show when={chosen()?.id} keyed>{(_id) => <GoalDetail goal={shown()!} />}</Show>}><PlaceDetail place={place()!} /></Show>
      </HStack>
    </Show>
  );
}
