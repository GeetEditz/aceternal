/**
 * The Tower (Waterfall, Section 9): five floors stacked like the phases, the
 * work flowing down. Requirements at the top, Review on the ground floor; a
 * glass document chute on the left carries handoffs down, a staircase on the
 * right connects the floors. Plain data, shared by the scene and the tests.
 */

import type { Vec2 } from "./layout";

export const TOWER = {
  width: 10,
  depth: 6.4,
  floorH: 2.8,
  slab: 0.2,
  /** Ground floor first. */
  floors: ["review", "testing", "implementation", "design", "requirements"] as const,
};

export type Phase = (typeof TOWER.floors)[number];

export const FLOOR_LABEL: Record<Phase, string> = {
  requirements: "Requirements",
  design: "Design",
  implementation: "Implementation",
  testing: "Testing",
  review: "Review",
};

/** Which floor a phase is on (unknown phases, e.g. Agile ones, map to none). */
export function floorOfPhase(phase: string | null): number | null {
  const i = TOWER.floors.indexOf((phase ?? "") as Phase);
  return i < 0 ? null : i;
}

/** Each role works on its phase's floor; the lead plans on the top floor. */
const ROLE_FLOOR: Record<string, number> = { reviewer: 0, tester: 1, developer: 2, architect: 3, analyst: 4, ace: 4 };

export function floorOfRole(role: string): number {
  return ROLE_FLOOR[role] ?? 2;
}

export const floorY = (floor: number) => floor * TOWER.floorH;

const HW = TOWER.width / 2;
const HD = TOWER.depth / 2;

/**
 * Desks on a floor: a row of up to four, turned sideways so the camera (in
 * front) sees each person in profile next to their screen.
 */
export function towerDesk(index: number, count: number): { desk: Vec2; sit: Vec2; facing: number } {
  const n = Math.max(1, Math.min(4, count));
  const spacing = 2.1;
  const x = -0.9 + (index % 4 - (n - 1) / 2) * spacing;
  const desk: Vec2 = [x, -0.7];
  const facing = -Math.PI / 2; // looking towards -x
  // The person sits 0.52 m behind the desk, opposite the way they face.
  return { desk, sit: [x + 0.52, desk[1]], facing };
}

/** The walkway in front of the desks, where people turn towards equipment. */
export const AISLE_Z = 0.9;

/** Equipment on each floor (filing cabinet everywhere; the Test Runner and the scanner where they belong). */
export type TowerProp = "cabinet" | "test_runner" | "scanner";
export function towerProps(floor: number): { prop: TowerProp; at: Vec2; approach: Vec2; rotation: number }[] {
  const out: { prop: TowerProp; at: Vec2; approach: Vec2; rotation: number }[] = [
    { prop: "cabinet", at: [HW - 1.9, -HD + 0.45], approach: [HW - 1.9, -HD + 1.5], rotation: 0 },
  ];
  if (TOWER.floors[floor] === "testing") out.push({ prop: "test_runner", at: [-HW + 1.6, -HD + 0.5], approach: [-HW + 1.6, -HD + 1.6], rotation: 0 });
  if (TOWER.floors[floor] === "review") out.push({ prop: "scanner", at: [-HW + 1.6, -HD + 0.5], approach: [-HW + 1.6, -HD + 1.6], rotation: 0 });
  return out;
}

/** The glass chute (left front) and where a document lands on each floor. */
export const CHUTE = { x: -HW + 0.55, z: HD - 0.75, radius: 0.32 };

/** The staircase (right side): a straight flight per floor, alternating direction. */
export const STAIRS = { x: HW - 0.55, width: 0.9, zFrom: -HD + 0.6, zTo: HD - 0.9, steps: 12 };

/** A point on the stairs between floor `f` and `f + 1` (t: 0 bottom … 1 top). */
export function stairPoint(f: number, t: number): [number, number, number] {
  const up = f % 2 === 0;
  const z = up ? STAIRS.zTo + (STAIRS.zFrom - STAIRS.zTo) * t : STAIRS.zFrom + (STAIRS.zTo - STAIRS.zFrom) * t;
  return [STAIRS.x, floorY(f) + TOWER.slab + t * TOWER.floorH, z];
}

/** Where the staircase from floor `f` starts (the bug walks here first). */
export function stairFoot(f: number): Vec2 {
  const p = stairPoint(f, 0);
  return [p[0] - 0.9, p[2]];
}
