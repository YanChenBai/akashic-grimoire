// 框架只有横排、竖排和叠放。这里补三种版式：自动换行、等宽网格，以及文字和条目混排。
import { createRenderEffect } from "solid-js";
import { createElement, createTextNode, detachNode, insertNode, replaceText, setProp } from "@pocketjs/framework/renderer";
import { element, measureIn, resolveFace, type BoxProps, type Face, type Size, type Tone, type UIElement, type UINode } from "@pocketjs/framework/ui";
// 自定义版式要继承框架的容器类，它没有出现在公开入口里。版本锁在 bun.lock。
import { Container, type Instance, type UIRoot } from "./node_modules/@pocketjs/framework/framework/src/pocketui/ui/engine.ts";
import { F } from "./fonts.ts";

type Placed = { x: number; y: number; w: number; h: number };

abstract class Tiled extends Container {
  private solved: { width: number; tiles: Placed[]; w: number; h: number } | null = null;

  protected abstract solve(width: number, tiles: Placed[]): Size;

  private at(width: number) {
    if (this.solved?.width !== width) {
      const tiles: Placed[] = [];
      const size = this.solve(width, tiles);
      this.solved = { width, tiles, ...size };
    }
    return this.solved!;
  }

  override invalidate(): void {
    this.solved = null;
    super.invalidate();
  }

  protected measureContent(maxW: number): Size {
    const pad = this.pad;
    const { w, h } = this.at(Math.max(0, maxW - pad.l - pad.r));
    return { w: w + pad.l + pad.r, h: h + pad.t + pad.b };
  }

  protected override arrange(w: number, h: number): void {
    const pad = this.pad;
    const { tiles } = this.at(Math.max(0, w - pad.l - pad.r));
    let next = 0;
    for (const child of this.list) {
      if (child.hidden) continue;
      const tile = tiles[next++]!;
      child.place(Math.round(pad.l + tile.x), Math.round(pad.t + tile.y), Math.round(tile.w), Math.round(tile.h));
    }
    this.arranged(w, h);
  }

  protected arranged(_w: number, _h: number): void {}
}

export interface WrapProps extends BoxProps {
  /** 横向和纵向间距 */
  gap?: number;
  gapY?: number;
  /** 同一行一样高，不是居中 */
  even?: boolean;
  children?: UINode;
}

class WrapInstance extends Tiled {
  constructor(private readonly wrap: WrapProps, parent: Instance | null, root: UIRoot) {
    super(wrap, parent, root);
  }

  protected solve(width: number, tiles: Placed[]): Size {
    const gap = this.wrap.gap ?? 9;
    const gapY = this.wrap.gapY ?? gap;
    let x = 0;
    let y = 0;
    let tall = 0;
    let wide = 0;
    let from = 0;
    const settle = () => {
      for (const tile of tiles.slice(from)) {
        if (this.wrap.even) tile.h = tall;
        else tile.y = y + (tall - tile.h) / 2;
      }
      from = tiles.length;
    };
    for (const child of this.list) {
      if (child.hidden) continue;
      const size = child.measure(width, Infinity);
      if (x > 0 && x + size.w > width) {
        settle();
        y += tall + gapY;
        x = tall = 0;
      }
      tiles.push({ x, y, ...size });
      tall = Math.max(tall, size.h);
      wide = Math.max(wide, x + size.w);
      x += size.w + gap;
    }
    settle();
    return { w: wide, h: y + tall };
  }
}

export interface GridProps extends WrapProps {
  columns: number;
}

class GridInstance extends Tiled {
  constructor(private readonly grid: GridProps, parent: Instance | null, root: UIRoot) {
    super(grid, parent, root);
  }

  protected solve(width: number, tiles: Placed[]): Size {
    const { columns } = this.grid;
    const gap = this.grid.gap ?? 12;
    const gapY = this.grid.gapY ?? gap;
    const shown = this.list.filter((child) => !child.hidden);
    const left = (column: number) => Math.round(((width + gap) * column) / columns);
    let y = 0;
    for (let i = 0; i < shown.length; i += columns) {
      const row = shown.slice(i, i + columns);
      const widths = row.map((_, column) => left(column + 1) - gap - left(column));
      const tall = Math.max(...row.map((child, column) => child.measure(widths[column]!, Infinity).h));
      row.forEach((_, column) => tiles.push({ x: left(column), y, w: widths[column]!, h: tall }));
      y += tall + gapY;
    }
    return { w: width, h: Math.max(0, y - gapY) };
  }
}

/** 混排的一段：文字，或者一个条目。 */
export type Inline = string | UIElement;

export interface ProseProps extends BoxProps {
  parts: readonly Inline[];
  face?: Face;
  tone?: Tone;
  /** 每行的高度；有条目的行会自动让出条目的高度 */
  leading?: number;
}

interface Run {
  text: string;
  x: number;
  line: number;
}

/** 行首不放的标点。 */
const HANGING = "，。、；：！？）」』》】％%…·,.;:!?)";

class ProseInstance extends Tiled {
  private runs: Run[] = [];
  private tops: number[] = [];
  private heights: number[] = [];
  private texts: { text: string }[] = [];
  private face: Face = F.body;
  private ink = "";
  private readonly nodes: { node: ReturnType<typeof createElement>; run: ReturnType<typeof createTextNode> }[] = [];

  constructor(private readonly prose: ProseProps & { children?: UINode }, parent: Instance | null, root: UIRoot) {
    super(prose, parent, root);
    createRenderEffect(() => {
      const face = prose.face ?? F.body;
      this.texts = prose.parts.filter((part) => typeof part === "string").map((part) => {
        // 有字还没载入时会读 revision，到了再排一次
        const resolved = resolveFace(part as string, face);
        this.face = resolved.face;
        return { text: resolved.text };
      });
      this.invalidate();
    });
    createRenderEffect(() => {
      this.ink = this.inkFor(prose.tone);
      if (this.placed) this.arranged();
    });
  }

  protected solve(width: number, tiles: Placed[]): Size {
    const leading = this.prose.leading ?? this.face.line + 4;
    const measure = measureIn(this.face.slot);
    const chips = this.list.filter((child) => !child.hidden);
    const lines: { chips: number[]; tall: number }[] = [{ chips: [], tall: leading }];
    this.runs = [];
    let x = 0;
    let chip = 0;
    let text = 0;
    let wide = 0;
    const line = () => lines[lines.length - 1]!;
    const wrap = () => {
      x = 0;
      lines.push({ chips: [], tall: leading });
    };
    const put = (value: string, size: number) => {
      const last = this.runs[this.runs.length - 1];
      if (last && last.line === lines.length - 1 && x > 0 && !line().chips.some((index) => tiles[index]!.x >= last.x)) last.text += value;
      else this.runs.push({ text: value, x, line: lines.length - 1 });
      x += size;
      wide = Math.max(wide, x);
    };
    for (const part of this.prose.parts) {
      if (typeof part === "string") {
        const { text: value } = this.texts[text++]!;
        for (const word of value.match(/[\x21-\x7e]+|[^\x21-\x7e]/gu) ?? []) {
          const size = measure(word);
          if (word === "\n") {
            wrap();
            continue;
          }
          if (x > 0 && x + size > width && !HANGING.includes(word)) wrap();
          if (word === " " && x === 0) continue;
          put(word, size);
        }
      } else {
        const child = chips[chip++];
        if (!child) continue;
        const size = child.measure(width, Infinity);
        const lead = x > 0 ? 3 : 0;
        if (x > 0 && x + lead + size.w > width) wrap();
        else x += lead;
        line().chips.push(tiles.length);
        line().tall = Math.max(line().tall, size.h + 8);
        tiles.push({ x, y: lines.length - 1, ...size });
        x += size.w + 3;
        wide = Math.max(wide, x - 3);
      }
    }
    let y = 0;
    this.tops = [];
    this.heights = [];
    for (const { chips: own, tall } of lines) {
      for (const index of own) tiles[index]!.y = y + (tall - tiles[index]!.h) / 2;
      this.tops.push(y);
      this.heights.push(tall);
      y += tall;
    }
    return { w: Math.min(width, wide), h: y };
  }

  protected override arranged(): void {
    const { nodes, runs } = this;
    while (nodes.length > runs.length) detachNode(this.node, nodes.pop()!.node);
    runs.forEach((run, index) => {
      let cell = nodes[index];
      if (!cell) {
        cell = { node: createElement("text"), run: createTextNode("") };
        insertNode(cell.node, cell.run);
        insertNode(this.node, cell.node);
        nodes.push(cell);
      }
      replaceText(cell.run, run.text);
      setProp(cell.node, "style", {
        posType: 1,
        insetL: this.pad.l + Math.round(run.x),
        insetT: this.pad.t + Math.round(this.tops[run.line]! + (this.heights[run.line]! - this.face.line) / 2),
        fontSlot: this.face.slot,
        lineHeight: this.face.line,
        textColor: this.ink,
        textAlign: 0,
      });
    });
  }
}

/** 从左往右排，放不下换行，每行垂直居中。 */
export const Wrap = (props: WrapProps): UIElement => element((p: WrapProps, parent, root) => new WrapInstance(p, parent, root), props);
/** 等宽多列，同一行一样高。 */
export const Grid = (props: GridProps): UIElement => element((p: GridProps, parent, root) => new GridInstance(p, parent, root), props);
/** 文字里夹着条目的段落。 */
export const Prose = (props: ProseProps): UIElement =>
  element((p: ProseProps & { children?: UINode }, parent, root) => new ProseInstance(p, parent, root), Object.defineProperties({}, {
    ...Object.getOwnPropertyDescriptors(props),
    children: { enumerable: true, get: () => props.parts.filter((part) => typeof part !== "string") },
  }) as ProseProps & { children?: UINode });
