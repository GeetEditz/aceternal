import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import { Image as ImageIcon } from "lucide-react";
import { CanvasTexture, Color, MeshStandardMaterial, SRGBColorSpace, type Group, type Mesh } from "three";
import type { AgentStatus } from "@/types/events";
import { BUBBLE_MS, MOOD_MS, type Bug, type DocDrop, type OfficeAgent } from "../model";
import { useOffice } from "../officeStore";
import {
  AISLE_Z, CHUTE, FLOOR_LABEL, STAIRS, TOWER, floorOfPhase, floorOfRole, floorY, stairFoot, stairPoint, towerDesk, towerProps,
  type TowerProp,
} from "../towerLayout";
import type { Vec2 } from "../layout";
import { Kenney } from "./Kenney";
import { palette2, type PaletteKey } from "./palette2";
import { lookFor } from "./people";
import { PersonFigure, type Overlay, type Pose } from "./PersonFigure";
import { PositionsContext } from "./Person";
import { Box, DeskUnit, FilingCabinets, mat, QualityScanner, TestRunner } from "./Studio2";

/**
 * The Tower (Waterfall): five cut-away floors, one phase each, work flowing
 * down. Handoffs drop documents down the glass chute, bugs crawl out of the
 * Developer's monitor and up the stairs, the Reviewer stamps the verdict, and
 * the active floor glows. Driven only by the office model (events).
 */

const HW = TOWER.width / 2;
const HD = TOWER.depth / 2;
const WALL: PaletteKey[] = ["coffee", "equipment", "desks", "manager", "board"]; // ground floor first
const WALK = 1.35;
const STAND_UP_MS = 950;
const SIT_DOWN_MS = 1250;
const DWELL_MS = 1600;

/** Desk slot of each agent on its floor, in team order. */
function useSeating(agents: OfficeAgent[]): Map<string, { floor: number; index: number; count: number }> {
  return useMemo(() => {
    const perFloor = new Map<number, OfficeAgent[]>();
    for (const a of [...agents].sort((x, y) => x.seat - y.seat)) {
      const f = floorOfRole(a.ref.role);
      perFloor.set(f, [...(perFloor.get(f) ?? []), a]);
    }
    const out = new Map<string, { floor: number; index: number; count: number }>();
    for (const [floor, list] of perFloor) list.forEach((a, index) => out.set(a.ref.id, { floor, index, count: list.length }));
    return out;
  }, [agents]);
}

export function Tower({ selectedId, onSelect }: { selectedId: string | null; onSelect: (id: string) => void }) {
  const agents = useOffice((s) => s.office.agents);
  const phase = useOffice((s) => s.office.phase);
  const list = useMemo(() => Object.values(agents), [agents]);
  const seating = useSeating(list);
  const active = floorOfPhase(phase);
  const busy = (floor: number, prop: TowerProp) =>
    list.some((a) => seating.get(a.ref.id)?.floor === floor && a.spot.kind === "prop" && (a.spot.prop === prop || (prop === "cabinet" && a.spot.prop === "cabinet")));

  return (
    <group>
      {TOWER.floors.map((name, f) => {
        const here = list.filter((a) => seating.get(a.ref.id)?.floor === f && a.presence !== "leaving");
        const desks = Math.max(1, here.length);
        const statusOf = (i: number): AgentStatus | null => here.find((a) => seating.get(a.ref.id)?.index === i)?.status ?? null;
        return (
          <group key={name} position={[0, floorY(f), 0]}>
            <Floor floor={f} active={active === f} />
            {Array.from({ length: Math.min(4, desks) }, (_, i) => {
              const d = towerDesk(i, desks);
              return <DeskUnit key={i} index={f * 4 + i} status={statusOf(i)} position={[d.desk[0], TOWER.slab, d.desk[1]]} rotation={d.facing} />;
            })}
            {towerProps(f).map((p) => {
              const at = { position: [p.at[0], TOWER.slab, p.at[1]] as [number, number, number], rotation: [0, p.rotation, 0] as [number, number, number] };
              if (p.prop === "test_runner") return <TestRunner key={p.prop} at={at} active={busy(f, "test_runner")} />;
              if (p.prop === "scanner") return <QualityScanner key={p.prop} at={at} active={busy(f, "scanner")} />;
              return <FilingCabinets key={p.prop} at={at} />;
            })}
          </group>
        );
      })}
      <Roof />
      <Stairs />
      <Chute />
      <DocDrops />
      <Bugs seating={seating} />
      <Stamp seating={seating} list={list} />
      <Celebration />
      {list.map((a) => {
        const s = seating.get(a.ref.id);
        return s ? <TowerPerson key={a.ref.id} agent={a} floor={s.floor} index={s.index} count={s.count} selected={a.ref.id === selectedId} onSelect={onSelect} /> : null;
      })}
    </group>
  );
}

// --- building -------------------------------------------------------------------------

function signTexture(n: number, label: string, active: boolean): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 96;
  const g = c.getContext("2d")!;
  g.fillStyle = active ? "#111827" : "#374151";
  g.fillRect(0, 0, 512, 96);
  g.fillStyle = active ? "#ffd27a" : "#ffffff";
  g.font = "700 50px Inter, 'Segoe UI', sans-serif";
  g.textBaseline = "middle";
  g.fillText(`${n}  ${label}`, 28, 50);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

function Floor({ floor, active }: { floor: number; active: boolean }) {
  const H = TOWER.floorH;
  const name = TOWER.floors[floor]!;
  const sign = useMemo(() => signTexture(5 - floor, FLOOR_LABEL[name], active), [floor, name, active]);
  useEffect(() => () => sign.dispose(), [sign]);
  const glow = useRef<MeshStandardMaterial>(null);
  useFrame(({ clock }) => {
    if (glow.current) glow.current.emissiveIntensity = active ? 0.55 + Math.sin(clock.elapsedTime * 2.2) * 0.15 : 0;
  });
  return (
    <group>
      {/* slab with a wooden top */}
      <Box size={[TOWER.width, TOWER.slab, TOWER.depth]} at={[0, TOWER.slab / 2, 0]} material={mat("woodDark")} />
      <Box size={[TOWER.width - 0.04, 0.01, TOWER.depth - 0.04]} at={[0, TOWER.slab + 0.005, 0]} material={mat("wood")} cast={false} />
      {/* back wall (phase colour) and left wall */}
      <Box size={[TOWER.width, H - TOWER.slab, 0.14]} at={[0, TOWER.slab + (H - TOWER.slab) / 2, -HD + 0.07]} material={mat(WALL[floor]!)} />
      <Box size={[0.14, H - TOWER.slab, TOWER.depth]} at={[-HW + 0.07, TOWER.slab + (H - TOWER.slab) / 2, 0]} material={mat(WALL[floor]!)} />
      {/* the active floor's light strip */}
      <mesh position={[0, H - 0.12, -HD + 0.16]}>
        <boxGeometry args={[TOWER.width - 0.6, 0.06, 0.04]} />
        <meshStandardMaterial ref={glow} color="#fff7e6" emissive={new Color("#ffd27a")} emissiveIntensity={0} />
      </mesh>
      {/* sign: floor number and phase */}
      <mesh position={[-HW + 2.0, 2.15, -HD + 0.15]}>
        <planeGeometry args={[2.6, 0.49]} />
        <meshBasicMaterial map={sign} toneMapped={false} />
      </mesh>
      {/* handrail along the open front */}
      <Box size={[TOWER.width - 1.6, 0.04, 0.05]} at={[-0.8, TOWER.slab + 0.95, HD - 0.06]} material={mat("metal", { rough: 0.4, metal: 0.5 })} cast={false} />
      {Array.from({ length: 7 }, (_, i) => -HW + 0.9 + i * ((TOWER.width - 1.6) / 6) - 0.1).map((x) => (
        <Box key={x} size={[0.03, 0.95, 0.03]} at={[x, TOWER.slab + 0.475, HD - 0.06]} material={mat("metal", { rough: 0.4, metal: 0.5 })} cast={false} />
      ))}
      <Kenney name="pottedPlant" position={[HW - 2.4, TOWER.slab, HD - 0.6]} />
    </group>
  );
}

function Roof() {
  return <Box size={[TOWER.width, TOWER.slab, TOWER.depth]} at={[0, floorY(TOWER.floors.length) + TOWER.slab / 2, 0]} material={mat("woodDark")} />;
}

function Stairs() {
  const steps = [];
  for (let f = 0; f < TOWER.floors.length - 1; f++) {
    for (let i = 0; i < STAIRS.steps; i++) {
      const t = (i + 0.5) / STAIRS.steps;
      const [x, y, z] = stairPoint(f, t);
      steps.push(<Box key={`${f}-${i}`} size={[STAIRS.width, 0.07, 0.42]} at={[x, y - 0.035, z]} material={mat("wood")} />);
    }
  }
  return <group>{steps}</group>;
}

function Chute() {
  const p = palette2();
  const height = floorY(TOWER.floors.length);
  const glass = useMemo(() => new MeshStandardMaterial({ color: p.skyLow, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.25, depthWrite: false }), [p]);
  return (
    <group position={[CHUTE.x, 0, CHUTE.z]}>
      <mesh position={[0, height / 2, 0]} material={glass}>
        <cylinderGeometry args={[CHUTE.radius, CHUTE.radius, height, 24, 1, true]} />
      </mesh>
      {TOWER.floors.map((_, f) => (
        <mesh key={f} position={[0.45, floorY(f) + TOWER.slab + 0.42, 0]}>
          <boxGeometry args={[0.5, 0.06, 0.4]} />
          <meshStandardMaterial color={p.metalLight} roughness={0.5} />
        </mesh>
      ))}
    </group>
  );
}

// --- handoffs, bugs, the stamp, the party -------------------------------------------------

const DROP_MS = 1700;

function DocDrops() {
  const docs = useOffice((s) => s.office.docs);
  return <group>{docs.map((d) => <DocSheet key={d.key} doc={d} />)}</group>;
}

function DocSheet({ doc }: { doc: DocDrop }) {
  const ref = useRef<Mesh>(null);
  const from = floorOfRole(doc.fromRole);
  const to = doc.toRole === "team" || doc.toRole === "manager" ? null : floorOfRole(doc.toRole);
  useFrame(() => {
    const m = ref.current;
    if (!m) return;
    const age = performance.now() - doc.at;
    if (to == null || to === from || age > DROP_MS + 900) {
      m.visible = false;
      return;
    }
    const t = Math.min(1, age / DROP_MS);
    const y0 = floorY(from) + 1.7;
    const y1 = floorY(to) + TOWER.slab + 0.5;
    // Down the chute it falls (accelerating); up it is blown (pneumatic tube).
    const k = to < from ? t * t : 1 - (1 - t) * (1 - t);
    m.visible = true;
    m.position.set(CHUTE.x + (t >= 1 ? 0.45 : 0), y0 + (y1 - y0) * k, CHUTE.z);
    m.rotation.set(-Math.PI / 2 + Math.sin(age / 90) * 0.4, age / 260, 0);
  });
  return (
    <mesh ref={ref} visible={false}>
      <planeGeometry args={[0.3, 0.4]} />
      <meshStandardMaterial color="#ffffff" roughness={0.8} side={2} />
    </mesh>
  );
}

const BUG_SPEED = 0.55; // m/s

/** The bug's path: out of the Developer's monitor, along the floor, up and down the stairs. */
function bugPath(devDesk: Vec2): [number, number, number][] {
  const f = 2; // implementation floor
  const base = floorY(f) + TOWER.slab + 0.05;
  const foot = stairFoot(f);
  const up = Array.from({ length: 7 }, (_, i) => stairPoint(f, i / 6));
  return [
    [devDesk[0], base + 0.72, devDesk[1] + 0.25],
    [devDesk[0], base, devDesk[1] + 0.6],
    [devDesk[0], base, AISLE_Z],
    [foot[0], base, foot[1]],
    ...up.map(([x, y, z]) => [x, y + 0.05, z] as [number, number, number]),
    ...[...up].reverse().map(([x, y, z]) => [x, y + 0.05, z] as [number, number, number]),
    [foot[0], base, foot[1]],
  ];
}

function pointOnPath(path: [number, number, number][], dist: number): [number, number, number] {
  const seg: number[] = [];
  let total = 0;
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1]!, path[i]!];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    seg.push(l);
    total += l;
  }
  // First lap from the monitor, then keep looping the stairs part.
  let d = dist;
  if (d > total) d = 3 + ((d - total) % Math.max(0.01, total - 3));
  for (let i = 1; i < path.length; i++) {
    const l = seg[i - 1]!;
    if (d <= l) {
      const t = l > 0 ? d / l : 0;
      const [a, b] = [path[i - 1]!, path[i]!];
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    }
    d -= l;
  }
  return path[path.length - 1]!;
}

function Bugs({ seating }: { seating: Map<string, { floor: number; index: number; count: number }> }) {
  const bugs = useOffice((s) => s.office.bugs);
  const agents = useOffice((s) => s.office.agents);
  const dev = Object.values(agents).find((a) => a.ref.role === "developer");
  const slot = dev ? seating.get(dev.ref.id) : undefined;
  const desk = towerDesk(slot?.index ?? 0, slot?.count ?? 1).desk;
  const path = useMemo(() => bugPath(desk), [desk[0], desk[1]]); // eslint-disable-line react-hooks/exhaustive-deps
  // Three bugs at most crawl at once.
  const shown = Object.values(bugs).filter((b) => b.fixedAt == null || performance.now() - b.fixedAt < 1800).slice(-3);
  return <group>{shown.map((b, i) => <BugCritter key={b.id} bug={b} path={path} offset={i * 1.3} />)}</group>;
}

function BugCritter({ bug, path, offset }: { bug: Bug; path: [number, number, number][]; offset: number }) {
  const g = useRef<Group>(null);
  const last = useRef<[number, number, number]>(path[0]!);
  const [burstAt, setBurstAt] = useState<number | null>(null);
  useEffect(() => {
    if (bug.fixedAt != null && bug.fixedAt > -Infinity) setBurstAt(bug.fixedAt);
  }, [bug.fixedAt]);
  useFrame(({ clock }) => {
    const node = g.current;
    if (!node) return;
    const now = performance.now();
    if (bug.fixedAt != null) {
      node.visible = false;
      return;
    }
    const age = bug.at === -Infinity ? 30_000 : now - bug.at;
    const p = pointOnPath(path, (age / 1000) * BUG_SPEED + offset);
    const prev = last.current;
    node.visible = true;
    node.position.set(p[0], p[1] + Math.abs(Math.sin(clock.elapsedTime * 14)) * 0.02, p[2]);
    if (Math.hypot(p[0] - prev[0], p[2] - prev[2]) > 1e-4) node.rotation.y = Math.atan2(p[0] - prev[0], p[2] - prev[2]);
    last.current = p;
  });
  return (
    <>
      <group ref={g}>
        <mesh>
          <sphereGeometry args={[0.07, 12, 10]} />
          <meshStandardMaterial color="#9cff57" emissive="#6cff2a" emissiveIntensity={2.2} toneMapped={false} />
        </mesh>
        {[-1, 1].map((side) => [-0.03, 0.01, 0.05].map((z) => (
          <mesh key={`${side}${z}`} position={[side * 0.07, -0.03, z]} rotation={[0, 0, side * 0.9]}>
            <boxGeometry args={[0.06, 0.008, 0.008]} />
            <meshBasicMaterial color="#2a3b12" />
          </mesh>
        )))}
      </group>
      {burstAt != null && <Confetti at={last.current} start={burstAt} floorDrop={0.05} />}
    </>
  );
}

const CONFETTI_MS = 1700;

/** A burst of coloured paper at a point. */
function Confetti({ at, start, count = 36, spread = 1, floorDrop = 2.0 }: { at: [number, number, number]; start: number; count?: number; spread?: number; floorDrop?: number }) {
  const p = palette2();
  const pieces = useMemo(() => {
    const colours = [p.agentHex.analyst, p.agentHex.architect, p.agentHex.developer, p.agentHex.tester, p.agentHex.reviewer];
    return Array.from({ length: count }, (_, i) => ({
      colour: colours[i % colours.length]!,
      vx: Math.sin(i * 2.4) * 1.1 * spread,
      vy: 1.8 + ((i * 37) % 10) / 10,
      vz: Math.cos(i * 1.7) * 1.1 * spread,
      spin: 4 + (i % 5),
    }));
  }, [p, count, spread]);
  const g = useRef<Group>(null);
  useFrame(() => {
    const node = g.current;
    if (!node) return;
    const t = (performance.now() - start) / 1000;
    node.visible = t >= 0 && t * 1000 < CONFETTI_MS;
    node.children.forEach((c, i) => {
      const q = pieces[i]!;
      // Falls to the floor it was thrown on (about 2 m below), never through it.
      c.position.set(q.vx * t, Math.max(-floorDrop, q.vy * t - 4.2 * t * t), q.vz * t);
      c.rotation.set(t * q.spin, t * q.spin * 0.7, 0);
    });
  });
  return (
    <group ref={g} position={at} visible={false}>
      {pieces.map((q, i) => (
        <mesh key={i}>
          <planeGeometry args={[0.06, 0.035]} />
          <meshBasicMaterial color={q.colour} side={2} toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}

function stampTexture(approve: boolean): CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 128;
  const g = c.getContext("2d")!;
  const col = approve ? "#059669" : "#dc2626";
  g.strokeStyle = col;
  g.lineWidth = 10;
  g.strokeRect(10, 10, 236, 108);
  g.fillStyle = col;
  g.font = "800 44px Inter, 'Segoe UI', sans-serif";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(approve ? "APPROVED" : "CHANGES", 128, 66);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  return t;
}

/** The Reviewer's stamp slams down on the desk and leaves its mark. */
function Stamp({ seating, list }: { seating: Map<string, { floor: number; index: number; count: number }>; list: OfficeAgent[] }) {
  const verdict = useOffice((s) => s.office.verdict);
  const reviewer = list.find((a) => a.ref.role === "reviewer");
  const slot = reviewer ? seating.get(reviewer.ref.id) : undefined;
  const spot = towerDesk(slot?.index ?? 0, slot?.count ?? 1);
  const desk = spot.desk;
  const tex = useMemo(() => (verdict ? stampTexture(verdict.verdict === "approve") : null), [verdict]);
  useEffect(() => () => tex?.dispose(), [tex]);
  const block = useRef<Group>(null);
  const top = floorY(slot?.floor ?? 0) + TOWER.slab + 0.77;
  useFrame(() => {
    const b = block.current;
    if (!b || !verdict) return;
    const age = verdict.at === -Infinity ? 99_999 : performance.now() - verdict.at;
    // lift, slam, lift away
    const y = age < 500 ? 0.5 - (age / 500) * 0.45 : age < 900 ? 0.05 : age < 1500 ? 0.05 + ((age - 900) / 600) * 0.5 : 0.55;
    b.position.y = top + y;
    b.visible = age < 1500;
  });
  if (!verdict || !tex) return null;
  return (
    // In the desk's own frame, on the free strip at the front (between the notepad and the mug).
    <group position={[desk[0], 0, desk[1]]} rotation={[0, spot.facing, 0]}>
     <group position={[-0.1, 0, -0.3]}>
      <group ref={block}>
        <mesh>
          <cylinderGeometry args={[0.13, 0.15, 0.09, 20]} />
          <meshStandardMaterial color={verdict.verdict === "approve" ? "#059669" : "#dc2626"} />
        </mesh>
        <mesh position={[0, 0.12, 0]}>
          <cylinderGeometry args={[0.03, 0.03, 0.18, 10]} />
          <meshStandardMaterial color="#5a3a22" />
        </mesh>
      </group>
      <mesh position={[0, top + 0.004, 0]} rotation={[-Math.PI / 2, 0, 0.12]}>
        <planeGeometry args={[0.36, 0.18]} />
        <meshBasicMaterial map={tex} transparent toneMapped={false} />
      </mesh>
     </group>
    </group>
  );
}

/** The run succeeded: confetti on every floor. */
function Celebration() {
  const outcome = useOffice((s) => s.office.outcome);
  const [at, setAt] = useState<number | null>(null);
  const seen = useRef(outcome);
  useEffect(() => {
    if (outcome === "success" && seen.current !== "success") setAt(performance.now());
    seen.current = outcome;
  }, [outcome]);
  if (at == null) return null;
  return (
    <group>
      {TOWER.floors.map((_, f) => (
        <Confetti key={f} at={[-0.6, floorY(f) + 2.2, 0.6]} start={at + f * 120} count={44} spread={1.6} />
      ))}
    </group>
  );
}

// --- people -------------------------------------------------------------------------------

type SitState = "standing" | "standingUp" | "sittingDown" | "seated";
const SEATED = new Set<Pose>(["sit", "sitTalk", "sitDown"]);

function TowerPerson({ agent, floor, index, count, selected, onSelect }: {
  agent: OfficeAgent;
  floor: number;
  index: number;
  count: number;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const p = palette2();
  const look = useMemo(() => lookFor(agent.ref.id), [agent.ref.id]);
  const signature = p.agent[agent.ref.role];
  const skinTone = [p.skin1, p.skin2, p.skin3][look.skin - 1]!;
  const hairColor = [p.hair1, p.hair2, p.hair3, p.hair4][look.hairColor - 1]!;
  const positions = useContext(PositionsContext);
  const departed = useOffice((s) => s.departed);
  const arrived = useOffice((s) => s.arrived);
  const visited = useOffice((s) => s.visited);
  const root = useRef<Group>(null);

  const desk = towerDesk(index, count);
  const y = floorY(floor) + TOWER.slab;
  // Where this agent should be: the desk, a piece of equipment on this floor, or out of the door.
  const goal = useMemo((): { point: Vec2; seated: boolean; facing: number; errand: boolean } => {
    if (agent.spot.kind === "door") return { point: [-HW - 1.2, AISLE_Z], seated: false, facing: -Math.PI / 2, errand: false };
    if (agent.spot.kind === "prop") {
      const prop = agent.spot.prop;
      const here = towerProps(floor).find((x) => x.prop === prop) ?? (prop === "cabinet" ? towerProps(floor)[0] : undefined);
      if (here) return { point: here.approach, seated: false, facing: Math.PI, errand: true };
    }
    return { point: desk.sit, seated: true, facing: desk.facing, errand: false };
  }, [agent.spot, floor, desk.sit[0], desk.sit[1], desk.facing]); // eslint-disable-line react-hooks/exhaustive-deps

  // Visits and huddles are shown as documents in the chute here: let them end at once.
  useEffect(() => {
    if (agent.spot.kind === "visit" || agent.spot.kind === "huddle") {
      const t = window.setTimeout(() => visited(agent.ref.id), 1200);
      return () => window.clearTimeout(t);
    }
  }, [agent.spot.kind, agent.ref.id, visited]);

  const start: Vec2 = agent.presence === "entering" ? [-HW - 1.2, AISLE_Z] : goal.point;
  const pos = useRef({ x: start[0], z: start[1] });
  const path = useRef<Vec2[]>([]);
  const heading = useRef(goal.facing);
  const sit = useRef<SitState>(goal.seated && agent.presence === "here" ? "seated" : "standing");
  const sitUntil = useRef(0);
  const dwellUntil = useRef(0);
  const errand = useRef(false);
  const statusSince = useRef(performance.now());
  useEffect(() => void (statusSince.current = performance.now()), [agent.status]);

  useEffect(() => {
    const from: Vec2 = [pos.current.x, pos.current.z];
    const d = Math.hypot(from[0] - goal.point[0], from[1] - goal.point[1]);
    errand.current = goal.errand && d > 0.05;
    // Out to the walkway in front of the desks, along it, then in.
    path.current = d < 0.05 ? [] : [[from[0], AISLE_Z], [goal.point[0], AISLE_Z], goal.point];
  }, [goal]);

  const [pose, setPose] = useState<Pose>(sit.current === "seated" ? "sit" : "idle");
  const [overlay, setOverlay] = useState<Overlay>("none");
  const poseRef = useRef(pose);
  const overlayRef = useRef(overlay);
  const apply = (np: Pose, no: Overlay) => {
    if (np !== poseRef.current) setPose((poseRef.current = np));
    if (no !== overlayRef.current) setOverlay((overlayRef.current = no));
  };

  const bubbleAge = agent.bubble ? performance.now() - agent.bubble.at : -1;
  const bubbleMs = agent.bubble?.ms ?? BUBBLE_MS;
  const bubbleVisible = agent.bubble != null && bubbleAge >= 0 && bubbleAge < Math.min(bubbleMs, 6000);
  const [, tick] = useState(0);
  useEffect(() => {
    if (!agent.bubble) return;
    const ms = Math.max(0, agent.bubble.at + Math.min(bubbleMs, 6000) - performance.now());
    const t = window.setTimeout(() => tick((n) => n + 1), ms + 30);
    return () => window.clearTimeout(t);
  }, [agent.bubble, bubbleMs]);

  useFrame((_, delta) => {
    const g = root.current;
    if (!g) return;
    const dt = Math.min(delta, 0.05);
    const now = performance.now();
    const age = now - agent.moodAt;
    const celebrating = agent.mood === "celebrate" && age < MOOD_MS;
    const frustrated = agent.mood === "frustrated" && age < MOOD_MS;

    const wantsToMove = path.current.length > 0 || (celebrating && sit.current === "seated");
    if (wantsToMove && (sit.current === "seated" || sit.current === "sittingDown")) {
      sit.current = "standingUp";
      sitUntil.current = now + STAND_UP_MS;
    }
    if (sit.current === "standingUp" && now >= sitUntil.current) sit.current = "standing";
    if (sit.current === "sittingDown" && now >= sitUntil.current) sit.current = "seated";

    let moving = false;
    const next = path.current[0];
    if (next && sit.current === "standing") {
      const dx = next[0] - pos.current.x;
      const dz = next[1] - pos.current.z;
      const d = Math.hypot(dx, dz);
      const step = WALK * dt;
      if (d <= step) {
        pos.current.x = next[0];
        pos.current.z = next[1];
        path.current.shift();
        if (!path.current.length) {
          if (agent.presence === "leaving") departed(agent.ref.id);
          else if (agent.presence === "entering") arrived(agent.ref.id);
          if (errand.current) {
            errand.current = false;
            dwellUntil.current = now + DWELL_MS;
          }
        }
      } else {
        pos.current.x += (dx / d) * step;
        pos.current.z += (dz / d) * step;
        heading.current = Math.atan2(dx, dz);
      }
      moving = true;
    } else if (!next) {
      let dh = goal.facing - heading.current;
      while (dh > Math.PI) dh -= Math.PI * 2;
      while (dh < -Math.PI) dh += Math.PI * 2;
      heading.current += dh * Math.min(1, 6 * dt);
      if (goal.seated && !celebrating && sit.current === "standing") {
        sit.current = "sittingDown";
        sitUntil.current = now + SIT_DOWN_MS;
      }
    }
    g.position.set(pos.current.x, y, pos.current.z);
    g.rotation.y = heading.current;
    positions?.set(agent.ref.id, g.position);

    const working = agent.status === "thinking" || agent.status === "tool";
    if (sit.current === "standingUp") apply("standUp", "none");
    else if (sit.current === "sittingDown") apply("sitDown", "none");
    else if (moving) apply("walk", "none");
    else if (sit.current === "seated") {
      if (bubbleVisible) apply("sitTalk", "none");
      else if (frustrated) apply("sit", "frustrated");
      else if (working) apply("sit", agent.status === "thinking" && ((now - statusSince.current) / 1000) % 9 < 3.5 ? "thinking" : "typing");
      else apply("sit", "none");
    } else if (celebrating) apply("dance", "none");
    else if (now < dwellUntil.current) apply("interact", "none");
    else apply(bubbleVisible ? "talk" : "idle", "none");
  });

  return (
    <group
      ref={root}
      onClick={(e) => {
        e.stopPropagation();
        onSelect(agent.ref.id);
      }}
      onPointerOver={() => (document.body.style.cursor = "pointer")}
      onPointerOut={() => (document.body.style.cursor = "")}
    >
      <PersonFigure look={look} signature={signature} skinTone={skinTone} hairColor={hairColor} pose={pose} overlay={overlay} timeOffset={agent.seat} />
      {selected && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
          <ringGeometry args={[0.42, 0.47, 48]} />
          <meshBasicMaterial color={signature} transparent opacity={0.85} />
        </mesh>
      )}
      <Html position={[0, SEATED.has(pose) ? 1.62 : 2.02, 0]} zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
        <div className="pointer-events-none flex -translate-x-1/2 -translate-y-full flex-col items-center gap-1 select-none">
          <div className={"w-max max-w-56 rounded-lg border bg-background px-2.5 py-1.5 text-center text-xs leading-snug text-foreground shadow-soft transition-opacity duration-200 " + (bubbleVisible ? "opacity-100" : "opacity-0")}>
            {agent.bubble?.image && <ImageIcon className="mr-1 inline size-3.5 -translate-y-px text-muted-foreground" />}
            {agent.bubble?.text}
          </div>
          <div className="flex w-max items-center gap-1.5 rounded-full border bg-background/90 px-2 py-0.5 text-[11px] font-medium text-foreground">
            <span className="size-1.5 rounded-full" style={{ backgroundColor: `var(--agent-${agent.ref.role})` }} />
            {agent.ref.name}
          </div>
        </div>
      </Html>
    </group>
  );
}

/** Bounds of a floor (or of the whole Tower), for the camera. */
export function towerBounds(floor: number | null): { min: [number, number, number]; max: [number, number, number] } {
  if (floor == null) return { min: [-HW - 0.4, 0, -HD], max: [HW + 0.4, floorY(TOWER.floors.length) + TOWER.slab, HD] };
  return { min: [-HW, floorY(floor), -HD], max: [HW, floorY(floor) + TOWER.floorH, HD] };
}

