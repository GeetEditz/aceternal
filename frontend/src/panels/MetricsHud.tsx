import { useEffect, useMemo, useState } from "react";
import { CircleAlert, CircleCheck } from "lucide-react";
import { cn } from "@/lib/utils";
import type { AceternalEvent, MetricsSnapshot } from "@/types/events";

/**
 * Bottom HUD (Section 9, 3C): the run's live numbers from `metrics_update`
 * (and the final `run_completed`). Stat tiles: a sentence-case label and a
 * value in text ink; state (failing tests, open bugs) always comes with an
 * icon and a word, never colour alone. Coverage is a small meter.
 */
export interface HudState {
  metrics: Partial<MetricsSnapshot>;
  phase: string | null;
  startedAt: number | null; // ms
  endedAt: number | null; // ms, when completed
  outcome: "success" | "failed" | "stopped" | null;
}

const ts = (iso: string) => Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : iso + "Z");

export function hudState(events: AceternalEvent[]): HudState {
  const out: HudState = { metrics: {}, phase: null, startedAt: null, endedAt: null, outcome: null };
  for (const e of events) {
    if (e.type === "run_started") out.startedAt = ts(e.timestamp);
    else if (e.type === "phase_changed") out.phase = e.payload.phase;
    else if (e.type === "metrics_update") out.metrics = { ...out.metrics, ...withoutNulls(e.payload.metrics) };
    else if (e.type === "run_completed") {
      out.metrics = { ...out.metrics, ...withoutNulls(e.payload.metrics) };
      out.endedAt = ts(e.timestamp);
      out.outcome = e.payload.outcome;
    }
  }
  return out;
}

function withoutNulls(m: MetricsSnapshot): Partial<MetricsSnapshot> {
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v != null)) as MetricsSnapshot;
}

export function formatElapsed(s: number): string {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}:${String(sec).padStart(2, "0")}`;
}

/** Elapsed seconds: the run's own number if it reports one, else the wall clock since run_started. */
function useElapsed(h: HudState): number | null {
  const [now, setNow] = useState(() => Date.now());
  const running = h.startedAt != null && h.endedAt == null;
  useEffect(() => {
    if (!running) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [running]);
  if (h.metrics.elapsed_s != null && !running) return h.metrics.elapsed_s;
  if (h.startedAt == null) return h.metrics.elapsed_s ?? null;
  return Math.max(0, ((h.endedAt ?? now) - h.startedAt) / 1000);
}

function Tile({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("flex min-w-0 flex-col gap-0.5 px-3 py-1.5", className)}>
      <span className="truncate text-[11px] text-muted-foreground">{label}</span>
      <span className="flex items-center gap-1.5 text-sm font-semibold text-foreground">{children}</span>
    </div>
  );
}

const dash = <span className="font-normal text-muted-foreground">–</span>;

export function MetricsHud({ events, mode, compact = false }: { events: AceternalEvent[]; mode: string | null; compact?: boolean }) {
  const h = useMemo(() => hudState(events), [events]);
  const elapsed = useElapsed(h);
  const m = h.metrics;
  const tested = m.tests_passed != null || m.tests_failed != null;
  const failing = (m.tests_failed ?? 0) > 0;
  const bugs = m.bugs_open ?? null;
  const cov = m.coverage != null ? Math.max(0, Math.min(100, m.coverage <= 1 ? m.coverage * 100 : m.coverage)) : null;
  return (
    <div className={cn("flex shrink-0 flex-wrap items-stretch divide-x border-t bg-background", compact && "text-xs")} aria-label="Run metrics">
      <Tile label="Phase">
        <span className="truncate capitalize">{h.phase ?? "–"}</span>
      </Tile>
      {mode === "agile" && <Tile label="Sprint">{m.sprint ?? dash}</Tile>}
      <Tile label="Tests">
        {tested ? (
          <>
            {failing ? <CircleAlert className="size-3.5 text-status-blocked" aria-hidden /> : <CircleCheck className="size-3.5 text-status-done" aria-hidden />}
            <span>{m.tests_passed ?? 0} passed</span>
            {failing && <span className="font-normal text-muted-foreground">· {m.tests_failed} failing</span>}
          </>
        ) : dash}
      </Tile>
      <Tile label="Coverage" className="w-32">
        {cov != null ? (
          <>
            <span>{Math.round(cov)}%</span>
            <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-status-done/20" aria-hidden>
              <span className="block h-full rounded-full bg-status-done" style={{ width: `${cov}%` }} />
            </span>
          </>
        ) : dash}
      </Tile>
      {!compact && <Tile label="Quality">{m.quality_score != null ? m.quality_score.toFixed(1) : dash}</Tile>}
      <Tile label="Bugs open">
        {bugs != null ? (
          <>
            {bugs > 0 && <CircleAlert className="size-3.5 text-status-tool" aria-hidden />}
            <span>{bugs}</span>
            <span className="font-normal text-muted-foreground">{bugs > 0 ? "open" : "none"}</span>
          </>
        ) : dash}
      </Tile>
      <Tile label="Fix rounds">{m.fix_rounds ?? dash}</Tile>
      <Tile label="LLM calls">{m.llm_calls ?? dash}</Tile>
      <Tile label="Elapsed">{elapsed != null ? formatElapsed(elapsed) : dash}</Tile>
      {h.outcome && (
        <Tile label="Outcome">
          {h.outcome === "success" ? <CircleCheck className="size-3.5 text-status-done" aria-hidden /> : <CircleAlert className="size-3.5 text-status-blocked" aria-hidden />}
          <span className="capitalize">{h.outcome}</span>
        </Tile>
      )}
    </div>
  );
}
