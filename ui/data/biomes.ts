// 地形的图标，以及怪物图鉴里的出没地对应地图上的哪一片。名字、颜色和位置由原生端给出，见 native/src/ore_map/biomes.rs。

/** 地图上的 id → 代表它的物品 */
export const PLACE_ICONS: Record<string, string> = {
  biome_forest: "木材", biome_snow: "雪块", biome_desert: "沙块", biome_jungle: "丛林孢子", biome_corruption: "黑檀石块", biome_crimson: "猩红石块",
  biome_hallow: "珍珠石块", biome_ocean: "贝壳", biome_mushroom: "发光蘑菇", biome_granite: "花岗岩块", biome_marble: "大理石块", biome_dungeon: "蓝砖",
  biome_temple: "丛林蜥蜴砖", biome_spider: "蛛网", biome_cavern: "石块", biome_underworld: "狱石", biome_sunken_sea: "海棱晶", biome_sulphur_sea: "硫磺沙",
  biome_abyss: "深渊砾石", biome_astral: "星幻石块", biome_crag: "硫磺火石砖", biome_aquatic_depths: "多苔海洋块",
  struct_sky_islands: "日盘块", meteorite: "陨石",
};

/** 出没地的名字。空岛和陨石没有自己的地形，指到遗迹和矿脉。 */
const PLACES: Record<string, readonly string[]> = {
  biome_forest: ["地表", "森林"],
  biome_snow: ["白雪", "地下白雪", "暴雪", "雪原", "冰雪"],
  biome_desert: ["沙漠", "地下沙漠", "沙尘暴"],
  biome_jungle: ["丛林", "地下丛林"],
  biome_corruption: ["腐化之地", "地下腐化之地", "腐化寒冰", "腐化沙漠", "腐化沙漠洞穴"],
  biome_crimson: ["猩红之地", "地下猩红之地", "猩红寒冰", "猩红沙漠", "猩红沙漠洞穴"],
  biome_hallow: ["神圣之地", "地下神圣之地", "神圣寒冰", "神圣沙漠", "神圣沙漠洞穴"],
  biome_ocean: ["海洋"],
  biome_mushroom: ["地表蘑菇", "地下蘑菇", "发光蘑菇地"],
  biome_granite: ["花岗岩"],
  biome_marble: ["大理石"],
  biome_dungeon: ["地牢"],
  biome_temple: ["神庙", "丛林神庙"],
  biome_spider: ["蜘蛛窝", "蜘蛛洞"],
  biome_cavern: ["洞穴", "地下"],
  biome_underworld: ["地狱"],
  biome_sunken_sea: ["沉沦之海", "蛤巢"],
  biome_sulphur_sea: ["硫磺海", "酸雨"],
  biome_abyss: ["硫海深处", "浑浊污水", "热泉", "虚空"],
  biome_astral: ["星辉瘟疫", "地下星辉瘟疫", "星幻沙漠地表"],
  biome_crag: ["硫火之崖"],
  biome_aquatic_depths: ["深海", "水生深渊"],
  struct_sky_islands: ["天空"],
  meteorite: ["流星"],
};

const byPlace = new Map(Object.entries(PLACES).flatMap(([id, names]) => names.map((name) => [name, id] as const)));
/** 出没地在地图上的 id。血月、入侵这类事件没有固定的地方。 */
export const placeId = (name: string): string | undefined => byPlace.get(name);
/** 正文里能认出来的地名。两个字的多半只是在说环境，不做成条目。 */
export const PLACE_NAMES: readonly string[] = [...byPlace.keys()].filter((name) => name.length > 2);
/** 图鉴里按出没地搜怪物时用的名字 */
export const placesOf = (id: string): readonly string[] => PLACES[id] ?? [];
