// 全书共用的状态：当前页、筛选、库存、清单、世界进度和地脉摘要。页面只读这里、调用这里的动作。
import { batch, createComputed, createEffect, createMemo, createRoot, createSignal, on } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { nextFrame } from "./frames.ts";
import { onFrame } from "@pocketjs/framework/solid/lifecycle";
import type { ScrollHandle } from "@pocketjs/framework/ui";
import {
  filterPointer,
  findItemIdByName,
  getDroppers,
  getItemDetail,
  getChangingMods,
  getInstalledMods,
  getItemMods,
  getMonster,
  getMonsterMods,
  getOreScanSummary,
  itemRef,
  watchItem,
  unseen,
  loadTrackedGoals,
  monsterNamed,
  oreBlock,
  playClick,
  playDivined,
  playVictory,
  pollGameEvent,
  reloadOreScan,
  readSave,
  requestCraft,
  requestOreScan,
  searchItems,
  searchMonsters,
  setFilterOpen,
  scriptChars,
  setPage,
  SHARED_GOALS,
  topGlyphChars,
  setMapMarks,
  updateOres,
  updatePlayerPos,
  writeSave,
  type ItemDetail,
  type OreSpot,
  type OreSummaryItem,
  type ModKeybind,
  type MonsterKind,
  type TrackedGoal,
  type TrackedMaterial,
  type TrackedPlace,
  type TreeNode,
} from "./bridge.ts";
import { planCraft, type CraftingRules, type Requirement } from "./crafting.ts";
import { type ClassStageId } from "./classes.ts";
import { placeId, placesOf } from "./data/biomes.ts";
import { ALL_BOSSES } from "./data/bosses.ts";
import { type FlowId } from "./data/flows.ts";
import { guidePages } from "./data/guides.ts";
import { npcOf, PYLONS, TOWN_NPCS } from "./data/npcs.ts";
import { prefetchFonts } from "./fonts.ts";
import { linkOf } from "./links.ts";
import { createSearchRows, createTrail } from "./rows.ts";
import { mapCenter, mapZoomLevel } from "./mapGesture.ts";
import type { ModKey, PlayMod } from "./mods.ts";

/** 书签从左到右的顺序，Ctrl+Tab 也按它切换。 */
export const TAB_IDS = ["items", "monsters", "flows", "classes", "guides", "ores", "npcs", "tracker", "events"] as const;
export type TabId = typeof TAB_IDS[number];
export type CatId = "all" | "weapon" | "accessory" | "tool" | "material";
export type ClassFilterId = "all" | "melee" | "ranged" | "mage" | "summoner" | "rogue" | "bard" | "healer";
export type EventKind = "look" | "boss" | "home" | "scan";

export type NavEntry =
  | { tab: "items"; id: string }
  | { tab: "monsters"; id: string }
  | { tab: "flows"; flowId: FlowId; bossId?: string; orePick?: { kind: "ore" | "pick"; name: string } }
  | { tab: "classes"; classId: string; stageId: ClassStageId | null; branch: number }
  | { tab: "guides"; guide: string }
  | { tab: "ores"; mode: OreMode; id: string }
  | { tab: "npcs"; mode: "list" | "pylons"; npcName?: string; pylonId?: string; combo?: number }
  | { tab: "tracker"; goalId: string }
  | { tab: "events"; filter: "all" | EventKind };

export interface EventRecord {
  key: number;
  /** 月/日，旧记录没有 */
  day?: string;
  time: string;
  kind: EventKind;
  /** 物品名、Boss id 或 NPC 名 */
  subject: string;
  count: number;
  /** 这个 Boss 条目里实际打的那个，例如机械三王里的毁灭者 */
  part?: string;
  /** 首次打败时，是这个世界第几个 */
  rank?: number;
}

/** 占卜结束由游戏通知；一直没回应时，20 秒后恢复按钮。 */
const SCAN_TIMEOUT = 1200;
const MAX_EVENTS = 60;
/** 书打开约半秒后再准备别的页面。启动时会先跑几帧，游戏在等，不能放在那里。 */
const WARM_AT = 30;
/** 追踪清单里选中的是地点，不是物品 */
export const PLACE_GOAL = "@place";
export type OreMode = "ores" | "structures" | "biomes";
/** 地脉地图的窗口大小 */
export const ORE_MAP = { width: 697, height: 320 };

const two = (n: number) => String(n).padStart(2, "0");
const clock = (): string => {
  const now = new Date();
  return `${two(now.getHours())}:${two(now.getMinutes())}`;
};
export const today = (): string => {
  const now = new Date();
  return `${two(now.getMonth() + 1)}/${two(now.getDate())}`;
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** 按键跟踪的表：换上新表时，只有值真变了的那几格会更新。 */
function createTable<T>() {
  const [table, set] = createStore<Record<string, T>>({});
  return [table as Readonly<Record<string, T>>, (next: Record<string, T>) => set(reconcile(next))] as const;
}

export const app = createRoot(() => {
  const [tab, showTab] = createSignal<TabId>("items");
  /** 下拉框属于当前页，离开时一起收起，否则游戏会以为它还开着。 */
  const setTab = (next: TabId) => {
    if (next !== tab() && menu()) setMenu(null);
    showTab(next);
    setPage(next);
  };
  setPage(tab());
  const [toast, setToast] = createSignal("");
  const [warm, setWarm] = createSignal(false);
  let toastFrames = 0;
  const say = (text: string) => {
    toastFrames = 110;
    setToast(text);
  };

  // ---------- 图鉴 ----------
  /** 只看这些模组的物品，空着是全部 */
  const [sources, setSources] = createSignal<readonly string[]>([], { equals: same });
  const itemMods = getItemMods();
  /** 只看被这些模组改过的，空着是全部 */
  const [changedBy, setChangedBy] = createSignal<readonly string[]>([], { equals: same });
  const changingMods = getChangingMods();
  const [category, setCategory] = createSignal<CatId>("all");
  const [classFilter, setClassFilter] = createSignal<ClassFilterId>("all");
  /** 打开着的下拉框 */
  const [menu, showMenu] = createSignal<string | null>(null);
  let detailScroll: ScrollHandle | undefined;

  const setMenu = (id: string | null) => {
    setFilterOpen(id !== null);
    showMenu(id);
  };
  const items = createSearchRows((query, limit) => searchItems(query, sources(), category(), 0, limit, classFilter(), changedBy()));

  const first = (itemRef("永夜刃") ?? itemRef("天顶剑"))?.id ?? "";
  const [selectedId, setSelectedId] = createSignal(first);
  const openItem = (id: string | undefined | null) => {
    if (!id) return say("图鉴里没有这件物品");
    playClick();
    batch(() => {
      setTab("items");
      setSelectedId(id);
    });
    if (detailId() === id) detailScroll?.scrollTo(0, false);
  };
  const openItemNamed = (name: string) => openItem(itemRef(name)?.id);
  /** 详情里这一件，比列表的高亮慢一帧 */
  const detailId = nextFrame(selectedId, () => true);
  createComputed(on(detailId, () => detailScroll?.scrollTo(0, false), { defer: true }));
  const detail = createMemo<ItemDetail | null>(() => getItemDetail(detailId()));
  /** 游戏现算的说明。里面的数字随装备和进度变，导出的资料里只有占位的字 */
  const [tooltips, setTooltips] = createStore<Record<number, string>>({});
  createEffect(() => watchItem(tab() === "items" ? detail()?.itemType ?? 0 : 0));
  const droppers = createMemo(() => getDroppers(detail()?.itemType ?? 0));

  // ---------- 怪物 ----------
  const [monsterSources, setMonsterSources] = createSignal<readonly string[]>([], { equals: same });
  const [monsterKind, setMonsterKind] = createSignal<MonsterKind>("all");
  const monsters = createSearchRows((query, limit) => searchMonsters(query, monsterSources(), monsterKind(), limit));
  const monsterMods = getMonsterMods();
  const [monsterSelectedId, setMonsterSelectedId] = createSignal(monsters.rows()[0]?.id ?? "");
  const monsterId = nextFrame(monsterSelectedId, () => true);
  const monster = createMemo(() => getMonster(monsterId()));
  const openMonster = (id: string | undefined | null) => {
    if (!id) return say("图鉴里没有这种怪物");
    playClick();
    batch(() => {
      setTab("monsters");
      setMonsterSelectedId(id);
    });
  };

  // ---------- 世界进度 ----------
  /** 游戏里加载的模组版本，还没进世界时为空，旧模组不会报版本 */
  const [modVersion, setModVersion] = createSignal<string>();
  const [worldDefeated, setWorldDefeated] = createTable<boolean>();
  const [stamps, setStamps] = createSignal<Record<string, boolean>>({});
  const [defeated, setDefeated] = createTable<boolean>();
  createComputed(() => setDefeated({ ...stamps(), ...worldDefeated }));
  const [enabledMods, setEnabledMods] = createSignal<readonly string[] | undefined>(undefined, { equals: same });
  const [presentNpcs, setPresentNpcs] = createTable<boolean>();
  const [bestPick, setBestPick] = createSignal<{ itemType: number; name: string; power: number } | undefined>(undefined, { equals: same });
  let world: number | undefined;

  // 事件和手动盖的章按世界存盘
  const [events, setEvents] = createSignal<EventRecord[]>([]);
  const [eventFilter, setEventFilter] = createSignal<"all" | EventKind>("all");
  let eventKey = 0;
  let recordsFile = "";
  let kept = "";
  const keepRecords = () => {
    if (!recordsFile) return;
    const next = JSON.stringify([events(), stamps()]);
    if (next === kept) return;
    kept = next;
    writeSave(recordsFile, { events: events(), stamps: stamps() });
  };
  const loadRecords = (file: string) => {
    recordsFile = file;
    const saved = file ? readSave<{ events: EventRecord[]; stamps: Record<string, boolean> }>(file) : {};
    setEvents(saved.events ?? []);
    setStamps(saved.stamps ?? {});
    eventKey = Math.max(0, ...events().map((event) => event.key));
    kept = JSON.stringify([events(), stamps()]);
  };
  /** 反复查同一件物品、打同一个 Boss 只占一条，写明次数。 */
  const record = (kind: EventKind, subject: string, extra: { time?: string; day?: string; part?: string; rank?: number } = {}) => setEvents((list) => {
    const again = kind === "look" || kind === "boss" ? list.find((event) => event.kind === kind && event.subject === subject && event.part === extra.part) : undefined;
    const next = { key: ++eventKey, kind, subject, count: (again?.count ?? 0) + 1, part: extra.part, rank: extra.rank ?? again?.rank, time: extra.time ?? clock(), day: extra.day ?? today() };
    return [next, ...list.filter((event) => event !== again)].slice(0, MAX_EVENTS);
  });

  const toggleStamp = (id: string) => {
    if (stamps()[id]) {
      playClick();
      setStamps(({ [id]: _, ...rest }) => rest);
    } else {
      playVictory();
      setStamps((all) => ({ ...all, [id]: true }));
    }
  };

  // ---------- 流程 ----------
  const [flowId, setFlowId] = createSignal<FlowId>("bosses");
  /** 流程只看这些来源，空着是全部 */
  const [flowMods, setFlowMods] = createSignal<readonly PlayMod[]>([], { equals: same });
  const flowShows = (mod: PlayMod) => !flowMods().length || flowMods().includes(mod);
  const [bossId, setBossId] = createSignal("");
  const [orePick, setOrePick] = createSignal<{ kind: "ore" | "pick"; name: string }>();
  /** 每个步骤列表展开的那一步；没记录时由页面决定默认展开哪步 */
  const [openSteps, setOpenSteps] = createStore<Record<string, string | null>>({});
  const openBoss = (id: string) => {
    playClick();
    batch(() => {
      setTab("flows");
      setFlowId("bosses");
      setBossId(id);
      const boss = ALL_BOSSES.find((entry) => entry.id === id);
      if (boss && !flowShows(boss.modKey as PlayMod)) setFlowMods((mods) => [...mods, boss.modKey as PlayMod]);
    });
  };

  // ---------- 职业 / 手册 / NPC ----------
  const [classId, setClassId] = createSignal("overview");
  const [stageId, setStageId] = createSignal<ClassStageId | null>(null);
  const [branch, setBranch] = createSignal(0);
  const openClass = (id: string) => batch(() => {
    setClassId(id);
    setStageId(null);
    setBranch(0);
  });
  const installedMods = getInstalledMods();
  const guides = guidePages(installedMods);
  const [guide, setGuide] = createSignal(guides[0]!.id);
  /** 每个模组的快捷键，和玩家现在设的键 */
  const [modKeys, setModKeys] = createSignal<Readonly<Record<string, readonly ModKeybind[]>>>({}, { equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) });
  /** 打开图鉴，只列这些模组的、被这些模组改过的，或这一类、这个职业的物品。 */
  const showItems = (filter: { mods?: readonly string[]; changedBy?: readonly string[]; category?: CatId; kind?: ClassFilterId }) => {
    playClick();
    batch(() => {
      items.restart(() => {
        setSources(filter.mods ?? []);
        setChangedBy(filter.changedBy ?? []);
        setCategory(filter.category ?? "all");
        setClassFilter(filter.kind ?? "all");
      });
      switchTab("items");
    });
  };
  const showMonsters = (mod: string) => {
    playClick();
    batch(() => {
      monsters.restart(() => {
        setMonsterSources([mod]);
        setMonsterKind("all");
      });
      switchTab("monsters");
    });
  };
  const showNpcs = (mod: string) => {
    playClick();
    batch(() => {
      setNpcMode("list");
      setNpcMods([mod]);
      switchTab("npcs");
    });
  };
  const [npcMode, setNpcMode] = createSignal<"pylons" | "list">("list");
  const [pylonId, setPylonId] = createSignal(PYLONS[0]!.id);
  const [combo, setCombo] = createSignal(0);
  const [npcName, setNpcName] = createSignal(TOWN_NPCS[0]?.name ?? "");
  /** 只看这些模组的 NPC，空着是全部 */
  const [npcMods, setNpcMods] = createSignal<readonly string[]>([], { equals: same });
  const openPylon = (id: string, group = 0) => {
    playClick();
    batch(() => {
      setTab("npcs");
      setNpcMode("pylons");
      setPylonId(id);
      setCombo(group);
    });
  };
  const openNpc = (name: string) => {
    playClick();
    batch(() => {
      setTab("npcs");
      setNpcMode("list");
      setNpcName(name);
      if (npcMods().length && !npcMods().includes(npcOf(name)?.mod ?? "")) setNpcMods([]);
    });
  };

  // ---------- 地脉 ----------
  // 玩家每走一步摘要都会变。按 id 合并，保留原对象，列表和图标才不会整批重建。
  const [scan, setScan] = createStore({ summary: getOreScanSummary() });
  const [scanRevision, bumpScan] = createSignal(0);
  /** 地图上的头像、床和好友变过几次。只重画地图，不动列表 */
  const [marksRevision, bumpMarks] = createSignal(0);
  const [friendCount, setFriendCount] = createSignal(0);
  const [scanning, setScanning] = createSignal(false);
  const [oreMode, setOreMode] = createSignal<OreMode>("ores");
  const [oreMod, setOreMod] = createSignal<"all" | ModKey>("all");
  const [oreId, setOreId] = createSignal("");
  const openOreMode = (mode: OreMode) => batch(() => {
    setOreMode(mode);
    setOreId("");
  });
  const [focused, setFocused] = createSignal(-1);
  const [view, applyView] = createSignal({ zoom: 1, x: 0.5, y: 0.5 });
  let scanFrames = 0;
  /** 玩家自己点的占卜才写进事件记录 */
  let asked = false;
  let playerX = -1;
  let playerY = -1;
  /** 玩家走动过，摘要里的远近还没重算 */
  let moved = false;
  let nearbyShown = false;
  const refreshScan = () => batch(() => {
    moved = false;
    const next = getOreScanSummary();
    // 换了世界而新的占卜还没好，旧地图不能拿来用
    const stale = next.available && world !== undefined && next.worldId !== world;
    setScan("summary", reconcile(stale ? { ...next, available: false, ores: [], structures: [], biomes: [], here: null } : next, { key: "id" }));
    bumpScan((n) => n + 1);
  });
  const divine = () => {
    playClick();
    setScanning(true);
    asked = true;
    scanFrames = SCAN_TIMEOUT;
    requestOreScan();
  };
  /** 世界比地图窗口宽多少倍 */
  const mapWide = () => {
    const { tilesX, tilesY } = scan.summary;
    return tilesY ? Math.max(1, tilesX / tilesY / (ORE_MAP.width / ORE_MAP.height)) : 1;
  };
  const setView = (zoom: number, x: number, y: number) => {
    const level = mapZoomLevel(zoom);
    const [cx, cy] = mapCenter(level, x, y, mapWide());
    applyView({ zoom: level, x: cx, y: cy });
  };
  /** 手势自己保证光标下的位置不动，这里不再收边。 */
  const moveView = (zoom: number, x: number, y: number) => applyView({ zoom, x, y });
  const resetView = () => {
    setFocused(-1);
    setView(1, 0.5, 0.5);
  };
  const player = () => ({ x: playerX < 0 ? 0.5 : playerX, y: playerY < 0 ? 0.5 : playerY });
  const oreNamed = (name: string): OreSummaryItem | undefined => {
    const { ores } = scan.summary;
    const alias = name.endsWith("锭") ? `${name.slice(0, -1)}矿` : name;
    return ores.find((ore) => ore.itemName === name || ore.name === name) ?? ores.find((ore) => ore.itemName === alias || ore.name === alias);
  };
  /** 材料本身是矿、锭，或直接由某种矿做成。 */
  const oreFor = (material: TrackedMaterial): OreSummaryItem | undefined =>
    oreNamed(material.name) ?? (material.id ? getItemDetail(material.id)?.tree.map((part) => oreNamed(part.name)).find(Boolean) : undefined);
  const showOnMap = (mode: OreMode, id: string) => {
    playClick();
    batch(() => {
      resetView();
      setOreMode(mode);
      setOreMod("all");
      setOreId(id);
      setTab("ores");
    });
  };
  const showOre = (id: string) => showOnMap("ores", id);
  /** 去地图上看一个地名，见 data/biomes.ts。 */
  const showPlace = (name: string) => {
    const id = placeId(name);
    if (!id) return;
    if (!scan.summary.available) {
      showOnMap("biomes", id);
      if (!scanning()) divine();
      return;
    }
    const mode = (["biomes", "structures", "ores"] as const).find((list) => scan.summary[list].some((one) => one.id === id));
    if (mode) showOnMap(mode, id);
    else if (scan.summary.biomes.length) say(`这个世界里没有「${name}」`);
    else showOnMap("biomes", id);
  };
  /** 怪物图鉴里搜在这片地形出没的怪物。 */
  const monstersAt = (id: string) => {
    playClick();
    batch(() => {
      monsters.find(placesOf(id)[0] ?? "", () => {
        setMonsterSources([]);
        setMonsterKind("all");
      });
      setTab("monsters");
    });
  };

  // ---------- 库存与清单 ----------
  const [rules, setRules] = createSignal<CraftingRules>({ yields: {}, groups: {}, members: {} });
  const [stock, setStock] = createSignal<Record<number, number>>();
  const [owned, setOwned] = createTable<number>();
  const have = (itemType: number) => owned[itemType] ?? 0;
  const [craftable, setCraftable] = createSignal<ReadonlySet<number>>(new Set());
  /** 按住“合成”的这一轮：做的是什么、成了几次、是不是还能接着做 */
  let crafting = { itemType: 0, done: 0, going: false };
  let craftAsked = false;
  /** 做一份。`nth` 是按住后的第几次，点一下是 0。按住时等游戏答复了才做下一份，做不成就停到松手。 */
  const craft = (itemType: number, nth: number) => {
    if (nth <= 1) crafting = { itemType, done: 0, going: nth === 1 };
    else if (craftAsked || !crafting.going || crafting.itemType !== itemType) return;
    craftAsked = true;
    requestCraft(itemType);
  };
  const craftAnswered = (text: string) => {
    craftAsked = false;
    if (!text.startsWith("已合成")) crafting.going = false;
    else if (crafting.going) crafting.done++;
    say(crafting.done > 1 && crafting.going ? `${text}，连做了 ${crafting.done} 次` : text);
  };
  // 同一页库存更新时复用深层配方，切换物品时才丢掉。
  const deepRecipes = createMemo(() => {
    void detailId();
    return new Map<string, TreeNode[]>();
  });
  const plan = createMemo(() => {
    const item = detail();
    const counts = stock();
    if (!item || !counts) return null;
    const cache = deepRecipes();
    return planCraft(item, counts, rules(), (id) => {
      if (!cache.has(id)) cache.set(id, partsOf(id));
      return cache.get(id)!;
    });
  });
  const materials = createMemo<Requirement[]>(() => plan()?.materials ?? detail()?.totalMaterials ?? []);

  // 按 id 合并，改数量只更新变了的数字，整列和图标不重建。
  let goalsFile = SHARED_GOALS;
  const [tracked, writeGoals] = createStore({ goals: loadTrackedGoals(goalsFile) });
  const goals = () => tracked.goals;
  const [goalId, setGoalId] = createSignal("");
  const saveGoals = (next: TrackedGoal[]) => {
    writeSave(goalsFile, next);
    writeGoals("goals", reconcile(next, { key: "id" }));
  };
  const loadGoals = (file: string) => {
    if (file === goalsFile) return;
    goalsFile = file;
    writeGoals("goals", reconcile(loadTrackedGoals(file), { key: "id" }));
    setGoalId("");
    staleGoals = stock() ? goals().map((goal) => goal.id) : [];
  };
  const goalOf = (id: string) => goals().find((goal) => goal.id === id);
  const isGathering = (goal: TrackedGoal) => goal.materials.length === 1 && goal.materials[0]!.itemType === goal.itemType;
  /** 继续往下拆的配方。世界里能直接找到的材料到此为止。 */
  const partsOf = (id: string) => {
    const item = getItemDetail(id);
    return item && !item.gathered ? item.tree : [];
  };
  /** 直接用矿炼的锭。116 是陨石，174 是狱石 */
  const smelted = (name: string, parts: TreeNode[]) => /(锭| Bar)$/.test(name)
    && parts.some((part) => /(矿| Ore)$/.test(part.name) || part.itemType === 116 || part.itemType === 174);
  /** 清单里锭不拆成矿，悬浮窗自己会算；拆了的话，炼好以后矿没了又会显示缺。 */
  const keepBars = (nodes: TreeNode[]): TreeNode[] => nodes.map((node) =>
    ({ ...node, children: smelted(node.name, node.children) ? [] : keepBars(node.children) }));
  const craftMaterials = (item: ItemDetail, quantity: number) =>
    planCraft({ ...item, tree: keepBars(item.tree) }, stock() ?? {}, rules(), (id) => {
      const parts = partsOf(id);
      return smelted(getItemDetail(id)?.name ?? "", parts) ? [] : keepBars(parts);
    }, quantity).materials
      .map(({ id, name, itemType, count }) => ({ id, name, itemType, count }));
  /** 库存变了要重算的目标。做出半成品会用掉原料，材料得跟着变。 */
  let staleGoals: string[] = [];
  const refreshGoal = (id: string) => {
    const goal = goalOf(id);
    if (!goal || isGathering(goal)) return;
    const item = getItemDetail(id);
    if (!item || !partsOf(id).length) return;
    const materials = craftMaterials(item, quantityOf(goal));
    if (JSON.stringify(materials) !== JSON.stringify(goal.materials.map(({ id, name, itemType, count }) => ({ id, name, itemType, count }))))
      saveGoals(goals().map((entry) => entry.id === id ? { ...entry, materials } : entry));
  };
  const addGoal = (id: string) => {
    const item = getItemDetail(id);
    if (!item || goalOf(id)) return;
    playClick();
    const needed = partsOf(id).length ? craftMaterials(item, 1) : [{ id, itemType: item.itemType, name: item.name, count: 1 }];
    const active = !goals().some((goal) => goal.active);
    saveGoals([...goals(), { id, itemType: item.itemType, name: item.name, materials: needed, active }]);
    setGoalId(id);
    say(`已加入清单：${item.name}`);
  };
  const gatherGoal = (name: string): TrackedGoal | undefined => {
    const ref = itemRef(name);
    if (!ref) return undefined;
    const count = Math.min(9999, have(ref.itemType) + (oreNamed(name)?.isPointTreasure ? 5 : 50));
    return { ...ref, name, materials: [{ ...ref, name, count }], active: true };
  };
  /** 采矿目标：从现有库存之外再采一批，免得一加入就显示完成。 */
  const trackOre = (name: string) => {
    const goal = gatherGoal(name);
    if (!goal || goalOf(goal.id)) return;
    playClick();
    if (place()) savePlace(undefined);
    saveGoals([...goals().map((other) => ({ ...other, active: false })), goal]);
    setGoalId(goal.id);
    say(`已追踪：${name}`);
  };
  const removeGoal = (id: string) => {
    playClick();
    saveGoals(goals().filter((goal) => goal.id !== id));
  };
  const setActiveGoal = (id: string | null) => {
    playClick();
    if (id && place()) savePlace(undefined);
    saveGoals(goals().map((goal) => ({ ...goal, active: goal.id === id })));
  };
  /** 让悬浮窗改为指向某种矿。请求号递增，同一种矿再点一次也会生效。 */
  const navigateGoal = (goal: TrackedGoal, ore: OreSummaryItem) => {
    playClick();
    if (place()) savePlace(undefined);
    saveGoals(goals().map((item) => item.id === goal.id
      ? { ...item, active: true, pin: undefined, preferredOre: ore.id, oreRequest: (item.oreRequest ?? 0) + 1 }
      : { ...item, active: false }));
    say(`悬浮窗改为追踪：${ore.name}`);
  };
  /** 正在追踪的目标里点选的矿块。别的世界里点的不算。 */
  const pin = () => {
    const chosen = goals().find((goal) => goal.active)?.pin;
    return chosen?.worldId === scan.summary.worldId ? chosen : undefined;
  };
  /** 点选的矿块现在在哪，挖掉后跟到同一片里剩下的。玩家走动时方位跟着变。 */
  const blockOf = (ore: string, x: number, y: number) => {
    void scanRevision();
    return oreBlock(ore, x, y);
  };
  /** 只追踪地图上点选的这一块。正在做的东西用得到这种矿就记在它名下，否则记在这种矿的采集目标上。 */
  const trackBlock = (ore: OreSummaryItem, x: number, y: number) => {
    const using = goals().find((goal) => goal.active && goal.materials.some((material) => !(have(material.itemType) >= material.count) && oreFor(material)?.id === ore.id));
    const id = itemRef(ore.itemName)?.id;
    const goal = using ?? (id ? goalOf(id) : undefined) ?? gatherGoal(ore.itemName);
    if (!goal) return;
    playClick();
    if (place()) savePlace(undefined);
    const pinned: TrackedGoal = {
      ...goal, active: true, preferredOre: ore.id, oreRequest: (goal.oreRequest ?? 0) + 1,
      pin: { worldId: scan.summary.worldId, ore: ore.id, x, y },
    };
    const others = goals().map((other) => other.id === goal.id ? pinned : { ...other, active: false });
    saveGoals(goalOf(goal.id) ? others : [...others, pinned]);
    setGoalId(goal.id);
    say(`已追踪：这一处${ore.name}`);
  };
  const untrackBlock = () => {
    playClick();
    saveGoals(goals().map(({ pin: chosen, ...goal }) => goal.active ? goal : { ...goal, pin: chosen }));
  };

  // ---------- 地点导航 ----------
  // 和清单分开：清单攒物品，这里只管带路，一次去一个地方。
  const [place, setPlace] = createSignal<TrackedPlace>();
  let placeFile = "";
  let placeEnded = 0;
  const savePlace = (next: TrackedPlace | undefined) => {
    if (placeFile) writeSave(placeFile, next ?? null);
    setPlace(next);
  };
  const loadPlace = (file: string) => {
    placeFile = file;
    const saved = file ? readSave<TrackedPlace>(file) : null;
    setPlace(saved?.id && saved.worldId === world ? saved as TrackedPlace : undefined);
  };
  const goPlaceAt = (kind: TrackedPlace["kind"], ore: OreSummaryItem, x: number, y: number, layer: string, itemType: number) => {
    playClick();
    const { worldId } = scan.summary;
    savePlace({ worldId, kind, id: ore.id, name: ore.name, itemType, x, y, layer });
    setGoalId(PLACE_GOAL);
    say(`已追踪：${ore.name}`);
  };
  const goPlace = (kind: TrackedPlace["kind"], ore: OreSummaryItem, spot: OreSpot, itemType: number) => {
    const { tilesX, tilesY } = scan.summary;
    goPlaceAt(kind, ore, Math.round(spot.normX * tilesX), Math.round(spot.normY * tilesY), spot.layer, itemType);
  };
  const endPlace = () => {
    playClick();
    savePlace(undefined);
  };
  /** 从玩家到那个地点。 */
  const placeWay = () => {
    const to = place();
    const { tilesX, tilesY } = scan.summary;
    void scanRevision();
    if (!to || !tilesX || playerX < 0) return undefined;
    return { dx: to.x - Math.round(playerX * tilesX), dy: to.y - Math.round(playerY * tilesY), layer: to.layer };
  };
  /** 地图上的这一处就是正在去的地方。重新占卜后中心会挪一点，差得不多就算。 */
  const isPlace = (id: string, spot: OreSpot | undefined) => {
    const to = place();
    return Boolean(to && spot && to.id === id && Math.hypot(spot.normX * scan.summary.tilesX - to.x, spot.normY * scan.summary.tilesY - to.y) < 40);
  };
  const quantityOf = (goal: TrackedGoal) => goal.quantity ?? (isGathering(goal) ? goal.materials[0]!.count : 1);
  const setQuantity = (goal: TrackedGoal, value: number, quiet = false) => {
    const quantity = Math.min(9999, Math.max(1, Math.trunc(value)));
    if (!Number.isFinite(quantity) || quantity === quantityOf(goal)) return;
    const item = isGathering(goal) ? null : getItemDetail(goal.id);
    const needed = isGathering(goal)
      ? [{ ...goal.materials[0]!, count: quantity }]
      : item?.tree.length ? craftMaterials(item, quantity) : null;
    if (!needed) return;
    if (!quiet) playClick();
    saveGoals(goals().map((entry) => entry.id === goal.id ? { ...goal, quantity, materials: needed } : entry));
  };
  const clearGoals = () => {
    playClick();
    saveGoals([]);
  };

  const switchTab = (next: TabId) => {
    if (tab() === next) return;
    playClick();
    setMenu(null);
    setTab(next);
    if (next === "ores" && !scan.summary.available && !scanning()) divine();
  };

  /** 到头后从另一头接着走。 */
  const stepTab = (by: number) => switchTab(TAB_IDS[(TAB_IDS.indexOf(tab()) + by + TAB_IDS.length) % TAB_IDS.length]!);

  // ---------- 全局浏览历史 ----------
  const currentNav = (): NavEntry => {
    switch (tab()) {
      case "items": return { tab: "items", id: selectedId() };
      case "monsters": return { tab: "monsters", id: monsterSelectedId() };
      case "flows": {
        const current = flowId();
        if (current === "bosses") return { tab: "flows", flowId: current, bossId: bossId() };
        if (current === "ores") return { tab: "flows", flowId: current, orePick: orePick() };
        return { tab: "flows", flowId: current };
      }
      case "classes": return { tab: "classes", classId: classId(), stageId: stageId(), branch: branch() };
      case "guides": return { tab: "guides", guide: guide() };
      case "ores": return { tab: "ores", mode: oreMode(), id: oreId() };
      case "npcs": return npcMode() === "pylons"
        ? { tab: "npcs", mode: "pylons", pylonId: pylonId(), combo: combo() }
        : { tab: "npcs", mode: "list", npcName: npcName() };
      case "tracker": return { tab: "tracker", goalId: goalId() };
      case "events": return { tab: "events", filter: eventFilter() };
    }
  };
  const applyNav = (entry: NavEntry) => {
    setMenu(null);
    switch (entry.tab) {
      case "items":
        setSelectedId(entry.id);
        break;
      case "monsters":
        setMonsterSelectedId(entry.id);
        break;
      case "flows":
        setFlowId(entry.flowId);
        if (entry.flowId === "bosses") {
          const id = entry.bossId ?? "";
          setBossId(id);
          const boss = ALL_BOSSES.find((one) => one.id === id);
          if (boss && !flowShows(boss.modKey as PlayMod)) setFlowMods((mods) => [...mods, boss.modKey as PlayMod]);
        } else if (entry.flowId === "ores") {
          setOrePick(entry.orePick);
        }
        break;
      case "classes":
        setClassId(entry.classId);
        setStageId(entry.stageId);
        setBranch(entry.branch);
        break;
      case "guides":
        setGuide(entry.guide);
        break;
      case "ores":
        if (oreMode() !== entry.mode || oreId() !== entry.id) resetView();
        setOreMode(entry.mode);
        setOreId(entry.id);
        if (entry.id && oreMod() !== "all") {
          const hit = scan.summary[entry.mode].find((one) => one.id === entry.id);
          if (hit && hit.modKey !== oreMod()) setOreMod("all");
        }
        if (!scan.summary.available && !scanning()) divine();
        break;
      case "npcs":
        setNpcMode(entry.mode);
        if (entry.mode === "pylons") {
          setPylonId(entry.pylonId ?? PYLONS[0]!.id);
          setCombo(entry.combo ?? 0);
        } else {
          const name = entry.npcName ?? "";
          setNpcName(name);
          if (name && npcMods().length && !npcMods().includes(npcOf(name)?.mod ?? "")) setNpcMods([]);
        }
        break;
      case "tracker":
        setGoalId(entry.goalId);
        break;
      case "events":
        setEventFilter(entry.filter);
        break;
    }
    setTab(entry.tab);
  };
  const nav = createMemo(currentNav, undefined, { equals: same });
  const history = createTrail<NavEntry>(nav(), same, 60);
  let historyGuard: "ignore" | "replace" | undefined;
  createComputed(on(nav, (entry) => {
    if (historyGuard === "ignore") return;
    if (historyGuard === "replace") history.replace(entry);
    else history.push(entry);
  }, { defer: true }));
  const canTravel = (step: -1 | 1) => history.canGo(step);
  const travel = (step: -1 | 1) => {
    const target = history.go(step);
    if (!target) return;
    playClick();
    historyGuard = "ignore";
    try {
      batch(() => applyNav(target));
    } finally {
      historyGuard = undefined;
    }
  };

  // ---------- 每帧 ----------
  const receive = () => {
    const event = pollGameEvent();
    if (event?.type === "state") {
      historyGuard = "replace";
      try {
        batch(() => {
          const goalsNow = event.saves?.goals ?? SHARED_GOALS;
          const placeNow = event.saves?.place ?? "";
          const joined = world !== event.worldId || goalsNow !== goalsFile || placeNow !== placeFile;
          world = event.worldId;
          setModVersion(event.modVersion ?? "旧版");
          if (joined) {
            keepRecords();
            loadRecords(event.saves?.records ?? "");
            loadGoals(goalsNow);
            loadPlace(placeNow);
          } else if ((event.placeEnded ?? 0) !== placeEnded) setPlace(undefined);
          placeEnded = event.placeEnded ?? 0;
          if (event.enabledMods) setEnabledMods(event.enabledMods);
          if (event.modKeys) setModKeys(event.modKeys);
          if (event.defeatedBosses) {
            const before = { ...worldDefeated };
            const kills = event.bossKills ?? [];
            let rank = Object.keys(before).length;
            // 进世界时的进度是旧事，那时分不出哪个是第一次打
            const first = joined ? [] : event.defeatedBosses.filter((id) => !before[id]);
            const ranks = new Map(first.map((id) => [id, ++rank]));
            for (const { boss, part, time, day } of kills) record("boss", boss, { time, day, part: part ?? undefined, rank: ranks.get(boss) });
            // 进度变了却没收到击杀：几个都打完才算的，或者击杀发生在别处
            for (const id of first) if (!events().some((one) => one.kind === "boss" && one.subject === id)) record("boss", id, { rank: ranks.get(id) });
            setWorldDefeated(Object.fromEntries(event.defeatedBosses.map((id) => [id, true])));
          }
          if (event.presentTownNpcs) {
            const before = { ...presentNpcs };
            if (!joined) for (const name of event.presentTownNpcs) if (!before[name] && npcOf(name)) record("home", name);
            setPresentNpcs(Object.fromEntries(event.presentTownNpcs.map((name) => [name, true])));
          }
          setBestPick(event.bestPick);
          if (joined) refreshScan();
        });
      } finally {
        historyGuard = undefined;
      }
    } else if (event?.type === "crafting_rules") {
      setRules(event);
    } else if (event?.type === "crafting_stock") {
      setStock(event.counts);
      setOwned(event.counts);
      staleGoals = goals().map((goal) => goal.id);
    } else if (event?.type === "tooltip") {
      setTooltips(event.itemType, event.text);
    } else if (event?.type === "craftable") {
      setCraftable(new Set(event.items));
    } else if (event?.type === "crafted") {
      craftAnswered(event.text);
    } else if (event?.type === "lookup" && event.target?.name) {
      const { name, kind, mod, boss, town } = event.target;
      if (kind === "npc") {
        const link = linkOf(name);
        if (boss || link?.kind === "boss") openBoss(boss || link!.target);
        else if (town || link?.kind === "npc") openNpc(town || link!.target);
        else {
          // 不同模组有同名怪，先找它自己模组的
          const same = searchMonsters(name, [], "all", 40).items.find((one) => one.name === name && one.id.startsWith(`${mod}:`));
          const found = same ?? monsterNamed(name);
          if (found) openMonster(found.id);
          else say(`书里没有「${name}」的条目`);
        }
        return;
      }
      const id = itemRef(name)?.id ?? findItemIdByName(name);
      if (id) {
        record("look", getItemDetail(id)?.name ?? name);
        openItem(id);
      } else say(`图鉴里没有「${name}」`);
    } else if (event?.type === "ore_scan_state") {
      scanFrames = event.busy ? SCAN_TIMEOUT : 0;
      setScanning(event.busy);
    } else if (event?.type === "step_tab") {
      stepTab(event.by);
    } else if (event?.type === "ore_tiles") {
      if (updateOres(event)) refreshScan();
    } else if (event?.type === "map_marks") {
      setFriendCount(event.friends.length);
      // 头像是另外送来的，位置没变也可能要重画
      setMapMarks(event);
      bumpMarks((count) => count + 1);
    } else if (event?.type === "ore_scan_ready") {
      reloadOreScan();
      if (asked) {
        record("scan", "");
        playDivined();
      }
      asked = false;
      scanFrames = 0;
      setScanning(false);
      refreshScan();
    } else if (event?.type === "player_pos" && typeof event.x === "number" && typeof event.y === "number") {
      if (event.x === playerX && event.y === playerY) return;
      playerX = event.x;
      playerY = event.y;
      updatePlayerPos(playerX, playerY);
      moved = true;
    }
  };

  let frames = 0;
  const start = () => onFrame(() => {
    if (frames === 0) prefetchFonts(topGlyphChars(4000), scriptChars());
    if (frames <= WARM_AT && frames++ === WARM_AT) setWarm(true);
    // 按 Esc 时由游戏关掉下拉框
    if (menu() && filterPointer()?.length === 0) showMenu(null);
    if (toastFrames > 0 && --toastFrames === 0) setToast("");
    items.tick();
    monsters.tick();
    if (scanFrames > 0 && --scanFrames === 0 && scanning()) {
      reloadOreScan();
      setScanning(false);
      refreshScan();
    }
    // 一帧只算一个，免得卡
    const stale = staleGoals.shift();
    if (stale) refreshGoal(stale);
    receive();
    // 书合着时没有下一帧可等，悬浮窗又等着用，一次算完
    if (unseen()) for (const id of staleGoals.splice(0)) refreshGoal(id);
    // 远近只有这两页看得到，在别处走动时先记着；刚切过来的那一帧要留给页面
    const nearby = tab() === "ores" || tab() === "tracker";
    if (moved && nearby && nearbyShown) refreshScan();
    nearbyShown = nearby;
    keepRecords();
  });

  return {
    start, warm, tab, switchTab, canTravel, travel, toast, say,
    items, itemMods, sources, setSources, changingMods, changedBy, setChangedBy, category, setCategory, classFilter, setClassFilter, menu, setMenu,
    selectedId, detailId, openItem, openItemNamed, detail, droppers, plan, materials,
    tooltipOf: (itemType: number): string | undefined => tooltips[itemType],
    monsters, monsterMods, monsterSources, setMonsterSources, monsterKind, setMonsterKind, monsterSelectedId, monster, openMonster,
    setDetailScroll: (handle: ScrollHandle) => { detailScroll = handle; },
    modVersion, defeated: () => defeated, worldDefeated: () => worldDefeated, toggleStamp, enabledMods, presentNpcs: () => presentNpcs, bestPick, events, setEvents, eventFilter, setEventFilter,
    flowId, setFlowId, flowMods, setFlowMods, flowShows, bossId, setBossId, openBoss, orePick, setOrePick, openSteps, setOpenSteps,
    classId, setClassId, openClass, stageId, setStageId, branch, setBranch, guides, guide, setGuide, modKeys, showItems, showMonsters, showNpcs,
    npcMode, setNpcMode, pylonId, setPylonId, combo, setCombo, npcName, setNpcName, npcMods, setNpcMods, openPylon, openNpc,
    summary: () => scan.summary, scanRevision, marksRevision, friendCount, scanning, divine, oreMode, setOreMode, openOreMode, oreMod, setOreMod, oreId, setOreId, focused, setFocused,
    view, setView, moveView, mapWide, resetView, player, oreNamed, oreFor, showOre, showOnMap, pin, showPlace, monstersAt, blockOf, trackBlock, untrackBlock,
    canCraft: (itemType: number) => craftable().has(itemType), craft,
    stock, have, goals, goalOf, goalId, setGoalId, isGathering, addGoal, trackOre, removeGoal, setActiveGoal, navigateGoal, quantityOf, setQuantity, clearGoals,
    place, goPlace, goPlaceAt, endPlace, placeWay, isPlace,
  };
});
