// 可搜索的长列表：停下打字才查、分帧换行、滚到底再取。物品和怪物图鉴共用。
import { batch, createMemo, createSignal, type Accessor } from "solid-js";
import type { ScrollHandle } from "@pocketjs/framework/ui";

export interface Found<T> {
  total: number;
  items: T[];
}

const FIRST_BATCH = 40;
const NEXT_BATCH = 60;
const MOST_ROWS = 1200;
const ROWS_IN_VIEW = 16;
const ROWS_PER_FRAME = 4;
/** 停止打字约 150ms 后才查，免得每个键都搜一遍。 */
const SEARCH_DELAY = 9;

export interface SearchRows<T> {
  query: Accessor<string>;
  results: Accessor<Found<T>>;
  /** 列表里实际显示的行 */
  rows: Accessor<readonly T[]>;
  type(text: string): void;
  /** 马上搜这个词，不等停手 */
  find(text: string, change?: () => void): void;
  /** 改筛选条件，列表回到顶部 */
  refilter(change: () => void): void;
  /** 只按这些条件重新列，搜索框里的字也清掉 */
  restart(change: () => void): void;
  /** 搜索框 */
  bind(box: { clear(): void }): void;
  loadMore(): void;
  attach(scroll: ScrollHandle): void;
  /** 每帧调一次 */
  tick(): void;
}

export function createSearchRows<T>(search: (query: string, limit: number) => Found<T>): SearchRows<T> {
  const [query, setQuery] = createSignal("");
  const [limit, setLimit] = createSignal(FIRST_BATCH);
  const results = createMemo(() => search(query(), limit()));
  // 从下一帧起分几帧换完看得见的那些，免得和搜索栏挤在一帧里
  const [rows, setRows] = createSignal<readonly T[]>(results().items);
  let scroll: ScrollHandle | undefined;
  let box: { clear(): void } | undefined;
  let typed = "";
  let typedFrames = 0;
  let filled = Infinity;

  const fill = () => {
    const next = results().items;
    const scrolled = filled === 0 && (scroll?.offset() ?? 0) > 0;
    filled += ROWS_PER_FRAME;
    if (filled >= Math.min(next.length, ROWS_IN_VIEW)) filled = Infinity;
    batch(() => {
      setRows((old) => filled === Infinity ? next : [...next.slice(0, filled), ...(scrolled ? [] : old.slice(filled, next.length))]);
      if (scrolled) scroll!.scrollTo(0, false);
    });
  };
  const refilter = (change: () => void) => {
    batch(() => {
      change();
      setLimit(FIRST_BATCH);
    });
    filled = 0;
  };
  return {
    query, results, rows, refilter,
    restart(change) {
      if (typed) box?.clear();
      typed = "";
      typedFrames = 0;
      refilter(() => {
        change();
        setQuery("");
      });
    },
    bind(handle) { box = handle; },
    type(text) {
      typed = text;
      typedFrames = SEARCH_DELAY;
    },
    find(text, change) {
      typed = text;
      typedFrames = 0;
      refilter(() => {
        change?.();
        setQuery(text);
      });
    },
    loadMore() {
      if (filled !== Infinity) return;
      const most = Math.min(results().total, MOST_ROWS);
      if (limit() < most) queueMicrotask(() => {
        setLimit((count) => Math.min(most, Math.max(count, results().items.length) + NEXT_BATCH));
        if (filled === Infinity) setRows(() => results().items);
      });
    },
    attach(handle) { scroll = handle; },
    tick() {
      if (typedFrames > 0 && --typedFrames === 0 && query() !== typed) refilter(() => setQuery(typed));
      else if (filled !== Infinity) fill();
    },
  };
}

/** 看过的页面与条目，可以连续前后翻。 */
export function createTrail<T>(first: T, equals: (a: T, b: T) => boolean = Object.is, limit = 60) {
  const [trail, setTrail] = createSignal({ items: [first], at: 0 });
  return {
    current: () => trail().items[trail().at]!,
    canGo: (step: -1 | 1) => trail().items[trail().at + step] !== undefined,
    push(entry: T) {
      const { items, at } = trail();
      if (equals(entry, items[at]!)) return;
      const next = [...items.slice(0, at + 1), entry].slice(-limit);
      setTrail({ items: next, at: next.length - 1 });
    },
    replace(entry: T) {
      const { items, at } = trail();
      if (equals(entry, items[at]!)) return;
      const next = items.slice();
      next[at] = entry;
      setTrail({ items: next, at });
    },
    go(step: -1 | 1): T | undefined {
      const { items, at } = trail();
      const target = items[at + step];
      if (target === undefined) return undefined;
      setTrail({ items, at: at + step });
      return target;
    },
  };
}
