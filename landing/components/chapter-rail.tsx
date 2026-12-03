"use client";

/*
  Right-hand scroll furniture, desktop only:
  - a ruler scrollbar (ticks 0-100, a marker with the page position), click or drag to jump;
  - a chapter stack in the top-right corner. As a section with data-chapter scrolls in, its title's
    letters fly up a curve from the bottom-right corner, scrubbed by the scroll and smoothed, and the
    previous title shrinks into the list above it.
  White with "difference" blending, so it reads on both the black and the white sections.
*/
import { useEffect, useRef, useState } from "react";

const BIG = 34; // px, the current chapter
const SMALL = 15; // px, chapters already passed
const TOP = 84; // px, below the floating nav
const RIGHT = 84; // px from the viewport's right edge (clear of the ruler)
const RULER = 56; // px, ruler width
const EASE = 0.12; // smoothing per frame

type Chapter = { el: HTMLElement; title: string; letters: string[]; widths: number[] };

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => t * t * (3 - 2 * t);

export function ChapterRail() {
  const [titles, setTitles] = useState<string[]>([]);
  const stackRef = useRef<HTMLDivElement>(null);
  const rulerRef = useRef<HTMLDivElement>(null);
  const markerRef = useRef<HTMLDivElement>(null);
  const markerLabelRef = useRef<HTMLSpanElement>(null);
  const ticksRef = useRef<HTMLDivElement>(null);

  // Collect the chapters once the page is in the DOM.
  useEffect(() => {
    const els = [...document.querySelectorAll<HTMLElement>("[data-chapter]")];
    setTitles(els.map((el) => el.dataset.chapter ?? ""));
  }, []);

  useEffect(() => {
    if (!titles.length || !stackRef.current) return;
    const stack = stackRef.current;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const els = [...document.querySelectorAll<HTMLElement>("[data-chapter]")];

    // Measure every letter at the big size, using the real font.
    const probe = document.createElement("span");
    probe.className = "chapter-letter";
    probe.style.cssText = `position:absolute;visibility:hidden;font-size:${BIG}px`;
    stack.appendChild(probe);
    const chapters: Chapter[] = els.map((el, i) => {
      const letters = [...(titles[i] ?? "").toUpperCase()];
      const widths = letters.map((ch) => {
        probe.textContent = ch === " " ? " " : ch;
        return probe.getBoundingClientRect().width;
      });
      return { el, title: titles[i] ?? "", letters, widths };
    });
    probe.remove();

    const spans = [...stack.querySelectorAll<HTMLSpanElement>("[data-ci]")];
    const byChapter = chapters.map((_, i) => spans.filter((s) => s.dataset.ci === String(i)));
    const ticks = [...(ticksRef.current?.children ?? [])] as HTMLElement[];

    const shown: number[] = chapters.map((_, i) => (i === 0 ? 1 : 0));
    let shownProgress = 0;
    let raf = 0;

    const targets = () => {
      const vh = innerHeight;
      const t = chapters.map((c, i) => {
        if (i === 0) return 1;
        const top = c.el.getBoundingClientRect().top;
        // Starts when the section's top enters the bottom of the screen, lands by 35% from the top.
        const v = clamp((vh * 0.98 - top) / (vh * 0.63));
        return reduce ? (v > 0.5 ? 1 : 0) : v;
      });
      const max = document.documentElement.scrollHeight - vh;
      return { t, p: max > 0 ? clamp(scrollY / max) : 0 };
    };

    const frame = () => {
      const { t, p } = targets();
      let moving = false;
      for (let i = 0; i < shown.length; i++) {
        const d = (t[i] ?? 0) - (shown[i] ?? 0);
        if (Math.abs(d) > 0.0005) moving = true;
        shown[i] = reduce ? (t[i] ?? 0) : (shown[i] ?? 0) + d * (Math.abs(d) < 0.002 ? 1 : EASE * 1.6);
      }
      const dp = p - shownProgress;
      if (Math.abs(dp) > 0.0005) moving = true;
      shownProgress = reduce ? p : shownProgress + dp * EASE * 2;

      draw();
      raf = moving ? requestAnimationFrame(frame) : 0;
    };

    const draw = () => {
      const vw = innerWidth;
      const vh = innerHeight;
      const right = vw - RIGHT;
      let y = TOP;

      chapters.forEach((c, i) => {
        const ti = shown[i] ?? 0;
        const next = shown[i + 1] ?? 0;
        const current = ti * (1 - smooth(next)); // 1 while this is the newest chapter
        const size = lerp(SMALL, BIG, current);
        const scale = size / BIG;
        const lineH = size * 1.12;
        const total = c.widths.reduce((a, b) => a + b, 0) * scale;
        const lineY = y + lineH / 2;
        const n = c.letters.length;
        let x = right - total;

        byChapter[i]?.forEach((span, k) => {
          const w = (c.widths[k] ?? 0) * scale;
          const fx = x + w / 2;
          x += w;
          // The last letter leads, the first one trails along the curve.
          const lag = n > 1 ? (n - 1 - k) / (n - 1) : 0;
          const u = smooth(clamp(ti * 1.7 - lag * 0.7));
          // Quadratic curve from the bottom-right corner up to the letter's place.
          const sx = vw - RULER - 18;
          const sy = vh + 40;
          const cx = sx - 6;
          const cy = lineY + 60;
          const a = 1 - u;
          const px = a * a * sx + 2 * a * u * cx + u * u * fx;
          const py = a * a * sy + 2 * a * u * cy + u * u * lineY;
          // Trailing letters stand upright on the curve, reading upward, and lie flat as they land.
          const rot = lerp(-90, 0, smooth(u));
          span.style.transform = `translate3d(${px}px, ${py}px, 0) translate(-50%, -50%) rotate(${rot}deg) scale(${scale})`;
          span.style.opacity = String(u <= 0 ? 0 : lerp(0.45, 1, current) * clamp(u * 3));
        });

        y += lineH * smooth(ti);
      });

      // Ruler: the marker follows the page; nearby ticks stretch toward it.
      const p = shownProgress;
      if (markerRef.current) markerRef.current.style.transform = `translateY(${p * (vh - 48) + 24}px)`;
      if (markerLabelRef.current) markerLabelRef.current.textContent = `${String(Math.round(p * 100)).padStart(3, "0")}%`;
      ticks.forEach((tick, i) => {
        const dist = Math.abs(i / 100 - p) * 100;
        tick.style.setProperty("--k", String(clamp(1 - dist / 6)));
      });
    };

    const kick = () => {
      if (!raf) raf = requestAnimationFrame(frame);
    };
    draw();
    kick();
    addEventListener("scroll", kick, { passive: true });
    addEventListener("resize", kick);
    document.fonts?.ready.then(kick);
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("scroll", kick);
      removeEventListener("resize", kick);
    };
  }, [titles]);

  // Click or drag on the ruler to jump through the page.
  const jump = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = clamp((e.clientY - r.top - 24) / (r.height - 48));
    const max = document.documentElement.scrollHeight - innerHeight;
    window.scrollTo({ top: f * max, behavior: e.type === "pointerdown" ? "smooth" : "auto" });
  };

  return (
    <>
    {/* A soft blurred patch behind the stack, so the titles stay readable over busy content. */}
    <div
      aria-hidden
      className="pointer-events-none fixed top-0 right-0 z-[39] hidden h-[300px] w-[520px] backdrop-blur-[9px] lg:block"
      style={{
        maskImage:
          "radial-gradient(100% 100% at 100% 0%, black 30%, rgba(0,0,0,.6) 55%, rgba(0,0,0,.2) 78%, transparent 96%)",
      }}
    />
    <div aria-hidden className="pointer-events-none fixed inset-0 z-40 hidden mix-blend-difference lg:block">
      <div ref={stackRef} className="absolute inset-0">
        {titles.map((title, ci) =>
          [...title.toUpperCase()].map((ch, k) => (
            <span key={`${ci}-${k}`} data-ci={ci} className="chapter-letter" style={{ fontSize: BIG, opacity: 0 }}>
              {ch === " " ? " " : ch}
            </span>
          )),
        )}
      </div>

      <div
        ref={rulerRef}
        className="pointer-events-auto absolute inset-y-0 right-0 cursor-crosshair"
        style={{ width: RULER }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          jump(e);
        }}
        onPointerMove={(e) => {
          if (e.buttons) jump(e);
        }}
      >
        <div ref={ticksRef} className="absolute inset-x-0 top-6 bottom-6 flex flex-col justify-between">
          {Array.from({ length: 101 }, (_, i) => (
            <div key={i} className="relative h-px">
              <span
                className="absolute right-0 h-px origin-right bg-white"
                style={{
                  width: i % 10 === 0 ? 18 : i % 5 === 0 ? 11 : 6,
                  opacity: `calc(${i % 5 === 0 ? 0.55 : 0.25} + var(--k, 0) * 0.45)`,
                  transform: "scaleX(calc(1 + var(--k, 0) * 0.9))",
                }}
              />
              {i % 10 === 0 ? (
                <span className="absolute right-6 -translate-y-1/2 font-mono text-[9px] tracking-[0.08em] text-white/50">
                  {i}
                </span>
              ) : null}
            </div>
          ))}
        </div>
        <div ref={markerRef} className="absolute inset-x-0 top-0 will-change-transform">
          <span className="absolute right-0 h-[2px] w-[34px] -translate-y-1/2 bg-white" />
          <span ref={markerLabelRef} className="absolute right-[38px] -translate-y-1/2 font-mono text-[10px] font-medium text-white">
            000%
          </span>
        </div>
      </div>
    </div>
    </>
  );
}
