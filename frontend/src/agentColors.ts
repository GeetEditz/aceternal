/**
 * Agent and status colours. The values live only in src/index.css (Section 9A);
 * this file hands out references to them:
 * - `roleColor()` / `statusColor()` return `var(--…)` strings for DOM styles.
 * - `readToken()` resolves a token to its actual value, for places that cannot
 *   take a CSS variable (three.js materials in the 3D office).
 */

export type StatusToken = "thinking" | "tool" | "blocked" | "done" | "idle";

const KNOWN_ROLES = new Set(["ace", "analyst", "architect", "developer", "tester", "reviewer"]);

export function roleColor(role: string): string {
  return KNOWN_ROLES.has(role) ? `var(--agent-${role})` : "var(--muted-foreground)";
}

export function statusColor(status: StatusToken): string {
  return `var(--status-${status})`;
}

/** Resolve a CSS custom property (e.g. "--agent-developer") to its value. */
export function readToken(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
