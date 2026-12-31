// 把正文里出现的 Boss、NPC、晶塔和物品名认出来，好换成可点击的条目。
import { itemNamesIn, monsterNamesIn } from "./bridge.ts";
import { PLACE_NAMES } from "./data/biomes.ts";
import { ALL_BOSSES } from "./data/bosses.ts";
import { PYLONS, TOWN_NPCS } from "./data/npcs.ts";

/** 只在正文展示时断行，保留分号和已有的段落。 */
export const breakClauses = (text: string) => text.replace(/([；;])[ \t　]*(?=\S)/g, "$1\n");

export type LinkKind = "item" | "boss" | "npc" | "pylon" | "monster" | "place";
export interface Link {
  kind: LinkKind;
  /** 物品名、怪物名、Boss id、NPC 名、晶塔 id 或地名 */
  target: string;
  /** 显示的字。原文省掉了后缀时，这里是补全后的名字。 */
  label: string;
}
export type Segment = string | Link;

/** 正文里常用的别称。 */
const NICKNAMES: Record<string, string> = {
  肉山: "wall_of_flesh", 血肉墙: "wall_of_flesh", 星流巨械: "exo_mechs", 史莱姆皇后: "queen_slime", 水母皇后: "queen_jellyfish",
  腐巢意志: "hive_mind", 血肉宿主: "hive_mind", 世界吞噬怪: "eow_boc", 克苏鲁之脑: "eow_boc", 世吞: "eow_boc", 克脑: "eow_boc", 月球领主: "moon_lord", 月亮领主: "moon_lord", 月总: "moon_lord",
  骷髅王: "skeletron", 机械三王: "mech_bosses", 三机械: "mech_bosses", 堕落注视者: "fallen_beholder", "虚空凝瞳·堕落注视者": "fallen_beholder", 亵渎天神: "providence",
  丛林龙: "yharon", 神明吞噬者: "dog", 利维坦: "leviathan", 瘟疫使者: "plaguebringer", 无尽虚空: "sentinels", 风暴编织者: "sentinels",
  西格纳斯: "sentinels",
};

/** 两个字的物品名只认这些，其余多半是普通用词。 */
const SHORT_NAMES = /[镐剑弓枪锤矿锭鞋靴匣]$|^(火把|熔炉|铁砧|炸弹|抓钩|狱石|陨石|木材|木桌|木椅|工作台)$/;
/** 图鉴里确有同名物品或怪物，但正文里指的是地形、系统、职业或一类东西。 */
const COMMON_WORDS = /^(暴风雪|硫磺海|机械|装备|武器|饰品|前期|丛林|海洋|沙漠|森林|雪原|地牢|地下|天空|召唤|挖矿|合成|平台|祭坛|空岛|宝石|晶塔|翅膀|困难模式|模组手册|治疗|存储|神圣之地|高防御|灾厄之|.*之地|月球|史莱姆|暗能量|亵渎能量|大背包|定位器$)$/;
const EDGE = /[\s「」：+×（）/]/;

const known = new Map<string, Link>();
const learn = (label: string, kind: LinkKind, target: string) => {
  if (!known.has(label)) known.set(label, { kind, target, label });
};
for (const [label, id] of Object.entries(NICKNAMES)) learn(label, "boss", id);
for (const boss of ALL_BOSSES) learn(boss.name, "boss", boss.id);
for (const pylon of PYLONS) learn(pylon.name, "pylon", pylon.id);
// “牧师”更常指职业
for (const npc of TOWN_NPCS) if (npc.name !== "牧师") learn(npc.name, "npc", npc.name);
for (const place of PLACE_NAMES) learn(place, "place", place);
/** 名字正好是书里的 Boss 或 NPC 时返回它。 */
export const linkOf = (name: string): Link | undefined => known.get(name);
/** 固定名字的第一个字。正文里大多数位置不在其中，不用逐个长度去试。 */
const FIRST = new Set([...known.keys()].map((label) => label[0]));
const LONGEST = Math.max(16, ...[...known.keys()].map((label) => label.length));

const cache = new Map<string, readonly Segment[]>();

/** 正好叫这个名字的 Boss、NPC、地方或物品。 */
function named(label: string): Link | undefined {
  if (COMMON_WORDS.test(label)) return undefined;
  return known.get(label) ?? (itemNamesIn(label).get(0)?.has(label.length) ? { kind: "item", target: label, label } : undefined);
}

/** “恶魔 / 猩红祭坛”：斜杠前的词省掉了和后一个名字共用的后缀，补上再认。`before` 是斜杠前的文字，`next` 是后一个名字。 */
function shortened(before: string, next: string): { link: Link; size: number } | undefined {
  const word = /[\u4e00-\u9fff·]+$/.exec(before)?.[0].slice(-6) ?? "";
  for (let size = word.length; size > 0; size--)
    for (let cut = 1; cut < next.length; cut++) {
      const link = named(word.slice(-size) + next.slice(cut));
      if (link) return { link, size };
    }
  return undefined;
}

/** 从后往前补，“甲 / 乙 / 丙祭坛”里的甲和乙都能认出来。 */
function completed(parts: readonly Segment[], self: string): readonly Segment[] {
  const out: Segment[] = [];
  let next = "";
  for (let index = parts.length - 1; index >= 0; index--) {
    const part = parts[index]!;
    if (typeof part !== "string") {
      out.unshift(part);
      next = part.label;
      continue;
    }
    let rest = part;
    for (let gap; next && (gap = / ?[/／] ?$/.exec(rest)?.[0]);) {
      const before = rest.slice(0, -gap.length);
      const found = shortened(before, next);
      if (!found || found.link.label === self) break;
      out.unshift(found.link, gap);
      next = found.link.label;
      rest = before.slice(0, -found.size);
    }
    if (rest) out.unshift(rest);
    next = "";
  }
  return out;
}

/** `self`：当前页自己的名字，不再做成条目。 */
export function linkify(text: string, self = ""): readonly Segment[] {
  const key = `${self}\n${text}`;
  const done = cache.get(key);
  if (done) return done;

  const items = itemNamesIn(text);
  const monsters = monsterNamesIn(text);
  const listed = /[+「：]/.test(text);
  const isItem = (at: number, label: string): boolean => {
    if (!items.get(at)?.has(label.length) || /^[\x00-\x7f]+$/.test(label)) return false;
    if (!COMMON_WORDS.test(label) && (label.length > 2 || SHORT_NAMES.test(label))) return true;
    // “A + B”“「A」”这类明确列举的写法，再短也是物品
    const before = text[at - 1];
    const after = text[at + label.length];
    return listed && (!before || EDGE.test(before)) && (!after || EDGE.test(after));
  };
  // 怪物名后面跟着掉落概率时一定是怪物；短名字多半是普通用词，只在单独括起来时才算
  const drops = (at: number, label: string) => Boolean(monsters.get(at)?.has(label.length)) && /^（(?:[\d.<]+%)/.test(text.slice(at + label.length));
  const isMonster = (at: number, label: string) => Boolean(monsters.get(at)?.has(label.length)) && !COMMON_WORDS.test(label)
    && (label.length > 2 || (text[at - 1] === "「" && text[at + label.length] === "」"));
  const out: Segment[] = [];
  let plain = "";
  for (let at = 0; at < text.length;) {
    const letter = text[at]!;
    if (!FIRST.has(letter) && !items.has(at) && !monsters.has(at) && self[0] !== letter) {
      plain += letter;
      at++;
      continue;
    }
    let link: Link | undefined;
    let skip = 1;
    for (let size = Math.min(LONGEST, text.length - at); size > 1; size--) {
      const label = text.substr(at, size);
      // 自己的名字整个跳过，免得认出其中的半截
      if (label === self) {
        skip = size;
        break;
      }
      if (label === "海盗" && text.startsWith("入侵", at + 2)) continue;
      link = known.get(label)
        ?? (drops(at, label) ? { kind: "monster", target: label, label } : undefined)
        ?? (isItem(at, label) ? { kind: "item", target: label, label } : undefined)
        ?? (isMonster(at, label) ? { kind: "monster", target: label, label } : undefined);
      if (link) break;
    }
    if (link) {
      if (plain) out.push(plain);
      plain = "";
      out.push(link);
      at += link.label.length;
    } else {
      plain += text.substr(at, skip);
      at += skip;
    }
  }
  if (plain) out.push(plain);
  const all = /[/／]/.test(text) ? completed(out, self) : out;
  cache.set(key, all);
  return all;
}
