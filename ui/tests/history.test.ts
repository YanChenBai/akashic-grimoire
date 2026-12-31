import { describe, expect, test } from "bun:test";
import { createRoot } from "solid-js";
import { createTrail } from "../rows.ts";

type Place = { tab: string; sub?: string; id?: string };
const same = (a: Place, b: Place) => a.tab === b.tab && a.sub === b.sub && a.id === b.id;

describe("global navigation trail", () => {
  test("walks continuously back and forward across tabs, sub-tabs and items", () => {
    createRoot((dispose) => {
      const trail = createTrail<Place>({ tab: "items", id: "nights_edge" }, same, 60);
      expect(trail.canGo(-1)).toBe(false);
      expect(trail.canGo(1)).toBe(false);

      const steps: Place[] = [
        { tab: "items", id: "muramasa" },
        { tab: "ores", sub: "ores", id: "" },
        { tab: "ores", sub: "biomes", id: "" },
        { tab: "ores", sub: "biomes", id: "biome_jungle" },
        { tab: "monsters", id: "Vanilla:1" },
        { tab: "flows", sub: "bosses", id: "plantera" },
      ];
      for (const step of steps) trail.push(step);
      // Duplicate consecutive push is ignored
      trail.push({ tab: "flows", sub: "bosses", id: "plantera" });

      expect(trail.current()).toEqual(steps[steps.length - 1]);
      expect(trail.canGo(-1)).toBe(true);
      expect(trail.canGo(1)).toBe(false);

      // Step all the way back
      const expectedBack = [...steps.slice(0, -1).reverse(), { tab: "items", id: "nights_edge" }];
      for (const expected of expectedBack) {
        expect(trail.go(-1)).toEqual(expected);
        expect(trail.current()).toEqual(expected);
      }
      expect(trail.canGo(-1)).toBe(false);
      expect(trail.go(-1)).toBeUndefined();

      // Step forward twice, then branch — forward stack is truncated
      expect(trail.go(1)).toEqual({ tab: "items", id: "muramasa" });
      expect(trail.go(1)).toEqual({ tab: "ores", sub: "ores", id: "" });
      expect(trail.canGo(1)).toBe(true);

      trail.push({ tab: "npcs", sub: "pylons", id: "jungle" });
      expect(trail.canGo(1)).toBe(false);
      expect(trail.go(-1)).toEqual({ tab: "ores", sub: "ores", id: "" });

      dispose();
    });
  });

  test("replace updates current entry in place without adding history", () => {
    createRoot((dispose) => {
      const trail = createTrail<Place>({ tab: "tracker", id: "goal_a" }, same, 5);
      trail.replace({ tab: "tracker", id: "" });
      expect(trail.current()).toEqual({ tab: "tracker", id: "" });
      expect(trail.canGo(-1)).toBe(false);

      // Enforces cap
      for (let i = 0; i < 10; i++) trail.push({ tab: "items", id: `item_${i}` });
      let steps = 0;
      while (trail.go(-1)) steps++;
      expect(steps).toBe(4);

      dispose();
    });
  });
});
