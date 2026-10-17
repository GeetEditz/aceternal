/**
 * Realistic people from the Quaternius Universal Base Characters + Modular
 * Outfits + Universal Animation Library packs (all CC0, one shared skeleton).
 *
 * A person = body + outfit + hairstyle (+ eyebrows), assembled onto the body's
 * skeleton. Each agent gets a stable look from its id; the shirt is recoloured
 * in the agent's signature colour.
 */
import { Color, Mesh, MeshStandardMaterial, Skeleton, SkinnedMesh, type Bone, type Material, type Object3D } from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

export const ASSET = {
  body: { m: "/assets/office/characters/Superhero_Male_FullBody.glb", f: "/assets/office/characters/Superhero_Female_FullBody.glb" },
  outfit: { m: "/assets/office/characters/Male_Peasant.glb", f: "/assets/office/characters/Female_Peasant.glb" },
  hair: {
    m: ["Hair_SimpleParted", "Hair_Buzzed", "Hair_Beard"],
    f: ["Hair_Long", "Hair_Buns", "Hair_BuzzedFemale"],
  },
  anim: "/assets/office/anim/UAL1_Standard.glb",
} as const;

export const hairUrl = (name: string) => `/assets/office/hair/${name}.glb`;

export interface Look {
  sex: "m" | "f";
  hair: string;
  hairColor: 1 | 2 | 3 | 4;
  skin: 1 | 2 | 3;
}

/**
 * Where the neck is, as a fraction of the body's bind-pose height (1.47 m of
 * 1.81 m for both builds). A fraction, because compressed (quantized) meshes
 * store positions in their own units, not metres.
 */
const NECK_FRACTION = 0.81;

/** Stable, varied look per agent (hash of its id). */
export function lookFor(agentId: string): Look {
  let h = 2166136261;
  for (let i = 0; i < agentId.length; i++) h = Math.imul(h ^ agentId.charCodeAt(i), 16777619);
  const u = h >>> 0;
  const sex = u % 2 === 0 ? "m" : "f";
  const hairs = ASSET.hair[sex];
  // Darker skin multipliers only on the male body: the female outfit bakes its arm skin into the atlas.
  const skin = (sex === "m" ? 1 + ((u >>> 3) % 3) : 1) as Look["skin"];
  return { sex, hair: hairs[(u >>> 5) % hairs.length]!, hairColor: (1 + ((u >>> 9) % 4)) as Look["hairColor"], skin };
}

/**
 * Recolour only the shirt: light, low-saturation texels of the outfit atlas are
 * mixed towards the signature colour, keeping the fabric's shading.
 */
export function shirtMaterial(source: MeshStandardMaterial, signature: Color): MeshStandardMaterial {
  const mat = source.clone();
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uShirt = { value: signature };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uShirt;")
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        {
          vec3 c = diffuseColor.rgb;
          float mx = max(c.r, max(c.g, c.b));
          float mn = min(c.r, min(c.g, c.b));
          float sat = mx > 0.0 ? (mx - mn) / mx : 0.0;
          float lum = dot(c, vec3(0.299, 0.587, 0.114));
          // Thresholds in linear colour space: the cream shirt is light and only mildly saturated.
          float mask = smoothstep(0.32, 0.45, lum) * (1.0 - smoothstep(0.34, 0.46, sat));
          diffuseColor.rgb = mix(c, uShirt * (0.55 + 0.6 * lum), mask);
        }`,
      );
  };
  mat.customProgramCacheKey = () => `shirt-${signature.getHexString()}`;
  // Outfit sits exactly on the body surface (arms): win the depth test, no z-fighting.
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -1;
  mat.polygonOffsetUnits = -1;
  return mat;
}

/** Bind a part's skinned meshes to the body's bones (same skeleton names). */
function attach(part: Object3D, body: Object3D, bones: Map<string, Bone>, prepare?: (m: SkinnedMesh) => void): void {
  const meshes: SkinnedMesh[] = [];
  part.traverse((o) => {
    if ((o as SkinnedMesh).isSkinnedMesh) meshes.push(o as SkinnedMesh);
  });
  for (const mesh of meshes) {
    const skeleton = new Skeleton(
      mesh.skeleton.bones.map((b) => bones.get(b.name) ?? b),
      mesh.skeleton.boneInverses,
    );
    // Keep the mesh at the same place in the hierarchy as on the body.
    const parentName = mesh.parent?.name;
    let host: Object3D = body;
    if (parentName) body.traverse((o) => { if (o.name === parentName && o !== body) host = o; });
    host.add(mesh);
    mesh.bind(skeleton, mesh.bindMatrix);
    prepare?.(mesh);
  }
}

/**
 * The free base body is the muscular "superhero" build, while the outfit is cut
 * for the regular build, so thighs would poke through. Only the head and neck
 * of the body are drawn; the outfit brings its own arms, hands and boots.
 */
function headOnly(source: MeshStandardMaterial, mesh: Mesh, skinTone: Color): MeshStandardMaterial {
  mesh.geometry.computeBoundingBox();
  const box = mesh.geometry.boundingBox!;
  const cut = box.min.y + (box.max.y - box.min.y) * NECK_FRACTION;
  const mat = source.clone();
  mat.color = skinTone.clone();
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCut = { value: cut };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vBindY;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvBindY = position.y;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform float uCut;\nvarying float vBindY;")
      .replace("#include <clipping_planes_fragment>", "#include <clipping_planes_fragment>\nif (vBindY < uCut) discard;");
  };
  mat.customProgramCacheKey = () => `head-only-${cut.toFixed(4)}`;
  return mat;
}

export function assemblePerson(
  scenes: { body: Object3D; outfit: Object3D; hair: Object3D },
  signature: Color,
  skinTone: Color,
  hairColor: Color,
): Object3D {
  const body = cloneSkinned(scenes.body);
  const bones = new Map<string, Bone>();
  body.traverse((o) => {
    if ((o as Bone).isBone) bones.set(o.name, o as Bone);
    if (o instanceof Mesh) {
      o.castShadow = true;
      o.frustumCulled = false; // skinned bounds don't follow animation
      const m = o.material as MeshStandardMaterial;
      if (/Superhero/.test(m.name)) o.material = headOnly(m, o, skinTone);
      else if (/Hair/.test(m.name)) {
        const tinted = m.clone();
        tinted.color = hairColor.clone(); // greyscale hair/eyebrow texture x colour
        o.material = tinted;
      }
    }
  });
  attach(cloneSkinned(scenes.outfit), body, bones, (mesh) => {
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    const m = mesh.material as Material | Material[];
    const fix = (mat: Material) => {
      const s = mat as MeshStandardMaterial;
      if (/Peasant/.test(s.name)) return shirtMaterial(s, signature);
      if (/Regular_Male/.test(s.name)) {
        const t = s.clone();
        t.color = skinTone.clone();
        return t;
      }
      return mat;
    };
    mesh.material = Array.isArray(m) ? m.map(fix) : fix(m);
  });
  attach(cloneSkinned(scenes.hair), body, bones, (mesh) => {
    mesh.castShadow = true;
    mesh.frustumCulled = false;
    const t = (mesh.material as MeshStandardMaterial).clone();
    t.color = hairColor.clone();
    mesh.material = t;
  });
  return body;
}
