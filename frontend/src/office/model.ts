/**
 * Office model: a pure function from the event stream to what the office shows.
 *
 * The 3D scene is driven only by events (spec 2.6). `applyEvent` folds one
 * event into the state; `live` is false while catching up on history, so
 * transient effects (speech bubbles, celebrations, walk-ins) are skipped and
 * the scene simply lands in the right place.
 */

import type { AceternalEvent, AgentRef, AgentStatus, ProcessMode } from "@/types/events";
import type { PropId } from "./layout";

export type Spot =
  | { kind: "desk" }
  | { kind: "prop"; prop: PropId }
  | { kind: "door" }
  /**
   * Talking to a teammate at their desk (seat, who), or at the Manager's door (seat -1).
   * `roll`: Developer and Tester pairing; the visitor rolls over on their chair.
   */
  | { kind: "visit"; seat: number; who?: string; roll?: boolean }
  /** A team message: standing in the stand-up circle with whoever is free. */
  | { kind: "huddle"; slot: number; of: number };
export type Mood = "normal" | "celebrate" | "frustrated";
export type Presence = "entering" | "here" | "leaving";

export interface Bubble {
  text: string;
  at: number; // ms timestamp when it appears (may be a moment ahead)
  /** How long it stays up (default BUBBLE_MS); longer while walking over to talk. */
  ms?: number;
  /** The message came with images: the bubble shows a small image icon. */
  image?: boolean;
}

export interface OfficeAgent {
  ref: AgentRef;
  seat: number;
  status: AgentStatus;
  spot: Spot;
  presence: Presence;
  bubble: Bubble | null;
  mood: Mood;
  moodAt: number;
  activity: string | null;
}

/** A sticky note on the board wall: To do / Doing / Done. */
export interface BoardNote {
  id: string;
  title: string;
  column: "todo" | "doing" | "done";
  /** Role of the assignee, for the note's colour stripe. */
  role: AgentRef["role"] | null;
  order: number;
}

/**
 * The sprint clock (and the day/night cycle it drives): a sprint in Agile
 * runs, or a mission in Build Mode. `at` / `endedAt` are scene times (ms);
 * -Infinity means "long ago" (seen while catching up on history).
 */
export interface SprintClock {
  label: string;
  at: number;
  ended: boolean;
  endedAt: number;
  /** Build Mode: after a mission's evening, a new day dawns at this time. */
  dawnAt?: number;
}

/** A handoff document on its way (the Tower drops it down the chute). */
export interface DocDrop {
  key: string;
  fromRole: string;
  toRole: string; // a role, "team" or "manager"
  at: number;
}

/** A bug found in testing (glowing, crawling) until it is fixed (confetti). */
export interface Bug {
  id: string;
  at: number;
  fixedAt: number | null;
}

export interface OfficeState {
  mode: ProcessMode | "build" | null;
  phase: string | null;
  agents: Record<string, OfficeAgent>;
  outcome: "success" | "failed" | "stopped" | null;
  board: Record<string, BoardNote>;
  clock: SprintClock | null;
  /** Handoffs in flight (live only; the scene shows the newest few). */
  docs: DocDrop[];
  bugs: Record<string, Bug>;
  /** The Reviewer's stamp. */
  verdict: { verdict: "approve" | "reject"; at: number } | null;
  /** Live previews (dev servers) by agent id: their URL. */
  previews: Record<string, string>;
}

export const BUBBLE_MS = 4500;
export const MOOD_MS = 2600;
const BUBBLE_CHARS = 90;

const ACKS = ["Got it!", "On it.", "Okay, thanks!", "Will do.", "Sounds good."];
const TALK_BUBBLE_MS = 11_000;
/** Dusk (4.5 s) plus a moment of night before the next sprint's dawn. */
export const NIGHT_BREAK_MS = 7000;
export const MISSION_EVENING_MS = 30_000;

/** Put people in the stand-up circle (free ones only: a working agent stays at their desk). */
function huddle(crowd: OfficeAgent[]): void {
  const free = crowd.filter((a) => a.presence !== "leaving" && (a.spot.kind === "desk" || a.spot.kind === "huddle"));
  free.forEach((a, slot) => (a.spot = { kind: "huddle", slot, of: free.length }));
}

/** Visits and huddles last until the walker is done talking (the scene calls visitDone). */
function away(a: OfficeAgent): boolean {
  return a.spot.kind === "visit" || a.spot.kind === "huddle";
}

/** Back to the desk, unless the agent is still away talking. */
function settle(a: OfficeAgent): void {
  if (!away(a)) a.spot = { kind: "desk" };
}

export const emptyOffice = (): OfficeState => ({
  mode: null, phase: null, agents: {}, outcome: null, board: {}, clock: null, docs: [], bugs: {}, verdict: null, previews: {},
});
/** At most this many documents are in the air at once (20x replays stay calm). */
export const MAX_DOCS = 4;

const PAIR = new Set(["developer", "tester"]);

/** Board column for a task or backlog status (older five-column names fold in). */
export function boardColumn(status: string): BoardNote["column"] {
  if (status === "done") return "done";
  if (status === "doing" || status === "in_progress" || status === "review") return "doing";
  return "todo";
}

/** Which piece of equipment a tool lives at (Section 9 "Shared props"). */
export function propForTool(tool: string): PropId | null {
  const t = tool.toLowerCase();
  if (t === "run_tests" || t === "bash" || t === "powershell") return "test_runner";
  if (t === "quality_report") return "scanner";
  if (["read", "write", "edit", "multiedit", "glob", "grep", "ls", "notebookedit", "read_file", "write_file",
       "list_files", "get_diff"].includes(t)) return "cabinet";
  return null;
}

export function bubbleText(text: string): string {
  const first = text.trim().split("\n").find((l) => l.trim()) ?? "";
  const plain = first.replace(/[#*`>]/g, "").trim();
  return plain.length > BUBBLE_CHARS ? plain.slice(0, BUBBLE_CHARS - 1).trimEnd() + "…" : plain;
}

function freeSeat(state: OfficeState): number {
  const taken = new Set(Object.values(state.agents).filter((a) => a.presence !== "leaving").map((a) => a.seat));
  let i = 0;
  while (taken.has(i)) i++;
  return i;
}

function ensure(state: OfficeState, ref: AgentRef, live: boolean, entering = false): OfficeAgent {
  const existing = state.agents[ref.id];
  if (existing && existing.presence !== "leaving") {
    if (existing.ref.name !== ref.name) existing.ref = ref;
    return existing;
  }
  const agent: OfficeAgent = {
    ref,
    seat: freeSeat(state),
    status: "idle",
    spot: { kind: "desk" },
    presence: live && entering ? "entering" : "here",
    bubble: null,
    mood: "normal",
    moodAt: 0,
    activity: null,
  };
  state.agents[ref.id] = agent;
  return agent;
}

function say(agent: OfficeAgent, text: string, live: boolean, now: number): void {
  const t = bubbleText(text);
  if (live && t) agent.bubble = { text: t, at: now };
}

function feel(agent: OfficeAgent, mood: Mood, live: boolean, now: number): void {
  if (live) {
    agent.mood = mood;
    agent.moodAt = now;
  }
}

/** Fold one event into a (shallow-copied) state. */
export function applyEvent(prev: OfficeState, e: AceternalEvent, live: boolean, now: number): OfficeState {
  const state: OfficeState = { ...prev, agents: { ...prev.agents } };
  // Copy-on-write for the agents this event touches.
  const touch = (ref: AgentRef, entering = false) => {
    const before = state.agents[ref.id];
    if (before) state.agents[ref.id] = { ...before };
    return ensure(state, ref, live, entering);
  };

  switch (e.type) {
    case "run_started":
      state.mode = e.payload.mode;
      break;
    case "phase_changed":
      state.phase = e.payload.phase;
      break;
    case "task_created":
    case "task_updated": {
      const t = e.payload.task;
      state.board = {
        ...state.board,
        [t.id]: { id: t.id, title: t.title, column: boardColumn(t.status), role: t.assignee?.role ?? null, order: t.order },
      };
      break;
    }
    case "task_deleted": {
      const board = { ...state.board };
      delete board[e.payload.id];
      state.board = board;
      break;
    }
    case "backlog_updated":
      // Experiment Mode (Agile): the sprint backlog drives the same wall.
      state.board = Object.fromEntries(
        e.payload.items.map((i) => [i.id, { id: i.id, title: `${i.id} ${i.title}`, column: boardColumn(i.status), role: null, order: i.priority }]),
      );
      break;
    case "agent_hired":
      state.mode ??= "build";
      touch(e.payload.agent, true);
      break;
    case "agent_removed": {
      const a = state.agents[e.payload.agent.id];
      if (!a) break;
      if (live) state.agents[a.ref.id] = { ...a, presence: "leaving", spot: { kind: "door" }, bubble: null };
      else delete state.agents[a.ref.id];
      break;
    }
    case "agent_status": {
      const a = touch(e.payload.agent);
      a.status = e.payload.status;
      if (e.payload.status !== "tool") settle(a);
      if (e.payload.status === "blocked") feel(a, "frustrated", live, now);
      break;
    }
    case "tool_call": {
      const a = touch(e.payload.agent);
      a.status = "tool";
      a.activity = `${e.payload.tool} ${e.payload.args_summary}`;
      const prop = propForTool(e.payload.tool);
      if (!away(a)) a.spot = prop ? { kind: "prop", prop } : { kind: "desk" };
      break;
    }
    case "tool_result": {
      settle(touch(e.payload.agent));
      break;
    }
    case "preview_ready":
      state.previews = { ...state.previews, [e.payload.agent.id]: e.payload.url };
      break;
    case "preview_stopped": {
      const previews = { ...state.previews };
      delete previews[e.payload.agent.id];
      state.previews = previews;
      break;
    }
    case "circuit_breaker": {
      const a = touch(e.payload.agent);
      if (e.payload.level === "pause" || e.payload.level === "stop") {
        a.status = "blocked";
        feel(a, "frustrated", live, now);
      }
      break;
    }
    case "approval_resolved": {
      const a = touch(e.payload.agent);
      a.status = "thinking";
      a.spot = { kind: "desk" };
      if (e.payload.decision === "denied" || e.payload.decision === "timeout") feel(a, "frustrated", live, now);
      break;
    }
    case "agent_message": {
      const from = touch(e.payload.from);
      say(from, e.payload.summary, live, now);
      if (live) {
        const to = e.payload.to;
        const doc = { key: String(e.seq), fromRole: from.ref.role, toRole: typeof to === "string" ? to : to.role, at: now };
        state.docs = [...state.docs, doc].slice(-MAX_DOCS);
      }
      if (!live || from.presence === "leaving") break;
      // Keep saying it while walking over and talking.
      if (from.bubble) from.bubble = { ...from.bubble, ms: TALK_BUBBLE_MS, image: (e.payload.attachments?.length ?? 0) > 0 };
      const to = e.payload.to;
      if (to === "manager") {
        from.spot = { kind: "visit", seat: -1 };
      } else if (to === "team") {
        // Whoever is free joins the sender in the stand-up circle.
        const crowd = [from, ...Object.values(state.agents)
          .filter((a) => a.ref.id !== from.ref.id && a.presence !== "leaving" && a.spot.kind === "desk" && (a.status === "idle" || a.status === "done"))
          .map((a) => touch(a.ref))];
        crowd.forEach((a, slot) => (a.spot = { kind: "huddle", slot, of: crowd.length }));
      } else {
        const target = state.agents[to.id];
        if (target && target.ref.id !== from.ref.id && target.presence !== "leaving") {
          // Developer and Tester pair up: roll over on the chair instead of walking.
          const roll = PAIR.has(from.ref.role) && PAIR.has(target.ref.role) && from.ref.role !== target.ref.role;
          from.spot = { kind: "visit", seat: target.seat, who: target.ref.id, ...(roll ? { roll: true } : {}) };
          // The recipient answers once the visitor has walked over.
          touch(target.ref).bubble = { text: ACKS[e.seq % ACKS.length]!, at: now + 2600 };
        }
      }
      break;
    }
    case "standup": {
      const crowd = e.payload.updates.map((u) => touch(u.agent));
      e.payload.updates.forEach((u, i) => say(crowd[i]!, u.update, live, now));
      if (live) huddle(crowd);
      break;
    }
    case "sprint_started": {
      // A short night between sprints: the next dawn waits for dusk to pass.
      const prev = state.clock;
      const dawn = live && prev?.ended && prev.endedAt > -Infinity ? Math.max(now, prev.endedAt + NIGHT_BREAK_MS) : now;
      state.clock = { label: `Sprint ${e.payload.sprint}`, at: live ? dawn : -Infinity, ended: false, endedAt: 0 };
      // Everyone gathers in the stand-up circle to kick the sprint off.
      if (live) huddle(Object.values(state.agents).filter((a) => a.presence !== "leaving").map((a) => touch(a.ref)));
      break;
    }
    case "sprint_ended":
      if (state.clock) state.clock = { ...state.clock, ended: true, endedAt: live ? now : -Infinity };
      break;
    case "mission_started":
      // A Waterfall mission works in the Tower; Free and Agile in the Open Studio.
      state.mode = e.payload.mission.process === "waterfall" ? "waterfall" : "build";
      state.clock = { label: e.payload.mission.process === "agile" ? "Sprint 1" : "Mission", at: live ? now : -Infinity, ended: false, endedAt: 0 };
      break;
    case "mission_completed":
      // An evening after the mission, then a new day; in history it is simply day.
      state.clock = live && state.clock ? { ...state.clock, ended: true, endedAt: now, dawnAt: now + MISSION_EVENING_MS } : null;
      break;
    case "approval_request": {
      const a = touch(e.payload.agent);
      a.status = "blocked";
      a.spot = { kind: "prop", prop: "manager" };
      // Knocks on the glass door and asks.
      say(a, `Knock, knock! May I run: ${e.payload.action}`, live, now);
      if (a.bubble) a.bubble = { ...a.bubble, at: now + 2200, ms: 9000 };
      break;
    }
    case "bug_fixed": {
      const bug = state.bugs[e.payload.id];
      if (bug) state.bugs = { ...state.bugs, [bug.id]: { ...bug, fixedAt: live ? now : -Infinity } };
      break;
    }
    case "review_verdict":
      state.verdict = { verdict: e.payload.verdict, at: live ? now : -Infinity };
      break;
    case "bug_found": {
      state.bugs = { ...state.bugs, [e.payload.id]: { id: e.payload.id, at: live ? now : -Infinity, fixedAt: null } };
      // The Developer who wrote it is frustrated for a moment.
      const dev = Object.values(state.agents).find((x) => x.ref.role === "developer");
      if (dev) feel(touch(dev.ref), "frustrated", live, now);
      break;
    }
    case "run_completed":
      state.outcome = e.payload.outcome;
      for (const a of Object.values(state.agents)) {
        const copy = touch(a.ref);
        copy.spot = { kind: "desk" };
        feel(copy, e.payload.outcome === "success" ? "celebrate" : "frustrated", live, now);
      }
      break;
    case "session_entry": {
      state.mode ??= "build";
      const a = touch(e.payload.agent);
      const p = e.payload;
      switch (p.kind) {
        case "turn_started":
          a.status = "thinking";
          settle(a);
          a.activity = "thinking…";
          break;
        case "tool_use": {
          a.status = "tool";
          a.activity = `${p.tool} ${p.text}`;
          const prop = propForTool(p.tool ?? "");
          if (!away(a)) a.spot = prop ? { kind: "prop", prop } : { kind: "desk" };
          break;
        }
        case "tool_result":
          a.status = "thinking";
          settle(a);
          break;
        case "text":
          say(a, p.text, live, now);
          a.activity = bubbleText(p.text);
          break;
        case "turn_completed":
          a.status = "done";
          settle(a);
          a.activity = null;
          break;
        case "error":
          a.status = "blocked";
          settle(a);
          feel(a, "frustrated", live, now);
          break;
        default:
          break;
      }
      break;
    }
    default:
      break;
  }
  return state;
}

/** Called by the scene when a leaving agent has walked out of the door. */
export function removeAgent(prev: OfficeState, id: string): OfficeState {
  if (!prev.agents[id]) return prev;
  const agents = { ...prev.agents };
  delete agents[id];
  return { ...prev, agents };
}

/** Called by the scene when a visit or huddle is over: walk back to the desk. */
export function visitDone(prev: OfficeState, id: string): OfficeState {
  const a = prev.agents[id];
  if (!a || !away(a)) return prev;
  return { ...prev, agents: { ...prev.agents, [id]: { ...a, spot: { kind: "desk" } } } };
}

/** Called by the scene when a new hire has reached their desk. */
export function arrived(prev: OfficeState, id: string): OfficeState {
  const a = prev.agents[id];
  if (!a || a.presence !== "entering") return prev;
  return { ...prev, agents: { ...prev.agents, [id]: { ...a, presence: "here" } } };
}
