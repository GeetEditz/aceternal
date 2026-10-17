import type { AceternalEvent, SessionEntryPayload } from "@/types/events";

export interface SessionLine extends SessionEntryPayload {
  seq: number;
  timestamp: string;
}

/** All session entries of one agent, in order. */
export function sessionLines(events: AceternalEvent[], agentId: string): SessionLine[] {
  const lines: SessionLine[] = [];
  for (const e of events) {
    if (e.type === "session_entry" && e.payload.agent_id === agentId) {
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
