// 按住按钮连续加减的节奏，和界面无关，方便单独测。

/** 按住多久才算长按，和游戏里长按键盘一样约 0.4 秒。 */
const DELAY = 24;
const EVERY = 4;
/** 连续加了这么多次以后，每次改动变大。 */
const PACE = [[45, 100], [20, 10], [0, 1]] as const;

/**
 * 每帧告诉它按钮是不是还按着，返回这一帧该改多少，0 是不动。
 * 松手时框架还会补一次点击，长按过的那次要用 clicked 挡掉。
 */
export class HoldRepeat {
  private frames = 0;
  private count = 0;
  private repeated = false;

  frame(held: boolean): number {
    if (!held) {
      this.frames = this.count = 0;
      return 0;
    }
    if (this.frames++ === 0) this.repeated = false;
    if (this.frames < DELAY || (this.frames - DELAY) % EVERY) return 0;
    this.repeated = true;
    const done = this.count++;
    return PACE.find(([from]) => done >= from)![1];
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
