import { expect, test } from "bun:test";
import { fillIn, FrameQueue, type Left } from "../frames.ts";

function setup() {
  let time = 0;
  const done: string[] = [];
  const queue = new FrameQueue(() => time);
  const job = (name: string, cost: number, then: () => Left = () => {}) => () => {
    time += cost;
    done.push(name);
    return then();
  };
  return { queue, done, job };
}

test("a frame stops before the work that would not fit", () => {
  const { queue, done, job } = setup();
  for (const name of ["a", "b", "c", "d"]) queue.add(job(name, 3));
  queue.work(7, 0);
  expect(done).toEqual(["a", "b"]);
  queue.work(7, 0);
  expect(done).toEqual(["a", "b", "c", "d"]);
  expect(queue.busy).toBe(false);
});

test("a job longer than the budget still gets its frame", () => {
  const { queue, done, job } = setup();
  queue.add(job("long", 30));
  queue.add(job("next", 1));
  queue.work(7, 0);
  expect(done).toEqual(["long"]);
});

test("what a job adds comes before what was after it", () => {
  const { queue, done, job } = setup();
  queue.add(job("page", 1, () => { queue.add(job("head", 1)); queue.add(job("body", 1)); }));
  queue.add(job("other", 1));
  queue.work(100, 0);
  expect(done).toEqual(["page", "head", "body", "other"]);
});

test("the rest of a list is done next or after the others", () => {
  const { queue, done, job } = setup();
  let rows = 0;
  queue.add(job("row", 1, () => ++rows < 2 ? "next" : rows < 4 ? "later" : undefined));
  queue.add(job("side", 1));
  queue.work(100, 0);
  expect(done).toEqual(["row", "row", "side", "row", "row"]);
});

test("hidden work waits for the visible and has its own budget", () => {
  const { queue, done, job } = setup();
  let open = false;
  queue.add(job("hidden", 2), () => open);
  queue.add(job("hidden too", 2), () => open);
  queue.add(job("seen", 2));
  queue.work(4, 0);
  expect(done).toEqual(["seen"]);
  queue.work(20, 2);
  expect(done).toEqual(["seen", "hidden"]);
  open = true;
  queue.work(20, 0);
  expect(done).toEqual(["seen", "hidden", "hidden too"]);
});

test("cancelled work is not done, even from inside the job that added it", () => {
  const { queue, done, job } = setup();
  queue.add(job("a", 1))();
  queue.add(job("b", 1, () => { queue.add(job("c", 1))(); }));
  queue.work(100, 0);
  expect(done).toEqual(["b"]);
});

test("a list keeps what is placed and fills in from the top", () => {
  expect(fillIn([1, 2, 3, 4], [], 2)).toEqual([1, 2]);
  expect(fillIn([1, 9, 8, 2, 3], [1, 2, 3], 1)).toEqual([1, 9, 2, 3]);
  expect(fillIn([1, 3], [1, 2, 3], 0)).toEqual([1, 3]);
  expect(fillIn([], [1, 2], 0)).toEqual([]);
  // another list altogether takes the places one by one
  expect(fillIn([5, 6, 7], [1, 2], 1)).toEqual([5, 2]);
  expect(fillIn([5, 6, 7], [5, 2], 1)).toEqual([5, 6]);
  const all = [1, 2];
  expect(fillIn(all, [1], 3)).toBe(all);
});

test("a long job does not stop the frames after it from doing any work", () => {
  let time = 0;
  const done: string[] = [];
  // the clock moves on its own, as a real one does
  const queue = new FrameQueue(() => time += 0.01);
  for (const [name, cost] of [["long", 30], ["a", 1], ["b", 1]] as const) queue.add(() => { time += cost; done.push(name); }, () => false);
  for (let frame = 0; frame < 3; frame++) queue.work(6, 5);
  expect(done).toEqual(["long", "a", "b"]);
});

test("what a job leaves for after it counts as its time", () => {
  let time = 0;
  let layouts = 0;
  const queue = new FrameQueue(() => time);
  for (let i = 0; i < 4; i++) queue.add(() => { time += 1; });
  queue.work(6, 0, (next) => { layouts++; time += 2; next(); });
  expect(layouts).toBe(2);
  expect(queue.size).toBe(2);
});

test("urgent work goes before what is already waiting", () => {
  const { queue, done, job } = setup();
  queue.add(job("old", 1));
  queue.add(job("urgent", 1), undefined, true);
  queue.work(100, 0);
  expect(done).toEqual(["urgent", "old"]);
});
