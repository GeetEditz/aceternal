import { useMemo } from "react";
import { useGLTF } from "@react-three/drei";
import { Box3, Color, Mesh, MeshStandardMaterial, Vector3, type Group, type Material, type Object3D } from "three";
import { palette2, type PaletteKey } from "./palette2";

/**
 * Kenney Furniture Kit models (CC0). They are modelled at half scale with the
 * origin at a corner; this component scales them x2, puts the origin at the
 * bottom centre, and maps Kenney's named materials onto the office palette.
 */
export const KENNEY_SCALE = 2;
const url = (name: string) => `/assets/office/furniture/${name}.glb`;

/** Kenney material name -> palette colour. */
const MATERIAL_COLORS: Record<string, PaletteKey> = {
  wood: "woodLight",
  woodDark: "woodDark",
  metal: "metalLight",
  metalLight: "metalLight",
  metalMedium: "metalLight",
  metalDark: "metal",
  carpet: "fabric",
  carpetDarker: "fabric",
  carpetWhite: "paper",
  plant: "plant",
  lamp: "paper",
  _defaultMat: "paper",
};

const materialCache = new Map<string, Material>();

function materialFor(kenneyName: string, override?: Color, emissive?: Color): Material {
  const key = `${kenneyName}|${override?.getHexString() ?? ""}|${emissive?.getHexString() ?? ""}`;
  const hit = materialCache.get(key);
  if (hit) return hit;
  const p = palette2();
  let mat: Material;
  if (kenneyName === "glass") {
    mat = new MeshStandardMaterial({ color: p.skyLow, roughness: 0.05, metalness: 0, transparent: true, opacity: 0.25 });
  } else {
    const base = override ?? p[MATERIAL_COLORS[kenneyName] ?? "paper"];
    const color = kenneyName === "carpetDarker" && !override ? base.clone().multiplyScalar(0.75) : base;
    const metal = kenneyName.startsWith("metal");
    mat = new MeshStandardMaterial({
      color,
      roughness: metal ? 0.45 : kenneyName.startsWith("carpet") ? 0.95 : 0.7,
      metalness: metal ? 0.35 : 0,
      emissive: emissive ?? new Color(0x000000),
      emissiveIntensity: emissive ? 2.2 : 0,
    });
  }
  materialCache.set(key, mat);
  return mat;
}

const boundsCache = new Map<string, { min: Vector3; max: Vector3 }>();

export function Kenney({
  name,
  position = [0, 0, 0],
  rotation = 0,
  scale = 1,
  colors,
  glow,
  shadows = true,
}: {
  name: string;
  position?: [number, number, number];
  rotation?: number;
  scale?: number;
  /** Per-instance colours for Kenney material names (e.g. { carpet: rose }). */
  colors?: Partial<Record<string, Color>>;
  /** Make this Kenney material name glow (e.g. a lamp shade in the status colour). */
  glow?: { material: string; color: Color };
  shadows?: boolean;
}) {
  const { scene } = useGLTF(url(name), false, true);

  const { object, offset } = useMemo(() => {
    const clone = scene.clone(true) as Group;
    clone.traverse((o: Object3D) => {
      if (o instanceof Mesh) {
        const src = o.material as Material;
        const mname = src.name;
        const isGlow = glow && glow.material === mname;
        o.material = materialFor(mname, colors?.[mname], isGlow ? glow.color : undefined);
        o.castShadow = shadows;
        o.receiveShadow = true;
      }
    });
    let b = boundsCache.get(name);
    if (!b) {
      const box = new Box3().setFromObject(scene);
      b = { min: box.min.clone(), max: box.max.clone() };
      boundsCache.set(name, b);
    }
    const { min, max } = b;
    return { object: clone, offset: [-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2] as [number, number, number] };
    // colours/glow are part of the cache key via their hex values
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scene, name, colors && Object.values(colors).map((c) => c?.getHexString()).join(), glow?.material, glow?.color.getHexString()]);

  return (
    <group position={position} rotation={[0, rotation, 0]} scale={KENNEY_SCALE * scale}>
      <primitive object={object} position={offset} />
    </group>
  );
}

export function preloadKenney(names: string[]): void {
  for (const n of names) useGLTF.preload(url(n), false, true);
}

/** Size of a Kenney model after the x2 scale (for layout). */
export function kenneySize(name: string): Vector3 | null {
  const b = boundsCache.get(name);
  return b ? b.max.clone().sub(b.min).multiplyScalar(KENNEY_SCALE) : null;
}
