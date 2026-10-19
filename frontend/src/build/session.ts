import type { AceternalEvent, SessionEntryPayload } from "@/types/events";

export interface SessionLine extends SessionEntryPayload {
  seq: number;
  timestamp: string;
}

/** All session entries of one agent, in order. */
export function sessionLines(events: AceternalEvent[], agentId: string): SessionLine[] {
  const lines: SessionLine[] = [];
  for (const e of events) {
    if (e.type === "session_entry" && e.payload.agent.id === agentId) {
      lines.push({ ...e.payload, seq: e.seq, timestamp: e.timestamp });
    }
  }
  return lines;
}

/** An agent is working if its last turn_started has no turn_completed/error after it. */
export function isWorking(lines: SessionLine[]): boolean {
  for (let i = lines.length - 1; i >= 0; i--) {
    const kind = lines[i]!.kind;
    if (kind === "turn_completed" || kind === "error") return false;
    if (kind === "turn_started") return true;
  }
  return false;
}

/** The latest assistant text or tool step, for "what is it doing right now". */
export function currentActivity(lines: SessionLine[]): string | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (l.kind === "tool_use") return `${l.tool} ${l.text}`;
    if (l.kind === "text" || l.kind === "thinking") return l.text.split("\n")[0] ?? null;
    if (l.kind === "turn_started" || l.kind === "user") return "thinking…";
  }
  return null;
}

/** Task numbers ("T3") in creation order, as the backend numbers them. */
export function taskNumbers(events: AceternalEvent[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of events) if (e.type === "task_created" && !out.has(e.payload.task.id)) out.set(e.payload.task.id, out.size + 1);
  return out;
}

/** The task an agent is on: its latest task in Doing. */
export function currentTask(events: AceternalEvent[], agentId: string): { id: string; title: string; ref: string } | null {
  const latest = new Map<string, { status: string; assignee: string | null; title: string }>();
  for (const e of events) {
    if (e.type === "task_created" || e.type === "task_updated") {
      const t = e.payload.task;
      latest.delete(t.id);
      latest.set(t.id, { status: t.status, assignee: t.assignee?.id ?? null, title: t.title });
    } else if (e.type === "task_deleted") latest.delete(e.payload.id);
  }
  const numbers = taskNumbers(events);
  let found: { id: string; title: string; ref: string } | null = null;
  for (const [id, t] of latest) if (t.status === "doing" && t.assignee === agentId) found = { id, title: t.title, ref: `T${numbers.get(id) ?? "?"}` };
  return found;
}

function fileName(path: string): string {
  return path.split(/[\/]/).pop() || path;
}

function teamInput(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/** One short phrase for a tool step: "Writing app.js", "Running npm test", "Messaging Tess". */
export function describeStep(tool: string, text: string): string {
  switch (tool) {
    case "Write": return `Writing ${fileName(text)}`;
    case "Edit": case "MultiEdit": return `Editing ${fileName(text)}`;
    case "Read": return `Reading ${fileName(text)}`;
    case "Glob": case "Grep": return `Searching ${text}`;
    case "Bash": case "PowerShell": return `Running ${text}`;
    case "mcp__team__send_message": return `Messaging ${String(teamInput(text).to ?? "the team")}`;
    case "mcp__team__create_task": return "Planning tasks";
    case "mcp__team__update_task": return "Updating the board";
    case "mcp__team__list_tasks": return "Checking the board";
    case "mcp__team__read_inbox": return "Reading the inbox";
    case "mcp__team__request_review": return "Asking for a review";
    case "mcp__team__submit_review": return "Reviewing the work";
    case "mcp__team__ask_manager": return "Asking you a question";
    case "mcp__team__remember": case "mcp__team__recall": return "Checking notes";
    default: return `${tool.replace(/^mcp__\w+__/, "")} ${text}`.trim();
  }
}

export type AgentState = "working" | "queued" | "approval" | "idle" | "error";

/** Where an agent is right now: working, waiting for a slot, waiting for you, idle. */
export function agentState(lines: SessionLine[]): AgentState {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    const data = (l.data ?? {}) as { queued?: boolean; approval?: string };
    if (l.kind === "system" && data.approval) return "approval";
    if (l.kind === "system" && data.queued) return "queued";
    if (l.kind === "turn_completed") return "idle";
    if (l.kind === "error") return "error";
    if (l.kind === "turn_started" || l.kind === "tool_use" || l.kind === "text" || l.kind === "thinking") return "working";
  }
  return "idle";
}

/** "Writing app.js · T3": what the agent card shows while it works. */
export function doingNow(lines: SessionLine[], task: { ref: string } | null): string {
  const state = agentState(lines);
  if (state === "queued") return "Queued: waiting for a free slot";
  if (state === "approval") return "Waiting for your approval";
  let phrase = "Thinking…";
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (l.kind === "tool_use" && l.tool) {
      phrase = describeStep(l.tool, l.text);
      break;
    }
    if (l.kind === "turn_started") break;
  }
  return task ? `${phrase} · ${task.ref}` : phrase;
}
