import { afterAll, expect, test } from "bun:test";

// 假的图鉴：只有这些物品和怪物
const items = ["凝胶", "铁剑", "恶魔祭坛", "猩红祭坛", "精金熔炉", "钛金熔炉", "渊海匣", "深渊匣"];
const monsters = ["史莱姆", "红史莱姆", "猩红史莱姆", "哥布林侦察兵", "恶魔", "僵尸", "暗能量"];
const find = (names: string[]) => (text: string) => names.flatMap((name) => [...text.matchAll(new RegExp(name, "g"))].flatMap((hit) => [hit.index, name.length]));
const host = globalThis as { __akashic?: unknown };
const before = host.__akashic;
host.__akashic = { namesIn: find(items), monstersIn: find(monsters) };
afterAll(() => { host.__akashic = before; });

const { breakClauses, linkify } = await import("../links.ts");
test("正文在分号后换行，已有分段和末尾分号不增行", () => {
  expect(breakClauses("甲；乙; 丙；\n丁；")).toBe("甲；\n乙;\n丙；\n丁；");
  expect(breakClauses("甲；\r\n\r\n乙")).toBe("甲；\r\n\r\n乙");
  expect(linkify(breakClauses("恶魔祭坛；猩红祭坛")).map(part => typeof part === "string" ? part : part.label))
    .toEqual(["恶魔祭坛", "；\n", "猩红祭坛"]);
});

const links = (text: string, self?: string) => linkify(text, self).filter((part) => typeof part !== "string").map((part) => `${part.kind}:${part.label}`);

test("a monster followed by a drop rate is a link, however short its name", () => {
  expect(links("僵尸（2.5%） · 恶魔（<0.01%）")).toEqual(["monster:僵尸", "monster:恶魔"]);
});

test("ordinary words are not taken for monsters", () => {
  expect(links("在恶魔洞穴合成，击杀史莱姆，用暗能量污染")).toEqual([]);
  expect(links("击杀哥布林侦察兵，或击败「恶魔」")).toEqual(["monster:哥布林侦察兵", "monster:恶魔"]);
});

test("a page does not link to itself or to part of its own name", () => {
  expect(links("猩红史莱姆延续了哥布林侦察兵", "猩红史莱姆")).toEqual(["monster:哥布林侦察兵"]);
  expect(linkify("猩红史莱姆很黏", "猩红史莱姆")).toEqual(["猩红史莱姆很黏"]);
});

test("names that share their ending are each a link", () => {
  expect(links("在「恶魔 / 猩红祭坛」合成")).toEqual(["item:恶魔祭坛", "item:猩红祭坛"]);
  expect(linkify("在恶魔/猩红祭坛用").map((part) => typeof part === "string" ? part : part.label)).toEqual(["在", "恶魔祭坛", "/", "猩红祭坛", "用"]);
  expect(links("精金 / 钛金熔炉")).toEqual(["item:精金熔炉", "item:钛金熔炉"]);
  expect(links("在深海箱或渊海/深渊匣内获得")).toEqual(["item:渊海匣", "item:深渊匣"]);
  expect(links("恶魔 / 猩红 / 猩红祭坛")).toEqual(["item:恶魔祭坛", "item:猩红祭坛", "item:猩红祭坛"]);
});

test("a slash between unrelated words adds nothing", () => {
  expect(links("沙滩/水面/铁剑")).toEqual(["item:铁剑"]);
  expect(links("恶魔 / 猩红祭坛", "恶魔祭坛")).toEqual(["item:猩红祭坛"]);
});
