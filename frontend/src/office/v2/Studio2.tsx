import { useMemo, type ReactNode } from "react";
import { MeshBasicMaterial, MeshStandardMaterial, type Color, type Texture } from "three";
import type { AgentStatus } from "@/types/events";
import { DOOR, PROPS, ROOM, ringRadius, seat, slotCount, type PropSpot } from "../layout";
import { useOffice } from "../officeStore";
import { Kenney } from "./Kenney";
import { palette2, type PaletteKey } from "./palette2";
import { Person } from "./Person";
import { codeScreen, poster, sky, whiteboard, woodFloor } from "./textures";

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
function mat(key: PaletteKey | string, opts: { rough?: number; metal?: number; map?: Texture; emissive?: Color; intensity?: number; basic?: boolean } = {}) {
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

function Box({ size, at, material, cast = true, children }: { size: [number, number, number]; at: [number, number, number]; material: MeshStandardMaterial | MeshBasicMaterial; cast?: boolean; children?: ReactNode }) {
  return (
    <mesh position={at} material={material} castShadow={cast} receiveShadow>
      <boxGeometry args={size} />
      {children}
    </mesh>
  );
}

const place = (s: PropSpot) => ({ position: [s.at[0], 0, s.at[1]] as [number, number, number], rotation: [0, s.rotation, 0] as [number, number, number] });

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
      <mesh position={[(winFrom + winTo) / 2, (sill + head) / 2, -HD - 1.2]}>
        <planeGeometry args={[winTo - winFrom + 2, head - sill + 1.2]} />
        <meshBasicMaterial map={skyTex} toneMapped={false} />
      </mesh>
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

// --- desks ---------------------------------------------------------------------------

function Workstation({ index, slots, status }: { index: number; slots: number; status: AgentStatus | null }) {
  const p = palette2();
  const s = seat(index, slots);
  const lit = status && status !== "idle" ? p.status[status] : null;
  const screen = useMemo(() => codeScreen(index), [index]);
  // Desk local space: -z is the person's side, +z faces the stand-up circle.
  return (
    <group position={[s.desk[0], 0, s.desk[1]]} rotation={[0, s.facing, 0]}>
      <Kenney name="desk" rotation={Math.PI} />
      <Kenney name="chairDesk" position={[0, 0, -0.8]} colors={{ carpet: p.fabric }} />
      {/* monitor with code; its bezel glows in the status colour */}
      <group position={[0.05, 0.76, 0.22]}>
        <Kenney name="computerScreen" rotation={Math.PI} />
        <mesh position={[0, 0.3, -0.06]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[0.68, 0.42]} />
          <meshBasicMaterial map={screen} toneMapped={false} />
        </mesh>
        {lit && (
          <mesh position={[0, 0.3, -0.055]} rotation={[0, Math.PI, 0]}>
            <planeGeometry args={[0.74, 0.48]} />
            <meshBasicMaterial color={lit} transparent opacity={0.35} toneMapped={false} />
          </mesh>
        )}
      </group>
      <Kenney name="computerKeyboard" position={[0.05, 0.76, -0.15]} rotation={Math.PI} />
      <Kenney name="computerMouse" position={[0.42, 0.76, -0.15]} rotation={Math.PI} />
      <Kenney name="lampSquareTable" position={[-0.55, 0.76, 0.2]} glow={lit ? { material: "lamp", color: lit } : undefined} />
      {lit && <pointLight position={[-0.55, 1.25, 0.1]} color={lit} intensity={0.9} distance={1.6} decay={2} />}
      {/* a mug and a notebook in the agent's world */}
      <mesh position={[0.6, 0.81, 0.05]} castShadow>
        <cylinderGeometry args={[0.045, 0.04, 0.1, 16]} />
        <meshStandardMaterial color={[p.fabricWarm, p.rug2, p.rug, p.fabric][index % 4]} roughness={0.5} />
      </mesh>
      <Box size={[0.22, 0.02, 0.3]} at={[-0.3, 0.77, -0.05]} material={mat(["rug", "rug2", "fabricWarm", "board"][index % 4]!)} />
    </group>
  );
}

// --- zones ---------------------------------------------------------------------------

function TaskBoard() {
  const tex = useMemo(() => whiteboard(), []);
  const s = PROPS.board;
  return (
    <group {...place(s)}>
      <Box size={[5.2, 1.7, 0.06]} at={[0, 1.45, 0.03]} material={mat("metalLight", { rough: 0.4, metal: 0.2 })} />
      <mesh position={[0, 1.45, 0.065]}>
        <planeGeometry args={[5.0, 1.55]} />
        <meshStandardMaterial map={tex} roughness={0.35} />
      </mesh>
      <Box size={[5.0, 0.04, 0.12]} at={[0, 0.6, 0.08]} material={mat("metalLight")} />
    </group>
  );
}

function FilingCabinets() {
  const s = PROPS.cabinet;
  return (
    <group {...place(s)}>
      {[-0.9, 0, 0.9].map((x) => (
        <Kenney key={x} name="kitchenCabinet" position={[x, 0, 0]} />
      ))}
      <Kenney name="books" position={[-0.7, 0.9, 0]} />
      <Kenney name="plantSmall2" position={[0.75, 0.9, 0]} />
      <Kenney name="radio" position={[0.1, 0.9, 0]} />
    </group>
  );
}

function TestRunner({ active }: { active: boolean }) {
  const p = palette2();
  const s = PROPS.test_runner;
  return (
    <group {...place(s)}>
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

function QualityScanner({ active }: { active: boolean }) {
  const p = palette2();
  const s = PROPS.scanner;
  return (
    <group {...place(s)}>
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
  const z0 = DOOR.inside[1] + 1.25;
  return (
    <group position={[-HW + 0.3, 0, z0]} rotation={[0, Math.PI / 2, 0]}>
      <Kenney name="kitchenCabinet" position={[0, 0, 0]} />
      <Kenney name="kitchenCabinet" position={[0.86, 0, 0]} />
      <Kenney name="kitchenCoffeeMachine" position={[0.15, 0.9, 0.05]} />
      <Kenney name="kitchenFridgeSmall" position={[1.72, 0, 0]} />
      <Kenney name="kitchenCabinetUpper" position={[0.43, 1.55, 0.1]} />
      <Kenney name="rugRound" position={[0.6, 0, 1.2]} scale={1.1} colors={{ carpet: p.rug, carpetDarker: p.fabricWarm }} />
      <Kenney name="stoolBar" position={[0.2, 0, 1.0]} colors={{ carpet: p.fabricWarm }} />
      <Kenney name="stoolBar" position={[1.0, 0, 1.0]} colors={{ carpet: p.fabricWarm }} />
    </group>
  );
}

function Lounge() {
  const p = palette2();
  return (
    <group position={[HW - 1.8, 0, HD - 1.7]}>
      <Kenney name="rugRectangle" position={[-0.2, 0, -0.2]} scale={1.4} colors={{ carpet: p.lounge, carpetDarker: p.rug2 }} />
      <Kenney name="loungeSofaCorner" position={[0.6, 0, 0.6]} rotation={Math.PI} colors={{ carpet: p.rug2 }} />
      <Kenney name="tableCoffee" position={[-0.4, 0, -0.3]} />
      <Kenney name="plantSmall1" position={[-0.4, 0.46, -0.3]} />
      <Kenney name="pottedPlant" position={[1.3, 0, -1.2]} />
      <Kenney name="loungeChair" position={[-1.4, 0, -0.2]} rotation={Math.PI / 2} colors={{ carpet: p.fabricWarm }} />
    </group>
  );
}

function Decor() {
  const p = palette2();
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
      <Kenney name="speaker" position={[HW - 0.3, 0, -HD + 0.3]} colors={{ wood: p.woodDark }} />
    </group>
  );
}

// --- scene ---------------------------------------------------------------------------

export function Studio2({ selectedId, onSelect }: { selectedId: string | null; onSelect: (id: string) => void }) {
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

  return (
    <group>
      <Room />
      {/* stand-up circle: a round rug in the middle of the ring */}
      <Kenney name="rugRound" position={[0, 0.005, 0]} scale={Math.min(1.7, (r - 1.4) / 0.92)} colors={{ carpet: p.rug, carpetDarker: p.rug2 }} shadows={false} />
      {Array.from({ length: slots }, (_, i) => (
        <Workstation key={`${slots}-${i}`} index={i} slots={slots} status={statusBySeat.get(i) ?? null} />
      ))}
      <TaskBoard />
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
  );
}
