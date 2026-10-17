import { useEffect, useMemo, useRef, useState } from "react";
import { useFrame } from "@react-three/fiber";
import { CanvasTexture, SRGBColorSpace, SpriteMaterial, type Group, type Sprite } from "three";
import { Kenney } from "./Kenney";
import { palette2 } from "./palette2";

/** Settings switch (per browser): "Music in the office". */
export function musicEnabled(): boolean {
  try {
    return localStorage.getItem("aceternal.music") !== "off";
  } catch {
    return true;
  }
}

/**
 * Is Spotify playing on this PC? Polls the backend (which only ever says
 * yes/no). Ambient office detail, not part of any run's event stream.
 */
export function useMusicPlaying(): boolean {
  // Dev builds only: ?music=1 forces "playing" (to preview the animation).
  const forced = import.meta.env.DEV && new URLSearchParams(window.location.search).get("music") === "1";
  const [playing, setPlaying] = useState(false);
  const [enabled, setEnabled] = useState(musicEnabled);
  useEffect(() => {
    const onChange = () => setEnabled(musicEnabled());
    window.addEventListener("aceternal:music", onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener("aceternal:music", onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);
  useEffect(() => {
    if (!enabled) {
      setPlaying(false);
      return;
    }
    let alive = true;
    const poll = () =>
      fetch("/api/media/now-playing")
        .then((r) => (r.ok ? (r.json() as Promise<{ playing: boolean }>) : { playing: false }))
        .then((b) => alive && setPlaying(Boolean(b.playing)))
        .catch(() => alive && setPlaying(false));
    void poll();
    const t = window.setInterval(poll, 4000);
    return () => {
      alive = false;
      window.clearInterval(t);
    };
  }, [enabled]);
  return forced || playing;
}

const NOTES_PER_SPEAKER = 6;
const NOTE_LIFE = 2.6; // seconds a note floats
const BPM = 118;

let noteMaterials: SpriteMaterial[] | null = null;

/** ♪ ♫ glyphs in the agents' colours (tokens), as sprite materials. */
function getNoteMaterials(): SpriteMaterial[] {
  if (noteMaterials) return noteMaterials;
  const p = palette2().agentHex;
  const colours = [p.analyst, p.architect, p.developer, p.tester, p.reviewer];
  noteMaterials = colours.flatMap((c, i) =>
    ["♪", "♫"].map((glyph) => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 128;
      const g = canvas.getContext("2d")!;
      g.fillStyle = c;
      g.font = "96px 'Segoe UI Symbol', 'Apple Symbols', 'Noto Sans Symbols', sans-serif";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(glyph, 64, 70 + (i % 2));
      const tex = new CanvasTexture(canvas);
      tex.colorSpace = SRGBColorSpace;
      return new SpriteMaterial({ map: tex, transparent: true, depthWrite: false, opacity: 0 });
    }),
  );
  return noteMaterials;
}

/**
 * A floor speaker. While music plays on the PC its cabinet pumps to the beat
 * and music notes float up from it and fade out.
 */
export function MusicSpeaker({
  position,
  rotation = 0,
  playing,
  seed = 0,
}: {
  position: [number, number, number];
  rotation?: number;
  playing: boolean;
  seed?: number;
}) {
  const p = palette2();
  const cabinet = useRef<Group>(null);
  const notes = useRef<(Sprite | null)[]>([]);
  // Each note needs its own material instance to fade independently.
  const mats = useMemo(() => {
    const base = getNoteMaterials();
    return Array.from({ length: NOTES_PER_SPEAKER }, (_, i) => base[(i * 3 + seed) % base.length]!.clone());
  }, [seed]);
  useEffect(() => () => mats.forEach((m) => m.dispose()), [mats]);
  const level = useRef(0); // eases music in/out so it never pops

  useFrame(({ clock }, delta) => {
    level.current += ((playing ? 1 : 0) - level.current) * Math.min(1, delta * 3);
    const t = clock.elapsedTime + seed * 0.37;
    const beat = (t * BPM) / 60;
    const kick = Math.pow(Math.max(0, Math.cos((beat % 1) * Math.PI * 2)), 6);
    if (cabinet.current) {
      const s = 1 + kick * 0.07 * level.current;
      cabinet.current.scale.set(s, 1 + kick * 0.035 * level.current, s);
    }
    notes.current.forEach((sprite, i) => {
      if (!sprite) return;
      const age = ((t + (i * NOTE_LIFE) / NOTES_PER_SPEAKER) % NOTE_LIFE) / NOTE_LIFE; // 0..1
      const sway = Math.sin(age * Math.PI * 2 + i) * 0.18;
      sprite.position.set(sway + (i % 2 ? 0.08 : -0.08), 1.45 + age * 1.25, Math.cos(age * 3 + i) * 0.1);
      const fade = Math.sin(age * Math.PI); // in, then out
      (sprite.material as SpriteMaterial).opacity = fade * 0.9 * level.current;
      sprite.scale.setScalar(0.16 + age * 0.12);
      sprite.visible = level.current > 0.02;
    });
  });

  return (
    <group position={position} rotation={[0, rotation, 0]}>
      <group ref={cabinet}>
        <Kenney name="speaker" colors={{ wood: p.woodDark }} />
      </group>
      {mats.map((m, i) => (
        <sprite key={i} ref={(r) => { notes.current[i] = r; }} material={m} visible={false} />
      ))}
    </group>
  );
}
