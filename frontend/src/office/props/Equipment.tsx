import { useRef } from "react";
import { useFrame } from "@react-three/fiber";
import type { Mesh } from "three";
import type { AgentStatus } from "@/types/events";
import type { PropSpot } from "../layout";
import { officeMaterials } from "../materials";
import { Block } from "./Block";

type At = { spot: PropSpot };
const place = (spot: PropSpot) => ({
  position: [spot.at[0], 0, spot.at[1]] as [number, number, number],
  rotation: [0, spot.rotation, 0] as [number, number, number],
});

/** Filing cabinet (MCP filesystem / Claude Code file tools). */
export function FilingCabinet({ spot }: At) {
  const m = officeMaterials();
  return (
    <group {...place(spot)}>
      {[0, 1.25].map((dx) => (
        <group key={dx} position={[dx - 0.62, 0, 0]}>
          <Block size={[1.1, 1.5, 0.6]} position={[0, 0.75, 0]} material={m.furniture} edges />
          {[0.3, 0.75, 1.2].map((y) => (
            <Block key={y} size={[0.36, 0.04, 0.02]} position={[0, y, 0.31]} material={m.detail} />
          ))}
        </group>
      ))}
    </group>
  );
}

/** Test Runner machine (MCP test_runner): its light shows the current tool state. */
export function TestRunner({ spot, active }: At & { active: AgentStatus | null }) {
  const m = officeMaterials();
  const light = useRef<Mesh>(null);
  useFrame(({ clock }) => {
    if (light.current) light.current.scale.setScalar(active ? 1 + Math.sin(clock.elapsedTime * 10) * 0.15 : 1);
  });
  return (
    <group {...place(spot)}>
      <Block size={[1.0, 1.25, 0.7]} position={[0, 0.625, 0]} material={m.furniture} edges />
      <Block size={[0.6, 0.32, 0.02]} position={[0, 0.95, 0.36]} material={m.screen} />
      <mesh ref={light} position={[0.34, 1.32, 0.2]} material={m.lamp[active ?? "idle"]}>
        <sphereGeometry args={[0.06, 12, 8]} />
      </mesh>
    </group>
  );
}

/** Quality scanner (MCP quality): a simple gate. */
export function QualityScanner({ spot, active }: At & { active: AgentStatus | null }) {
  const m = officeMaterials();
  return (
    <group {...place(spot)}>
      <Block size={[0.12, 1.8, 0.5]} position={[-0.55, 0.9, 0]} material={m.furniture} edges />
      <Block size={[0.12, 1.8, 0.5]} position={[0.55, 0.9, 0]} material={m.furniture} edges />
      <Block size={[1.22, 0.14, 0.5]} position={[0, 1.87, 0]} material={m.furniture} edges />
      <Block size={[0.9, 0.02, 0.02]} position={[0, 1.78, 0.26]} material={m.lamp[active ?? "idle"]} />
    </group>
  );
}

/** Task board wall: three columns (filled with sticky notes in Milestone 3B). */
export function TaskBoard({ spot }: At) {
  const m = officeMaterials();
  return (
    <group {...place(spot)}>
      <Block size={[6, 1.5, 0.04]} position={[0, 1.45, 0.02]} material={m.furniture} edges />
      {[-1, 1].map((x) => (
        <Block key={x} size={[0.015, 1.36, 0.01]} position={[x, 1.45, 0.05]} material={m.detail} />
      ))}
      {[-2, 0, 2].map((x) => (
        <Block key={x} size={[1.4, 0.06, 0.01]} position={[x, 2.05, 0.05]} material={m.detail} />
      ))}
    </group>
  );
}

/** The Manager's glass office (the human user): approvals happen at its door. */
export function ManagerOffice({ spot }: At) {
  const m = officeMaterials();
  const s = 3.2; // footprint
  const h = 2.3;
  return (
    <group {...place(spot)}>
      <Block size={[s, 0.03, s]} position={[0, 0.015, 0]} material={m.wall} />
      {/* glass walls on the two open sides, door gap in the front one */}
      <Block size={[0.04, h, s]} position={[s / 2, h / 2, 0]} material={m.glass} edges />
      <Block size={[s / 2 - 0.5, h, 0.04]} position={[-(s / 4 + 0.25), h / 2, s / 2]} material={m.glass} edges />
      <Block size={[s / 2 - 0.5, h, 0.04]} position={[s / 4 + 0.25, h / 2, s / 2]} material={m.glass} edges />
      <Block size={[1.0, 0.25, 0.04]} position={[0, h - 0.125, s / 2]} material={m.glass} edges />
      {/* the manager's desk and chair */}
      <Block size={[1.4, 0.05, 0.7]} position={[0, 0.74, -0.5]} material={m.furniture} edges />
      <Block size={[0.05, 0.72, 0.6]} position={[-0.62, 0.36, -0.5]} material={m.detail} />
      <Block size={[0.05, 0.72, 0.6]} position={[0.62, 0.36, -0.5]} material={m.detail} />
      <Block size={[0.5, 0.06, 0.46]} position={[0, 0.46, -1.15]} material={m.furniture} edges />
      <Block size={[0.5, 0.55, 0.05]} position={[0, 0.76, -1.38]} material={m.furniture} edges />
    </group>
  );
}
