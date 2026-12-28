import { expect, test } from "bun:test";
import { planCraft, type CraftingRules } from "../crafting.ts";
import type { TreeNode } from "../bridge.ts";

function item(itemType: number, count: number, children: TreeNode[] = []): TreeNode {
  return { itemType, id: String(itemType), name: String(itemType), count, children };
}

const rules: CraftingRules = { yields: {}, groups: {}, members: {} };
const target = (tree: TreeNode[]) => ({ id: "root", itemType: 100, tree });

test("shared ingredients are consumed once and surplus is visible", () => {
  const first = item(1, 3);
  const second = item(1, 5);
  const recipe = target([first, second]);
  const counts = { 1: 6 };
  const plan = planCraft(recipe, counts, rules, () => []);
  expect(plan.branches.get(second)?.available).toBe(3);
  expect(plan.materials[0]).toMatchObject({ count: 8, available: 6 });
  expect(counts[1]).toBe(6);
  expect(planCraft(recipe, { 1: 42 }, rules, () => []).materials[0]?.available).toBe(42);
});

test("materials found in the world are not broken down", () => {
  const star = { ...item(2, 3, [item(1, 5)]), gathered: true };
  expect(planCraft(target([star]), {}, rules, () => []).materials.map((need) => [need.itemType, need.count])).toEqual([[2, 3]]);
});

test("owned intermediates are listed instead of their branch and batches share leftovers", () => {
  const recipe = target([item(2, 3, [item(1, 4)]), item(2, 1, [item(1, 4)])]);
  const batches = { ...rules, yields: { 2: 3 } };
  const list = (counts: Record<number, number>) => planCraft(recipe, counts, batches, () => []).materials.map((need) => [need.itemType, need.available, need.count]);
  expect(list({ 2: 4 })).toEqual([[2, 4, 4]]);
  expect(list({ 2: 9 })).toEqual([[2, 9, 4]]);
  expect(list({ 2: 1 })).toEqual([[1, 0, 4], [2, 1, 1]]);
  expect(list({})).toEqual([[1, 0, 8]]);
});

test("substitutes are restricted to the recipe accepting their group", () => {
  const recipe = target([item(1, 3), item(2, 1, [item(1, 2)])]);
  const groups = { ...rules, groups: { 100: [8] }, members: { 8: [1, 3] } };
  const plan = planCraft(recipe, { 3: 12 }, groups, () => []);
  expect(plan.materials[0]).toMatchObject({ count: 5, available: 3 });
});

test("deep lookup stops when a recipe loops back to an ancestor", () => {
  const chain = [1, 2, 3, 4].reduceRight((child, type) => item(type, 1, [child]), item(5, 1));
  const plan = planCraft(target([chain]), {}, rules, () => [item(1, 7)]);
  expect(plan.materials[0]).toMatchObject({ itemType: 1, count: 7 });
});

test("tracking a custom output count rounds batches and shares intermediate stock", () => {
  const recipe = target([item(2, 3, [item(1, 4)])]);
  const batches = { ...rules, yields: { 100: 2, 2: 3 } };
  const plan = planCraft(recipe, { 2: 3 }, batches, () => [], 5);
  expect(plan.materials[0]).toMatchObject({ itemType: 1, count: 8 });
});
