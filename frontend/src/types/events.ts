/**
 * Typed event stream: backend -> frontend.
 *
 * MUST mirror backend/app/events.py exactly. The 3D office is driven only by
 * these events. `AceternalEvent` is a discriminated union on `type`, so a
 * `switch (event.type)` narrows `event.payload` automatically.
 */

// --- Shared vocabulary ------------------------------------------------------

/** The five Experiment Mode roles. */
export const AGENT_ROLES = ["analyst", "architect", "developer", "tester", "reviewer"] as const;
export type AgentRole = (typeof AGENT_ROLES)[number];
/** Build Mode adds Ace, the lead. */
export const TEAM_ROLES = ["ace", ...AGENT_ROLES] as const;
export type TeamRole = (typeof TEAM_ROLES)[number];

/** Who an event is about: stable id, role, display name (any number of agents). */
export interface AgentRef {
  id: string;
  role: TeamRole;
  name: string;
}

export type ProcessMode = "waterfall" | "agile";
export type AgentStatus = "idle" | "thinking" | "tool" | "blocked" | "done";
export type Recipient = AgentRef | "team" | "manager";
export type BacklogStatus = "todo" | "doing" | "done";
export type Verdict = "approve" | "reject";
export type RunOutcome = "success" | "failed" | "stopped";

// --- Payloads ---------------------------------------------------------------

export interface RunStartedPayload {
  task: string;
  mode: ProcessMode;
}

export interface AgentStatusPayload {
  agent: AgentRef;
  status: AgentStatus;
}

/** An image sent with a message; the file is served at /api/attachments/<id>. */
export interface AttachmentRef {
  id: string;
  name: string;
  media_type: string;
  width: number;
  height: number;
}

export interface AgentMessagePayload {
  from: AgentRef;
  to: Recipient;
  summary: string;
  full_text: string;
  /** Optional: absent on events recorded before images existed. */
  attachments?: AttachmentRef[];
}

export interface PhaseChangedPayload {
  phase: string;
}

export interface SprintPayload {
  sprint: number;
  backlog_items: string[];
}

export interface StandupEntry {
  agent: AgentRef;
  update: string;
}

export interface StandupPayload {
  updates: StandupEntry[];
}

export interface BacklogItem {
  id: string;
  title: string;
  status: BacklogStatus;
  priority: number;
}

export interface BacklogUpdatedPayload {
  items: BacklogItem[];
}

export interface ToolCallPayload {
  agent: AgentRef;
  tool: string;
  args_summary: string;
}

export interface ToolResultPayload {
  agent: AgentRef;
  tool: string;
  result_summary: string;
}

export interface FileChangedPayload {
  path: string;
  agent: AgentRef;
  commit: string;
  additions: number;
  deletions: number;
}

export interface TestsResultPayload {
  passed: number;
  failed: number;
  coverage: number | null;
}

export interface BugFoundPayload {
  id: string;
  description: string;
  test_name: string;
}

export interface BugFixedPayload {
  id: string;
}

export interface ReviewVerdictPayload {
  verdict: Verdict;
  reasons: string[];
}

export interface ApprovalRequestPayload {
  agent: AgentRef;
  action: string;
  reason: string;
}

export interface MetricsSnapshot {
  tests_passed: number | null;
  tests_failed: number | null;
  coverage: number | null;
  quality_score: number | null;
  bugs_open: number | null;
  fix_rounds: number | null;
  sprint: number | null;
  llm_calls: number | null;
  elapsed_s: number | null;
}

export interface MetricsUpdatePayload {
  metrics: MetricsSnapshot;
}

export interface RunCompletedPayload {
  metrics: MetricsSnapshot;
  outcome: RunOutcome;
}

// --- Build Mode (Section 14.9: new types only) -------------------------------

export type Engine = "claude" | "ollama";
export type SessionEntryKind =
  | "user"
  | "turn_started"
  | "text"
  | "thinking"
  | "tool_use"
  | "tool_result"
  | "turn_completed"
  | "error"
  | "system";

export interface AgentHiredPayload {
  agent: AgentRef;
  engine: Engine;
  model: string;
}

export interface AgentRemovedPayload {
  agent: AgentRef;
}

export type TaskStatus = "todo" | "doing" | "done";
export const TASK_COLUMNS: { status: TaskStatus; label: string }[] = [
  { status: "todo", label: "To do" },
  { status: "doing", label: "Doing" },
  { status: "done", label: "Done" },
];

export interface TaskView {
  id: string;
  title: string;
  description: string;
  status: TaskStatus;
  assignee: AgentRef | null;
  depends_on: string[];
  order: number;
}

export interface TaskPayload {
  task: TaskView;
}

export interface TaskDeletedPayload {
  id: string;
}

// --- Missions (H2) and approvals ---------------------------------------------

export type MissionProcess = "free" | "agile" | "waterfall";
export type MissionStatus = "running" | "paused" | "wrapping_up" | "completed" | "stopped";
export type MissionOutcome = "success" | "budget" | "stalled" | "stopped" | "failed";

export interface MissionBrief {
  agent: AgentRef;
  instructions: string;
  attachments?: AttachmentRef[];
}

export interface MissionView {
  id: string;
  goal: string;
  process: MissionProcess;
  status: MissionStatus;
  outcome: MissionOutcome | null;
  briefs: MissionBrief[];
  turns_used: number;
  turn_budget: number;
  summary: string | null;
  /** Images attached to the goal. */
  attachments?: AttachmentRef[];
}

export interface MissionPayload {
  mission: MissionView;
}

export interface PreviewReadyPayload {
  agent: AgentRef;
  url: string;
  command: string;
}

export interface PreviewStoppedPayload {
  agent: AgentRef;
  url: string;
  reason: string;
}

export interface MergeCompletedPayload {
  task_id: string;
  ref: string;
  branch: string;
  agent: AgentRef | null;
  ok: boolean;
  conflicts: string[];
  detail: string;
}

export interface CircuitBreakerPayload {
  agent: AgentRef;
  level: "steer" | "pause" | "stop" | "released";
  reason: string;
}

export interface ApprovalResolvedPayload {
  agent: AgentRef;
  action: string;
  decision: "approved" | "denied" | "always" | "timeout";
}

export interface SessionEntryPayload {
  agent: AgentRef;
  kind: SessionEntryKind;
  text: string;
  tool: string | null;
  tool_use_id: string | null;
  is_error: boolean;
  /** turn_completed: cost_usd, num_turns, duration_ms, usage */
  data: Record<string, unknown> | null;
}

// --- Envelope + discriminated union -----------------------------------------

export interface EventPayloadMap {
  run_started: RunStartedPayload;
  agent_status: AgentStatusPayload;
  agent_message: AgentMessagePayload;
  phase_changed: PhaseChangedPayload;
  sprint_started: SprintPayload;
  sprint_ended: SprintPayload;
  standup: StandupPayload;
  backlog_updated: BacklogUpdatedPayload;
  tool_call: ToolCallPayload;
  tool_result: ToolResultPayload;
  file_changed: FileChangedPayload;
  tests_result: TestsResultPayload;
  bug_found: BugFoundPayload;
  bug_fixed: BugFixedPayload;
  review_verdict: ReviewVerdictPayload;
  approval_request: ApprovalRequestPayload;
  metrics_update: MetricsUpdatePayload;
  run_completed: RunCompletedPayload;
  agent_hired: AgentHiredPayload;
  agent_removed: AgentRemovedPayload;
  task_created: TaskPayload;
  task_updated: TaskPayload;
  task_deleted: TaskDeletedPayload;
  session_entry: SessionEntryPayload;
  mission_started: MissionPayload;
  mission_updated: MissionPayload;
  mission_completed: MissionPayload;
  approval_resolved: ApprovalResolvedPayload;
  circuit_breaker: CircuitBreakerPayload;
  merge_completed: MergeCompletedPayload;
  preview_ready: PreviewReadyPayload;
  preview_stopped: PreviewStoppedPayload;
}

/**
 * A live-only WebSocket frame (not an event: never stored or replayed): text
 * an agent is writing right now, streamed before the final message arrives.
 */
export interface LiveDelta {
  live: "delta";
  run_id: string;
  agent: AgentRef;
  block: "text" | "thinking";
  text: string;
}

export type EventType = keyof EventPayloadMap;

export type EventOf<T extends EventType> = {
  run_id: string;
  seq: number;
  /** ISO-8601 UTC timestamp */
  timestamp: string;
  type: T;
  payload: EventPayloadMap[T];
};

export type AceternalEvent = { [T in EventType]: EventOf<T> }[EventType];
