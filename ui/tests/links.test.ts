import { afterAll, expect, test } from "bun:test";

// 假的图鉴：只有这些物品和怪物
const items = ["凝胶", "铁剑"];
const monsters = ["史莱姆", "红史莱姆", "猩红史莱姆", "哥布林侦察兵", "恶魔", "僵尸", "暗能量"];
const find = (names: string[]) => (text: string) => names.flatMap((name) => [...text.matchAll(new RegExp(name, "g"))].flatMap((hit) => [hit.index, name.length]));
const host = globalThis as { __akashic?: unknown };
const before = host.__akashic;
host.__akashic = { namesIn: find(items), monstersIn: find(monsters) };
afterAll(() => { host.__akashic = before; });

const { linkify } = await import("../links.ts");
const links = (text: string, self?: string) => linkify(text, self).filter((part) => typeof part !== "string").map((part) => `${part.kind}:${part.label}`);

test("a monster followed by a drop rate is a link, however short its name", () => {
  expect(links("僵尸（2.5%） · 恶魔（<0.01%）")).toEqual(["monster:僵尸", "monster:恶魔"]);
});

test("ordinary words are not taken for monsters", () => {
  expect(links("在恶魔祭坛合成，击杀史莱姆，用暗能量污染")).toEqual([]);
  expect(links("击杀哥布林侦察兵，或击败「恶魔」")).toEqual(["monster:哥布林侦察兵", "monster:恶魔"]);
});

test("a page does not link to itself or to part of its own name", () => {
  expect(links("猩红史莱姆延续了哥布林侦察兵", "猩红史莱姆")).toEqual(["monster:哥布林侦察兵"]);
  expect(linkify("猩红史莱姆很黏", "猩红史莱姆")).toEqual(["猩红史莱姆很黏"]);
});
