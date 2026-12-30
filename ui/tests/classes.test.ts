import { expect, test } from "bun:test";
import { CLASS_GUIDES, CLASS_STAGES, COMMON_GEAR, recommendedStageForDefeated } from "../classes.ts";
import { ALL_BOSSES } from "../data/bosses.ts";

test("every class has gear for every stage, and no row leaves a single card on a second line", () => {
  const rows: string[][] = Object.values(COMMON_GEAR).map((gear) => gear.items);
  for (const guide of CLASS_GUIDES) {
    expect(guide.loadouts.map((loadout) => loadout.stageId)).toEqual(CLASS_STAGES.map((stage) => stage.id));
    for (const { armors, weapons, accessories, healing } of guide.loadouts) rows.push(armors, weapons, accessories, healing ?? ["-"]);
    for (const { weapons, synergyItems } of guide.branches) rows.push(weapons, synergyItems ?? ["-"]);
  }
  for (const row of rows) {
    expect(row.length).toBeGreaterThan(0);
    expect(row.length).toBeLessThanOrEqual(6);
    expect(new Set(row).size).toBe(row.length);
  }
});

test("beating any boss never sends the player back a stage", () => {
  const order = CLASS_STAGES.map((stage) => stage.id);
  const defeated: Record<string, boolean> = {};
  let last = 0;
  for (const boss of ALL_BOSSES) {
    defeated[boss.id] = true;
    const now = order.indexOf(recommendedStageForDefeated(defeated));
    expect(now).toBeGreaterThanOrEqual(last);
    last = now;
  }
  expect(last).toBe(order.length - 1);
  // 只记到最后几个首领时也算终局
  for (const id of ["exo_mechs", "supreme_calamitas", "yharon", "primordials"]) expect(recommendedStageForDefeated({ [id]: true })).toBe("endgame");
});
