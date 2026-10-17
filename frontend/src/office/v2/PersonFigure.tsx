import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef } from "react";
import { useFrame } from "@react-three/fiber";
import { useGLTF } from "@react-three/drei";
import { AnimationMixer, Color, Euler, LoopOnce, LoopRepeat, Quaternion, type AnimationAction, type Bone, type Group, type Object3D } from "three";
import { ASSET, assemblePerson, hairUrl, type Look } from "./people";

/** What the body is doing; each maps to a clip from the animation library. */
export type Pose = "idle" | "walk" | "sitDown" | "sit" | "sitTalk" | "standUp" | "interact" | "talk" | "dance";
/** Procedural layers on top of the sitting clip (the free animation pack has none of these). */
export type Overlay = "none" | "typing" | "thinking" | "frustrated";

const CLIP: Record<Pose, string> = {
  idle: "Idle_Loop",
  walk: "Walk_Loop",
  sitDown: "Sitting_Enter",
  sit: "Sitting_Idle_Loop",
  sitTalk: "Sitting_Talking_Loop",
  standUp: "Sitting_Exit",
  interact: "Interact",
  talk: "Idle_Talking_Loop",
  dance: "Dance_Loop",
};
const ONCE: Pose[] = ["sitDown", "standUp"];
const FADE = 0.25;

/**
 * Bone offsets (degrees, applied on top of the clip) for each overlay.
 * t is time; values are evaluated per frame so typing taps and thinking sways.
 */
type BoneOffsets = Record<string, (t: number) => [number, number, number]>;
const OVERLAYS: Record<Exclude<Overlay, "none">, BoneOffsets> = {
  // Axes found with /dev/people?axes=<bone>: +X bends forward (arms up/forward,
  // forearm towards the chest, head nods down); Z tilts.
  typing: {
    upperarm_l: () => [22, 0, 0],
    upperarm_r: () => [22, 0, 0],
    lowerarm_l: (t) => [28 + Math.sin(t * 13) * 3, 0, 0],
    lowerarm_r: (t) => [28 + Math.sin(t * 13 + 1.7) * 3, 0, 0],
    hand_l: (t) => [Math.max(0, Math.sin(t * 17)) * 10, 0, 0],
    hand_r: (t) => [Math.max(0, Math.sin(t * 17 + 2)) * 10, 0, 0],
    Head: () => [10, 0, 0],
  },
  thinking: {
    upperarm_r: () => [48, 0, 8],
    lowerarm_r: () => [112, 0, 0],
    hand_r: () => [-12, 0, 0],
    Head: (t) => [6, 0, 5 + Math.sin(t * 0.8) * 3],
  },
  frustrated: {
    upperarm_l: () => [56, 0, 0],
    upperarm_r: () => [56, 0, 0],
    lowerarm_l: () => [118, 0, 0],
    lowerarm_r: () => [118, 0, 0],
    Head: (t) => [30, Math.sin(t * 2.2) * 6, 0],
    spine_03: () => [14, 0, 0],
  },
};

export interface PersonFigureHandle {
  root: Object3D | null;
}

export const PersonFigure = forwardRef<
  PersonFigureHandle,
  {
    look: Look;
    signature: Color;
    skinTone: Color;
    hairColor: Color;
    pose: Pose;
    overlay: Overlay;
    timeOffset?: number;
    /** Dev only: extra fixed bone offsets in degrees, e.g. for axis tests. */
    extra?: Record<string, [number, number, number]>;
  }
>(function PersonFigure({ look, signature, skinTone, hairColor, pose, overlay, timeOffset = 0, extra }, ref) {
  const body = useGLTF(ASSET.body[look.sex], false, true);
  const outfit = useGLTF(ASSET.outfit[look.sex], false, true);
  const hair = useGLTF(hairUrl(look.hair), false, true);
  const anim = useGLTF(ASSET.anim, false, true);

  const person = useMemo(
    () => assemblePerson({ body: body.scene, outfit: outfit.scene, hair: hair.scene }, signature, skinTone, hairColor),
    [body.scene, outfit.scene, hair.scene, signature, skinTone, hairColor],
  );
  const group = useRef<Group>(null);
  useImperativeHandle(ref, () => ({ root: group.current }), []);

  const { mixer, actions, bones } = useMemo(() => {
    const mixer = new AnimationMixer(person);
    const actions = new Map<string, AnimationAction>();
    for (const clip of anim.animations) actions.set(clip.name, mixer.clipAction(clip));
    const bones = new Map<string, Bone>();
    person.traverse((o) => {
      if ((o as Bone).isBone) bones.set(o.name, o as Bone);
    });
    return { mixer, actions, bones };
  }, [person, anim.animations]);

  const current = useRef<AnimationAction | null>(null);
  useEffect(() => {
    const next = actions.get(CLIP[pose]);
    if (!next || next === current.current) return;
    next.reset();
    next.setLoop(ONCE.includes(pose) ? LoopOnce : LoopRepeat, Infinity);
    next.clampWhenFinished = ONCE.includes(pose);
    next.fadeIn(FADE).play();
    current.current?.fadeOut(FADE);
    current.current = next;
  }, [pose, actions]);

  useEffect(() => () => void mixer.stopAllAction(), [mixer]);

  // Overlay weight eases in/out so poses blend instead of snapping.
  const weights = useRef<Record<string, number>>({ typing: 0, thinking: 0, frustrated: 0 });
  const euler = useMemo(() => new Euler(), []);
  const q = useMemo(() => new Quaternion(), []);
  const identity = useMemo(() => new Quaternion(), []);

  useFrame(({ clock }, delta) => {
    mixer.update(Math.min(delta, 0.05));
    const t = clock.elapsedTime + timeOffset;
    const w = weights.current;
    for (const key of Object.keys(OVERLAYS) as (keyof typeof OVERLAYS)[]) {
      const goal = overlay === key ? 1 : 0;
      w[key] = w[key]! + (goal - w[key]!) * Math.min(1, delta * 6);
      if (w[key]! < 0.002) continue;
      for (const [boneName, fn] of Object.entries(OVERLAYS[key])) {
        const bone = bones.get(boneName);
        if (!bone) continue;
        const [x, y, z] = fn(t);
        euler.set((x * Math.PI) / 180, (y * Math.PI) / 180, (z * Math.PI) / 180);
        q.setFromEuler(euler);
        bone.quaternion.multiply(identity.clone().slerp(q, w[key]!));
      }
    }
    if (extra) {
      for (const [boneName, [x, y, z]] of Object.entries(extra)) {
        const bone = bones.get(boneName);
        if (!bone) continue;
        euler.set((x * Math.PI) / 180, (y * Math.PI) / 180, (z * Math.PI) / 180);
        bone.quaternion.multiply(q.setFromEuler(euler));
      }
    }
  });

  return (
    <group ref={group}>
      <primitive object={person} />
    </group>
  );
});

export function preloadPeople(): void {
  for (const s of ["m", "f"] as const) {
    useGLTF.preload(ASSET.body[s], false, true);
    useGLTF.preload(ASSET.outfit[s], false, true);
    for (const h of ASSET.hair[s]) useGLTF.preload(hairUrl(h), false, true);
  }
  useGLTF.preload(ASSET.anim, false, true);
}
