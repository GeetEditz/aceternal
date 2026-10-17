import { describe, expect, it } from "vitest";
import { DESK, DESK_ITEMS, gap } from "./deskLayout";

describe("standard desk layout", () => {
  it("keeps every prop on the desktop", () => {
    for (const i of DESK_ITEMS) {
      expect(Math.abs(i.x) + i.w / 2, i.name).toBeLessThanOrEqual(DESK.width / 2);
      expect(Math.abs(i.z) + i.d / 2, i.name).toBeLessThanOrEqual(DESK.depth / 2);
    }
  });

  it("has no overlapping props (at least 2 cm apart)", () => {
    for (let a = 0; a < DESK_ITEMS.length; a++) {
      for (let b = a + 1; b < DESK_ITEMS.length; b++) {
        const [x, y] = [DESK_ITEMS[a]!, DESK_ITEMS[b]!];
        expect(gap(x, y), `${x.name} vs ${y.name}`).toBeGreaterThanOrEqual(0.02);
      }
    }
  });

  it("puts the monitor at the back and the keyboard centred in front of it", () => {
    const monitor = DESK_ITEMS.find((i) => i.name === "monitor")!;
    const keyboard = DESK_ITEMS.find((i) => i.name === "keyboard")!;
    expect(monitor.x).toBe(0);
    expect(keyboard.x).toBe(0);
    expect(keyboard.z).toBeLessThan(monitor.z);
  });
});
