// 阿卡西魔典 · Akashic Grimoire — 1:1 Web-Aligned Parchment Book UI.
import { batch, createMemo, createSignal, For, Show } from "solid-js";
import {
  Feed,
  HStack,
  Scroll,
  Text,
  TextEditor,
  useUI,
  VStack,
  ZStack,
  type FeedHandle,
  type ScrollHandle,
} from "@pocketjs/framework/ui";
import { mapZoomLevel } from "./mapGesture.ts";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import {
  ALL_BOSSES,
  BOSS_STAGES,
  findItemIdByName,
  findItemTypeByName,
  getItemDetail,
  getOreScanSummary,
  loadTrackedGoals,
  MOD_GUIDES,
  playClick,
  playVictory,
  pollGameEvent,
  setFilterOpen,
  filterPointer,
  reloadOreScan,
  requestOreScan,
  saveTrackedGoals,
  searchItems,
  topGlyphChars,
  updatePlayerPos,
  type BossEntry,
  type ItemDetail,
  type ItemSource,
  type OreScanSummary,
  type OreSummaryItem,
  type SearchHit,
  type TrackedGoal,
  type TreeNode,
  type UpgradeNode,
} from "./bridge.ts";
import { planCraft, type CraftingRules, type Requirement } from "./crafting.ts";
import { BezierConnector } from "./bezier.tsx";
import {
  CLASS_GUIDES,
  CLASS_STAGES,
  recommendedStageForDefeated,
  WHUMMUS_GLOBAL_NOTES,
  type ClassGuideEntry,
  type ClassStageId,
  type WeaponBranch,
} from "./classes.ts";
import { PYLON_COMBOS, TOWN_NPCS, type PylonCombo, type TownNpcEntry } from "./npcs.ts";
import { AssetBackdrop, BossSlot, clearPendingSprites, OreHeatmapCanvas, OrePin, pumpSpriteLoads, SpriteSlot } from "./sprite.tsx";

type TabId = "items" | "bosses" | "classes" | "guides" | "ores" | "npcs" | "tracker" | "events";
type CatId = "all" | "weapon" | "accessory" | "tool" | "material";
type ClassFilterId = "all" | "melee" | "ranged" | "mage" | "summoner" | "rogue" | "bard" | "healer";

const CLASS_FILTER_OPTIONS: readonly { id: ClassFilterId; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "melee", label: "战士" },
  { id: "ranged", label: "射手" },
  { id: "mage", label: "法师" },
  { id: "summoner", label: "召唤" },
  { id: "rogue", label: "盗贼" },
  { id: "bard", label: "诗人" },
  { id: "healer", label: "牧师" },
];

const ORE_DIRECTIONS: Record<string, string> = {
  左上方: "↖", 正上方: "↑", 右上方: "↗",
  正左方: "←", 就在附近: "◆", 正右方: "→",
  左下方: "↙", 正下方: "↓", 右下方: "↘",
};

const INITIAL_BATCH = 28;
const BATCH_STEP = 44;
const MAX_LOADED_LIMIT = 400;

interface ModTheme {
  solidBg: string;
  solidBorder: string;
  solidInk: string;
  tintBg: string;
  tintBorder: string;
  tintInk: string;
  label: string;
}

const MOD_STYLE: Record<string, ModTheme> = {
  vanilla: {
    solidBg: "#2f6e49",
    solidBorder: "#1c472d",
    solidInk: "#f5fdf8",
    tintBg: "#e6f4ea",
    tintBorder: "#2f6e49",
    tintInk: "#1f5938",
    label: "原版",
  },
  calamity: {
    solidBg: "#9e2a2b",
    solidBorder: "#591314",
    solidInk: "#fff5f5",
    tintBg: "#fbe8e8",
    tintBorder: "#9e2a2b",
    tintInk: "#8c1d1f",
    label: "灾厄",
  },
  thorium: {
    solidBg: "#24638c",
    solidBorder: "#143b54",
    solidInk: "#f2faff",
    tintBg: "#e5f1f8",
    tintBorder: "#24638c",
    tintInk: "#1b4f73",
    label: "瑟银",
  },
  magicstorage: {
    solidBg: "#643ca3",
    solidBorder: "#3a1d66",
    solidInk: "#faf5ff",
    tintBg: "#f0e8fa",
    tintBorder: "#643ca3",
    tintInk: "#532c8f",
    label: "魔储",
  },
  other: {
    solidBg: "#a36617",
    solidBorder: "#5c3608",
    solidInk: "#fffaf0",
    tintBg: "#fbf0de",
    tintBorder: "#a36617",
    tintInk: "#804e0d",
    label: "辅助",
  },
};

const ALL_MODS = 0b11111;
const MOD_FILTERS: readonly { bit: number; label: string }[] = [
  { bit: 1 << 0, label: "原版" },
  { bit: 1 << 1, label: "灾厄" },
  { bit: 1 << 2, label: "瑟银" },
  { bit: 1 << 3, label: "魔法存储" },
  { bit: 1 << 4, label: "其他" },
];

function BookButton(props: { label: string; active: boolean; toolbar?: boolean; onPress: () => void }) {
  return (
    <HStack
      part="button"
      variant={props.active ? "filled" : undefined}
      height={props.toolbar ? 28 : 24}
      padding={[0, 8, 0, 8]}
      align="center"
      justify="center"
      background={props.active ? "#8b2323" : "#f5e6c8"}
      pressedBackground={props.active ? "#661a1a" : "#e6cf9f"}
      onPress={props.onPress}
    >
      <Text role={props.toolbar ? "strong" : "caption"} color={props.active ? "#fff8eb" : "#3a2312"} lines={1}>
        {props.label}
      </Text>
    </HStack>
  );
}

const SOURCE_STYLE: Record<string, { label: string; bg: string; border: string; ink: string }> = {
  craft: { label: "合成制作", bg: "#e6f4ea", border: "#2f6e49", ink: "#1f5938" },
  boss: { label: "Boss 掉落", bg: "#fbe8e8", border: "#9e2a2b", ink: "#8c1d1f" },
  bag: { label: "宝藏袋/匣", bg: "#f0e8fa", border: "#643ca3", ink: "#532c8f" },
  shop: { label: "NPC 商店", bg: "#fbf0de", border: "#a36617", ink: "#804e0d" },
  shimmer: { label: "微光转化", bg: "#e3f5f6", border: "#216e75", ink: "#175157" },
  drop: { label: "敌怪掉落", bg: "#e5f1f8", border: "#24638c", ink: "#1b4f73" },
  mine: { label: "世界挖掘", bg: "#f5e7cb", border: "#9c7446", ink: "#5a391c" },
  info: { label: "获取方式", bg: "#f5e7cb", border: "#9c7446", ink: "#5a391c" },
};

const BOSS_DROPS_INDEX: Record<string, string[]> = (() => {
  const map: Record<string, string[]> = {};
  for (const b of ALL_BOSSES) {
    for (const drop of b.drops) {
      const list = (map[drop] ??= []);
      if (!list.includes(b.name)) list.push(b.name);
    }
  }
  return map;
})();

const CAT_OPTIONS: readonly { id: CatId; label: string }[] = [
  { id: "all", label: "全部" },
  { id: "weapon", label: "武器" },
  { id: "accessory", label: "饰品" },
  { id: "tool", label: "工具" },
  { id: "material", label: "材料" },
];

interface FlatBranch {
  pathKey: string;
  id?: string | null;
  itemType: number;
  ancestorLines: boolean[];
  isLast: boolean;
  name: string;
  source: TreeNode;
  station?: string | null;
  hasChildren: boolean;
  isCollapsed: boolean;
}

interface EventRecord {
  time: string;
  label: string;
  itemName?: string;
}

function collectBranchKeys(nodes: TreeNode[], parentPath = "", out: string[] = []): string[] {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const pathKey = parentPath ? `${parentPath}.${i}` : `${i}`;
    if (n.children.length > 0) {
      out.push(pathKey);
      collectBranchKeys(n.children, pathKey, out);
    }
  }
  return out;
}

function flattenTree(
  nodes: TreeNode[],
  expanded: Record<string, boolean>,
  ancestorLines: boolean[] = [],
  parentPath = "",
): FlatBranch[] {
  const out: FlatBranch[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const isLast = i === nodes.length - 1;
    const pathKey = parentPath ? `${parentPath}.${i}` : `${i}`;
    const hasChildren = n.children.length > 0;
    const isCollapsed = !expanded[pathKey];
    out.push({
      pathKey,
      id: n.id,
      itemType: n.itemType,
      ancestorLines,
      isLast,
      name: n.name,
      source: n,
      station: n.station,
      hasChildren,
      isCollapsed,
    });
    if (hasChildren && !isCollapsed) {
      out.push(...flattenTree(n.children, expanded, [...ancestorLines, !isLast], pathKey));
    }
  }
  return out;
}

interface FlatUpgradeBranch {
  pathKey: string;
  id: string;
  itemType: number;
  ancestorLines: boolean[];
  isFirstRoot: boolean;
  isLast: boolean;
  name: string;
  modKey: string;
  modLabel: string;
  station?: string | null;
  hasChildren: boolean;
  isCollapsed: boolean;
}

function collectUpgradeKeys(nodes: UpgradeNode[], parentPath = "", out: string[] = []): string[] {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const pathKey = parentPath ? `${parentPath}.${i}` : `${i}`;
    if (n.children.length > 0) {
      out.push(pathKey);
      collectUpgradeKeys(n.children, pathKey, out);
    }
  }
  return out;
}

function flattenUpgradeTree(
  nodes: UpgradeNode[],
  expanded: Record<string, boolean>,
  ancestorLines: boolean[] = [],
  parentPath = "",
): FlatUpgradeBranch[] {
  const out: FlatUpgradeBranch[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const isLast = i === nodes.length - 1;
    const isFirstRoot = ancestorLines.length === 0 && i === 0;
    const pathKey = parentPath ? `${parentPath}.${i}` : `${i}`;
    const hasChildren = n.children.length > 0;
    const isCollapsed = !expanded[pathKey];
    out.push({
      pathKey,
      id: n.id,
      itemType: n.itemType,
      ancestorLines,
      isFirstRoot,
      isLast,
      name: n.name,
      modKey: n.modKey,
      modLabel: n.modLabel,
      station: n.station,
      hasChildren,
      isCollapsed,
    });
    if (hasChildren && !isCollapsed) {
      out.push(...flattenUpgradeTree(n.children, expanded, [...ancestorLines, !isLast], pathKey));
    }
  }
  return out;
}

interface IndexedPair<T> {
  idx: number;
  left: T;
  right: T | null;
}

function chunkIndexedPairs<T>(items: readonly T[]): IndexedPair<T>[] {
  const rows: IndexedPair<T>[] = [];
  for (let i = 0; i < items.length; i += 2) {
    rows.push({ idx: i >> 1, left: items[i]!, right: items[i + 1] ?? null });
  }
  return rows;
}

function chunkPairs<T>(items: readonly T[]): [T, T | null][] {
  const rows: [T, T | null][] = [];
  for (let i = 0; i < items.length; i += 2) {
    rows.push([items[i]!, items[i + 1] ?? null]);
  }
  return rows;
}

function chunkTriples<T>(items: readonly T[]): [T, T | null, T | null][] {
  const rows: [T, T | null, T | null][] = [];
  for (let i = 0; i < items.length; i += 3) {
    rows.push([items[i]!, items[i + 1] ?? null, items[i + 2] ?? null]);
  }
  return rows;
}

function CraftingStation(props: { name: string }) {
  // 图鉴导出的“恶魔 / 猩红祭坛”省略了第一个祭坛的后缀。
  const names = () => props.name === "恶魔 / 猩红祭坛"
    ? ["恶魔祭坛", "猩红祭坛"]
    : props.name.split(" / ");

  return (
    <HStack spacing={6} align="center">
      <Text role="caption" color="#6e4c2e">制作站：</Text>
      <For each={names()}>
        {(name, index) => {
          const type = findItemTypeByName(name);
          return (
            <HStack spacing={5} align="center">
              <Show when={index() > 0}>
                <Text role="caption" color="#805731">/</Text>
              </Show>
              <Show when={type > 0}>
                <SpriteSlot itemType={type} size={23} unframed />
              </Show>
              <Text role="caption" color="#7c4a0c" lines={1}>{name}</Text>
            </HStack>
          );
        }}
      </For>
    </HStack>
  );
}

function Quantity(props: { material: Requirement }) {
  const color = () => {
    const { count, available } = props.material;
    if (available === undefined) return "#7c4a0c";
    return available < count ? "#a22c21" : "#216a3f";
  };
  return (
    <Text role="caption" lines={1} color={color()}>
      {props.material.available === undefined
        ? `×${props.material.count}`
        : `${props.material.available}/${props.material.count}`}
    </Text>
  );
}

function StarMeter(props: { value: number; activeColor?: string }) {
  const filled = () => Math.max(0, Math.min(5, Math.round(props.value)));
  return (
    <HStack spacing={0} align="center">
      <Text role="caption" color={props.activeColor ?? "#b4670c"} lines={1}>
        {"★".repeat(filled())}
      </Text>
      <Text role="caption" color="#d4be96" lines={1}>
        {"★".repeat(5 - filled())}
      </Text>
    </HStack>
  );
}

function SubTabSwitch(props: {
  options: readonly { id: string; label: string }[];
  activeId: string;
  onSelect: (id: string) => void;
}) {
  return (
    <HStack spacing={5} align="end">
      <For each={props.options}>
        {(opt) => {
          const active = () => props.activeId === opt.id;
          const border = () => (active() ? "#4a2810" : "#7a5530");
          return (
            <VStack spacing={0}>
              {/* 2-step pixel-art chamfered top corners matching Terraria grimoire bevels */}
              <VStack padding={[0, 2, 0, 2]}>
                <VStack height={1} background={border()} />
              </VStack>
              <VStack padding={[0, 1, 0, 1]}>
                <VStack padding={[0, 1, 0, 1]} background={border()}>
                  <VStack height={1} background={active() ? "#c94c4c" : "#f5e6c8"} />
                </VStack>
              </VStack>
              {/* Main beveled tab body (0px bottom border so it sits cleanly on the 1px baseline) */}
              <VStack padding={[0, 1, 0, 1]} background={border()}>
                <VStack spacing={0}>
                  <Show when={active()}>
                    <VStack height={2} background="#9e2a2b" />
                    <VStack height={1} background="#d4a03a" />
                  </Show>
                  {/* Left specular ivory highlight + right warm bevel shadow */}
                  <VStack padding={[0, 0, 0, 1]} background={active() ? "#ffffff" : "#f2e1bf"}>
                    <VStack padding={[0, 1, 0, 0]} background={active() ? "#dec599" : "#bda06e"}>
                      <HStack
                        spacing={5}
                        padding={active() ? [4, 13, 5, 11] : [4, 12, 3, 12]}
                        align="center"
                        justify="center"
                        background={active() ? "#fffaf0" : "#e4cfa6"}
                        pressedBackground="#ebd6ae"
                        onPress={() => props.onSelect(opt.id)}
                      >
                        <Show when={active()}>
                          <Text role="caption" color="#b87b1e" lines={1}>
                            ◆
                          </Text>
                        </Show>
                        <Text
                          role={active() ? "strong" : "caption"}
                          color={active() ? "#781b1b" : "#6b4828"}
                          lines={1}
                        >
                          {opt.label}
                        </Text>
                      </HStack>
                    </VStack>
                  </VStack>
                  <Show when={!active()}>
                    <VStack height={1} background="#c9ad7c" />
                  </Show>
                </VStack>
              </VStack>
            </VStack>
          );
        }}
      </For>
    </HStack>
  );
}

function ClassItemChipGrid(props: { items: readonly string[]; onSelect: (name: string) => void }) {
  const rows = () => chunkTriples(props.items);
  return (
    <VStack spacing={5}>
      <For each={rows()}>
        {(row) => (
          <HStack spacing={6}>
            <For each={row}>
              {(name) => (
                <Show when={name} keyed fallback={<VStack grow={1} />}>
                  {(itemName) => (
                    <HStack
                      part="button"
                      grow={1}
                      padding={[3, 7, 3, 4]}
                      spacing={5}
                      align="center"
                      background="#f5e6c8"
                      pressedBackground="#e6cf9f"
                      onPress={() => props.onSelect(itemName)}
                    >
                      <SpriteSlot itemType={findItemTypeByName(itemName)} size={22} />
                      <Text role="caption" color="#362010" lines={1}>
                        {itemName}
                      </Text>
                    </HStack>
                  )}
                </Show>
              )}
            </For>
          </HStack>
        )}
      </For>
    </VStack>
  );
}

export default function App() {
  const ui = useUI();
  const [tab, setTab] = createSignal<TabId>("items");
  const [debouncedQuery, setDebouncedQuery] = createSignal("");
  const [modsMask, setModsMask] = createSignal(ALL_MODS);
  const [category, setCategory] = createSignal<CatId>("all");
  const [classFilter, setClassFilter] = createSignal<ClassFilterId>("all");
  const [loadedLimit, setLoadedLimit] = createSignal(INITIAL_BATCH);
  const [soundOn, setSoundOn] = createSignal(true);

  const filters = ["来源", "分类", "职业"] as const;
  type FilterPanel = typeof filters[number];
  const [filterPanel, updatePanel] = createSignal<FilterPanel | null>(null);
  const [hoveredOption, setHoveredOption] = createSignal(-1);
  const filterWidth = 126;
  const filterGap = 8;
  const filterLeft = (name: FilterPanel) => 474 + filters.indexOf(name) * (filterWidth + filterGap);
  const menuTop = 88;
  const menuWidth = 154;
  const setFilterPanel = (name: FilterPanel | null) => {
    setFilterOpen(name !== null);
    setHoveredOption(-1);
    updatePanel(name);
  };
  const dismissOrSwitch = () => {
    const [x, y] = filterPointer() ?? [-1, -1];
    const hit = filters.find((name) => y >= 56 && y < 84 && x >= filterLeft(name) && x < filterLeft(name) + filterWidth);
    setFilterPanel(hit && hit !== filterPanel() ? hit : null);
  };
  const sourceLabel = createMemo(() => {
    if (modsMask() === ALL_MODS) return "全部";
    const selected = MOD_FILTERS.filter((m) => modsMask() & m.bit);
    return selected.length === 1 ? selected[0]!.label : `${selected.length} 项`;
  });
  const filterValue = (name: FilterPanel) => {
    if (name === "来源") return sourceLabel();
    if (name === "分类") return CAT_OPTIONS.find((c) => c.id === category())!.label;
    return CLASS_FILTER_OPTIONS.find((c) => c.id === classFilter())!.label;
  };

  let searchEditor: { clear(): void } | undefined;
  let pendingQuery = "";
  let queryDirtyFrames = 0;
  let prefetchedMods = false;
  let scanTimeoutFrames = 0;
  let wantLoadMore = false;
  let loadMoreCooldown = 12;

  const resetFeedFilter = () => {
    clearPendingSprites();
    wantLoadMore = false;
    loadMoreCooldown = 12;
    setLoadedLimit(INITIAL_BATCH);
  };
  const scrollFeedTop = () => {
    if (itemFeed && itemPairs().length > 0) {
      try {
        itemFeed.toKey("0", "start");
      } catch {
        // Ignore when Feed has no mounted keys
      }
    }
  };

  const sfxClick = () => playClick(soundOn());
  const sfxVictory = () => playVictory(soundOn());

  const initialId = findItemIdByName("天顶剑") || findItemIdByName("永夜刃") || "Vanilla:Zenith";
  const [selectedId, setSelectedId] = createSignal<string>(initialId);
  const [history, setHistory] = createSignal<string[]>([initialId]);
  const [histIdx, setHistIdx] = createSignal(0);

  const [rules, setRules] = createSignal<CraftingRules>({ yields: {}, groups: {}, members: {} });
  const [stock, setStock] = createSignal<Record<number, number>>();
  const [showMaterials, setShowMaterials] = createSignal(true);
  const [trackedGoals, setTrackedGoals] = createSignal<TrackedGoal[]>(loadTrackedGoals());
  const [expandedNodes, setExpandedNodes] = createSignal<Record<string, boolean>>({});
  const [expandedUpgrades, setExpandedUpgrades] = createSignal<Record<string, boolean>>({});
  const [worldDefeated, setWorldDefeated] = createSignal<Record<string, boolean>>({});
  const [stamps, setStamps] = createSignal<Record<string, boolean>>({});
  const defeated = createMemo(() => ({ ...stamps(), ...worldDefeated() }));
  let bossWorld: number | undefined;
  const [presentNpcs, setPresentNpcs] = createSignal<Record<string, boolean>>({});
  const [npcMode, setNpcMode] = createSignal<"pylons" | "list">("pylons");
  const [npcModFilter, setNpcModFilter] = createSignal<string>("all");
  const [selectedPylonId, setSelectedPylonId] = createSignal<string>(PYLON_COMBOS[0]!.id);
  const [openBossId, setOpenBossId] = createSignal<string | null>(null);
  const [selectedClassId, setSelectedClassId] = createSignal<string>("overview");
  const [selectedBranchId, setSelectedBranchId] = createSignal<string>("");
  const [selectedStageId, setSelectedStageId] = createSignal<ClassStageId | null>(null);
  const [guideId, setGuideId] = createSignal<string>(MOD_GUIDES[0]!.id);
  const [eventLog, setEventLog] = createSignal<EventRecord[]>([]);
  let classDetailScroll: ScrollHandle | undefined;
  const [oreRev, setOreRev] = createSignal(0);
  const [oreMode, setOreMode] = createSignal<"ores" | "structures">("ores");
  const [selectedOreId, setSelectedOreId] = createSignal<string>("");
  const [oreModFilter, setOreModFilter] = createSignal<string>("all");
  const [scanningOre, setScanningOre] = createSignal(false);
  const [mapZoom, setMapZoom] = createSignal(1);
  const [mapCx, setMapCx] = createSignal(0.5);
  const [mapCy, setMapCy] = createSignal(0.5);

  const setMapView = (zoom: number, cx: number, cy: number) => {
    const z = mapZoomLevel(zoom);
    if (z === 1) cx = cy = 0.5;
    const half = 0.5 / z;
    batch(() => {
      setMapZoom(z);
      setMapCx(Math.max(-half, Math.min(1 + half, cx)));
      setMapCy(Math.max(-half, Math.min(1 + half, cy)));
    });
  };
  const resetMapView = () => setMapView(1, 0.5, 0.5);
  const zoomMapBy = (factor: number) => setMapView(mapZoom() * factor, mapCx(), mapCy());
  const focusMapOn = (nx: number, ny: number, targetZoom = 3.5) => {
    sfxClick();
    setMapView(Math.max(mapZoom(), targetZoom), nx, ny);
  };

  const oreSummary = createMemo<OreScanSummary>(() => {
    void oreRev();
    return getOreScanSummary();
  });
  const activeModeList = createMemo<OreSummaryItem[]>(() =>
    oreMode() === "structures" ? (oreSummary().structures ?? []) : oreSummary().ores,
  );
  const filteredOres = createMemo<OreSummaryItem[]>(() => {
    const f = oreModFilter();
    const list = activeModeList();
    return f === "all" ? list : list.filter((o) => o.modKey === f);
  });
  const activeOre = createMemo<OreSummaryItem | null>(() => {
    const list = filteredOres();
    if (list.length === 0) return activeModeList()[0] ?? null;
    const id = selectedOreId();
    return list.find((o) => o.id === id) ?? list[0]!;
  });

  const triggerOreScan = () => {
    sfxClick();
    setScanningOre(true);
    scanTimeoutFrames = 180;
    requestOreScan();
  };

  const totalCatalogCount = searchItems("", ALL_MODS, "all", 0, 1).total;

  let detailScroll: ScrollHandle | undefined;
  let itemFeed: FeedHandle | undefined;

  const navigateItem = (id: string) => {
    if (!id) return;
    sfxClick();
    batch(() => {
      setTab("items");
      setSelectedId(id);
      setExpandedNodes({});
      setExpandedUpgrades({});
    });
    detailScroll?.scrollTo(0);
    const next = [...history().slice(0, histIdx() + 1), id].slice(-25);
    setHistory(next);
    setHistIdx(next.length - 1);
  };

  const navigateByName = (name: string) => {
    const id = findItemIdByName(name);
    if (id) navigateItem(id);
  };

  const navigateBoss = (bossId: string) => {
    if (!bossId) return;
    sfxClick();
    batch(() => {
      setTab("bosses");
      setOpenBossId(bossId);
    });
  };

  const goBack = () => {
    const idx = histIdx();
    if (idx <= 0) return;
    sfxClick();
    const prevIdx = idx - 1;
    setHistIdx(prevIdx);
    const id = history()[prevIdx];
    if (id) {
      batch(() => {
        setTab("items");
        setSelectedId(id);
        setExpandedNodes({});
      });
      detailScroll?.scrollTo(0);
    }
  };

  const goForward = () => {
    const idx = histIdx();
    if (idx >= history().length - 1) return;
    sfxClick();
    const nextIdx = idx + 1;
    setHistIdx(nextIdx);
    const id = history()[nextIdx];
    if (id) {
      batch(() => {
        setTab("items");
        setSelectedId(id);
        setExpandedNodes({});
      });
      detailScroll?.scrollTo(0);
    }
  };

  onFrame(() => {
    const panel = filterPanel();
    if (panel) {
      const pos = filterPointer();
      if (tab() !== "items" || pos?.length === 0) {
        setFilterPanel(null);
      } else if (pos) {
        const x = pos[0]! - filterLeft(panel);
        const y = pos[1]! - menuTop - 6 - (panel === "来源" ? 26 : 0);
        setHoveredOption(x >= 6 && x < menuWidth - 6 && y >= 0 && y % 30 < 28 ? Math.floor(y / 30) : -1);
      }
    }

    // Pause sprite decodes while user is actively typing so intermediate results never fetch images;
    // drain up to 4 visible sprites/frame once typing settles.
    pumpSpriteLoads(queryDirtyFrames > 0);

    // Once after initial paint, prefetch top ~650 high-frequency CJK glyphs across the entire
    // catalog (covers ~87% of all 11.6k item names) so typing searches rarely rebuild font atlases.
    if (!prefetchedMods) {
      prefetchedMods = true;
      const rt = (globalThis as { __pocketUIText?: { prefetch(texts: readonly string[], bold?: boolean): void } })
        .__pocketUIText;
      if (rt) {
        const names: string[] = [];
        for (const m of MOD_FILTERS) {
          const res = searchItems("", m.bit, "all", 0, INITIAL_BATCH);
          for (const it of res.items) names.push(it.name);
        }
        const hotChars = topGlyphChars(650);
        if (hotChars) names.push(hotChars);
        rt.prefetch(names, true);
        if (hotChars) rt.prefetch([hotChars], false);
      }
    }

    // 9-frame (~150ms) text search debounce so rapid typing never stalls the UI thread
    if (queryDirtyFrames > 0) {
      queryDirtyFrames--;
      if (queryDirtyFrames === 0 && debouncedQuery() !== pendingQuery) {
        batch(() => {
          setDebouncedQuery(pendingQuery);
          resetFeedFilter();
        });
        scrollFeedTop();
      }
    }

    // Safely drain deferred infinite-scroll batch outside Feed's synchronous afterScroll cycle
    if (loadMoreCooldown > 0) {
      loadMoreCooldown--;
    } else if (wantLoadMore) {
      wantLoadMore = false;
      const cap = Math.min(searchResult().total, MAX_LOADED_LIMIT);
      if (loadedLimit() < cap) {
        loadMoreCooldown = 6;
        setLoadedLimit((n) => Math.min(cap, n + BATCH_STEP));
      }
    }

    if (scanTimeoutFrames > 0) {
      scanTimeoutFrames--;
      if (scanTimeoutFrames === 0 && scanningOre()) {
        reloadOreScan();
        setScanningOre(false);
        setOreRev((r) => r + 1);
      }
    }

    const ev = pollGameEvent();
    if (ev?.type === "state") {
      if (Array.isArray(ev.defeatedBosses)) {
        const next: Record<string, boolean> = {};
        for (const id of ev.defeatedBosses) next[id] = true;
        if (bossWorld !== ev.worldId) setStamps({});
        bossWorld = ev.worldId;
        setWorldDefeated(next);
      }
      if (Array.isArray(ev.presentTownNpcs)) {
        const nextNpcs: Record<string, boolean> = {};
        for (const n of ev.presentTownNpcs) nextNpcs[n] = true;
        setPresentNpcs(nextNpcs);
      }
    } else if (ev?.type === "crafting_rules") {
      setRules(ev);
    } else if (ev?.type === "crafting_stock") {
      setStock(ev.counts);
    } else if (ev?.type === "lookup" && ev.target?.name) {
      const name = ev.target.name;
      setEventLog((prev) => [{ time: "K 直查", label: `查询指针物品：${name}`, itemName: name }, ...prev].slice(0, 30));
      const found = findItemIdByName(name);
      if (found) navigateItem(found);
    } else if (ev?.type === "ore_scan_ready") {
      reloadOreScan();
      scanTimeoutFrames = 0;
      setScanningOre(false);
      setOreRev((r) => r + 1);
    } else if (ev?.type === "player_pos" && typeof ev.x === "number" && typeof ev.y === "number") {
      updatePlayerPos(ev.x, ev.y);
      setOreRev((r) => r + 1);
    }
  });

  const searchResult = createMemo(() =>
    searchItems(debouncedQuery(), modsMask(), category(), 0, loadedLimit(), classFilter()),
  );
  const itemPairs = createMemo<IndexedPair<SearchHit>[]>(() =>
    chunkIndexedPairs(searchResult().items),
  );
  const loadMore = () => {
    if (loadMoreCooldown > 0) return;
    const cap = Math.min(searchResult().total, MAX_LOADED_LIMIT);
    if (loadedLimit() < cap) {
      wantLoadMore = true;
    }
  };

  const detail = createMemo<ItemDetail | null>(() => getItemDetail(selectedId()));
  const findOreByItemName = (name: string): OreSummaryItem | null => {
    const list = oreSummary().ores;
    if (list.length === 0) return null;
    const exact = list.find((o) => o.itemName === name || o.name === name);
    if (exact) return exact;
    if (name.endsWith("锭")) {
      const oreAlias = `${name.slice(0, -1)}矿`;
      return list.find((o) => o.itemName === oreAlias || o.name === oreAlias) ?? null;
    }
    return null;
  };
  const matchedOreForDetail = createMemo<OreSummaryItem | null>(() => {
    const d = detail();
    return d ? findOreByItemName(d.name) : null;
  });
  const detailSources = createMemo<ItemSource[]>(() => {
    const d = detail();
    if (!d) return [];
    const list: ItemSource[] = [...(d.sources ?? [])];
    if (!d.station && !list.some((s) => s.kind === "boss")) {
      const bosses = BOSS_DROPS_INDEX[d.name];
      if (bosses && bosses.length > 0) {
        list.push({ kind: "boss", text: `击败 ${bosses.join(" / ")} 掉落或开宝藏袋获得` });
      }
    }
    if (!list.some((s) => s.kind === "mine")) {
      const matchedOre = matchedOreForDetail();
      if (matchedOre && (d.name === matchedOre.name || d.name === matchedOre.itemName)) {
        list.push({ kind: "mine", text: "挖掘世界矿脉获得（可点击右上角「占卜矿脉」定位）" });
      }
    }
    return list;
  });

  const jumpToOreDivination = (oreId: string) => {
    sfxClick();
    batch(() => {
      setOreMode("ores");
      setOreModFilter("all");
      setSelectedOreId(oreId);
      setTab("ores");
    });
  };
  // 同一页库存更新时复用深层配方，只在切换物品时释放。
  const deepRecipes = createMemo(() => {
    void selectedId();
    return new Map<string, TreeNode[]>();
  });

  function computePlan(item: ItemDetail | null) {
    const counts = stock();
    if (!item || !counts) return null;
    const cache = deepRecipes();
    return planCraft(item, counts, rules(), (id) => {
      if (!cache.has(id)) cache.set(id, getItemDetail(id)?.tree ?? []);
      return cache.get(id)!;
    });
  }

  const plan = createMemo(() => computePlan(detail()));
  const materials = createMemo<Requirement[]>(() => plan()?.materials ?? detail()?.totalMaterials ?? []);
  const isInList = createMemo(() => {
    const d = detail();
    return Boolean(d && trackedGoals().some((g) => g.id === d.id));
  });
  const activeGoal = createMemo(() => trackedGoals().find((g) => g.active));
  const [viewedGoalId, setViewedGoalId] = createSignal("");
  const [editingQuantity, setEditingQuantity] = createSignal("");
  const viewedGoal = createMemo(() =>
    trackedGoals().find((g) => g.id === viewedGoalId()) ?? activeGoal() ?? trackedGoals()[0],
  );

  const toggleListItem = () => {
    const d = detail();
    if (!d) return;
    sfxClick();
    const prev = trackedGoals();
    let next: TrackedGoal[];
    if (prev.some((g) => g.id === d.id)) {
      next = prev.filter((g) => g.id !== d.id);
    } else {
      setViewedGoalId(d.id);
      const rawMats = materials();
      const mats =
        rawMats.length > 0
          ? rawMats.map((m) => ({
              id: m.id,
              itemType: m.itemType,
              name: m.name,
              count: m.count,
            }))
          : [{ id: d.id, itemType: d.itemType, name: d.name, count: 1 }];
      next = [...prev, { id: d.id, itemType: d.itemType, name: d.name, materials: mats, active: prev.length === 0 }];
    }
    setTrackedGoals(next);
    saveTrackedGoals(next);
  };
  const removeTrackedGoal = (id: string) => {
    sfxClick();
    const next = trackedGoals().filter((g) => g.id !== id);
    setTrackedGoals(next);
    saveTrackedGoals(next);
  };
  const toggleActiveGoal = (goal: TrackedGoal) => {
    sfxClick();
    setViewedGoalId(viewedGoal()?.id ?? "");
    const next = trackedGoals().map((item) => ({
      ...item,
      active: !goal.active && item.id === goal.id,
    }));
    setTrackedGoals(next);
    saveTrackedGoals(next);
  };
  const clearTrackedGoals = () => {
    sfxClick();
    setTrackedGoals([]);
    saveTrackedGoals([]);
  };
  const isDirectGoal = (goal: TrackedGoal) =>
    goal.materials.length === 1 && goal.materials[0]?.itemType === goal.itemType;

  const goalQuantity = (goal: TrackedGoal) =>
    goal.quantity ?? (isDirectGoal(goal) ? goal.materials[0]!.count : 1);

  const changeQuantity = (goal: TrackedGoal, value: number) => {
    const quantity = Math.min(9999, Math.max(1, Math.trunc(value)));
    if (!Number.isFinite(quantity) || quantity === goalQuantity(goal)) return;
    let nextMaterials: TrackedGoal["materials"];
    if (isDirectGoal(goal)) {
      nextMaterials = [{ ...goal.materials[0]!, count: quantity }];
    } else {
      const item = getItemDetail(goal.id);
      if (!item?.tree.length) return;
      const plan = planCraft(item, stock() ?? {}, rules(), (id) => getItemDetail(id)?.tree ?? [], quantity);
      nextMaterials = plan.materials.map(({ id, name, itemType, count }) => ({ id, name, itemType, count }));
    }
    sfxClick();
    const next = trackedGoals().map((item) => item === goal ? { ...goal, quantity, materials: nextMaterials } : item);
    setTrackedGoals(next);
    saveTrackedGoals(next);
  };

  const goalProgress = (goal: TrackedGoal) => {
    const counts = stock();
    if (isDirectGoal(goal)) {
      const need = goal.materials[0]!.count;
      if (!counts) return `采集目标 · 需要 ${need} 个`;
      const have = counts[goal.itemType] ?? 0;
      return have >= need ? `已备齐 · ${have} / ${need}` : `已有 ${have} / ${need} · 还差 ${need - have} 个`;
    }
    if (!counts) return `合成目标 · ${goal.materials.length} 种材料`;
    const ready = goal.materials.filter((m) => (counts[m.itemType] ?? 0) >= m.count).length;
    return ready === goal.materials.length ? "材料已备齐" : `材料已齐 ${ready} / ${goal.materials.length} 种`;
  };
  const materialTriples = createMemo(() => chunkTriples(materials()));
  const usedInTriples = createMemo<[SearchHit, SearchHit | null, SearchHit | null][]>(() => {
    const d = detail();
    return d ? chunkTriples(d.usedIn) : [];
  });
  const flatBranches = createMemo(() => {
    const d = detail();
    return d ? flattenTree(d.tree, expandedNodes()) : [];
  });
  const flatUpgrades = createMemo(() => {
    const d = detail();
    return d?.upgradeTree ? flattenUpgradeTree(d.upgradeTree, expandedUpgrades()) : [];
  });
  const toggleUpgradeBranch = (key: string) => {
    sfxClick();
    setExpandedUpgrades((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const defeatedCount = createMemo(
    () => ALL_BOSSES.filter((b) => Boolean(defeated()[b.id])).length,
  );
  const nextTargetBossId = createMemo(
    () => ALL_BOSSES.find((b) => !defeated()[b.id])?.id ?? "",
  );
  const openBoss = createMemo<BossEntry | null>(() => {
    const id = openBossId();
    return id ? (ALL_BOSSES.find((b) => b.id === id) ?? null) : null;
  });
  const activeGuide = createMemo(
    () => MOD_GUIDES.find((g) => g.id === guideId()) ?? MOD_GUIDES[0]!,
  );
  const activePylon = createMemo<PylonCombo>(
    () => PYLON_COMBOS.find((p) => p.id === selectedPylonId()) ?? PYLON_COMBOS[0]!,
  );
  const filteredTownNpcs = createMemo<TownNpcEntry[]>(() => {
    const f = npcModFilter();
    return f === "all" ? [...TOWN_NPCS] : TOWN_NPCS.filter((n) => n.modKey === f);
  });
  const presentNpcCount = createMemo(() => Object.keys(presentNpcs()).length);
  const activeClass = createMemo<ClassGuideEntry | null>(() => {
    const id = selectedClassId();
    if (id === "overview") return null;
    return CLASS_GUIDES.find((c) => c.id === id) ?? CLASS_GUIDES[0]!;
  });
  const activeBranch = createMemo<WeaponBranch | null>(() => {
    const cls = activeClass();
    if (!cls) return null;
    const bid = selectedBranchId();
    return cls.branches.find((b) => b.id === bid) ?? cls.branches[0] ?? null;
  });
  const recommendedStage = createMemo<ClassStageId>(() =>
    recommendedStageForDefeated(defeated()),
  );
  const effectiveStageId = createMemo<ClassStageId>(
    () => selectedStageId() ?? recommendedStage(),
  );
  const activeLoadout = createMemo(() => {
    const cls = activeClass();
    if (!cls) return null;
    const sid = effectiveStageId();
    return cls.loadouts.find((l) => l.stageId === sid) ?? cls.loadouts[0] ?? null;
  });
  const selectClass = (id: string) => {
    sfxClick();
    batch(() => {
      setSelectedClassId(id);
      if (id !== "overview") {
        const cls = CLASS_GUIDES.find((c) => c.id === id);
        setSelectedBranchId(cls?.branches[0]?.id ?? "");
      }
    });
    classDetailScroll?.scrollTo(0);
  };

  const changeFilters = (update: () => void) => {
    sfxClick();
    batch(() => {
      update();
      resetFeedFilter();
    });
    scrollFeedTop();
  };

  const toggleModBit = (bit: number) => {
    changeFilters(() => {
      // “全部”是不限来源，第一次点击直接选中该来源。
      setModsMask((mask) => mask === ALL_MODS ? bit : (mask ^ bit) || ALL_MODS);
    });
  };

  const resetFilters = () => changeFilters(() => {
    setModsMask(ALL_MODS);
    setCategory("all");
    setClassFilter("all");
  });

  const toggleBranch = (key: string) => {
    sfxClick();
    setExpandedNodes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const switchTab = (next: TabId) => {
    if (tab() === next) return;
    sfxClick();
    clearPendingSprites();
    setFilterPanel(null);
    setTab(next);
    if (next === "ores" && !oreSummary().available && !scanningOre()) {
      setScanningOre(true);
      requestOreScan();
    }
  };

  return (
    <ZStack width={1080} height={760}>
      {/* Layer 1 (4K book cover) & Layer 3 (4K parchment sheet) are composited at native 2160x1488 in Rust. */}
      {/* Layer 2: Bookmark Tabs sandwiched IN FRONT OF the leather cover and BEHIND the parchment paper! */}
      <HStack
        anchor="top"
        width={1080}
        height={56}
        padding={[0, 78, 0, 76]}
        align="end"
        justify="between"
      >
        <HStack spacing={2} align="end">
          <VStack padding={[2, 2, 0, 2]} background="#3a2312">
            <HStack
              padding={tab() === "items" ? [7, 9, 19, 9] : [5, 7, 16, 7]}
              background={tab() === "items" ? "#f2e2be" : "#2a628f"}
              pressedBackground="#d8c39b"
              onPress={() => switchTab("items")}
            >
              <Text
                role={tab() === "items" ? "strong" : "caption"}
                color={tab() === "items" ? "#362010" : "#f5faff"}
                lines={1}
              >
                {`物品图鉴 (${totalCatalogCount})`}
              </Text>
            </HStack>
          </VStack>

          <VStack padding={[2, 2, 0, 2]} background="#3a2312">
            <HStack
              padding={tab() === "bosses" ? [7, 9, 19, 9] : [5, 7, 16, 7]}
              background={tab() === "bosses" ? "#f2e2be" : "#9e2a2b"}
              pressedBackground="#d8c39b"
              onPress={() => switchTab("bosses")}
            >
              <Text
                role={tab() === "bosses" ? "strong" : "caption"}
                color={tab() === "bosses" ? "#362010" : "#fff5f5"}
                lines={1}
              >
                {`Boss 流程 (${defeatedCount()}/${ALL_BOSSES.length})`}
              </Text>
            </HStack>
          </VStack>

          <VStack padding={[2, 2, 0, 2]} background="#3a2312">
            <HStack
              padding={tab() === "classes" ? [7, 9, 19, 9] : [5, 7, 16, 7]}
              background={tab() === "classes" ? "#f2e2be" : "#216e75"}
              pressedBackground="#d8c39b"
              onPress={() => switchTab("classes")}
            >
              <Text
                role={tab() === "classes" ? "strong" : "caption"}
                color={tab() === "classes" ? "#362010" : "#f0fbfc"}
                lines={1}
              >
                {`职业流派 (${CLASS_GUIDES.length})`}
              </Text>
            </HStack>
          </VStack>

          <VStack padding={[2, 2, 0, 2]} background="#3a2312">
            <HStack
              padding={tab() === "guides" ? [7, 9, 19, 9] : [5, 7, 16, 7]}
              background={tab() === "guides" ? "#f2e2be" : "#2f6e49"}
              pressedBackground="#d8c39b"
              onPress={() => switchTab("guides")}
            >
              <Text
                role={tab() === "guides" ? "strong" : "caption"}
                color={tab() === "guides" ? "#362010" : "#f5fdf8"}
                lines={1}
              >
                {`模组手册 (${MOD_GUIDES.length})`}
              </Text>
            </HStack>
          </VStack>

          <VStack padding={[2, 2, 0, 2]} background="#3a2312">
            <HStack
              padding={tab() === "ores" ? [7, 8, 19, 8] : [5, 7, 16, 7]}
              background={tab() === "ores" ? "#f2e2be" : "#a36617"}
              pressedBackground="#d8c39b"
              onPress={() => switchTab("ores")}
            >
              <Text
                role={tab() === "ores" ? "strong" : "caption"}
                color={tab() === "ores" ? "#362010" : "#fffaf0"}
                lines={1}
              >
                地脉占卜
              </Text>
            </HStack>
          </VStack>

          <VStack padding={[2, 2, 0, 2]} background="#3a2312">
            <HStack
              padding={tab() === "npcs" ? [7, 8, 19, 8] : [5, 7, 16, 7]}
              background={tab() === "npcs" ? "#f2e2be" : "#7a4c28"}
              pressedBackground="#d8c39b"
              onPress={() => switchTab("npcs")}
            >
              <Text
                role={tab() === "npcs" ? "strong" : "caption"}
                color={tab() === "npcs" ? "#362010" : "#fffaf0"}
                lines={1}
              >
                城镇 NPC
              </Text>
            </HStack>
          </VStack>

          <VStack padding={[2, 2, 0, 2]} background="#3a2312">
            <HStack
              padding={tab() === "tracker" ? [7, 8, 19, 8] : [5, 7, 16, 7]}
              background={tab() === "tracker" ? "#f2e2be" : "#8f3f1d"}
              pressedBackground="#d8c39b"
              onPress={() => switchTab("tracker")}
            >
              <Text
                role={tab() === "tracker" ? "strong" : "caption"}
                color={tab() === "tracker" ? "#362010" : "#fff8eb"}
                lines={1}
              >
                {`追踪清单 (${trackedGoals().length})`}
              </Text>
            </HStack>
          </VStack>

          <VStack padding={[2, 2, 0, 2]} background="#3a2312">
            <HStack
              padding={tab() === "events" ? [7, 8, 19, 8] : [5, 7, 16, 7]}
              background={tab() === "events" ? "#f2e2be" : "#643ca3"}
              pressedBackground="#d8c39b"
              onPress={() => switchTab("events")}
            >
              <Text
                role={tab() === "events" ? "strong" : "caption"}
                color={tab() === "events" ? "#362010" : "#faf5ff"}
                lines={1}
              >
                {`事件 (${eventLog().length})`}
              </Text>
            </HStack>
          </VStack>
        </HStack>

        {/* Web-Style Pixel Sound Toggle Switch ("音效") lifted cleanly above the higher right paper lip */}
        <VStack padding={[2, 2, 0, 2]} background="#3a2312">
          <HStack
            padding={[4, 10, 24, 10]}
            spacing={7}
            align="center"
            background="#e9d9b6"
            pressedBackground="#d8c39b"
            onPress={() => {
              const next = !soundOn();
              setSoundOn(next);
              if (next) playClick(true);
            }}
          >
            <Text role="caption" color="#362010" lines={1}>
              音效
            </Text>
            <HStack
              width={32}
              height={16}
              padding={[2, 2, 2, 2]}
              align="center"
              justify={soundOn() ? "end" : "start"}
              background={soundOn() ? "#276b48" : "#6e553b"}
              borderColor="#2b1609"
              borderWidth={2}
            >
              <VStack
                width={10}
                height={10}
                background={soundOn() ? "#e8b959" : "#c7ae82"}
                borderColor="#362010"
                borderWidth={1}
              />
            </HStack>
          </HStack>
        </VStack>
      </HStack>

      {/* Layer 4: Safe-Area Parchment Content (padBottom=74 stays comfortably inside 4K paper lip at y=695.5) */}
      <VStack width={1080} height={760} padding={[56, 76, 74, 77]}>
        <VStack grow={1} spacing={10} background="#edd9b4">
        {/* Item search and filters */}
        <Show when={tab() === "items"}>
          <HStack height={28} spacing={5} align="center">
            <HStack
              part="button"
              width={28}
              height={28}
              align="center"
              justify="center"
              background="#f5e6c8"
              pressedBackground="#e6cf9f"
              onPress={goBack}
            >
              <Text role="caption" color="#5c4026" lines={1}>
                ←
              </Text>
            </HStack>
            <HStack
              part="button"
              width={28}
              height={28}
              align="center"
              justify="center"
              background="#f5e6c8"
              pressedBackground="#e6cf9f"
              onPress={goForward}
            >
              <Text role="caption" color="#5c4026" lines={1}>
                →
              </Text>
            </HStack>

            <VStack
              part="well"
              grow={1}
              height={28}
              justify="center"
              padding={[0, 8, 0, 8]}
              background="#fffaf0"
            >
              <TextEditor
                ui={ui}
                singleLine
                handle={(editor) => (searchEditor = editor)}
                initial={{ text: pendingQuery }}
                placeholder="搜索物品名、拼音或描述，如：天顶剑、吸血"
                onChange={(snap) => {
                  pendingQuery = snap.text;
                  queryDirtyFrames = 9;
                }}
              />
            </VStack>

            <Show when={debouncedQuery().length > 0}>
              <BookButton label="清空" toolbar active={false} onPress={() => {
                sfxClick();
                searchEditor?.clear();
                queryDirtyFrames = 1;
              }} />
            </Show>
            <HStack spacing={filterGap}>
              <For each={filters}>
                {(name) => {
                  const open = () => filterPanel() === name;
                  const filtered = () => filterValue(name) !== "全部";
                  const ink = () => open() ? "#ffdf9a" : filtered() ? "#922e1c" : "#78512d";
                  return (
                    <HStack part="button" width={filterWidth} height={28} align="center" spacing={6}
                      padding={[0, 8, 0, 8]}
                      background={open() ? "#814522" : filtered() ? "#f9dfb1" : "#f5e6c8"}
                      pressedBackground={open() ? "#603317" : "#e6cf9f"}
                      onPress={() => {
                        sfxClick();
                        setFilterPanel(open() ? null : name);
                      }}>
                      <Text role="caption" color={ink()}>{name}</Text>
                      <VStack width={1} height={14} background={open() ? "#bd8c55" : "#c3a374"} />
                      <VStack grow={1} align="center">
                        <Text role="strong" lines={1} color={open() ? "#fffaf0" : filtered() ? "#922e1c" : "#422815"}>
                          {filterValue(name)}
                        </Text>
                      </VStack>
                      <VStack align="center" width={9}>
                        <For each={[9, 7, 5, 3, 1]}>
                          {(w) => <VStack width={open() ? 10 - w : w} height={1} background={ink()} />}
                        </For>
                      </VStack>
                    </HStack>
                  );
                }}
              </For>
              <VStack width={54}>
                <BookButton label="重置" toolbar active={false} onPress={() => {
                  resetFilters();
                  setFilterPanel(null);
                }} />
              </VStack>
            </HStack>
            <HStack width={69} justify="center" align="center">
              <Text role="caption" color="#624224" lines={1}>{`共 ${searchResult().total} 件`}</Text>
            </HStack>
          </HStack>
        </Show>

          {/* TAB 1: ITEM ENCYCLOPEDIA (2-Col Left Grid + 3-Col Materials Right) */}
          <Show when={tab() === "items"}>
            <HStack grow={1} spacing={12} align="stretch">
              {/* Left Column: Recycled Virtual Infinite-Scroll 2-Column Item Grid (Zero remount on filter!) */}
              <VStack width={412}>
                <Show when={searchResult().total === 0}>
                  <VStack part="card" padding={16} spacing={6} background="#fffaf0">
                    <Text role="strong" color="#8b2323">没有找到匹配的物品</Text>
                    <Text role="caption" color="#624224">试试缩短关键词，或点击右上角的“重置”。</Text>
                  </VStack>
                </Show>
                <Feed
                  grow={1}
                  each={itemPairs()}
                  by={(row) => String(row.idx)}
                  handle={(h) => (itemFeed = h)}
                  spacing={6}
                  estimate={54}
                  overscan={0.2}
                  padding={[0, 4, 12, 0]}
                  onNearEnd={loadMore}
                >
                  {(row) => {
                    const left = () => row().left;
                    const right = () => row().right;
                    return (
                      <HStack spacing={6}>
                        {/* Left Card */}
                        <HStack
                          part="card"
                          selected={selectedId() === left().id}
                          grow={1}
                          padding={[7, 9, 7, 9]}
                          spacing={8}
                          align="center"
                          pressedBackground="#ebd6ae"
                          onPress={() => navigateItem(left().id)}
                        >
                          <SpriteSlot itemType={left().itemType} size={34} />
                          <VStack grow={1} spacing={3}>
                            <Text role="strong" color="#362010" lines={1}>
                              {left().name}
                            </Text>
                            <HStack spacing={4} align="center">
                              <HStack
                                padding={[1, 4, 1, 4]}
                                background={(MOD_STYLE[left().modKey] ?? MOD_STYLE.other!).tintBg}
                                borderColor={(MOD_STYLE[left().modKey] ?? MOD_STYLE.other!).tintBorder}
                                borderWidth={1}
                              >
                                <Text
                                  role="caption"
                                  color={(MOD_STYLE[left().modKey] ?? MOD_STYLE.other!).tintInk}
                                  lines={1}
                                >
                                  {left().modLabel}
                                </Text>
                              </HStack>
                              <Show when={left().hasRecipe}>
                                <Text role="caption" color="#8c4e0e" lines={1}>
                                  合成
                                </Text>
                              </Show>
                            </HStack>
                          </VStack>
                        </HStack>

                        {/* Right Card */}
                        <Show when={right()} fallback={<VStack grow={1} />}>
                          {(r) => (
                            <HStack
                              part="card"
                              selected={selectedId() === r().id}
                              grow={1}
                              padding={[7, 9, 7, 9]}
                              spacing={8}
                              align="center"
                              pressedBackground="#ebd6ae"
                              onPress={() => navigateItem(r().id)}
                            >
                              <SpriteSlot itemType={r().itemType} size={34} />
                              <VStack grow={1} spacing={3}>
                                <Text role="strong" color="#362010" lines={1}>
                                  {r().name}
                                </Text>
                                <HStack spacing={4} align="center">
                                  <HStack
                                    padding={[1, 4, 1, 4]}
                                    background={(MOD_STYLE[r().modKey] ?? MOD_STYLE.other!).tintBg}
                                    borderColor={(MOD_STYLE[r().modKey] ?? MOD_STYLE.other!).tintBorder}
                                    borderWidth={1}
                                  >
                                    <Text
                                      role="caption"
                                      color={(MOD_STYLE[r().modKey] ?? MOD_STYLE.other!).tintInk}
                                      lines={1}
                                    >
                                      {r().modLabel}
                                    </Text>
                                  </HStack>
                                  <Show when={r().hasRecipe}>
                                    <Text role="caption" color="#8c4e0e" lines={1}>
                                      合成
                                    </Text>
                                  </Show>
                                </HStack>
                              </VStack>
                            </HStack>
                          )}
                        </Show>
                      </HStack>
                    );
                  }}
                </Feed>
              </VStack>

              {/* Right Column: Hero + Summary + 3-Col Total Materials + Collapsible Tree */}
              <Scroll grow={1} height="fill" handle={(h) => (detailScroll = h)}>
                <Show
                  when={detail()}
                  fallback={<Text color="#7d5b3b">点击左侧物品查看详情与合成路径</Text>}
                >
                  {(d) => {
                    const st = () => MOD_STYLE[d().modKey] ?? MOD_STYLE.other!;
                    return (
                      <VStack spacing={8} padding={[0, 6, 12, 0]}>
                        {/* Hero Header */}
                        <HStack spacing={12} align="center">
                          <SpriteSlot itemType={d().itemType} size={58} />
                          <VStack grow={1} spacing={4}>
                            <HStack spacing={5} align="center">
                              <HStack
                                padding={[1, 6, 1, 6]}
                                background={st().tintBg}
                                borderColor={st().tintBorder}
                                borderWidth={1}
                              >
                                <Text role="caption" color={st().tintInk} lines={1}>
                                  {d().modLabel}
                                </Text>
                              </HStack>
                              <HStack
                                padding={[1, 6, 1, 6]}
                                background="#f5e7cb"
                                borderColor="#9c7446"
                                borderWidth={1}
                              >
                                <Text role="caption" color="#5a391c" lines={1}>
                                  {d().rarity}
                                </Text>
                              </HStack>
                              <Show when={d().station}>
                                <HStack
                                  padding={[1, 6, 1, 6]}
                                  background="#e6f4ea"
                                  borderColor="#2f6e49"
                                  borderWidth={1}
                                >
                                  <Text role="caption" color="#1f5938" lines={1}>
                                    {d().station!}
                                  </Text>
                                </HStack>
                              </Show>
                            </HStack>
                            <Text role="title" color="#362010">
                              {d().name}
                            </Text>
                            <Text role="caption" color="#7d5b3b">
                              {d().enName}
                            </Text>
                          </VStack>
                          <HStack spacing={5} align="center">
                            <HStack
                              part="button"
                              variant={isInList() ? "filled" : undefined}
                              padding={[5, 9, 5, 9]}
                              background={isInList() ? "#9e2a2b" : "#f5e6c8"}
                              pressedBackground="#e6cf9f"
                              onPress={toggleListItem}
                            >
                              <Text
                                role="caption"
                                color={isInList() ? "#fff8eb" : "#7c3f0c"}
                                lines={1}
                              >
                                {isInList() ? "移出清单" : "加入清单"}
                              </Text>
                            </HStack>
                            <Show when={matchedOreForDetail()}>
                              {(matchedOre) => (
                                <HStack
                                  part="button"
                                  variant="filled"
                                  padding={[5, 10, 5, 10]}
                                  background="#a36617"
                                  pressedBackground="#7c4b0e"
                                  onPress={() => jumpToOreDivination(matchedOre().id)}
                                >
                                  <Text role="caption" color="#fffaf0" lines={1}>
                                    ◆ 占卜矿脉 →
                                  </Text>
                                </HStack>
                              )}
                            </Show>
                          </HStack>
                        </HStack>

                        {/* Thin Parchment Rule */}
                        <VStack height={1} background="#c7ae82" />

                        {/* Summary Box */}
                        <Show when={d().summary}>
                          <VStack
                            part="card"
                            padding={[8, 10, 8, 10]}
                            background="#fffaf0"
                          >
                            <Text color="#4a3019">{d().summary}</Text>
                          </VStack>
                        </Show>

                        {/* Item Acquisition Sources Strip */}
                        <HStack spacing={0} align="stretch" background="#f7ebd2">
                          <VStack width={3} background="#8c4e0e" />
                          <VStack grow={1} padding={[7, 10, 8, 10]} spacing={5}>
                            <Text role="strong" color="#7c3f0c" lines={1}>
                              ◆ 获取来源
                            </Text>
                            <Show
                              when={detailSources().length > 0}
                              fallback={
                                <Text role="caption" color="#6e4c2e">
                                  探索、宝箱、钓鱼或敌怪掉落获取（重进游戏后将自动补全全模组精确掉率、商店与微光来源，也可输入 /akashicexport 立即刷新）
                                </Text>
                              }
                            >
                              <VStack spacing={4}>
                                <For each={detailSources()}>
                                  {(src) => {
                                    const badge = SOURCE_STYLE[src.kind] ?? SOURCE_STYLE.info!;
                                    return (
                                      <HStack spacing={7} align="start">
                                        <HStack
                                          padding={[1, 6, 1, 6]}
                                          background={badge.bg}
                                          borderColor={badge.border}
                                          borderWidth={1}
                                        >
                                          <Text role="caption" color={badge.ink} lines={1}>
                                            {badge.label}
                                          </Text>
                                        </HStack>
                                        <VStack grow={1} padding={[1, 0, 0, 0]}>
                                          <Text role="caption" color="#4a3019">
                                            {src.text}
                                          </Text>
                                        </VStack>
                                      </HStack>
                                    );
                                  }}
                                </For>
                              </VStack>
                            </Show>
                          </VStack>
                        </HStack>

                        {/* 3-Column Total Base Materials Card */}
                        <Show when={materials().length > 0}>
                          <VStack
                            part="card"
                            padding={[8, 10, 8, 10]}
                            spacing={7}
                            background="#fffaf0"
                          >
                            <HStack spacing={6} align="center" justify="between">
                              <HStack spacing={6} align="center">
                                <Text role="strong" color="#1f5c3e">
                                  {`◆ 所需原材料（${materials().length} 种）`}
                                </Text>
                                <Show when={stock()}>
                                  <Text role="caption" color="#765332">已有 / 所需</Text>
                                </Show>
                              </HStack>
                              <HStack
                                part="button"
                                padding={[2, 8, 2, 8]}
                                background="#f5e6c8"
                                pressedBackground="#e6cf9f"
                                onPress={() => setShowMaterials((v) => !v)}
                              >
                                <Text role="caption" color="#3a2312" lines={1}>
                                  {showMaterials() ? "收起" : "展开"}
                                </Text>
                              </HStack>
                            </HStack>

                            <Show when={showMaterials()}>
                              <VStack spacing={4}>
                                <For each={materialTriples()}>
                                  {(row) => (
                                    <HStack spacing={4}>
                                      <For each={row}>
                                        {(material) => (
                                          <Show when={material} keyed fallback={<VStack grow={1} />}>
                                            {(m) => (
                                              <HStack
                                                part="button"
                                                grow={1}
                                                padding={[3, 5, 3, 4]}
                                                spacing={5}
                                                align="center"
                                                background="#f7ebd2"
                                                pressedBackground="#e6cf9f"
                                                onPress={() => m.id && navigateItem(m.id)}
                                              >
                                                <SpriteSlot itemType={m.itemType} size={32} />
                                                <VStack grow={1} spacing={1}>
                                                  <Text role="caption" color="#362010" lines={1}>{m.name}</Text>
                                                  <Show when={stock()}>
                                                    <Quantity material={m} />
                                                  </Show>
                                                </VStack>
                                                <Show when={!stock()}>
                                                  <Quantity material={m} />
                                                </Show>
                                              </HStack>
                                            )}
                                          </Show>
                                        )}
                                      </For>
                                    </HStack>
                                  )}
                                </For>
                              </VStack>
                            </Show>
                          </VStack>
                        </Show>

                        {/* Interactive Collapsible Vertical Crafting Tree (1:1 Web Tree Lines + 3D Cards) */}
                        <Show when={flatBranches().length > 0}>
                          <VStack
                            part="card"
                            padding={[10, 12, 12, 12]}
                            spacing={7}
                            background="#fffaf0"
                          >
                            {/* Single-Row Crafting Tree Header: Title + Station + Expand/Collapse */}
                            <HStack spacing={6} align="center" justify="between">
                              <HStack spacing={6} align="center">
                                <Text role="strong" color="#7c3f0c" lines={1}>
                                  ◆ 完整合成树
                                </Text>
                                <Show when={d().station}>
                                  <HStack
                                    padding={[1, 6, 1, 6]}
                                    background="#f5e7cb"
                                    borderColor="#9c7446"
                                    borderWidth={1}
                                  >
                                    <Text role="caption" color="#5a391c" lines={1}>
                                      {d().station!}
                                    </Text>
                                  </HStack>
                                </Show>
                              </HStack>

                              <HStack spacing={5} align="center">
                                <HStack
                                  part="button"
                                  padding={[2, 8, 2, 8]}
                                  background="#f5e6c8"
                                  pressedBackground="#e6cf9f"
                                  onPress={() => {
                                    sfxClick();
                                    const all: Record<string, boolean> = {};
                                    for (const k of collectBranchKeys(d().tree)) all[k] = true;
                                    setExpandedNodes(all);
                                  }}
                                >
                                  <Text role="caption" color="#362010" lines={1}>
                                    全部展开
                                  </Text>
                                </HStack>
                                <HStack
                                  part="button"
                                  padding={[2, 8, 2, 8]}
                                  background="#f5e6c8"
                                  pressedBackground="#e6cf9f"
                                  onPress={() => {
                                    sfxClick();
                                    setExpandedNodes({});
                                  }}
                                >
                                  <Text role="caption" color="#362010" lines={1}>
                                    全部收起
                                  </Text>
                                </HStack>
                              </HStack>
                            </HStack>

                            <VStack height={1} background="#c7ae82" />

                            {/* Tree Root Node Card */}
                            <VStack spacing={0} align="start">
                              <HStack
                                part="card"
                                selected
                                alignSelf="start"
                                padding={[6, 12, 6, 8]}
                                spacing={8}
                                align="center"
                                background="#fffdf7"
                              >
                                <SpriteSlot itemType={d().itemType} size={30} />
                                <VStack spacing={2}>
                                  <Text role="strong" color="#362010" lines={1}>
                                    {d().name}
                                  </Text>
                                  <Show when={d().station}>
                                    <Text role="caption" color="#7d5b3b" lines={1}>
                                      {d().station!}
                                    </Text>
                                  </Show>
                                </VStack>
                              </HStack>

                              {/* Continuous 1px Vertical Branch Rows */}
                              <For each={flatBranches()}>
                                {(node) => (
                                  <HStack height={44} spacing={0} align="stretch">
                                    {/* Ancestor vertical continuation lines (exact 24px ZStack matching trunk/toggle centers) */}
                                    <For each={node.ancestorLines}>
                                      {(hasLine) => (
                                        <ZStack width={24} height={44}>
                                          <Show when={hasLine}>
                                            <VStack anchor="top" width={1} height={44} background="#a68557" />
                                          </Show>
                                        </ZStack>
                                      )}
                                    </For>

                                    {/* Current level trunk + horizontal arm */}
                                    <ZStack width={24} height={44}>
                                      <VStack
                                        anchor="top"
                                        width={1}
                                        height={node.isLast ? 22 : 44}
                                        background="#a68557"
                                      />
                                      <VStack
                                        anchor="trailing"
                                        width={12}
                                        height={1}
                                        background="#a68557"
                                      />
                                    </ZStack>

                                    {/* Expand/Collapse 3D Toggle Button + seamless bottom drop stem into children */}
                                    <Show when={node.hasChildren}>
                                      <HStack align="center" spacing={0} height={44}>
                                        <ZStack width={24} height={44}>
                                          {/* Left stub connecting trunk arm into button */}
                                          <VStack
                                            anchor="leading"
                                            width={4}
                                            height={1}
                                            background="#a68557"
                                          />
                                          {/* Right stub connecting button into card */}
                                          <VStack
                                            anchor="trailing"
                                            width={4}
                                            height={1}
                                            background="#a68557"
                                          />
                                          {/* Seamless vertical drop stem down to children's trunk when expanded */}
                                          <Show when={!node.isCollapsed}>
                                            <VStack
                                              anchor="bottom"
                                              width={1}
                                              height={14}
                                              background="#a68557"
                                            />
                                          </Show>
                                          <HStack
                                            anchor="center"
                                            part="button"
                                            width={20}
                                            height={20}
                                            align="center"
                                            justify="center"
                                            background="#f5e6c8"
                                            pressedBackground="#e6cf9f"
                                            onPress={() => toggleBranch(node.pathKey)}
                                          >
                                            <Text role="caption" color="#362010" lines={1}>
                                              {node.isCollapsed ? "+" : "-"}
                                            </Text>
                                          </HStack>
                                        </ZStack>
                                        <VStack width={4} height={1} background="#a68557" />
                                      </HStack>
                                    </Show>

                                    {/* Hug-Content 3D Beveled Item Node Card */}
                                    <HStack align="center" padding={[3, 0, 3, 0]}>
                                      <HStack
                                        part="card"
                                        padding={[4, 10, 4, 6]}
                                        spacing={7}
                                        align="center"
                                        background="#fffdf7"
                                        pressedBackground="#ebd6ae"
                                        onPress={() => node.id && navigateItem(node.id)}
                                      >
                                        <SpriteSlot itemType={node.itemType} size={26} />
                                        <Text role="strong" color="#362010" lines={1}>
                                          {node.name}
                                        </Text>
                                        <Show when={node.source.count > 1 || plan()?.branches.has(node.source)}>
                                          <Quantity material={plan()?.branches.get(node.source) ?? node.source} />
                                        </Show>
                                        <Show when={node.station}>
                                          <HStack
                                            padding={[1, 6, 1, 6]}
                                            background="#f5e7cb"
                                            borderColor="#b89764"
                                            borderWidth={1}
                                          >
                                            <Text role="caption" color="#7c531c" lines={1}>
                                              {node.station!}
                                            </Text>
                                          </HStack>
                                        </Show>
                                      </HStack>
                                    </HStack>
                                  </HStack>
                                )}
                              </For>
                            </VStack>
                          </VStack>
                        </Show>

                        {/* Recursive Upward Upgrade Tree (Multi-Mod WHummus Fusion Ladder!) */}
                        <Show when={flatUpgrades().length > 0}>
                          <VStack
                            part="card"
                            padding={[9, 11, 11, 11]}
                            spacing={7}
                            background="#fffaf0"
                          >
                            <HStack spacing={6} align="center" justify="between">
                              <Text role="strong" color="#16557a" lines={1}>
                                {`◆ 向上升级路线（可合成为 ${d().usedIn.length} 种高阶装备）`}
                              </Text>
                              <HStack spacing={5} align="center">
                                <HStack
                                  part="button"
                                  padding={[2, 8, 2, 8]}
                                  background="#f5e6c8"
                                  pressedBackground="#e6cf9f"
                                  onPress={() => {
                                    sfxClick();
                                    const all: Record<string, boolean> = {};
                                    for (const k of collectUpgradeKeys(d().upgradeTree ?? [])) all[k] = true;
                                    setExpandedUpgrades(all);
                                  }}
                                >
                                  <Text role="caption" color="#362010" lines={1}>
                                    展开升级链
                                  </Text>
                                </HStack>
                                <HStack
                                  part="button"
                                  padding={[2, 8, 2, 8]}
                                  background="#f5e6c8"
                                  pressedBackground="#e6cf9f"
                                  onPress={() => {
                                    sfxClick();
                                    setExpandedUpgrades({});
                                  }}
                                >
                                  <Text role="caption" color="#362010" lines={1}>
                                    收起
                                  </Text>
                                </HStack>
                              </HStack>
                            </HStack>

                            <VStack height={1} background="#c7ae82" />

                            <VStack spacing={0} align="start">
                              <For each={flatUpgrades()}>
                                {(node) => (
                                  <HStack height={42} spacing={0} align="stretch">
                                    {/* Ancestor vertical continuation lines (exact 24px ZStack matching trunk & toggle centers) */}
                                    <For each={node.ancestorLines}>
                                      {(hasLine) => (
                                        <ZStack width={24} height={42}>
                                          <Show when={hasLine}>
                                            <VStack anchor="top" width={1} height={42} background="#6a8fa6" />
                                          </Show>
                                        </ZStack>
                                      )}
                                    </For>

                                    {/* Current level trunk + horizontal arm (24px exact grid; no stray upward stub on first root) */}
                                    <ZStack width={24} height={42}>
                                      <Show when={!(node.isFirstRoot && node.isLast)}>
                                        <VStack
                                          anchor={node.isFirstRoot ? "bottom" : "top"}
                                          width={1}
                                          height={node.isFirstRoot ? 21 : node.isLast ? 21 : 42}
                                          background="#6a8fa6"
                                        />
                                      </Show>
                                      <VStack
                                        anchor="trailing"
                                        width={12}
                                        height={1}
                                        background="#6a8fa6"
                                      />
                                    </ZStack>

                                    <Show when={node.hasChildren}>
                                      <HStack align="center" spacing={0} height={42}>
                                        <ZStack width={24} height={42}>
                                          <VStack anchor="leading" width={4} height={1} background="#6a8fa6" />
                                          <VStack anchor="trailing" width={4} height={1} background="#6a8fa6" />
                                          <Show when={!node.isCollapsed}>
                                            <VStack anchor="bottom" width={1} height={12} background="#6a8fa6" />
                                          </Show>
                                          <HStack
                                            anchor="center"
                                            part="button"
                                            width={20}
                                            height={20}
                                            align="center"
                                            justify="center"
                                            background="#e5f1f8"
                                            pressedBackground="#cce2f0"
                                            onPress={() => toggleUpgradeBranch(node.pathKey)}
                                          >
                                            <Text role="caption" color="#16557a" lines={1}>
                                              {node.isCollapsed ? "+" : "-"}
                                            </Text>
                                          </HStack>
                                        </ZStack>
                                        <VStack width={4} height={1} background="#6a8fa6" />
                                      </HStack>
                                    </Show>

                                    <HStack align="center" padding={[3, 0, 3, 0]}>
                                      <HStack
                                        part="card"
                                        padding={[4, 10, 4, 6]}
                                        spacing={6}
                                        align="center"
                                        background="#fffdf7"
                                        pressedBackground="#ebd6ae"
                                        onPress={() => navigateItem(node.id)}
                                      >
                                        <SpriteSlot itemType={node.itemType} size={24} />
                                        <Text role="strong" color="#362010" lines={1}>
                                          {node.name}
                                        </Text>
                                        <HStack
                                          padding={[1, 5, 1, 5]}
                                          background={(MOD_STYLE[node.modKey] ?? MOD_STYLE.other!).tintBg}
                                          borderColor={(MOD_STYLE[node.modKey] ?? MOD_STYLE.other!).tintBorder}
                                          borderWidth={1}
                                        >
                                          <Text
                                            role="caption"
                                            color={(MOD_STYLE[node.modKey] ?? MOD_STYLE.other!).tintInk}
                                            lines={1}
                                          >
                                            {node.modLabel}
                                          </Text>
                                        </HStack>
                                        <Show when={node.hasChildren && node.isCollapsed}>
                                          <Text role="caption" color="#16557a" lines={1}>
                                            可继续升级 →
                                          </Text>
                                        </Show>
                                      </HStack>
                                    </HStack>
                                  </HStack>
                                )}
                              </For>
                            </VStack>
                          </VStack>
                        </Show>
                      </VStack>
                    );
                  }}
                </Show>
              </Scroll>
            </HStack>
          </Show>

          {/* TAB 2: MULTI-COLUMN VERTICAL BOSS FLOWCHART + FLOATING DETAIL CARD (Image 4) */}
          <Show when={tab() === "bosses"}>
            <ZStack grow={1}>
              {/* Layer 1: Full-Height Scrollable Centered Boss Tree (Smooth Bezier Curves + Generous Spacing) */}
              <Scroll grow={1} height="fill">
                <VStack spacing={0} padding={[12, 8, 32, 8]} align="center">
                  <For each={BOSS_STAGES}>
                    {(stage, stageIdx) => (
                      <VStack align="center" spacing={0}>
                        <Show when={stageIdx() > 0}>
                          <VStack height={28} />
                        </Show>
                        <HStack spacing={14} align="center" padding={[0, 0, 14, 0]}>
                          <VStack width={160} height={1} background="#d4bc92" />
                          <HStack
                            part="card"
                            padding={[3, 14, 3, 14]}
                            background="#f7ebd2"
                          >
                            <Text role="caption" color="#5a391c" lines={1}>
                              {stage.title}
                            </Text>
                          </HStack>
                          <VStack width={160} height={1} background="#d4bc92" />
                        </HStack>

                        <For each={stage.rows}>
                          {(row, rowIdx) => {
                            const prevRow = () =>
                              rowIdx() > 0 ? stage.rows[rowIdx() - 1]! : null;
                            const prevDefeated = () => {
                              const pr = prevRow();
                              return pr ? pr.some((pb) => Boolean(defeated()[pb.id])) : false;
                            };
                            return (
                              <VStack align="center" spacing={0}>
                                <Show when={prevRow()}>
                                  {(pr) => (
                                    <BezierConnector
                                      fromCount={pr().length}
                                      toCount={row.length}
                                      active={prevDefeated()}
                                    />
                                  )}
                                </Show>

                                <HStack spacing={36} align="center" justify="center">
                                  <For each={row}>
                                    {(b) => {
                                      const st = MOD_STYLE[b.modKey] ?? MOD_STYLE.other!;
                                      const isDone = () => Boolean(defeated()[b.id]);
                                      const isTarget = () => nextTargetBossId() === b.id;
                                      const isOpen = () => openBossId() === b.id;
                                      return (
                                        <ZStack width={212}>
                                          <HStack
                                            part="card"
                                            selected={isOpen() || (!isDone() && isTarget())}
                                            width={212}
                                            padding={[8, 10, 8, 10]}
                                            spacing={9}
                                            align="center"
                                            background={
                                              isDone()
                                                ? "#dedad2"
                                                : isTarget()
                                                  ? "#fdf3d1"
                                                  : isOpen()
                                                    ? "#fffdf7"
                                                    : "#faf0d7"
                                            }
                                            borderColor={isDone() ? "#918a7f" : undefined}
                                            pressedBackground={isDone() ? "#cfc9be" : "#ebd6ae"}
                                            onPress={() => {
                                              sfxClick();
                                              setOpenBossId((cur) => (cur === b.id ? null : b.id));
                                            }}
                                          >
                                            <BossSlot
                                              bossId={b.id}
                                              fallbackItemType={findItemTypeByName(b.iconItem)}
                                              size={36}
                                              grayed={isDone()}
                                            />
                                            <VStack grow={1} spacing={3}>
                                              <Text
                                                role="strong"
                                                color={isDone() ? "#6d675e" : "#362010"}
                                                lines={1}
                                              >
                                                {b.name}
                                              </Text>
                                              <HStack spacing={5} align="center">
                                                <HStack
                                                  padding={[1, 4, 1, 4]}
                                                  background={isDone() ? "#ebe8e1" : st.tintBg}
                                                  borderColor={isDone() ? "#a39d92" : st.tintBorder}
                                                  borderWidth={1}
                                                >
                                                  <Text
                                                    role="caption"
                                                    color={isDone() ? "#7c756a" : st.tintInk}
                                                    lines={1}
                                                  >
                                                    {b.modLabel}
                                                  </Text>
                                                </HStack>
                                                <Show when={!isDone() && isTarget()}>
                                                  <Text role="caption" color="#9e2a2b" lines={1}>
                                                    目标
                                                  </Text>
                                                </Show>
                                              </HStack>
                                            </VStack>
                                          </HStack>

                                          {/* Crimson Vintage Stamp Overlay ("已讨伐") on Defeated Bosses */}
                                          <Show when={isDone()}>
                                            <VStack
                                              anchor="bottomTrailing"
                                              padding={[0, 7, 6, 0]}
                                            >
                                              <VStack
                                                padding={[1, 1, 1, 1]}
                                                background="#f7e2de"
                                                borderColor="#b5201c"
                                                borderWidth={2}
                                              >
                                                <HStack
                                                  padding={[1, 5, 1, 5]}
                                                  background="#faece9"
                                                  borderColor="#d9534f"
                                                  borderWidth={1}
                                                >
                                                  <Text role="strong" color="#b5201c" lines={1}>
                                                    已讨伐
                                                  </Text>
                                                </HStack>
                                              </VStack>
                                            </VStack>
                                          </Show>
                                        </ZStack>
                                      );
                                    }}
                                  </For>
                                </HStack>
                              </VStack>
                            );
                          }}
                        </For>
                      </VStack>
                    )}
                  </For>
                </VStack>
              </Scroll>

              {/* Layer 2: Floating Boss Detail Drawer anchored on the right (matching Image 4) */}
              <Show keyed when={openBoss()}>
                {(b) => {
                  const st = () => MOD_STYLE[b.modKey] ?? MOD_STYLE.other!;
                  const isDone = () => Boolean(defeated()[b.id]);
                  return (
                    <VStack
                      part="card"
                      anchor="topTrailing"
                      width={332}
                      height={
                        (b.summonItems?.length ?? 0) >= 2
                          ? 586
                          : (b.summonItems?.length ?? 0) === 1
                            ? 432
                            : 360
                      }
                      padding={[12, 12, 12, 14]}
                      spacing={8}
                      background="#fbf2dc"
                      shadow={2}
                    >
                      {/* Header + Close Button */}
                      <HStack spacing={10} align="start" justify="between">
                        <HStack spacing={10} align="center" grow={1}>
                          <BossSlot
                            bossId={b.id}
                            fallbackItemType={findItemTypeByName(b.iconItem)}
                            size={48}
                          />
                          <VStack spacing={3} grow={1}>
                            <HStack spacing={5} align="center">
                              <HStack
                                padding={[1, 6, 1, 6]}
                                background={st().tintBg}
                                borderColor={st().tintBorder}
                                borderWidth={1}
                              >
                                <Text role="caption" color={st().tintInk} lines={1}>
                                  {b.modLabel}
                                </Text>
                              </HStack>
                              <Show when={isDone()}>
                                <Text role="caption" color="#1f5938" lines={1}>
                                  ★ 已讨伐
                                </Text>
                              </Show>
                            </HStack>
                            <Text role="title" color="#362010" lines={1}>
                              {b.name}
                            </Text>
                            <Show when={b.enName}>
                              <Text role="caption" color="#7d5b3b" lines={1}>
                                {b.enName!}
                              </Text>
                            </Show>
                          </VStack>
                        </HStack>

                        <HStack
                          part="button"
                          width={24}
                          height={24}
                          align="center"
                          justify="center"
                          background="#f5e6c8"
                          pressedBackground="#e6cf9f"
                          onPress={() => setOpenBossId(null)}
                        >
                          <Text role="strong" color="#362010" lines={1}>
                            ×
                          </Text>
                        </HStack>
                      </HStack>

                      <Scroll grow={1} height="fill">
                        <VStack spacing={14} padding={[0, 4, 8, 0]}>
                      <Show when={!worldDefeated()[b.id]} fallback={
                        <Text role="caption" color="#1f5938">已根据当前世界的讨伐进度自动记录</Text>
                      }>
                      <HStack spacing={8} align="center">
                        <HStack
                          part="button"
                          variant={isDone() ? undefined : "filled"}
                          padding={[5, 12, 5, 12]}
                          background={isDone() ? "#f5e6c8" : "#9e2a2b"}
                          pressedBackground="#e6cf9f"
                          onPress={() => {
                            const nextDone = !defeated()[b.id];
                            setStamps((prev) => ({ ...prev, [b.id]: nextDone }));
                            if (nextDone) sfxVictory();
                            else sfxClick();
                          }}
                        >
                          <Text role="caption" color={isDone() ? "#3a2312" : "#fff8eb"} lines={1}>
                            {isDone() ? "撤销讨伐印章" : "盖章击败"}
                          </Text>
                        </HStack>
                      </HStack>

                      </Show>
                      <Show when={b.desc}>
                        <Text role="caption" color="#4a3019">
                          {b.desc!}
                        </Text>
                      </Show>


                      <VStack spacing={4}>
                        <Text role="caption" color="#362010">
                          {`召唤方式：${b.summon}`}
                        </Text>
                        <Text role="caption" color="#362010">
                          {`出没地形：${b.biome}`}
                        </Text>
                      </VStack>

                      <Show when={(b.summonItems?.length ?? 0) > 0}>
                        <VStack spacing={6}>
                          <Text role="strong" color="#8c4e0e">
                            召唤物品
                          </Text>
                          <For each={b.summonItems ?? []}>
                            {(sName) => {
                              const sId = () => findItemIdByName(sName);
                              const sDetail = createMemo(() => sId() ? getItemDetail(sId()) : null);
                              const summonPlan = createMemo(() => computePlan(sDetail()));
                              const sType = () => sDetail()?.itemType ?? findItemTypeByName(sName);
                              return (
                                <VStack spacing={6}>
                                  <HStack
                                    part="button"
                                    padding={[3, 7, 3, 5]}
                                    spacing={6}
                                    align="center"
                                    justify="between"
                                    background="#f7e8c4"
                                    pressedBackground="#e6cf9f"
                                    onPress={() => navigateByName(sName)}
                                  >
                                    <HStack spacing={6} align="center" grow={1}>
                                      <SpriteSlot itemType={sType()} size={28} />
                                      <Text role="strong" color="#362010" lines={1}>
                                        {sName}
                                      </Text>
                                    </HStack>
                                    <Text role="caption" color="#8c4e0e" lines={1}>
                                      查完整树 →
                                    </Text>
                                  </HStack>

                                  <Show
                                    when={(sDetail()?.tree.length ?? 0) > 0}
                                    fallback={
                                      <Text role="caption" color="#7d5b3b">
                                        获取方式：探索 / 敌怪掉落（点击上方查看详情）
                                      </Text>
                                    }
                                  >
                                    <VStack spacing={4}>
                                      <Show keyed when={sDetail()?.station}>
                                        {(name) => <CraftingStation name={name} />}
                                      </Show>

                                      <VStack spacing={4}>
                                        <For each={chunkPairs(sDetail()?.tree ?? [])}>
                                          {([i1, i2]) => (
                                            <HStack spacing={4}>
                                              <HStack
                                                grow={1}
                                                padding={[2, 5, 2, 4]}
                                                spacing={4}
                                                align="center"
                                                justify="between"
                                                background="#f7ebd1"
                                                pressedBackground="#e6cf9f"
                                                onPress={() =>
                                                  i1.id
                                                    ? navigateItem(i1.id)
                                                    : navigateByName(i1.name)
                                                }
                                              >
                                                <HStack spacing={4} align="center" grow={1}>
                                                  <SpriteSlot itemType={i1.itemType} size={24} unframed />
                                                  <Text role="caption" color="#362010" lines={1}>
                                                    {i1.name}
                                                  </Text>
                                                </HStack>
                                                <Quantity material={summonPlan()?.branches.get(i1) ?? i1} />
                                              </HStack>

                                              <Show when={i2} fallback={<VStack grow={1} />}>
                                                {(ing2) => (
                                                  <HStack
                                                    grow={1}
                                                    padding={[2, 5, 2, 4]}
                                                    spacing={4}
                                                    align="center"
                                                    justify="between"
                                                    background="#f7ebd1"
                                                    pressedBackground="#e6cf9f"
                                                    onPress={() =>
                                                      ing2().id
                                                        ? navigateItem(ing2().id!)
                                                        : navigateByName(ing2().name)
                                                    }
                                                  >
                                                    <HStack spacing={4} align="center" grow={1}>
                                                      <SpriteSlot itemType={ing2().itemType} size={24} unframed />
                                                      <Text role="caption" color="#362010" lines={1}>
                                                        {ing2().name}
                                                      </Text>
                                                    </HStack>
                                                    <Quantity material={summonPlan()?.branches.get(ing2()) ?? ing2()} />
                                                  </HStack>
                                                )}
                                              </Show>
                                            </HStack>
                                          )}
                                        </For>
                                      </VStack>
                                    </VStack>
                                  </Show>
                                </VStack>
                              );
                            }}
                          </For>
                        </VStack>
                      </Show>

                      <VStack spacing={5}>
                        <Text role="strong" color="#8c4e0e">
                          核心掉落
                        </Text>
                        <VStack spacing={5}>
                          <For each={chunkPairs(b.drops)}>
                            {(row) => (
                              <HStack spacing={5}>
                                <For each={row}>
                                  {(drop) => {
                                    if (!drop) return <VStack grow={1} />;
                                    const type = findItemTypeByName(drop);
                                    return (
                                      <HStack
                                        part={type ? "button" : undefined}
                                        grow={1}
                                        padding={[3, 7, 3, 5]}
                                        spacing={5}
                                        align="center"
                                        onPress={type ? () => navigateByName(drop) : undefined}
                                      >
                                        <Show when={type > 0}>
                                          <SpriteSlot itemType={type} size={26} />
                                        </Show>
                                        <Text role="caption" color="#362010" lines={1}>{drop}</Text>
                                      </HStack>
                                    );
                                  }}
                                </For>
                              </HStack>
                            )}
                          </For>
                        </VStack>
                      </VStack>

                      <Show when={b.tips && b.tips!.length > 0}>
                        <VStack spacing={3}>
                          <Text role="strong" color="#8c4e0e">
                            讨伐要点
                          </Text>
                          <For each={b.tips ?? []}>
                            {(tip) => (
                              <Text role="caption" color="#4a3019">
                                {`• ${tip}`}
                              </Text>
                            )}
                          </For>
                        </VStack>
                      </Show>
                        </VStack>
                      </Scroll>
                    </VStack>
                  );
                }}
              </Show>
            </ZStack>
          </Show>

          {/* TAB 3: CLASS & SUBCLASS GUIDES (ALIGNED WITH WHUMMUS + INSTALLED MODS) */}
          <Show when={tab() === "classes"}>
            <HStack grow={1} spacing={12} align="stretch" padding={[0, 0, 10, 0]}>
              {/* Left Column: Overview Entry + 7 Playable Classes Directory */}
              <VStack width={226} spacing={6}>
                <HStack
                  part="button"
                  variant={selectedClassId() === "overview" ? "filled" : undefined}
                  padding={[6, 10, 6, 10]}
                  align="center"
                  justify="between"
                  background={selectedClassId() === "overview" ? "#216e75" : "#f5e6c8"}
                  pressedBackground="#d8c39b"
                  onPress={() => selectClass("overview")}
                >
                  <Text
                    role="strong"
                    color={selectedClassId() === "overview" ? "#f0fbfc" : "#362010"}
                    lines={1}
                  >
                    ◆ 全职业对比总览
                  </Text>
                  <Text
                    role="caption"
                    color={selectedClassId() === "overview" ? "#d9f4f6" : "#7d5b3b"}
                    lines={1}
                  >
                    7 大职业
                  </Text>
                </HStack>

                <VStack height={1} background="#c7ae82" />

                <Scroll grow={1} height="fill">
                  <VStack spacing={5} padding={[0, 4, 8, 0]}>
                    <For each={CLASS_GUIDES}>
                      {(cls) => {
                        const isSel = () => selectedClassId() === cls.id;
                        return (
                          <HStack
                            part="card"
                            selected={isSel()}
                            padding={[6, 8, 6, 6]}
                            spacing={7}
                            align="center"
                            background={isSel() ? "#fffdf7" : "#faf0d7"}
                            pressedBackground="#ebd6ae"
                            onPress={() => selectClass(cls.id)}
                          >
                            <VStack
                              width={4}
                              height={32}
                              background={cls.accentBg}
                            />
                            <SpriteSlot itemType={findItemTypeByName(cls.iconItem)} size={30} />
                            <VStack grow={1} spacing={2}>
                              <HStack spacing={4} align="center" justify="between">
                                <Text role="strong" color="#362010" lines={1}>
                                  {cls.name}
                                </Text>
                                <Text role="caption" color={cls.tintInk} lines={1}>
                                  {`${cls.branches.length}分支`}
                                </Text>
                              </HStack>
                              <Text role="caption" color="#7d5b3b" lines={1}>
                                {cls.shortSubclasses}
                              </Text>
                            </VStack>
                          </HStack>
                        );
                      }}
                    </For>
                  </VStack>
                </Scroll>
              </VStack>

              {/* Subtle Book-Spine Vertical Divider */}
              <VStack width={1} background="#c7ae82" />

              {/* Right Column: Parchment-Editorial Class Overview or Detailed Playstyle & Loadout */}
              <Scroll grow={1} height="fill" handle={(h) => (classDetailScroll = h)}>
                <Show
                  when={activeClass()}
                  fallback={
                    <VStack spacing={10} padding={[2, 14, 14, 4]}>
                      <VStack spacing={3}>
                        <Text role="title" color="#362010">
                          七大可玩职业与多模组流派总览
                        </Text>
                        <Text role="caption" color="#6e4c2e">
                          严格对齐当前整合包：原版 + 灾厄 + 瑟银 + 投手统一 + 灾厄诗人牧师 + 诸神黄昏 + 瑟银重制 + 地狱蚀武器包 + WHummus 多模组平衡
                        </Text>
                      </VStack>

                      <VStack height={1} background="#c7ae82" />

                      {/* Editorial 7-Class Comparison Table */}
                      <VStack spacing={0}>
                        <HStack
                          padding={[5, 8, 5, 8]}
                          spacing={8}
                          align="center"
                          background="#ead7b3"
                        >
                          <VStack width={118}>
                            <Text role="caption" color="#5a391c" lines={1}>职业</Text>
                          </VStack>
                          <VStack grow={1}>
                            <Text role="caption" color="#5a391c" lines={1}>适合人群与特色</Text>
                          </VStack>
                          <VStack width={66} align="center">
                            <Text role="caption" color="#5a391c" lines={1}>上手难度</Text>
                          </VStack>
                          <VStack width={66} align="center">
                            <Text role="caption" color="#5a391c" lines={1}>生存容错</Text>
                          </VStack>
                          <VStack width={66} align="center">
                            <Text role="caption" color="#5a391c" lines={1}>联机价值</Text>
                          </VStack>
                          <VStack width={42} align="end">
                            <Text role="caption" color="#5a391c" lines={1}>流派</Text>
                          </VStack>
                        </HStack>

                        <For each={CLASS_GUIDES}>
                          {(cls, idx) => (
                            <VStack spacing={0}>
                              <HStack
                                padding={[7, 8, 7, 8]}
                                spacing={8}
                                align="center"
                                background={idx() % 2 === 0 ? "#fbf2de" : "#f5e7c9"}
                                pressedBackground="#e6cf9f"
                                onPress={() => selectClass(cls.id)}
                              >
                                <HStack width={118} spacing={6} align="center">
                                  <VStack width={3} height={24} background={cls.accentBg} />
                                  <SpriteSlot itemType={findItemTypeByName(cls.iconItem)} size={24} />
                                  <Text role="strong" color="#362010" lines={1}>
                                    {cls.name}
                                  </Text>
                                </HStack>
                                <VStack grow={1} spacing={2}>
                                  <Text role="caption" color="#4a3019" lines={1}>
                                    {cls.suitableFor}
                                  </Text>
                                  <Text role="caption" color="#7d5b3b" lines={1}>
                                    {cls.coreResource}
                                  </Text>
                                </VStack>
                                <VStack width={66} align="center">
                                  <StarMeter value={cls.ratings.difficulty} activeColor="#8c4e0e" />
                                </VStack>
                                <VStack width={66} align="center">
                                  <StarMeter value={cls.ratings.survivability} activeColor="#2f6e49" />
                                </VStack>
                                <VStack width={66} align="center">
                                  <StarMeter value={cls.ratings.coop} activeColor="#216e75" />
                                </VStack>
                                <VStack width={42} align="end">
                                  <Text role="caption" color="#8c4e0e" lines={1}>
                                    查看 →
                                  </Text>
                                </VStack>
                              </HStack>
                              <VStack height={1} background="#dcc49c" />
                            </VStack>
                          )}
                        </For>
                      </VStack>

                      {/* Calm Left-Accent Global WHummus Balance Strip */}
                      <HStack spacing={0} align="stretch" background="#f7ebd2">
                        <VStack width={3} background="#9e2a2b" />
                        <VStack grow={1} padding={[8, 12, 9, 12]} spacing={4}>
                          <Text role="strong" color="#8c1d1f">
                            ◆ 本整合包通用多模组平衡须知（WHummus 等）
                          </Text>
                          <For each={WHUMMUS_GLOBAL_NOTES}>
                            {(note) => (
                              <Text role="caption" color="#4a3019">
                                {`• ${note}`}
                              </Text>
                            )}
                          </For>
                        </VStack>
                      </HStack>
                    </VStack>
                  }
                >
                  {(cls) => (
                    <VStack spacing={10} padding={[2, 14, 16, 4]}>
                      {/* 1. Unboxed Hero Header directly on Parchment */}
                      <HStack spacing={12} align="center">
                        <SpriteSlot itemType={findItemTypeByName(cls().iconItem)} size={54} />
                        <VStack grow={1} spacing={4}>
                          <HStack spacing={6} align="center">
                            <Text role="title" color="#362010" lines={1}>
                              {`${cls().name} · ${cls().enName}`}
                            </Text>
                            <For each={cls().badges}>
                              {(badge) => (
                                <HStack
                                  padding={[1, 6, 1, 6]}
                                  background={cls().tintBg}
                                  borderColor={cls().tintBorder}
                                  borderWidth={1}
                                >
                                  <Text role="caption" color={cls().tintInk} lines={1}>
                                    {badge}
                                  </Text>
                                </HStack>
                              )}
                            </For>
                          </HStack>
                          <Text color="#4a3019">{cls().summary}</Text>
                          <HStack spacing={14} align="center">
                            <HStack spacing={4} align="center">
                              <Text role="caption" color="#7d5b3b" lines={1}>上手</Text>
                              <StarMeter value={cls().ratings.difficulty} activeColor="#8c4e0e" />
                            </HStack>
                            <HStack spacing={4} align="center">
                              <Text role="caption" color="#7d5b3b" lines={1}>生存</Text>
                              <StarMeter value={cls().ratings.survivability} activeColor="#2f6e49" />
                            </HStack>
                            <HStack spacing={4} align="center">
                              <Text role="caption" color="#7d5b3b" lines={1}>单人</Text>
                              <StarMeter value={cls().ratings.solo} activeColor="#b4670c" />
                            </HStack>
                            <HStack spacing={4} align="center">
                              <Text role="caption" color="#7d5b3b" lines={1}>联机</Text>
                              <StarMeter value={cls().ratings.coop} activeColor="#216e75" />
                            </HStack>
                          </HStack>
                        </VStack>
                      </HStack>

                      <VStack height={1} background="#c7ae82" />

                      {/* 2. Left-Accent Core Mechanics & WHummus Balance Strip */}
                      <HStack spacing={0} align="stretch" background="#f7ebd2">
                        <VStack width={3} background={cls().accentBg} />
                        <VStack grow={1} padding={[8, 11, 8, 11]} spacing={4}>
                          <HStack spacing={8} align="center" justify="between">
                            <Text role="strong" color={cls().tintInk} lines={1}>
                              ◆ 核心机制与多模组平衡须知
                            </Text>
                            <Text role="caption" color="#6e4c2e" lines={1}>
                              {`核心资源：${cls().coreResource}`}
                            </Text>
                          </HStack>
                          <For each={cls().balanceNotes}>
                            {(note) => (
                              <Text role="caption" color="#4a3019">
                                {`• ${note}`}
                              </Text>
                            )}
                          </For>
                        </VStack>
                      </HStack>

                      {/* 3. Interactive Weapon Subclasses / Playstyle Branches */}
                      <VStack spacing={7}>
                        <Text role="strong" color="#362010" lines={1}>
                          ◆ 武器流派分支（切换查看手感与代表武器）
                        </Text>

                        <HStack spacing={5}>
                          <For each={cls().branches}>
                            {(br) => {
                              const isSel = () => activeBranch()?.id === br.id;
                              return (
                                <HStack
                                  part="button"
                                  variant={isSel() ? "filled" : undefined}
                                  grow={1}
                                  padding={[4, 6, 4, 6]}
                                  align="center"
                                  justify="center"
                                  background={isSel() ? cls().accentBg : "#f5e6c8"}
                                  pressedBackground="#e6cf9f"
                                  onPress={() => {
                                    sfxClick();
                                    setSelectedBranchId(br.id);
                                  }}
                                >
                                  <Text
                                    role="caption"
                                    color={isSel() ? "#fffdf7" : "#3a2312"}
                                    lines={1}
                                  >
                                    {br.name}
                                  </Text>
                                </HStack>
                              );
                            }}
                          </For>
                        </HStack>

                        <Show when={activeBranch()}>
                          {(br) => (
                            <VStack
                              padding={[9, 11, 10, 11]}
                              spacing={7}
                              background="#fffaf0"
                              borderColor="#c7ae82"
                              borderWidth={1}
                            >
                              <HStack spacing={8} align="center">
                                <Text role="strong" color="#362010" lines={1}>
                                  {br().name}
                                </Text>
                                <HStack
                                  padding={[1, 6, 1, 6]}
                                  background={cls().tintBg}
                                  borderColor={cls().tintBorder}
                                  borderWidth={1}
                                >
                                  <Text role="caption" color={cls().tintInk} lines={1}>
                                    {br().shortTag}
                                  </Text>
                                </HStack>
                              </HStack>

                              <Text color="#4a3019">{br().playstyle}</Text>

                              <VStack spacing={4}>
                                <Text role="caption" color="#7d5b3b" lines={1}>
                                  代表武器（点击直达图鉴查合成树与背包材料）：
                                </Text>
                                <ClassItemChipGrid
                                  items={br().weapons}
                                  onSelect={navigateByName}
                                />
                              </VStack>

                              <Show when={br().synergyItems && br().synergyItems!.length > 0}>
                                <VStack spacing={4}>
                                  <Text role="caption" color="#7d5b3b" lines={1}>
                                    流派核心联动饰品：
                                  </Text>
                                  <ClassItemChipGrid
                                    items={br().synergyItems!}
                                    onSelect={navigateByName}
                                  />
                                </VStack>
                              </Show>
                            </VStack>
                          )}
                        </Show>
                      </VStack>

                      <VStack height={1} background="#c7ae82" />

                      {/* 4. Interactive 5-Stage Progression Loadout Route */}
                      <VStack spacing={7}>
                        <HStack align="center" justify="between">
                          <Text role="strong" color="#362010" lines={1}>
                            ◆ 阶段开荒装备路线（点击任意装备直查合成）
                          </Text>
                          <Text role="caption" color="#7d5b3b" lines={1}>
                            {CLASS_STAGES.find((s) => s.id === effectiveStageId())?.range ?? ""}
                          </Text>
                        </HStack>

                        <HStack spacing={4}>
                          <For each={CLASS_STAGES}>
                            {(st) => {
                              const isSel = () => effectiveStageId() === st.id;
                              const isRec = () => recommendedStage() === st.id;
                              return (
                                <HStack
                                  part="button"
                                  variant={isSel() ? "filled" : undefined}
                                  grow={1}
                                  padding={[4, 5, 4, 5]}
                                  spacing={3}
                                  align="center"
                                  justify="center"
                                  background={isSel() ? "#8b2323" : "#f5e6c8"}
                                  pressedBackground="#e6cf9f"
                                  onPress={() => {
                                    sfxClick();
                                    setSelectedStageId(st.id);
                                  }}
                                >
                                  <Text
                                    role="caption"
                                    color={isSel() ? "#fff8eb" : "#3a2312"}
                                    lines={1}
                                  >
                                    {isRec() ? `● ${st.shortLabel}` : st.shortLabel}
                                  </Text>
                                </HStack>
                              );
                            }}
                          </For>
                        </HStack>

                        <Show when={activeLoadout()}>
                          {(lo) => (
                            <VStack spacing={7} padding={[2, 2, 0, 2]}>
                              <VStack spacing={4}>
                                <Text role="caption" color="#6e4c2e" lines={1}>
                                  推荐盔甲 / 头盔：
                                </Text>
                                <ClassItemChipGrid
                                  items={lo().armors}
                                  onSelect={navigateByName}
                                />
                              </VStack>

                              <VStack spacing={4}>
                                <Text role="caption" color="#6e4c2e" lines={1}>
                                  阶段核心武器：
                                </Text>
                                <ClassItemChipGrid
                                  items={lo().weapons}
                                  onSelect={navigateByName}
                                />
                              </VStack>

                              <VStack spacing={4}>
                                <Text role="caption" color="#6e4c2e" lines={1}>
                                  必带 / 融合饰品：
                                </Text>
                                <ClassItemChipGrid
                                  items={lo().accessories}
                                  onSelect={navigateByName}
                                />
                              </VStack>

                              <HStack spacing={0} align="stretch" background="#f5e7cb">
                                <VStack width={3} background="#a36617" />
                                <VStack grow={1} padding={[6, 10, 6, 10]}>
                                  <Text role="caption" color="#5a391c">
                                    {`阶段思路：${lo().tip}`}
                                  </Text>
                                </VStack>
                              </HStack>
                            </VStack>
                          )}
                        </Show>
                      </VStack>
                    </VStack>
                  )}
                </Show>
              </Scroll>
            </HStack>
          </Show>

          {/* TAB 4: MOD GUIDES (Image 3) */}
          <Show when={tab() === "guides"}>
            <HStack grow={1} spacing={14} align="stretch">
              {/* Left Column: 4 Mod Guide Cards */}
              <VStack width={268} spacing={8}>
                <For each={MOD_GUIDES}>
                  {(g) => (
                    <VStack
                      part="card"
                      selected={guideId() === g.id}
                      padding={[9, 11, 9, 11]}
                      spacing={4}
                      pressedBackground="#ebd6ae"
                      onPress={() => {
                        sfxClick();
                        setGuideId(g.id);
                      }}
                    >
                      <HStack
                        alignSelf="start"
                        padding={[1, 5, 1, 5]}
                        background="#e6f4ea"
                        borderColor="#2f6e49"
                        borderWidth={1}
                      >
                        <Text role="caption" color="#1f5938" lines={1}>
                          {g.tag}
                        </Text>
                      </HStack>
                      <Text role="strong" color="#362010" lines={1}>
                        {g.title}
                      </Text>
                      <Text role="caption" color="#7d5b3b" lines={1}>
                        {g.subtitle}
                      </Text>
                    </VStack>
                  )}
                </For>
              </VStack>

              {/* Right Column: Guide Details + STEP Cards with Real Item Sprite Chips */}
              <Scroll grow={1} height="fill">
                <VStack spacing={8} padding={[0, 6, 12, 0]}>
                  <HStack spacing={8} align="center" justify="between">
                    <VStack spacing={3} grow={1}>
                      <HStack
                        alignSelf="start"
                        padding={[1, 6, 1, 6]}
                        background="#e6f4ea"
                        borderColor="#2f6e49"
                        borderWidth={1}
                      >
                        <Text role="caption" color="#1f5938" lines={1}>
                          {activeGuide().tag}
                        </Text>
                      </HStack>
                      <Text role="title" color="#362010">
                        {activeGuide().title}
                      </Text>
                      <Text role="caption" color="#7d5b3b">
                        {activeGuide().subtitle}
                      </Text>
                    </VStack>

                    <HStack
                      part="button"
                      variant="filled"
                      padding={[5, 10, 5, 10]}
                      background="#9e2a2b"
                      pressedBackground="#7d1f20"
                      onPress={() => {
                        pendingQuery = "";
                        queryDirtyFrames = 0;
                        setDebouncedQuery("");
                        setClassFilter("all");
                        setModsMask(activeGuide().modBit);
                        setCategory("all");
                        setLoadedLimit(INITIAL_BATCH);
                        setTab("items");
                      }}
                    >
                      <Text role="caption" color="#fff8eb" lines={1}>
                        查全部物品 →
                      </Text>
                    </HStack>
                  </HStack>

                  <VStack
                    padding={[8, 10, 8, 10]}
                    background="#fffaf0"
                    borderColor="#8f673c"
                    borderWidth={2}
                  >
                    <Text color="#4a3019">{activeGuide().summary}</Text>
                  </VStack>

                  <Text role="strong" color="#8c1d1f">
                    ◆ 推荐游玩与搭建流程（点击物品直达合成树）
                  </Text>

                  <For each={activeGuide().steps}>
                    {(st) => (
                      <VStack
                        padding={[8, 10, 8, 10]}
                        spacing={6}
                        background="#fffaf0"
                        borderColor="#8f673c"
                        borderWidth={2}
                      >
                        <HStack spacing={6} align="center">
                          <HStack
                            padding={[2, 6, 2, 6]}
                            background="#9e2a2b"
                            borderColor="#4e1112"
                            borderWidth={1}
                          >
                            <Text role="caption" color="#fff8eb" lines={1}>
                              {st.step}
                            </Text>
                          </HStack>
                          <Text role="strong" color="#362010">
                            {st.title}
                          </Text>
                        </HStack>
                        <Text color="#4a3019">{st.desc}</Text>
                        <Show when={st.items && st.items.length > 0}>
                          <VStack spacing={5}>
                            <For each={chunkTriples(st.items ?? [])}>
                              {([i1, i2, i3]) => (
                                <HStack spacing={6}>
                                  <HStack
                                    part="button"
                                    padding={[3, 8, 3, 4]}
                                    spacing={5}
                                    align="center"
                                    background="#f5e6c8"
                                    pressedBackground="#e6cf9f"
                                    onPress={() => navigateByName(i1)}
                                  >
                                    <SpriteSlot itemType={findItemTypeByName(i1)} size={20} />
                                    <Text role="caption" color="#362010" lines={1}>
                                      {i1}
                                    </Text>
                                  </HStack>
                                  <Show when={i2}>
                                    {(name2) => (
                                      <HStack
                                        part="button"
                                        padding={[3, 8, 3, 4]}
                                        spacing={5}
                                        align="center"
                                        background="#f5e6c8"
                                        pressedBackground="#e6cf9f"
                                        onPress={() => navigateByName(name2())}
                                      >
                                        <SpriteSlot itemType={findItemTypeByName(name2())} size={20} />
                                        <Text role="caption" color="#362010" lines={1}>
                                          {name2()}
                                        </Text>
                                      </HStack>
                                    )}
                                  </Show>
                                  <Show when={i3}>
                                    {(name3) => (
                                      <HStack
                                        part="button"
                                        padding={[3, 8, 3, 4]}
                                        spacing={5}
                                        align="center"
                                        background="#f5e6c8"
                                        pressedBackground="#e6cf9f"
                                        onPress={() => navigateByName(name3())}
                                      >
                                        <SpriteSlot itemType={findItemTypeByName(name3())} size={20} />
                                        <Text role="caption" color="#362010" lines={1}>
                                          {name3()}
                                        </Text>
                                      </HStack>
                                    )}
                                  </Show>
                                </HStack>
                              )}
                            </For>
                          </VStack>
                        </Show>
                      </VStack>
                    )}
                  </For>
                </VStack>
              </Scroll>
            </HStack>
          </Show>

          {/* TAB 4: ORE DIVINATION (FUZZY WHOLE-WORLD MINERAL HEATMAP) */}
          <Show when={tab() === "ores"}>
            <VStack grow={1} spacing={8} padding={[0, 0, 14, 0]}>
              {/* Grimoire Chamfered Sub-Tab Bar + World Status + Trigger Scan */}
              <VStack spacing={0}>
                <HStack spacing={10} align="end" justify="between">
                  <HStack spacing={16} align="end">
                    <SubTabSwitch
                      options={[
                        { id: "ores", label: `矿脉分布 (${oreSummary().ores.length})` },
                        { id: "structures", label: `遗迹结构 (${(oreSummary().structures ?? []).length})` },
                      ]}
                      activeId={oreMode()}
                      onSelect={(id) => {
                        if (id === oreMode()) return;
                        sfxClick();
                        batch(() => {
                          setOreMode(id === "structures" ? "structures" : "ores");
                          setOreModFilter("all");
                          setSelectedOreId("");
                        });
                      }}
                    />
                    <HStack padding={[0, 0, 6, 0]} spacing={8} align="center">
                      <Show
                        when={oreSummary().available}
                        fallback={
                          <Text role="caption" color="#7d5b3b" lines={1}>
                            扫描当前世界生成模糊矿脉与遗迹方位云图
                          </Text>
                        }
                      >
                        <Text role="caption" color="#6e4c2e" lines={1}>
                          {`${oreSummary().worldName} · ${oreSummary().worldSize}`}
                        </Text>
                        <Show when={oreSummary().playerCoord}>
                          <HStack
                            padding={[1, 6, 1, 6]}
                            background="#e6f4ea"
                            borderColor="#2f6e49"
                            borderWidth={1}
                          >
                            <Text role="caption" color="#1f5938" lines={1}>
                              {`当前 ${oreSummary().playerCoord}`}
                            </Text>
                          </HStack>
                        </Show>
                        <Show when={oreSummary().scannedAt}>
                          <Text role="caption" color="#9a774e" lines={1}>
                            {`更新 ${oreSummary().scannedAt}`}
                          </Text>
                        </Show>
                      </Show>
                    </HStack>
                  </HStack>

                  <HStack padding={[0, 0, 4, 0]}>
                    <HStack
                      part="button"
                      variant="filled"
                      padding={[3, 11, 3, 11]}
                      background={scanningOre() ? "#7d5b3b" : "#9e2a2b"}
                      pressedBackground="#751d1e"
                      onPress={triggerOreScan}
                    >
                      <Text role="caption" color="#fff8eb" lines={1}>
                        {scanningOre()
                          ? "正在占卜扫描..."
                          : oreSummary().available
                            ? "重新占卜全图"
                            : "开始占卜全图"}
                      </Text>
                    </HStack>
                  </HStack>
                </HStack>
                <VStack height={1} background="#6e4c2e" />
              </VStack>

              <Show
                when={oreSummary().available && activeOre()}
                fallback={
                  <VStack
                    part="card"
                    grow={1}
                    align="center"
                    justify="center"
                    spacing={10}
                    padding={[24, 24, 24, 24]}
                    background="#fffaf0"
                  >
                    <Text role="title" color="#5a391c">
                      {scanningOre()
                        ? "正在感应世界地脉矿物与遗迹分布..."
                        : oreMode() === "structures"
                          ? "尚未探明世界遗迹结构"
                          : "尚未扫描当前世界矿脉"}
                    </Text>
                    <Text role="caption" color="#7d5b3b">
                      点击右上角「重新占卜全图」，后台将同步扫描全图矿脉及微光湖、嘉登实验室、神庙、地牢、空岛与蜂巢。
                    </Text>
                  </VStack>
                }
              >
                {(ore) => (
                  <HStack grow={1} spacing={12} align="stretch">
                    {/* Left Column: Mod Filter Pills + Discovered Ores Selector */}
                    <VStack width={236} spacing={6}>
                      <HStack spacing={4}>
                        {(
                          [
                            { id: "all", label: "全部" },
                            { id: "vanilla", label: "原版" },
                            { id: "calamity", label: "灾厄" },
                            { id: "thorium", label: "瑟银" },
                          ] as const
                        ).map((f) => (
                          <HStack
                            part="button"
                            variant={oreModFilter() === f.id ? "filled" : undefined}
                            grow={1}
                            padding={[3, 4, 3, 4]}
                            align="center"
                            justify="center"
                            background={oreModFilter() === f.id ? "#8b2323" : "#f5e6c8"}
                            pressedBackground="#e6cf9f"
                            onPress={() => {
                              sfxClick();
                              setOreModFilter(f.id);
                            }}
                          >
                            <Text
                              role="caption"
                              color={oreModFilter() === f.id ? "#fff8eb" : "#3a2312"}
                              lines={1}
                            >
                              {f.label}
                            </Text>
                          </HStack>
                        ))}
                      </HStack>

                      <Scroll grow={1} height="fill">
                        <VStack spacing={5} padding={[0, 4, 12, 0]}>
                          <For each={filteredOres()}>
                            {(o) => {
                              const st = MOD_STYLE[o.modKey] ?? MOD_STYLE.other!;
                              const isSel = () => activeOre()?.id === o.id;
                              return (
                                <HStack
                                  part="card"
                                  selected={isSel()}
                                  padding={[6, 8, 6, 8]}
                                  spacing={7}
                                  align="center"
                                  background={isSel() ? "#fffdf7" : "#faf0d7"}
                                  pressedBackground="#ebd6ae"
                                  onPress={() => {
                                    sfxClick();
                                    setSelectedOreId(o.id);
                                  }}
                                >
                                  <VStack
                                    width={6}
                                    height={26}
                                    background={o.color}
                                    borderColor="#3a2312"
                                    borderWidth={1}
                                  />
                                  <SpriteSlot itemType={findItemTypeByName(o.itemName)} size={26} />
                                  <VStack grow={1} spacing={2}>
                                    <Text role="strong" color="#362010" lines={1}>
                                      {o.name}
                                    </Text>
                                    <HStack spacing={4} align="center">
                                      <HStack
                                        padding={[0, 4, 0, 4]}
                                        background={st.tintBg}
                                        borderColor={st.tintBorder}
                                        borderWidth={1}
                                      >
                                        <Text role="caption" color={st.tintInk} lines={1}>
                                          {st.label}
                                        </Text>
                                      </HStack>
                                      <Text role="caption" color="#7d5b3b" lines={1}>
                                        {o.abundance}
                                      </Text>
                                    </HStack>
                                  </VStack>
                                </HStack>
                              );
                            }}
                          </For>
                        </VStack>
                      </Scroll>
                    </VStack>

                    {/* Right Column: Vintage Biome+Ore Contour Map + Numbered 1/2/3 Guidance */}
                    <VStack grow={1} spacing={8}>
                      {/* Vintage Biome Atlas + Ore Contour Card */}
                      <VStack
                        part="card"
                        padding={[8, 10, 8, 10]}
                        spacing={6}
                        background="#fffaf0"
                      >
                        <HStack align="center" justify="between">
                          <HStack spacing={7} align="center">
                            <SpriteSlot itemType={findItemTypeByName(ore().itemName)} size={22} />
                            <Text role="strong" color="#362010" lines={1}>
                              {ore().isPointTreasure
                                ? `${ore().name} · 精确坐标占卜图`
                                : `${ore().name} · 地脉生物群系与矿区占卜图`}
                            </Text>
                          </HStack>
                          <HStack spacing={4} align="center">
                            <HStack
                              part="button"
                              width={24} height={24} align="center" justify="center" padding={0}
                              background="#f5e6c8"
                              pressedBackground="#e6cf9f"
                              onPress={() => {
                                sfxClick();
                                zoomMapBy(1 / 1.35);
                              }}
                            >
                              <Text role="caption" color="#3a2312" lines={1}>−</Text>
                            </HStack>
                            <HStack
                              height={24} align="center" justify="center" padding={[0, 6, 0, 6]}
                              background="#fbf0de"
                              borderColor="#b59666"
                              borderWidth={1}
                            >
                              <Text role="caption" color="#5a391c" lines={1}>
                                {`${mapZoom().toFixed(1)}×`}
                              </Text>
                            </HStack>
                            <HStack
                              part="button"
                              width={24} height={24} align="center" justify="center" padding={0}
                              background="#f5e6c8"
                              pressedBackground="#e6cf9f"
                              onPress={() => {
                                sfxClick();
                                zoomMapBy(1.35);
                              }}
                            >
                              <Text role="caption" color="#3a2312" lines={1}>+</Text>
                            </HStack>
                            <HStack
                              part="button"
                              height={24} align="center" justify="center" padding={[0, 7, 0, 7]}
                              background="#f5e6c8"
                              pressedBackground="#e6cf9f"
                              onPress={() => focusMapOn(oreSummary().playerX, oreSummary().playerY, 3.0)}
                            >
                              <Text role="caption" color="#3a2312" lines={1}>定位我</Text>
                            </HStack>
                            <HStack
                              part="button"
                              height={24} align="center" justify="center" padding={[0, 7, 0, 7]}
                              background="#f5e6c8"
                              pressedBackground="#e6cf9f"
                              onPress={() => {
                                sfxClick();
                                resetMapView();
                              }}
                            >
                              <Text role="caption" color="#8b2323" lines={1}>复位</Text>
                            </HStack>
                            <HStack
                              part="button"
                              height={24} align="center" justify="center" padding={[0, 8, 0, 8]}
                              background="#f5e6c8"
                              pressedBackground="#e6cf9f"
                              onPress={() => navigateByName(ore().itemName)}
                            >
                              <Text role="caption" color="#7c3f0c" lines={1}>
                                查合成 →
                              </Text>
                            </HStack>
                          </HStack>
                        </HStack>

                        <OreHeatmapCanvas
                          oreId={ore().id}
                          rev={oreRev()}
                          width={655}
                          height={328}
                          zoom={mapZoom()}
                          centerX={mapCx()}
                          centerY={mapCy()}
                          onViewChange={setMapView}
                        />

                        {/* Visual Color-Swatch Biome, Fog-of-War & Pin Legend */}
                        <HStack justify="between" align="center">
                          <HStack spacing={7} align="center">
                            <HStack spacing={3} align="center">
                              <VStack width={9} height={9} background="#161413" borderColor="#3a2312" borderWidth={1} />
                              <Text role="caption" color="#5a391c" lines={1}>未探索</Text>
                            </HStack>
                            <HStack spacing={3} align="center">
                              <VStack width={9} height={9} background="#567c46" borderColor="#3a2312" borderWidth={1} />
                              <Text role="caption" color="#5a391c" lines={1}>丛林</Text>
                            </HStack>
                            <HStack spacing={3} align="center">
                              <VStack width={9} height={9} background="#a4bac6" borderColor="#3a2312" borderWidth={1} />
                              <Text role="caption" color="#5a391c" lines={1}>雪原</Text>
                            </HStack>
                            <HStack spacing={3} align="center">
                              <VStack width={9} height={9} background="#ceb076" borderColor="#3a2312" borderWidth={1} />
                              <Text role="caption" color="#5a391c" lines={1}>沙漠</Text>
                            </HStack>
                            <HStack spacing={3} align="center">
                              <VStack width={9} height={9} background="#7c5272" borderColor="#3a2312" borderWidth={1} />
                              <Text role="caption" color="#5a391c" lines={1}>邪恶</Text>
                            </HStack>
                          </HStack>
                          <HStack spacing={4} align="center">
                            <Show when={ore().isPointTreasure}>
                              <VStack width={9} height={9} background="#ff477e" borderColor="#360c1a" borderWidth={1} />
                            </Show>
                            <Text role="caption" color="#7c3f0c" lines={1}>
                              {ore().isPointTreasure
                                ? "精确点位 · 滚轮缩放 · 左键拖拽 · 点下方聚焦"
                                : "滚轮缩放 · 左键拖拽 · 点下方 ①②③ 聚焦"}
                            </Text>
                          </HStack>
                        </HStack>
                      </VStack>

                      {/* 推荐行编号与地图标记对应（点击可直接聚焦缩放至该点位） */}
                      <VStack
                        part="card"
                        grow={1}
                        padding={[9, 12, 9, 12]}
                        spacing={6}
                        background="#fffaf0"
                      >
                        <HStack justify="between" align="center">
                          <Text role="strong" color="#7c3f0c" lines={1}>
                            {ore().isPointTreasure ? "◆ 最近的 3 处精确点位（点击地图聚焦）" : "◆ 推荐矿区（点击地图聚焦）"}
                          </Text>
                          <Text role="caption" color="#6e4c2e" lines={1}>
                            {`地表 ${ore().depthPcts[0]}% · 地下 ${ore().depthPcts[1]}% · 洞穴 ${ore().depthPcts[2]}% · 地狱 ${ore().depthPcts[3]}%`}
                          </Text>
                        </HStack>

                        <VStack height={1} background="#d4bc92" />

                        <VStack spacing={5}>
                          <For each={ore().topZones}>
                            {(z, idx) => (
                              <HStack
                                part="card"
                                selected={idx() === 0}
                                height={38}
                                align="center"
                                spacing={10}
                                padding={[0, 10, 0, 7]}
                                pressedBackground="#ebd6ae"
                                onPress={() => focusMapOn(z.normX, z.normY, ore().isPointTreasure ? 4.0 : 3.0)}
                              >
                                <OrePin rank={idx() + 1} />
                                <HStack width={82} spacing={6} align="center">
                                  <Text role="title" color="#9e2a2b">{ORE_DIRECTIONS[z.dirLabel] ?? "◆"}</Text>
                                  <Text role="strong" color={idx() === 0 ? "#9e2a2b" : "#362010"}>
                                    {z.dirLabel}
                                  </Text>
                                </HStack>
                                <VStack width={132}>
                                  <Text color="#362010" lines={1}>{z.distLabel}</Text>
                                </VStack>
                                <HStack part="well" padding={[2, 7, 2, 7]} background="#f2dfb4">
                                  <Text role="caption" color="#714119" lines={1}>
                                    {z.coordLabel || z.depthLabel}
                                  </Text>
                                </HStack>
                                <VStack grow={1}>
                                  <Text color="#60412a" lines={1}>{z.biomeLabel}</Text>
                                </VStack>
                                <HStack spacing={0} align="center">
                                  <Text role="strong" color="#b4670c">{"★".repeat(z.stars)}</Text>
                                  <Text role="strong" color="#dcc49c">{"★".repeat(Math.max(0, 5 - z.stars))}</Text>
                                </HStack>
                              </HStack>
                            )}
                          </For>
                        </VStack>
                      </VStack>
                    </VStack>
                  </HStack>
                )}
              </Show>
            </VStack>
          </Show>

          {/* TAB 6: TOWN NPC HAPPINESS & PYLON GUIDE */}
          <Show when={tab() === "npcs"}>
            <VStack grow={1} spacing={8} padding={[0, 0, 12, 0]}>
              <VStack spacing={0}>
                <HStack align="end" justify="between" spacing={8}>
                  <SubTabSwitch
                    options={[
                      { id: "pylons", label: "8 大晶塔最佳室友" },
                      { id: "list", label: `全部 NPC 入住条件 (${TOWN_NPCS.length})` },
                    ]}
                    activeId={npcMode()}
                    onSelect={(id) => {
                      if (id === npcMode()) return;
                      sfxClick();
                      setNpcMode(id === "list" ? "list" : "pylons");
                    }}
                  />

                  <HStack padding={[0, 0, 5, 0]}>
                    <HStack
                      padding={[2, 8, 2, 8]}
                      background={presentNpcCount() > 0 ? "#e6f4ea" : "#f5e7cb"}
                      borderColor={presentNpcCount() > 0 ? "#2f6e49" : "#9c7446"}
                      borderWidth={1}
                    >
                      <Text
                        role="caption"
                        color={presentNpcCount() > 0 ? "#1f5938" : "#5a391c"}
                        lines={1}
                      >
                        {presentNpcCount() > 0
                          ? `当前世界已入住 ${presentNpcCount()} 位 NPC`
                          : "进入世界后自动同步已入住状态"}
                      </Text>
                    </HStack>
                  </HStack>
                </HStack>
                <VStack height={1} background="#6e4c2e" />
              </VStack>

              {/* Mode A: 8 Biome Pylon Combos */}
              <Show when={npcMode() === "pylons"}>
                <HStack grow={1} spacing={12} align="stretch">
                  <VStack width={220} spacing={5}>
                    <For each={PYLON_COMBOS}>
                      {(py) => {
                        const isSel = () => activePylon().id === py.id;
                        return (
                          <HStack
                            part="card"
                            selected={isSel()}
                            padding={[6, 8, 6, 6]}
                            spacing={7}
                            align="center"
                            background={isSel() ? "#fffdf7" : "#faf0d7"}
                            pressedBackground="#ebd6ae"
                            onPress={() => {
                              sfxClick();
                              setSelectedPylonId(py.id);
                            }}
                          >
                            <VStack width={4} height={28} background={py.accentBg} />
                            <SpriteSlot itemType={findItemTypeByName(py.pylonItem)} size={26} />
                            <VStack grow={1} spacing={2}>
                              <Text role="strong" color="#362010" lines={1}>{py.biome}</Text>
                              <Text role="caption" color="#7d5b3b" lines={1}>
                                {py.bestPair.join(" + ")}
                              </Text>
                            </VStack>
                          </HStack>
                        );
                      }}
                    </For>
                  </VStack>

                  <VStack width={1} background="#c7ae82" />

                  <Scroll grow={1} height="fill">
                    <VStack spacing={10} padding={[2, 14, 14, 4]}>
                      <HStack spacing={12} align="center" justify="between">
                        <HStack spacing={10} align="center">
                          <SpriteSlot itemType={findItemTypeByName(activePylon().pylonItem)} size={48} />
                          <VStack spacing={3}>
                            <Text role="title" color="#362010">{activePylon().biome}</Text>
                            <Text role="caption" color="#6e4c2e">
                              推荐室友组合（聚落 2~3 人，间距 25 格内可享邻里快乐度折扣）
                            </Text>
                          </VStack>
                        </HStack>
                        <HStack
                          part="button"
                          padding={[3, 9, 3, 9]}
                          background="#f5e6c8"
                          pressedBackground="#e6cf9f"
                          onPress={() => navigateByName(activePylon().pylonItem)}
                        >
                          <Text role="caption" color="#7c3f0c" lines={1}>查晶塔详情 →</Text>
                        </HStack>
                      </HStack>

                      <VStack spacing={5}>
                        <Text role="strong" color="#362010">◆ 推荐室友入住状态</Text>
                        <HStack spacing={6} align="stretch">
                          <For each={activePylon().bestPair}>
                            {(npcName) => {
                              const npc = () => TOWN_NPCS.find((x) => x.name === npcName);
                              const arrived = () => Boolean(presentNpcs()[npcName]);
                              return (
                                <VStack
                                  part="card"
                                  grow={1}
                                  padding={[8, 10, 8, 10]}
                                  spacing={4}
                                  background={arrived() ? "#f3fbf5" : "#fffaf0"}
                                >
                                  <HStack spacing={6} align="center" justify="between">
                                    <HStack spacing={5} align="center">
                                      <Show when={npc()}>
                                        {(n) => <SpriteSlot itemType={findItemTypeByName(n().iconItem)} size={24} />}
                                      </Show>
                                      <Text role="strong" color="#362010" lines={1}>{npcName}</Text>
                                    </HStack>
                                    <HStack
                                      padding={[1, 5, 1, 5]}
                                      background={arrived() ? "#e6f4ea" : "#f5e7cb"}
                                      borderColor={arrived() ? "#2f6e49" : "#9c7446"}
                                      borderWidth={1}
                                    >
                                      <Text role="caption" color={arrived() ? "#1f5938" : "#6e4c2e"} lines={1}>
                                        {arrived() ? "已入住" : "待入住"}
                                      </Text>
                                    </HStack>
                                  </HStack>
                                  <Show when={npc()}>
                                    {(n) => (
                                      <VStack spacing={4}>
                                        <Text role="caption" color="#4a3019">
                                          {n().condition}
                                        </Text>
                                        <Text role="caption" color="#6e4c2e">
                                          {n().unlockDetail}
                                        </Text>
                                        <Show when={(n().reqItems?.length ?? 0) > 0}>
                                          <HStack spacing={4} align="center">
                                            <For each={(n().reqItems ?? []).slice(0, 2)}>
                                              {(ref) => (
                                                <HStack
                                                  part="button"
                                                  padding={[1, 5, 1, 3]}
                                                  spacing={3}
                                                  align="center"
                                                  background="#fbf0de"
                                                  pressedBackground="#e6cf9f"
                                                  onPress={() => navigateByName(ref.name)}
                                                >
                                                  <SpriteSlot itemType={findItemTypeByName(ref.name)} size={16} />
                                                  <Text role="caption" color="#7c3f0c" lines={1}>
                                                    {`${ref.name}→`}
                                                  </Text>
                                                </HStack>
                                              )}
                                            </For>
                                          </HStack>
                                        </Show>
                                        <Show when={(n().reqBosses?.length ?? 0) > 0}>
                                          <HStack spacing={4} align="center">
                                            <For each={(n().reqBosses ?? []).slice(0, 2)}>
                                              {(b) => (
                                                <HStack
                                                  part="button"
                                                  padding={[1, 5, 1, 3]}
                                                  spacing={3}
                                                  align="center"
                                                  background={defeated()[b.bossId] ? "#e6f4ea" : "#fbe8e8"}
                                                  pressedBackground="#e6cf9f"
                                                  onPress={() => navigateBoss(b.bossId)}
                                                >
                                                  <BossSlot
                                                    bossId={b.bossId}
                                                    fallbackItemType={0}
                                                    size={15}
                                                    grayed={Boolean(defeated()[b.bossId])}
                                                  />
                                                  <Text
                                                    role="caption"
                                                    color={defeated()[b.bossId] ? "#1f5938" : "#8c1d1f"}
                                                    lines={1}
                                                  >
                                                    {`${b.label}→`}
                                                  </Text>
                                                </HStack>
                                              )}
                                            </For>
                                          </HStack>
                                        </Show>
                                      </VStack>
                                    )}
                                  </Show>
                                </VStack>
                              );
                            }}
                          </For>
                        </HStack>
                      </VStack>

                      <HStack spacing={0} align="stretch" background="#f7ebd2">
                        <VStack width={3} background={activePylon().accentBg} />
                        <VStack grow={1} padding={[8, 11, 8, 11]} spacing={4}>
                          <Text role="strong" color="#362010">◆ 降价与晶塔购买要点</Text>
                          <Text role="caption" color="#4a3019">{`• ${activePylon().discountNote}`}</Text>
                          <Text role="caption" color="#4a3019">{`• ${activePylon().modBonus}`}</Text>
                        </VStack>
                      </HStack>

                      <VStack spacing={4}>
                        <Text role="strong" color="#362010">◆ 晶塔摆放通用法则</Text>
                        <Text role="caption" color="#5a391c">
                          • 购买条件：商贩快乐度 ≥ 90%（处于喜爱群系 + 至少 1 位喜爱邻居 + 25 格内不超过 3 人）即以约 8~9 金出售对应群系晶塔。
                        </Text>
                        <Text role="caption" color="#5a391c">
                          • 激活传送：晶塔放置后只需附近有任意 2 位城镇 NPC（含城镇宠物）即可无限双向传送，不受快乐度影响。
                        </Text>
                      </VStack>
                    </VStack>
                  </Scroll>
                </HStack>
              </Show>

              {/* Mode B: All Vanilla + Calamity + Thorium Town NPCs Directory */}
              <Show when={npcMode() === "list"}>
                <VStack grow={1} spacing={6}>
                  <HStack spacing={5} align="center">
                    {(
                      [
                        { id: "all", label: "全部 NPC" },
                        { id: "vanilla", label: "原版" },
                        { id: "calamity", label: "灾厄" },
                        { id: "thorium", label: "瑟银" },
                      ] as const
                    ).map((f) => (
                      <HStack
                        part="button"
                        variant={npcModFilter() === f.id ? "filled" : undefined}
                        padding={[3, 10, 3, 10]}
                        background={npcModFilter() === f.id ? "#8b2323" : "#f5e6c8"}
                        pressedBackground="#e6cf9f"
                        onPress={() => {
                          sfxClick();
                          setNpcModFilter(f.id);
                        }}
                      >
                        <Text role="caption" color={npcModFilter() === f.id ? "#fff8eb" : "#3a2312"} lines={1}>
                          {f.label}
                        </Text>
                      </HStack>
                    ))}
                  </HStack>

                  <Scroll grow={1} height="fill">
                    <VStack spacing={6} padding={[0, 12, 12, 0]}>
                      <For each={filteredTownNpcs()}>
                        {(npc) => {
                          const st = MOD_STYLE[npc.modKey] ?? MOD_STYLE.other!;
                          const arrived = () => Boolean(presentNpcs()[npc.name]);
                          return (
                            <HStack
                              spacing={0}
                              align="stretch"
                              background={arrived() ? "#f3fbf5" : "#faf0d7"}
                              borderColor={arrived() ? "#2f6e49" : "#c7ae82"}
                              borderWidth={1}
                            >
                              <VStack width={3} background={st.solidBg} />
                              <VStack grow={1} padding={[7, 10, 7, 10]} spacing={4}>
                                <HStack align="center" justify="between" spacing={8}>
                                  <HStack spacing={7} align="center">
                                    <SpriteSlot itemType={findItemTypeByName(npc.iconItem)} size={26} />
                                    <Text role="strong" color="#362010" lines={1}>{npc.name}</Text>
                                    <HStack
                                      padding={[0, 5, 0, 5]}
                                      background={st.tintBg}
                                      borderColor={st.tintBorder}
                                      borderWidth={1}
                                    >
                                      <Text role="caption" color={st.tintInk} lines={1}>{npc.modLabel}</Text>
                                    </HStack>
                                    <HStack
                                      padding={[0, 5, 0, 5]}
                                      background="#f5e7cb"
                                      borderColor="#9c7446"
                                      borderWidth={1}
                                    >
                                      <Text role="caption" color="#5a391c" lines={1}>{`喜爱：${npc.favBiome}`}</Text>
                                    </HStack>
                                  </HStack>
                                  <HStack
                                    padding={[1, 6, 1, 6]}
                                    background={arrived() ? "#e6f4ea" : "#efe2c6"}
                                    borderColor={arrived() ? "#2f6e49" : "#9c7446"}
                                    borderWidth={1}
                                  >
                                    <Text role="caption" color={arrived() ? "#1f5938" : "#6e4c2e"} lines={1}>
                                      {arrived() ? "已入住" : "未入住"}
                                    </Text>
                                  </HStack>
                                </HStack>

                                <Text role="strong" color="#4a3019">{`入住条件：${npc.condition}`}</Text>
                                <HStack spacing={0} align="stretch" background="#f5e7cb">
                                  <VStack width={2} background="#a36617" />
                                  <VStack grow={1} padding={[4, 8, 4, 8]}>
                                    <Text role="caption" color="#5a391c">{`触发与获取说明：${npc.unlockDetail}`}</Text>
                                  </VStack>
                                </HStack>

                                <Show when={(npc.reqItems?.length ?? 0) > 0}>
                                  <HStack spacing={5} align="center">
                                    <Text role="caption" color="#7c3f0c" lines={1}>前置物品（点查合成）：</Text>
                                    <For each={npc.reqItems}>
                                      {(ref) => (
                                        <HStack
                                          part="button"
                                          padding={[2, 7, 2, 4]}
                                          spacing={4}
                                          align="center"
                                          background="#fffaf0"
                                          pressedBackground="#e6cf9f"
                                          onPress={() => navigateByName(ref.name)}
                                        >
                                          <SpriteSlot itemType={findItemTypeByName(ref.name)} size={18} />
                                          <Text role="caption" color="#362010" lines={1}>{ref.name}</Text>
                                          <Show when={ref.tag}>
                                            <Text role="caption" color="#8c4e0e" lines={1}>{`[${ref.tag}]`}</Text>
                                          </Show>
                                        </HStack>
                                      )}
                                    </For>
                                  </HStack>
                                </Show>

                                <Show when={(npc.reqBosses?.length ?? 0) > 0}>
                                  <HStack spacing={5} align="center">
                                    <Text role="caption" color="#8c1d1f" lines={1}>前置 Boss（点查召唤）：</Text>
                                    <For each={npc.reqBosses}>
                                      {(b) => {
                                        const done = () => Boolean(defeated()[b.bossId]);
                                        return (
                                          <HStack
                                            part="button"
                                            padding={[2, 7, 2, 4]}
                                            spacing={4}
                                            align="center"
                                            background={done() ? "#e6f4ea" : "#fbe8e8"}
                                            pressedBackground="#e6cf9f"
                                            onPress={() => navigateBoss(b.bossId)}
                                          >
                                            <BossSlot
                                              bossId={b.bossId}
                                              fallbackItemType={0}
                                              size={18}
                                              grayed={done()}
                                            />
                                            <Text role="caption" color={done() ? "#1f5938" : "#8c1d1f"} lines={1}>
                                              {done() ? `${b.label} (已击败)` : `${b.label} →`}
                                            </Text>
                                          </HStack>
                                        );
                                      }}
                                    </For>
                                  </HStack>
                                </Show>

                                <HStack spacing={14} align="center">
                                  <Text role="caption" color="#1f5938" lines={1}>{`喜爱邻居：${npc.loves}`}</Text>
                                  <Text role="caption" color="#8c1d1f" lines={1}>{`讨厌：${npc.dislikes}`}</Text>
                                </HStack>

                                <Show when={npc.keyGoods.length > 0}>
                                  <HStack spacing={5} align="center">
                                    <Text role="caption" color="#7d5b3b" lines={1}>核心物品：</Text>
                                    <For each={npc.keyGoods}>
                                      {(good) => (
                                        <HStack
                                          part="button"
                                          padding={[2, 7, 2, 4]}
                                          spacing={4}
                                          align="center"
                                          background="#f5e6c8"
                                          pressedBackground="#e6cf9f"
                                          onPress={() => navigateByName(good)}
                                        >
                                          <SpriteSlot itemType={findItemTypeByName(good)} size={18} />
                                          <Text role="caption" color="#362010" lines={1}>{good}</Text>
                                        </HStack>
                                      )}
                                    </For>
                                  </HStack>
                                </Show>
                              </VStack>
                            </HStack>
                          );
                        }}
                      </For>
                    </VStack>
                  </Scroll>
                </VStack>
              </Show>
            </VStack>
          </Show>

          {/* TAB 7: DEDICATED CRAFTING & RESOURCE TRACKER */}
          <Show when={tab() === "tracker"}>
            <HStack grow={1} spacing={16} align="stretch">
              <VStack width={307} spacing={8}>
                <HStack align="center" justify="between" height={32}>
                  <Text role="title" color="#362010">{`我的清单  ${trackedGoals().length} 项`}</Text>
                  <BookButton label="添加物品" active={true} onPress={() => switchTab("items")} />
                </HStack>
                <Scroll grow={1} height="fill">
                  <VStack spacing={8} padding={[0, 6, 0, 0]}>
                    <For each={trackedGoals()}>
                      {(goal) => {
                        const selected = () => viewedGoal() === goal;
                        const amount = goalQuantity(goal);
                        let draft = "";
                        const submit = () => {
                          if (/^[1-9][0-9]{0,3}$/.test(draft)) changeQuantity(goal, Number(draft));
                          setEditingQuantity("");
                        };
                        return (
                          <HStack height={82} align="stretch" background={selected() ? "#fffaf0" : "#f8ebcf"}
                            borderColor={selected() ? "#996232" : "#c7aa79"} borderWidth={1}>
                            <VStack width={4} background={goal.active ? "#30684e" : selected() ? "#a36617" : "#e4cfaa"} />
                            <VStack grow={1} padding={[7, 9, 7, 9]} spacing={6}>
                              <HStack spacing={8} align="center" height={36} pressedBackground="#ebd6ae"
                                onPress={() => { sfxClick(); setViewedGoalId(goal.id); }}>
                                <SpriteSlot itemType={goal.itemType} size={32} />
                                <VStack grow={1} spacing={2}>
                                  <Text role="strong" color="#362010" lines={1}>{goal.name}</Text>
                                  <Text role="caption" color="#79512c" lines={1}>{goalProgress(goal)}</Text>
                                </VStack>
                                <Show when={goal.active}>
                                  <Text role="strong" color="#235e45">追踪中</Text>
                                </Show>
                              </HStack>
                              <HStack height={24} align="center" spacing={5}>
                                <Show when={editingQuantity() === goal.id} fallback={
                                  <HStack align="center" spacing={2}>
                                    <HStack part="button" width={24} height={24} align="center" justify="center"
                                      background="#f6e6c6" onPress={() => changeQuantity(goal, amount - 1)}>
                                      <Text color="#623c1e">−</Text>
                                    </HStack>
                                    <HStack part="well" width={52} height={24} align="center" justify="center"
                                      background="#fffaf0" onPress={() => { draft = ""; setEditingQuantity(goal.id); }}>
                                      <Text role="strong" color="#412811">{String(amount)}</Text>
                                    </HStack>
                                    <HStack part="button" width={24} height={24} align="center" justify="center"
                                      background="#f6e6c6" onPress={() => changeQuantity(goal, amount + 1)}>
                                      <Text color="#623c1e">+</Text>
                                    </HStack>
                                  </HStack>
                                }>
                                  <VStack width={72} height={24} justify="center" part="well" background="#fffaf0">
                                    <TextEditor ui={ui} singleLine maxLength={4} placeholder="输入数量"
                                      handle={(editor) => editor.focus()} onChange={(snap) => { draft = snap.text; }}
                                      onSubmit={submit} />
                                  </VStack>
                                  <BookButton label="确定" active={false} onPress={submit} />
                                </Show>
                                <VStack grow={1} />
                                <BookButton label={goal.active ? "取消追踪" : "追踪"} active={false}
                                  onPress={() => toggleActiveGoal(goal)} />
                                <BookButton label="移除" active onPress={() => removeTrackedGoal(goal.id)} />
                              </HStack>
                            </VStack>
                          </HStack>
                        );
                      }}
                    </For>
                  </VStack>
                </Scroll>
                <HStack align="center" justify="between">
                  <Text role="caption" color="#775333">点击数字可直接输入数量</Text>
                  <Show when={trackedGoals().length > 0}>
                    <BookButton label="清空清单" active={false} onPress={clearTrackedGoals} />
                  </Show>
                </HStack>
              </VStack>

              <Show when={viewedGoal()} keyed fallback={
                <VStack part="card" grow={1} align="center" justify="center" spacing={12} background="#fffaf0">
                  <Text role="title" color="#503119">清单还是空的</Text>
                  <Text color="#78512e">在物品详情中点击「加入清单」，查看材料进度或采集位置。</Text>
                </VStack>
              }>
                {(goal) => {
                  const ore = createMemo(() => findOreByItemName(goal.name));
                  const direct = isDirectGoal(goal);
                  const [preview, setPreview] = createSignal<[number, number, number]>([1, 0.5, 0.5]);
                  return (
                    <VStack part="card" width={604} padding={16} spacing={12} background="#fffaf0">
                      <HStack align="center" spacing={6}>
                        <Text grow={1} role="title" color="#362010" lines={1}>{goal.name}</Text>
                        <Text role="caption" color="#794c28">{`目标数量  ${goalQuantity(goal)}`}</Text>
                        <BookButton label="物品详情" active={false} onPress={() => navigateItem(goal.id)} />
                      </HStack>
                      <VStack height={1} background="#c8a978" />
                      <Show when={direct} fallback={
                        <VStack grow={1} spacing={8}>
                          <HStack align="center" justify="between">
                            <Text role="strong" color="#75471f">所需材料</Text>
                            <Show when={ore()}>
                              {(o) => <BookButton label="查看矿区" active={true} onPress={() => jumpToOreDivination(o().id)} />}
                            </Show>
                          </HStack>
                          <Scroll grow={1} height="fill">
                            <VStack spacing={4} padding={[0, 8, 8, 0]}>
                              <For each={goal.materials}>
                                {(m) => {
                                  const have = () => stock() ? stock()![m.itemType] ?? 0 : undefined;
                                  const done = () => (have() ?? 0) >= m.count;
                                  return (
                                    <HStack height={40} align="center" spacing={10} padding={[0, 8, 0, 8]}
                                      background={done() ? "#e6f1df" : "#f7edd7"}>
                                      <HStack grow={1} align="center" spacing={10} pressedBackground="#ebd6ae"
                                        onPress={() => m.id && navigateItem(m.id)}>
                                        <SpriteSlot itemType={m.itemType} size={26} />
                                        <Text grow={1} color="#362010" lines={1}>{m.name}</Text>
                                        <Text role="caption" color={done() ? "#285c3e" : "#8c421a"} lines={1}>
                                          {have() === undefined ? `需要 ${m.count}` : `${have()} / ${m.count}`}
                                        </Text>
                                      </HStack>
                                      <Show when={!done() && findOreByItemName(m.name)}>
                                        {(o) => <BookButton label="占卜" active={false} onPress={() => jumpToOreDivination(o().id)} />}
                                      </Show>
                                    </HStack>
                                  );
                                }}
                              </For>
                            </VStack>
                          </Scroll>
                        </VStack>
                      }>
                        <Show when={ore()} fallback={
                          <VStack spacing={10}>
                            <Text role="strong" color="#75471f">采集进度</Text>
                            <Text color="#362010">{goalProgress(goal)}</Text>
                            <Text color="#79512c">当前地图没有可定位的点位，可在物品详情中查看获取方式。</Text>
                          </VStack>
                        }>
                          {(o) => (
                            <VStack spacing={10}>
                              <HStack align="center" spacing={8}>
                                <Text role="strong" color="#75471f">采集地图</Text>
                                <Text grow={1} role="caption" color="#78512e" lines={1}>{oreSummary().playerCoord}</Text>
                                <BookButton label="复位" active={false} onPress={() => setPreview([1, 0.5, 0.5])} />
                                <BookButton label="地脉占卜" active={true} onPress={() => {
                                  setMapView(preview()[0], preview()[1], preview()[2]);
                                  jumpToOreDivination(o().id);
                                }} />
                              </HStack>
                              <OreHeatmapCanvas
                                oreId={o().id} rev={oreRev()} width={568} height={284}
                                zoom={preview()[0]} centerX={preview()[1]} centerY={preview()[2]}
                                onViewChange={(zoom, x, y) => setPreview([zoom, x, y])}
                              />
                              <HStack align="center" justify="between">
                                <Text role="strong" color="#75471f">{o().isPointTreasure ? "附近点位" : "推荐矿区"}</Text>
                                <Text role="caption" color="#79512c">点击位置放大地图</Text>
                              </HStack>
                              <For each={o().topZones}>
                                {(zone, i) => (
                                  <HStack height={40} align="center" spacing={10} padding={[0, 10, 0, 6]}
                                    background="#f5e8cc" pressedBackground="#e8cf9c"
                                    onPress={() => {
                                      sfxClick();
                                      setPreview([4, zone.normX, zone.normY]);
                                    }}>
                                    <OrePin rank={i() + 1} />
                                    <Text role="strong" color="#81371e">{zone.dirLabel}</Text>
                                    <Text grow={1} color="#362010" lines={1}>{zone.distLabel}</Text>
                                    <Text role="caption" color="#79512c" lines={1}>{zone.biomeLabel}</Text>
                                    <Text role="strong" color="#563419" lines={1}>{zone.coordLabel || zone.depthLabel}</Text>
                                  </HStack>
                                )}
                              </For>
                            </VStack>
                          )}
                        </Show>
                      </Show>
                    </VStack>
                  );
                }}
              </Show>
            </HStack>
          </Show>

          {/* TAB 8: GAME EVENTS */}
          <Show when={tab() === "events"}>
            <Scroll grow={1}>
              <VStack spacing={6} padding={[4, 8, 12, 8]}>
                <VStack
                  padding={[10, 12, 10, 12]}
                  spacing={4}
                  background="#fffaf0"
                  borderColor="#8f673c"
                  borderWidth={2}
                >
                  <Text role="strong" color="#362010">
                    ◆ 模组实时事件记录
                  </Text>
                  <Text role="caption" color="#6e4c2e">
                    在游戏内鼠标悬停任意物品按 K 即可实时推送并自动跳转查看合成树。
                  </Text>
                </VStack>

                <Show
                  when={eventLog().length > 0}
                  fallback={
                    <VStack
                      padding={[14, 14, 14, 14]}
                      background="#faf0d7"
                      borderColor="#c7ae82"
                      borderWidth={1}
                    >
                      <Text role="caption" color="#7d5b3b">
                        暂无事件记录 —— 在游戏内对任意物品按下 K 键试试！
                      </Text>
                    </VStack>
                  }
                >
                  <For each={eventLog()}>
                    {(ev) => (
                      <HStack
                        padding={[6, 10, 6, 10]}
                        spacing={8}
                        align="center"
                        justify="between"
                        background="#fffaf0"
                        borderColor="#8f673c"
                        borderWidth={1}
                        onPress={() => ev.itemName && navigateByName(ev.itemName)}
                      >
                        <HStack spacing={6} align="center">
                          <HStack
                            padding={[1, 6, 1, 6]}
                            background="#643ca3"
                            borderColor="#3a1d66"
                            borderWidth={1}
                          >
                            <Text role="caption" color="#faf5ff" lines={1}>
                              {ev.time}
                            </Text>
                          </HStack>
                          <Text color="#362010">{ev.label}</Text>
                        </HStack>
                        <Show when={ev.itemName}>
                          <Text role="caption" color="#8c4e0e" lines={1}>
                            查看 →
                          </Text>
                        </Show>
                      </HStack>
                    )}
                  </For>
                </Show>
              </VStack>
            </Scroll>
          </Show>
        </VStack>
      </VStack>
      <Show when={filterPanel()} keyed>
        {(panel) => {
          const options = panel === "来源"
            ? [{ label: "全部", active: () => modsMask() === ALL_MODS, select: () => changeFilters(() => setModsMask(ALL_MODS)) },
              ...MOD_FILTERS.map((m) => ({
                label: m.label,
                active: () => modsMask() !== ALL_MODS && (modsMask() & m.bit) !== 0,
                select: () => toggleModBit(m.bit),
              }))]
            : panel === "分类"
              ? CAT_OPTIONS.map((c) => ({ label: c.label, active: () => category() === c.id, select: () => changeFilters(() => setCategory(c.id)) }))
              : CLASS_FILTER_OPTIONS.map((c) => ({ label: c.label, active: () => classFilter() === c.id, select: () => changeFilters(() => setClassFilter(c.id)) }));
          return (
            <ZStack width={1080} height={760}>
              <VStack width={1080} height={760} onPress={dismissOrSwitch} />
              <VStack padding={[menuTop, 1080 - filterLeft(panel) - menuWidth - 2, 0, filterLeft(panel)]}>
                <VStack background="#714628" padding={[0, 2, 3, 0]}>
                  <VStack width={menuWidth} background="#fff3d9" borderColor="#57331b" borderWidth={2} padding={4} spacing={2}>
                    <Show when={panel === "来源"}>
                      <HStack height={24} align="center" justify="between" padding={[0, 7, 0, 7]}>
                        <Text role="caption" color="#815932">可多选</Text>
                        <HStack height={24} align="center" onPress={() => setFilterPanel(null)}>
                          <Text role="strong" color="#8b2323">完成</Text>
                        </HStack>
                      </HStack>
                    </Show>
                    <For each={options}>
                      {(option, index) => (
                        <HStack height={28} align="center" spacing={9} padding={[0, 10, 0, 10]}
                          background={option.active() ? "#8b2323" : hoveredOption() === index() ? "#efd39b" : "#fff3d9"}
                          pressedBackground="#ceaa70"
                          onPress={() => {
                            option.select();
                            if (panel !== "来源") setFilterPanel(null);
                          }}>
                          <VStack width={9} height={9} borderWidth={1} borderColor={option.active() ? "#ffdf99" : "#bc9962"}
                            background={option.active() ? "#ffdf99" : "#fff9ea"} />
                          <Text role="strong" color={option.active() ? "#fffaf0" : "#442817"}>{option.label}</Text>
                        </HStack>
                      )}
                    </For>
                  </VStack>
                </VStack>
              </VStack>
            </ZStack>
          );
        }}
      </Show>
    </ZStack>
  );
}
