import type { SprintClock } from "../model";

/**
 * Day and night follow the sprint (Agile) or the mission (Build Mode): dawn
 * when it starts, full day while it runs, dusk when it ends, night until the
 * next one. With no sprint at all the studio simply stays in daylight.
 */
export const NIGHT = 0.12;
export const DAWN_MS = 5000;
export const DUSK_MS = 4500;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const smooth = (x: number) => x * x * (3 - 2 * x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** 0 = night … 1 = full day. `now` is scene time (performance.now()). */
export function daylight(clock: SprintClock | null, now: number): number {
  if (!clock) return 1;
  if (clock.ended) {
    if (clock.dawnAt != null && now >= clock.dawnAt) return mix(NIGHT, 1, smooth(clamp01((now - clock.dawnAt) / DAWN_MS)));
    if (clock.endedAt === -Infinity) return NIGHT;
    return mix(1, NIGHT, smooth(clamp01((now - clock.endedAt) / DUSK_MS)));
  }
  if (clock.at === -Infinity) return 1;
  // Before `at` (a sprint queued after a short night) it is still night.
  return mix(NIGHT, 1, smooth(clamp01((now - clock.at) / DAWN_MS)));
}

/** Clock hands (radians, clockwise from 12): a running sprint sweeps a lap a minute; idle shows real time. */
export function clockHands(clock: SprintClock | null, now: number, wall: Date): { minute: number; hour: number } {
  const lap = Math.PI * 2;
  if (!clock || clock.at === -Infinity) {
    const m = wall.getMinutes() + wall.getSeconds() / 60;
    return { minute: (m / 60) * lap, hour: (((wall.getHours() % 12) + m / 60) / 12) * lap };
  }
  const end = clock.ended ? (clock.endedAt === -Infinity ? clock.at : clock.endedAt) : now;
  const minutes = Math.max(0, end - clock.at) / 60_000;
  return { minute: minutes * lap, hour: (minutes / 12) * lap };
}
