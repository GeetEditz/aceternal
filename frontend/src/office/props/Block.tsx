import type { ReactNode } from "react";
import { Edges } from "@react-three/drei";
import type { Material } from "three";
import { officeMaterials } from "../materials";

/**
 * The basic building block of the architectural model: a matte box, optionally
 * with hairline edges (the "white maquette" look of Section 9A).
 */
export function Block({
  size,
  position = [0, 0, 0],
  rotation,
  material,
  edges = false,
  children,
}: {
  size: [number, number, number];
  position?: [number, number, number];
  rotation?: [number, number, number];
  material: Material;
  edges?: boolean;
  children?: ReactNode;
}) {
  return (
    <mesh position={position} rotation={rotation} material={material}>
      <boxGeometry args={size} />
      {edges && <Edges threshold={20} color={officeMaterials().palette.edge} />}
      {children}
    </mesh>
  );
}
