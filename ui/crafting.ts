import type { ItemDetail, MaterialTotal, TreeNode } from "./bridge.ts";

export interface CraftingRules {
  yields: Record<number, number>;
  groups: Record<number, number[]>;
  members: Record<number, number[]>;
}

export interface Requirement extends MaterialTotal {
  available?: number;
}

export function planCraft(
  detail: Pick<ItemDetail, "id" | "itemType" | "tree">,
  counts: Record<number, number>,
  rules: CraftingRules,
  lookup: (id: string) => TreeNode[],
  quantity = 1,
) {
  const stock = { ...counts };
  /** 按批合成多出来的，后面的分支可以接着用 */
  const spare: Record<number, number> = {};
  const branches = new Map<TreeNode, Requirement>();
  const totals = new Map<string, Requirement>();
  const ancestors = new Set([detail.id]);

  // 每条分支先用指定材料，再用这条配方允许的替代品。库存只在本次计算内扣减。
  function take(from: Record<number, number>, type: number, needed: number) {
    const used = Math.min(from[type] ?? 0, needed);
    if (used) from[type]! -= used;
    return used;
  }

  function need(requirement: Requirement, count: number, available: number) {
    const key = requirement.id ?? requirement.name;
    const total = totals.get(key);
    if (total) {
      total.count += count;
      total.available = (total.available ?? 0) + available;
    } else {
      totals.set(key, { ...requirement, count, available });
    }
  }

  function visit(node: TreeNode, parent: number, batches: number, depth: number) {
    const { id, itemType, name } = node;
    const count = node.count * batches;
    let available = take(stock, itemType, count);
    for (const group of rules.groups[parent] ?? []) {
      if (available === count) break;
      const members = rules.members[group] ?? [];
      if (!members.includes(itemType)) continue;
      for (const type of members) {
        available += take(stock, type, count - available);
        if (available === count) break;
      }
    }

    const owned = available;
    available += take(spare, itemType, count - available);
    const requirement = { id, itemType, name, count, available: available + (stock[itemType] ?? 0) };
    branches.set(node, requirement);
    if (id && !node.gathered && depth < 7 && !ancestors.has(id)) {
      // 原生详情树只下发五层，原材料汇总则继续展开到第八层。
      const children = depth === 4 ? lookup(id) : node.children;
      if (children.length) {
        // 用到的成品也要留着，不列出来就会被当成不需要
        if (owned) need(requirement, owned, owned);
        const missing = count - available;
        if (!missing) return;
        const output = rules.yields[itemType] ?? 1;
        const runs = Math.ceil(missing / output);
        spare[itemType] = (spare[itemType] ?? 0) + runs * output - missing;
        ancestors.add(id);
        for (const child of children) visit(child, itemType, runs, depth + 1);
        ancestors.delete(id);
        return;
      }
    }

    need(requirement, count, available);
  }

  const batches = Math.ceil(quantity / (rules.yields[detail.itemType] ?? 1));
  for (const node of detail.tree) visit(node, detail.itemType, batches, 0);
  // 汇总只加一次未分配库存，保留超出需求的真实数量。
  const materials = [...totals.values()];
  for (const m of materials) {
    m.available = (m.available ?? 0) + (stock[m.itemType] ?? 0);
  }
  materials.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return { branches, materials };
}
