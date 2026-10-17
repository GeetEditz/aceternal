import type { AgentRole } from "./types/events";

/** Each agent's signature colour, used everywhere (characters, lamps, feed, charts). */
export const AGENT_COLORS: Record<AgentRole, string> = {
  analyst: "#38bdf8",
  architect: "#f59e0b",
  developer: "#a78bfa",
  tester: "#34d399",
  reviewer: "#f472b6",
};
