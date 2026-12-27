import type { CraftingRules } from "./crafting.ts";
// Typed bridge to Rust native host (`globalThis.__akashic`) + curated Boss Flowchart & 4 Mod Guides.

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

export interface TreeNode {
  id?: string | null;
  itemType: number;
  name: string;
  count: number;
  station?: string | null;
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

export interface UpgradeNode {
  id: string;
  itemType: number;
  name: string;
  modKey: string;
  modLabel: string;
  station?: string | null;
  children: UpgradeNode[];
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
  station?: string | null;
  tree: TreeNode[];
  totalMaterials: MaterialTotal[];
  usedIn: SearchHit[];
  upgradeTree?: UpgradeNode[];
}

export interface BossEntry {
  id: string;
  name: string;
  enName?: string;
  modKey: string;
  modLabel: string;
  iconItem: string;
  summon: string;
  summonItems?: string[];
  biome: string;
  desc?: string;
  drops: string[];
  tips?: string[];
}

export interface BossStage {
  id: string;
  title: string;
  rows: BossEntry[][];
}

export interface GuideStep {
  step: string;
  title: string;
  desc: string;
  items?: string[];
}

export interface ModGuide {
  id: string;
  tag: string;
  title: string;
  subtitle: string;
  modBit: number;
  summary: string;
  steps: GuideStep[];
}

export interface TrackedMaterial {
  id?: string | null;
  itemType: number;
  name: string;
  count: number;
}

export interface TrackedGoal {
  active?: boolean;
  quantity?: number;
  id: string;
  itemType: number;
  name: string;
  materials: TrackedMaterial[];
}

export interface TextureInfo {
  handle: number;
  width: number;
  height: number;
}

export interface OreZoneHint {
  dirLabel: string;
  biomeLabel: string;
  depthLabel: string;
  distLabel: string;
  coordLabel?: string;
  stars: number;
  normX: number;
  normY: number;
}

export interface OreSummaryItem {
  id: string;
  name: string;
  itemName: string;
  modKey: string;
  color: string;
  abundance: string;
  isPointTreasure?: boolean;
  depthPcts: [number, number, number, number];
  topZones: OreZoneHint[];
}

export interface OreScanSummary {
  available: boolean;
  worldName: string;
  worldSize: string;
  scannedAt: string;
  surfaceY: number;
  rockY: number;
  hellY: number;
  playerX: number;
  playerY: number;
  playerCoord?: string;
  ores: OreSummaryItem[];
  structures?: OreSummaryItem[];
}

interface NativeAkashicApi {
  search(
    query: string,
    modsMask: number,
    category: string,
    offset: number,
    limit: number,
    classFilter?: string,
  ): string;
  detail(id: string): string;
  findByName(name: string): string;
  findItemTypeByName?(name: string): number;
  loadSprite(itemType: number): number;
  loadSpriteInfo(itemType: number): number[];
  loadSpriteGrayInfo(itemType: number): number[];
  loadBossInfo(bossId: string, gray: boolean): number[];
  spriteRevision(): number;
  loadAssetInfo(name: string): number[];
  rasterAtlas(chars: string, sizePx: number, bold: boolean, density: number, slot: number): Uint8Array | number[];
  topGlyphChars?(limit: number): string;
  setFilterOpen(open: boolean): void;
  filterPointer(): number[];
  pollEvent(): string;
  playSfx(mask: number): void;
  requestOreScan(): void;
  reloadOreScan(): boolean;
  setPlayerPos(x: number, y: number): void;
  oreScanSummary(): string;
  renderOreMapInfo(oreId: string, zoom?: number, centerX?: number, centerY?: number): number[];
  pollMapGesture?(hostNodeId: number): number[];
  loadTrackedGoals?(): string;
  saveTrackedGoals?(json: string): void;
}

function api(): NativeAkashicApi | undefined {
  return (globalThis as { __akashic?: NativeAkashicApi }).__akashic;
}

export function setFilterOpen(open: boolean) {
  api()?.setFilterOpen?.(open);
}

export function filterPointer() {
  return api()?.filterPointer?.();
}

export function searchItems(
  query: string,
  modsMask: number,
  category: string,
  offset: number,
  limit: number,
  classFilter = "all",
): SearchResponse {
  const host = api();
  if (!host) return { total: 0, items: [] };
  try {
    return JSON.parse(host.search(query, modsMask, category, offset, limit, classFilter)) as SearchResponse;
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

export function findItemIdByName(name: string): string {
  return api()?.findByName(name) ?? "";
}

const nameItemTypeCache = new Map<string, number>();

export function findItemTypeByName(name: string): number {
  const cached = nameItemTypeCache.get(name);
  if (cached !== undefined) return cached;
  const host = api();
  let itemType = 0;
  if (host?.findItemTypeByName) {
    itemType = host.findItemTypeByName(name);
  } else {
    const id = findItemIdByName(name);
    const d = id ? getItemDetail(id) : null;
    itemType = d?.itemType ?? 0;
  }
  nameItemTypeCache.set(name, itemType);
  return itemType;
}

export type SpriteLookupResult =
  | { kind: "ready"; info: TextureInfo }
  | { kind: "pending" }
  | { kind: "missing" };

export function loadSpriteLookup(itemType: number): SpriteLookupResult {
  if (itemType <= 0) return { kind: "missing" };
  const arr = api()?.loadSpriteInfo(itemType);
  if (!arr || arr.length < 3) return { kind: "missing" };
  const handle = arr[0]!;
  if (handle === -2) return { kind: "pending" };
  if (handle < 0 || arr[1]! <= 0 || arr[2]! <= 0) return { kind: "missing" };
  return { kind: "ready", info: { handle, width: arr[1]!, height: arr[2]! } };
}

export function getSpriteRevision(): number {
  return api()?.spriteRevision() ?? 0;
}

export function loadBossInfo(bossId: string, gray = false): TextureInfo | null {
  if (!bossId) return null;
  const arr = api()?.loadBossInfo(bossId, gray);
  if (!arr || arr.length < 3 || arr[0]! < 0 || arr[1]! <= 0 || arr[2]! <= 0) return null;
  return { handle: arr[0]!, width: arr[1]!, height: arr[2]! };
}

export function loadSpriteGrayInfo(itemType: number): TextureInfo | null {
  if (itemType <= 0) return null;
  const arr = api()?.loadSpriteGrayInfo(itemType);
  if (!arr || arr.length < 3 || arr[0]! < 0 || arr[1]! <= 0 || arr[2]! <= 0) return null;
  return { handle: arr[0]!, width: arr[1]!, height: arr[2]! };
}

export function loadAssetInfo(name: string): TextureInfo | null {
  const arr = api()?.loadAssetInfo(name);
  if (!arr || arr.length < 3 || arr[0]! < 0 || arr[1]! <= 0 || arr[2]! <= 0) return null;
  return { handle: arr[0]!, width: arr[1]!, height: arr[2]! };
}

export function topGlyphChars(limit = 650): string {
  return api()?.topGlyphChars?.(limit) ?? "";
}

export function rasterAtlasBytes(
  chars: string,
  sizePx: number,
  bold: boolean,
  density: number,
  slot: number,
): Uint8Array {
  const host = api();
  if (!host) return new Uint8Array(0);
  const raw = host.rasterAtlas(chars, sizePx, bold, density, slot);
  return raw instanceof Uint8Array ? raw : new Uint8Array(raw);
}

export type GameEvent =
  | ({ type: "crafting_rules" } & CraftingRules)
  | { type: "crafting_stock"; counts: Record<number, number> }
  | {
    type: "lookup" | "ore_scan_ready" | "player_pos" | "state";
    x?: number;
    y?: number;
    worldId?: number;
    defeatedBosses?: string[];
    presentTownNpcs?: string[];
    target?: { name?: string; itemType?: number };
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

export function playClick(enabled: boolean): void {
  if (enabled) api()?.playSfx(1);
}

export function playVictory(enabled: boolean): void {
  if (enabled) api()?.playSfx(2);
}

export function requestOreScan(): void {
  api()?.requestOreScan();
}

export function reloadOreScan(): boolean {
  return Boolean(api()?.reloadOreScan());
}

export function loadTrackedGoals(): TrackedGoal[] {
  const raw = api()?.loadTrackedGoals?.();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const goals = parsed as TrackedGoal[];
    // Older saves used list order. Explicitly untracked lists must stay untracked.
    const selected = goals.every((g) => g.active === undefined) ? 0 : goals.findIndex((g) => g.active);
    return goals.map((g, index) => ({ ...g, active: index === selected }));
  } catch {
    return [];
  }
}

export function saveTrackedGoals(goals: readonly TrackedGoal[]): void {
  try {
    api()?.saveTrackedGoals?.(JSON.stringify(goals));
  } catch {
    // Ignore persistence errors
  }
}

export function updatePlayerPos(x: number, y: number): void {
  api()?.setPlayerPos(x, y);
}

export function getOreScanSummary(): OreScanSummary {
  const raw = api()?.oreScanSummary();
  if (!raw) {
    return {
      available: false,
      worldName: "",
      worldSize: "",
      scannedAt: "",
      surfaceY: 0.25,
      rockY: 0.42,
      hellY: 0.9,
      playerX: 0.5,
      playerY: 0.25,
      ores: [],
    };
  }
  try {
    return JSON.parse(raw) as OreScanSummary;
  } catch {
    return {
      available: false,
      worldName: "",
      worldSize: "",
      scannedAt: "",
      surfaceY: 0.25,
      rockY: 0.42,
      hellY: 0.9,
      playerX: 0.5,
      playerY: 0.25,
      ores: [],
    };
  }
}

export function renderOreMapInfo(
  oreId: string,
  zoom = 1,
  centerX = 0.5,
  centerY = 0.5,
): TextureInfo | null {
  const arr = api()?.renderOreMapInfo(oreId, zoom, centerX, centerY);
  if (!arr || arr.length < 3 || arr[0]! < 0 || arr[1]! <= 0 || arr[2]! <= 0) return null;
  return { handle: arr[0]!, width: arr[1]!, height: arr[2]! };
}

export interface MapGestureState {
  localX: number;
  localY: number;
  width: number;
  height: number;
  pressed: boolean;
  wheel: number;
}

export function pollMapGesture(imageId: number): MapGestureState[] {
  const arr = api()?.pollMapGesture?.(imageId) ?? [];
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

export const BOSS_STAGES: readonly BossStage[] = [
  {
    id: "pre-hm",
    title: "阶段一 · 肉山前 (Pre-Hardmode)",
    rows: [
      [
        {
          id: "king_slime",
          name: "史莱姆王",
          modKey: "vanilla",
          modLabel: "原版",
          iconItem: "史莱姆王面具",
          summon: "史莱姆王冠 / 史莱姆雨",
          summonItems: ["史莱姆王冠"],
          biome: "森林地表",
          drops: ["凝胶", "皇家凝胶", "粘鞍"],
        },
      ],
      [
        {
          id: "grand_thunder_bird",
          name: "惊雷王鹰",
          modKey: "thorium",
          modLabel: "瑟银",
          iconItem: "惊雷王鹰面具",
          summon: "风暴信号弹",
          summonItems: ["风暴信号弹"],
          biome: "沙漠地表",
          drops: ["砂石锭", "鹰雷爪"],
        },
        {
          id: "eye_of_cthulhu",
          name: "克苏鲁之眼",
          modKey: "vanilla",
          modLabel: "原版",
          iconItem: "克苏鲁之眼面具",
          summon: "可疑眼球（夜晚）",
          summonItems: ["可疑眼球"],
          biome: "任意地表",
          drops: ["魔矿", "猩红矿", "克苏鲁护盾"],
        },
        {
          id: "desert_scourge",
          name: "荒漠灾虫",
          enName: "Desert Scourge",
          modKey: "calamity",
          modLabel: "灾厄",
          iconItem: "荒漠灾虫面具",
          summon: "荒漠吊坠（沙漠地表使用）",
          summonItems: ["荒漠吊坠"],
          biome: "沙漠",
          desc: "灾厄首个 Boss，击杀后解锁沉沦之海 NPC「海王」与海棱晶装备。",
          drops: ["海棱晶", "胜利碎片"],
          tips: ["穿透类武器或手榴弹有奇效", "注意躲避沙暴冲刺与小沙虫"],
        },
      ],
      [
        {
          id: "crabulon",
          name: "菌生蟹",
          modKey: "calamity",
          modLabel: "灾厄",
          iconItem: "菌生蟹面具",
          summon: "节肢动物芽孢",
          summonItems: ["节肢动物芽孢"],
          biome: "地下发光蘑菇",
          drops: ["发光蘑菇", "真菌共生体"],
        },
        {
          id: "eow_boc",
          name: "世界吞噬怪 / 克脑",
          modKey: "vanilla",
          modLabel: "原版",
          iconItem: "世界吞噬怪面具",
          summon: "蠕虫诱饵 / 血腥脊椎",
          summonItems: ["蠕虫诱饵", "血腥脊椎"],
          biome: "腐化 / 猩红",
          drops: ["暗影鳞片", "组织样本", "蠕虫围巾"],
        },
        {
          id: "queen_jellyfish",
          name: "水母皇后 / 花岗岩",
          modKey: "thorium",
          modLabel: "瑟银",
          iconItem: "水母皇后面具",
          summon: "水母共振器 / 不稳定核心",
          summonItems: ["水母共振器", "不稳定核心"],
          biome: "海洋 / 花岗岩",
          drops: ["海蓝锭", "花岗岩能源核心"],
        },
      ],
      [
        {
          id: "hive_mind",
          name: "腐巢意志 / 血肉宿主",
          modKey: "calamity",
          modLabel: "灾厄",
          iconItem: "腐巢意志面具",
          summon: "畸形肿瘤 / 血蠕虫诱饵 / 击杀腐化囊",
          summonItems: ["畸形肿瘤", "血蠕虫诱饵"],
          biome: "腐化 / 猩红",
          drops: ["腐化锭", "组织样本"],
        },
        {
          id: "skeletron",
          name: "骷髅王",
          modKey: "vanilla",
          modLabel: "原版",
          iconItem: "骷髅王面具",
          summon: "夜晚对话地牢老人",
          biome: "地牢入口",
          drops: ["骨头", "村正大刀", "暗影钥匙"],
        },
      ],
      [
        {
          id: "slime_god",
          name: "史莱姆之神",
          modKey: "calamity",
          modLabel: "灾厄",
          iconItem: "史莱姆之神面具",
          summon: "过载淤泥",
          summonItems: ["过载淤泥"],
          biome: "任意地表",
          drops: ["纯净凝胶", "凝胶护符"],
        },
      ],
      [
        {
          id: "wall_of_flesh",
          name: "血肉墙（肉山）",
          modKey: "vanilla",
          modLabel: "原版",
          iconItem: "血肉墙面具",
          summon: "向导巫毒娃娃投入岩浆",
          summonItems: ["向导巫毒娃娃"],
          biome: "地狱",
          drops: ["神锤", "战士徽章", "永夜刃"],
        },
      ],
    ],
  },
  {
    id: "hardmode",
    title: "阶段二 · 肉山后 (Hardmode)",
    rows: [
      [
        {
          id: "mech_bosses",
          name: "机械三王",
          modKey: "vanilla",
          modLabel: "原版",
          iconItem: "机械骷髅王面具",
          summon: "机械蠕虫 / 机械魔眼 / 机械骷髅头",
          summonItems: ["机械蠕虫", "机械魔眼", "机械骷髅头"],
          biome: "夜晚地表",
          drops: ["神圣锭", "力量之魂", "视域之魂", "恐惧之魂"],
        },
        {
          id: "cryogen",
          name: "极地之灵",
          modKey: "calamity",
          modLabel: "灾厄",
          iconItem: "极地之灵面具",
          summon: "极寒之匙",
          summonItems: ["极寒之匙"],
          biome: "雪原",
          drops: ["寒元矿", "极地徽章"],
        },
      ],
      [
        {
          id: "calamitas_clone",
          name: "灾厄之影",
          modKey: "calamity",
          modLabel: "灾厄",
          iconItem: "灾厄之影面具",
          summon: "荒芜之眼（夜晚）",
          summonItems: ["荒芜之眼"],
          biome: "任意地表",
          drops: ["混乱精华", "硫磺火核心"],
        },
        {
          id: "plantera",
          name: "世纪之花",
          modKey: "vanilla",
          modLabel: "原版",
          iconItem: "世纪之花面具",
          summon: "破坏地下丛林世纪之花球茎 / 世纪之花花苞",
          summonItems: ["世纪之花花苞"],
          biome: "地下丛林",
          drops: ["神庙钥匙", "种子弯刀", "泰拉刃"],
        },
        {
          id: "golem",
          name: "石巨人",
          modKey: "vanilla",
          modLabel: "原版",
          iconItem: "石巨人面具",
          summon: "神庙祭坛使用丛林蜥蜴电池",
          summonItems: ["丛林蜥蜴电池"],
          biome: "丛林神庙",
          drops: ["甲虫外壳", "太阳石", "锯刃镐"],
        },
      ],
      [
        {
          id: "lunatic_cultist",
          name: "拜月教邪教徒",
          modKey: "vanilla",
          modLabel: "原版",
          iconItem: "拜月教邪教徒面具",
          summon: "击杀地牢门口邪教徒 / 幻海灵石",
          summonItems: ["幻海灵石"],
          biome: "地牢入口",
          drops: ["远古操纵机"],
        },
        {
          id: "moon_lord",
          name: "月球领主",
          modKey: "vanilla",
          modLabel: "原版",
          iconItem: "月亮领主面具",
          summon: "击破四柱 / 天界符",
          summonItems: ["天界符"],
          biome: "任意地表",
          drops: ["夜明矿", "彩虹猫之刃", "狂星之怒", "天顶剑"],
        },
      ],
    ],
  },
  {
    id: "post-ml",
    title: "阶段三 · 月球领主后 (Post-Moon Lord)",
    rows: [
      [
        {
          id: "providence",
          name: "亵渎天神",
          modKey: "calamity",
          modLabel: "灾厄",
          iconItem: "亵渎天神面具",
          summon: "亵渎晶核（白天）",
          summonItems: ["亵渎晶核"],
          biome: "神圣 / 地狱",
          drops: ["圣时之石", "龙蒿锭"],
        },
        {
          id: "dog",
          name: "神明吞噬者",
          modKey: "calamity",
          modLabel: "灾厄",
          iconItem: "神明吞噬者面具",
          summon: "宇宙之虫",
          summonItems: ["宇宙之虫"],
          biome: "任意",
          drops: ["宇宙锭", "星宇砧"],
        },
      ],
      [
        {
          id: "yharon",
          name: "丛林龙 · 犽戎",
          modKey: "calamity",
          modLabel: "灾厄",
          iconItem: "犽戎面具",
          summon: "圣佑烬昭龙蛋",
          summonItems: ["圣佑烬昭龙蛋"],
          biome: "丛林",
          drops: ["圣金源矿", "龙魂碎片"],
        },
        {
          id: "supreme_calamitas",
          name: "至尊灾厄女巫",
          modKey: "calamity",
          modLabel: "灾厄",
          iconItem: "灾厄圣物",
          summon: "硫磺火祭坛献祭灾厄尘",
          summonItems: ["灾厄尘"],
          biome: "任意",
          drops: ["湮灭余烬", "灾厄圣物"],
        },
      ],
    ],
  },
];

export const ALL_BOSSES: readonly BossEntry[] = BOSS_STAGES.flatMap((s) => s.rows.flat());

export const MOD_GUIDES: readonly ModGuide[] = [
  {
    id: "magic-storage",
    tag: "仓储与合成",
    title: "魔法存储（全中文手册与合成直达）",
    subtitle: "Magic Storage",
    modBit: 1 << 3,
    summary:
      "彻底告别翻几十个箱子！把所有物品集中存进电子网络，支持拼音搜索、直接调用仓库材料一键合成，以及全图远程存取。下方所有物品均可直接点击查看完整合成树。",
    steps: [
      {
        step: "STEP 01",
        title: "开荒最小可用套（肉山前第 1 天）",
        desc: "做出 1 个「存储核心」+ 2~4 个「存储单元」紧挨着摆一起，立刻拥有 80~160 格可搜索大仓库。",
        items: ["存储组件", "存储核心", "存储单元"],
      },
      {
        step: "STEP 02",
        title: "接入制作单元（免拿材料一键合成）",
        desc: "紧贴网络摆 1 个「制作单元」，把工作台/熔炉/铁砧塞进顶部的制作站槽位，之后直接消耗仓库材料一键合成。",
        items: ["制作单元", "存储连接器", "基础制作站"],
      },
      {
        step: "STEP 03",
        title: "用升级珠原地扩容（无需拆箱）",
        desc: "拿着对应阶段的「存储升级珠」直接右键拍在旧存储单元上即可原地升级容量（40 -> 80 -> 120 -> 160 -> 240 -> 320 -> 640 格）。",
        items: ["存储升级珠(魔金)", "存储升级珠(狱岩)", "存储升级珠(神圣)", "存储升级珠(泰拉)"],
      },
      {
        step: "STEP 04",
        title: "跨图远程存取（终极便利）",
        desc: "放置「远程存储装置」并用「定位器」绑定「存储核心」，无论在地下探索还是在 Boss 场地都能随时开仓。",
        items: ["远程存储装置", "定位器", "终极便携远程存储装置"],
      },
    ],
  },
  {
    id: "improve-game",
    tag: "护肝与建造",
    title: "更好的体验（护肝神器与物品直达）",
    subtitle: "Quality of Terraria (ImproveGame)",
    modBit: 1 << 4,
    summary:
      "内置一键建平台、一键建筑魔杖、大背包、自动 Buff 药水袋与无限召唤物。大幅减少重复搭场地和整理背包的时间。",
    steps: [
      {
        step: "STEP 01",
        title: "肉山前快速搭建 Boss 战斗平台",
        desc: "合成「平台魔杖」或「液体魔杖」，几秒拉出多层平台，配合大背包随时切换装备。",
        items: ["木材", "工作台", "火把"],
      },
      {
        step: "STEP 02",
        title: "便携药水袋与自动 Buff",
        desc: "堆叠 30 瓶常用 Buff 药水放进药水袋即可永久生效，打灾厄/瑟银 Boss 不再手忙脚乱。",
        items: ["铁皮药水", "再生药水", "敏捷药水"],
      },
    ],
  },
  {
    id: "ragnarok-balance",
    tag: "职业与平衡",
    title: "灾厄 × 瑟银 平衡联动包（手动汉化说明）",
    subtitle: "Ragnarok + WHummus + Thrower Unification + Bard/Healer",
    modBit: 1 << 1,
    summary:
      "Ragnarok 与 Thrower Unification 将瑟银的投手/吟游诗人/牧师职业无缝接入灾厄全流程，并统一了伤害倍率与月后毕业路线。",
    steps: [
      {
        step: "STEP 01",
        title: "前期双模组同步推进",
        desc: "肉山前建议按『惊雷王鹰 -> 克眼 -> 荒漠灾虫 -> 菌生蟹 -> 骷髅王 -> 史莱姆之神』顺序推进，可同时拿齐两边饰品。",
        items: ["永夜刃", "村正大刀", "狱石锭"],
      },
      {
        step: "STEP 02",
        title: "月后灾厄终极合成线",
        desc: "击败月球领主后按『亵渎天神 -> 神明吞噬者 -> 丛林龙 -> 至尊灾厄』解锁宇宙锭与金源锭。",
        items: ["天顶剑", "泰拉刃", "夜明矿"],
      },
    ],
  },
  {
    id: "combat-qol",
    tag: "战斗与工具",
    title: "战斗与辅助小模组（汉化速查）",
    subtitle: "Equipment Reforge / Summoners / Wing Slot / Boss Checklist",
    modBit: 1 << 0,
    summary:
      "整合了专属翅膀饰品栏、召唤师辅助指令、快速重铸与 Boss 进度追踪，配合本魔典 F6 / K 快捷键可随时在游戏内查阅合成树。",
    steps: [
      {
        step: "STEP 01",
        title: "快捷键与指针直查",
        desc: "在游戏内按 F6 打开/关闭阿卡西魔典；鼠标悬停在背包或箱子任意物品上按 K 直接跳转到它的完整合成树与原材料总计。",
        items: ["天顶剑", "永夜刃", "泰拉闪耀靴"],
      },
    ],
  },
];
