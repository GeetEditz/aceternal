/**
 * Adapted from MicroKit UI "Spotlight Indicator" (MIT, https://microkit.co).
 * A thin rail glides to the active item of a vertical list. Reusable (items
 * rendered by the caller, e.g. router links) and restyled to Section 9A:
 * a foreground rail with no glow.
 */
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export function SpotlightList<T>({
  items,
  activeIndex,
  getKey,
  renderItem,
  className,
}: {
  items: T[];
  activeIndex: number;
  getKey: (item: T) => string;
  /** Render one row; the wrapper measures it to place the rail. */
  renderItem: (item: T, active: boolean) => ReactNode;
  className?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLSpanElement>(null);
  const rows = useRef<(HTMLDivElement | null)[]>([]);

  useLayoutEffect(() => {
    const row = rows.current[activeIndex];
    const el = bar.current;
    if (!el) return;
    if (!row || !list.current) {
      el.style.opacity = "0";
      return;
    }
    const top = row.getBoundingClientRect().top - list.current.getBoundingClientRect().top;
    el.style.opacity = "1";
    el.style.top = `${top + 6}px`;
    el.style.height = `${row.offsetHeight - 12}px`;
  }, [activeIndex, items.length]);

  return (
    <div ref={list} className={cn("relative flex flex-col", className)}>
      <span
        ref={bar}
        className="pointer-events-none absolute left-0 w-0.5 rounded-sm bg-foreground opacity-0 transition-[top,height,opacity] duration-300 ease-[cubic-bezier(.4,0,.2,1)]"
        aria-hidden="true"
      />
      {items.map((item, i) => (
        <div key={getKey(item)} ref={(r) => { rows.current[i] = r; }}>
          {renderItem(item, i === activeIndex)}
        </div>
      ))}
    </div>
  );
}
