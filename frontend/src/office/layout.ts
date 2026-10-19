/**
 * Open Studio geometry (Section 9): desks in a ring facing the stand-up circle,
 * shared equipment and the Manager's glass office along the two back walls.
 * Units are metres; y is up. Everything is plain data so scenes and the event
 * model share one source of positions.
 */

export type Vec2 = readonly [number, number]; // (x, z) on the floor

export type PropId = "cabinet" | "test_runner" | "scanner" | "manager" | "board";

export const ROOM = { width: 17, depth: 14, wallHeight: 2.4 } as const;
const HALF_W = ROOM.width / 2;
const HALF_D = ROOM.depth / 2;

export interface PropSpot {
  /** Where the prop stands. */
  at: Vec2;
  /** Rotation around y (radians). */
  rotation: number;
  /** Where an agent stands to use it. */
  approach: Vec2;
}

export const PROPS: Record<PropId, PropSpot> = {
  board: { at: [-0.5, -HALF_D + 0.12], rotation: 0, approach: [-0.5, -HALF_D + 1.6] },
  cabinet: { at: [5.2, -HALF_D + 0.45], rotation: 0, approach: [5.2, -HALF_D + 1.5] },
  manager: { at: [-HALF_W + 2.0, -HALF_D + 2.0], rotation: 0, approach: [-HALF_W + 2.0, -HALF_D + 4.9] },
  test_runner: { at: [-HALF_W + 0.5, 0.2], rotation: Math.PI / 2, approach: [-HALF_W + 1.6, 0.2] },
  scanner: { at: [-HALF_W + 0.5, 2.6], rotation: Math.PI / 2, approach: [-HALF_W + 1.6, 2.6] },
};

/** The entrance on the left wall; new hires walk in from just outside it. */
export const DOOR = { inside: [-HALF_W + 1.2, HALF_D - 2.2] as Vec2, outside: [-HALF_W - 1.4, HALF_D - 2.2] as Vec2 };

/**
 * Break spots (office v2). Idle agents get a coffee and rest on the lounge
 * sofa. `sit` is where the feet go so the hips land on the cushion (sitting
 * moves the hips 0.24 m back); `facing` is the sitter's view direction.
 */
export const LOUNGE = {
  sofa: { at: [HALF_W - 1.9, HALF_D - 0.55] as Vec2, rotation: Math.PI },
  seats: [
    { sit: [HALF_W - 2.35, HALF_D - 0.85] as Vec2, facing: Math.PI },
    { sit: [HALF_W - 1.45, HALF_D - 0.85] as Vec2, facing: Math.PI },
  ],
} as const;
export const COFFEE = { approach: [-HALF_W + 1.25, DOOR.inside[1] + 1.4] as Vec2, facing: -Math.PI / 2 } as const;

export const MIN_SLOTS = 6;

export function slotCount(agents: number): number {
  return Math.max(MIN_SLOTS, agents + (agents % 2));
}

export function ringRadius(slots: number): number {
  return Math.max(3.4, slots * 0.42);
}

export function aisleRadius(slots: number): number {
  return ringRadius(slots) + 1.7;
}

export interface Seat {
  desk: Vec2;
  chair: Vec2;
  /** Where a seated person's feet go (office v2): the hips land on the chair. */
  sit: Vec2;
  /** Rotation that makes a seated agent (and the desk front) face the circle centre. */
  facing: number;
  angle: number;
}

/** Ring seats, starting at the front (towards the camera) and going round. */
export function seat(index: number, slots: number): Seat {
  const r = ringRadius(slots);
  const angle = Math.PI / 4 + (index / slots) * Math.PI * 2;
  const dir: Vec2 = [Math.cos(angle), Math.sin(angle)];
  return {
    desk: [dir[0] * r, dir[1] * r],
    chair: [dir[0] * (r + 0.8), dir[1] * (r + 0.8)],
    // Sitting moves the hips 0.24 m back, so they land just in front of the
    // chair's seat centre (r + 0.8) instead of inside its backrest.
    sit: [dir[0] * (r + 0.52), dir[1] * (r + 0.52)],
    facing: Math.atan2(-dir[0], -dir[1]),
    angle,
  };
}

const angleOf = (p: Vec2) => Math.atan2(p[1], p[0]);
const onCircle = (angle: number, r: number): Vec2 => [Math.cos(angle) * r, Math.sin(angle) * r];

/**
 * Walking route between two floor points: step out to the aisle that runs
 * around the desk ring, follow it the short way round, then step in. Agents
 * never cut through desks.
 */
export function route(from: Vec2, to: Vec2, slots: number): Vec2[] {
  const r = aisleRadius(slots);
  const a0 = angleOf(from);
  let delta = angleOf(to) - a0;
  while (delta > Math.PI) delta -= Math.PI * 2;
  while (delta < -Math.PI) delta += Math.PI * 2;
  const steps = Math.max(1, Math.ceil(Math.abs(delta) / (Math.PI / 14)));
  const points: Vec2[] = [];
  for (let i = 0; i <= steps; i++) points.push(onCircle(a0 + (delta * i) / steps, r));
  points.push(to);
  return points;
}

/** Where a visitor stands to talk to whoever sits at `index`: beside their chair, facing them. */
export function visitSpot(index: number, slots: number): { point: Vec2; facing: number } {
  const s = seat(index, slots);
  const r = ringRadius(slots) + 0.62;
  const angle = s.angle + 0.5 / r;
  const point: Vec2 = [Math.cos(angle) * r, Math.sin(angle) * r];
  return { point, facing: Math.atan2(s.sit[0] - point[0], s.sit[1] - point[1]) };
}

/** A place in the stand-up circle (the round rug in the middle), facing its centre. */
export function huddleSpot(slot: number, of: number): { point: Vec2; facing: number } {
  const r = of <= 2 ? 0.55 : 1.0;
  const angle = Math.PI / 4 + (slot / Math.max(1, of)) * Math.PI * 2;
  const point: Vec2 = [Math.cos(angle) * r, Math.sin(angle) * r];
  return { point, facing: Math.atan2(-point[0], -point[1]) };
}
