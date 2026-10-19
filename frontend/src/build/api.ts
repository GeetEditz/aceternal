/** Typed REST client for Build Mode (backend/app/build/api.py). */

export interface Project {
  id: string;
  name: string;
  path: string;
  run_id: string;
  created_at: string;
  last_opened_at: string;
}

export type BuildRole = "ace" | "analyst" | "architect" | "developer" | "tester" | "reviewer";
export const BUILD_ROLES: BuildRole[] = ["ace", "analyst", "architect", "developer", "tester", "reviewer"];

export interface Agent {
  id: string;
  project_id: string;
  name: string;
  role: string;
  engine: string;
  model: string;
  session_id: string;
  session_started: boolean;
  /** Its own git worktree (relative to the project), or "" for the project folder. */
  workdir: string;
  status: "idle" | "working" | "error";
  turns: number;
  cost_usd: number;
  busy: boolean;
  /** Can its model see images? null = unknown (Ollama not reachable). */
  vision: boolean | null;
  /** Held by the circuit breaker (paused or stopped), with why. */
  held: { level: "pause" | "stop"; reason: string } | null;
}

export interface UploadedAttachment extends AttachmentRef {
  size: number;
  url: string;
}

export const attachmentUrl = (id: string) => `/api/attachments/${id}`;

export interface CodeBranch {
  name: string;
  head: string;
  date: string;
  subject: string;
  agent: AgentRef | null;
  task: { id: string; ref: string; title: string } | null;
  ahead: number;
  behind: number;
  main: boolean;
}
export interface CodeCommit { sha: string; short: string; author: string; date: string; subject: string; files: number; additions: number; deletions: number }
export interface DiffFile { path: string; old_path: string; status: "added" | "deleted" | "modified" | "renamed"; additions: number; deletions: number; binary: boolean; patch: string }
export interface PreviewInfo { id: string; agent: AgentRef; command: string; port: number | null; url: string | null; status: "starting" | "ready" | "stopped" | "failed"; started_at: number; exposed: boolean }

const qs = (params: Record<string, string | undefined | null>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `?${s}` : "";
};

export interface RunInfo {
  id: string;
  task: string;
  mode: "waterfall" | "agile";
  kind: "live" | "fake" | "replay";
  status: string;
  speed: number;
  replay_of: string | null;
  race_id: string | null;
  created_at: string;
}

export type { TaskView } from "@/types/events";
import type { AgentRef, AttachmentRef, MissionProcess, MissionView, TaskStatus, TaskView } from "@/types/events";

/** A board card as the REST API returns it: the event's TaskView plus board extras. */
export interface TaskRow extends TaskView {
  /** Short per-project number: "T3". */
  number: number;
  /** Dependencies that are not done yet (blocked while non-empty). */
  blocked_by: string[];
  mission_id: string | null;
  created_by: string;
}

export interface TaskHistoryItem {
  at: string;
  actor: AgentRef | "manager" | "system";
  action: "created" | "status" | "assigned" | "edited" | "note" | "review_requested";
  detail: string;
}

export interface Mission extends MissionView {
  project_id: string;
  created_at: string;
  finished_at: string | null;
}

export interface MissionDefaults {
  briefs: { agent: AgentRef; instructions: string }[];
  turn_budget: number;
  has_lead: boolean;
}

export interface PendingApproval {
  id: string;
  agent: AgentRef | null;
  tool: string;
  action: string;
  reason: string;
  /** e.g. a preview that may be reachable from other computers. */
  warning: string | null;
}

export interface DirListing {
  path: string;
  parent: string | null;
  dirs: string[];
}

export interface Health {
  status: "ok";
  version: string;
  engine: { engine: string; model: string; cli_found: boolean; logged_in: boolean | null; detail: string };
}

/** A failed API call: `message` is readable; `code` / `data` carry structured details (e.g. no_vision). */
export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string | null = null, readonly data: Record<string, unknown> = {}) {
    super(message);
  }
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.headers ?? (init?.body ? { "Content-Type": "application/json" } : undefined),
  });
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`;
    let code: string | null = null;
    let data: Record<string, unknown> = {};
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === "string") message = body.detail;
      else if (body.detail && typeof body.detail === "object" && "message" in body.detail) {
        data = body.detail as Record<string, unknown>;
        message = String(data.message);
        code = typeof data.code === "string" ? data.code : null;
      }
    } catch {
      /* keep status text */
    }
    throw new ApiError(message, res.status, code, data);
  }
  return (await res.json()) as T;
}

const post = <T>(url: string, body: unknown = {}) => request<T>(url, { method: "POST", body: JSON.stringify(body) });

export const api = {
  health: () => request<Health>("/api/health"),
  projects: () => request<Project[]>("/api/projects"),
  project: (id: string) => request<Project>(`/api/projects/${id}`),
  runs: (raceId?: string) => request<RunInfo[]>(`/api/runs${raceId ? `?race_id=${encodeURIComponent(raceId)}` : ""}`),
  run: (id: string) => request<RunInfo>(`/api/runs/${id}`),
  fakeRun: (mode: "waterfall" | "agile", speed: number) => post<RunInfo>("/api/fake/runs", { mode, speed }),
  fakeRace: (speed: number) => post<{ race_id: string; waterfall: RunInfo; agile: RunInfo }>("/api/fake/race", { speed }),
  replay: (runId: string, speed: number) => post<RunInfo>(`/api/runs/${runId}/replay`, { speed }),
  createProject: (name: string, parent_dir?: string) => post<Project>("/api/projects", { name, parent_dir }),
  openProject: (path: string) => post<Project>("/api/projects/open", { path }),
  dirs: (path?: string) => request<DirListing>(`/api/fs/dirs${path ? `?path=${encodeURIComponent(path)}` : ""}`),
  agents: (projectId: string) => request<Agent[]>(`/api/projects/${projectId}/agents`),
  hire: (projectId: string, name: string, role: BuildRole, engine?: "claude" | "ollama", model?: string) =>
    post<Agent>(`/api/projects/${projectId}/agents`, { name, role, engine, model }),
  updateAgent: (agentId: string, body: Partial<{ name: string; engine: "claude" | "ollama"; model: string }>) =>
    request<Agent>(`/api/agents/${agentId}`, { method: "PATCH", body: JSON.stringify(body) }),
  message: (agentId: string, text: string, attachments: string[] = []) =>
    post<{ queued: boolean }>(`/api/agents/${agentId}/messages`, { text, attachments }),
  upload: (projectId: string, file: Blob, name: string) =>
    request<UploadedAttachment>(`/api/projects/${projectId}/attachments`, {
      method: "POST",
      body: file,
      headers: { "Content-Type": file.type || "application/octet-stream", "X-Filename": encodeURIComponent(name).slice(0, 200) },
    }),
  ollamaModels: () => request<{ status: "ok" | "missing" | "error"; models: { name: string; size: number | null }[] }>("/api/setup/ollama/models"),
  stop: (agentId: string) => post<{ stopped: boolean }>(`/api/agents/${agentId}/stop`),
  resume: (agentId: string) => post<{ resumed: boolean }>(`/api/agents/${agentId}/resume`),
  codeBranches: (projectId: string) => request<{ git: boolean; main: string | null; branches: CodeBranch[] }>(`/api/projects/${projectId}/code/branches`),
  codeTree: (projectId: string, ref?: string | null) => request<{ ref: string | null; files: string[] }>(`/api/projects/${projectId}/code/tree${qs({ ref })}`),
  codeFile: (projectId: string, path: string, ref?: string | null) =>
    request<{ path: string; binary: boolean; text: string; truncated: boolean; size: number }>(`/api/projects/${projectId}/code/file${qs({ path, ref })}`),
  codeCommits: (projectId: string, ref?: string | null) => request<CodeCommit[]>(`/api/projects/${projectId}/code/commits${qs({ ref })}`),
  codeDiff: (projectId: string, opts: { ref?: string | null; commit?: string | null }) =>
    request<{ title: string; files: DiffFile[]; truncated: boolean }>(`/api/projects/${projectId}/code/diff${qs(opts)}`),
  previews: (projectId: string) => request<PreviewInfo[]>(`/api/projects/${projectId}/previews`),
  stopPreview: (previewId: string) => post<{ stopped: boolean }>(`/api/previews/${previewId}/stop`),
  fire: (agentId: string) => request<{ removed: boolean }>(`/api/agents/${agentId}`, { method: "DELETE" }),
  tasks: (projectId: string) => request<TaskRow[]>(`/api/projects/${projectId}/tasks`),
  taskHistory: (taskId: string) => request<TaskHistoryItem[]>(`/api/tasks/${taskId}/history`),
  missions: (projectId: string) => request<Mission[]>(`/api/projects/${projectId}/missions`),
  missionDefaults: (projectId: string) => request<MissionDefaults>(`/api/projects/${projectId}/missions/defaults`),
  startMission: (projectId: string, body: { goal: string; process: MissionProcess; briefs: { agent_id: string; instructions: string; attachments?: string[] }[]; turn_budget?: number; attachments?: string[]; text_only_ok?: boolean }) =>
    post<Mission>(`/api/projects/${projectId}/missions`, body),
  missionAction: (missionId: string, action: "pause" | "resume" | "stop") => post<Mission>(`/api/missions/${missionId}/${action}`),
  approvals: (projectId: string) => request<PendingApproval[]>(`/api/projects/${projectId}/approvals`),
  decide: (approvalId: string, decision: "approved" | "denied" | "always") => post<{ ok: boolean }>(`/api/approvals/${approvalId}`, { decision }),
  deleteProject: (projectId: string) => request<{ deleted: boolean; files_kept: string }>(`/api/projects/${projectId}`, { method: "DELETE" }),
  createTask: (projectId: string, body: { title: string; status: TaskStatus; description?: string; assignee_id?: string | null }) =>
    post<TaskView>(`/api/projects/${projectId}/tasks`, body),
  updateTask: (taskId: string, body: Partial<{ title: string; description: string; status: TaskStatus; assignee_id: string; order: number }>) =>
    request<TaskView>(`/api/tasks/${taskId}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteTask: (taskId: string) => request<{ deleted: boolean }>(`/api/tasks/${taskId}`, { method: "DELETE" }),
};
