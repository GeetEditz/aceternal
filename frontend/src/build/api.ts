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
  status: "idle" | "working" | "error";
  turns: number;
  cost_usd: number;
  busy: boolean;
}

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
import type { TaskStatus, TaskView } from "@/types/events";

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

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: init?.body ? { "Content-Type": "application/json" } : undefined,
  });
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === "string") detail = body.detail;
    } catch {
      /* keep status text */
    }
    throw new Error(detail);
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
  hire: (projectId: string, name: string, role: BuildRole) =>
    post<Agent>(`/api/projects/${projectId}/agents`, { name, role }),
  message: (agentId: string, text: string) => post<{ queued: boolean }>(`/api/agents/${agentId}/messages`, { text }),
  stop: (agentId: string) => post<{ stopped: boolean }>(`/api/agents/${agentId}/stop`),
  fire: (agentId: string) => request<{ removed: boolean }>(`/api/agents/${agentId}`, { method: "DELETE" }),
  tasks: (projectId: string) => request<TaskView[]>(`/api/projects/${projectId}/tasks`),
  deleteProject: (projectId: string) => request<{ deleted: boolean; files_kept: string }>(`/api/projects/${projectId}`, { method: "DELETE" }),
  createTask: (projectId: string, body: { title: string; status: TaskStatus; description?: string; assignee_id?: string | null }) =>
    post<TaskView>(`/api/projects/${projectId}/tasks`, body),
  updateTask: (taskId: string, body: Partial<{ title: string; description: string; status: TaskStatus; assignee_id: string; order: number }>) =>
    request<TaskView>(`/api/tasks/${taskId}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteTask: (taskId: string) => request<{ deleted: boolean }>(`/api/tasks/${taskId}`, { method: "DELETE" }),
};
