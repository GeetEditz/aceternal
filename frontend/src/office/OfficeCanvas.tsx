import { useEffect, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { ContactShadows, OrbitControls } from "@react-three/drei";
import { useRunStore } from "@/store/runStore";
import { ROOM } from "./layout";
import { officeMaterials } from "./materials";
import { createOfficeStore, OfficeStoreContext, useOffice } from "./officeStore";
import { StudioScene } from "./StudioScene";

/** Feeds new events from the run's stream into the office model, once per frame. */
function Driver({ runId }: { runId: string }) {
  const reset = useOffice((s) => s.reset);
  const ingest = useOffice((s) => s.ingest);
  useEffect(() => reset(runId), [runId, reset]);
  useFrame(() => {
    const events = useRunStore.getState().streams[runId]?.events;
    if (events) ingest(runId, events, performance.now());
  });
  return null;
}

/** Fits the orthographic zoom to the viewport so the whole room is visible. */
function FitZoom() {
  const { camera, size } = useThree();
  const fitted = useRef(0);
  useEffect(() => {
    const zoom = Math.min(size.width / (ROOM.width * 1.25), size.height / (ROOM.depth * 1.05));
    if (Math.abs(fitted.current - zoom) > 0.5) {
      camera.zoom = zoom;
      camera.updateProjectionMatrix();
      fitted.current = zoom;
    }
  }, [camera, size]);
  return null;
}

/**
 * The 3D office: an isometric white architectural model with soft daylight
 * and contact shadows (Section 9A). It is driven only by the event stream.
 */
export function OfficeCanvas({
  runId,
  selectedId,
  onSelect,
}: {
  runId: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const palette = officeMaterials().palette;
  const [store] = useState(createOfficeStore);
  return (
    <Canvas
      orthographic
      flat
      dpr={[1, 1.75]}
      camera={{ position: [20, 18, 20], zoom: 30, near: 0.1, far: 200 }}
      gl={{ antialias: true }}
      onPointerMissed={() => document.body.style.removeProperty("cursor")}
    >
      {/* R3F v8 does not bridge outer React context into the canvas, so provide it inside. */}
      <OfficeStoreContext.Provider value={store}>
      <color attach="background" args={[palette.background]} />
      <Driver runId={runId} />
      <FitZoom />
      {/* soft daylight: sky/ground fill + one gentle key light, no hard shadows */}
      <hemisphereLight args={[palette.background, palette.wall, 1.6]} />
      <ambientLight intensity={0.5} />
      <directionalLight position={[-8, 14, 6]} intensity={1.1} />
      <StudioScene selectedId={selectedId} onSelect={onSelect} />
      <ContactShadows position={[0, 0.002, 0]} scale={[ROOM.width + 2, ROOM.depth + 2]} resolution={512} blur={2.6} far={2.2} opacity={0.32} frames={Infinity} />
      <OrbitControls
        makeDefault
        enablePan={false}
        target={[0, 0.6, 0]}
        minPolarAngle={0.7}
        maxPolarAngle={1.1}
        minAzimuthAngle={Math.PI / 4 - 0.6}
        maxAzimuthAngle={Math.PI / 4 + 0.6}
        minZoom={12}
        maxZoom={140}
        enableDamping
      />
      </OfficeStoreContext.Provider>
    </Canvas>
  );
}
