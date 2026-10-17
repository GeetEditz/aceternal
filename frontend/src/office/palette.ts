import { useMemo } from "react";
import { Color } from "three";
import { readToken } from "@/agentColors";
import type { AgentStatus, TeamRole } from "@/types/events";

/**
 * The 3D office reads every colour from the Section 9A CSS tokens, so the
 * scene and the 2D UI can never drift apart.
 */
export interface OfficePalette {
  floor: Color;
  wall: Color;
  furniture: Color;
  detail: Color;
  screen: Color;
  figure: Color;
  glass: Color;
  edge: Color;
  background: Color;
  agent: Record<TeamRole, Color>;
  status: Record<AgentStatus, Color>;
}

const ROLES: TeamRole[] = ["ace", "analyst", "architect", "developer", "tester", "reviewer"];
const STATUSES: AgentStatus[] = ["idle", "thinking", "tool", "blocked", "done"];

function color(token: string): Color {
  return new Color(readToken(token) || "#ffffff");
}

export function readPalette(): OfficePalette {
  return {
    floor: color("--office-floor"),
    wall: color("--office-wall"),
    furniture: color("--office-furniture"),
    detail: color("--office-detail"),
    screen: color("--office-screen"),
    figure: color("--office-figure"),
    glass: color("--office-glass"),
    edge: color("--office-edge"),
    background: color("--background"),
    agent: Object.fromEntries(ROLES.map((r) => [r, color(`--agent-${r}`)])) as Record<TeamRole, Color>,
    status: Object.fromEntries(STATUSES.map((s) => [s, color(`--status-${s}`)])) as Record<AgentStatus, Color>,
  };
}

let cached: OfficePalette | null = null;

/** Tokens are static (light theme only), so they are read once per page load. */
export function usePalette(): OfficePalette {
  return useMemo(() => (cached ??= readPalette()), []);
}
