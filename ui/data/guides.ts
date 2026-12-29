// 四个常用模组的上手手册。物品名与图鉴一致。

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
  /** 它的物品属于哪个模组 */
  mod: string;
  summary: string;
  steps: GuideStep[];
}

export const MOD_GUIDES: readonly ModGuide[] = [
  {
    id: "magic-storage",
    tag: "仓储与合成",
    title: "魔法存储（全中文手册与合成直达）",
    subtitle: "Magic Storage",
    mod: "MagicStorage",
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
    mod: "ImproveGame",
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
    mod: "RagnarokMod",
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
    mod: "Vanilla",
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
