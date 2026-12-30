import { expect, test } from "bun:test";
import { GUIDE_GROUPS, guidePages, MOD_GUIDES, PACK } from "../data/guides.ts";

const mod = (id: string) => ({ id, name: `${id} name`, version: "1.2", about: "第一段\n第二段" });
const ids = (mods: string[]) => guidePages(mods.map(mod)).map((page) => page.id);

test("every written page has its own id and says something", () => {
  expect(new Set(MOD_GUIDES.map((page) => page.id)).size).toBe(MOD_GUIDES.length);
  for (const page of MOD_GUIDES) expect(page.summary && page.tag).toBeTruthy();
});

test("only installed mods have a page, and all of them do", () => {
  const pages = ids(["ModLoader", "CalamityMod", "SomethingNew"]);
  expect(pages).toContain("CalamityMod");
  expect(pages).toContain("SomethingNew");
  expect(pages).not.toContain("ThoriumMod");
  expect(pages).not.toContain("ModLoader");
});

test("a mod nobody wrote about shows its own version and introduction", () => {
  const page = guidePages([mod("CalamityMod"), mod("SomethingNew")]).find((one) => one.id === "SomethingNew")!;
  expect(page).toMatchObject({ group: "other", slot: 1, steps: [], summary: "", tag: "版本 1.2" });
  expect(page.mod?.about).toBe("第一段\n第二段");
});

test("the page about the whole pack needs the mods it speaks of", () => {
  const { needs } = MOD_GUIDES.find((page) => page.id === PACK)!;
  expect(needs?.length).toBeGreaterThan(0);
  expect(ids([...needs!])).toContain(PACK);
  expect(ids(needs!.slice(1))).not.toContain(PACK);
});

test("pages are sorted by group", () => {
  const order = GUIDE_GROUPS.map(([id]) => id);
  const groups = guidePages(["SomethingNew", ...MOD_GUIDES.map((page) => page.id)].map(mod)).map((page) => order.indexOf(page.group));
  expect(groups).toEqual([...groups].sort((a, b) => a - b));
});
