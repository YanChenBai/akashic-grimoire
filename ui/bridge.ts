import type { CraftingRules } from "./crafting.ts";
// Typed bridge to the Rust host (`globalThis.__akashic`).

export interface SearchHit {
  id: string;
  itemType: number;
  name: string;
  modKey: string;
  modLabel: string;
  category: string;
  hasRecipe: boolean;
}

export interface SearchResponse {
  total: number;
  items: SearchHit[];
}

export type MonsterKind = "all" | "normal" | "boss";

export interface MonsterHit {
  /** “模组名:内部名”，原版是“Vanilla:编号” */
  id: string;
  npcType: number;
  name: string;
  boss: boolean;
}

export interface DropTerms {
  rate: number;
  min: number;
  max: number;
  condition: string;
  /** 只有部分变种会掉 */
  some: boolean;
}

export interface MonsterDetail extends MonsterHit {
  enName: string;
  bossId: string | null;
  rare: boolean;
  /** 一个值，或变种里的最低和最高 */
  life: number[];
  damage: number[];
  defense: number[];
  knockback: number;
  coins: string;
  text: string;
  places: string[];
  variants: number;
  drops: (DropTerms & { id: string; itemType: number; name: string })[];
}

export interface TreeNode {
  id?: string | null;
  itemType: number;
  name: string;
  count: number;
  station?: string | null;
  /** 平时直接找来，下面的分支只是另一种来路，算材料到此为止 */
  gathered?: boolean;
  children: TreeNode[];
}

export interface MaterialTotal {
  id?: string | null;
  itemType: number;
  name: string;
  count: number;
}

export interface ItemSource {
  kind: string;
  text: string;
}

/** 用这件物品直接做出来的东西。 */
export interface Upgrade {
  id: string;
  itemType: number;
  name: string;
  station: string;
  /** 它自己还能继续做成几种 */
  uses: number;
}

export interface Pickaxe {
  id: string;
  itemType: number;
  name: string;
  modKey: string;
  power: number;
  craftable: boolean;
  /** 直接材料 [物品类型, 数量] */
  materials: [number, number][];
  /** 配方里（含中间产物）用到的矿 */
  ores: string[];
}

export interface ItemChange {
  mod: string;
  lines: string[];
}

export interface ItemDetail {
  id: string;
  itemType: number;
  name: string;
  enName: string;
  modKey: string;
  modLabel: string;
  category: string;
  classKey?: string;
  rarity: string;
  summary: string;
  stats: string[];
  sources?: ItemSource[];
  /** 别的模组改了它什么，按改的先后。旧的数据文件里没有 */
  changes?: ItemChange[];
  station?: string | null;
  tree: TreeNode[];
  totalMaterials: MaterialTotal[];
  /** 世界里直接能找到，配方只是另一种来路 */
  gathered: boolean;
}

export interface TrackedMaterial {
  id?: string | null;
  itemType: number;
  name: string;
  count: number;
}

/** 在占卜地图上点选的一块矿，x、y 是世界里的格子。 */
export interface OrePin {
  worldId: number;
  ore: string;
  x: number;
  y: number;
}

/** 正在前往的一片地形或一处遗迹，x、y 是世界里的格子。悬浮窗也读这份存档。 */
export interface TrackedPlace {
  worldId: number;
  kind: "biomes" | "structures";
  id: string;
  name: string;
  itemType: number;
  x: number;
  y: number;
  layer: string;
}

/** 点选的那块矿现在的情况，方位从玩家算起。 */
export interface OreBlock {
  x: number;
  y: number;
  dx: number;
  dy: number;
  layer: string;
  /** 连在一起的有多少格 */
  count: number;
}

export interface TrackedGoal {
  pin?: OrePin;
  preferredOre?: string;
  oreRequest?: number;
  active: boolean;
  quantity?: number;
  id: string;
  itemType: number;
  name: string;
  materials: TrackedMaterial[];
}

export interface OreSpot {
  normX: number;
  normY: number;
  /** 离玩家的格数，右和下为正 */
  dx: number;
  dy: number;
  distance: number;
  /** 地表 / 地下 / 洞穴 / 地狱 */
  layer: string;
  /** 附近一小片的矿石格数，点位宝物为 1 */
  count: number;
}

export interface OreSummaryItem {
  id: string;
  name: string;
  itemName: string;
  modKey: string;
  color: string;
  total: number;
  isPointTreasure?: boolean;
  depthPcts: [number, number, number, number];
  spots: OreSpot[];
}

export interface OreScanSummary {
  available: boolean;
  worldId: number;
  worldName: string;
  tilesX: number;
  tilesY: number;
  scannedAt: string;
  playerCoord: string;
  ores: OreSummaryItem[];
  structures: OreSummaryItem[];
  /** total 是占整个世界的百分比。旧版的占卜结果里没有 */
  biomes: OreSummaryItem[];
  /** 玩家所在的地形 */
  here: string | null;
}

interface NativeAkashicApi {
  search(
    query: string,
    mods: string[],
    category: string,
    offset: number,
    limit: number,
    classFilter?: string,
    changedBy?: string[],
  ): string;
  itemMods?(): string;
  changingMods?(): string;
  monsterMods?(): string;
  installedMods?(): string;
  detail(id: string): string;
  findByName(name: string): string;
  lookup(name: string): string[];
  namesIn(text: string): number[];
  upgrades(id: string): string;
  pickaxes(ores: string[]): string;
  bindSprite(image: number, key: number, fallback: number): void;
  glyphs(slot: number, size: number, bold: boolean, chars: string): Uint8Array;
  monsterSearch?(query: string, mods: string[], kind: MonsterKind, limit: number): string;
  monster?(id: string): string;
  droppers?(itemType: number): string;
  townNpcs?(): string;
  townGoods?(npcType: number): string;
  monsterNamed?(name: string): string;
  monsterOfBoss?(bossId: string): string;
  monstersIn?(text: string): number[];
  topGlyphChars?(limit: number): string;
  /** 界面脚本里写着的字，不含 ASCII */
  scriptChars?(): string;
  setFilterOpen(open: boolean): void;
  setPage?(name: string): void;
  /** 有输入框占着键盘 */
  setTyping?(typing: boolean): void;
  /** 还有页面没搭完，合上书后原生那边会继续调帧 */
  setPending?(pending: boolean): void;
  /** 书合着，这一帧没人在等 */
  unseen?(): boolean;
  filterPointer(): number[];
  pollEvent(): string;
  playSfx(mask: number): void;
  requestOreScan(): void;
  requestCraft?(itemType: number): void;
  watchItem?(itemType: number): void;
  reloadOreScan(): boolean;
  updateOres(json: string): boolean;
  setPlayerPos(x: number, y: number): void;
  setMapMarks?(json: string): boolean;
  oreScanSummary(): string;
  renderOreMapInfo(oreId: string, zoom?: number, centerX?: number, centerY?: number, wide?: number, focus?: number[]): number[];
  pickOre?(u: number, v: number): number[];
  biomeAt?(u: number, v: number): string | null;
  oreBlock?(oreId: string, x: number, y: number): string | null;
  oreHoverLabel?(): string | null;
  pollMapGesture?(imageId: number, width: number, height: number): number[];
  readSave?(name: string): string;
  writeSave?(name: string, json: string): void;
}

function api(): NativeAkashicApi | undefined {
  return (globalThis as { __akashic?: NativeAkashicApi }).__akashic;
}

let typing = false;
export function setTyping(on: boolean) {
  if (typing !== on) api()?.setTyping?.(typing = on);
}

export function setPending(pending: boolean) {
  api()?.setPending?.(pending);
}

export const unseen = (): boolean => api()?.unseen?.() ?? false;

/** 游戏里导出的一位城镇 NPC。 */
export interface TownFacts {
  type: number;
  name: string;
  mod: string;
  /** 模组写的入住条件，原版的没有 */
  arrive: string;
  /** 有没有地图头像 */
  head: boolean;
  love: string[];
  like: string[];
  dislike: string[];
  hate: string[];
  biomes: string[];
  avoid: string[];
}
export interface Offer extends ItemRef {
  name: string;
  /** 用特别的货币买时为空 */
  price: string;
  condition: string;
}
/** 装着的模组里所有的城镇 NPC。旧版资料里没有，得到空表。 */
export const getTownNpcs = () => JSON.parse(api()?.townNpcs?.() ?? "[]") as TownFacts[];
export const getTownGoods = (npcType: number) => JSON.parse(api()?.townGoods?.(npcType) ?? "[]") as Offer[];

/** 告诉日志现在开着哪一页。 */
export function setPage(name: string) {
  api()?.setPage?.(name);
}

export function setFilterOpen(open: boolean) {
  api()?.setFilterOpen?.(open);
}

export function filterPointer() {
  return api()?.filterPointer?.();
}

/** 一个模组的内部名，和它有几件。 */
export interface ModCount {
  id: string;
  count: number;
}
/** 有物品、有怪物的模组：书里介绍过的在前，其余按数量排。 */
export const getItemMods = () => JSON.parse(api()?.itemMods?.() ?? "[]") as ModCount[];
/** 改过别家物品的模组，和它改了几件。 */
export const getChangingMods = () => JSON.parse(api()?.changingMods?.() ?? "[]") as ModCount[];
/** 装了的模组，和游戏里的次序一样。 */
export interface InstalledMod {
  id: string;
  /** 游戏模组列表里的名字 */
  name: string;
  version: string;
  /** 作者写的介绍，一行一段，可能是英文 */
  about: string;
}
export const getInstalledMods = () => JSON.parse(api()?.installedMods?.() ?? "[]") as InstalledMod[];
export const getMonsterMods = () => JSON.parse(api()?.monsterMods?.() ?? "[]") as ModCount[];

/** `mods` 是模组内部名，空着就是不限；`changedBy` 只留这些模组改过的。 */
export function searchItems(
  query: string,
  mods: readonly string[],
  category: string,
  offset: number,
  limit: number,
  classFilter = "all",
  changedBy: readonly string[] = [],
): SearchResponse {
  const host = api();
  if (!host) return { total: 0, items: [] };
  try {
    return JSON.parse(host.search(query, [...mods], category, offset, limit, classFilter, [...changedBy])) as SearchResponse;
  } catch {
    return { total: 0, items: [] };
  }
}

export function getItemDetail(id: string): ItemDetail | null {
  const host = api();
  if (!host || !id) return null;
  try {
    return JSON.parse(host.detail(id)) as ItemDetail | null;
  } catch {
    return null;
  }
}

/** 模糊查找，只给游戏里按 K 直查用。 */
export function findItemIdByName(name: string): string {
  return api()?.findByName(name) ?? "";
}

export interface ItemRef {
  id: string;
  itemType: number;
}

const refs = new Map<string, ItemRef | null>();

/** 按图鉴里的完整名字找物品，找不到返回 null。 */
export function itemRef(name: string): ItemRef | null {
  let ref = refs.get(name);
  if (ref === undefined) {
    const [id, type] = api()?.lookup(name) ?? [];
    ref = id ? { id, itemType: Number(type) } : null;
    refs.set(name, ref);
  }
  return ref;
}

/** 一段文字里出现的所有物品名：起点到各种长度的集合。 */
export function itemNamesIn(text: string): Map<number, Set<number>> {
  return spans(api()?.namesIn(text) ?? []);
}

/** 同上，找怪物名。 */
export const monsterNamesIn = (text: string) => spans(api()?.monstersIn?.(text) ?? []);

function spans(flat: readonly number[]): Map<number, Set<number>> {
  const found = new Map<number, Set<number>>();
  for (let i = 0; i + 1 < flat.length; i += 2) {
    const lengths = found.get(flat[i]!) ?? new Set();
    lengths.add(flat[i + 1]!);
    found.set(flat[i]!, lengths);
  }
  return found;
}

export const searchMonsters = (query: string, mods: readonly string[], kind: MonsterKind, limit: number) =>
  JSON.parse(api()?.monsterSearch?.(query, [...mods], kind, limit) ?? '{"total":0,"items":[]}') as { total: number; items: MonsterHit[] };
export const getMonster = (id: string) => JSON.parse(api()?.monster?.(id) ?? "null") as MonsterDetail | null;
export const getDroppers = (itemType: number) => JSON.parse(api()?.droppers?.(itemType) ?? "[]") as (MonsterHit & DropTerms)[];
/** 按完整名字找怪物。 */
export const monsterNamed = (name: string) => JSON.parse(api()?.monsterNamed?.(name) ?? "null") as MonsterHit | null;
/** 流程里的 Boss 对应的怪物。 */
export const monsterOfBoss = (bossId: string) => JSON.parse(api()?.monsterOfBoss?.(bossId) ?? "null") as MonsterHit | null;

export function getUpgrades(id: string): Upgrade[] {
  return JSON.parse(api()?.upgrades(id) ?? "[]") as Upgrade[];
}

export function getPickaxes(ores: readonly string[]): Pickaxe[] {
  return JSON.parse(api()?.pickaxes([...ores]) ?? "[]") as Pickaxe[];
}

export function bindSprite(image: number, key: number, fallback = 0) {
  api()?.bindSprite(image, key, fallback);
}

export const scriptChars = () => api()?.scriptChars?.() ?? "";

export function topGlyphChars(limit: number): string {
  return api()?.topGlyphChars?.(limit) ?? "";
}

/** 每个字的宽度。还没有的字当场画好，这一帧就能用。 */
export function glyphAdvances(slot: number, size: number, bold: boolean, chars: string): Uint8Array | undefined {
  return api()?.glyphs(slot, size, bold, chars);
}

/** 模组的一个快捷键，没设键时 key 是空的。 */
export interface ModKeybind {
  name: string;
  key: string;
}

export type GameEvent =
  | ({ type: "crafting_rules" } & CraftingRules)
  | { type: "crafting_stock"; counts: Record<number, number> }
  /** 站在这里、用身上的材料能合成的物品 */
  | { type: "craftable"; items: number[] }
  /** 正看着的物品现在的说明，和指着它时看到的一样 */
  | { type: "tooltip"; itemType: number; text: string }
  /** 一次合成的结果 */
  | { type: "crafted"; text: string }
  /** 开着书时矿被挖掉或放下，只带有变化的几种矿 */
  | { type: "ore_tiles"; worldId: number; ores: unknown[] }
  | { type: "ore_scan_state"; busy: boolean }
  /** Ctrl+Tab 往后一页，带 Shift 往前一页 */
  | { type: "step_tab"; by: 1 | -1 }
  /** 地图上的头像和床，联机时还有好友在追踪的地方。坐标是格数 */
  | {
    type: "map_marks";
    worldId: number;
    me: number;
    bed: [number, number] | null;
    friends: { slot: number; name: string; x: number; y: number; target?: { name: string; x: number; y: number } | null }[];
  }
  | {
    type: "lookup" | "ore_scan_ready" | "player_pos" | "state";
    x?: number;
    y?: number;
    worldId?: number;
    /** 0.0.2 起才有，没有就是旧模组 */
    modVersion?: string;
    defeatedBosses?: string[];
    /** 上次同步后打完的 Boss；一个编号下有几个分开打的 Boss 时，part 是打的那个 */
    bossKills?: { boss: string; part?: string | null; time: string; day?: string }[];
    /** 这个角色在这个世界的清单、这个世界的记录各存在哪 */
    saves?: { goals: string; place?: string; records: string };
    /** 在悬浮窗上结束过几次导航 */
    placeEnded?: number;
    enabledMods?: string[];
    modKeys?: Record<string, ModKeybind[]>;
    presentTownNpcs?: string[];
    /** 背包里镐力最高的镐 */
    bestPick?: { itemType: number; name: string; power: number };
    /** NPC 在书里有条目时带上 Boss id 或城镇 NPC 名 */
    target?: { kind?: string; name?: string; itemType?: number; mod?: string; boss?: string | null; town?: string | null };
  };

export function pollGameEvent(): GameEvent | null {
  const raw = api()?.pollEvent();
  if (!raw) return null;
  try {
    return JSON.parse(raw) as GameEvent;
  } catch {
    return null;
  }
}

export function playClick(): void {
  api()?.playSfx(1);
}

export function playVictory(): void {
  api()?.playSfx(2);
}

/** 占卜完成 */
export function playDivined(): void {
  api()?.playSfx(4);
}

/** 让游戏合成一次，材料、站台和条件都由游戏判断。 */
export function requestCraft(itemType: number): void {
  api()?.requestCraft?.(itemType);
}

/** 正看着哪件物品，游戏会一直送来它现在的说明。0 是没在看。 */
export function watchItem(itemType: number): void {
  api()?.watchItem?.(itemType);
}

export function requestOreScan(): void {
  api()?.requestOreScan();
}

export function reloadOreScan(): boolean {
  return Boolean(api()?.reloadOreScan());
}

export function updateOres(event: GameEvent): boolean {
  return Boolean(api()?.updateOres(JSON.stringify(event)));
}

/** 没有对应的角色和世界时（还没进世界，或模组较旧）用的清单。 */
export const SHARED_GOALS = "tracked_goals";

export function loadTrackedGoals(file: string): TrackedGoal[] {
  const raw = api()?.readSave?.(file);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const goals = parsed as TrackedGoal[];
    const selected = goals.findIndex((g) => g.active);
    return goals.map((g, index) => ({ ...g, active: index === selected }));
  } catch {
    return [];
  }
}

/** 把一份数据写进存档文件，悬浮窗也从这里读清单。 */
export function writeSave(file: string, data: unknown): void {
  api()?.writeSave?.(file, JSON.stringify(data));
}

export function readSave<T>(file: string): Partial<T> {
  try {
    return JSON.parse(api()?.readSave?.(file) || "{}") as Partial<T>;
  } catch {
    return {};
  }
}

/** 地图因此要重画时为真。 */
export function setMapMarks(event: GameEvent): boolean {
  return Boolean(api()?.setMapMarks?.(JSON.stringify(event)));
}

export function updatePlayerPos(x: number, y: number): void {
  api()?.setPlayerPos(x, y);
}

const NO_SCAN: OreScanSummary = {
  available: false,
  worldId: 0,
  worldName: "",
  tilesX: 0,
  tilesY: 0,
  scannedAt: "",
  playerCoord: "",
  ores: [],
  structures: [],
  biomes: [],
  here: null,
};

export function getOreScanSummary(): OreScanSummary {
  try {
    return JSON.parse(api()?.oreScanSummary() ?? "") as OreScanSummary;
  } catch {
    return NO_SCAN;
  }
}

export function renderOreMapInfo(
  oreId: string,
  zoom = 1,
  centerX = 0.5,
  centerY = 0.5,
  wide = 1,
  focus?: number[],
): number[] {
  return api()?.renderOreMapInfo(oreId, zoom, centerX, centerY, wide, focus ?? []) ?? [];
}

export interface MapGestureState {
  localX: number;
  localY: number;
  width: number;
  height: number;
  pressed: boolean;
  wheel: number;
}

/** 地图窗口里 (u, v) 处的矿块，没有就是 undefined。 */
export function pickOre(u: number, v: number): { x: number; y: number } | undefined {
  const [x, y] = api()?.pickOre?.(u, v) ?? [];
  return x === undefined || y === undefined ? undefined : { x, y };
}

/** 地图窗口里 (u, v) 处的地形 id。 */
export const biomeAt = (u: number, v: number): string | undefined => api()?.biomeAt?.(u, v) ?? undefined;

/** 那一块已经挖掉时，返回同一片里剩下最近的；挖完了返回 undefined。 */
export function oreBlock(oreId: string, x: number, y: number): OreBlock | undefined {
  const raw = api()?.oreBlock?.(oreId, x, y);
  return raw ? JSON.parse(raw) as OreBlock : undefined;
}

export function oreHoverLabel(): string {
  return api()?.oreHoverLabel?.() ?? "";
}

export function pollMapGesture(imageId: number, width = 0, height = 0): MapGestureState[] {
  const arr = api()?.pollMapGesture?.(imageId, width, height) ?? [];
  const events: MapGestureState[] = [];
  for (let i = 0; i + 5 < arr.length; i += 6) {
    events.push({
      localX: arr[i]!, localY: arr[i + 1]!,
      width: arr[i + 2]!, height: arr[i + 3]!,
      pressed: arr[i + 4]! > 0.5, wheel: arr[i + 5]!,
    });
  }
  return events;
}
