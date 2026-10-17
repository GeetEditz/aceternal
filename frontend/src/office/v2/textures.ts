/**
 * Procedural canvas textures for office v2: no image files to download or
 * license. Colours come from the palette tokens. Each texture is made once.
 */
import { CanvasTexture, RepeatWrapping, SRGBColorSpace, type Texture } from "three";
import { palette2 } from "./palette2";

const cache = new Map<string, Texture>();

function make(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, repeat?: [number, number]): Texture {
  const hit = cache.get(key);
  if (hit) return hit;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  draw(canvas.getContext("2d")!);
  const tex = new CanvasTexture(canvas);
  tex.colorSpace = SRGBColorSpace;
  tex.anisotropy = 8;
  if (repeat) {
    tex.wrapS = tex.wrapT = RepeatWrapping;
    tex.repeat.set(...repeat);
  }
  cache.set(key, tex);
  return tex;
}

/** Deterministic pseudo-random so textures look the same on every load. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

function shade(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (v: number) => Math.max(0, Math.min(255, Math.round(v + amount * 255)));
  return `rgb(${c((n >> 16) & 255)},${c((n >> 8) & 255)},${c(n & 255)})`;
}

/** Warm wooden floor planks. */
export function woodFloor(): Texture {
  const p = palette2().hex;
  return make("wood", 1024, 1024, (g) => {
    const r = rng(7);
    const plankH = 64;
    for (let y = 0; y < 1024; y += plankH) {
      let x = -Math.floor(r() * 300);
      while (x < 1024) {
        const len = 260 + r() * 300;
        g.fillStyle = shade(p.wood, (r() - 0.5) * 0.09);
        g.fillRect(x, y, len, plankH);
        // grain
        g.strokeStyle = shade(p.wood, -0.06);
        g.globalAlpha = 0.25;
        for (let i = 0; i < 5; i++) {
          g.beginPath();
          const gy = y + 8 + r() * (plankH - 16);
          g.moveTo(x, gy);
          g.bezierCurveTo(x + len * 0.3, gy + (r() - 0.5) * 6, x + len * 0.7, gy + (r() - 0.5) * 6, x + len, gy);
          g.stroke();
        }
        g.globalAlpha = 1;
        g.fillStyle = shade(p.woodDark, -0.05);
        g.fillRect(x, y, 2, plankH); // plank joint
        x += len;
      }
      g.fillStyle = shade(p.woodDark, 0);
      g.globalAlpha = 0.5;
      g.fillRect(0, y, 1024, 2);
      g.globalAlpha = 1;
    }
  }, [4, 4]);
}

/** A monitor full of syntax-highlighted code (agent colours as syntax colours). */
export function codeScreen(variant: number): Texture {
  const p = palette2();
  return make(`code-${variant % 4}`, 256, 160, (g) => {
    const r = rng(100 + variant);
    g.fillStyle = shade(p.hex.metal, -0.12);
    g.fillRect(0, 0, 256, 160);
    const syntax = [p.agentHex.analyst, p.agentHex.architect, p.agentHex.developer, p.agentHex.tester, p.hex.metalLight];
    for (let line = 0; line < 13; line++) {
      let x = 10 + Math.floor(r() * 4) * 12;
      const y = 10 + line * 11.5;
      const tokens = 2 + Math.floor(r() * 5);
      for (let t = 0; t < tokens && x < 240; t++) {
        const w = 10 + r() * 38;
        g.fillStyle = syntax[Math.floor(r() * syntax.length)]!;
        g.globalAlpha = 0.85;
        g.fillRect(x, y, w, 5);
        x += w + 6;
      }
    }
    g.globalAlpha = 1;
  });
}

/** Whiteboard with the three sprint-board columns. */
export function whiteboard(): Texture {
  const p = palette2().hex;
  return make("board", 1024, 384, (g) => {
    g.fillStyle = p.paper;
    g.fillRect(0, 0, 1024, 384);
    g.fillStyle = p.ink;
    g.font = "600 30px Inter, system-ui, sans-serif";
    ["To do", "Doing", "Done"].forEach((label, i) => {
      g.fillText(label, 40 + i * 341, 52);
      if (i > 0) {
        g.fillStyle = shade(p.metalLight, 0);
        g.fillRect(i * 341, 24, 3, 336);
        g.fillStyle = p.ink;
      }
    });
  });
}

/** Posters with simple architecture-diagram sketches. */
export function poster(kind: number): Texture {
  const p = palette2().hex;
  const bg = [p.board, p.coffee, p.lounge, p.manager][kind % 4]!;
  return make(`poster-${kind % 4}`, 256, 340, (g) => {
    const r = rng(500 + kind);
    g.fillStyle = bg;
    g.fillRect(0, 0, 256, 340);
    g.strokeStyle = p.ink;
    g.lineWidth = 3;
    g.globalAlpha = 0.75;
    const boxes: [number, number][] = [];
    for (let i = 0; i < 4; i++) {
      const x = 30 + r() * 140;
      const y = 40 + i * 70;
      g.strokeRect(x, y, 60, 34);
      boxes.push([x + 30, y + 17]);
    }
    for (let i = 1; i < boxes.length; i++) {
      g.beginPath();
      g.moveTo(...boxes[i - 1]!);
      g.lineTo(...boxes[i]!);
      g.stroke();
    }
    g.globalAlpha = 1;
  });
}

/** Bright sky gradient for the window band. */
export function sky(): Texture {
  const p = palette2().hex;
  return make("sky", 64, 256, (g) => {
    const grad = g.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, p.sky);
    grad.addColorStop(1, p.skyLow);
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 256);
    // a few soft clouds
    g.fillStyle = p.white;
    g.globalAlpha = 0.7;
    for (const [x, y, s] of [[10, 60, 14], [40, 90, 10], [25, 140, 12]] as const) {
      g.beginPath();
      g.ellipse(x, y, s * 1.8, s * 0.7, 0, 0, Math.PI * 2);
      g.fill();
    }
    g.globalAlpha = 1;
  });
}
