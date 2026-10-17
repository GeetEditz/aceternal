import { Color } from "three";
import { readToken } from "@/agentColors";
import type { AgentStatus, TeamRole } from "@/types/events";

/** Office v2 colours, read once from the CSS tokens in index.css. */
const KEYS = {
  wood: "--office-wood",
  woodDark: "--office-wood-dark",
  woodLight: "--office-wood-light",
  sky: "--office-ceiling-sky",
  skyLow: "--office-sky-low",
  desks: "--zone-desks",
  board: "--zone-board",
  equipment: "--zone-equipment",
  coffee: "--zone-coffee",
  lounge: "--zone-lounge",
  manager: "--zone-manager",
  fabric: "--office-fabric",
  fabricWarm: "--office-fabric-warm",
  rug: "--office-rug",
  rug2: "--office-rug-2",
  plant: "--office-plant",
  metal: "--office-metal",
  metalLight: "--office-metal-light",
  paper: "--office-paper",
  hair1: "--office-hair-1",
  hair2: "--office-hair-2",
  hair3: "--office-hair-3",
  hair4: "--office-hair-4",
  skin1: "--office-skin-1",
  skin2: "--office-skin-2",
  skin3: "--office-skin-3",
  white: "--background",
  ink: "--foreground",
} as const;

export type PaletteKey = keyof typeof KEYS;
export type Palette2 = Record<PaletteKey, Color> & {
  hex: Record<PaletteKey, string>;
  agent: Record<TeamRole, Color>;
  agentHex: Record<TeamRole, string>;
  status: Record<AgentStatus, Color>;
};

let cached: Palette2 | null = null;

export function palette2(): Palette2 {
  if (cached) return cached;
  const hex = Object.fromEntries(Object.entries(KEYS).map(([k, t]) => [k, readToken(t) || "#ffffff"])) as Record<PaletteKey, string>;
  const roles: TeamRole[] = ["ace", "analyst", "architect", "developer", "tester", "reviewer"];
  const statuses: AgentStatus[] = ["idle", "thinking", "tool", "blocked", "done"];
  const agentHex = Object.fromEntries(roles.map((r) => [r, readToken(`--agent-${r}`) || "#888888"])) as Record<TeamRole, string>;
  cached = {
    ...(Object.fromEntries(Object.entries(hex).map(([k, v]) => [k, new Color(v)])) as Record<PaletteKey, Color>),
    hex,
    agent: Object.fromEntries(roles.map((r) => [r, new Color(agentHex[r])])) as Record<TeamRole, Color>,
    agentHex,
    status: Object.fromEntries(statuses.map((s) => [s, new Color(readToken(`--status-${s}`) || "#888888")])) as Record<AgentStatus, Color>,
  };
  return cached;
}
