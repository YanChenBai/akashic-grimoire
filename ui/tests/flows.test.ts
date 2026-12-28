import { expect, test } from "bun:test";
import { ALL_BOSSES, BOSS_STAGES } from "../data/bosses.ts";
import { FLOW_TABS, FLOWS, flowState } from "../data/flows.ts";
import { TOWN_NPCS, PYLONS } from "../data/npcs.ts";
import { ORE_TIERS } from "../data/ores.ts";
import { bossProgress, visibleRows } from "../data/progress.ts";
import { tierPicks } from "../pages/pickaxes.ts";

const all = { vanilla: true, calamity: true, thorium: true };

test("every reference in the guides points at real data", () => {
  const bosses = new Set(ALL_BOSSES.map((boss) => boss.id));
  expect(bosses.size).toBe(ALL_BOSSES.length);
  for (const step of FLOWS.flatMap((flow) => flow.steps)) {
    if (step.boss) expect(bosses).toContain(step.boss);
    if (step.unlock) expect(bosses).toContain(step.unlock);
  }
  for (const tier of ORE_TIERS) {
    if (tier.gate) expect(bosses).toContain(tier.gate);
    for (const ore of tier.ores) if (ore.boss) expect(bosses).toContain(ore.boss);
  }
  const npcs = new Set(TOWN_NPCS.map((npc) => npc.name));
  expect(npcs.size).toBe(TOWN_NPCS.length);
  for (const npc of TOWN_NPCS) {
    for (const id of npc.bosses ?? []) expect(bosses).toContain(id);
    for (const name of [...npc.love, ...npc.like, ...npc.dislike, ...npc.hate]) expect(npcs).toContain(name);
  }
  for (const group of PYLONS.flatMap((pylon) => pylon.combos)) {
    for (const name of [...group.npcs, ...group.sellers]) expect(npcs).toContain(name);
    expect(group.prices.length).toBe(group.npcs.length);
    expect(group.why.length).toBe(group.npcs.length);
  }
  expect(FLOW_TABS.map((tab) => tab.id).slice(2).sort()).toEqual(FLOWS.map((flow) => flow.id).sort());
});

test("ore tiers climb", () => {
  for (let i = 1; i < ORE_TIERS.length; i++) expect(ORE_TIERS[i]!.pick).toBeGreaterThan(ORE_TIERS[i - 1]!.pick);
});

test("step ids are unique and follow boss kills", () => {
  for (const flow of FLOWS) {
    expect(new Set(flow.steps.map((step) => step.id)).size).toBe(flow.steps.length);
    for (const step of flow.steps.filter((step) => step.unlock)) {
      expect(flowState(step, {})).toBe("later");
      expect(flowState(step, { [step.unlock!]: true })).not.toBe("later");
    }
  }
});

test("a row opens once any boss of the previous row is beaten", () => {
  const rows = BOSS_STAGES.flatMap((stage) => visibleRows(stage, all));
  const [first, second, third] = rows;
  const fresh = bossProgress(rows, {});
  expect(first!.every((boss) => fresh.get(boss.id) === "now")).toBe(true);
  expect(second!.every((boss) => fresh.get(boss.id) === "later")).toBe(true);
  const next = bossProgress(rows, { [first![0]!.id]: true });
  expect(next.get(first![0]!.id)).toBe("past");
  expect(second!.every((boss) => next.get(boss.id) === "now")).toBe(true);
  expect(third!.every((boss) => next.get(boss.id) === "later")).toBe(true);
});

test("hiding mods leaves rows of at most three and loses no vanilla boss", () => {
  const rows = BOSS_STAGES.flatMap((stage) => visibleRows(stage, { ...all, calamity: false, thorium: false }));
  expect(rows.every((row) => row.length > 0 && row.length <= 3)).toBe(true);
  expect(rows.flat()).toEqual(ALL_BOSSES.filter((boss) => boss.modKey === "vanilla"));
});

test("pickaxes sit on the tier their hardest ore needs", () => {
  const pick = (name: string, power: number, ores: string[], craftable = true) => ({ id: name, itemType: 1, name, modKey: "vanilla", power, craftable, materials: [], ores });
  const tier = (power: number) => ORE_TIERS.reduce((best, entry, index) => entry.pick <= power ? index : best, 0);
  const hell = tierPicks([pick("熔岩镐", 100, ["狱石"])])[0]!;
  expect(ORE_TIERS[hell.tier]!.ores.map((ore) => ore.name)).toContain("狱石");
  // 掉落的镐放在它刚好能派上用场的前一档
  expect(tierPicks([pick("掉落镐", 110, [], false)])[0]!.tier).toBe(tier(110) - 1);
});
