import { useEffect, useMemo, useRef, useState } from "react";
import { Html } from "@react-three/drei";
import { useFrame } from "@react-three/fiber";
import type { Group, Mesh } from "three";
import { BUBBLE_MS, MOOD_MS, type OfficeAgent } from "../model";
import { DOOR, PROPS, route, seat, type Vec2 } from "../layout";
import { officeMaterials } from "../materials";
import { useOffice } from "../officeStore";
import { ChestAccessory, HandAccessory, HeadAccessory } from "./Accessory";

const WALK_SPEED = 2.6; // m/s
const TURN_RATE = 10; // how fast the figure turns towards where it walks
const DWELL_MS = 700; // time spent at equipment before heading on
const FIGURE_SCALE = 1.25;

interface Target {
  point: Vec2;
  facing: number | null;
  seated: boolean;
  /** Equipment trips are errands: always completed before heading on. */
  errand: boolean;
}

function targetFor(agent: OfficeAgent, slots: number): Target {
  if (agent.spot.kind === "door") return { point: DOOR.outside, facing: null, seated: false, errand: false };
  if (agent.spot.kind === "prop") {
    const p = PROPS[agent.spot.prop];
    const facing = Math.atan2(p.at[0] - p.approach[0], p.at[1] - p.approach[1]);
    return { point: p.approach, facing, seated: false, errand: true };
  }
  const s = seat(agent.seat, slots);
  return { point: s.chair, facing: s.facing, seated: true, errand: false };
}

function lerpAngle(a: number, b: number, t: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

/** Re-render once when `deadline` (performance.now() ms) passes, to hide expired bubbles. */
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

/**
 * A procedural low-poly figure: white capsule body, sphere head, a band and an
 * accessory in the agent's signature colour. Animations: idle, walk, type,
 * think (dots), celebrate, frustrated. It walks wherever the office model says.
 */
export function Character({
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
  const m = officeMaterials();
  const role = agent.ref.role;
  const root = useRef<Group>(null);
  const body = useRef<Group>(null);
  const head = useRef<Group>(null);
  const armL = useRef<Group>(null);
  const armR = useRef<Group>(null);
  const footL = useRef<Mesh>(null);
  const footR = useRef<Mesh>(null);
  const dots = useRef<Group>(null);

  const departed = useOffice((s) => s.departed);
  const arrived = useOffice((s) => s.arrived);

  const target = useMemo(() => targetFor(agent, slots), [agent, slots]);
  const targetKey = `${target.point[0].toFixed(2)},${target.point[1].toFixed(2)}`;

  // Movement state lives in refs: it changes every frame and must not re-render.
  const start: Vec2 = agent.presence === "entering" ? DOOR.outside : target.point;
  const pos = useRef<{ x: number; z: number }>({ x: start[0], z: start[1] });
  const path = useRef<Vec2[]>([]);
  const heading = useRef(target.facing ?? 0);
  const seatedAmount = useRef(target.seated ? 1 : 0);
  // The target being walked to right now. Trips to equipment are errands that are
  // finished (reach it, pause, then go on) even if the tool call ended already;
  // only the newest follow-up target is kept, so nothing piles up at 20x.
  const goal = useRef<Target>(target);
  const errand = useRef(false);
  const pending = useRef<Target | null>(null);
  const dwellUntil = useRef(0);

  const walkTo = (t: Target) => {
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

  const bubbleVisible = agent.bubble != null && performance.now() - agent.bubble.at < BUBBLE_MS;
  useExpiry(agent.bubble ? agent.bubble.at + BUBBLE_MS : null);

  useFrame(({ clock }, delta) => {
    const g = root.current;
    if (!g) return;
    const dt = Math.min(delta, 0.05);
    const t = clock.elapsedTime + agent.seat * 0.7; // de-sync the team
    const now = performance.now();

    // --- walk along the path -------------------------------------------------
    let moving = false;
    const next = path.current[0];
    if (next) {
      const dx = next[0] - pos.current.x;
      const dz = next[1] - pos.current.z;
      const d = Math.hypot(dx, dz);
      const step = WALK_SPEED * dt;
      if (d <= step) {
        pos.current.x = next[0];
        pos.current.z = next[1];
        path.current.shift();
        if (path.current.length === 0) {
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
        heading.current = lerpAngle(heading.current, Math.atan2(dx, dz), Math.min(1, TURN_RATE * dt));
      }
      moving = true;
    } else {
      if (pending.current && now >= dwellUntil.current) {
        const next = pending.current;
        pending.current = null;
        walkTo(next);
      }
      if (goal.current.facing != null) heading.current = lerpAngle(heading.current, goal.current.facing, Math.min(1, 6 * dt));
    }
    g.position.set(pos.current.x, 0, pos.current.z);
    g.scale.setScalar(FIGURE_SCALE);
    g.rotation.y = heading.current;

    // --- pose ------------------------------------------------------------------
    const seatedGoal = !moving && goal.current.seated ? 1 : 0;
    seatedAmount.current += (seatedGoal - seatedAmount.current) * Math.min(1, 8 * dt);
    const sit = seatedAmount.current;

    const moodAge = now - agent.moodAt;
    const celebrating = agent.mood === "celebrate" && moodAge < MOOD_MS;
    const frustrated = agent.mood === "frustrated" && moodAge < MOOD_MS;
    const working = !moving && (agent.status === "thinking" || agent.status === "tool" || now < dwellUntil.current);

    let bodyY = -0.16 * sit;
    let armSwing = 0;
    let armRaise = 0;
    let headYaw = 0;
    let headTilt = 0;

    if (moving) {
      bodyY += Math.abs(Math.sin(t * 9)) * 0.045;
      armSwing = Math.sin(t * 9) * 0.6;
    } else if (celebrating) {
      bodyY += Math.abs(Math.sin(t * 8)) * 0.22;
      armRaise = 2.6;
    } else if (frustrated) {
      headYaw = Math.sin(t * 16) * 0.35 * (1 - moodAge / MOOD_MS);
      headTilt = 0.15;
    } else if (working) {
      // typing: forearms forward, small alternating taps
      armRaise = 1.15 + Math.sin(t * 18) * 0.06;
      headTilt = agent.status === "thinking" ? -0.08 + Math.sin(t * 1.3) * 0.05 : 0.12;
    } else {
      bodyY += Math.sin(t * 1.6) * 0.008; // idle breathing
    }

    if (body.current) body.current.position.y = bodyY;
    if (head.current) {
      head.current.rotation.y = headYaw;
      head.current.rotation.x = headTilt;
    }
    if (armL.current && armR.current) {
      armL.current.rotation.x = -(armRaise + armSwing);
      armR.current.rotation.x = -(armRaise - armSwing);
      if (celebrating) {
        armL.current.rotation.z = 0.35;
        armR.current.rotation.z = -0.35;
      } else {
        armL.current.rotation.z = 0;
        armR.current.rotation.z = 0;
      }
    }
    if (footL.current && footR.current) {
      const s = moving ? Math.sin(t * 9) * 0.12 : 0;
      footL.current.position.z = 0.03 + s + sit * 0.18;
      footR.current.position.z = 0.03 - s + sit * 0.18;
    }
    if (dots.current) {
      const thinking = !moving && agent.status === "thinking" && !bubbleVisible;
      dots.current.visible = thinking;
      if (thinking) {
        dots.current.children.forEach((c, i) => c.scale.setScalar(0.6 + 0.4 * Math.max(0, Math.sin(t * 5 - i * 0.9))));
      }
    }
  });

  const statusMat = m.lamp[agent.status];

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
      {selected && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.006, 0]} material={m.agent[role]}>
          <ringGeometry args={[0.36, 0.4, 40]} />
        </mesh>
      )}
      <mesh ref={footL} position={[-0.1, 0.06, 0.03]} material={m.detail}>
        <sphereGeometry args={[0.07, 12, 8]} />
      </mesh>
      <mesh ref={footR} position={[0.1, 0.06, 0.03]} material={m.detail}>
        <sphereGeometry args={[0.07, 12, 8]} />
      </mesh>
      <group ref={body}>
        <mesh position={[0, 0.62, 0]} material={m.figure}>
          <capsuleGeometry args={[0.2, 0.42, 6, 16]} />
        </mesh>
        {/* signature colour band */}
        <mesh position={[0, 0.72, 0]} rotation={[Math.PI / 2, 0, 0]} material={m.agent[role]}>
          <torusGeometry args={[0.203, 0.032, 8, 32]} />
        </mesh>
        <ChestAccessory role={role} />
        {[-1, 1].map((side) => (
          <group key={side} ref={side < 0 ? armL : armR} position={[side * 0.25, 0.9, 0]}>
            <mesh position={[0, -0.16, 0]} material={m.figure}>
              <capsuleGeometry args={[0.055, 0.24, 4, 10]} />
            </mesh>
            {side > 0 && (
              <group position={[0, -0.34, 0]}>
                <HandAccessory role={role} />
              </group>
            )}
          </group>
        ))}
        <group ref={head} position={[0, 1.24, 0]}>
          <mesh material={m.figure}>
            <sphereGeometry args={[0.2, 20, 14]} />
          </mesh>
          <HeadAccessory role={role} />
        </group>
        <group ref={dots} position={[0, 1.62, 0]} visible={false}>
          {[-0.1, 0, 0.1].map((x) => (
            <mesh key={x} position={[x, 0, 0]} material={statusMat}>
              <sphereGeometry args={[0.035, 10, 8]} />
            </mesh>
          ))}
        </group>
        <Html position={[0, 1.62, 0]} center zIndexRange={[20, 0]} style={{ pointerEvents: "none" }}>
          <div
            className={
              "pointer-events-none w-max max-w-56 -translate-y-6 rounded-lg border bg-background px-2.5 py-1.5 text-xs leading-snug text-foreground transition-opacity duration-200 " +
              (bubbleVisible ? "opacity-100" : "opacity-0")
            }
          >
            {agent.bubble?.text}
          </div>
        </Html>
      </group>
      <Html position={[0, 0, 0]} center zIndexRange={[10, 0]} style={{ pointerEvents: "none" }}>
        <div className="pointer-events-none mt-9 flex w-max items-center gap-1 text-[11px] font-medium text-muted-foreground select-none">
          <span className="size-1.5 rounded-full" style={{ backgroundColor: `var(--agent-${role})` }} />
          {agent.ref.name}
        </div>
      </Html>
    </group>
  );
}
