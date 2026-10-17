import { MeshBasicMaterial, MeshStandardMaterial } from "three";
import type { AgentStatus, TeamRole } from "@/types/events";
import { readPalette, type OfficePalette } from "./palette";

/**
 * Shared materials: one instance per colour for the whole office (fewer GPU
 * state changes, steady 60 fps). Matte everywhere: no metalness, high roughness.
 */
export interface OfficeMaterials {
  palette: OfficePalette;
  floor: MeshStandardMaterial;
  wall: MeshStandardMaterial;
  furniture: MeshStandardMaterial;
  detail: MeshStandardMaterial;
  screen: MeshStandardMaterial;
  figure: MeshStandardMaterial;
  glass: MeshStandardMaterial;
  agent: Record<TeamRole, MeshStandardMaterial>;
  /** Lamp shades: glow softly in the status colour (idle = unlit grey). */
  lamp: Record<AgentStatus, MeshStandardMaterial>;
  /** Soft pool of light a lamp casts on the desk. */
  glow: Record<AgentStatus, MeshBasicMaterial>;
}

let cached: OfficeMaterials | null = null;

export function officeMaterials(): OfficeMaterials {
  if (cached) return cached;
  const p = readPalette();
  const matte = (color: OfficePalette["floor"]) => new MeshStandardMaterial({ color, roughness: 0.92, metalness: 0 });
  const statuses = Object.keys(p.status) as AgentStatus[];
  cached = {
    palette: p,
    floor: matte(p.floor),
    wall: matte(p.wall),
    furniture: matte(p.furniture),
    detail: matte(p.detail),
    screen: matte(p.screen),
    figure: matte(p.figure),
    glass: new MeshStandardMaterial({ color: p.glass, roughness: 0.2, metalness: 0, transparent: true, opacity: 0.28, depthWrite: false }),
    agent: Object.fromEntries(
      Object.entries(p.agent).map(([role, color]) => [role, new MeshStandardMaterial({ color, roughness: 0.6, metalness: 0 })]),
    ) as Record<TeamRole, MeshStandardMaterial>,
    lamp: Object.fromEntries(
      statuses.map((s) => [
        s,
        s === "idle"
          ? matte(p.detail)
          : new MeshStandardMaterial({ color: p.status[s], emissive: p.status[s], emissiveIntensity: 0.85, roughness: 0.5 }),
      ]),
    ) as Record<AgentStatus, MeshStandardMaterial>,
    glow: Object.fromEntries(
      statuses.map((s) => [
        s,
        new MeshBasicMaterial({ color: p.status[s], transparent: true, opacity: s === "idle" ? 0 : 0.16, depthWrite: false }),
      ]),
    ) as Record<AgentStatus, MeshBasicMaterial>,
  };
  return cached;
}
