import { create } from "zustand";
import { api, type Agent, type Health, type Project } from "@/build/api";

interface BuildState {
  health: Health | null;
  projects: Project[];
  project: Project | null;
  agents: Agent[];
  selectedAgentId: string | null;
  drawerOpen: boolean;
  error: string | null;

  init: () => Promise<void>;
  loadProjects: () => Promise<void>;
  openProject: (project: Project) => Promise<void>;
  refreshAgents: () => Promise<void>;
  selectAgent: (agentId: string | null) => void;
  setDrawerOpen: (open: boolean) => void;
  setError: (error: string | null) => void;
}

const LAST_PROJECT_KEY = "aceternal.lastProject";

function remember(projectId: string): void {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, projectId);
  } catch {
    /* storage unavailable */
  }
}

function recall(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}

export const useBuildStore = create<BuildState>((set, get) => ({
  health: null,
  projects: [],
  project: null,
  agents: [],
  selectedAgentId: null,
  drawerOpen: false,
  error: null,

  init: async () => {
    api.health().then((health) => set({ health })).catch(() => set({ error: "Backend unreachable on :8000" }));
    await get().loadProjects();
    const last = recall();
    const project = get().projects.find((p) => p.id === last);
    if (project) await get().openProject(project);
  },

  loadProjects: async () => {
    try {
      set({ projects: await api.projects() });
    } catch (e) {
      set({ error: String(e) });
    }
  },

  openProject: async (project) => {
    remember(project.id);
    set({ project, agents: [], selectedAgentId: null, drawerOpen: false });
    await get().refreshAgents();
    const first = get().agents[0];
    if (first) set({ selectedAgentId: first.id });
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
  setDrawerOpen: (drawerOpen) => set({ drawerOpen }),
  setError: (error) => set({ error }),
}));
