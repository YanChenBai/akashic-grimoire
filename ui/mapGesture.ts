import type { MapGestureState } from "./bridge.ts";

/** 最大倍数下约两格屏幕像素对应一格地形，能看清每一块矿。 */
export const MAX_MAP_ZOOM = 32;

// Every zoom displayed as 1.0× represents the full, centered world.
export function mapZoomLevel(zoom: number) {
  return zoom < 1.05 ? 1 : Math.min(MAX_MAP_ZOOM, zoom);
}

/** 视野占整个世界的宽高比例。wide 是世界比地图窗口宽多少倍，放大到 wide 之后方块是正方形。 */
export const mapSpan = (zoom: number, wide: number): [number, number] => [1 / zoom, Math.min(1, wide / zoom)];

/** 把中心收回世界里，视野不露出世界外。 */
export function mapCenter(zoom: number, x: number, y: number, wide: number): [number, number] {
  const [spanX, spanY] = mapSpan(zoom, wide);
  const keep = (value: number, span: number) => span >= 1 ? 0.5 : Math.max(span / 2, Math.min(1 - span / 2, value));
  return [keep(x, spanX), keep(y, spanY)];
}

/** 点一下时手抖的余量，超过就算拖拽 */
const TAP_SLACK = 3;

export class MapGesture {
  private down = false;
  private captured = false;
  private anchorX = 0;
  private anchorY = 0;
  /** 按下的位置；按住挪开过就不再是点击 */
  private still?: [number, number];
  /** 这一批里原地点了一下的位置，占窗口的比例 */
  tap?: [number, number];
  private last: [number, number, number] = [1, 0.5, 0.5];

  apply(zoom: number, cx: number, cy: number, events: MapGestureState[], wide = 1): [number, number, number] {
    // 视野被按钮或矿点卡片改过，按住的这一下就不再是拖拽，否则会把地图拉回原来的抓取点。
    this.tap = undefined;
    const [lastZoom, lastX, lastY] = this.last;
    if (zoom !== lastZoom || cx !== lastX || cy !== lastY) {
      this.captured = false;
      this.still = undefined;
    }
    for (const { localX: x, localY: y, width, height, pressed, wheel } of events) {
      const inside = x >= 0 && x < width && y >= 0 && y < height;
      if (!this.down && pressed) {
        this.captured = inside;
        this.still = inside ? [x, y] : undefined;
      }
      if (this.still && (wheel || Math.hypot(x - this.still[0], y - this.still[1]) > TAP_SLACK)) this.still = undefined;
      if (this.down && !pressed && this.still) {
        this.tap = [this.still[0] / width, this.still[1] / height];
        this.still = undefined;
      }
      // Keep the original grab point even if the cursor crosses the book boundary.
      const u = x / width - 0.5;
      const v = y / height - 0.5;
      if (this.captured && this.down && zoom > 1) {
        const [spanX, spanY] = mapSpan(zoom, wide);
        cx = Math.max(-0.45 * spanX, Math.min(1 + 0.45 * spanX, this.anchorX - u * spanX));
        cy = spanY === 1 ? 0.5 : Math.max(-0.45 * spanY, Math.min(1 + 0.45 * spanY, this.anchorY - v * spanY));
      }
      if (wheel && inside) {
        const next = mapZoomLevel(zoom * 1.22 ** (-wheel / 54));
        // Invert MapViewport::bounds at the cursor, then solve for the new center.
        const [oldX, oldY] = mapSpan(zoom, wide);
        const [newX, newY] = mapSpan(next, wide);
        cx += u * (oldX - newX);
        cy += v * (oldY - newY);
        zoom = next;
        if (newX === 1) cx = 0.5;
        if (newY === 1) cy = 0.5;
      }
      if (this.captured && (!this.down || wheel)) {
        const [spanX, spanY] = mapSpan(zoom, wide);
        this.anchorX = cx + u * spanX;
        this.anchorY = cy + v * spanY;
      }
      this.down = pressed;
      if (!pressed) this.captured = false;
    }
    return (this.last = [zoom, cx, cy]);
  }
}
