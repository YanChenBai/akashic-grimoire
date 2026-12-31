// 地脉占卜：左边矿脉、遗迹或地形，右边地图上直接标出来，下面是最近的几处。
import { createMemo, createSignal, For, Show } from "solid-js";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import { HStack, VStack, ZStack } from "@pocketjs/framework/ui";
import { biomeAt, itemRef, oreHoverLabel, pickOre, playClick, type OreSpot, type OreSummaryItem } from "../bridge.ts";
import { PLACE_ICONS } from "../data/biomes.ts";
import { F } from "../fonts.ts";
import { nextFrame, useShown } from "../frames.ts";
import { Button, Entry, Gradual, Held, Label, Later, Plate, Section, Shelf, Stars, TabBar, Views } from "../kit.tsx";
import { MODS, modStyle, type ModKey } from "../mods.ts";
import { chosen, Select, type Option } from "../select.tsx";
import { Compass, ItemIcon, OreMap } from "../sprite.tsx";
import { app, ORE_MAP, type OreMode } from "../state.ts";
import { wayText } from "./tracker.tsx";

const HINTS = {
  ores: "滚轮缩放 · 左键拖拽 · 点矿块可单独追踪",
  structures: "滚轮缩放 · 左键拖拽 · 点遗迹可单独追踪",
  biomes: "滚轮缩放 · 左键拖拽 · 点当前地形可追踪 · 点别的颜色换地形",
};
const LAYERS = ["地表", "地下", "洞穴", "地狱"];
const iconType = (ore: OreSummaryItem) => itemRef(PLACE_ICONS[ore.id] ?? "")?.itemType ?? itemRef(ore.itemName)?.itemType ?? itemRef(ore.name)?.itemType ?? 0;

function amount(ore: OreSummaryItem): string {
  if (app.oreMode() === "structures") return "遗迹方位";
  if (app.oreMode() === "biomes") return `约占世界的 ${ore.total}%`;
  if (ore.isPointTreasure) return `共 ${ore.total} 处`;
  return `共 ${ore.total.toLocaleString("en-US")} 格`;
}

function heading(spot: OreSpot): string {
  const side = Math.abs(spot.dx) < 40 ? "正" : spot.dx < 0 ? "左" : "右";
  return `${side}${spot.dy > 0 ? "下" : "上"}方`;
}

function SpotCard(props: { ore: OreSummaryItem; spot: OreSpot; index: number; onPick: () => void }) {
  const on = () => app.focused() === props.index;
  const going = () => app.isPlace(props.ore.id, props.spot);
  const angle = () => (Math.atan2(props.spot.dy, props.spot.dx) * 180) / Math.PI;
  const vein = () => app.oreMode() === "ores" && !props.ore.isPointTreasure;
  const way = (label: string, value: number) => <HStack spacing={5}><Label text={label} tone="muted" /><Label text={Math.abs(value)} face={F.strong} /><Label text="格" /></HStack>;
  return (
    <VStack part="card" variant="spot" selected={on()} grow={1} padding={2} onPress={() => { playClick(); props.onPick(); app.setFocused(props.index); app.setView(vein() ? 16 : app.oreMode() === "biomes" ? 4 : 10, props.spot.normX, props.spot.normY); }}>
      <HStack part="card" variant={on() ? "spotHead.on" : "spotHead"} height={30} padding={[0, 10, 1, 7]} spacing={8}>
        <VStack width={18} height={18} align="center" justify="center" background="#d4a03a"><Label text={props.index + 1} face={F.smallBold} color="#3b2416" /></VStack>
        <Label grow={1} text={heading(props.spot)} face={F.strong} />
        <Show when={going()} fallback={<Label text={props.spot.layer} tone="muted" />}><Label text="◆ 已追踪" face={F.smallBold} tone="warn" /></Show>
      </HStack>
      <HStack padding={[9, 12, 8, 12]} spacing={13}>
        <Compass angle={angle()} />
        <VStack grow={1} spacing={3}>
          {way(props.spot.dx < 0 ? "向西" : "向东", props.spot.dx)}
          {way(props.spot.dy > 0 ? "向下" : "向上", props.spot.dy)}
        </VStack>
      </HStack>
      <VStack height={1} background="#d6bd8b" />
      <HStack height={27} padding={[0, 12, 0, 12]}>
        <Label grow={1} text={vein() ? `附近 ${props.spot.count} 格` : app.oreMode() === "biomes" ? "到这片中心" : "直线距离"} tone="muted" />
        <Show when={vein()} fallback={<Label text={`${props.spot.distance} 格`} face={F.strong} />}>
          <Stars value={Math.min(5, Math.max(1, Math.round(Math.log2(props.spot.count + 1) - 1.5)))} />
        </Show>
      </HStack>
    </VStack>
  );
}

/** 地图左上角的选中条和右上角的工具栏。点在它们上面不算点地图。 */
const PICK_WIDTH = 448;
const TOOLS_WIDTH = 184;
const BAR_BOTTOM = 36;

function OreDetail(props: { ore: OreSummaryItem }) {
  const [hint, setHint] = createSignal("");
  const shown = useShown();
  onFrame(() => { if (shown()) setHint(oreHoverLabel()); });
  const [picked, setPicked] = createSignal<{ ore: string; x: number; y: number }>();
  const pinned = () => app.oreMode() === "ores" && app.pin()?.ore === props.ore.id ? app.pin() : undefined;
  const trackedPlace = () => app.oreMode() !== "ores" && app.place()?.id === props.ore.id ? app.place() : undefined;
  const fresh = () => picked()?.ore === props.ore.id ? picked() : undefined;
  /** 刚点的优先，没有就显示正在追踪的那一处 */
  const block = createMemo(() => {
    const at = fresh() ?? pinned() ?? trackedPlace();
    return at && app.blockOf(props.ore.id, at.x, at.y);
  });
  const following = createMemo(() => {
    if (app.oreMode() === "ores") {
      const at = pinned();
      const now = at && app.blockOf(at.ore, at.x, at.y);
      return Boolean(now && now.x === block()?.x && now.y === block()?.y);
    }
    const to = trackedPlace();
    return Boolean(to && block() && to.x === block()!.x && to.y === block()!.y);
  });
  const focus = createMemo(() => { const at = block() ?? trackedPlace(); return at && [at.x, at.y]; }, undefined, { equals: (a, b) => a?.[0] === b?.[0] && a?.[1] === b?.[1] });
  const biome = () => app.oreMode() === "biomes";
  const tap = (u: number, v: number) => {
    const x = u * ORE_MAP.width;
    if (v * ORE_MAP.height < BAR_BOTTOM && (x > ORE_MAP.width - TOOLS_WIDTH || (block() && x < PICK_WIDTH + 8))) return;
    const at = pickOre(u, v);
    if (at) {
      playClick();
      const { tilesX, tilesY } = app.summary();
      const hit = props.ore.spots.findIndex((spot) => Math.hypot(spot.normX * tilesX - at.x, spot.normY * tilesY - at.y) < 16);
      app.setFocused(hit);
      setPicked({ ore: props.ore.id, ...at });
      return;
    }
    if (biome()) {
      const id = biomeAt(u, v);
      if (!id || id === props.ore.id) {
        setPicked(undefined);
        return;
      }
      playClick();
      setPicked(undefined);
      app.setFocused(-1);
      if (app.oreMod() !== "all") app.setOreMod("all");
      app.setOreId(id);
      return;
    }
    setPicked(undefined);
  };
  const here = () => biome() && app.summary().here === props.ore.id;
  /** 追踪点中的那一处，没点就去最近的 */
  const aim = () => props.ore.spots[app.focused()] ?? props.ore.spots[0];
  const go = () => {
    const mode = app.oreMode();
    if (mode !== "ores" && aim()) app.goPlace(mode, props.ore, aim()!, iconType(props.ore));
  };
  const ref = createMemo(() => itemRef(props.ore.itemName));
  const depth = () => props.ore.depthPcts.map((value, index) => `${LAYERS[index]} ${Math.round(value)}%`).join("　");
  const zoom = (factor: number) => {
    playClick();
    const { zoom: level, x, y } = app.view();
    app.setView(level * factor, x, y);
  };
  return (
    <VStack grow={1} spacing={12}>
      <Plate icon={<ItemIcon itemType={iconType(props.ore)} size={46} />} title={props.ore.name} mod={modStyle(props.ore.modKey)}
        sub={<Label text={biome() ? `${here() ? "◆ 你就在这里　·　" : ""}${amount(props.ore)}` : `${amount(props.ore)}　·　${depth()}`} tone={here() ? "warn" : "muted"} />}>
        <Show when={biome()}><Button label="看这里的怪物" onPress={() => app.monstersAt(props.ore.id)} /></Show>
        <Show when={ref()}>
          {(item) => (
            <>
              <Button label="查合成" onPress={() => app.openItem(item().id)} />
              <Show when={app.oreMode() === "ores"}>
                {app.goalOf(item().id)
                  ? <Button label="已追踪 · 去看" onPress={() => { app.setGoalId(item().id); app.switchTab("tracker"); }} />
                  : <Button label="加入追踪" primary onPress={() => app.trackOre(props.ore.itemName)} />}
              </Show>
            </>
          )}
        </Show>
        <Show when={app.oreMode() !== "ores" && aim()}>
          {app.isPlace(props.ore.id, aim())
            ? <Button label="取消追踪" onPress={app.endPlace} />
            : <Button label={app.focused() >= 0 ? `追踪第 ${app.focused() + 1} 处` : "追踪最近的"} primary onPress={go} />}
        </Show>
      </Plate>
      <ZStack width={ORE_MAP.width} height={ORE_MAP.height}>
        <OreMap oreId={props.ore.id} rev={app.scanRevision() + app.marksRevision()} width={ORE_MAP.width} height={ORE_MAP.height} zoom={app.view().zoom} centerX={app.view().x} centerY={app.view().y}
          wide={app.mapWide()} focus={focus()} onViewChange={app.moveView} onTap={tap} />
        <Later><Held when={block()}>
          {(at) => (
            <VStack anchor="topLeading" padding={[8, 0, 0, 8]}>
              <HStack part="card" variant="plate" width={PICK_WIDTH} height={28} padding={[0, 4, 0, 9]} spacing={6}>
                <Label text={following() ? "◆ 已追踪" : "◆ 已选中"} face={F.smallBold} tone="warn" />
                <Label grow={1} text={`${wayText(at())}${app.oreMode() !== "ores" || props.ore.isPointTreasure ? "" : ` · ${at().count >= 999 ? "999+" : at().count} 格`}`} face={F.small} />
                <Show when={app.oreMode() === "ores"} fallback={
                  following()
                    ? <Button small label="取消追踪" onPress={() => { setPicked(undefined); app.endPlace(); }} />
                    : <Button small label="追踪这一处" primary onPress={() => {
                      app.goPlaceAt(app.oreMode() as "structures" | "biomes", props.ore, at().x, at().y, at().layer, iconType(props.ore));
                      setPicked(undefined);
                    }} />
                }>
                  <Show when={ref()}>
                    {following()
                      ? <Button small label="取消指定" onPress={() => { setPicked(undefined); app.untrackBlock(); }} />
                      : <Button small label="追踪这一处" primary onPress={() => { app.trackBlock(props.ore, at().x, at().y); setPicked(undefined); }} />}
                  </Show>
                </Show>
                <Show when={!following()}><Button small label="×" width={20} onPress={() => { playClick(); setPicked(undefined); }} /></Show>
              </HStack>
            </VStack>
          )}
        </Held></Later>
        <Later><VStack anchor="topTrailing" padding={[8, 8, 0, 0]}>
          <HStack part="card" variant="plate" height={28} padding={[0, 4, 0, 4]} spacing={4}>
            <Button small label="−" width={20} onPress={() => zoom(1 / 1.6)} />
            <Label width={34} face={F.small} align="center" text={`${app.view().zoom.toFixed(1)}×`} />
            <Button small label="+" width={20} onPress={() => zoom(1.6)} />
            <Button small label="定位我" onPress={() => { playClick(); app.setFocused(-1); app.setView(Math.max(8, app.view().zoom), app.player().x, app.player().y); }} />
            <Button small label="复位" onPress={() => { playClick(); app.resetView(); }} />
          </HStack>
        </VStack></Later>
        <Later><VStack anchor="bottomLeading" padding={[0, 0, 8, 8]}>
          <HStack part="card" variant="plate" height={24} padding={[0, 9, 0, 9]} spacing={10}>
            <HStack spacing={5}><VStack width={8} height={8} background={props.ore.color} /><Label text={props.ore.name} face={F.small} /></HStack>
            <Show when={app.friendCount() > 0}><HStack spacing={5}><VStack width={8} height={8} background="#16627a" borderColor="#92e8f0" borderWidth={1} /><Label text="好友已追踪" face={F.small} /></HStack></Show>
            <Label text={hint() || HINTS[app.oreMode()]} face={F.small} tone={hint() ? "warn" : "muted"} />
          </HStack>
        </VStack></Later>
      </ZStack>
      <Later><Show when={props.ore.spots.length}>
        <Section title={app.oreMode() === "structures" ? "遗迹位置" : props.ore.isPointTreasure || biome() ? `最近的 ${props.ore.spots.length} 处` : "推荐矿区"} note="点一下，地图移到那里" />
        <HStack align="stretch" spacing={12}>
          <For each={[0, 1, 2]}>
            {(index) => <Held when={props.ore.spots[index]} fallback={<VStack grow={1} />}>{(spot) => <SpotCard ore={props.ore} spot={spot()} index={index} onPick={() => setPicked(undefined)} />}</Held>}
          </For>
        </HStack>
      </Show></Later>
    </VStack>
  );
}

const listOf = (mode: OreMode) => app.summary()[mode].filter((ore) => app.oreMod() === "all" || ore.modKey === app.oreMod());

export function OresPage() {
  const list = createMemo(() => listOf(app.oreMode()));
  const current = createMemo(() => list().find((ore) => ore.id === app.oreId()) ?? list()[0]);
  const opened = nextFrame(current);
  const pick = (change: () => void) => { playClick(); app.resetView(); change(); };
  /** 三种里出现过的来源都列着，换标签时不会忽有忽无；数量是当前这种的 */
  const mods = createMemo(() => {
    const { ores, structures, biomes } = app.summary();
    const found = new Set([...ores, ...structures, ...biomes].map((ore) => ore.modKey));
    return (Object.keys(MODS) as ModKey[]).filter((mod) => found.has(mod))
      .map((mod): Option<ModKey> => [mod, MODS[mod].label, app.summary()[app.oreMode()].filter((ore) => ore.modKey === mod).length]);
  });
  return (
    <VStack grow={1} spacing={14}>
      <TabBar options={[["ores", `矿脉分布 (${app.summary().ores.length})`], ["structures", `遗迹结构 (${app.summary().structures.length})`], ["biomes", `地形分布 (${app.summary().biomes.length})`]] as const} value={app.oreMode()}
        onSelect={(mode) => { if (mode !== app.oreMode()) pick(() => app.openOreMode(mode)); }}>
        <Show when={app.summary().available}><Label text={`当前 ${app.summary().playerCoord}`} tone="muted" /></Show>
        <Button label={app.scanning() ? "占卜中…" : "重新占卜"} disabled={app.scanning()} onPress={app.divine} />
      </TabBar>
      <Show when={app.summary().available} fallback={
        <VStack grow={1} align="center" justify="center" spacing={12}>
          <Label text={app.scanning() ? "正在占卜这个世界…" : "还没有占卜过这个世界"} face={F.h1} />
          <Label text="占卜后，这里会直接标出每一块矿、遗迹和各种地形的位置。" tone="muted" />
          <Button label="开始占卜" primary disabled={app.scanning()} onPress={app.divine} />
        </VStack>
      }>
        <HStack grow={1} spacing={14} align="stretch">
          <VStack width={214} spacing={9}>
            <Select id="ores.source" label="来源" options={mods()} value={chosen(app.oreMod())} onChange={([mod]) => { app.resetView(); app.setOreMod(mod ?? "all"); }} />
            <Views ids={["ores", "structures", "biomes"]} value={app.oreMode()} ahead={app.warm()}>
              {(mode) => <Shelf grow={1}><Gradual each={listOf(mode)} step={2}>
                {(ore) => <Entry icon={<HStack spacing={6}><Show when={mode === "biomes"}><VStack width={6} height={28} background={ore.color} borderColor="#2b1609" borderWidth={1} /></Show><ItemIcon itemType={iconType(ore)} size={28} /></HStack>} title={ore.name} mod={modStyle(ore.modKey)} selected={current() === ore} onPress={() => { if (current() !== ore) pick(() => { app.setOreId(ore.id); }); }} />}
              </Gradual></Shelf>}
            </Views>
          </VStack>
          <Held when={opened()} fallback={<VStack grow={1} align="center" justify="center"><Label text={app.summary()[app.oreMode()].length ? "这个模组没有扫描到内容。" : "没有扫描到内容。点右上角“重新占卜”再试一次。"} tone="muted" /></VStack>}>
            {(ore) => <Later><OreDetail ore={ore()} /></Later>}
          </Held>
        </HStack>
      </Show>
    </VStack>
  );
}
