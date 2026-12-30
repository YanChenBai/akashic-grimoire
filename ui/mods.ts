// 模组分组与标记。书里写好的内容只分这五种；物品和怪物按各自的模组名分，装了什么就有什么。
import { getInstalledMods } from "./bridge.ts";

export type ModKey = "vanilla" | "calamity" | "thorium" | "magicstorage" | "other";

export interface ModStyle {
  label: string;
  border: string;
  fill: string;
  ink: string;
}

export const MODS: Record<ModKey, ModStyle> = {
  vanilla: { label: "原版", border: "#2f6e49", fill: "#e6f4ea", ink: "#1f5938" },
  calamity: { label: "灾厄", border: "#9e2a2b", fill: "#fbe8e8", ink: "#8c1d1f" },
  thorium: { label: "瑟银", border: "#24638c", fill: "#e5f1f8", ink: "#1b4f73" },
  magicstorage: { label: "魔法存储", border: "#643ca3", fill: "#f0e8fa", ink: "#532c8f" },
  other: { label: "其他", border: "#a36617", fill: "#fbf0de", ink: "#804e0d" },
};

export const modStyle = (key: string): ModStyle => MODS[key as ModKey] ?? MODS.other;

/** 流程里写到的来源。 */
export type PlayMod = "vanilla" | "calamity" | "thorium";

/** 收到游戏状态之前按全部启用处理。 */
export function modEnabled(key: string, enabled: readonly string[] | undefined): boolean {
  if (!enabled) return true;
  if (key === "calamity") return enabled.includes("CalamityMod");
  if (key === "thorium") return enabled.includes("ThoriumMod");
  return true;
}

export const stepMod = (mod: "CalamityMod" | "ThoriumMod" | undefined): PlayMod =>
  mod === "CalamityMod" ? "calamity" : mod === "ThoriumMod" ? "thorium" : "vanilla";

/** 图鉴里“其他”和附属模组的中文名。物品 id 是“模组名:物品名”。 */
const MOD_NAMES: Record<string, { label: string; key: ModKey }> = {
  Vanilla: { label: "原版", key: "vanilla" },
  CalamityMod: { label: "灾厄", key: "calamity" },
  ThoriumMod: { label: "瑟银", key: "thorium" },
  MagicStorage: { label: "魔法存储", key: "magicstorage" },
  RagnarokMod: { label: "诸神黄昏", key: "other" },
  CalamityBardHealer: { label: "灾厄诗人牧师", key: "other" },
  InfernalEclipseWeaponsDLC: { label: "地狱蚀武器", key: "other" },
  ThoriumRework: { label: "瑟银重制", key: "other" },
  ImproveGame: { label: "更好的体验", key: "other" },
  CalamityModMusic: { label: "灾厄音乐", key: "other" },
  ModLoader: { label: "tModLoader", key: "other" },
  SummonersAssociation: { label: "召唤师联盟", key: "other" },
  ArmorBag: { label: "盔甲袋", key: "other" },
  TransferAnchor: { label: "传送锚", key: "other" },
  WHummusMultiModBalancing: { label: "多模组平衡", key: "other" },
  ThrowerUnification: { label: "投手统一", key: "other" },
  EquipmentReforge: { label: "装备重铸", key: "other" },
  WingSlotExtra: { label: "翅膀栏位", key: "other" },
  GodNPC: { label: "友善 NPC 强化", key: "other" },
  RecipeBrowser: { label: "合成表", key: "other" },
  RecipeBrowserPinyin: { label: "合成表拼音搜索", key: "other" },
  MagicStoragePinYin144: { label: "魔法存储拼音搜索", key: "other" },
  BossChecklist: { label: "Boss 清单", key: "other" },
  BetterMultiplayer: { label: "联机规则", key: "other" },
  GravityDontFlipScreen: { label: "重力不翻转屏幕", key: "other" },
  CalamityCrossmodVulnerabilities: { label: "跨模组弱点", key: "other" },
  CalamityCN: { label: "灾厄汉化", key: "other" },
  ThoriumModzhcn: { label: "瑟银汉化", key: "other" },
  PackBuilder: { label: "tPackBuilder", key: "other" },
  SilkyUIFramework: { label: "SilkyUI", key: "other" },
  SerousCommonLib: { label: "Serous 公共库", key: "other" },
  AkashicGrimoire: { label: "阿卡西魔典", key: "other" },
};

/** 书里写的分组对应的模组内部名。 */
export const modId = (key: ModKey): string => Object.keys(MOD_NAMES).find((id) => MOD_NAMES[id]!.key === key) ?? key;

let titles: Map<string, string> | undefined;
/** 没收录的模组用它在游戏里的名字，方括号里的补充说明不要。 */
const titleOf = (mod: string) => {
  titles ??= new Map(getInstalledMods().map((one) => [one.id, one.name.replace(/\s*[([（【].*/, "") || one.name]));
  return titles.get(mod) ?? mod;
};

const styles = new Map<string, ModStyle>();
/** 按模组名得到来源标记，没收录的模组显示它在游戏里的名字。同一个模组总是同一个对象，标签不会无谓重画。 */
export function modNamed(mod: string): ModStyle {
  let style = styles.get(mod);
  if (!style) {
    const known = MOD_NAMES[mod];
    styles.set(mod, style = { ...MODS[known?.key ?? "other"], label: known?.label ?? titleOf(mod) });
  }
  return style;
}
/** 物品和怪物的 id 是“模组名:名字”。 */
export const itemMod = (id: string): ModStyle => modNamed(id.slice(0, id.indexOf(":")));
