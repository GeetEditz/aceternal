import { useMemo } from "react";
import { useGLTF } from "@react-three/drei";
import {
  Box3,
  Color,
  Matrix3,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  Quaternion,
  Vector3,
  type BufferGeometry,
  type Object3D,
  type Texture,
} from "three";
import type { AgentStatus } from "@/types/events";
import { KENNEY_SCALE, Kenney } from "./Kenney";
import { palette2 } from "./palette2";

const URL = "/assets/office/furniture/computerScreen.glb";

interface ScreenRect {
  center: Vector3; // in the centred Kenney model space (before the x2 scale)
  normal: Vector3;
  up: Vector3;
  width: number;
  height: number;
}

/**
 * Find the monitor's screen: the forward-facing (+z) triangles of its light
 * "metal" panel. Measured in the same centred space that <Kenney> uses, so the
 * code panel can be a child of the monitor and stays on the screen from every
 * angle and zoom.
 */
function findScreen(scene: Object3D): ScreenRect {
  scene.updateMatrixWorld(true);
  const rootInv = new Matrix4().copy(scene.matrixWorld).invert();
  const box = new Box3();
  const normal = new Vector3();
  const p = new Vector3();
  const n = new Vector3();
  scene.traverse((o) => {
    if (!(o instanceof Mesh) || (o.material as { name?: string }).name !== "metal") return;
    const toRoot = new Matrix4().multiplyMatrices(rootInv, o.matrixWorld);
    const normalMatrix = new Matrix3().getNormalMatrix(toRoot);
    const geo = o.geometry as BufferGeometry;
    const pos = geo.getAttribute("position");
    const nor = geo.getAttribute("normal");
    for (let i = 0; i < pos.count; i++) {
      n.fromBufferAttribute(nor, i).applyMatrix3(normalMatrix).normalize();
      if (n.z < 0.9) continue; // only the front face
      p.fromBufferAttribute(pos, i).applyMatrix4(toRoot);
      box.expandByPoint(p);
      normal.add(n);
    }
  });
  // Kenney models are centred on x/z and sit on y=0 (see <Kenney>).
  const whole = new Box3().setFromObject(scene);
  const offset = new Vector3(-(whole.min.x + whole.max.x) / 2, -whole.min.y, -(whole.min.z + whole.max.z) / 2);
  normal.normalize();
  const up = new Vector3(0, 1, 0).sub(normal.clone().multiplyScalar(normal.y)).normalize();
  const size = box.getSize(new Vector3());
  return {
    center: box.getCenter(new Vector3()).add(offset),
    normal,
    up,
    width: size.x,
    // the screen is tilted: its height runs along `up`, not straight up
    height: Math.hypot(size.y, size.z),
  };
}

/** Code-screen material: the code texture plus a soft status tint on the edges. */
function screenMaterial(map: Texture, tint: Color | null): MeshBasicMaterial {
  const mat = new MeshBasicMaterial({ map, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTint = { value: tint ?? new Color(0, 0, 0) };
    shader.uniforms.uTintOn = { value: tint ? 1 : 0 };
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", "#include <common>\nuniform vec3 uTint;\nuniform float uTintOn;")
      .replace(
        "#include <map_fragment>",
        `#include <map_fragment>
        {
          vec2 e = min(vMapUv, 1.0 - vMapUv);
          float edge = 1.0 - smoothstep(0.0, 0.05, min(e.x, e.y * 1.6));
          diffuseColor.rgb = mix(diffuseColor.rgb, uTint * 1.4, edge * 0.7 * uTintOn);
        }`,
      );
  };
  mat.customProgramCacheKey = () => "code-screen";
  return mat;
}

export function Monitor({
  position,
  rotation = 0,
  code,
  status,
}: {
  position: [number, number, number];
  rotation?: number;
  code: Texture;
  status: AgentStatus | null;
}) {
  const { scene } = useGLTF(URL, false, true);
  const rect = useMemo(() => findScreen(scene), [scene]);
  const lit = status && status !== "idle" ? palette2().status[status] : null;
  const material = useMemo(() => screenMaterial(code, lit), [code, lit]);
  const quaternion = useMemo(() => new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), rect.normal), [rect]);
  // 0.002 model units in front of the screen, along its own forward direction.
  const at = useMemo(() => rect.center.clone().addScaledVector(rect.normal, 0.002), [rect]);

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <Kenney name="computerScreen" />
      {/* Same space as the Kenney model inside <Kenney>: scale x2, centred. */}
      <group scale={KENNEY_SCALE}>
        <mesh position={at} quaternion={quaternion} material={material}>
          {/* inset for the bezel */}
          <planeGeometry args={[rect.width * 0.92, rect.height * 0.88]} />
        </mesh>
      </group>
    </group>
  );
}
