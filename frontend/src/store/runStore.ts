import { create } from "zustand";
import type { AceternalEvent } from "../types/events";
import type { ConnectionState } from "../ws/client";

interface RunState {
  runId: string | null;
  connection: ConnectionState;
  events: AceternalEvent[];
  setRun: (runId: string | null) => void;
  setConnection: (state: ConnectionState) => void;
  addEvent: (event: AceternalEvent) => void;
}

export const useRunStore = create<RunState>((set) => ({
  runId: null,
  connection: "closed",
  events: [],
  setRun: (runId) => set({ runId, events: [] }),
  setConnection: (connection) => set({ connection }),
  addEvent: (event) =>
    set((s) => {
      if (event.run_id !== s.runId) return s;
      // Reconnects replay history: keep each seq only once, in order.
      if (s.events.some((e) => e.seq === event.seq)) return s;
      return { events: [...s.events, event].sort((a, b) => a.seq - b.seq) };
    }),
}));
