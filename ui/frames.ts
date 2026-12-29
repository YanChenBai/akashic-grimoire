// 分帧干活：搭页面这种大活拆成小块，每帧只做一点，别让一帧拖太久。
import { createComputed, createContext, createMemo, createSignal, on, onCleanup, untrack, useContext } from "solid-js";
import { setPending, unseen } from "./bridge.ts";

export const Shown = createContext<() => boolean>(() => true);
/** 自己所在的页面现在露不露面 */
export const useShown = () => useContext(Shown);

/** 一块活做完后还剩不剩：next 接着做，later 让别的活先做，不返回就是做完了。 */
export type Left = "next" | "later" | void;

interface Job {
  run: () => Left;
  /** 看得见的先做 */
  shown: () => boolean;
}

export class FrameQueue {
  private jobs: Job[] = [];
  /** 正在做的活里又生出来的，排在它原来的位置上，页面才会从上往下长出来 */
  private born: Job[] | undefined;

  /** 最近一块活大概要多久，连排版在内 */
  private usual = 0;

  constructor(private readonly now: () => number) {}

  /** 排一块活，返回的函数用来取消。`first` 插到最前面。 */
  add(run: () => Left, shown: () => boolean = () => true, first = false): () => void {
    const job = { run, shown };
    if (first) this.jobs.unshift(job);
    else (this.born ?? this.jobs).push(job);
    return () => {
      this.jobs = this.jobs.filter((one) => one !== job);
      if (this.born) this.born = this.born.filter((one) => one !== job);
    };
  }

  /** 看得见的地方还有没做完的 */
  get busy(): boolean {
    return this.jobs.some((job) => job.shown());
  }

  get size(): number {
    return this.jobs.length;
  }

  /**
   * 做到时间用完为止，至少做一块。看不见的活只在没有别的活时做，用时另算。
   * 每做完一块就用 `pause` 让出去，等它引起的排版也做完再接着算时间；不给就一口气做完。
   */
  work(budget: number, quiet: number, pause: (next: () => void) => void = (next) => next()): void {
    const start = this.now();
    let first = true;
    const next = () => {
      const visible = this.jobs.findIndex((job) => job.shown());
      const most = visible < 0 ? quiet : budget;
      const before = this.now();
      if (!this.jobs.length || most <= 0 || (!first && before - start + this.usual > most)) return;
      first = false;
      this.step(Math.max(visible, 0));
      pause(() => {
        // 慢慢忘掉，偶尔一块特别久的不至于让后面每帧都只做一块
        this.usual = Math.max(this.now() - before, this.usual * 0.7);
        next();
      });
    };
    next();
  }

  private step(at: number): void {
    const [job] = this.jobs.splice(at, 1);
    this.born = [];
    let left: Left = undefined;
    try {
      left = job!.run();
    } catch (error) {
      const { message, cause, stack } = error instanceof Error ? error : new Error(String(error));
      console.error(`分帧搭页面出错：${message} ${cause ?? ""}\n${stack ?? ""}`);
    } finally {
      const born = this.born;
      this.born = undefined;
      this.jobs.splice(at, 0, ...born, ...(left === "next" ? [job!] : []));
    }
    if (left === "later") this.jobs.push(job!);
  }
}

/** 已经摆出来的留着，再从头换上几个新的。还没轮到的位置先留着原来那个，免得列表闪空。 */
export function fillIn<T>(all: readonly T[], placed: readonly T[], more: number): readonly T[] {
  const [here, wanted] = [new Set(placed), new Set(all)];
  let done = true;
  const out: T[] = [];
  all.forEach((item, index) => {
    if (here.has(item) || more-- > 0) return out.push(item);
    done = false;
    if (index < placed.length && !wanted.has(placed[index]!)) out.push(placed[index]!);
  });
  return done ? all : out;
}

// 搭完之后原生那边还要排版，约一毫秒，不算在这里面
const WORK = 5;
const QUIET = 4;
/** 书合着时没人看，也没人等 */
const UNSEEN = 15;
const queue = new FrameQueue(() => performance.now());
let rest = false;
let pending = false;

export const later = (run: () => Left, shown?: () => boolean) => queue.add(run, shown);

/** 这一帧要整页重画，活留到下一帧。 */
export const restThisFrame = () => { rest = true; };

/**
 * 慢一帧跟上的值。点了列表里的一项，当帧只换高亮，马上看得到反应；
 * 拆掉旧详情、搭新详情都从下一帧开始。
 */
export function nextFrame<T>(value: () => T, shown = useShown()): () => T {
  const now = createMemo(value);
  const [held, setHeld] = createSignal<T>(untrack(now));
  let cancel: (() => void) | undefined;
  createComputed(on(now, (next) => {
    cancel?.();
    cancel = undefined;
    if (next === untrack(held)) return;
    restThisFrame();
    cancel = queue.add(() => { setHeld(() => next); }, shown, true);
  }, { defer: true }));
  onCleanup(() => cancel?.());
  return held;
}

/** 每帧调一次。`all` 用在启动时，没人在看，一次做完。 */
export function workFrame(quiet: boolean, all = false): void {
  // 帧回调都在同一批更新里，信号要等它结束才生效，在里面量不到真正花的时间
  queueMicrotask(() => {
    if (rest && !all) rest = false;
    else if (all) queue.work(Infinity, 0);
    else if (unseen()) queue.work(UNSEEN, quiet ? UNSEEN : 0, queueMicrotask);
    else queue.work(WORK, quiet ? QUIET : 0, queueMicrotask);
    // 还没预热完时也算有活，书没打开也接着跑帧，第一次翻开时页面就都在了
    const more = !quiet || queue.size > 0;
    if (pending !== more) setPending(pending = more);
  });
}
