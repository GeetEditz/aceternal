import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useFrame } from "@react-three/fiber";
import { CanvasTexture, Color as ThreeColor, MeshBasicMaterial, MeshStandardMaterial, SRGBColorSpace, type Color, type Group, type Points, type Texture } from "three";
import type { AgentStatus } from "@/types/events";
import { DOOR, LOUNGE, PROPS, ROOM, ringRadius, seat, slotCount, type PropSpot } from "../layout";
import { useOffice } from "../officeStore";
import { DESK, DESK_MODEL_Z, item, toLocalX } from "./deskLayout";
import { Kenney } from "./Kenney";
import { Monitor } from "./Monitor";
import { MusicSpeaker, useMusicPlaying } from "./MusicSpeaker";
import { palette2, type PaletteKey } from "./palette2";
import { clockHands, daylight } from "./daylight";
import { ChairsAwayContext, Person } from "./Person";
import { boardWithNotes, codeScreen, poster, sky, woodFloor } from "./textures";

/**
 * Office v2: the Open Studio as a warm, colourful, lived-in office.
 * Same zones and positions as before (the event model and routes depend on
 * them): desk ring + stand-up circle, task board wall, Test Runner, filing
 * cabinets, quality scanner, the Manager's glass office, plus a window band,
 * a coffee corner and a lounge.
 */
const HW = ROOM.width / 2;
const HD = ROOM.depth / 2;
const H = ROOM.wallHeight;
const T = 0.15;

const matCache = new Map<string, MeshStandardMaterial | MeshBasicMaterial>();
export function mat(key: PaletteKey | string, opts: { rough?: number; metal?: number; map?: Texture; emissive?: Color; intensity?: number; basic?: boolean } = {}) {
  const id = `${key}|${opts.rough ?? ""}|${opts.metal ?? ""}|${opts.map?.uuid ?? ""}|${opts.emissive?.getHexString() ?? ""}|${opts.intensity ?? ""}|${opts.basic ?? ""}`;
  const hit = matCache.get(id);
  if (hit) return hit;
  const p = palette2();
  const color = (p as unknown as Record<string, Color>)[key] ?? p.paper;
  const m = opts.basic
    ? new MeshBasicMaterial({ color: opts.map ? undefined : color, map: opts.map, toneMapped: false })
    : new MeshStandardMaterial({
        color: opts.map ? undefined : color,
        map: opts.map,
        roughness: opts.rough ?? 0.85,
        metalness: opts.metal ?? 0,
        emissive: opts.emissive,
        emissiveIntensity: opts.intensity ?? (opts.emissive ? 1 : 0),
      });
  matCache.set(id, m);
  return m;
}

export function Box({ size, at, material, cast = true, children }: { size: [number, number, number]; at: [number, number, number]; material: MeshStandardMaterial | MeshBasicMaterial; cast?: boolean; children?: ReactNode }) {
  return (
    <mesh position={at} material={material} castShadow={cast} receiveShadow>
      <boxGeometry args={size} />
      {children}
    </mesh>
  );
}

export type GroupPlace = { position: [number, number, number]; rotation: [number, number, number] };
const place = (s: PropSpot): GroupPlace => ({ position: [s.at[0], 0, s.at[1]] as [number, number, number], rotation: [0, s.rotation, 0] as [number, number, number] });

// --- room shell -------------------------------------------------------------------

function Room() {
  const floorTex = useMemo(() => woodFloor(), []);
  const skyTex = useMemo(() => sky(), []);
  const doorZ = DOOR.inside[1];
  // Back wall: manager zone | board zone | window band (with low wall under it).
  const segs: { from: number; to: number; color: PaletteKey }[] = [
    { from: -HW, to: -5.0, color: "manager" },
    { from: -5.0, to: 3.2, color: "board" },
  ];
  const winFrom = 3.2;
  const winTo = HW;
  const sill = 1.05;
  const head = 2.2;
  return (
    <group>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[ROOM.width, ROOM.depth]} />
        <meshStandardMaterial map={floorTex} roughness={0.7} />
      </mesh>
      {segs.map((s) => (
        <Box key={s.color} size={[s.to - s.from, H, T]} at={[(s.from + s.to) / 2, H / 2, -HD - T / 2]} material={mat(s.color)} />
      ))}
      {/* window band: wall below and above, mullions, sky behind */}
      <Box size={[winTo - winFrom, sill, T]} at={[(winFrom + winTo) / 2, sill / 2, -HD - T / 2]} material={mat("desks")} />
      <Box size={[winTo - winFrom, H - head, T]} at={[(winFrom + winTo) / 2, (H + head) / 2, -HD - T / 2]} material={mat("desks")} />
      {Array.from({ length: 5 }, (_, i) => winFrom + (i * (winTo - winFrom)) / 4).map((x) => (
        <Box key={x} size={[0.06, head - sill, 0.1]} at={[x, (sill + head) / 2, -HD - 0.02]} material={mat("metal", { rough: 0.4, metal: 0.4 })} />
      ))}
      <WindowSky map={skyTex} at={[(winFrom + winTo) / 2, (sill + head) / 2, -HD - 1.2]} size={[winTo - winFrom + 2, head - sill + 1.2]} />
      {/* left wall: equipment zone (lavender), coffee corner (apricot) with the door */}
      <Box size={[T, H, doorZ - 0.8 - -HD]} at={[-HW - T / 2, H / 2, (-HD + doorZ - 0.8) / 2]} material={mat("equipment")} />
      <Box size={[T, H, HD - (doorZ + 0.8)]} at={[-HW - T / 2, H / 2, (doorZ + 0.8 + HD) / 2]} material={mat("coffee")} />
      <Box size={[T, H - 2.1, 1.6]} at={[-HW - T / 2, (H + 2.1) / 2, doorZ]} material={mat("coffee")} />
      {/* skirting */}
      <Box size={[ROOM.width, 0.08, 0.03]} at={[0, 0.04, -HD + 0.015]} material={mat("woodDark")} cast={false} />
      <Box size={[0.03, 0.08, ROOM.depth]} at={[-HW + 0.015, 0.04, 0]} material={mat("woodDark")} cast={false} />
    </group>
  );
}

/** The sky behind the windows: darkens to a starry night between sprints. */
function WindowSky({ map, at, size }: { map: Texture; at: [number, number, number]; size: [number, number] }) {
  const clock = useOffice((s) => s.office.clock);
  const mat = useRef<MeshBasicMaterial>(null);
  const stars = useRef<Points>(null);
  const night = useMemo(() => new ThreeColor("#1b2a4a"), []);
  const white = useMemo(() => new ThreeColor("#ffffff"), []);
  const starPositions = useMemo(() => {
    const out = new Float32Array(60 * 3);
    for (let i = 0; i < 60; i++) {
      // deterministic scatter (no Math.random: same sky every load)
      out[i * 3] = ((Math.sin(i * 12.9898) * 43758.5453) % 1) * size[0] * 0.5;
      out[i * 3 + 1] = (((Math.sin(i * 78.233) * 12345.678) % 1) * 0.5 + 0.1) * size[1];
      out[i * 3 + 2] = 0.02;
    }
    return out;
  }, [size]);
  useFrame(() => {
    const d = daylight(clock, performance.now());
    mat.current?.color.copy(night).lerp(white, d);
    if (stars.current) {
      const m = stars.current.material as { opacity: number };
      m.opacity = Math.max(0, 1 - d * 1.6);
      stars.current.visible = m.opacity > 0.01;
    }
  });
  return (
    <group position={at}>
      <mesh>
        <planeGeometry args={size} />
        <meshBasicMaterial ref={mat} map={map} toneMapped={false} />
      </mesh>
      <points ref={stars} visible={false}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[starPositions, 3]} />
        </bufferGeometry>
        <pointsMaterial size={0.035} color="#ffffff" transparent opacity={0} sizeAttenuation toneMapped={false} />
      </points>
    </group>
  );
}

/** The sprint clock on the board wall: label + hands (a lap a minute while a sprint runs; real time when idle). */
function SprintClock() {
  const p = palette2();
  const clock = useOffice((s) => s.office.clock);
  const minute = useRef<Group>(null);
  const hour = useRef<Group>(null);
  const [label, setLabel] = useState("");
  const text = clock ? `${clock.label}${clock.ended ? " · done" : ""}` : "";
  useEffect(() => setLabel(text), [text]);
  const tex = useMemo(() => {
    const c = document.createElement("canvas");
    c.width = 256;
    c.height = 64;
    const g = c.getContext("2d")!;
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, 256, 64);
    g.fillStyle = "#222222";
    g.font = "600 30px Inter, 'Segoe UI', sans-serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(label || "Studio", 128, 34);
    const t = new CanvasTexture(c);
    t.colorSpace = SRGBColorSpace;
    return t;
  }, [label, p]);
  useEffect(() => () => tex.dispose(), [tex]);
  useFrame(() => {
    const h = clockHands(clock, performance.now(), new Date());
    if (minute.current) minute.current.rotation.z = -h.minute;
    if (hour.current) hour.current.rotation.z = -h.hour;
  });
  const R = 0.24;
  return (
    <group position={[2.45, 1.86, -HD + 0.035]}>
      <mesh>
        <circleGeometry args={[R, 48]} />
        <meshStandardMaterial color="#fbfbf8" roughness={0.6} />
      </mesh>
      <mesh position={[0, 0, -0.005]}>
        <torusGeometry args={[R, 0.02, 10, 48]} />
        <meshStandardMaterial color={p.woodDark} roughness={0.5} />
      </mesh>
      {Array.from({ length: 12 }, (_, i) => (
        <mesh key={i} position={[Math.sin((i / 12) * Math.PI * 2) * (R - 0.035), Math.cos((i / 12) * Math.PI * 2) * (R - 0.035), 0.004]}
              rotation={[0, 0, -(i / 12) * Math.PI * 2]}>
          <planeGeometry args={[i % 3 === 0 ? 0.014 : 0.008, i % 3 === 0 ? 0.04 : 0.025]} />
          <meshBasicMaterial color="#333333" />
        </mesh>
      ))}
      <group ref={hour} position={[0, 0, 0.008]}>
        <mesh position={[0, 0.06, 0]}>
          <planeGeometry args={[0.018, 0.12]} />
          <meshBasicMaterial color="#222222" />
        </mesh>
      </group>
      <group ref={minute} position={[0, 0, 0.01]}>
        <mesh position={[0, 0.085, 0]}>
          <planeGeometry args={[0.011, 0.17]} />
          <meshBasicMaterial color={p.agentHex.reviewer} />
        </mesh>
      </group>
      <mesh position={[0, -R - 0.11, 0]}>
        <planeGeometry args={[0.5, 0.125]} />
        <meshBasicMaterial map={tex} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** The Preview station: a kiosk that lights up while a preview runs; click it to open the preview. */
function PreviewStation() {
  const p = palette2();
  const previews = useOffice((s) => s.office.previews);
  const url = Object.values(previews)[0] ?? null;
  const screen = useRef<MeshBasicMaterial>(null);
  useFrame(({ clock }) => {
    if (screen.current) screen.current.color.set(url ? (Math.sin(clock.elapsedTime * 3) > -0.6 ? p.status.done : p.status.thinking) : p.metal);
  });
  return (
    <group
      position={[HW - 0.9, 0, 0.6]}
      rotation={[0, -Math.PI / 2, 0]}
      onClick={(e) => {
        if (!url) return;
        e.stopPropagation();
        window.open(url, "_blank", "noopener");
      }}
      onPointerOver={() => url && (document.body.style.cursor = "pointer")}
      onPointerOut={() => (document.body.style.cursor = "")}
    >
      <Box size={[0.5, 1.0, 0.36]} at={[0, 0.5, 0]} material={mat("metalLight", { rough: 0.4, metal: 0.3 })} />
      <Box size={[0.9, 0.58, 0.07]} at={[0, 1.38, 0.02]} material={mat("metal", { rough: 0.35, metal: 0.4 })} />
      <mesh position={[0, 1.38, 0.06]}>
        <planeGeometry args={[0.8, 0.48]} />
        <meshBasicMaterial ref={screen} color={p.metal} toneMapped={false} />
      </mesh>
      {url && (
        <mesh position={[0, 1.38, 0.065]}>
          <circleGeometry args={[0.1, 3]} />
          <meshBasicMaterial color="#ffffff" toneMapped={false} />
        </mesh>
      )}
    </group>
  );
}

// --- desks ---------------------------------------------------------------------------

function Workstation({ index, slots, status }: { index: number; slots: number; status: AgentStatus | null }) {
  const s = seat(index, slots);
  return <DeskUnit index={index} status={status} position={[s.desk[0], 0, s.desk[1]]} rotation={s.facing} />;
}

/** One standard workstation (desk, chair, monitor with code, lamp showing status), wherever it stands. */
export function DeskUnit({ index, status, position, rotation, chair = true }: {
  index: number;
  status: AgentStatus | null;
  position: [number, number, number];
  rotation: number;
  chair?: boolean;
}) {
  const p = palette2();
  const lit = status && status !== "idle" ? p.status[status] : null;
  const screen = useMemo(() => codeScreen(index), [index]);
  const at = (name: string, y: number = DESK.top): [number, number, number] => {
    const it = item(name);
    return [toLocalX(it.x), y, it.z];
  };
  const lamp = item("lamp");
  // Desk local space: -z is the person's side, +z faces the stand-up circle.
  // Every desk uses the same standard layout (deskLayout.ts, overlap-tested).
  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <Kenney name="desk" position={[0, 0, DESK_MODEL_Z]} rotation={Math.PI} />
      {chair && <DeskChair index={index} />}
      <Monitor position={at("monitor")} rotation={Math.PI} code={screen} status={status} />
      <Kenney name="computerKeyboard" position={at("keyboard")} rotation={Math.PI} />
      <Kenney name="computerMouse" position={at("mouse")} rotation={Math.PI} />
      <Kenney name="lampSquareTable" position={at("lamp")} glow={lit ? { material: "lamp", color: lit } : undefined} />
      {/* Always present (intensity 0 when idle): changing the number of lights recompiles every shader. */}
      <pointLight position={[toLocalX(lamp.x), DESK.top + 0.45, lamp.z - 0.1]} color={lit ?? p.status.idle} intensity={lit ? 0.9 : 0} distance={1.6} decay={2} />
      <mesh position={[toLocalX(item("mug").x), DESK.top + 0.05, item("mug").z]} castShadow>
        <cylinderGeometry args={[0.045, 0.04, 0.1, 16]} />
        <meshStandardMaterial color={[p.fabricWarm, p.rug2, p.rug, p.fabric][index % 4]} roughness={0.5} />
      </mesh>
      <Box
        size={[item("notepad").w, 0.02, item("notepad").d]}
        at={at("notepad", DESK.top + 0.01)}
        material={mat(["rug", "rug2", "fabricWarm", "board"][index % 4]!)}
      />
    </group>
  );
}

/** The desk's chair; hidden while its owner has rolled it over to a teammate. */
function DeskChair({ index }: { index: number }) {
  const p = palette2();
  const away = useContext(ChairsAwayContext);
  const g = useRef<Group>(null);
  useFrame(() => {
    if (g.current) g.current.visible = !away?.has(index);
  });
  return (
    <group ref={g}>
      <Kenney name="chairDesk" position={[0, 0, -0.8]} colors={{ carpet: p.fabric }} />
    </group>
  );
}

// --- zones ---------------------------------------------------------------------------

/** Task board wall: the project's tasks (or a sprint backlog) as sticky notes. Click to open the board. */
function TaskBoard({ onOpen }: { onOpen?: () => void }) {
  const p = palette2();
  const board = useOffice((st) => st.office.board);
  const key = JSON.stringify(Object.values(board).map((n) => [n.id, n.title, n.column, n.role, n.order]));
  const tex = useMemo(() => {
    const notes = Object.values(board)
      .sort((a, b) => a.order - b.order)
      .map((n) => ({ title: n.title, column: n.column, stripe: n.role ? p.agentHex[n.role] : null }));
    return boardWithNotes(notes);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => () => tex.dispose(), [tex]);
  const s = PROPS.board;
  return (
    <group
      {...place(s)}
      onClick={(e) => {
        if (!onOpen) return;
        e.stopPropagation();
        onOpen();
      }}
      onPointerOver={() => onOpen && (document.body.style.cursor = "pointer")}
      onPointerOut={() => (document.body.style.cursor = "")}
    >
      <Box size={[5.2, 1.7, 0.06]} at={[0, 1.45, 0.03]} material={mat("metalLight", { rough: 0.4, metal: 0.2 })} />
      <mesh position={[0, 1.45, 0.065]}>
        <planeGeometry args={[5.0, 1.56]} />
        <meshStandardMaterial map={tex} roughness={0.35} polygonOffset polygonOffsetFactor={-1} />
      </mesh>
      <Box size={[5.0, 0.04, 0.12]} at={[0, 0.6, 0.08]} material={mat("metalLight")} />
    </group>
  );
}

export function FilingCabinets({ at }: { at?: GroupPlace } = {}) {
  const s = PROPS.cabinet;
  return (
    <group {...(at ?? place(s))}>
      {[-0.9, 0, 0.9].map((x) => (
        <Kenney key={x} name="kitchenCabinet" position={[x, 0, 0]} />
      ))}
      <Kenney name="books" position={[-0.7, 0.9, 0]} />
      <Kenney name="plantSmall2" position={[0.75, 0.9, 0]} />
      <Kenney name="radio" position={[0.1, 0.9, 0]} />
    </group>
  );
}

export function TestRunner({ active, at }: { active: boolean; at?: GroupPlace }) {
  const p = palette2();
  const s = PROPS.test_runner;
  return (
    <group {...(at ?? place(s))}>
      <Box size={[1.1, 1.4, 0.75]} at={[0, 0.7, 0]} material={mat("metal", { rough: 0.45, metal: 0.4 })} />
      <mesh position={[0, 1.0, 0.38]}>
        <planeGeometry args={[0.7, 0.4]} />
        <meshBasicMaterial color={active ? p.status.done : p.metalLight} toneMapped={false} />
      </mesh>
      {[-0.3, 0, 0.3].map((x, i) => (
        <mesh key={x} position={[x, 0.55, 0.38]}>
          <circleGeometry args={[0.05, 16]} />
          <meshBasicMaterial color={active ? [p.status.done, p.status.tool, p.status.blocked][i] : p.metalLight} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

export function QualityScanner({ active, at }: { active: boolean; at?: GroupPlace }) {
  const p = palette2();
  const s = PROPS.scanner;
  return (
    <group {...(at ?? place(s))}>
      {[-0.55, 0.55].map((x) => (
        <Box key={x} size={[0.14, 1.9, 0.5]} at={[x, 0.95, 0]} material={mat("metalLight", { rough: 0.4, metal: 0.3 })} />
      ))}
      <Box size={[1.24, 0.16, 0.5]} at={[0, 1.95, 0]} material={mat("metalLight", { rough: 0.4, metal: 0.3 })} />
      <mesh position={[0, 1.85, 0.26]}>
        <planeGeometry args={[0.95, 0.04]} />
        <meshBasicMaterial color={active ? p.status.thinking : p.metal} toneMapped={false} />
      </mesh>
    </group>
  );
}

function ManagerOffice() {
  const p = palette2();
  const s = PROPS.manager;
  const size = 3.2;
  const h = 2.3;
  const glass = useMemo(() => new MeshStandardMaterial({ color: p.skyLow, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.22, depthWrite: false }), [p]);
  return (
    <group {...place(s)}>
      <Kenney name="rugRectangle" position={[0, 0, -0.2]} scale={1.3} colors={{ carpet: p.manager, carpetDarker: p.fabric }} />
      <Box size={[0.05, h, size]} at={[size / 2, h / 2, 0]} material={glass} cast={false} />
      <Box size={[size / 2 - 0.5, h, 0.05]} at={[-(size / 4 + 0.25), h / 2, size / 2]} material={glass} cast={false} />
      <Box size={[size / 2 - 0.5, h, 0.05]} at={[size / 4 + 0.25, h / 2, size / 2]} material={glass} cast={false} />
      {[[size / 2, size / 2], [size / 2, -size / 2], [-size / 2, size / 2], [-0.5, size / 2], [0.5, size / 2]].map(([x, z]) => (
        <Box key={`${x},${z}`} size={[0.06, h, 0.06]} at={[x!, h / 2, z!]} material={mat("metal", { rough: 0.4, metal: 0.4 })} />
      ))}
      <Kenney name="desk" position={[0, 0, -0.6]} />
      <Kenney name="chairDesk" position={[0, 0, -1.25]} colors={{ carpet: p.fabricWarm }} />
      <Kenney name="laptop" position={[0, 0.76, -0.6]} />
      <Kenney name="pottedPlant" position={[1.2, 0, -1.2]} />
      <Kenney name="bookcaseOpen" position={[-1.2, 0, -1.35]} />
    </group>
  );
}

function CoffeeCorner() {
  const p = palette2();
  // Starts past the door's edge and runs towards the front of the room
  // (rotation -90 deg: local +x is world +z), so the doorway stays clear.
  const z0 = DOOR.inside[1] + 1.05;
  return (
    <group>
      <group position={[-HW + 0.3, 0, z0]} rotation={[0, -Math.PI / 2, 0]}>
        <Kenney name="kitchenCabinet" position={[0, 0, 0]} />
        <Kenney name="kitchenCoffeeMachine" position={[0, 0.9, 0.05]} />
        <Kenney name="kitchenCabinetUpper" position={[0, 1.55, 0.1]} />
        <Kenney name="stoolBar" position={[-0.05, 0, 0.75]} colors={{ carpet: p.fabricWarm }} />
      </group>
      <Kenney name="rugDoormat" position={[DOOR.inside[0] - 0.5, 0.004, DOOR.inside[1]]} rotation={Math.PI / 2} colors={{ carpet: p.fabricWarm, carpetDarker: p.woodDark }} shadows={false} />
    </group>
  );
}

/** Lounge: a two-seat sofa facing the room (agents rest here), side table, plants. */
function Lounge() {
  const p = palette2();
  const [sx, sz] = LOUNGE.sofa.at;
  return (
    <group>
      <Kenney name="rugRectangle" position={[sx, 0.004, sz - 0.9]} scale={1.3} colors={{ carpet: p.lounge, carpetDarker: p.rug2 }} shadows={false} />
      <Kenney name="loungeSofa" position={[sx, 0, sz]} rotation={LOUNGE.sofa.rotation} colors={{ carpet: p.rug2 }} />
      <Kenney name="sideTable" position={[sx + 1.45, 0, sz - 0.05]} rotation={Math.PI} />
      <Kenney name="plantSmall1" position={[sx + 1.45, 0.76, sz - 0.05]} />
      <Kenney name="pottedPlant" position={[sx - 1.5, 0, sz + 0.05]} />
    </group>
  );
}

function Decor() {
  const playing = useMusicPlaying();
  const posters = useMemo(() => [poster(0), poster(1), poster(2)], []);
  return (
    <group>
      {/* posters on the lavender equipment wall */}
      {[-3.0, -1.6, 4.0].map((z, i) => (
        <group key={z} position={[-HW + 0.02, 1.7, z]} rotation={[0, Math.PI / 2, 0]}>
          <Box size={[0.7, 0.92, 0.03]} at={[0, 0, 0]} material={mat("woodDark")} cast={false} />
          <mesh position={[0, 0, 0.02]}>
            <planeGeometry args={[0.62, 0.84]} />
            <meshStandardMaterial map={posters[i % posters.length]} roughness={0.8} />
          </mesh>
        </group>
      ))}
      <Kenney name="pottedPlant" position={[3.0, 0, -HD + 0.4]} />
      <Kenney name="pottedPlant" position={[-4.6, 0, -HD + 0.4]} />
      <Kenney name="pottedPlant" position={[-HW + 0.4, 0, -3.9]} />
      <Kenney name="bookcaseOpen" position={[-HW + 0.3, 0, 1.4]} rotation={Math.PI / 2} />
      <Kenney name="coatRackStanding" position={[-HW + 0.4, 0, DOOR.inside[1] - 1.1]} />
      <Kenney name="trashcan" position={[2.6, 0, -HD + 0.35]} scale={0.6} />
      {/* A pair of speakers: they dance while Spotify plays on this PC. */}
      <MusicSpeaker position={[HW - 0.35, 0, -HD + 0.35]} rotation={-Math.PI / 4} playing={playing} seed={0} />
      <MusicSpeaker position={[LOUNGE.sofa.at[0] - 2.05, 0, LOUNGE.sofa.at[1] + 0.05]} rotation={Math.PI} playing={playing} seed={3} />
    </group>
  );
}

// --- scene ---------------------------------------------------------------------------

export function Studio2({
  selectedId,
  onSelect,
  onOpenBoard,
}: {
  selectedId: string | null;
  onSelect: (id: string) => void;
  onOpenBoard?: () => void;
}) {
  const p = palette2();
  const agents = useOffice((s) => s.office.agents);
  const list = useMemo(() => Object.values(agents), [agents]);
  const slots = slotCount(list.length);
  const statusBySeat = useMemo(() => {
    const map = new Map<number, AgentStatus>();
    for (const a of list) if (a.presence !== "leaving") map.set(a.seat, a.status);
    return map;
  }, [list]);
  const busyAt = (prop: "test_runner" | "scanner") => list.some((a) => a.spot.kind === "prop" && a.spot.prop === prop);
  const r = ringRadius(slots);
  const [chairsAway] = useState(() => new Set<number>());

  return (
    <ChairsAwayContext.Provider value={chairsAway}>
    <group>
      <Room />
      <SprintClock />
      <PreviewStation />
      {/* stand-up circle: a round rug in the middle of the ring */}
      <Kenney name="rugRound" position={[0, 0.005, 0]} scale={Math.min(1.7, (r - 1.4) / 0.92)} colors={{ carpet: p.rug, carpetDarker: p.rug2 }} shadows={false} />
      {Array.from({ length: slots }, (_, i) => (
        <Workstation key={`${slots}-${i}`} index={i} slots={slots} status={statusBySeat.get(i) ?? null} />
      ))}
      <TaskBoard onOpen={onOpenBoard} />
      <FilingCabinets />
      <TestRunner active={busyAt("test_runner")} />
      <QualityScanner active={busyAt("scanner")} />
      <ManagerOffice />
      <CoffeeCorner />
      <Lounge />
      <Decor />
      {list.map((a) => (
        <Person key={a.ref.id} agent={a} slots={slots} selected={a.ref.id === selectedId} onSelect={onSelect} />
      ))}
    </group>
    </ChairsAwayContext.Provider>
  );
}
