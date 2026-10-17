import { useEffect, useState } from "react";
import { useRunStore } from "../store/runStore";
import { connectRunStream } from "../ws/client";
import type { AceternalEvent, AgentRole, ProcessMode } from "../types/events";
import { AGENT_ROLES } from "../types/events";

/**
 * Milestone 1 check page: backend health, create a run, stream its events.
 * Replaced by the 3D office in Milestone 3.
 */

interface Health {
  status: "ok";
  version: string;
  engine: { engine: string; model: string; cli_found: boolean; detail: string };
}

const STATUSES = ["thinking", "tool", "blocked", "done", "idle"] as const;

export function SkeletonPage() {
  const { runId, connection, events, setRun, setConnection, addEvent } = useRunStore();
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [mode, setMode] = useState<ProcessMode>("waterfall");
  const [task, setTask] = useState("Library management system");

  useEffect(() => {
    fetch("/api/health")
      .then((r) => (r.ok ? (r.json() as Promise<Health>) : Promise.reject(new Error(r.statusText))))
      .then(setHealth)
      .catch((e: unknown) => setHealthError(String(e)));
  }, []);

  useEffect(() => {
    if (!runId) return;
    return connectRunStream(runId, { onEvent: addEvent, onState: setConnection });
  }, [runId, addEvent, setConnection]);

  const startRun = async () => {
    const res = await fetch("/api/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ task, mode }),
    });
    const run = (await res.json()) as { id: string };
    setRun(run.id);
  };

  const injectStatus = async () => {
    if (!runId) return;
    const agent: AgentRole = AGENT_ROLES[Math.floor(Math.random() * AGENT_ROLES.length)]!;
    const status = STATUSES[Math.floor(Math.random() * STATUSES.length)]!;
    await fetch(`/api/dev/runs/${runId}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type: "agent_status", payload: { agent, status } }),
    });
  };

  return (
    <main className="page">
      <header>
        <h1>Aceternal</h1>
        <p className="muted">Milestone 1: skeleton check</p>
      </header>

      <section className="card">
        <h2>Backend health</h2>
        {healthError && <p className="bad">Backend unreachable: {healthError}</p>}
        {health && (
          <ul>
            <li>
              Status: <span className="good">{health.status}</span> (v{health.version})
            </li>
            <li>
              Engine: {health.engine.engine} / model {health.engine.model}
            </li>
            <li className={health.engine.cli_found ? "good" : "bad"}>{health.engine.detail}</li>
          </ul>
        )}
      </section>

      <section className="card">
        <h2>Run</h2>
        <div className="row">
          <input value={task} onChange={(e) => setTask(e.target.value)} aria-label="Task" />
          <select value={mode} onChange={(e) => setMode(e.target.value as ProcessMode)} aria-label="Mode">
            <option value="waterfall">Waterfall</option>
            <option value="agile">Agile</option>
          </select>
          <button onClick={startRun}>Start test run</button>
          <button onClick={injectStatus} disabled={!runId}>
            Inject agent_status
          </button>
        </div>
        <p className="muted">
          Run: {runId ?? "none"} · WebSocket: <span className={`ws-${connection}`}>{connection}</span>
        </p>
      </section>

      <section className="card">
        <h2>Event stream ({events.length})</h2>
        <ol className="events">
          {events.map((e) => (
            <li key={e.seq}>
              <code>#{e.seq}</code> <strong>{e.type}</strong> {describe(e)}
            </li>
          ))}
        </ol>
      </section>
    </main>
  );
}

function describe(e: AceternalEvent): string {
  switch (e.type) {
    case "run_started":
      return `${e.payload.mode}: ${e.payload.task}`;
    case "agent_status":
      return `${e.payload.agent} → ${e.payload.status}`;
    default:
      return JSON.stringify(e.payload);
  }
}
