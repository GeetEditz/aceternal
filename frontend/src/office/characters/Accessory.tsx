import type { Group } from "three";
import type { RefObject } from "react";
import type { TeamRole } from "@/types/events";
import { officeMaterials } from "../materials";

/**
 * Role accessories, the only coloured part of a figure besides its band:
 * Ace lead badge + tie, Analyst clipboard, Architect hard hat, Developer
 * headphones, Tester magnifying glass, Reviewer stamp.
 * `head` items attach to the head group, `hand` items to the right hand.
 */
export function HeadAccessory({ role }: { role: TeamRole }) {
  const mat = officeMaterials().agent[role];
  if (role === "architect") {
    return (
      <group position={[0, 0.07, 0]}>
        <mesh material={mat}>
          <sphereGeometry args={[0.215, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />
        </mesh>
        <mesh position={[0, 0.005, 0.03]} material={mat}>
          <cylinderGeometry args={[0.27, 0.27, 0.02, 24]} />
        </mesh>
      </group>
    );
  }
  if (role === "developer") {
    return (
      <group>
        <mesh rotation={[0, 0, 0]} material={mat}>
          <torusGeometry args={[0.215, 0.022, 8, 24, Math.PI]} />
        </mesh>
        {[-0.21, 0.21].map((x) => (
          <mesh key={x} position={[x, -0.02, 0]} rotation={[0, 0, Math.PI / 2]} material={mat}>
            <cylinderGeometry args={[0.075, 0.075, 0.06, 16]} />
          </mesh>
        ))}
      </group>
    );
  }
  return null;
}

export function HandAccessory({ role }: { role: TeamRole }) {
  const mat = officeMaterials().agent[role];
  switch (role) {
    case "analyst":
      return (
        <group position={[0, -0.05, 0.1]} rotation={[-0.5, 0, 0]}>
          <mesh material={mat}>
            <boxGeometry args={[0.2, 0.27, 0.015]} />
          </mesh>
          <mesh position={[0, 0.14, 0.01]} material={officeMaterials().figure}>
            <boxGeometry args={[0.08, 0.03, 0.02]} />
          </mesh>
        </group>
      );
    case "tester":
      return (
        <group position={[0, 0.02, 0.08]} rotation={[0.3, 0, 0]}>
          <mesh position={[0, 0.16, 0]} material={mat}>
            <torusGeometry args={[0.075, 0.016, 8, 20]} />
          </mesh>
          <mesh position={[0, 0.04, 0]} material={mat}>
            <cylinderGeometry args={[0.016, 0.016, 0.16, 8]} />
          </mesh>
        </group>
      );
    case "reviewer":
      return (
        <group position={[0, -0.04, 0.06]}>
          <mesh position={[0, 0.06, 0]} material={mat}>
            <cylinderGeometry args={[0.03, 0.035, 0.12, 10]} />
          </mesh>
          <mesh position={[0, -0.02, 0]} material={mat}>
            <boxGeometry args={[0.13, 0.04, 0.09]} />
          </mesh>
        </group>
      );
    default:
      return null;
  }
}

export function ChestAccessory({ role }: { role: TeamRole }) {
  if (role !== "ace") return null;
  const mat = officeMaterials().agent.ace;
  return (
    <group position={[0, 0.62, 0.205]}>
      {/* tie + lead badge */}
      <mesh position={[0, 0.08, 0]} material={mat}>
        <boxGeometry args={[0.05, 0.2, 0.02]} />
      </mesh>
      <mesh position={[0.11, 0.16, -0.01]} rotation={[Math.PI / 2, 0, 0]} material={mat}>
        <cylinderGeometry args={[0.035, 0.035, 0.012, 16]} />
      </mesh>
    </group>
  );
}

export type HandRef = RefObject<Group>;
