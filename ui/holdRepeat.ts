// 按住按钮连续加减的节奏，和界面无关，方便单独测。

/** 按住多久才算长按，和游戏里长按键盘一样约 0.4 秒。 */
const DELAY = 24;
/** 连续这么多次以后，每次改多少、隔几帧一次。次数多的写在前面。 */
export type Pace = readonly (readonly [from: number, step: number, every: number])[];
/** 改数字：步子越走越大 */
const COUNTING: Pace = [[45, 100, 4], [20, 10, 4], [0, 1, 4]];
/** 合成：每次都只做一份，越做越快。开头慢，免得多做了收不回来 */
export const CRAFTING: Pace = [[30, 1, 2], [10, 1, 3], [0, 1, 6]];

/**
 * 每帧告诉它按钮是不是还按着，返回这一帧该改多少，0 是不动。
 * 松手时框架还会补一次点击，长按过的那次要用 clicked 挡掉。
 */
export class HoldRepeat {
  private frames = 0;
  private next = DELAY;
  private repeated = false;
  /** 这次按住，已经连续了几次 */
  count = 0;

  constructor(private readonly pace: Pace = COUNTING) {}

  frame(held: boolean): number {
    if (!held) {
      this.frames = this.count = 0;
      return 0;
    }
    if (this.frames++ === 0) {
      this.repeated = false;
      this.next = DELAY;
    }
    if (this.frames < this.next) return 0;
    this.repeated = true;
    const [, step, every] = this.pace.find(([from]) => this.count >= from)!;
    this.count++;
    this.next = this.frames + every;
    return step;
  }

  /** 这次点击算不算数。 */
  clicked(): boolean {
    const counts = !this.repeated;
    this.repeated = false;
    return counts;
  }
}

/** 大步走时落在整数上：23 加 10 到 30，再到 40。 */
export function stepTo(value: number, step: number, sign: 1 | -1): number {
  return sign > 0 ? (Math.floor(value / step) + 1) * step : (Math.ceil(value / step) - 1) * step;
}
