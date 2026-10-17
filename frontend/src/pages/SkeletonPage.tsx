import { useCallback, useEffect, useState } from "react";
import { roleColor } from "../agentColors";
import "../dev.css";
import { useRunStore, type RunStream } from "../store/runStore";
import type { AceternalEvent, MetricsSnapshot, ProcessMode, Recipient, TeamRole } from "../types/events";
import { connectRunStream } from "../ws/client";

/**
 * Developer test page (/dev): fake runs, Race, Replay and the raw event stream.
 */

interface Health {
  status: "ok";
  version: string;
  engine: { engine: string; model: string; cli_found: boolean; detail: string };
}

interface RunInfo {
  id: string;
  task: string;
  mode: ProcessMode;
  kind: "live" | "fake" | "replay";
  status: string;
  speed: number;
  replay_of: string | null;
  race_id: string | null;
  created_at: string;
}

const SPEEDS = [0.5, 1, 2, 5, 10, 20] as const;

async function postJson<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

export function SkeletonPage() {
  const { watched, streams, watch, setConnection, addEvent } = useRunStore();
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [speed, setSpeed] = useState<number>(2);
  const [runs, setRuns] = useState<RunInfo[]>([]);
  const [replayId, setReplayId] = useState("");

  useEffect(() => {
    fetch("/api/health")
      .then((r) => (r.ok ? (r.json() as Promise<Health>) : Promise.reject(new Error(r.statusText))))
      .then(setHealth)
      .catch((e: unknown) => setError(`Backend unreachable: ${String(e)}`));
  }, []);

  const refreshRuns = useCallback(() => {
    fetch("/api/runs")
      .then((r) => r.json() as Promise<RunInfo[]>)
      .then(setRuns)
      .catch(() => undefined);
  }, []);

  // Keep the run list fresh so finished runs become replayable.
  useEffect(() => {
    refreshRuns();
    const t = window.setInterval(refreshRuns, 3000);
    return () => window.clearInterval(t);
  }, [refreshRuns]);

  // One WebSocket per watched run.
  useEffect(() => {
    const closers = watched.map((id) =>
      connectRunStream(id, { onEvent: addEvent, onState: (st) => setConnection(id, st) }),
    );
    return () => closers.forEach((close) => close());
  }, [watched, addEvent, setConnection]);

  const run = async (action: () => Promise<string[]>) => {
    setError(null);
    try {
      watch(await action());
      refreshRuns();
    } catch (e) {
      setError(String(e));
    }
  };

  const fake = (mode: ProcessMode) =>
    run(async () => [(await postJson<RunInfo>("/api/fake/runs", { mode, speed })).id]);
  const race = () =>
    run(async () => {
      const r = await postJson<{ waterfall: RunInfo; agile: RunInfo }>("/api/fake/race", { speed });
      return [r.waterfall.id, r.agile.id];
    });
  const replay = () =>
    run(async () => [(await postJson<RunInfo>(`/api/runs/${replayId}/replay`, { speed })).id]);

  const replayable = runs.filter((r) => r.status === "completed");

  return (
    <main className="page">
      <header>
        <h1>Aceternal</h1>
        <p className="muted">
          Milestone 2 check: fake runs, Race and Replay
          {health && (
            <>
              {" "}· backend v{health.version} ·{" "}
              <span className={health.engine.cli_found ? "good" : "bad"}>{health.engine.detail}</span>
            </>
          )}
        </p>
      </header>

      <section className="card controls">
        <label>
          Speed{" "}
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Speed">
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}x
              </option>
            ))}
          </select>
        </label>
        <button onClick={() => fake("waterfall")}>Fake Waterfall</button>
        <button onClick={() => fake("agile")}>Fake Agile</button>
        <button onClick={race}>Fake Race</button>
        <span className="sep" />
        <select value={replayId} onChange={(e) => setReplayId(e.target.value)} aria-label="Run to replay">
          <option value="">Pick a finished run…</option>
          {replayable.map((r) => (
            <option key={r.id} value={r.id}>
              {r.id} · {r.mode} · {r.kind} · {new Date(r.created_at + "Z").toLocaleTimeString()}
            </option>
          ))}
        </select>
        <button onClick={replay} disabled={!replayId}>
          Replay
        </button>
        {error && <p className="bad full">{error}</p>}
      </section>

      <div className={`streams cols-${watched.length || 1}`}>
        {watched.map((id) => {
          const stream = streams[id];
          return stream ? <StreamView key={id} runId={id} info={runs.find((r) => r.id === id)} stream={stream} /> : null;
        })}
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------

interface Summary {
  mode?: ProcessMode;
  phase?: string;
  metrics?: MetricsSnapshot;
  outcome?: string;
  verdict?: string;
}

function summarize(events: AceternalEvent[]): Summary {
  const s: Summary = {};
  for (const e of events) {
    switch (e.type) {
      case "run_started":
        s.mode = e.payload.mode;
        break;
      case "phase_changed":
        s.phase = e.payload.phase;
        break;
      case "metrics_update":
        s.metrics = e.payload.metrics;
        break;
      case "review_verdict":
        s.verdict = e.payload.verdict;
        break;
      case "run_completed":
        s.metrics = e.payload.metrics;
        s.outcome = e.payload.outcome;
        break;
      default:
        break;
    }
  }
  return s;
}

function StreamView({ runId, info, stream }: { runId: string; info?: RunInfo; stream: RunStream }) {
  const s = summarize(stream.events);
  const m = s.metrics;
  const newestFirst = [...stream.events].reverse();
  return (
    <section className="card stream">
      <h2>
        {s.mode ?? info?.mode ?? "…"} <span className="muted">{info?.kind ?? ""} · {runId}</span>{" "}
        <span className={`ws-${stream.connection}`}>● {stream.connection}</span>
      </h2>
      <dl className="hud">
        <div><dt>Phase</dt><dd>{s.phase ?? "–"}</dd></div>
        <div><dt>Sprint</dt><dd>{m?.sprint ?? "–"}</dd></div>
        <div><dt>Tests</dt><dd>{m?.tests_passed ?? "–"} / {m?.tests_failed ?? "–"} ✗</dd></div>
        <div><dt>Coverage</dt><dd>{m?.coverage != null ? `${m.coverage}%` : "–"}</dd></div>
        <div><dt>Bugs open</dt><dd>{m?.bugs_open ?? "–"}</dd></div>
        <div><dt>Fix rounds</dt><dd>{m?.fix_rounds ?? "–"}</dd></div>
        <div><dt>LLM calls</dt><dd>{m?.llm_calls ?? "–"}</dd></div>
        <div><dt>Time</dt><dd>{m?.elapsed_s != null ? `${Math.round(m.elapsed_s)}s` : "–"}</dd></div>
        <div><dt>Outcome</dt><dd className={s.outcome === "success" ? "good" : ""}>{s.outcome ?? "running"}</dd></div>
      </dl>
      <p className="muted">{stream.events.length} events (newest first)</p>
      <ol className="events">
        {newestFirst.map((e) => (
          <li key={e.seq} style={{ borderLeftColor: colorOf(e) }}>
            <code>#{e.seq}</code> <strong>{e.type}</strong> {describe(e)}
          </li>
        ))}
      </ol>
    </section>
  );
}

function agentOf(e: AceternalEvent): TeamRole | null {
  switch (e.type) {
    case "agent_status":
    case "tool_call":
    case "tool_result":
    case "file_changed":
    case "approval_request":
    case "agent_hired":
    case "agent_removed":
    case "session_entry":
      return e.payload.agent.role;
    case "agent_message":
      return e.payload.from.role;
    case "tests_result":
    case "bug_found":
      return "tester";
    case "review_verdict":
      return "reviewer";
    default:
      return null;
  }
}

function colorOf(e: AceternalEvent): string {
  const role = agentOf(e);
  return role ? roleColor(role) : "var(--border)";
}

const who = (r: Recipient) => (typeof r === "string" ? r : r.name);

function describe(e: AceternalEvent): string {
  switch (e.type) {
    case "run_started":
      return `${e.payload.mode}: ${e.payload.task}`;
    case "agent_status":
      return `${e.payload.agent.name} → ${e.payload.status}`;
    case "agent_message":
      return `${e.payload.from.name} → ${who(e.payload.to)}: ${e.payload.summary}`;
    case "phase_changed":
      return e.payload.phase;
    case "sprint_started":
    case "sprint_ended":
      return `sprint ${e.payload.sprint}: ${e.payload.backlog_items.join(", ") || "–"}`;
    case "standup":
      return e.payload.updates.map((u) => `${u.agent.name}: ${u.update}`).join(" | ");
    case "backlog_updated":
      return e.payload.items.map((i) => `${i.id}:${i.status}`).join(" ");
    case "tool_call":
      return `${e.payload.agent.name} ⇢ ${e.payload.tool}(${e.payload.args_summary})`;
    case "tool_result":
      return `${e.payload.agent.name} ⇠ ${e.payload.tool}: ${e.payload.result_summary}`;
    case "file_changed":
      return `${e.payload.agent.name} ${e.payload.path} +${e.payload.additions} -${e.payload.deletions} @${e.payload.commit}`;
    case "tests_result":
      return `${e.payload.passed} passed, ${e.payload.failed} failed, ${e.payload.coverage ?? "–"}% cov`;
    case "bug_found":
      return `${e.payload.id} ${e.payload.test_name}: ${e.payload.description}`;
    case "bug_fixed":
      return e.payload.id;
    case "review_verdict":
      return `${e.payload.verdict.toUpperCase()}: ${e.payload.reasons.join("; ")}`;
    case "approval_request":
      return `${e.payload.agent.name} asks: ${e.payload.action} (${e.payload.reason})`;
    case "metrics_update":
      return `llm_calls=${e.payload.metrics.llm_calls} bugs_open=${e.payload.metrics.bugs_open}`;
    case "run_completed":
      return e.payload.outcome;
    case "agent_hired":
      return `${e.payload.agent.name} (${e.payload.agent.role}) hired`;
    case "agent_removed":
      return `${e.payload.agent.name} left`;
    case "session_entry":
      return `${e.payload.agent.name} ${e.payload.kind}: ${e.payload.text.slice(0, 120)}`;
    case "task_created":
    case "task_updated":
      return `${e.payload.task.title} → ${e.payload.task.status}${e.payload.task.assignee ? ` (${e.payload.task.assignee.name})` : ""}`;
    case "task_deleted":
      return e.payload.id;
  }
}
