// Boss 流程图的排行和进度。
import type { PlayMod } from "../mods.ts";
import type { BossEntry, BossStage } from "./bosses.ts";
import type { FlowState } from "./flows.ts";

/** 关掉某个模组后重新排行，每行三个；阶段末尾的关底 Boss 独占一行。 */
export function visibleRows(stage: BossStage, shownMod: (mod: PlayMod) => boolean): BossEntry[][] {
  const lastRow = stage.rows[stage.rows.length - 1]!;
  const shown = stage.rows.flat().filter((boss) => shownMod(boss.modKey as PlayMod));
  const gate = lastRow.length === 1 && shown[shown.length - 1] === lastRow[0] ? shown.pop() : undefined;
  const rows: BossEntry[][] = [];
  for (let i = 0; i < shown.length; i += 3) rows.push(shown.slice(i, i + 3));
  if (gate) rows.push([gate]);
  return rows;
}

/** 阶段末尾单独一行的是关底 Boss。 */
export const isGate = (stage: BossStage, row: readonly BossEntry[]) => {
  const last = stage.rows[stage.rows.length - 1]!;
  return row.length === 1 && last.length === 1 && last[0] === row[0];
};

/** 上一排打过任意一个，这一排就能打。 */
export function bossProgress(rows: readonly (readonly BossEntry[])[], defeated: Record<string, boolean>): Map<string, FlowState> {
  const out = new Map<string, FlowState>();
  rows.forEach((row, index) => {
    const open = index === 0 || rows[index - 1]!.some((boss) => defeated[boss.id]);
    for (const boss of row) out.set(boss.id, defeated[boss.id] ? "past" : open ? "now" : "later");
  });
  return out;
}
