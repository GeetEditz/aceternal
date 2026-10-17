/**
 * One standard workstation layout, used by every desk (studio, Race, Tower).
 *
 * Layout space is the seated person's point of view (metres, after the x2
 * Kenney scale): +x is the person's RIGHT, -z is towards the person, +z the
 * back edge. The desk group faces +z, so its local x is mirrored: use toLocal().
 * Footprints come from the measured Kenney model bounds, so the dev test
 * (deskLayout.test.ts) can check that nothing overlaps or hangs off the desk.
 */

/**
 * The tabletop itself (measured from the desk's upward-facing triangles), not
 * the model's bounds: the metal frame sticks out 0.34 m behind it.
 */
export const DESK = { width: 1.46, depth: 0.78, top: 0.77 } as const;
/** Shift that centres the Kenney desk's tabletop on the desk origin. */
export const DESK_MODEL_Z = -0.17;

export interface DeskItem {
  name: string;
  /** centre on the desktop */
  x: number;
  z: number;
  /** footprint */
  w: number;
  d: number;
}

export const DESK_ITEMS: DeskItem[] = [
  // Monitor centred at the back, facing the person.
  { name: "monitor", x: 0, z: 0.25, w: 0.786, d: 0.208 },
  // Keyboard centred in front of it, mouse to its right.
  { name: "keyboard", x: 0, z: -0.1, w: 0.56, d: 0.24 },
  { name: "mouse", x: 0.42, z: -0.1, w: 0.1, d: 0.18 },
  // Lamp in the back-left corner, clear of the monitor.
  { name: "lamp", x: -0.58, z: 0.25, w: 0.24, d: 0.24 },
  // Mug and notepad near the front corners.
  { name: "mug", x: 0.6, z: -0.29, w: 0.09, d: 0.09 },
  { name: "notepad", x: -0.5, z: -0.24, w: 0.22, d: 0.26 },
];

/** Person's-view x (right = +) to the desk group's local x. */
export const toLocalX = (x: number) => -x;

export function item(name: string): DeskItem {
  const it = DESK_ITEMS.find((i) => i.name === name);
  if (!it) throw new Error(`unknown desk item ${name}`);
  return it;
}

/** Gap between two footprints (negative = they overlap). */
export function gap(a: DeskItem, b: DeskItem): number {
  const dx = Math.abs(a.x - b.x) - (a.w + b.w) / 2;
  const dz = Math.abs(a.z - b.z) - (a.d + b.d) / 2;
  return Math.max(dx, dz);
}
