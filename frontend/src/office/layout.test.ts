import { describe, expect, it } from "vitest";
import { DOOR, PROPS, ROOM, route, seat, type Vec2 } from "./layout";

const HW = ROOM.width / 2;
const HD = ROOM.depth / 2;

/** Furniture footprints (x0, z0, x1, z1) people must never walk through. */
const OBSTACLES: Record<string, [number, number, number, number]> = {
  coffeeCounter: [-HW, DOOR.inside[1] + 0.95, -HW + 0.75, DOOR.inside[1] + 2.0],
  bookcase: [-HW, 0.9, -HW + 0.6, 1.9],
  coatRack: [-HW + 0.2, DOOR.inside[1] - 1.35, -HW + 0.65, DOOR.inside[1] - 0.85],
  testRunner: [PROPS.test_runner.at[0] - 0.45, PROPS.test_runner.at[1] - 0.55, PROPS.test_runner.at[0] + 0.45, PROPS.test_runner.at[1] + 0.55],
  scanner: [PROPS.scanner.at[0] - 0.3, PROPS.scanner.at[1] - 0.65, PROPS.scanner.at[0] + 0.3, PROPS.scanner.at[1] + 0.65],
  managerOffice: [PROPS.manager.at[0] - 1.6, PROPS.manager.at[1] - 1.6, PROPS.manager.at[0] + 1.6, PROPS.manager.at[1] + 1.6],
  lounge: [HW - 3.6, HD - 3.0, HW, HD],
};

function hits(a: Vec2, b: Vec2, box: [number, number, number, number]): boolean {
  // sample the segment; walls of furniture are well over 5 cm thick
  for (let t = 0; t <= 1; t += 0.01) {
    const x = a[0] + (b[0] - a[0]) * t;
    const z = a[1] + (b[1] - a[1]) * t;
    if (x > box[0] && x < box[2] && z > box[1] && z < box[3]) return true;
  }
  return false;
}

describe("walking routes", () => {
  for (const slots of [6, 8]) {
    it(`leaving from every one of ${slots} desks goes out through the door, around the furniture`, () => {
      for (let i = 0; i < slots; i++) {
        const from = seat(i, slots).sit;
        const path: Vec2[] = [from, ...route(from, DOOR.inside, slots), DOOR.outside];
        expect(path[path.length - 1]).toEqual(DOOR.outside);
        for (let k = 1; k < path.length; k++) {
          for (const [name, box] of Object.entries(OBSTACLES)) {
            expect(hits(path[k - 1]!, path[k]!, box), `desk ${i}: segment ${k} crosses ${name}`).toBe(false);
          }
        }
      }
    });
  }

  it("the door is in the left wall and leads outside", () => {
    expect(DOOR.outside[0]).toBeLessThan(-HW);
    expect(DOOR.inside[0]).toBeGreaterThan(-HW);
    expect(DOOR.inside[1]).toBe(DOOR.outside[1]);
  });
});
