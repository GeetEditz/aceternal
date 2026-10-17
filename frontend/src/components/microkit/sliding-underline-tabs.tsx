/**
 * Adapted from MicroKit UI "Sliding Underline Tabs" (MIT, https://microkit.co).
 * Made reusable (labels passed in, links or buttons) and restyled to the
 * Section 9A tokens: foreground underline instead of orange, no fixed width.
 */
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface UnderlineTab {
  key: string;
  label: ReactNode;
}

export function SlidingUnderlineTabs({
  tabs,
  active,
  renderTab,
  className,
  label = "Sections",
}: {
  tabs: UnderlineTab[];
  active: number;
  /** Render each tab (e.g. as a router <Link>); receives the classes to apply. */
  renderTab: (tab: UnderlineTab, index: number, className: string) => ReactNode;
  className?: string;
  label?: string;
}) {
  const width = 100 / tabs.length;
  return (
    <div
      className={cn("relative grid", className)}
      style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      role="tablist"
      aria-label={label}
    >
      {tabs.map((tab, index) =>
        renderTab(
          tab,
          index,
          cn(
            "relative z-10 px-3 py-2.5 text-center transition-colors duration-300 ease-[cubic-bezier(.16,1,.3,1)] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring motion-reduce:transition-none",
            index === active ? "text-foreground" : "text-muted-foreground hover:text-foreground",
          ),
        ),
      )}
      {active >= 0 && (
        <span
          className="pointer-events-none absolute bottom-[-1px] left-0 h-0.5 rounded-full bg-foreground transition-transform duration-[650ms] ease-[cubic-bezier(.22,1,.36,1)] motion-reduce:transition-none"
          style={{ width: `${width}%`, transform: `translateX(${active * 100}%)` }}
          aria-hidden="true"
        />
      )}
    </div>
  );
}
