// 镐子按配方里最难挖的矿归到“做它要先过哪一档”；掉落的镐按能挖到的档位往前放一档。
import { getPickaxes, type Pickaxe } from "../bridge.ts";
import { ORE_TIERS, type FlowOre, type OreTier } from "../data/ores.ts";

export interface TieredPick extends Pickaxe {
  tier: number;
}

export const ALL_ORES: readonly (FlowOre & { tier: number })[] = ORE_TIERS.flatMap((tier, index) => tier.ores.map((ore) => ({ ...ore, tier: index })));

const reachOf = (power: number, tiers: readonly OreTier[]) => tiers.reduce((best, tier, index) => tier.pick <= power ? index : best, 0);

export function tierPicks(picks: readonly Pickaxe[], tiers: readonly OreTier[] = ORE_TIERS): TieredPick[] {
  const tierOf = new Map(tiers.flatMap((tier, index) => tier.ores.map((ore) => [ore.name, index] as const)));
  return picks.map((pick) => {
    const reach = reachOf(pick.power, tiers);
    let tier = Math.max(-1, ...pick.ores.map((name) => tierOf.get(name) ?? -1));
    // 配方只用到很早的矿，却能挖很后面的：多半靠 Boss 材料，不能归到开局
    if (reach - tier > 2) tier = -1;
    if (tier < 0) tier = pick.craftable || pick.power < 250 ? Math.max(0, reach - 1) : reach;
    return { ...pick, tier };
  }).sort((a, b) => Number(b.craftable) - Number(a.craftable) || a.power - b.power);
}

let cached: TieredPick[] | undefined;
export const allPicks = (): TieredPick[] => cached ??= tierPicks(getPickaxes(ALL_ORES.map((ore) => ore.name)));
