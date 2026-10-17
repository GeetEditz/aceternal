import { useEffect, useId } from "react";

/**
 * Per-route page title, e.g. "Office · hello-h1 — Aceternal".
 *
 * Nested routes both set a title (the office, and the drawer over it). React
 * runs child effects before parent effects, so "last write wins" would let the
 * parent clobber the child. Instead each title has a priority (deeper routes
 * pass a higher one) and the highest mounted one is shown.
 */
const titles = new Map<string, { title: string; priority: number; order: number }>();
let counter = 0;

function apply(): void {
  let best: { title: string; priority: number; order: number } | null = null;
  for (const t of titles.values()) {
    if (!best || t.priority > best.priority || (t.priority === best.priority && t.order > best.order)) best = t;
  }
  document.title = best?.title ? `${best.title} — Aceternal` : "Aceternal";
}

export function useTitle(title: string | null | undefined, priority = 0): void {
  const id = useId();
  useEffect(() => {
    titles.set(id, { title: title ?? "", priority, order: ++counter });
    apply();
    return () => {
      titles.delete(id);
      apply();
    };
  }, [id, title, priority]);
}
