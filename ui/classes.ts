// 阿卡西魔典 · 7 大可玩职业与多模组平衡流派指南
// 严格对齐本整合包已安装模组：原版 / 灾厄 / 瑟银 / ThrowerUnification / CalamityBardHealer /
// RagnarokMod / ThoriumRework / InfernalEclipseWeaponsDLC / WHummusMultiModBalancing /
// CalamityCrossmodVulnerabilities / SummonersAssociation（不含未安装模组内容）。

export type ClassStageId = "pre-hm" | "early-hm" | "plant-ml" | "post-ml" | "endgame";

export interface ClassStageMeta {
  id: ClassStageId;
  label: string;
  shortLabel: string;
  range: string;
}

export interface WeaponBranch {
  id: string;
  name: string;
  shortTag: string;
  playstyle: string;
  weapons: string[];
  synergyItems?: string[];
}

export interface StageLoadout {
  stageId: ClassStageId;
  armors: string[];
  weapons: string[];
  accessories: string[];
  tip: string;
}

export interface ClassGuideEntry {
  id: string;
  name: string;
  enName: string;
  iconItem: string;
  accentBg: string;
  tintBg: string;
  tintBorder: string;
  tintInk: string;
  shortSubclasses: string;
  badges: string[];
  summary: string;
  suitableFor: string;
  coreResource: string;
  ratings: {
    difficulty: number;
    survivability: number;
    solo: number;
    coop: number;
  };
  balanceNotes: string[];
  branches: WeaponBranch[];
  loadouts: StageLoadout[];
}

export const CLASS_STAGES: readonly ClassStageMeta[] = [
  { id: "pre-hm", label: "肉前开荒", shortLabel: "肉前", range: "史莱姆王 ~ 血肉墙" },
  { id: "early-hm", label: "肉后初期", shortLabel: "肉后初", range: "三机械 ~ 灾厄之影" },
  { id: "plant-ml", label: "花后至月总", shortLabel: "花后~月总", range: "世纪之花 ~ 月亮领主" },
  { id: "post-ml", label: "月后至神吞", shortLabel: "月后~神吞", range: "亵渎天神 ~ 神明吞噬者" },
  { id: "endgame", label: "终局圣金源", shortLabel: "终局圣金源", range: "始源三巨头 ~ 至尊灾厄" },
];

export const WHUMMUS_GLOBAL_NOTES: readonly string[] = [
  "WHummus 多模组平衡已将原版/灾厄/瑟银的鞋子、盾牌、鲨牙项链、魔力花、箭袋、近战手套及各职业核心饰品合成树打通融合。",
  "ThrowerUnification 与 WHummus 已把瑟银「投手」和灾厄「盗贼」彻底合并为同一盗贼职业，瑟银投掷武器全面支持潜伏条与潜行攻击。",
  "ThoriumRework 与 WHummus 将瑟银「始源三巨头」后置到神明吞噬者 (DoG) 后，圣金源锭及始源毕业套已对齐灾厄终局进度。",
  "CalamityCrossmodVulnerabilities 让瑟银 Boss 同步接入灾厄元素/减益弱点系统，善用火/冰/毒/电等属性减益收益明显。",
];

/** Maps live defeated boss ids to the player's current recommended gear stage. */
export function recommendedStageForDefeated(defeated: Record<string, boolean>): ClassStageId {
  if (defeated["dog"] || defeated["yharon"] || defeated["exo-mechs"]) return "endgame";
  if (defeated["moon-lord"] || defeated["providence"] || defeated["polterghast"]) return "post-ml";
  if (defeated["plantera"] || defeated["golem-plaguebringer"] || defeated["lunatic-cultist"]) {
    return "plant-ml";
  }
  if (defeated["wall-of-flesh"] || defeated["mech-bosses"] || defeated["cryogen"]) {
    return "early-hm";
  }
  return "pre-hm";
}

export const CLASS_GUIDES: readonly ClassGuideEntry[] = [
  {
    id: "melee",
    name: "战士",
    enName: "Melee",
    iconItem: "泰拉刃",
    accentBg: "#9e2a2b",
    tintBg: "#fbe8e8",
    tintBorder: "#9e2a2b",
    tintInk: "#8c1d1f",
    shortSubclasses: "剑气 / 真近战 / 连枷 / 长矛 / 悠悠球",
    badges: ["前排抗伤", "开荒最稳"],
    summary: "高防御与高容错的前排主力，中后期拥有大量中远程剑气与贴脸爆发手段，单人联机皆稳健。",
    suitableFor: "新手首选 · 稳健开荒 · 联机前排拉仇恨",
    coreResource: "高防御 / 剑气距离 / 真近战爆发",
    ratings: { difficulty: 2, survivability: 5, solo: 5, coop: 4 },
    balanceNotes: [
      "WHummus 融合了跨模组近战手套与盾牌合成树，前期堆叠攻速与减伤的过渡更平滑。",
      "InfernalEclipseWeaponsDLC 补齐了连枷核心（黑洞/寰星连枷核心）与矛尖（冰封/炙焱矛尖），冷门近战分支也能打到终局。",
      "灾厄机制下「真近战」武器（刀身直击）拥有极高单发倍率，搭配冲刺盾牌与无敌帧可瞬间融化 Boss。",
    ],
    branches: [
      {
        id: "melee-sword",
        name: "剑气与阔剑",
        shortTag: "万金油主线",
        playstyle: "最均衡的战士主线，肉后即可稳定中远程倾泻剑气，清怪与攻坚无缝衔接。",
        weapons: ["永夜刃", "泰拉刃", "破碎方舟", "元素方舟", "鸿蒙方舟", "天顶剑"],
        synergyItems: ["烈火手套", "元素之握"],
      },
      {
        id: "melee-true",
        name: "真近战爆发",
        shortTag: "贴脸高伤",
        playstyle: "依赖本体刀刃直接命中目标，风险更高但享有灾厄真近战超高倍率与特殊格挡/斩击机制。",
        weapons: ["原版永夜刃", "鬼妖村正", "星流之刃"],
        synergyItems: ["阿斯加德之庇护", "极乐之庇护"],
      },
      {
        id: "melee-flail",
        name: "连枷与链球",
        shortTag: "核心强化",
        playstyle: "可蓄力旋转护身或抛掷重击；借助瑟银与地狱蚀的连枷核心饰品，每次命中都会额外溅射强力弹幕。",
        weapons: ["太极连枷", "蒸汽连枷"],
        synergyItems: ["铁连枷核心", "咒炎连枷核心", "黑洞连枷核心", "寰星连枷核心"],
      },
      {
        id: "melee-spear",
        name: "长矛与悠悠球",
        shortTag: "穿透 / 绕障",
        playstyle: "长矛擅长直线穿透压制，悠悠球可隔墙绕障碍安全输出，开荒地牢与洞穴极舒适。",
        weapons: ["瑟银长矛", "蘑菇长矛", "冰雪悠悠球", "泰拉悠悠球", "三尖回旋镖"],
        synergyItems: ["冰封矛尖", "炙焱矛尖"],
      },
    ],
    loadouts: [
      {
        stageId: "pre-hm",
        armors: ["天蓝战盔", "熔岩头盔"],
        weapons: ["永夜刃", "瑟银长矛", "冰雪悠悠球"],
        accessories: ["铁连枷核心", "泰拉闪耀靴"],
        tip: "先做天蓝套过渡机动，下地狱合熔岩套与永夜刃即可稳过血肉墙。",
      },
      {
        stageId: "early-hm",
        armors: ["泰坦面甲", "代达罗斯战盔"],
        weapons: ["破碎方舟", "太极连枷", "蘑菇长矛"],
        accessories: ["烈火手套", "咒炎连枷核心", "冰封矛尖"],
        tip: "肉后优先补机械/烈火手套，打完三机械即可着手升级方舟与泰拉刃线。",
      },
      {
        stageId: "plant-ml",
        armors: ["甲虫铠甲", "渊泉战盔"],
        weapons: ["泰拉刃", "泰拉悠悠球", "元素方舟"],
        accessories: ["阿斯加德之英勇", "炙焱矛尖", "烈火手套"],
        tip: "甲虫壳偏减伤、甲虫铠甲偏爆发；打月总前合出泰拉刃或方舟线手感极佳。",
      },
      {
        stageId: "post-ml",
        armors: ["龙蒿战盔", "弑神者面具"],
        weapons: ["元素方舟", "鬼妖村正"],
        accessories: ["元素之握", "极乐之庇护", "黑洞连枷核心"],
        tip: "神明吞噬者后解锁始源三巨头与更高阶真近战斩击，注意保持冲刺盾无敌节奏。",
      },
      {
        stageId: "endgame",
        armors: ["古圣金源盔甲", "元素之灵头盔"],
        weapons: ["鸿蒙方舟", "星流之刃", "天顶剑"],
        accessories: ["阿斯加德之庇护", "元素之握", "寰星连枷核心", "炽天使翼靴"],
        tip: "圣金源套搭配阿斯加德之庇护正面硬刚星流巨械与至尊灾厄，容错全职业最高。",
      },
    ],
  },
  {
    id: "ranged",
    name: "射手",
    enName: "Ranged",
    iconItem: "幻影弓",
    accentBg: "#2f6e49",
    tintBg: "#e6f4ea",
    tintBorder: "#2f6e49",
    tintInk: "#1f5938",
    shortSubclasses: "弓弩 / 枪械 / 发射器 / 喷火器",
    badges: ["稳定风筝", "持续输出"],
    summary: "依靠安全距离与精准弹幕压制 Boss，配合特种弹药灵活针对弱点，操作直觉且输出曲线平滑。",
    suitableFor: "喜欢精准走位 · 稳定风筝 Boss · 不爱贴脸",
    coreResource: "弹药搭配 / 暴击穿透 / 射程优势",
    ratings: { difficulty: 2, survivability: 3, solo: 5, coop: 4 },
    balanceNotes: [
      "WHummus 融合了跨模组箭袋与弹药包合成树（如虚无箭袋），提供 20% 省弹药与命中/击杀返弹。",
      "WHummus 为多把原版/瑟银弓箭补齐了木箭自动转换效果，使用普通木箭也能触发强力特殊箭矢。",
      "瑟银「狙击之王目镜」会标记最近敌怪令其多受 10% 全来源伤害，联机中对全队也有显著增伤收益。",
    ],
    branches: [
      {
        id: "ranged-bow",
        name: "弓与连弩",
        shortTag: "箭雨爆发",
        playstyle: "高单发伤害与多重箭雨覆盖，搭配魔法箭袋/虚无箭袋的弹速与伤害加成贯穿全流程。",
        weapons: ["蜂膝弓", "代达罗斯风暴弓", "海啸", "幻影弓", "天堂之风", "赤陨霸龙弓"],
        synergyItems: ["魔法箭袋", "虚无箭袋"],
      },
      {
        id: "ranged-gun",
        name: "枪械与狙击",
        shortTag: "精准点射",
        playstyle: "子弹飞行极快、走位拉扯最舒服，可随 Boss 切换叶绿弹追踪、灵液弹破甲或弑神弹。",
        weapons: ["玛瑙爆破枪", "巨兽鲨", "星旋机枪", "暴政之终"],
        synergyItems: ["步枪瞄准镜", "神射手胸针", "狙击之王目镜"],
      },
      {
        id: "ranged-launcher",
        name: "发射器与重炮",
        shortTag: "范围轰炸",
        playstyle: "大范围爆炸清事件与多体节 Boss 极爽，注意选择不破坏地形的火箭弹种。",
        weapons: ["火箭发射器", "毒刺发射器", "黑洞炮"],
        synergyItems: ["神射手胸针"],
      },
      {
        id: "ranged-flame",
        name: "喷火器与元素远程",
        shortTag: "穿透灼烧",
        playstyle: "高频穿透并稳定挂上火系/元素减益，完美吃满跨模组敌怪的元素易伤倍率。",
        weapons: ["火焰喷射器", "星火解离者"],
        synergyItems: ["神射手胸针"],
      },
    ],
    loadouts: [
      {
        stageId: "pre-hm",
        armors: ["化石头盔", "天蓝头套"],
        weapons: ["蜂膝弓", "玛瑙爆破枪"],
        accessories: ["泰拉闪耀靴"],
        tip: "肉前拿到蜂膝弓配合木箭即可轻松推平骷髅王与血肉墙。",
      },
      {
        stageId: "early-hm",
        armors: ["代达罗斯面具"],
        weapons: ["代达罗斯风暴弓", "巨兽鲨", "火焰喷射器"],
        accessories: ["魔法箭袋"],
        tip: "代达罗斯风暴弓+圣箭仍是肉后三机械神器，打完机械补巨兽鲨走枪械线。",
      },
      {
        stageId: "plant-ml",
        armors: ["蘑菇矿头盔", "渊泉头饰"],
        weapons: ["海啸", "幻影弓", "星旋机枪", "火箭发射器"],
        accessories: ["步枪瞄准镜", "魔法箭袋", "狙击之王目镜"],
        tip: "蘑菇矿头饰/面具/头盔按弓/枪/炮对应选择，月总前海啸与幻影弓输出极高。",
      },
      {
        stageId: "post-ml",
        armors: ["星旋头盔", "龙蒿面罩", "血碾溃阵盔", "弑神者头盔"],
        weapons: ["黑洞炮", "天堂之风"],
        accessories: ["虚无箭袋", "神射手胸针"],
        tip: "优先合出 WHummus 融合后的虚无箭袋与神射手胸针，大幅提升暴击与省弹效率。",
      },
      {
        stageId: "endgame",
        armors: ["古圣金源盔甲", "元素之灵头盔"],
        weapons: ["暴政之终", "星火解离者", "赤陨霸龙弓"],
        accessories: ["虚无箭袋", "神射手胸针", "炽天使翼靴"],
        tip: "终局阶段弓、枪、喷火三线均有顶级毕业武器，按个人手感与 Boss 体型切换即可。",
      },
    ],
  },
  {
    id: "mage",
    name: "法师",
    enName: "Mage",
    iconItem: "终极棱镜",
    accentBg: "#24638c",
    tintBg: "#e5f1f8",
    tintBorder: "#24638c",
    tintInk: "#1b4f73",
    shortSubclasses: "法杖 / 魔法书 / 射线棱镜 / 范围法术",
    badges: ["爆发极高", "清场之王"],
    summary: "拥有全职业最华丽的弹幕与爆发伤害，但身板较脆，需要兼顾魔力续航与灵活走位。",
    suitableFor: "喜欢高爆发与华丽特效 · 擅长闪避弹幕",
    coreResource: "魔力值 / 魔力再生 / 魔力病控制",
    ratings: { difficulty: 3, survivability: 2, solo: 5, coop: 4 },
    balanceNotes: [
      "WHummus 融合了跨模组魔力花系列饰品，并新增「每第六次施法免蓝返还」等续航增益。",
      "注意：ThoriumRework 与 CalamityBardHealer 已将部分原版/灾厄魔法乐器（如魔法竖琴、星光曲）调整为吟游诗人音波武器，别做错职业！",
      "幽灵套双头盔（兜帽吸血 / 面具增伤）与灾厄空灵护符是中后期爆发与续航的分水岭。",
    ],
    branches: [
      {
        id: "mage-staff",
        name: "法杖与魔杖",
        shortTag: "追踪连发",
        playstyle: "手感轻快、弹道类型丰富，包含追踪弹与分裂弹，日常探索与打 Boss 都很顺手。",
        weapons: ["裂天剑", "夜光", "恒"],
        synergyItems: ["魔力花", "空灵护符"],
      },
      {
        id: "mage-tome",
        name: "魔法书",
        shortTag: "弹射 / 穿透",
        playstyle: "独特反弹、穿墙与大范围旋风弹幕，在封闭地形与多目标事件中表现极其夸张。",
        weapons: ["水矢", "恶魔锄刀", "利刃台风", "归元漩涡"],
        synergyItems: ["魔力斗篷", "空灵护符"],
      },
      {
        id: "mage-beam",
        name: "射线与棱镜",
        shortTag: "极限持续 DPS",
        playstyle: "引导聚焦光束瞬间蒸发 Boss 血条，极其依赖魔力药水与空灵护符的减耗续航。",
        weapons: ["终极棱镜", "亚利姆水晶"],
        synergyItems: ["空灵护符", "魔力花"],
      },
      {
        id: "mage-aoe",
        name: "范围轰炸法术",
        shortTag: "阵地压制",
        playstyle: "大范围星雨、漩涡与松针齐射，面对大型体节 Boss（如毁灭者、神明吞噬者）伤害爆炸。",
        weapons: ["剃刀松", "虚空漩涡"],
        synergyItems: ["空灵护符"],
      },
    ],
    loadouts: [
      {
        stageId: "pre-hm",
        armors: ["丛林帽", "天蓝帽"],
        weapons: ["水矢", "恶魔锄刀"],
        accessories: ["魔力花"],
        tip: "开局地牢书架摸水矢、下地狱刷恶魔锄刀，配合丛林套减蓝即可横扫肉前。",
      },
      {
        stageId: "early-hm",
        armors: ["代达罗斯面罩"],
        weapons: ["裂天剑"],
        accessories: ["魔力斗篷"],
        tip: "肉后早点做裂天剑，高暴击三连光剑打三机械与灾厄之影非常舒服。",
      },
      {
        stageId: "plant-ml",
        armors: ["幽灵兜帽", "渊泉面具"],
        weapons: ["剃刀松", "利刃台风", "夜光"],
        accessories: ["魔力斗篷", "魔力花"],
        tip: "幽灵套建议背包常备兜帽+面具两个头，掉血切兜帽回满再切面具输出。",
      },
      {
        stageId: "post-ml",
        armors: ["星云头盔", "龙蒿头盔", "血魇九头盔", "始源林海头盔"],
        weapons: ["终极棱镜", "归元漩涡", "虚空漩涡"],
        accessories: ["空灵护符"],
        tip: "打完月亮领主优先做出空灵护符，魔力减耗与法伤全面起飞。",
      },
      {
        stageId: "endgame",
        armors: ["古圣金源盔甲", "元素之灵头盔"],
        weapons: ["亚利姆水晶", "恒", "归元漩涡"],
        accessories: ["空灵护符", "炽天使翼靴"],
        tip: "终局法术耗蓝极快，记得备足超级/至尊魔力药水，并用始源林海或金源套保命。",
      },
    ],
  },
  {
    id: "summoner",
    name: "召唤师",
    enName: "Summoner",
    iconItem: "泰拉棱镜",
    accentBg: "#643ca3",
    tintBg: "#f0e8fa",
    tintBorder: "#643ca3",
    tintInk: "#532c8f",
    shortSubclasses: "仆从 + 鞭子 / 哨兵炮台 / 召唤师协会",
    badges: ["专注走位", "安逸强力"],
    summary: "召唤大军自动索敌，玩家可把全部精力放在闪避弹幕与挥鞭叠伤上，开荒和联机体验都极其舒适。",
    suitableFor: "手残友好 · 喜欢专注躲弹幕 · 挂机刷怪党",
    coreResource: "仆从栏位 / 哨兵栏位 / 鞭子召唤标记",
    ratings: { difficulty: 2, survivability: 3, solo: 5, coop: 4 },
    balanceNotes: [
      "WHummus 统一补全了跨模组鞭子的召唤标记机制，并对瑟银「熔岩占卜者面具」额外强化了 +20% 鞭子攻速与 +2 仆从/哨兵栏。",
      "WHummus 融合了跨模组哨兵饰品：支持哨兵永久存在、随时间叠伤、减半非主手召唤惩罚，并可在左右拖动 4 个对称悬浮哨兵平台。",
      "整合包内置 SummonersAssociation（召唤师协会），可随时查看当前仆从/哨兵上限并一键集火或召回。",
    ],
    branches: [
      {
        id: "summon-whip",
        name: "仆从 + 鞭子主攻流",
        shortTag: "高上限主流",
        playstyle: "手持召唤武器可避免灾厄跨职业召唤惩罚；用鞭子挂召唤标记并引导仆从集火，伤害天花板极高。",
        weapons: ["荆鞭", "鞭炮", "冷鞭", "万花筒", "泰拉棱镜", "星尘之龙法杖"],
        synergyItems: ["甲虫莎草纸", "核子之源"],
      },
      {
        id: "summon-minion",
        name: "纯仆从机动流",
        shortTag: "极致躲弹幕",
        playstyle: "全程保持远距离拉扯走位，靠海量高 AI 仆从自动追击，打高弹幕 Boss 最省心。",
        weapons: ["钨钢控制器", "史莱姆法杖", "星尘之龙法杖", "阿瑞斯外骨骼", "归虚之灵"],
        synergyItems: ["斯塔提斯的祝福", "斯塔提斯的诅咒", "核子之源"],
      },
      {
        id: "summon-sentry",
        name: "哨兵与悬浮堡垒流",
        shortTag: "WHummus 强化",
        playstyle: "利用 WHummus 哨兵饰品融合线搭建永久悬浮炮台，搭配高哨兵栏位装备打阵地压制。",
        weapons: ["哨兵的魔杖", "阿瑞斯外骨骼"],
        synergyItems: ["熔岩占卜者面具", "斯塔提斯的诅咒"],
      },
    ],
    loadouts: [
      {
        stageId: "pre-hm",
        armors: ["蜜蜂头饰", "黑曜石风衣"],
        weapons: ["钨钢控制器", "史莱姆法杖", "荆鞭"],
        accessories: ["泰拉闪耀靴"],
        tip: "开局打钨钢怪做钨钢控制器，配丛林荆鞭与黑曜石风衣即可稳过肉前。",
      },
      {
        stageId: "early-hm",
        armors: ["蜘蛛面具"],
        weapons: ["鞭炮", "冷鞭"],
        accessories: ["斯塔提斯的祝福"],
        tip: "肉后立刻下蜘蛛洞做蜘蛛套，配鞭炮或冷鞭清三机械非常快。",
      },
      {
        stageId: "plant-ml",
        armors: ["阴森头盔", "渊泉兜帽"],
        weapons: ["万花筒", "星尘之龙法杖", "泰拉棱镜"],
        accessories: ["甲虫莎草纸", "斯塔提斯的诅咒"],
        tip: "拿到万花筒与白天光女的泰拉棱镜后，召唤师迎来全期最大质变。",
      },
      {
        stageId: "post-ml",
        armors: ["星尘头盔", "龙蒿面具", "血弑魔颅盔", "神惧者头盔"],
        weapons: ["泰拉棱镜", "星尘之龙法杖"],
        accessories: ["核子之源", "斯塔提斯的诅咒"],
        tip: "神惧者套兼顾高回血与霜冻抗性，配合核子之源大幅扩充仆从栏位。",
      },
      {
        stageId: "endgame",
        armors: ["古圣金源盔甲", "熔岩占卜者面具", "元素之灵头盔"],
        weapons: ["阿瑞斯外骨骼", "归虚之灵"],
        accessories: ["核子之源", "炽天使翼靴"],
        tip: "记住手持召唤/鞭子武器避免灾厄召唤伤害衰减，阿瑞斯外骨骼与归虚之灵堪称终局神兵。",
      },
    ],
  },
  {
    id: "rogue",
    name: "盗贼 / 投手",
    enName: "Rogue & Thrower",
    iconItem: "超新星",
    accentBg: "#8a4b14",
    tintBg: "#fbf0de",
    tintBorder: "#a36617",
    tintInk: "#804e0d",
    shortSubclasses: "潜行爆发 / 连发速投 / 炸弹药剂 / 飞刀战锤",
    badges: ["已融合瑟银投手", "潜行刺客"],
    summary: "本整合包已将瑟银「投手」与灾厄「盗贼」合二为一！兼顾潜行一击爆发与高频飞刀倾泻，灵动飘逸。",
    suitableFor: "喜欢节奏爆发 · 高机动刺客 · 想体验跨模组融合",
    coreResource: "统一潜伏条 (Stealth) + 技巧值",
    ratings: { difficulty: 3, survivability: 3, solo: 5, coop: 4 },
    balanceNotes: [
      "ThrowerUnification + WHummus（ThrowerRogueMerge）已将全部瑟银投掷武器转为「盗贼伤害」，支持灾厄潜伏条与专属潜行攻击！",
      "WHummus 自动为非灾厄投掷武器补齐「化境」重铸，并融合盗贼/投手饰品合成树与三大瑟银技巧（引敌诱饵 / 绽血莲华 / 匿踪迷弹）。",
      "瑟银护甲（瘟疫医生、暗影大师、白矮星、洪流逆潮者王冠）全部保留高投掷收益与技巧值，与灾厄盗贼套无缝穿插！",
    ],
    branches: [
      {
        id: "rogue-stealth",
        name: "潜行一击爆发流",
        shortTag: "蓄满打大招",
        playstyle: "停手等待潜伏条蓄满后甩出质变潜行攻击，单发爆发极高且常带追踪、分裂或范围轰炸。",
        weapons: ["青铜投斧", "超新星", "绯红恶魔", "星神之杀"],
        synergyItems: ["精准手套", "血染手套", "污秽手套", "日蚀魔镜"],
      },
      {
        id: "rogue-spam",
        name: "连发速投流",
        shortTag: "高频倾泻",
        playstyle: "按住左键持续倾泻飞刀与弹幕，不靠停手等潜伏条，配合高弹速与暴击饰品操作更轻松。",
        weapons: ["钨钢飞刀", "晶体飞刀", "暗影焰刀", "泰拉飞刀", "纳米黑死神"],
        synergyItems: ["鲁莽手套", "纳米技术", "吸血鬼符咒"],
      },
      {
        id: "rogue-consumable",
        name: "消耗投掷与技巧流",
        shortTag: "瑟银融合特色",
        playstyle: "穿戴瘟疫医生/暗影大师/白矮星（33% 不消耗 + 最大技巧值），结合瑟银技巧技能打出爆发与保命无敌帧。",
        weapons: ["青铜投斧", "晶体飞刀", "泰拉飞刀"],
        synergyItems: ["吸血鬼符咒", "纳米技术"],
      },
    ],
    loadouts: [
      {
        stageId: "pre-hm",
        armors: ["青铜头盔", "天蓝兜帽", "斯塔提斯头盔"],
        weapons: ["钨钢飞刀", "青铜投斧", "晶体飞刀"],
        accessories: ["血染手套", "污秽手套"],
        tip: "肉前即可把瑟银青铜投斧当盗贼潜行武器玩！血染/污秽手套决定你走潜行流还是连发流。",
      },
      {
        stageId: "early-hm",
        armors: ["瘟疫医生面具", "代达罗斯兜帽"],
        weapons: ["暗影焰刀", "泰拉飞刀"],
        accessories: ["精准手套", "鲁莽手套"],
        tip: "潜行流选精准手套，连发流选鲁莽手套；瑟银瘟疫医生套提供技巧值与高暴击。",
      },
      {
        stageId: "plant-ml",
        armors: ["暗影大师面具", "渊泉头盔"],
        weapons: ["泰拉飞刀", "暗影焰刀"],
        accessories: ["吸血鬼符咒", "精准手套"],
        tip: "吸血鬼符咒让盗贼获得珍贵的命中吸血能力，暗影大师套弹速极快手感顺滑。",
      },
      {
        stageId: "post-ml",
        armors: ["白矮星面具", "龙蒿角盔", "弑神者头套", "蚀日头盔"],
        weapons: ["星神之杀", "纳米黑死神"],
        accessories: ["日蚀魔镜", "纳米技术"],
        tip: "日蚀魔镜是潜行流灵魂毕业饰品，纳米技术兼顾全流派弹幕复制与吸血。",
      },
      {
        stageId: "endgame",
        armors: ["洪流逆潮者王冠", "古圣金源盔甲", "元素之灵头盔"],
        weapons: ["超新星", "绯红恶魔", "星神之杀"],
        accessories: ["日蚀魔镜", "纳米技术", "炽天使翼靴"],
        tip: "始源阶段的洪流逆潮者王冠提供每颗球小暴击与 +10% 易伤，配合超新星/绯红恶魔伤害毁天灭地。",
      },
    ],
  },
  {
    id: "bard",
    name: "吟游诗人",
    enName: "Bard",
    iconItem: "铸音神械",
    accentBg: "#216e75",
    tintBg: "#e3f5f6",
    tintBorder: "#216e75",
    tintInk: "#175157",
    shortSubclasses: "管乐追踪 / 弦乐反弹 / 打击爆发 / 电子闪电链",
    badges: ["联机神职", "灾厄全阶段"],
    summary: "一边用四大乐器打出高额音波伤害，一边为全队叠加移速、攻速、暴击、减伤等多重咒音增幅光环！",
    suitableFor: "联机必带核心 · 团队增益引擎 · 节奏控玩家",
    coreResource: "灵感值 (Inspiration) + 咒音增幅 (Empowerment)",
    ratings: { difficulty: 3, survivability: 3, solo: 4, coop: 5 },
    balanceNotes: [
      "【WHummus 严规】BardMultiClassNerf 已启用：一旦使用非吟游诗人武器，会立即清除你身上的所有咒音增幅！请务必纯诗人输出。",
      "CalamityBardHealer + RagnarokMod + InfernalEclipseWeaponsDLC 已补全灾厄全阶段诗人头盔与 70+ 把高阶乐器，直通终局至尊灾厄。",
      "ThoriumRework 提供的「脉冲扬声器」与「粉丝捐款」大幅强化四大乐器特性，且已将原版/灾厄魔法乐器转为音波武器。",
      "WHummus 优先启用 CalamityBardHealer 版灾厄头盔；如需 Ragnarok 同名头盔，可在墓地环境制作。",
    ],
    branches: [
      {
        id: "bard-wind",
        name: "管乐器 (Wind)",
        shortTag: "追踪省心",
        playstyle: "管乐器普遍具备极佳追踪范围与高攻速，打高速移动的灾厄 Boss（如硫磺火、神吞）最稳。",
        weapons: ["林野陶笛", "冰川短笛", "北极冰管", "喷嗝萨克斯", "洲际弹道口哨", "I-PLS：等离子陶笛"],
        synergyItems: ["史诗吹口", "自动调谐器"],
      },
      {
        id: "bard-string",
        name: "弦乐器 (String)",
        shortTag: "反弹加速",
        playstyle: "装备「粉丝捐款」后，穿透弦乐每次命中加速且无伤害衰减，撞怪也能触发撞墙特效！",
        weapons: ["原声吉他", "阳炎吉他", "阿娜希塔琶音", "星际古琴", "I-LSR：红外电吉他", "铸音神械"],
        synergyItems: ["粉丝捐款", "环星扩音器"],
      },
      {
        id: "bard-percussion",
        name: "打击乐器 (Percussion)",
        shortTag: "重击落锤",
        playstyle: "单发高爆发，搭配「粉丝捐款」攻击时会在敌人头顶额外降下重锤造成追加伤害。",
        weapons: ["邦戈手鼓", "大爆鸣钹", "魔骸丧钟", "金源手摇鼓"],
        synergyItems: ["粉丝捐款", "神域音场"],
      },
      {
        id: "bard-electronic",
        name: "电子乐器 (Electronic)",
        shortTag: "高速闪电链",
        playstyle: "搭配「脉冲扬声器 / 粉丝捐款」大幅提升弹速，首击必挂感电并向附近敌怪弹射闪电链。",
        weapons: ["黑胶唱片", "乌檀电琴", "病毒智慧律动键盘", "I-PMA：机械增强电音蝌蚪"],
        synergyItems: ["脉冲扬声器", "粉丝捐款", "亚利姆音响"],
      },
    ],
    loadouts: [
      {
        stageId: "pre-hm",
        armors: ["贵族帽", "天蓝礼帽"],
        weapons: ["林野陶笛", "原声吉他", "邦戈手鼓", "黑胶唱片"],
        accessories: ["自动调谐器", "史诗吹口"],
        tip: "轮流切 2~3 种不同类型乐器演奏即可叠满多种咒音增幅，联机开荒全队移速攻速直接起飞。",
      },
      {
        stageId: "early-hm",
        armors: ["代达罗斯头巾", "大师假发"],
        weapons: ["冰川短笛", "阳炎吉他", "大爆鸣钹"],
        accessories: ["数码调谐器", "脉冲扬声器"],
        tip: "肉后优先做出 CalamityBardHealer 的代达罗斯头巾与脉冲扬声器，电子乐闪电链清事件极爽。",
      },
      {
        stageId: "plant-ml",
        armors: ["渊泉帽", "流影掠星帽"],
        weapons: ["北极冰管", "阿娜希塔琶音", "喷嗝萨克斯", "魔骸丧钟"],
        accessories: ["粉丝捐款", "环星扩音器"],
        tip: "流影掠星套每多一种咒音增幅都会提升音波伤害与灵感回复，配粉丝捐款全乐器质变。",
      },
      {
        stageId: "post-ml",
        armors: ["龙蒿礼帽", "血耀鬼鸣盔", "弑神者兜帽"],
        weapons: ["星际古琴", "乌檀电琴", "洲际弹道口哨", "病毒智慧律动键盘"],
        accessories: ["神域音场", "宇宙耳机", "粉丝捐款"],
        tip: "乌檀电琴的黄色噪声可按伤害吸血，神域音场与宇宙耳机大幅拉长增幅范围与时间。",
      },
      {
        stageId: "endgame",
        armors: ["金羽迅音盔", "元素之灵头盔"],
        weapons: ["铸音神械", "I-LSR：红外电吉他", "I-PLS：等离子陶笛", "金源手摇鼓"],
        accessories: ["亚利姆音响", "神域音场", "粉丝捐款", "炽天使翼靴"],
        tip: "铸音神械自带两台星流扬声器自动协同攻击+吸血+回灵感，是诗人终局必合神器！",
      },
    ],
  },
  {
    id: "healer",
    name: "牧师 / 圣职者",
    enName: "Healer",
    iconItem: "二元圣镰",
    accentBg: "#9b2c6b",
    tintBg: "#fae8f2",
    tintBorder: "#9b2c6b",
    tintInk: "#7a1d52",
    shortSubclasses: "旋转/投掷镰刀 / 重镰刀 / 暗黑光辉 / 纯奶护盾",
    badges: ["联机救星", "吸血战神"],
    summary: "可奶可盾可复活的团队守护神，同时拥有光辉镰刀与暗黑光辉双输出路线，单人靠灵魂精华回血同样硬核！",
    suitableFor: "联机团队核心 · 喜欢辅助保人 · 高吸血近中程输出",
    coreResource: "光辉伤害 (Radiant) + 灵魂精华 + 生命护盾",
    ratings: { difficulty: 3, survivability: 5, solo: 4, coop: 5 },
    balanceNotes: [
      "【WHummus 严规】RadiantMultiClassNerf 已启用：造成非光辉伤害后 10 秒内触发「破碎之誓」（光辉伤害减半、治疗降低）；装备「新月护身符 / 正式契约」可移除伤害惩罚！",
      "WHummus 为镰刀新增右键弧线投掷（+20% 伤害）并附加「圣光耀目」（敌怪易伤 +15%）；CalamityBardHealer 新增「重镰刀」，直击必掉灵魂精华！",
      "联机开荒建议备好「梦境捕捉器」或「绽花盾」兜底防团灭，全阶段已补齐灾厄头盔（龙蒿圣冠→血焱祭颅盔→始源林海护盔→金圣武神盔）。",
      "单人游玩可走「暗黑光辉 / 镰刀输出流」，穿术士套/低语者套/梦境编织者头盔并配恶魔之舌，伤害毫不逊色主流输出。",
    ],
    branches: [
      {
        id: "healer-scythe",
        name: "旋转与投掷镰刀",
        shortTag: "右键弧线 +20%",
        playstyle: "近中程环绕切割并收集灵魂精华回血；WHummus 右键投掷镰刀可享 +20% 伤害并挂 15% 圣光耀目易伤。",
        weapons: ["蝙蝠镰刀", "黑曜石镰刀", "神圣镰刀", "泰拉镰刀", "动能镰刀", "灭世之镰"],
        synergyItems: ["新月护身符", "正式契约"],
      },
      {
        id: "healer-heavy-scythe",
        name: "重镰刀 (Heavy Scythe)",
        shortTag: "直击必掉精华",
        playstyle: "CalamityBardHealer 专属重型挥砍分支：攻速略慢但每次直接命中 100% 产出灵魂精华，满血配新月护身符直接转护盾！",
        weapons: ["二元圣镰", "异教毁灭者"],
        synergyItems: ["正式契约", "元素之花"],
      },
      {
        id: "healer-dark",
        name: "光辉与暗黑法术",
        shortTag: "中远程输出",
        playstyle: "用暗能量污染增幅光辉法术，大幅拉高远程光辉直伤与暴击，适合不爱贴脸的单人/副输出牧师。",
        weapons: ["辉光圣十字", "金辉狱火杖", "诅咒者簿录"],
        synergyItems: ["恶魔之舌", "大恶魔之咒", "元素之花"],
      },
      {
        id: "healer-support",
        name: "纯奶 / 护盾 / 复活支援",
        shortTag: "联机不死防线",
        playstyle: "高频群体回血、持续生成生命护盾并在致命伤时原地复活队友，联机打高难 Boss 容错翻倍。",
        weapons: ["治疗之雾", "遗失十字架", "C-TSL：雷击除颤器", "梦境捕捉器"],
        synergyItems: ["绽花盾", "绽花圣女雕像", "正式契约"],
      },
    ],
    loadouts: [
      {
        stageId: "pre-hm",
        armors: ["珊瑚头盔", "天蓝耳机帽"],
        weapons: ["蝙蝠镰刀", "黑曜石镰刀", "治疗之雾", "遗失十字架"],
        accessories: ["绽花盾", "恶魔之舌"],
        tip: "千万别顺手切弓/剑补刀以免触发 10 秒「破碎之誓」；纯奶选绽花盾，输出选恶魔之舌。",
      },
      {
        stageId: "early-hm",
        armors: ["术士兜帽", "代达罗斯风帽"],
        weapons: ["神圣镰刀", "辉光圣十字", "异教毁灭者"],
        accessories: ["大恶魔之咒", "新月护身符"],
        tip: "拿到新月护身符后，满血吃灵魂精华会自动转护盾，同时解除「破碎之誓」伤害惩罚！",
      },
      {
        stageId: "plant-ml",
        armors: ["渊泉防毒面具", "低语者兜帽", "天界冠冕"],
        weapons: ["泰拉镰刀", "动能镰刀", "诅咒者簿录"],
        accessories: ["正式契约", "绽花圣女雕像"],
        tip: "动能镰刀右键放能量镰刀后再旋转会自动追踪，正式契约是牧师中后期核心质变饰品。",
      },
      {
        stageId: "post-ml",
        armors: ["龙蒿圣冠", "血焱祭颅盔", "始源林海护盔"],
        weapons: ["二元圣镰", "金辉狱火杖", "C-TSL：雷击除颤器"],
        accessories: ["元素之花", "正式契约"],
        tip: "元素之花随战斗持续叠加至多 200% 光辉伤害强度，兼顾高奶量与高输出。",
      },
      {
        stageId: "endgame",
        armors: ["金圣武神盔", "梦境编织者头盔", "梦境编织者兜帽"],
        weapons: ["灭世之镰", "二元圣镰", "梦境捕捉器"],
        accessories: ["元素之花", "正式契约", "炽天使翼靴"],
        tip: "梦境编织者按 WHummus 已对齐圣金源阶段：输出选头盔、纯奶保队友选兜帽，进场先摆梦境捕捉器防猝死。",
      },
    ],
  },
];
