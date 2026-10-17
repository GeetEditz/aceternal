import { Suspense, useEffect } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { Bounds, Environment, OrbitControls, useGLTF } from "@react-three/drei";
import { Box3, Plane, Vector3 } from "three";

/**
 * Dev-only model viewer: /dev/model?src=/assets/local/loft.glb&cut=0.7
 * `cut` slices the model at that fraction of its height (to look inside buildings).
 */
function Model({ src, cut }: { src: string; cut: number | null }) {
  const { scene } = useGLTF(src);
  const { gl } = useThree();
  useEffect(() => {
    if (cut == null) return;
    const box = new Box3().setFromObject(scene);
    const y = box.min.y + (box.max.y - box.min.y) * cut;
    gl.clippingPlanes = [new Plane(new Vector3(0, -1, 0), y)];
    (window as unknown as { __bounds: unknown }).__bounds = { min: box.min.toArray(), max: box.max.toArray(), cutAt: y };
    return () => {
      gl.clippingPlanes = [];
    };
  }, [scene, gl, cut]);
  return <primitive object={scene} />;
}

export function ModelViewer() {
  const params = new URLSearchParams(window.location.search);
  const src = params.get("src") ?? "/assets/local/loft.glb";
  const cut = params.has("cut") ? Number(params.get("cut")) : null;
  const view = (params.get("view") ?? "6,5,6").split(",").map(Number) as [number, number, number];
  return (
    <div className="h-dvh">
      <Canvas camera={{ position: view, fov: 45 }}>
        <ambientLight intensity={0.6} />
        <directionalLight position={[5, 8, 3]} intensity={1.5} />
        <Suspense fallback={null}>
          <Environment files="/assets/hdri/studio.hdr" />
          <Bounds fit clip observe margin={1.05}>
            <Model src={src} cut={cut} />
          </Bounds>
        </Suspense>
        <OrbitControls makeDefault />
      </Canvas>
    </div>
  );
}
