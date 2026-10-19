import { Component, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { CameraControls, ContactShadows, Environment, useProgress } from "@react-three/drei";
import { Bloom, EffectComposer, N8AO, ToneMapping } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import { ACESFilmicToneMapping, Box3, Color, NoToneMapping, Vector3, type DirectionalLight, type HemisphereLight, type PerspectiveCamera } from "three";
import { useRunStore } from "@/store/runStore";
import { ROOM } from "./layout";
import { createOfficeStore, OfficeStoreContext, useOffice } from "./officeStore";
import { StudioScene } from "./StudioScene";
import { palette2 } from "./v2/palette2";
import { PositionsContext } from "./v2/Person";
import { Studio2 } from "./v2/Studio2";
import { daylight } from "./v2/daylight";
import { Tower, towerBounds } from "./v2/Tower";
import { floorOfPhase } from "./towerLayout";

export type Graphics = "high" | "low";

export function readGraphics(): Graphics {
  try {
    return localStorage.getItem("aceternal.graphics") === "low" ? "low" : "high";
  } catch {
    return "high";
  }
}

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

// Slightly right of and behind the centre, so the window band and filing cabinets are in view.
/** The room's real bounds: the home view frames exactly this. */
const ROOM_BOX = new Box3(new Vector3(-ROOM.width / 2, 0, -ROOM.depth / 2 - 0.3), new Vector3(ROOM.width / 2, ROOM.wallHeight, ROOM.depth / 2));
const STUDIO_DIRECTION = new Vector3(1, 0.95, 1).normalize();
// The Tower is a cut-away doll's house: look at it from the front, slightly from the right and above.
const TOWER_DIRECTION = new Vector3(0.45, 0.32, 1).normalize();

/** What the home view frames: the studio, the whole Tower, or the Tower's active floor. */
function useFraming(): { box: Box3; direction: Vector3; key: string } {
  const tower = useOffice((s) => s.office.mode === "waterfall");
  const floor = useOffice((s) => (s.office.mode === "waterfall" ? floorOfPhase(s.office.phase) : null));
  if (!tower) return { box: ROOM_BOX, direction: STUDIO_DIRECTION, key: "studio" };
  const b = towerBounds(floor);
  return { box: new Box3(new Vector3(...b.min), new Vector3(...b.max)), direction: TOWER_DIRECTION, key: `tower-${floor ?? "all"}` };
}

/**
 * Camera: a close, slightly low view that fits the whole studio into its
 * panel at any size. Focusing an agent glides to their desk; an empty
 * double-click glides home. Zoom is smoothed.
 */
function CameraRig({ focusId, positions, resetSignal }: { focusId: string | null; positions: Map<string, Vector3>; resetSignal: number }) {
  const controls = useRef<CameraControls>(null);
  // Subscribe to the size only: CameraControls `makeDefault` writes to the canvas
  // state, and a whole-state subscription here would re-render in a loop.
  const size = useThree((s) => s.size);
  const focused = useRef<string | null>(null);

  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const framing = useFraming();
  const HOME_DIRECTION = framing.direction;
  const FRAME_BOX = framing.box;

  /**
   * Distance at which every corner of the room fits this panel, keeping our
   * diagonal view: for each corner, the distance needed to fit it horizontally
   * and vertically (camera-controls' fitToBox would snap the view to a box face).
   */
  const fitDistance = (centre: Vector3): number => {
    const vFov = (camera.fov * Math.PI) / 180;
    const aspect = size.width / Math.max(1, size.height);
    const tanV = Math.tan(vFov / 2);
    const tanH = tanV * aspect;
    const forward = HOME_DIRECTION.clone().negate();
    const right = new Vector3().crossVectors(forward, new Vector3(0, 1, 0)).normalize();
    const up = new Vector3().crossVectors(right, forward).normalize();
    let d = 0;
    for (const x of [FRAME_BOX.min.x, FRAME_BOX.max.x])
      for (const y of [FRAME_BOX.min.y, FRAME_BOX.max.y])
        for (const z of [FRAME_BOX.min.z, FRAME_BOX.max.z]) {
          const p = new Vector3(x, y, z).sub(centre);
          const along = p.dot(HOME_DIRECTION); // towards the camera
          d = Math.max(d, along + Math.abs(p.dot(right)) / tanH, along + Math.abs(p.dot(up)) / tanV);
        }
    return d * 1.04; // a little breathing room
  };

  const goHome = (smooth: boolean) => {
    const c = controls.current;
    if (!c) return;
    const centre = FRAME_BOX.getCenter(new Vector3());
    // The studio: look at the floor plan, not mid-wall. A Tower floor: a little below its middle.
    centre.y = framing.key === "studio" ? 0.6 : framing.key === "tower-all" ? centre.y : FRAME_BOX.min.y + 1.15;
    const eye = centre.clone().addScaledVector(HOME_DIRECTION, fitDistance(centre));
    void c.setLookAt(eye.x, eye.y, eye.z, centre.x, centre.y, centre.z, smooth);
  };

  // Re-fit whenever the panel changes size (sidebar, live feed, window).
  useEffect(() => {
    if (!focused.current) goHome(false);
  }, [size.width, size.height]); // eslint-disable-line react-hooks/exhaustive-deps
  // The scene changed (Studio <-> Tower) or the Tower's active floor did: glide there.
  const firstFrame = useRef(true);
  useEffect(() => {
    if (firstFrame.current) {
      firstFrame.current = false;
      return;
    }
    if (!focused.current) goHome(true);
  }, [framing.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Dev builds only: let screenshot scripts aim the camera.
  useEffect(() => {
    if (import.meta.env.DEV) (window as unknown as { __aceCam?: CameraControls | null }).__aceCam = controls.current;
  }, []);
  useEffect(() => {
    if (resetSignal) {
      focused.current = null;
      goHome(true);
    }
  }, [resetSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    focused.current = focusId;
    if (!focusId) {
      goHome(true);
      return;
    }
    // Wait a moment for the person to report their position.
    const t = window.setTimeout(() => {
      const p = positions.get(focusId);
      if (!p) return;
      const out = new Vector3(p.x, 0, p.z);
      if (out.lengthSq() < 0.01) out.set(1, 0, 1);
      out.normalize();
      // Behind-and-above the person, looking over their shoulder at the desk.
      const eye = new Vector3(p.x + out.x * 3.4 + 1.2, 2.9, p.z + out.z * 3.4 + 1.2);
      void controls.current?.setLookAt(eye.x, eye.y, eye.z, p.x - out.x * 0.6, 1.0, p.z - out.z * 0.6, true);
    }, 60);
    return () => window.clearTimeout(t);
  }, [focusId, positions]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <CameraControls
      ref={controls}
      makeDefault
      smoothTime={0.45}
      draggingSmoothTime={0.15}
      minDistance={3}
      maxDistance={48}
      minPolarAngle={0.35}
      maxPolarAngle={1.3}
      dollyToCursor
    />
  );
}

/** Waterfall works in the Tower; Agile, Free and plain Build Mode in the Open Studio. */
function SceneSwitch({ selectedId, onSelect, onOpenBoard }: { selectedId: string | null; onSelect: (id: string) => void; onOpenBoard?: () => void }) {
  const tower = useOffice((s) => s.office.mode === "waterfall");
  return tower ? <Tower selectedId={selectedId} onSelect={onSelect} /> : <Studio2 selectedId={selectedId} onSelect={onSelect} onOpenBoard={onOpenBoard} />;
}

/** If the v2 assets ever fail to load, show the v1 studio instead of a blank office. */
class SceneBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: unknown) {
    console.error("office v2 failed, falling back to v1", error);
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/** Light loading screen while the office models download (first visit). */
/**
 * Day and night (sprint / mission driven, see v2/daylight.ts): the sun and sky
 * lights and the environment reflections dim and turn moonlit between sprints.
 */
function DayNightLights() {
  const clock = useOffice((s) => s.office.clock);
  const scene = useThree((s) => s.scene);
  const base = useRef<{ sun: number; sky: number; env: number; sunColor: Color; skyColor: Color } | null>(null);
  const moon = useRef(new Color("#9db4ff"));
  const dusk = useRef(new Color("#3a4a7a"));
  const lights = useRef<{ sun: DirectionalLight; sky: HemisphereLight } | null>(null);
  useFrame(() => {
    if (!lights.current) {
      const sun = scene.getObjectByName("sun-light") as DirectionalLight | undefined;
      const sky = scene.getObjectByName("sky-light") as HemisphereLight | undefined;
      if (!sun || !sky) return;
      lights.current = { sun, sky };
    }
    const { sun, sky } = lights.current;
    base.current ??= { sun: sun.intensity, sky: sky.intensity, env: scene.environmentIntensity ?? 1, sunColor: sun.color.clone(), skyColor: sky.color.clone() };
    const b = base.current;
    const d = daylight(clock, performance.now());
    sun.intensity = b.sun * (0.12 + 0.88 * d);
    sky.intensity = b.sky * (0.35 + 0.65 * d);
    sun.color.copy(moon.current).lerp(b.sunColor, d);
    sky.color.copy(dusk.current).lerp(b.skyColor, d);
    scene.environmentIntensity = b.env * (0.25 + 0.75 * d);
  });
  return null;
}

function LoadingOverlay() {
  // Coarse selectors: dozens of models finish loading in a burst, and a full
  // subscription would re-render on every one (React's update-depth limit).
  const active = useProgress((s) => s.active);
  const progress = useProgress((s) => Math.floor(s.progress / 10) * 10);
  const [shown, setShown] = useState(true);
  useEffect(() => {
    if (!active && progress >= 100) {
      const t = window.setTimeout(() => setShown(false), 250);
      return () => window.clearTimeout(t);
    }
    setShown(true);
  }, [active, progress]);
  if (!shown) return null;
  return (
    <div
      className={
        "pointer-events-none absolute inset-0 flex items-center justify-center bg-background transition-opacity duration-200 " +
        (active || progress < 100 ? "opacity-100" : "opacity-0")
      }
    >
      <div className="w-56 text-center">
        <p className="text-sm font-medium">Setting up the office…</p>
        <div className="mt-3 h-1 overflow-hidden rounded-full bg-surface-subtle">
          <div className="h-full rounded-full bg-primary transition-[width] duration-200" style={{ width: `${Math.round(progress)}%` }} />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{Math.round(progress)}%</p>
      </div>
    </div>
  );
}

/**
 * The 3D office (Section 9): a warm, colourful studio with realistic people,
 * window daylight, soft shadows, SSAO and a little bloom on screens and lamps.
 * Driven only by the event stream. Graphics "low" turns post-processing and
 * shadows off for weaker laptops.
 */
export function OfficeCanvas({
  runId,
  selectedId,
  onSelect,
  focusId = null,
  onOpenBoard,
}: {
  runId: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Agent the camera should fly to (e.g. the open drawer's agent). */
  focusId?: string | null;
  /** Clicking the board wall (e.g. opens the task board route). */
  onOpenBoard?: () => void;
}) {
  const p = palette2();
  const [store] = useState(createOfficeStore);
  const [positions] = useState(() => new Map<string, Vector3>());
  const [graphics, setGraphics] = useState<Graphics>(readGraphics);
  const [resetSignal, setResetSignal] = useState(0);
  const high = graphics === "high";
  // Dev builds: let tuning scripts read where people are and what the model says.
  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const w = window as unknown as { __acePositions?: Map<string, Vector3>; __aceOffice?: () => unknown };
    w.__acePositions = positions;
    w.__aceOffice = () => store.getState().office;
  }, [positions, store]);

  useEffect(() => {
    const onChange = () => setGraphics(readGraphics());
    window.addEventListener("storage", onChange);
    window.addEventListener("aceternal:graphics", onChange);
    return () => {
      window.removeEventListener("storage", onChange);
      window.removeEventListener("aceternal:graphics", onChange);
    };
  }, []);

  return (
    <div className="relative h-full w-full" onDoubleClick={() => setResetSignal((n) => n + 1)}>
      <Canvas
        key={graphics}
        shadows={high ? "soft" : false}
        dpr={high ? [1, 1.75] : 1}
        camera={{ position: [12, 9, 12], fov: 34, near: 0.1, far: 200 }}
        gl={{ antialias: !high, toneMapping: high ? NoToneMapping : ACESFilmicToneMapping, powerPreference: "high-performance" }}
        onPointerMissed={() => document.body.style.removeProperty("cursor")}
      >
        {/* R3F v8 does not bridge outer React context into the canvas, so provide it inside. */}
        <OfficeStoreContext.Provider value={store}>
          <PositionsContext.Provider value={positions}>
            <color attach="background" args={[p.paper]} />
            <Driver runId={runId} />
            <DayNightLights />
            <hemisphereLight args={[p.skyLow, p.wood, 0.55]} name="sky-light" />
            <directionalLight
              name="sun-light"
              position={[9, 13, -8]}
              intensity={2.4}
              color={p.coffee}
              castShadow={high}
              shadow-mapSize={[2048, 2048]}
              shadow-bias={-0.0004}
              shadow-normalBias={0.03}
              shadow-camera-left={-12}
              shadow-camera-right={12}
              shadow-camera-top={12}
              shadow-camera-bottom={-12}
              shadow-camera-near={1}
              shadow-camera-far={40}
            />
            <Suspense fallback={null}>
              <Environment files="/assets/hdri/studio.hdr" environmentIntensity={0.6} />
              <SceneBoundary fallback={<StudioScene selectedId={selectedId} onSelect={onSelect} />}>
                <SceneSwitch selectedId={selectedId} onSelect={onSelect} onOpenBoard={onOpenBoard} />
              </SceneBoundary>
            </Suspense>
            {!high && <ContactShadows position={[0, 0.003, 0]} scale={[ROOM.width, ROOM.depth]} resolution={512} blur={2.4} far={2} opacity={0.35} />}
            <CameraRig focusId={focusId} positions={positions} resetSignal={resetSignal} />
            {high && (
              <EffectComposer multisampling={4}>
                <N8AO aoRadius={0.55} intensity={2.2} distanceFalloff={0.6} quality="medium" halfRes />
                <Bloom mipmapBlur luminanceThreshold={0.85} luminanceSmoothing={0.2} intensity={0.45} />
                <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
              </EffectComposer>
            )}
          </PositionsContext.Provider>
        </OfficeStoreContext.Provider>
      </Canvas>
      <LoadingOverlay />
    </div>
  );
}
