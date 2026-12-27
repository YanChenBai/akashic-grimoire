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
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import {
  ALL_BOSSES,
  BOSS_STAGES,
  findItemIdByName,
  findItemTypeByName,
  getItemDetail,
  getOreScanSummary,
  MOD_GUIDES,
  playClick,
  playVictory,
  pollGameEvent,
  reloadOreScan,
  requestOreScan,
  searchItems,
  updatePlayerPos,
  type BossEntry,
  type ItemDetail,
  type MaterialTotal,
  type OreScanSummary,
  type OreSummaryItem,
  type SearchHit,
  type TreeNode,
} from "./bridge.ts";
import { BezierConnector } from "./bezier.tsx";
import { AssetBackdrop, BossSlot, OreHeatmapCanvas, pumpSpriteLoads, SpriteSlot } from "./sprite.tsx";

type TabId = "items" | "bosses" | "guides" | "ores" | "events";
type CatId = "all" | "weapon" | "accessory" | "tool" | "material";

const ORE_DIRECTIONS: Record<string, string> = {
  左上方: "↖", 正上方: "↑", 右上方: "↗",
  正左方: "←", 就在附近: "◆", 正右方: "→",
  左下方: "↙", 正下方: "↓", 右下方: "↘",
};

const INITIAL_BATCH = 28;
const BATCH_STEP = 44;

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

const MOD_FILTERS: readonly { bit: number; key: string; label: string }[] = [
  { bit: 1 << 0, key: "vanilla", label: "原版" },
  { bit: 1 << 1, key: "calamity", label: "灾厄" },
  { bit: 1 << 2, key: "thorium", label: "瑟银" },
  { bit: 1 << 3, key: "magicstorage", label: "魔储" },
  { bit: 1 << 4, key: "other", label: "辅助" },
];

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
  count: number;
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
      count: n.count,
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

export default function App() {
  const ui = useUI();
  const [tab, setTab] = createSignal<TabId>("items");
  const [debouncedQuery, setDebouncedQuery] = createSignal("");
  const [modsMask, setModsMask] = createSignal(0b11111);
  const [category, setCategory] = createSignal<CatId>("all");
  const [loadedLimit, setLoadedLimit] = createSignal(INITIAL_BATCH);
  const [soundOn, setSoundOn] = createSignal(true);

  let pendingQuery = "";
  let queryDirtyFrames = 0;
  let prefetchedMods = false;
  let scanTimeoutFrames = 0;

  const sfxClick = () => playClick(soundOn());
  const sfxVictory = () => playVictory(soundOn());

  const initialId = findItemIdByName("天顶剑") || findItemIdByName("永夜刃") || "Vanilla:Zenith";
  const [selectedId, setSelectedId] = createSignal<string>(initialId);
  const [history, setHistory] = createSignal<string[]>([initialId]);
  const [histIdx, setHistIdx] = createSignal(0);

  const [showMaterials, setShowMaterials] = createSignal(true);
  const [expandedNodes, setExpandedNodes] = createSignal<Record<string, boolean>>({});
  const [defeated, setDefeated] = createSignal<Record<string, boolean>>({});
  const [openBossId, setOpenBossId] = createSignal<string | null>(null);
  const [guideId, setGuideId] = createSignal<string>(MOD_GUIDES[0]!.id);
  const [eventLog, setEventLog] = createSignal<EventRecord[]>([]);
  const [oreRev, setOreRev] = createSignal(0);
  const [selectedOreId, setSelectedOreId] = createSignal<string>("");
  const [oreModFilter, setOreModFilter] = createSignal<string>("all");
  const [scanningOre, setScanningOre] = createSignal(false);

  const oreSummary = createMemo<OreScanSummary>(() => {
    void oreRev();
    return getOreScanSummary();
  });
  const filteredOres = createMemo<OreSummaryItem[]>(() => {
    const f = oreModFilter();
    const list = oreSummary().ores;
    return f === "all" ? list : list.filter((o) => o.modKey === f);
  });
  const activeOre = createMemo<OreSummaryItem | null>(() => {
    const list = filteredOres();
    if (list.length === 0) return oreSummary().ores[0] ?? null;
    const id = selectedOreId();
    return list.find((o) => o.id === id) ?? list[0]!;
  });

  const triggerOreScan = () => {
    sfxClick();
    setScanningOre(true);
    scanTimeoutFrames = 180;
    requestOreScan();
  };

  const totalCatalogCount = searchItems("", 0b11111, "all", 0, 1).total;

  let detailScroll: ScrollHandle | undefined;
  let itemFeed: FeedHandle | undefined;

  const navigateItem = (id: string) => {
    if (!id) return;
    sfxClick();
    batch(() => {
      setTab("items");
      setSelectedId(id);
      setExpandedNodes({});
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
    // Drain frame-budgeted sprite uploads smoothly (max 8 PNGs / 16ms tick)
    pumpSpriteLoads();

    // Once after initial paint, prefetch CJK glyphs for top items across all 5 mods
    // so clicking 原版/灾厄/瑟银/魔储/辅助 never stalls on a font atlas rebuild.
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
        rt.prefetch(names, true);
      }
    }

    // 6-frame (~100ms) text search debounce so rapid typing never stalls
    if (queryDirtyFrames > 0) {
      queryDirtyFrames--;
      if (queryDirtyFrames === 0 && debouncedQuery() !== pendingQuery) {
        batch(() => {
          setDebouncedQuery(pendingQuery);
          setLoadedLimit(INITIAL_BATCH);
        });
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
    if (ev?.type === "lookup" && ev.target?.name) {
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
    searchItems(debouncedQuery(), modsMask(), category(), 0, loadedLimit()),
  );
  const itemPairs = createMemo<IndexedPair<SearchHit>[]>(() =>
    chunkIndexedPairs(searchResult().items),
  );
  const loadMore = () => {
    const total = searchResult().total;
    if (loadedLimit() < total) {
      setLoadedLimit((n) => Math.min(total, n + BATCH_STEP));
    }
  };

  const detail = createMemo<ItemDetail | null>(() => getItemDetail(selectedId()));
  const matchedOreForDetail = createMemo<OreSummaryItem | null>(() => {
    const d = detail();
    if (!d) return null;
    const list = oreSummary().ores;
    if (list.length === 0) return null;
    const exact = list.find((o) => o.itemName === d.name || o.name === d.name);
    if (exact) return exact;
    if (d.name.endsWith("锭")) {
      const oreAlias = `${d.name.slice(0, -1)}矿`;
      return list.find((o) => o.itemName === oreAlias || o.name === oreAlias) ?? null;
    }
    return null;
  });

  const jumpToOreDivination = (oreId: string) => {
    sfxClick();
    batch(() => {
      setOreModFilter("all");
      setSelectedOreId(oreId);
      setTab("ores");
    });
  };
  const materialTriples = createMemo<[MaterialTotal, MaterialTotal | null, MaterialTotal | null][]>(
    () => {
      const d = detail();
      return d ? chunkTriples(d.totalMaterials) : [];
    },
  );
  const usedInTriples = createMemo<[SearchHit, SearchHit | null, SearchHit | null][]>(() => {
    const d = detail();
    return d ? chunkTriples(d.usedIn) : [];
  });
  const flatBranches = createMemo(() => {
    const d = detail();
    return d ? flattenTree(d.tree, expandedNodes()) : [];
  });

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

  const toggleModBit = (bit: number) => {
    sfxClick();
    batch(() => {
      setLoadedLimit(INITIAL_BATCH);
      setModsMask((m) => {
        const next = m ^ bit;
        return next === 0 ? bit : next;
      });
    });
    itemFeed?.toKey("0", "start");
  };

  const toggleBranch = (key: string) => {
    sfxClick();
    setExpandedNodes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const switchTab = (next: TabId) => {
    if (tab() === next) return;
    sfxClick();
    setTab(next);
    if (next === "ores" && !oreSummary().available && !scanningOre()) {
      setScanningOre(true);
      requestOreScan();
    }
  };

  return (
    <ZStack width={1080} height={760}>
      {/* Layer 1: Book Leather Cover + Brass Corners (back) */}
      <AssetBackdrop name="book-cover.png" width={1080} height={744} offsetY={16} />

      {/* Layer 2: Bookmark Tabs sandwiched IN FRONT OF the leather cover and BEHIND the parchment paper! */}
      <HStack
        anchor="top"
        width={1080}
        height={56}
        padding={[0, 78, 0, 76]}
        align="end"
        justify="between"
      >
        <HStack spacing={4} align="end">
          <VStack padding={[2, 2, 0, 2]} background="#3a2312">
            <HStack
              padding={tab() === "items" ? [7, 14, 19, 14] : [5, 12, 16, 12]}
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
              padding={tab() === "bosses" ? [7, 14, 19, 14] : [5, 12, 16, 12]}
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
              padding={tab() === "guides" ? [7, 14, 19, 14] : [5, 12, 16, 12]}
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
              padding={tab() === "ores" ? [7, 14, 19, 14] : [5, 12, 16, 12]}
              background={tab() === "ores" ? "#f2e2be" : "#a36617"}
              pressedBackground="#d8c39b"
              onPress={() => switchTab("ores")}
            >
              <Text
                role={tab() === "ores" ? "strong" : "caption"}
                color={tab() === "ores" ? "#362010" : "#fffaf0"}
                lines={1}
              >
                矿脉占卜
              </Text>
            </HStack>
          </VStack>

          <VStack padding={[2, 2, 0, 2]} background="#3a2312">
            <HStack
              padding={tab() === "events" ? [7, 14, 19, 14] : [5, 12, 16, 12]}
              background={tab() === "events" ? "#f2e2be" : "#643ca3"}
              pressedBackground="#d8c39b"
              onPress={() => switchTab("events")}
            >
              <Text
                role={tab() === "events" ? "strong" : "caption"}
                color={tab() === "events" ? "#362010" : "#faf5ff"}
                lines={1}
              >
                {`游戏事件 (${eventLog().length})`}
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

      {/* Layer 3: Transparent-Exterior Cream Parchment Sheet overlapping the bottom of the bookmarks! */}
      <AssetBackdrop name="book-paper.png" width={1080} height={744} offsetY={16} />

      {/* Layer 4: Safe-Area Parchment Content */}
      <VStack width={1080} height={760} padding={[56, 76, 62, 77]} spacing={10}>
        {/* Unified Single-Row Search + Mod + Category Filter Bar (Items Tab Only) */}
        <Show when={tab() === "items"}>
          <HStack height={28} spacing={5} align="stretch">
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
                placeholder="搜中文 / 英文 / 拼音简写 (如 tdj / ccxh)..."
                onChange={(snap) => {
                  pendingQuery = snap.text;
                  queryDirtyFrames = 6;
                }}
              />
            </VStack>

            <For each={MOD_FILTERS}>
              {(m) => {
                const st = MOD_STYLE[m.key]!;
                const on = () => (modsMask() & m.bit) !== 0;
                return (
                  <HStack
                    part="button"
                    variant={on() ? "filled" : undefined}
                    height={28}
                    padding={[0, 8, 0, 8]}
                    align="center"
                    justify="center"
                    background={on() ? st.solidBg : "#f5e6c8"}
                    pressedBackground="#e6cf9f"
                    onPress={() => toggleModBit(m.bit)}
                  >
                    <Text role="caption" color={on() ? st.solidInk : "#5c4026"} lines={1}>
                      {m.label}
                    </Text>
                  </HStack>
                );
              }}
            </For>

            <For each={CAT_OPTIONS}>
              {(c) => (
                <HStack
                  part="button"
                  variant={category() === c.id ? "filled" : undefined}
                  height={28}
                  padding={[0, 8, 0, 8]}
                  align="center"
                  justify="center"
                  background={category() === c.id ? "#8b2323" : "#f5e6c8"}
                  pressedBackground="#e6cf9f"
                  onPress={() => {
                    sfxClick();
                    batch(() => {
                      setCategory(c.id);
                      setLoadedLimit(INITIAL_BATCH);
                    });
                    itemFeed?.toKey("0", "start");
                  }}
                >
                  <Text role="caption" color={category() === c.id ? "#fff8eb" : "#3a2312"} lines={1}>
                    {c.label}
                  </Text>
                </HStack>
              )}
            </For>
          </HStack>
        </Show>

          {/* TAB 1: ITEM ENCYCLOPEDIA (2-Col Left Grid + 3-Col Materials Right) */}
          <Show when={tab() === "items"}>
            <HStack grow={1} spacing={12} align="stretch">
              {/* Left Column: Recycled Virtual Infinite-Scroll 2-Column Item Grid (Zero remount on filter!) */}
              <VStack width={412}>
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

                        {/* 3-Column Total Base Materials Card */}
                        <Show when={d().totalMaterials.length > 0}>
                          <VStack
                            part="card"
                            padding={[8, 10, 8, 10]}
                            spacing={7}
                            background="#fffaf0"
                          >
                            <HStack spacing={6} align="center" justify="between">
                              <HStack spacing={6} align="center">
                                <Text role="strong" color="#1f5c3e">
                                  ◆ 原材料总计（含子分支）
                                </Text>
                                <HStack
                                  padding={[1, 6, 1, 6]}
                                  background="#e6f4ea"
                                  borderColor="#2f6e49"
                                  borderWidth={1}
                                >
                                  <Text role="caption" color="#1f5938" lines={1}>
                                    {`共 ${d().totalMaterials.length} 种`}
                                  </Text>
                                </HStack>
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
                                  {([c1, c2, c3]) => (
                                    <HStack spacing={4}>
                                      <HStack
                                        part="button"
                                        grow={1}
                                        padding={[3, 5, 3, 4]}
                                        spacing={4}
                                        align="center"
                                        justify="between"
                                        background="#f7ebd2"
                                        pressedBackground="#e6cf9f"
                                        onPress={() => c1.id && navigateItem(c1.id)}
                                      >
                                        <HStack spacing={4} align="center" grow={1}>
                                          <SpriteSlot itemType={c1.itemType} size={20} />
                                          <Text role="caption" color="#362010" lines={1}>
                                            {c1.name}
                                          </Text>
                                        </HStack>
                                        <Text role="caption" color="#7c4a0c" lines={1}>
                                          {`×${c1.count}`}
                                        </Text>
                                      </HStack>

                                      <Show when={c2} fallback={<VStack grow={1} />}>
                                        {(m) => (
                                          <HStack
                                            part="button"
                                            grow={1}
                                            padding={[3, 5, 3, 4]}
                                            spacing={4}
                                            align="center"
                                            justify="between"
                                            background="#f7ebd2"
                                            pressedBackground="#e6cf9f"
                                            onPress={() => m().id && navigateItem(m().id!)}
                                          >
                                            <HStack spacing={4} align="center" grow={1}>
                                              <SpriteSlot itemType={m().itemType} size={20} />
                                              <Text role="caption" color="#362010" lines={1}>
                                                {m().name}
                                              </Text>
                                            </HStack>
                                            <Text role="caption" color="#7c4a0c" lines={1}>
                                              {`×${m().count}`}
                                            </Text>
                                          </HStack>
                                        )}
                                      </Show>

                                      <Show when={c3} fallback={<VStack grow={1} />}>
                                        {(m) => (
                                          <HStack
                                            part="button"
                                            grow={1}
                                            padding={[3, 5, 3, 4]}
                                            spacing={4}
                                            align="center"
                                            justify="between"
                                            background="#f7ebd2"
                                            pressedBackground="#e6cf9f"
                                            onPress={() => m().id && navigateItem(m().id!)}
                                          >
                                            <HStack spacing={4} align="center" grow={1}>
                                              <SpriteSlot itemType={m().itemType} size={20} />
                                              <Text role="caption" color="#362010" lines={1}>
                                                {m().name}
                                              </Text>
                                            </HStack>
                                            <Text role="caption" color="#7c4a0c" lines={1}>
                                              {`×${m().count}`}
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
                                    {/* Ancestor vertical continuation lines */}
                                    <For each={node.ancestorLines}>
                                      {(hasLine) => (
                                        <VStack width={24} align="center">
                                          <Show when={hasLine}>
                                            <VStack width={1} grow={1} background="#a68557" />
                                          </Show>
                                        </VStack>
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
                                        <Show when={node.count > 1}>
                                          <HStack
                                            padding={[1, 6, 1, 6]}
                                            background="#f5e7cb"
                                            borderColor="#b89764"
                                            borderWidth={1}
                                          >
                                            <Text role="caption" color="#7c4a0c" lines={1}>
                                              {`×${node.count}`}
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

                        {/* Reverse Used-In Upgrades (3-Column Pixel Chip Grid matching Web) */}
                        <Show when={d().usedIn.length > 0}>
                          <VStack
                            padding={[8, 10, 8, 10]}
                            spacing={6}
                            background="#fffaf0"
                            borderColor="#8f673c"
                            borderWidth={2}
                          >
                            <Text role="strong" color="#16557a">
                              ◆ 可继续合成为（后续升级路线）
                            </Text>
                            <VStack spacing={5}>
                              <For each={usedInTriples()}>
                                {([u1, u2, u3]) => (
                                  <HStack spacing={5}>
                                    <HStack
                                      grow={1}
                                      padding={[4, 6, 4, 5]}
                                      spacing={5}
                                      align="center"
                                      justify="between"
                                      background="#f7ebd2"
                                      pressedBackground="#e6cf9f"
                                      borderColor="#7c5630"
                                      borderWidth={2}
                                      onPress={() => navigateItem(u1.id)}
                                    >
                                      <HStack spacing={5} align="center" grow={1}>
                                        <SpriteSlot itemType={u1.itemType} size={22} />
                                        <Text role="caption" color="#362010" lines={1}>
                                          {u1.name}
                                        </Text>
                                      </HStack>
                                      <Text role="caption" color="#8c6438" lines={1}>
                                        →
                                      </Text>
                                    </HStack>

                                    <Show when={u2} fallback={<VStack grow={1} />}>
                                      {(next) => (
                                        <HStack
                                          grow={1}
                                          padding={[4, 6, 4, 5]}
                                          spacing={5}
                                          align="center"
                                          justify="between"
                                          background="#f7ebd2"
                                          pressedBackground="#e6cf9f"
                                          borderColor="#7c5630"
                                          borderWidth={2}
                                          onPress={() => navigateItem(next().id)}
                                        >
                                          <HStack spacing={5} align="center" grow={1}>
                                            <SpriteSlot itemType={next().itemType} size={22} />
                                            <Text role="caption" color="#362010" lines={1}>
                                              {next().name}
                                            </Text>
                                          </HStack>
                                          <Text role="caption" color="#8c6438" lines={1}>
                                            →
                                          </Text>
                                        </HStack>
                                      )}
                                    </Show>

                                    <Show when={u3} fallback={<VStack grow={1} />}>
                                      {(next) => (
                                        <HStack
                                          grow={1}
                                          padding={[4, 6, 4, 5]}
                                          spacing={5}
                                          align="center"
                                          justify="between"
                                          background="#f7ebd2"
                                          pressedBackground="#e6cf9f"
                                          borderColor="#7c5630"
                                          borderWidth={2}
                                          onPress={() => navigateItem(next().id)}
                                        >
                                          <HStack spacing={5} align="center" grow={1}>
                                            <SpriteSlot itemType={next().itemType} size={22} />
                                            <Text role="caption" color="#362010" lines={1}>
                                              {next().name}
                                            </Text>
                                          </HStack>
                                          <Text role="caption" color="#8c6438" lines={1}>
                                            →
                                          </Text>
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
                            ? 476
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
                          padding={[2, 7, 2, 7]}
                          background="#f5e6c8"
                          pressedBackground="#e6cf9f"
                          onPress={() => setOpenBossId(null)}
                        >
                          <Text role="caption" color="#362010" lines={1}>
                            ×
                          </Text>
                        </HStack>
                      </HStack>

                      <Scroll grow={1} height="fill">
                        <VStack spacing={8} padding={[0, 4, 8, 0]}>
                      {/* Stamp Defeated Action Button */}
                      <HStack spacing={8} align="center">
                        <HStack
                          part="button"
                          variant={isDone() ? undefined : "filled"}
                          padding={[5, 12, 5, 12]}
                          background={isDone() ? "#f5e6c8" : "#9e2a2b"}
                          pressedBackground="#e6cf9f"
                          onPress={() => {
                            const nextDone = !defeated()[b.id];
                            setDefeated((prev) => ({ ...prev, [b.id]: nextDone }));
                            if (nextDone) sfxVictory();
                            else sfxClick();
                          }}
                        >
                          <Text role="caption" color={isDone() ? "#3a2312" : "#fff8eb"} lines={1}>
                            {isDone() ? "撤销讨伐印章" : "盖章击败"}
                          </Text>
                        </HStack>
                      </HStack>

                      <Show when={b.desc}>
                        <Text role="caption" color="#4a3019">
                          {b.desc!}
                        </Text>
                      </Show>

                      <VStack height={1} background="#d4bc92" />

                      <VStack spacing={4}>
                        <Text role="caption" color="#362010">
                          {`召唤方式：${b.summon}`}
                        </Text>
                        <Text role="caption" color="#362010">
                          {`出没地形：${b.biome}`}
                        </Text>
                      </VStack>

                      <Show when={(b.summonItems?.length ?? 0) > 0}>
                        <VStack height={1} background="#d4bc92" />
                        <VStack spacing={6}>
                          <Text role="strong" color="#8c4e0e">
                            召唤物品与合成配方
                          </Text>
                          <For each={b.summonItems ?? []}>
                            {(sName) => {
                              const sId = () => findItemIdByName(sName);
                              const sDetail = () => (sId() ? getItemDetail(sId()) : null);
                              const sType = () => sDetail()?.itemType ?? findItemTypeByName(sName);
                              return (
                                <VStack
                                  padding={[6, 8, 6, 8]}
                                  spacing={5}
                                  background="#fff9eb"
                                  borderColor="#b89764"
                                  borderWidth={1}
                                >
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
                                      <SpriteSlot itemType={sType()} size={20} />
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
                                      <Show when={sDetail()?.station}>
                                        <HStack spacing={4} align="center">
                                          <Text role="caption" color="#6e4c2e" lines={1}>
                                            制作站：
                                          </Text>
                                          <HStack
                                            padding={[1, 5, 1, 5]}
                                            background="#f5e7cb"
                                            borderColor="#b89764"
                                            borderWidth={1}
                                          >
                                            <Text role="caption" color="#7c4a0c" lines={1}>
                                              {sDetail()!.station!}
                                            </Text>
                                          </HStack>
                                        </HStack>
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
                                                background="#faf0d7"
                                                pressedBackground="#e6cf9f"
                                                borderColor="#c9ad7e"
                                                borderWidth={1}
                                                onPress={() =>
                                                  i1.id
                                                    ? navigateItem(i1.id)
                                                    : navigateByName(i1.name)
                                                }
                                              >
                                                <HStack spacing={4} align="center" grow={1}>
                                                  <SpriteSlot itemType={i1.itemType} size={16} />
                                                  <Text role="caption" color="#362010" lines={1}>
                                                    {i1.name}
                                                  </Text>
                                                </HStack>
                                                <Text role="caption" color="#8c4e0e" lines={1}>
                                                  {`×${i1.count}`}
                                                </Text>
                                              </HStack>

                                              <Show when={i2} fallback={<VStack grow={1} />}>
                                                {(ing2) => (
                                                  <HStack
                                                    grow={1}
                                                    padding={[2, 5, 2, 4]}
                                                    spacing={4}
                                                    align="center"
                                                    justify="between"
                                                    background="#faf0d7"
                                                    pressedBackground="#e6cf9f"
                                                    borderColor="#c9ad7e"
                                                    borderWidth={1}
                                                    onPress={() =>
                                                      ing2().id
                                                        ? navigateItem(ing2().id!)
                                                        : navigateByName(ing2().name)
                                                    }
                                                  >
                                                    <HStack spacing={4} align="center" grow={1}>
                                                      <SpriteSlot
                                                        itemType={ing2().itemType}
                                                        size={16}
                                                      />
                                                      <Text role="caption" color="#362010" lines={1}>
                                                        {ing2().name}
                                                      </Text>
                                                    </HStack>
                                                    <Text role="caption" color="#8c4e0e" lines={1}>
                                                      {`×${ing2().count}`}
                                                    </Text>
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

                      <VStack height={1} background="#d4bc92" />

                      <VStack spacing={5}>
                        <Text role="strong" color="#5a391c">
                          核心掉落（点击查合成）
                        </Text>
                        <VStack spacing={5}>
                          <For each={chunkPairs(b.drops)}>
                            {([d1, d2]) => (
                              <HStack spacing={5}>
                                <HStack
                                  part="button"
                                  grow={1}
                                  padding={[3, 7, 3, 5]}
                                  spacing={5}
                                  align="center"
                                  background="#f5e6c8"
                                  pressedBackground="#e6cf9f"
                                  onPress={() => navigateByName(d1)}
                                >
                                  <SpriteSlot itemType={findItemTypeByName(d1)} size={18} />
                                  <Text role="caption" color="#362010" lines={1}>
                                    {d1}
                                  </Text>
                                </HStack>
                                <Show when={d2} fallback={<VStack grow={1} />}>
                                  {(drop2) => (
                                    <HStack
                                      part="button"
                                      grow={1}
                                      padding={[3, 7, 3, 5]}
                                      spacing={5}
                                      align="center"
                                      background="#f5e6c8"
                                      pressedBackground="#e6cf9f"
                                      onPress={() => navigateByName(drop2())}
                                    >
                                      <SpriteSlot itemType={findItemTypeByName(drop2())} size={18} />
                                      <Text role="caption" color="#362010" lines={1}>
                                        {drop2()}
                                      </Text>
                                    </HStack>
                                  )}
                                </Show>
                              </HStack>
                            )}
                          </For>
                        </VStack>
                      </VStack>

                      <Show when={b.tips && b.tips!.length > 0}>
                        <VStack spacing={3}>
                          <Text role="strong" color="#5a391c">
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

          {/* TAB 3: MOD GUIDES (Image 3) */}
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
              {/* Header Bar: World Status + Trigger Whole-World Scan */}
              <HStack
                part="card"
                padding={[7, 12, 7, 12]}
                spacing={10}
                align="center"
                justify="between"
                background="#fffaf0"
              >
                <HStack spacing={8} align="center">
                  <Text role="strong" color="#7c3f0c" lines={1}>
                    ◆ 阿卡西矿脉占卜
                  </Text>
                  <Show
                    when={oreSummary().available}
                    fallback={
                      <Text role="caption" color="#6e4c2e" lines={1}>
                        扫描当前世界生成模糊矿脉云图，为你指引挖矿大致方向
                      </Text>
                    }
                  >
                    <HStack
                      padding={[1, 6, 1, 6]}
                      background="#f5e7cb"
                      borderColor="#9c7446"
                      borderWidth={1}
                    >
                      <Text role="caption" color="#5a391c" lines={1}>
                        {`${oreSummary().worldName} · ${oreSummary().worldSize} · 探明 ${oreSummary().ores.length} 种矿脉`}
                      </Text>
                    </HStack>
                    <Show when={oreSummary().scannedAt}>
                      <Text role="caption" color="#8c6438" lines={1}>
                        {`更新 ${oreSummary().scannedAt}`}
                      </Text>
                    </Show>
                  </Show>
                </HStack>

                <HStack
                  part="button"
                  variant="filled"
                  padding={[4, 12, 4, 12]}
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
                      {scanningOre() ? "正在感应世界地脉矿物分布..." : "尚未扫描当前世界矿脉"}
                    </Text>
                    <Text role="caption" color="#7d5b3b">
                      点击右上角「扫描全图矿脉」，后台约 0.1 秒即可生成原版 + 灾厄 + 瑟银模糊矿脉分布云图。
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
                          <HStack spacing={8} align="center">
                            <SpriteSlot itemType={findItemTypeByName(ore().itemName)} size={22} />
                            <Text role="strong" color="#362010" lines={1}>
                              {`${ore().name} · 地脉生物群系与矿区占卜图`}
                            </Text>
                          </HStack>
                          <HStack
                            part="button"
                            padding={[2, 8, 2, 8]}
                            background="#f5e6c8"
                            pressedBackground="#e6cf9f"
                            onPress={() => navigateByName(ore().itemName)}
                          >
                            <Text role="caption" color="#7c3f0c" lines={1}>
                              查此矿合成 →
                            </Text>
                          </HStack>
                        </HStack>

                        <OreHeatmapCanvas
                          oreId={ore().id}
                          rev={oreRev()}
                          width={655}
                          height={328}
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
                          <Text role="caption" color="#7c3f0c" lines={1}>
                            ★ 你的位置 · ◇ 出生点 · ①②③ 最富集矿区
                          </Text>
                        </HStack>
                      </VStack>

                      {/* 推荐行编号与地图标记对应 */}
                      <VStack
                        part="card"
                        grow={1}
                        padding={[9, 12, 9, 12]}
                        spacing={6}
                        background="#fffaf0"
                      >
                        <HStack justify="between" align="center">
                          <Text role="strong" color="#7c3f0c" lines={1}>
                            ◆ 推荐矿区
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
                              >
                                <HStack
                                  part="button"
                                  variant="filled"
                                  width={28}
                                  height={26}
                                  justify="center"
                                  align="center"
                                  background={idx() === 0 ? "#ac2520" : "#704628"}
                                >
                                  <Text role="title" color="#fff4c6">{["①", "②", "③"][idx()]}</Text>
                                </HStack>
                                <HStack width={90} spacing={7} align="center">
                                  <Text role="title" color="#9e2a2b">{ORE_DIRECTIONS[z.dirLabel] ?? "◆"}</Text>
                                  <Text role="strong" color={idx() === 0 ? "#9e2a2b" : "#362010"}>
                                    {z.dirLabel}
                                  </Text>
                                </HStack>
                                <VStack width={156}>
                                  <Text color="#362010" lines={1}>{z.distLabel}</Text>
                                </VStack>
                                <HStack part="well" padding={[2, 7, 2, 7]} background="#f2dfb4">
                                  <Text role="caption" color="#714119">{z.depthLabel}</Text>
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

          {/* TAB 5: GAME EVENTS */}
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
    </ZStack>
  );
}
