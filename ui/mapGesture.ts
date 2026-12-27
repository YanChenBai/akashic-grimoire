import type { MapGestureState } from "./bridge.ts";

// Every zoom displayed as 1.0× represents the full, centered world.
export function mapZoomLevel(zoom: number) {
  return zoom < 1.05 ? 1 : Math.min(8, zoom);
}

export class MapGesture {
  private down = false;
  private captured = false;
  private anchorX = 0;
  private anchorY = 0;

  apply(zoom: number, cx: number, cy: number, events: MapGestureState[]): [number, number, number] {
    for (const { localX: x, localY: y, width, height, pressed, wheel } of events) {
      const inside = x >= 0 && x < width && y >= 0 && y < height;
      if (!this.down && pressed) this.captured = inside;
      // Keep the original grab point even if the cursor crosses the book boundary.
      const u = x / width - 0.5;
      const v = y / height - 0.5;
      if (this.captured && this.down && zoom > 1) {
        cx = this.anchorX - u / zoom;
        cy = this.anchorY - v / zoom;
        const limit = 0.45 / zoom;
        cx = Math.max(-limit, Math.min(1 + limit, cx));
        cy = Math.max(-limit, Math.min(1 + limit, cy));
      }
      if (wheel && inside) {
        const next = mapZoomLevel(zoom * 1.22 ** (-wheel / 54));
        // Invert MapViewport::bounds at the cursor, then solve for the new center.
        const delta = 1 / zoom - 1 / next;
        cx += u * delta;
        cy += v * delta;
        zoom = next;
        if (zoom === 1) cx = cy = 0.5;
      }
      if (this.captured && (!this.down || wheel)) {
        this.anchorX = cx + u / zoom;
        this.anchorY = cy + v / zoom;
      }
      this.down = pressed;
      if (!pressed) this.captured = false;
    }
    return [zoom, cx, cy];
  }
}
