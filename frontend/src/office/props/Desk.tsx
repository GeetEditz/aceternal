import type { AgentStatus } from "@/types/events";
import { officeMaterials } from "../materials";
import { Block } from "./Block";

/**
 * A desk with monitor, chair and status lamp (Section 9: blue thinking,
 * amber tool, red blocked, green done). The local -z side faces the agent.
 */
export function Desk({
  position,
  rotation,
  status,
}: {
  position: [number, number, number];
  rotation: number;
  status: AgentStatus | null;
}) {
  const m = officeMaterials();
  const lamp = status ?? "idle";
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      {/* top + legs */}
      <Block size={[1.5, 0.05, 0.75]} position={[0, 0.74, 0]} material={m.furniture} edges />
      {[-0.68, 0.68].map((x) => (
        <Block key={x} size={[0.05, 0.72, 0.68]} position={[x, 0.36, 0]} material={m.detail} />
      ))}
      {/* monitor faces the chair (towards -z in local space) */}
      <Block size={[0.62, 0.38, 0.03]} position={[0, 1.05, 0.12]} material={m.screen} edges />
      <Block size={[0.05, 0.22, 0.05]} position={[0, 0.87, 0.16]} material={m.detail} />
      <Block size={[0.24, 0.02, 0.16]} position={[0, 0.775, 0.16]} material={m.detail} />
      {/* keyboard */}
      <Block size={[0.46, 0.02, 0.14]} position={[0, 0.775, -0.18]} material={m.detail} />
      {/* lamp */}
      <group position={[0.56, 0.765, 0.18]}>
        <Block size={[0.14, 0.02, 0.14]} material={m.detail} />
        <Block size={[0.025, 0.34, 0.025]} position={[0, 0.17, 0]} material={m.detail} />
        <mesh position={[0, 0.36, -0.04]} material={m.lamp[lamp]}>
          <coneGeometry args={[0.09, 0.1, 16, 1, true]} />
        </mesh>
        <mesh position={[0, 0.34, -0.04]} material={m.lamp[lamp]}>
          <sphereGeometry args={[0.035, 12, 8]} />
        </mesh>
      </group>
      <mesh position={[0.4, 0.768, 0.02]} rotation={[-Math.PI / 2, 0, 0]} material={m.glow[lamp]}>
        <circleGeometry args={[0.36, 32]} />
      </mesh>
      {/* chair, behind the desk on the agent's side */}
      <group position={[0, 0, -0.78]}>
        <Block size={[0.46, 0.06, 0.44]} position={[0, 0.46, 0]} material={m.furniture} edges />
        <Block size={[0.46, 0.5, 0.05]} position={[0, 0.74, -0.2]} material={m.furniture} edges />
        <mesh position={[0, 0.22, 0]} material={m.detail}>
          <cylinderGeometry args={[0.03, 0.03, 0.44, 8]} />
        </mesh>
        <mesh position={[0, 0.02, 0]} material={m.detail}>
          <cylinderGeometry args={[0.24, 0.24, 0.03, 16]} />
        </mesh>
      </group>
    </group>
  );
}
