import { expect, test } from "bun:test";
import { CRAFTING, HoldRepeat, stepTo } from "../holdRepeat.ts";

const hold = (repeat: HoldRepeat, frames: number) => Array.from({ length: frames }, () => repeat.frame(true)).filter(Boolean);

test("a short press is one click and nothing else", () => {
  const repeat = new HoldRepeat();
  expect(hold(repeat, 20)).toEqual([]);
  expect(repeat.frame(false)).toBe(0);
  expect(repeat.clicked()).toBe(true);
});

test("holding repeats faster and faster, and its release is no click", () => {
  const repeat = new HoldRepeat();
  const steps = hold(repeat, 60 * 5);
  expect(steps.slice(0, 20)).toEqual(Array(20).fill(1));
  expect(steps[20]).toBe(10);
  expect(steps.at(-1)).toBe(100);
  repeat.frame(false);
  expect(repeat.clicked()).toBe(false);
  // the next one starts slowly again
  expect(hold(repeat, 24)).toEqual([1]);
});

test("a hold that ended off the button does not swallow the next click", () => {
  const repeat = new HoldRepeat();
  hold(repeat, 100);
  repeat.frame(false);
  repeat.frame(true);
  repeat.frame(false);
  expect(repeat.clicked()).toBe(true);
});

test("large steps land on round numbers", () => {
  expect(stepTo(7, 1, 1)).toBe(8);
  expect(stepTo(7, 1, -1)).toBe(6);
  expect(stepTo(23, 10, 1)).toBe(30);
  expect(stepTo(30, 10, 1)).toBe(40);
  expect(stepTo(23, 10, -1)).toBe(20);
  expect(stepTo(200, 100, -1)).toBe(100);
});

test("crafting goes one at a time, slowly at first", () => {
  const repeat = new HoldRepeat(CRAFTING);
  expect(hold(repeat, 23)).toEqual([]);
  // about ten a second, then thirty
  expect(hold(repeat, 60)).toEqual(Array(10).fill(1));
  expect(hold(repeat, 60)).toEqual(Array(20).fill(1));
  expect(hold(repeat, 60)).toEqual(Array(30).fill(1));
  repeat.frame(false);
  expect(repeat.clicked()).toBe(false);
});
