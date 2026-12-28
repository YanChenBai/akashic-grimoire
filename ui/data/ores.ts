// 矿物流程。矿的档位固定；镐子按图鉴里的“镐力 N%”和配方自动归档。
import type { PlayMod } from "../mods.ts";

export interface FlowOre {
  /** 图鉴里的物品名，也用来在地脉扫描里找矿区。 */
  name: string;
  pick: number;
  hint: string;
  where: string;
  unlock: string;
  mod: PlayMod;
  /** 击败它之后世界里才有。 */
  boss?: string;
}

export interface OreTier {
  pick: number;
  /** 打完它才轮到这一档。 */
  gate?: string;
  ores: readonly FlowOre[];
}

const ore = (name: string, pick: number, hint: string, where: string, unlock: string, mod: PlayMod = "vanilla", boss?: string): FlowOre =>
  ({ name, pick, hint, where, unlock, mod, boss });

const ALTAR_FIRST = "灾厄进度：第一个机械 Boss 后生成；原版砸祭坛";
const ALTAR_SECOND = "灾厄进度：第二个机械 Boss 后生成；原版砸祭坛";
const BEHOLDER = "击败虚空凝瞳·堕落注视者，每次随机生成地脉或虚金";

export const ORE_TIERS: readonly OreTier[] = [
  {
    pick: 0,
    ores: [
      ore("铜矿", 0, "随处可见", "地表 · 地下", "一开始就有"),
      ore("锡矿", 0, "随处可见", "地表 · 地下", "一开始就有"),
      ore("铁矿", 0, "随处可见", "地下 · 洞穴", "一开始就有"),
      ore("铅矿", 0, "随处可见", "地下 · 洞穴", "一开始就有"),
      ore("银矿", 0, "洞穴更多", "地下 · 洞穴", "一开始就有"),
      ore("钨矿", 0, "洞穴更多", "地下 · 洞穴", "一开始就有"),
      ore("金矿", 0, "洞穴更多", "洞穴", "一开始就有"),
      ore("铂金矿", 0, "洞穴更多", "洞穴", "一开始就有"),
    ],
  },
  {
    pick: 40,
    ores: [
      ore("瑟银矿", 40, "40% 镐力", "地下 · 洞穴", "一开始就有", "thorium"),
      ore("陨石", 50, "50% 镐力", "地表坠落点", "砸碎暗影珠或猩红之心后，夜里可能坠落"),
      ore("魔矿", 55, "55% 镐力", "腐化地下", "克苏鲁之眼也会掉落"),
      ore("猩红矿", 55, "55% 镐力", "猩红地下", "克苏鲁之眼也会掉落"),
      ore("黑曜石", 55, "水浇岩浆", "岩浆附近", "一开始就有"),
    ],
  },
  {
    pick: 65,
    ores: [
      ore("狱石", 65, "地狱", "地狱", "一开始就有"),
      ore("天蓝矿", 65, "腐巢意志后", "空中", "击败腐巢意志或血肉宿主", "calamity", "hive_mind"),
      ore("海洋矿", 65, "深海", "深海", "一开始就有", "thorium"),
    ],
  },
  {
    pick: 100,
    gate: "wall_of_flesh",
    ores: [
      ore("钴矿", 100, "困难模式", "洞穴", "击败血肉墙", "vanilla", "wall_of_flesh"),
      ore("钯金矿", 100, "困难模式", "洞穴", "击败血肉墙", "vanilla", "wall_of_flesh"),
    ],
  },
  {
    pick: 110,
    gate: "wall_of_flesh",
    ores: [
      ore("秘银矿", 110, "困难模式", "洞穴深处", ALTAR_FIRST, "vanilla", "wall_of_flesh"),
      ore("山铜矿", 110, "困难模式", "洞穴深处", ALTAR_FIRST, "vanilla", "wall_of_flesh"),
      ore("地脉矿", 110, "虚空凝瞳后", "洞穴", BEHOLDER, "thorium", "fallen_beholder"),
      ore("虚金矿", 110, "虚空凝瞳后", "洞穴", BEHOLDER, "thorium", "fallen_beholder"),
    ],
  },
  {
    pick: 150,
    gate: "wall_of_flesh",
    ores: [
      ore("精金矿", 150, "困难模式", "洞穴底层", ALTAR_SECOND, "vanilla", "wall_of_flesh"),
      ore("钛金矿", 150, "困难模式", "洞穴底层", ALTAR_SECOND, "vanilla", "wall_of_flesh"),
      ore("地狱角砾岩", 150, "地狱一侧", "硫火之崖", "镐力够就能挖", "calamity"),
    ],
  },
  {
    pick: 180,
    gate: "mech_bosses",
    ores: [
      ore("寒元矿", 180, "极地之灵后", "雪原", "击败极地之灵", "calamity", "cryogen"),
      ore("神圣矿", 180, "机械三王", "神圣之地", "三个机械 Boss 全部击败", "calamity", "mech_bosses"),
    ],
  },
  {
    pick: 200,
    gate: "mech_bosses",
    ores: [
      ore("叶绿矿", 200, "地下丛林", "地下丛林", "困难模式后在地下丛林生长", "vanilla", "wall_of_flesh"),
      ore("永恒矿", 200, "世纪之花后", "洞穴", "击败世纪之花", "calamity", "plantera"),
      ore("荧光石", 200, "世纪之花后", "洞穴", "击败世纪之花", "thorium", "plantera"),
    ],
  },
  {
    pick: 210,
    gate: "golem",
    ores: [
      ore("熔渣矿", 210, "灾厄深渊", "深渊", "镐力够就能挖", "calamity"),
      ore("炫星矿", 210, "炫星陨石", "地表星辉瘟疫", "困难模式坠落，击败白金星舰会再落一次", "calamity", "wall_of_flesh"),
    ],
  },
  {
    pick: 225,
    gate: "moon_lord",
    ores: [
      ore("龙蒿矿", 225, "亵渎天神后", "丛林", "击败亵渎天神", "calamity", "providence"),
      ore("起源之簇", 225, "高空小行星", "高空", "击败月球领主", "calamity", "moon_lord"),
    ],
  },
  {
    pick: 250,
    gate: "yharon",
    ores: [
      ore("圣金源矿", 250, "丛林龙后", "洞穴深层", "击败丛林龙", "calamity", "yharon"),
    ],
  },
];
