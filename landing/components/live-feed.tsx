"use client";

import { useEffect, useState } from "react";

/* An illustration of the in-app Live Feed. Not real data. */
const EVENTS: { who: string; what: string; ask?: boolean }[] = [
  { who: "Ace", what: "split the mission into 6 tasks" },
  { who: "Analyst", what: "wrote REQUIREMENTS.md" },
  { who: "Architect", what: "proposed 3 modules in DESIGN.md" },
  { who: "Developer", what: "wants to run npm install zod", ask: true },
  { who: "Developer", what: "committed on agent/developer" },
  { who: "Tester", what: "pytest: 14 passed, 1 failed" },
  { who: "Tester", what: "sent bug #2 to Developer" },
  { who: "Developer", what: "fixed bug #2, tests green" },
  { who: "Reviewer", what: "approved, merged into main" },
  { who: "Ace", what: "mission complete in 41 turns" },
];

const VISIBLE = 7;

export function LiveFeed() {
  // `count` events have been posted; the newest VISIBLE are shown.
  const [count, setCount] = useState(5);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => setCount((c) => c + 1), 2100);
    return () => window.clearInterval(timer);
  }, []);

  const shown = Array.from({ length: Math.min(count, VISIBLE) }, (_, i) => count - Math.min(count, VISIBLE) + i);

  return (
    <div aria-hidden className="animate-fade-up overflow-hidden rounded-[14px] border border-white/20 bg-neutral-900 font-mono text-[13px] leading-normal [animation-delay:.55s]">
      <div className="flex justify-between border-b border-white/10 px-4 py-[11px] text-[11.5px] tracking-[0.12em] text-neutral-400 uppercase">
        <span>Live feed · mission #12</span>
        <span className="flex items-center gap-[7px] text-white">
          <span className="animate-blink size-[7px] rounded-full bg-current" />
          Live
        </span>
      </div>
      <ol className="flex h-[232px] flex-col justify-end overflow-hidden px-4 pt-1.5 pb-3 [mask-image:linear-gradient(transparent,#000_34%)]">
        {shown.map((n) => {
          const event = EVENTS[n % EVENTS.length]!;
          return (
            <li key={n} className="animate-feed-in grid grid-cols-[76px_1fr] gap-3 border-t border-dashed border-white/10 py-1.5">
              <span className="font-semibold text-white">{event.who}</span>
              <span className="text-neutral-400">
                {event.what}
                {event.ask ? (
                  <span className="mt-1.5 flex gap-1.5 text-[11px]">
                    <span className="rounded border border-white bg-white px-2 text-black">Approve</span>
                    <span className="rounded border border-white/35 px-2">Deny</span>
                  </span>
                ) : null}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
