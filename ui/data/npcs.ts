// 城镇 NPC 的入住条件、邻居与群系偏好，以及每座晶塔的室友组合。
// 有哪些 NPC、他们的喜好和售货以游戏里导出的为准，这里手写的只补充入住说明；没有导出过时才全用手写的。
// 手写名单的顺序必须和 C# 的 TownNpcs（AkashicPortraits.cs）一致，旧资料的头像按下标取。
import { getTownNpcs, type ModCount } from "../bridge.ts";
import { modId, type ModKey } from "../mods.ts";

export interface PylonGroup {
  npcs: readonly string[];
  /** 同住时每个人的售价倍率，与 npcs 一一对应。 */
  prices: readonly number[];
  /** 会卖这座晶塔的人。 */
  sellers: readonly string[];
  why: readonly (readonly string[])[];
}

export interface Pylon {
  id: string;
  name: string;
  modKey: ModKey;
  place: string;
  /** happy：售价不高于 90% 才卖；any：住在当地就卖；find：不卖，只能在世界里找到。 */
  rule: "happy" | "any" | "find";
  combos: readonly PylonGroup[];
}

interface WrittenNpc extends Omit<TownNpc, "mod"> {
  modKey: ModKey;
}

export interface TownNpc {
  name: string;
  /** 模组的内部名 */
  mod: string;
  /** 游戏里的种类，手写的没有 */
  type?: number;
  head?: boolean;
  /** 只是路过，不会搬来住 */
  visitor?: boolean;
  condition: string;
  detail: string;
  items?: readonly { name: string; tag?: string }[];
  bosses?: readonly string[];
  goods: readonly string[];
  love: readonly string[];
  like: readonly string[];
  dislike: readonly string[];
  hate: readonly string[];
  biomes: readonly string[];
  avoid: readonly string[];
}

/** 从不卖晶塔，只能当邻居。 */
export const NO_PYLON_SHOP: readonly string[] = ["向导", "圣诞老人", "护士", "渔夫", "税官", "酒馆老板"];

export const PYLONS: readonly Pylon[] = [
  {
    id: "forest",
    name: "森林晶塔",
    modKey: "vanilla",
    place: "森林",
    rule: "happy",
    combos: [
      {
        npcs: ["动物学家", "高尔夫球手", "商人"],
        prices: [0.84, 0.94, 0.84],
        sellers: ["动物学家", "商人"],
        why: [
          ["喜欢 高尔夫球手", "喜欢这里"],
          ["喜欢 动物学家", "不喜欢 商人", "喜欢这里"],
          ["喜欢 高尔夫球手", "喜欢这里"],
        ],
      },
      {
        npcs: ["高尔夫球手", "动物学家", "鞋匠"],
        prices: [0.84, 0.84, 0.75],
        sellers: ["高尔夫球手", "动物学家", "鞋匠"],
        why: [
          ["喜欢 动物学家", "喜欢这里"],
          ["喜欢 高尔夫球手", "喜欢这里"],
          ["最爱 高尔夫球手", "最爱 动物学家", "喜欢这里"],
        ],
      },
      {
        npcs: ["向导", "服装商", "迷途僵尸"],
        prices: [0.84, 0.95, 0.75],
        sellers: ["迷途僵尸"],
        why: [
          ["喜欢 服装商", "喜欢这里"],
          [],
          ["最爱 向导", "喜欢 服装商", "喜欢这里"],
        ],
      },
    ],
  },
  {
    id: "snow",
    name: "雪原晶塔",
    modKey: "vanilla",
    place: "雪原",
    rule: "happy",
    combos: [
      {
        npcs: ["哥布林工匠", "机械师"],
        prices: [0.84, 0.79],
        sellers: ["哥布林工匠", "机械师"],
        why: [
          ["最爱 机械师"],
          ["最爱 哥布林工匠", "喜欢这里"],
        ],
      },
      {
        npcs: ["哥布林工匠", "机械师", "赏金猎人"],
        prices: [0.84, 0.79, 0.89],
        sellers: ["哥布林工匠", "机械师", "赏金猎人"],
        why: [
          ["最爱 机械师"],
          ["最爱 哥布林工匠", "喜欢这里"],
          ["喜欢这里"],
        ],
      },
      {
        npcs: ["机械师", "哥布林工匠", "大法师"],
        prices: [0.79, 0.84, 0.89],
        sellers: ["机械师", "哥布林工匠", "大法师"],
        why: [
          ["最爱 哥布林工匠", "喜欢这里"],
          ["最爱 机械师"],
          ["喜欢这里"],
        ],
      },
    ],
  },
  {
    id: "desert",
    name: "沙漠晶塔",
    modKey: "vanilla",
    place: "沙漠",
    rule: "happy",
    combos: [
      { npcs: ["军火商", "护士"], prices: [0.79, 0.84], sellers: ["军火商"], why: [["最爱 护士", "喜欢这里"], ["最爱 军火商"]] },
      {
        npcs: ["军火商", "护士", "荒漠侍僧"],
        prices: [0.79, 0.84, 0.84],
        sellers: ["军火商", "荒漠侍僧"],
        why: [
          ["最爱 护士", "喜欢这里"],
          ["最爱 军火商"],
          ["喜欢 护士", "喜欢这里"],
        ],
      },
      {
        npcs: ["哥布林工匠", "机械师", "强盗"],
        prices: [0.84, 0.84, 0.84],
        sellers: ["哥布林工匠", "机械师", "强盗"],
        why: [
          ["最爱 机械师"],
          ["最爱 哥布林工匠"],
          ["喜欢 哥布林工匠", "喜欢这里"],
        ],
      },
    ],
  },
  {
    id: "jungle",
    name: "丛林晶塔",
    modKey: "vanilla",
    place: "丛林",
    rule: "happy",
    combos: [
      {
        npcs: ["树妖", "巫医", "油漆工"],
        prices: [0.84, 0.84, 0.79],
        sellers: ["树妖", "巫医", "油漆工"],
        why: [
          ["喜欢 巫医", "喜欢这里"],
          ["喜欢 树妖", "喜欢这里"],
          ["最爱 树妖", "喜欢这里"],
        ],
      },
      {
        npcs: ["树妖", "巫医", "德鲁伊"],
        prices: [0.84, 0.84, 0.84],
        sellers: ["树妖", "巫医", "德鲁伊"],
        why: [
          ["喜欢 巫医", "喜欢这里"],
          ["喜欢 树妖", "喜欢这里"],
          ["喜欢 树妖", "喜欢这里"],
        ],
      },
      {
        npcs: ["树妖", "油漆工", "德鲁伊"],
        prices: [0.89, 0.79, 0.84],
        sellers: ["树妖", "油漆工", "德鲁伊"],
        why: [
          ["喜欢这里"],
          ["最爱 树妖", "喜欢这里"],
          ["喜欢 树妖", "喜欢这里"],
        ],
      },
    ],
  },
  {
    id: "ocean",
    name: "海洋晶塔",
    modKey: "vanilla",
    place: "海洋",
    rule: "happy",
    combos: [
      {
        npcs: ["发型师", "染料商", "渔夫"],
        prices: [0.79, 0.95, 0.89],
        sellers: ["发型师"],
        why: [
          ["最爱 染料商", "喜欢这里"],
          [],
          ["喜欢这里"],
        ],
      },
      {
        npcs: ["派对女孩", "海盗", "潜水员"],
        prices: [0.95, 0.89, 0.75],
        sellers: ["海盗", "潜水员"],
        why: [
          [],
          ["喜欢这里"],
          ["最爱 派对女孩", "喜欢 海盗", "喜欢这里"],
        ],
      },
      {
        npcs: ["发型师", "海盗", "海王"],
        prices: [0.84, 0.95, 0.84],
        sellers: ["发型师", "海王"],
        why: [
          ["喜欢 海盗", "喜欢这里"],
          ["不喜欢 发型师", "喜欢这里"],
          ["喜欢 海盗", "喜欢这里"],
        ],
      },
    ],
  },
  {
    id: "cavern",
    name: "洞穴晶塔",
    modKey: "vanilla",
    place: "洞穴",
    rule: "happy",
    combos: [
      {
        npcs: ["爆破专家", "酒馆老板", "服装商"],
        prices: [0.79, 0.84, 0.89],
        sellers: ["爆破专家", "服装商"],
        why: [
          ["最爱 酒馆老板", "喜欢这里"],
          ["最爱 爆破专家"],
          ["喜欢这里"],
        ],
      },
      {
        npcs: ["爆破专家", "酒馆老板", "铁匠"],
        prices: [0.79, 0.84, 0.79],
        sellers: ["爆破专家", "铁匠"],
        why: [
          ["最爱 酒馆老板", "喜欢这里"],
          ["最爱 爆破专家"],
          ["最爱 爆破专家", "喜欢这里"],
        ],
      },
      {
        npcs: ["哥布林工匠", "铁匠", "武器大师"],
        prices: [0.89, 0.84, 0.84],
        sellers: ["哥布林工匠", "铁匠", "武器大师"],
        why: [
          ["喜欢这里"],
          ["喜欢 武器大师", "喜欢这里"],
          ["喜欢 哥布林工匠", "喜欢这里"],
        ],
      },
    ],
  },
  {
    id: "hallow",
    name: "神圣晶塔",
    modKey: "vanilla",
    place: "神圣",
    rule: "happy",
    combos: [
      {
        npcs: ["派对女孩", "巫师", "护士"],
        prices: [0.79, 0.89, 0.89],
        sellers: ["派对女孩", "巫师"],
        why: [
          ["最爱 巫师", "喜欢这里"],
          ["喜欢这里"],
          ["不喜欢 派对女孩", "喜欢 巫师", "喜欢这里"],
        ],
      },
      {
        npcs: ["护士", "军火商", "牧师"],
        prices: [0.79, 0.84, 0.89],
        sellers: ["军火商", "牧师"],
        why: [
          ["最爱 军火商", "喜欢这里"],
          ["最爱 护士"],
          ["喜欢这里"],
        ],
      },
      {
        npcs: ["发型师", "巫医", "牧师"],
        prices: [0.95, 1.01, 0.79],
        sellers: ["牧师"],
        why: [
          [],
          ["不喜欢这里"],
          ["喜欢 发型师", "喜欢 巫医", "喜欢这里"],
        ],
      },
    ],
  },
  {
    id: "mushroom",
    name: "蘑菇晶塔",
    modKey: "vanilla",
    place: "蘑菇",
    rule: "happy",
    combos: [
      {
        npcs: ["松露人", "向导", "树妖"],
        prices: [0.75, 0.95, 0.89],
        sellers: ["松露人", "树妖"],
        why: [
          ["最爱 向导", "喜欢 树妖", "喜欢这里"],
          [],
          ["喜欢 松露人"],
        ],
      },
      { npcs: ["松露人", "厨师"], prices: [0.89, 0.84], sellers: ["松露人", "厨师"], why: [["喜欢这里"], ["喜欢 松露人", "喜欢这里"]] },
      {
        npcs: ["松露人", "树妖", "厨师"],
        prices: [0.84, 0.89, 0.84],
        sellers: ["松露人", "树妖", "厨师"],
        why: [
          ["喜欢 树妖", "喜欢这里"],
          ["喜欢 松露人"],
          ["喜欢 松露人", "喜欢这里"],
        ],
      },
    ],
  },
  {
    id: "sulphur",
    name: "硫磺海晶塔",
    modKey: "calamity",
    place: "硫磺海",
    rule: "any",
    combos: [
      { npcs: ["海王", "海盗"], prices: [0.89, 0.95], sellers: ["海王", "海盗"], why: [["喜欢 海盗"], []] },
      { npcs: ["潜水员", "派对女孩"], prices: [0.84, 0.95], sellers: ["潜水员", "派对女孩"], why: [["最爱 派对女孩"], []] },
    ],
  },
  {
    id: "sunken",
    name: "沉沦海晶塔",
    modKey: "calamity",
    place: "沉沦之海",
    rule: "any",
    combos: [
      { npcs: ["海王", "海盗"], prices: [0.89, 0.95], sellers: ["海王", "海盗"], why: [["喜欢 海盗"], []] },
      { npcs: ["铁匠", "爆破专家"], prices: [0.84, 0.95], sellers: ["铁匠", "爆破专家"], why: [["最爱 爆破专家"], []] },
    ],
  },
  {
    id: "astral",
    name: "星辉地晶塔",
    modKey: "calamity",
    place: "星辉瘟疫",
    rule: "any",
    combos: [
      { npcs: ["大法师", "巫师"], prices: [0.89, 0.95], sellers: ["大法师", "巫师"], why: [["喜欢 巫师"], []] },
      {
        npcs: ["哥布林工匠", "机械师", "强盗"],
        prices: [0.84, 0.84, 0.89],
        sellers: ["哥布林工匠", "机械师", "强盗"],
        why: [
          ["最爱 机械师"],
          ["最爱 哥布林工匠"],
          ["喜欢 哥布林工匠"],
        ],
      },
    ],
  },
  { id: "crags", name: "硫火崖晶塔", modKey: "calamity", place: "硫火之崖", rule: "find", combos: [] },
];

const WRITTEN: readonly WrittenNpc[] = [
  {
    name: "商人",
    modKey: "vanilla",
    condition: "所有玩家背包合计持有至少 50 枚银币 + 有空房",
    detail: "前期开地表木箱、砸罐子或击杀史莱姆即可凑齐 50 银币；也可出售多余矿石/宝石快速达标。",
    items: [
      { name: "银币", tag: "持有≥50" },
    ],
    goods: ["猪猪存钱罐", "铁砧"],
    love: [],
    like: ["高尔夫球手", "护士"],
    dislike: ["税官"],
    hate: ["渔夫"],
    biomes: ["森林"],
    avoid: ["沙漠"],
  },
  {
    name: "护士",
    modKey: "vanilla",
    condition: "生命上限 > 100（吃过至少 1 颗生命水晶）+ 商人已入住 + 有空房",
    detail: "生命水晶可在地下/洞穴层用镐挖取（可去「地脉占卜 → 生命水晶」查看精确点位），使用 1 颗即可触发入住。",
    items: [
      { name: "生命水晶", tag: "占卜/使用" },
    ],
    goods: ["生命水晶"],
    love: ["军火商"],
    like: ["巫师"],
    dislike: ["派对女孩", "树妖"],
    hate: ["动物学家"],
    biomes: ["神圣"],
    avoid: ["雪原"],
  },
  {
    name: "军火商",
    modKey: "vanilla",
    condition: "背包持有任意枪械或子弹（如火枪 / 夺命枪）+ 有空房",
    detail: "用锤子或炸弹敲碎腐化之地「暗影珠」必掉火枪，敲碎猩红之地「猩红之心」必掉夺命枪（均附赠子弹），拿在背包即可触发。",
    items: [
      { name: "火枪", tag: "敲暗影珠" },
      { name: "夺命枪", tag: "敲猩红之心" },
      { name: "炸弹", tag: "炸邪恶石" },
    ],
    goods: ["迷你鲨"],
    love: ["护士"],
    like: ["蒸汽朋克人"],
    dislike: ["高尔夫球手"],
    hate: ["爆破专家"],
    biomes: ["沙漠"],
    avoid: ["雪原"],
  },
  {
    name: "树妖",
    modKey: "vanilla",
    condition: "击败克苏鲁之眼 / 世吞 / 克脑 / 骷髅王任意一位 + 有空房",
    detail: "最快捷方式：在恶魔/猩红祭坛用 6 个晶状体合成「可疑眼球」，夜晚地表召唤并击败克苏鲁之眼。",
    items: [
      { name: "可疑眼球", tag: "合成召唤" },
      { name: "蠕虫诱饵", tag: "合成召唤" },
      { name: "血腥脊椎", tag: "合成召唤" },
    ],
    bosses: ["eye_of_cthulhu", "eow_boc", "skeletron"],
    goods: ["丛林晶塔"],
    love: [],
    like: ["巫医", "松露人"],
    dislike: ["渔夫"],
    hate: ["高尔夫球手"],
    biomes: ["丛林"],
    avoid: ["沙漠"],
  },
  {
    name: "向导",
    modKey: "vanilla",
    condition: "创建世界默认自带（死亡后白天有合格空房自动复活）",
    detail: "合格空房标准：宽≥6高≥10 封闭实体墙 + 背景墙 + 门 + 光源（火把）+ 桌（木桌/工作台）+ 椅（木椅）。",
    items: [
      { name: "木材", tag: "建房" },
      { name: "木桌", tag: "合成" },
      { name: "木椅", tag: "合成" },
      { name: "火把", tag: "合成" },
    ],
    goods: ["木材", "火把"],
    love: [],
    like: ["服装商", "动物学家"],
    dislike: ["蒸汽朋克人"],
    hate: ["油漆工"],
    biomes: ["森林"],
    avoid: ["海洋"],
  },
  {
    name: "爆破专家",
    modKey: "vanilla",
    condition: "背包持有任意爆炸物（炸弹 / 手榴弹 / 雷管）+ 商人已入住 + 有空房",
    detail: "砸地下陶罐或开地下宝箱即可捡到炸弹/手榴弹；放到背包（非存钱罐）等待白天即可入住。",
    items: [
      { name: "炸弹", tag: "背包持有" },
      { name: "手榴弹", tag: "背包持有" },
    ],
    goods: ["炸弹"],
    love: ["酒馆老板"],
    like: ["机械师"],
    dislike: ["哥布林工匠", "军火商"],
    hate: [],
    biomes: ["洞穴"],
    avoid: ["海洋"],
  },
  {
    name: "服装商",
    modKey: "vanilla",
    condition: "击败地牢「骷髅王」后自动解除诅咒入住 + 有空房",
    detail: "夜晚前往地图一侧的地牢入口与老人对话选「诅咒」召唤骷髅王；击败后老人恢复为服装商，只要有空房就会自动入住。",
    bosses: ["skeletron"],
    goods: ["红帽"],
    love: ["松露人"],
    like: ["税官"],
    dislike: ["护士"],
    hate: ["机械师"],
    biomes: ["洞穴"],
    avoid: ["神圣"],
  },
  {
    name: "哥布林工匠",
    modKey: "vanilla",
    condition: "击败「哥布林军队」入侵事件后，在洞穴层解救「受缚哥布林」",
    detail: "事件触发：① 生命≥200 且敲碎过至少 1 颗暗影珠/猩红之心后每天黎明概率自然入侵；② 在地图两侧海洋附近击杀哥布林侦察兵获取「破布」，在织布机合成「哥布林战旗」主动召唤！击败后带狩猎药水去洞穴层对话解救。",
    items: [
      { name: "哥布林战旗", tag: "合成召唤事件" },
      { name: "破布", tag: "海边侦察兵掉" },
    ],
    goods: ["工匠作坊", "火箭靴"],
    love: ["机械师"],
    like: ["染料商"],
    dislike: ["服装商"],
    hate: ["发型师"],
    biomes: ["洞穴"],
    avoid: ["丛林"],
  },
  {
    name: "巫师",
    modKey: "vanilla",
    condition: "击败血肉墙进入困难模式（肉后）后，在洞穴层解救「受缚巫师」",
    detail: "先在地狱击杀巫毒恶魔拿「向导巫毒娃娃」投入岩浆击败血肉墙进入肉后，随后在洞穴层/地牢附近遇到受缚巫师右键解救即可。",
    items: [
      { name: "向导巫毒娃娃", tag: "投入岩浆召肉山" },
    ],
    bosses: ["wall_of_flesh"],
    goods: ["神圣晶塔"],
    love: ["高尔夫球手"],
    like: ["商人"],
    dislike: ["巫医"],
    hate: ["机器侠"],
    biomes: ["神圣"],
    avoid: ["海洋"],
  },
  {
    name: "机械师",
    modKey: "vanilla",
    condition: "击败「骷髅王」后，进入地牢解救「受缚机械师」",
    detail: "夜晚前往地图一侧的地牢入口，与老人对话选择「诅咒」召唤骷髅王；击败后即可安全深入地牢寻找被捆绑的机械师并右键解救。",
    bosses: ["skeletron"],
    goods: ["传送机"],
    love: ["哥布林工匠"],
    like: ["机器侠"],
    dislike: ["军火商"],
    hate: ["服装商"],
    biomes: ["雪原"],
    avoid: ["洞穴"],
  },
  {
    name: "圣诞老人",
    modKey: "vanilla",
    condition: "圣诞节期间击败雪人军团 + 有空房",
    detail: "只在圣诞节期间入住。",
    goods: [],
    love: [],
    like: [],
    dislike: [],
    hate: ["税官"],
    biomes: ["雪原"],
    avoid: ["沙漠"],
  },
  {
    name: "松露人",
    modKey: "vanilla",
    condition: "困难模式（肉后）且在「地表高度」建有发光蘑菇群系合格房屋",
    detail: "用地表以上至少 100 格「泥块」铺路，种上地下蘑菇区采集的「蘑菇草种子」（或直接用树妖在蘑菇区买的种子）待其蔓延至背景变黑、音乐切换后建房即可入住！",
    items: [
      { name: "泥块", tag: "铺设≥100格" },
      { name: "蘑菇草种子", tag: "地下发光蘑菇掉" },
      { name: "发光蘑菇", tag: "群系特征" },
    ],
    bosses: ["wall_of_flesh"],
    goods: ["自动锤炼机", "蘑菇晶塔"],
    love: ["向导"],
    like: ["树妖"],
    dislike: ["服装商"],
    hate: ["巫医"],
    biomes: ["蘑菇"],
    avoid: [],
  },
  {
    name: "蒸汽朋克人",
    modKey: "vanilla",
    condition: "击败任意一位机械三王（毁灭者 / 双子魔眼 / 机械骷髅王）+ 有空房",
    detail: "肉后在秘银砧/山铜砧合成「机械蠕虫 / 机械魔眼 / 机械骷髅头」于夜晚召唤并击败任意一个即可入住，必买环境改造枪与传送机。",
    items: [
      { name: "机械蠕虫", tag: "合成召唤" },
      { name: "机械魔眼", tag: "合成召唤" },
      { name: "机械骷髅头", tag: "合成召唤" },
    ],
    bosses: ["mech_bosses"],
    goods: ["环境改造枪", "传送机"],
    love: ["机器侠"],
    like: ["油漆工"],
    dislike: ["派对女孩", "巫师", "树妖"],
    hate: [],
    biomes: ["沙漠"],
    avoid: ["丛林"],
  },
  {
    name: "染料商",
    modKey: "vanilla",
    condition: "背包持有任意染料或染料植物 + 已入住 ≥ 4 位 NPC（或击败任一早期 Boss）+ 有空房",
    detail: "地表采摘黄色万寿菊、蓝莓、粉仙人掌果或沙漠奇异植物放背包即可触发入住；常驻沙漠或海洋搭配发型师卖晶塔。",
    bosses: ["eye_of_cthulhu"],
    goods: ["染缸"],
    love: [],
    like: ["军火商", "油漆工"],
    dislike: ["蒸汽朋克人"],
    hate: ["海盗"],
    biomes: ["沙漠"],
    avoid: ["森林"],
  },
  {
    name: "派对女孩",
    modKey: "vanilla",
    condition: "世界已入住至少 14 位城镇 NPC + 有空房（每天早晨概率入住）",
    detail: "无需特定 Boss，只要城镇总人数达到 14 位并留有空房，每天白天会有概率自动入住；与巫师同住神圣之地可直接买神圣晶塔。",
    goods: ["泡泡机", "神圣晶塔"],
    love: ["巫师", "动物学家"],
    like: ["发型师"],
    dislike: ["商人"],
    hate: ["税官"],
    biomes: ["神圣"],
    avoid: ["洞穴"],
  },
  {
    name: "机器侠",
    modKey: "vanilla",
    condition: "击败世纪之花 + 有空房",
    detail: "",
    bosses: ["plantera"],
    goods: ["头足类头盔", "头足类护胫", "头足类衣服", "震荡弹头", "梦想扩音器", "异常面具", "异常裤子", "异常衬衫"],
    love: [],
    like: ["发型师", "海盗", "蒸汽朋克人"],
    dislike: ["动物学家"],
    hate: ["巫师"],
    biomes: ["雪原"],
    avoid: ["丛林"],
  },
  {
    name: "油漆工",
    modKey: "vanilla",
    condition: "世界已有至少 8 位城镇 NPC（含老人/向导/宠物）+ 有空房",
    detail: "前期多盖几间空房把商人、护士、爆破专家、军火商、树妖、渔夫、动物学家招齐后就会自动入住，与树妖/巫医同住丛林可满快乐度。",
    goods: ["漆刷", "涂漆滚刷"],
    love: ["树妖"],
    like: ["派对女孩"],
    dislike: ["机器侠", "松露人"],
    hate: [],
    biomes: ["丛林"],
    avoid: ["森林"],
  },
  {
    name: "巫医",
    modKey: "vanilla",
    condition: "击败地下丛林「蜂王」+ 有空房（召唤师与吹箭流必招）",
    detail: "前往地下丛林找到蜂巢（可在「地脉占卜 → 遗迹结构」定位），破坏其中的幼虫直接召唤蜂王；也可用蜂蜜块+蜂刺+蜂巢+黑曜石合成「憎恶之蜂」在丛林随时召唤。",
    items: [
      { name: "憎恶之蜂", tag: "合成召唤" },
    ],
    goods: ["甲虫莎草纸"],
    love: [],
    like: ["树妖", "向导"],
    dislike: ["护士"],
    hate: ["松露人"],
    biomes: ["丛林"],
    avoid: ["神圣"],
  },
  {
    name: "海盗",
    modKey: "vanilla",
    condition: "击败海盗入侵 + 有空房",
    detail: "困难模式事件。",
    items: [
      { name: "海盗地图" },
    ],
    goods: ["灼炎炮弹", "迈达斯之槌", "剑士靴", "剑士帽", "剑士长袍", "船长刺剑"],
    love: ["渔夫"],
    like: ["酒馆老板"],
    dislike: ["发型师"],
    hate: ["向导"],
    biomes: ["海洋"],
    avoid: ["洞穴"],
  },
  {
    name: "发型师",
    modKey: "vanilla",
    condition: "在地下「蜘蛛洞」找到被蛛网困住的发型师并右键解救",
    detail: "无前置 Boss 要求！在洞穴层遇到大量蜘蛛网的蜘蛛巢穴时，带狩猎药水或生命体分析机即可发现被困的发型师，右键对话解救后有空房即入住。",
    goods: ["海洋晶塔"],
    love: ["染料商"],
    like: ["海盗"],
    dislike: ["酒馆老板"],
    hate: ["哥布林工匠"],
    biomes: ["海洋"],
    avoid: ["雪原"],
  },
  {
    name: "渔夫",
    modKey: "vanilla",
    condition: "在地图最左或最右两侧的「海洋」沙滩/水面唤醒沉睡的渔夫",
    detail: "开局即可直接跑到地图边缘的海洋沙滩，右键唤醒熟睡的渔夫并留出空房即可入住；每天可接钓鱼任务换取渔夫装备与海洋晶塔。",
    items: [
      { name: "木钓竿", tag: "工作台合成" },
    ],
    goods: ["木钓竿", "海洋晶塔"],
    love: [],
    like: ["派对女孩", "爆破专家", "税官"],
    dislike: [],
    hate: ["酒馆老板"],
    biomes: ["海洋"],
    avoid: ["沙漠"],
  },
  {
    name: "税官",
    modKey: "vanilla",
    condition: "净化受折磨的灵魂 + 有空房",
    detail: "困难模式在地狱对它使用净化粉。",
    items: [
      { name: "净化粉" },
    ],
    goods: [],
    love: ["商人"],
    like: ["派对女孩"],
    dislike: ["爆破专家", "机械师"],
    hate: ["圣诞老人"],
    biomes: ["雪原"],
    avoid: ["神圣"],
  },
  {
    name: "酒馆老板",
    modKey: "vanilla",
    condition: "击败「世界吞噬怪 / 克苏鲁之脑」后，在地表或地下随机唤醒昏迷的男子",
    detail: "先合成「蠕虫诱饵」或「血腥脊椎」（或敲碎 3 颗暗影珠/猩红之心）击败世吞/克脑，之后探索世界时发现昏迷的酒馆老板右键对话即可入住，与爆破专家同住洞穴可秒卖洞穴晶塔！",
    items: [
      { name: "蠕虫诱饵", tag: "合成召唤" },
      { name: "血腥脊椎", tag: "合成召唤" },
    ],
    bosses: ["eow_boc"],
    goods: ["麦芽酒"],
    love: ["爆破专家"],
    like: ["哥布林工匠"],
    dislike: ["向导"],
    hate: ["染料商"],
    biomes: ["神圣"],
    avoid: ["雪原"],
  },
  {
    name: "高尔夫球手",
    modKey: "vanilla",
    condition: "在「地下沙漠」探索并右键对话解救高尔夫球手",
    detail: "无前置 Boss 要求！深入沙漠地底（注意蚁狮与滚动仙人掌），搭配生命体分析机或狩猎药水可快速发现他，解救后有空房即入住。",
    goods: ["高尔夫球"],
    love: ["渔夫"],
    like: ["油漆工", "动物学家"],
    dislike: ["海盗"],
    hate: ["商人"],
    biomes: ["森林"],
    avoid: ["洞穴"],
  },
  {
    name: "动物学家",
    modKey: "vanilla",
    condition: "怪物图鉴完成度达到 10%（约解锁 54 种生物/NPC）+ 有空房",
    detail: "多在森林、沙漠、雪原、丛林与夜晚击杀不同小怪，并与已入住的城镇 NPC 对话即可很快凑够 10% 图鉴进度。",
    goods: ["皮鞭", "森林晶塔"],
    love: ["巫医"],
    like: ["高尔夫球手"],
    dislike: ["渔夫"],
    hate: ["军火商"],
    biomes: ["森林"],
    avoid: ["沙漠"],
  },
  {
    name: "公主",
    modKey: "vanilla",
    condition: "其他城镇 NPC 全部入住 + 有空房",
    detail: "喜欢和所有人同住，3 人以上也不会拥挤。",
    goods: ["虹彩之怒", "灯笼中枢", "宽恕"],
    love: [],
    like: [],
    dislike: [],
    hate: [],
    biomes: [],
    avoid: [],
  },
  {
    name: "大法师",
    modKey: "calamity",
    condition: "击败极地之灵 + 有空房",
    detail: "击败后入住。",
    bosses: ["cryogen"],
    goods: ["永冻秘药", "魔法围巾帽", "血之符文", "霜冻天塔柱", "北极熊爪", "恐寒症", "冰锥三叉戟", "凛冬之怒"],
    love: [],
    like: ["巫师"],
    dislike: ["机器侠"],
    hate: [],
    biomes: ["雪原"],
    avoid: ["沙漠"],
  },
  {
    name: "强盗",
    modKey: "calamity",
    condition: "背包或随身储存里有铂金币 + 有空房",
    detail: "攒够 1 枚铂金币即可，放在猪猪存钱罐里也算。",
    items: [
      { name: "铂金币" },
    ],
    goods: ["浴火龙鳞", "虚空掠夺者", "精准手套", "鲁莽手套", "冰点滴", "老旧骰子", "敬天神盗盒", "猫眼石"],
    love: [],
    like: ["哥布林工匠"],
    dislike: ["树妖"],
    hate: [],
    biomes: ["沙漠"],
    avoid: ["丛林"],
  },
  {
    name: "硫磺火女巫",
    modKey: "calamity",
    condition: "击败至尊灾厄 + 有空房",
    detail: "灾厄终局才会入住。",
    bosses: ["supreme_calamitas"],
    goods: [],
    love: [],
    like: ["服装商"],
    dislike: ["派对女孩"],
    hate: [],
    biomes: ["森林"],
    avoid: ["硫火之崖"],
  },
  {
    name: "海王",
    modKey: "calamity",
    condition: "击败荒漠灾虫 + 击败巨像蛤 + 有空房",
    detail: "巨像蛤在沉沦之海，击败荒漠灾虫后开放。",
    bosses: ["desert_scourge"],
    goods: ["血蠕虫", "清道夫", "海王三叉戟", "螺壳重弓", "沙钱", "夹贝", "附魔海螺", "珊瑚召唤杖"],
    love: [],
    like: ["海盗"],
    dislike: ["爆破专家"],
    hate: ["渔夫"],
    biomes: ["海洋"],
    avoid: ["沙漠"],
  },
  {
    name: "铁匠",
    modKey: "thorium",
    condition: "击败克苏鲁之眼 + 有空房",
    detail: "",
    bosses: ["eye_of_cthulhu"],
    goods: ["奥术盔甲锻铸台", "守卫之靴", "守卫斗篷", "守卫假发", "超级铁砧", "战争铸造者", "世界引擎", "铁匠围裙"],
    love: ["爆破专家"],
    like: ["武器大师"],
    dislike: ["赏金猎人"],
    hate: [],
    biomes: ["洞穴"],
    avoid: [],
  },
  {
    name: "鞋匠",
    modKey: "thorium",
    condition: "背包或身上有任意鞋类饰品 + 有空房",
    detail: "赫尔墨斯靴这类就行。",
    items: [
      { name: "赫尔墨斯靴" },
    ],
    goods: ["蜜蜂靴", "震地靴", "浮流靴", "生命恢复靴", "悬浮靴", "仪仗靴", "熔渣重踏", "钢钉靴"],
    love: ["动物学家", "高尔夫球手"],
    like: ["牧师"],
    dislike: ["德鲁伊", "树妖", "渔夫"],
    hate: ["护士"],
    biomes: ["森林"],
    avoid: ["海洋"],
  },
  {
    name: "迷途僵尸",
    modKey: "thorium",
    condition: "击败缝合人 + 有空房",
    detail: "缝合人是瑟银的血月小 Boss。",
    goods: ["远古护身符", "灵魂炸弹", "新鲜大脑", "虚幻玻璃", "腐烂孢子", "鲜血祭坛", "德古拉之牙", "恐怖指针"],
    love: ["向导"],
    like: ["服装商"],
    dislike: ["牧师"],
    hate: [],
    biomes: ["森林"],
    avoid: ["雪原"],
  },
  {
    name: "厨师",
    modKey: "thorium",
    condition: "击败史莱姆王 + 有空房",
    detail: "",
    bosses: ["king_slime"],
    goods: ["蛋黄酱", "血腥泡菜", "蓝莓挞", "蓝纹奶酪", "胡萝卜饼干", "樱桃派", "气茶", "埃特尼亚烈酒"],
    love: ["圣诞老人"],
    like: ["松露人"],
    dislike: ["渔夫"],
    hate: ["机器侠"],
    biomes: ["蘑菇"],
    avoid: ["洞穴"],
  },
  {
    name: "荒漠侍僧",
    modKey: "thorium",
    condition: "击败惊雷王鹰 + 有空房",
    detail: "",
    bosses: ["grand_thunder_bird"],
    goods: ["沙海穿梭者头冠", "仙人掌果", "荒漠侍僧的鞋子", "荒漠侍僧的斗篷", "荒漠侍僧的头巾", "荒漠侍僧的束腰外衣", "第八灾", "苦无"],
    love: [],
    like: ["护士", "牧师"],
    dislike: ["海盗"],
    hate: ["哥布林工匠", "巫医", "武器大师"],
    biomes: ["沙漠"],
    avoid: ["丛林"],
  },
  {
    name: "潜水员",
    modKey: "thorium",
    condition: "击败水母皇后 + 有空房",
    detail: "",
    bosses: ["queen_jellyfish"],
    goods: ["高压水泵", "涡流", "鱼饵", "潜水员头盔", "潜水员护胫", "潜水员服装", "电鳗杖", "小鱼雷"],
    love: ["派对女孩"],
    like: ["海盗"],
    dislike: ["渔夫"],
    hate: [],
    biomes: ["海洋"],
    avoid: ["沙漠"],
  },
  {
    name: "德鲁伊",
    modKey: "thorium",
    condition: "击败绝命花 + 有空房",
    detail: "绝命花是瑟银的丛林小 Boss。",
    goods: ["海藻种子", "马虎狼面具", "马虎狼长裤", "马虎狼衬衫", "红狼裤", "红狼面具", "红狼衬衫", "生命扩散仪"],
    love: [],
    like: ["树妖"],
    dislike: ["爆破专家"],
    hate: ["蒸汽朋克人"],
    biomes: ["丛林"],
    avoid: ["雪原"],
  },
  {
    name: "牧师",
    modKey: "thorium",
    condition: "击败英灵遗骸 + 有空房",
    detail: "",
    bosses: ["buried_champion"],
    goods: ["生命之水", "古神法杖", "净化者帽", "净化者鞋", "净化者戒指", "净化者制服", "华贵之叶", "灵魂箭"],
    love: [],
    like: ["发型师", "巫医"],
    dislike: ["武器大师", "税官"],
    hate: [],
    biomes: ["神圣"],
    avoid: ["洞穴"],
  },
  {
    name: "赏金猎人",
    modKey: "thorium",
    condition: "击败克苏鲁之眼 + 有空房",
    detail: "",
    bosses: ["eye_of_cthulhu"],
    goods: ["诅咒之锤", "深海阎王之宝盒", "蛛灵恩典", "无瑕之蛹", "闪光圣杯", "弑神者", "阴森祭坛", "寒冰之凝"],
    love: ["酒馆老板"],
    like: ["向导", "发型师"],
    dislike: ["染料商"],
    hate: ["荒漠侍僧"],
    biomes: ["雪原"],
    avoid: ["森林"],
  },
  {
    name: "武器大师",
    modKey: "thorium",
    condition: "击败堕落注视者 + 有空房",
    detail: "",
    bosses: ["fallen_beholder"],
    goods: ["爆炸盾", "扳手拳套", "雷霆万钧", "斩龙剑", "碎甲枪", "飞弹风暴", "行刑者", "放逐者装束"],
    love: ["税官"],
    like: ["哥布林工匠", "巫医"],
    dislike: ["迷途僵尸", "向导"],
    hate: ["牧师"],
    biomes: ["洞穴"],
    avoid: ["神圣"],
  },
  {
    name: "自动机",
    modKey: "magicstorage",
    condition: "有空房",
    detail: "一直没搬来的话，看看模组配置「魔法存储服务器配置」里的“自动机入住”是不是关了。它不卖东西，和它对话点“帮助”，可以学魔法存储怎么用。",
    goods: [],
    love: ["机械师"],
    like: ["巫医"],
    dislike: ["巫师"],
    hate: ["税官"],
    biomes: ["雪原", "森林"],
    avoid: ["沙漠", "神圣"],
  },
];

/** 不搬来住、只是路过的，说明要自己写。 */
const VISITORS: Record<string, Pick<TownNpc, "condition" | "detail">> = {
  旅商: { condition: "镇上住着至少 2 位 NPC + 早上碰运气，傍晚离开", detail: "不用准备房子。每次来带的货都不一样，下面是他可能会卖的全部东西。" },
  骷髅商人: { condition: "在地下洞穴里随机遇到", detail: "他不会搬来住，走远了就会消失。多数货物跟着月相换。" },
  可疑猪贩: { condition: "击败骇人猪猪 + 至少 2 位 NPC 有房住 + 夜里碰运气", detail: "符合条件时每晚有四分之一的机会来。用猪猪许可证养了城镇猪猪的话，入夜后猪猪会变成他。" },
};

const facts = getTownNpcs();
/** 装着的模组里所有的城镇 NPC。 */
export const TOWN_NPCS: readonly TownNpc[] = facts.length
  ? facts.map(({ arrive, ...npc }) => {
    const { modKey: _, ...written } = WRITTEN.find((one) => one.name === npc.name)
      ?? { modKey: "other", goods: [], ...(VISITORS[npc.name] ? { visitor: true, ...VISITORS[npc.name]! } : { condition: arrive, detail: "" }) };
    return { ...written, ...npc };
  })
  : WRITTEN.map(({ modKey, ...npc }) => ({ ...npc, mod: modId(modKey) }));

/** 会搬来住的。 */
export const RESIDENTS = TOWN_NPCS.filter((npc) => !npc.visitor);

const counts = new Map<string, number>();
for (const { mod } of TOWN_NPCS) counts.set(mod, (counts.get(mod) ?? 0) + 1);
/** 有城镇 NPC 的模组，和各有几位。 */
export const NPC_MODS: readonly ModCount[] = [...counts].map(([id, count]) => ({ id, count }));

/** 手写名单里的位置，给没有种类的旧资料取头像。 */
export const writtenIndex = (name: string): number => WRITTEN.findIndex((npc) => npc.name === name);
export const npcOf = (name: string): TownNpc | undefined => TOWN_NPCS.find((npc) => npc.name === name);
