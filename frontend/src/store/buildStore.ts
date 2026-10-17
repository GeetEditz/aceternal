import { create } from "zustand";
import { api, type Agent, type Health, type Project } from "@/build/api";

/**
 * Build Mode data shared by the layout and the project pages. What is on
 * screen (which project, which drawer) lives in the URL, not here.
 */
interface BuildState {
  health: Health | null;
  projects: Project[];
  project: Project | null;
  agents: Agent[];
  /** Who the input bar talks to (defaults to Ace). */
  selectedAgentId: string | null;
  error: string | null;

  loadHealth: () => Promise<void>;
  loadProjects: () => Promise<void>;
  openProject: (projectId: string) => Promise<Project | null>;
  refreshAgents: () => Promise<void>;
  selectAgent: (agentId: string | null) => void;
  setError: (error: string | null) => void;
}

export const useBuildStore = create<BuildState>((set, get) => ({
  health: null,
  projects: [],
  project: null,
  agents: [],
  selectedAgentId: null,
  error: null,

  loadHealth: async () => {
    try {
      set({ health: await api.health() });
    } catch {
      set({ error: "Backend unreachable on :8000" });
    }
  },

  loadProjects: async () => {
    try {
      set({ projects: await api.projects() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  openProject: async (projectId) => {
    if (get().project?.id === projectId) return get().project;
    let project = get().projects.find((p) => p.id === projectId) ?? null;
    if (!project) {
      try {
        project = await api.project(projectId);
      } catch {
        set({ project: null, agents: [] });
        return null;
      }
    }
    set({ project, agents: [], selectedAgentId: null });
    await get().refreshAgents();
    return project;
  },

  refreshAgents: async () => {
    const project = get().project;
    if (!project) return;
    try {
      const agents = await api.agents(project.id);
      if (get().project?.id !== project.id) return;
      // Keep a valid selection: default to Ace (or the first agent).
      const selected = agents.some((a) => a.id === get().selectedAgentId)
        ? get().selectedAgentId
        : (agents.find((a) => a.role === "ace") ?? agents[0])?.id ?? null;
      set({ agents, selectedAgentId: selected });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  selectAgent: (selectedAgentId) => set({ selectedAgentId }),
  setError: (error) => set({ error }),
}));
