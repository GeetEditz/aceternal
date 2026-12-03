"use client";

import { useRef } from "react";

/* The name in dark grey; each letter lights white as the cursor passes and fades back. */
export function Wordmark({ text }: { text: string }) {
  const timers = useRef(new Map<number, number>());

  return (
    <div aria-hidden className="flex justify-center px-4 pt-16 pb-10 select-none sm:px-10">
      {[...text].map((letter, i) => (
        <span
          key={i}
          onPointerEnter={(event) => {
            const el = event.currentTarget;
            el.dataset.lit = "";
            window.clearTimeout(timers.current.get(i));
            timers.current.set(i, window.setTimeout(() => delete el.dataset.lit, 450));
          }}
          className="text-[clamp(3.5rem,15vw,15rem)] leading-[0.85] font-black tracking-[-0.055em] text-neutral-800 transition-colors duration-700 data-lit:text-white data-lit:duration-75"
        >
          {letter}
        </span>
      ))}
    </div>
  );
}
