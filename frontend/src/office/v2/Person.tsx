import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Html } from "@react-three/drei";
import { Image as ImageIcon } from "lucide-react";
import { useFrame } from "@react-three/fiber";
import { Vector3, type Group } from "three";
import { BUBBLE_MS, MOOD_MS, type OfficeAgent } from "../model";
import { COFFEE, DOOR, huddleSpot, LOUNGE, PROPS, route, seat, visitSpot, type Vec2 } from "../layout";
import { useOffice } from "../officeStore";
import { Kenney } from "./Kenney";
import { palette2 } from "./palette2";
import { lookFor } from "./people";
import { PersonFigure, type Overlay, type Pose } from "./PersonFigure";

const WALK_SPEED = 1.35; // m/s, a relaxed office pace
const ROLL_SPEED = 1.1; // rolling over on a desk chair
const TURN_RATE = 9;
const DWELL_MS = 1600; // time spent at equipment (the "Interact" clip)
const STAND_UP_MS = 950; // Sitting_Exit
const SIT_DOWN_MS = 1250; // Sitting_Enter
/** With nothing to do for this long, an agent takes a coffee break on the sofa. */
const REST_AFTER_MS = 25_000;
const COFFEE_MS = 3200;
/** How long a desk visit / a huddle lasts once the walker is there. */
const VISIT_MS = 3800;
const HUDDLE_MS = 5200;
/** A visitor waits this long at most for the person to come back to their desk (e.g. from a break). */
const VISIT_WAIT_MS = 10_000;
/** A huddle waits this long at most for everyone to arrive, then breaks up together. */
const HUDDLE_WAIT_MS = 12_000;

/** Where each person currently is, so the camera can fly to them. */
export const PositionsContext = createContext<Map<string, Vector3> | null>(null);
/** Seats whose chair is out rolling with its owner (the desk hides its own chair meanwhile). */
export const ChairsAwayContext = createContext<Set<number> | null>(null);

interface Target {
  point: Vec2;
  facing: number | null;
  seated: boolean;
  errand: boolean;
  prop: string | null;
  /** Ride the desk chair there (Developer / Tester pairing). */
  roll?: boolean;
}

type Rest = "none" | "coffee" | "sofa";

function targetFor(agent: OfficeAgent, slots: number, rest: Rest): Target {
  // Breaks only replace the desk: equipment trips, approvals and leaving win.
  if (agent.spot.kind === "desk" && rest === "coffee") {
    return { point: COFFEE.approach, facing: COFFEE.facing, seated: false, errand: true, prop: "coffee" };
  }
  if (agent.spot.kind === "desk" && rest === "sofa") {
    const s = LOUNGE.seats[agent.seat % LOUNGE.seats.length]!;
    return { point: s.sit, facing: s.facing, seated: true, errand: false, prop: null };
  }
  if (agent.spot.kind === "door") return { point: DOOR.outside, facing: null, seated: false, errand: false, prop: null };
  if (agent.spot.kind === "visit") {
    if (agent.spot.seat < 0) {
      const m = PROPS.manager;
      return { point: m.approach, facing: Math.atan2(m.at[0] - m.approach[0], m.at[1] - m.approach[1]), seated: false, errand: true, prop: "visit" };
    }
    const v = visitSpot(agent.spot.seat, slots);
    if (agent.spot.roll) return { point: v.point, facing: v.facing, seated: true, errand: true, prop: "visit", roll: true };
    return { point: v.point, facing: v.facing, seated: false, errand: true, prop: "visit" };
  }
  if (agent.spot.kind === "huddle") {
    const h = huddleSpot(agent.spot.slot, agent.spot.of);
    return { point: h.point, facing: h.facing, seated: false, errand: true, prop: "huddle" };
  }
  if (agent.spot.kind === "prop") {
    const p = PROPS[agent.spot.prop];
    const facing = Math.atan2(p.at[0] - p.approach[0], p.at[1] - p.approach[1]);
    return { point: p.approach, facing, seated: false, errand: true, prop: agent.spot.prop };
  }
  const s = seat(agent.seat, slots);
  return { point: s.sit, facing: s.facing, seated: true, errand: false, prop: null };
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function useExpiry(deadline: number | null): void {
  const [, tick] = useState(0);
  useEffect(() => {
    if (deadline == null) return;
    const ms = deadline - performance.now();
    if (ms <= 0) return;
    const t = window.setTimeout(() => tick((n) => n + 1), ms + 20);
    return () => window.clearTimeout(t);
  }, [deadline]);
}

type SitState = "standing" | "standingUp" | "sittingDown" | "seated";
/** Poses with the head at seated height (name tag sits lower). */
const SEATED = new Set<Pose>(["sit", "sitTalk", "sitDown"]);

/**
 * A realistic person in the office, driven by the office model: walks around
 * the desk ring, stands up from and sits down on their chair, works at the
 * equipment, talks in speech bubbles, celebrates and despairs.
 */
export function Person({
  agent,
  slots,
  selected,
  onSelect,
}: {
  agent: OfficeAgent;
  slots: number;
  selected: boolean;
  onSelect: (id: string) => void;
}) {
  const p = palette2();
  const look = useMemo(() => lookFor(agent.ref.id), [agent.ref.id]);
  const signature = p.agent[agent.ref.role];
  const skinTone = [p.skin1, p.skin2, p.skin3][look.skin - 1]!;
  const hairColor = [p.hair1, p.hair2, p.hair3, p.hair4][look.hairColor - 1]!;
  const positions = useContext(PositionsContext);
  const chairsAway = useContext(ChairsAwayContext);
  // On the chair, away from the desk (rolling over to pair, or rolling back).
  const onChair = useRef(false);
  const [chairOut, setChairOut] = useState(false);
  const setOnChair = (v: boolean) => {
    onChair.current = v;
    setChairOut(v);
    if (v) chairsAway?.add(agent.seat);
    else chairsAway?.delete(agent.seat);
  };
  useEffect(() => () => void chairsAway?.delete(agent.seat), [chairsAway, agent.seat]);

  const root = useRef<Group>(null);
  const departed = useOffice((s) => s.departed);
  const arrived = useOffice((s) => s.arrived);
  const visited = useOffice((s) => s.visited);
  // Who is in the stand-up circle ("id:slot:of,..."): a string, so it only re-renders on change.
  const huddle = useOffice((s) =>
    Object.values(s.office.agents)
      .flatMap((a) => (a.spot.kind === "huddle" ? [`${a.ref.id}:${a.spot.slot}:${a.spot.of}`] : []))
      .join(","),
  );

  // --- breaks: derived from the event stream (no events for this agent for a while) ---
  const idle = agent.presence === "here" && agent.spot.kind === "desk" && (agent.status === "idle" || agent.status === "done");
  const [idleSince, setIdleSince] = useState(() => performance.now());
  const [rest, setRest] = useState<Rest>("none");
  useEffect(() => {
    setIdleSince(performance.now());
    if (!idle) setRest("none");
  }, [idle, agent.status, agent.bubble]);
  useExpiry(idle && rest === "none" ? idleSince + REST_AFTER_MS : null);
  useEffect(() => {
    if (idle && rest === "none" && performance.now() - idleSince >= REST_AFTER_MS) setRest("coffee");
  });

  const target = useMemo(() => targetFor(agent, slots, rest), [agent, slots, rest]);
  const targetKey = `${target.point[0].toFixed(2)},${target.point[1].toFixed(2)}`;

  const start: Vec2 = agent.presence === "entering" ? DOOR.outside : target.point;
  const pos = useRef({ x: start[0], z: start[1] });
  const path = useRef<Vec2[]>([]);
  const heading = useRef(target.facing ?? 0);
  const goal = useRef<Target>(target);
  const errand = useRef(false);
  const pending = useRef<Target | null>(null);
  const dwellUntil = useRef(0);
  const talkDone = useRef(true);
  const arrivedAt = useRef(0);
  const sit = useRef<SitState>(target.seated && agent.presence === "here" ? "seated" : "standing");
  const sitUntil = useRef(0);
  const statusSince = useRef(performance.now());
  useEffect(() => void (statusSince.current = performance.now()), [agent.status]);

  // Pose is chosen in the frame loop; only changes re-render the figure.
  const [pose, setPose] = useState<Pose>(sit.current === "seated" ? "sit" : "idle");
  const [overlay, setOverlay] = useState<Overlay>("none");
  const poseRef = useRef(pose);
  const overlayRef = useRef(overlay);
  const apply = (nextPose: Pose, nextOverlay: Overlay) => {
    if (nextPose !== poseRef.current) setPose((poseRef.current = nextPose));
    if (nextOverlay !== overlayRef.current) setOverlay((overlayRef.current = nextOverlay));
  };

  const walkTo = (t: Target) => {
    // Seated at the desk and off to pair: take the chair along. Back to the desk: still on it.
    const toDesk = t.seated && t.prop == null && !t.roll;
    if (t.roll && !onChair.current && sit.current === "seated") setOnChair(true);
    else if (onChair.current && !t.roll && !toDesk) setOnChair(false);
    goal.current = t;
    const from: Vec2 = [pos.current.x, pos.current.z];
    const dist = Math.hypot(from[0] - t.point[0], from[1] - t.point[1]);
    errand.current = t.errand && dist >= 0.05;
    if (dist < 0.05) path.current = [];
    else if (agent.presence === "entering" && dist > 1) path.current = [DOOR.inside, ...route(DOOR.inside, t.point, slots)];
    else if (agent.presence === "leaving") path.current = [...route(from, DOOR.inside, slots), DOOR.outside];
    else path.current = dist < 1.2 ? [t.point] : route(from, t.point, slots);
  };

  useEffect(() => {
    const busy = errand.current || performance.now() < dwellUntil.current;
    if (busy && agent.presence === "here") pending.current = target;
    else {
      pending.current = null;
      walkTo(target);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey, agent.presence, slots]);

  // A bubble may be scheduled a moment ahead (a reply once the visitor has walked over).
  const bubbleAge = agent.bubble != null ? performance.now() - agent.bubble.at : -1;
  const bubbleMs = agent.bubble?.ms ?? BUBBLE_MS;
  const bubbleVisible = agent.bubble != null && bubbleAge >= 0 && bubbleAge < bubbleMs;
  useExpiry(agent.bubble && bubbleAge < 0 ? agent.bubble.at : null);
  useExpiry(agent.bubble ? agent.bubble.at + bubbleMs : null);

  useFrame((_, delta) => {
    const g = root.current;
    if (!g) return;
    const dt = Math.min(delta, 0.05);
    const now = performance.now();
    const moodAge = now - agent.moodAt;
    const celebrating = agent.mood === "celebrate" && moodAge < MOOD_MS;
    const frustrated = agent.mood === "frustrated" && moodAge < MOOD_MS;

    // --- chair transitions: stand up before walking, sit down on arrival -----
    const wantsToMove = path.current.length > 0 || (celebrating && sit.current === "seated");
    if (wantsToMove && !onChair.current && (sit.current === "seated" || sit.current === "sittingDown")) {
      sit.current = "standingUp";
      sitUntil.current = now + STAND_UP_MS;
    }
    if (sit.current === "standingUp" && now >= sitUntil.current) sit.current = "standing";
    if (sit.current === "sittingDown" && now >= sitUntil.current) sit.current = "seated";

    // --- walk along the path (only once standing) ------------------------------
    let moving = false;
    const next = path.current[0];
    const rolling = onChair.current && sit.current === "seated";
    if (next && (sit.current === "standing" || rolling)) {
      const dx = next[0] - pos.current.x;
      const dz = next[1] - pos.current.z;
      const d = Math.hypot(dx, dz);
      const step = (rolling ? ROLL_SPEED : WALK_SPEED) * dt;
      if (d <= step) {
        pos.current.x = next[0];
        pos.current.z = next[1];
        path.current.shift();
        if (path.current.length === 0) {
          // Rolled back to the desk: the chair is home again.
          if (onChair.current && goal.current.prop == null && !goal.current.roll) setOnChair(false);
          if (agent.presence === "leaving") departed(agent.ref.id);
          else if (agent.presence === "entering") arrived(agent.ref.id);
          if (errand.current) {
            errand.current = false;
            const talking = goal.current.prop === "visit" || goal.current.prop === "huddle";
            dwellUntil.current = now + (goal.current.prop === "visit" ? VISIT_MS : goal.current.prop === "huddle" ? HUDDLE_MS : DWELL_MS);
            if (talking) {
              talkDone.current = false;
              arrivedAt.current = now;
            }
          }
        }
      } else {
        pos.current.x += (dx / d) * step;
        pos.current.z += (dz / d) * step;
        heading.current = lerpAngle(heading.current, Math.atan2(dx, dz), Math.min(1, TURN_RATE * dt));
      }
      moving = true;
    } else if (!next) {
      // Visiting someone who is away from their desk (a break): wait for them to come back.
      if (!talkDone.current && agent.spot.kind === "visit" && agent.spot.who && now - arrivedAt.current < VISIT_WAIT_MS) {
        const there = positions?.get(agent.spot.who);
        const home = seat(agent.spot.seat, slots).sit;
        if (!there || Math.hypot(there.x - home[0], there.z - home[1]) > 0.5) dwellUntil.current = Math.max(dwellUntil.current, now + 1500);
      }
      // A huddle starts once everyone is in the circle, and breaks up together.
      if (!talkDone.current && agent.spot.kind === "huddle" && now - arrivedAt.current < HUDDLE_WAIT_MS) {
        const missing = huddle.split(",").some((m) => {
          const [id, slot, of] = m.split(":");
          const there = id ? positions?.get(id) : undefined;
          const spot = huddleSpot(Number(slot), Number(of)).point;
          return !there || Math.hypot(there.x - spot[0], there.z - spot[1]) > 0.35;
        });
        if (missing) dwellUntil.current = Math.max(dwellUntil.current, now + HUDDLE_MS);
      }
      // Done talking: the model sends them back to their desk.
      if (!talkDone.current && now >= dwellUntil.current && (goal.current.prop === "visit" || goal.current.prop === "huddle")) {
        talkDone.current = true;
        visited(agent.ref.id);
      }
      if (pending.current && now >= dwellUntil.current) {
        const n = pending.current;
        pending.current = null;
        walkTo(n);
      }
      if (goal.current.facing != null) heading.current = lerpAngle(heading.current, goal.current.facing, Math.min(1, 6 * dt));
      // Coffee done: carry it to the sofa.
      if (rest === "coffee" && goal.current.prop === "coffee" && !errand.current && now >= dwellUntil.current + COFFEE_MS - DWELL_MS) {
        setRest("sofa");
      }
      if (goal.current.seated && !celebrating && sit.current === "standing" && path.current.length === 0) {
        sit.current = "sittingDown";
        sitUntil.current = now + SIT_DOWN_MS;
      }
    }
    g.position.set(pos.current.x, 0, pos.current.z);
    g.rotation.y = heading.current;
    positions?.set(agent.ref.id, g.position);

    // --- choose the pose ---------------------------------------------------------
    const working = agent.status === "thinking" || agent.status === "tool";
    if (sit.current === "standingUp") apply("standUp", "none");
    else if (sit.current === "sittingDown") apply("sitDown", "none");
    else if (moving && rolling) apply(bubbleVisible ? "sitTalk" : "sit", "none");
    else if (moving) apply("walk", "none");
    else if (sit.current === "seated") {
      if (bubbleVisible) apply("sitTalk", "none");
      else if (frustrated) apply("sit", "frustrated");
      else if (working) {
        // Alternate a few seconds of thinking (hand on chin) with typing.
        const phase = ((now - statusSince.current) / 1000) % 9;
        apply("sit", agent.status === "thinking" && phase < 3.5 ? "thinking" : "typing");
      } else apply("sit", "none");
    } else {
      // standing still
      if (celebrating) apply("dance", "none");
      else if (goal.current.prop === "visit" || goal.current.prop === "huddle") apply("talk", "none");
      else if (now < dwellUntil.current || (goal.current.prop && goal.current.prop !== "manager" && working)) apply("interact", "none");
      else if (bubbleVisible || goal.current.prop === "manager") apply("talk", "none");
      else apply("idle", "none");
    }
  });

  const role = agent.ref.role;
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
      {chairOut && <Kenney name="chairDesk" position={[0, 0, -0.28]} colors={{ carpet: p.fabric }} />}
      <PersonFigure look={look} signature={signature} skinTone={skinTone} hairColor={hairColor} pose={pose} overlay={overlay} timeOffset={agent.seat} />
      {selected && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
          <ringGeometry args={[0.42, 0.47, 48]} />
          <meshBasicMaterial color={signature} transparent opacity={0.85} />
        </mesh>
      )}
      {/* Name tag and speech bubble float above the head, never over the body. */}
      <Html position={[0, SEATED.has(pose) ? 1.62 : 2.02, 0]} zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
        {/* Anchored by its bottom edge: a bubble grows upwards, the tag stays put. */}
        <div className="pointer-events-none flex -translate-x-1/2 -translate-y-full flex-col items-center gap-1 select-none">
          <div
            className={
              "w-max max-w-56 rounded-lg border bg-background px-2.5 py-1.5 text-center text-xs leading-snug text-foreground shadow-soft transition-opacity duration-200 " +
              (bubbleVisible ? "opacity-100" : "opacity-0")
            }
          >
            {agent.bubble?.image && <ImageIcon className="mr-1 inline size-3.5 -translate-y-px text-muted-foreground" aria-label="with an image" />}
            {agent.bubble?.text}
          </div>
          <div className="flex w-max items-center gap-1.5 rounded-full border bg-background/90 px-2 py-0.5 text-[11px] font-medium text-foreground">
            <span className="size-1.5 rounded-full" style={{ backgroundColor: `var(--agent-${role})` }} />
            {agent.ref.name}
          </div>
        </div>
      </Html>
    </group>
  );
}
