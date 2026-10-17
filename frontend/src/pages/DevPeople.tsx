import { Suspense, useMemo } from "react";
import { Canvas } from "@react-three/fiber";
import { Environment, Html, OrbitControls } from "@react-three/drei";
import { Color } from "three";
import { palette2 } from "@/office/v2/palette2";
import { Kenney } from "@/office/v2/Kenney";
import { PersonFigure, type Overlay, type Pose } from "@/office/v2/PersonFigure";
import { lookFor } from "@/office/v2/people";

/** Dev-only: every pose side by side, for tuning (/dev/people). */
const POSES: { label: string; pose: Pose; overlay: Overlay; chair?: boolean; id: string }[] = [
  { label: "idle", pose: "idle", overlay: "none", id: "a" },
  { label: "walk", pose: "walk", overlay: "none", id: "bb" },
  { label: "sit", pose: "sit", overlay: "none", chair: true, id: "c" },
  { label: "typing", pose: "sit", overlay: "typing", chair: true, id: "dd" },
  { label: "thinking", pose: "sit", overlay: "thinking", chair: true, id: "e" },
  { label: "frustrated", pose: "sit", overlay: "frustrated", chair: true, id: "ff" },
  { label: "talk", pose: "talk", overlay: "none", id: "g" },
  { label: "celebrate", pose: "dance", overlay: "none", id: "hh" },
];

export function DevPeople() {
  const p = palette2();
  const roles = ["analyst", "architect", "developer", "tester", "reviewer", "ace", "analyst", "developer"] as const;
  const skins = useMemo(() => [p.skin1, p.skin2, p.skin3], [p]);
  const hairs = useMemo(() => [p.hair1, p.hair2, p.hair3, p.hair4], [p]);
  const params = new URLSearchParams(window.location.search);
  const facing = Number(params.get("face") ?? "0");
  // ?axes=upperarm_r : six seated copies with that bone turned +-60 deg on X, Y, Z.
  const axesBone = params.get("axes");
  const AXES: [string, [number, number, number]][] = [["+X", [60, 0, 0]], ["-X", [-60, 0, 0]], ["+Y", [0, 60, 0]], ["-Y", [0, -60, 0]], ["+Z", [0, 0, 60]], ["-Z", [0, 0, -60]]];
  const rows = axesBone
    ? AXES.map(([label, rot]) => ({ label: `${axesBone} ${label}`, pose: "sit" as Pose, overlay: "none" as Overlay, chair: true, id: "c", extra: { [axesBone]: rot } }))
    : POSES.map((s) => ({ ...s, extra: undefined }));
  return (
    <div className="h-dvh">
      <Canvas shadows camera={{ position: [0, 2.2, 6.5], fov: 40 }}>
        <ambientLight intensity={0.5} />
        <directionalLight position={[3, 6, 4]} intensity={2} castShadow />
        <Suspense fallback={null}>
          <Environment files="/assets/hdri/studio.hdr" />
          {rows.map((s, i) => {
            const x = (i - (rows.length - 1) / 2) * 1.1;
            const look = lookFor(s.id);
            return (
              <group key={s.label} position={[x, 0, 0]}>
                {s.chair && <Kenney name="chairDesk" position={[0, 0, -0.3]} rotation={0} />}
                <group rotation={[0, facing, 0]}>
                  <PersonFigure
                    look={look}
                    signature={new Color(p.agentHex[roles[i % roles.length]!])}
                    skinTone={skins[look.skin - 1]!}
                    hairColor={hairs[look.hairColor - 1]!}
                    pose={s.pose}
                    overlay={s.overlay}
                    timeOffset={i}
                    extra={s.extra}
                  />
                </group>
                <Html position={[0, 2.05, 0]} center>
                  <span className="rounded bg-background px-1.5 text-xs whitespace-nowrap">{s.label}</span>
                </Html>
              </group>
            );
          })}
        </Suspense>
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[20, 20]} />
          <meshStandardMaterial color={p.wood} />
        </mesh>
        <OrbitControls target={[0, 0.9, 0]} />
      </Canvas>
    </div>
  );
}
