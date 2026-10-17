import { create } from "zustand";
import type { AceternalEvent } from "../types/events";
import type { ConnectionState } from "../ws/client";

export interface RunStream {
  connection: ConnectionState;
  events: AceternalEvent[];
}

interface RunState {
  /** Runs currently on screen: one normally, two in Race mode. */
  watched: string[];
  streams: Record<string, RunStream>;
  watch: (runIds: string[]) => void;
  setConnection: (runId: string, state: ConnectionState) => void;
  addEvent: (event: AceternalEvent) => void;
}

export const useRunStore = create<RunState>((set) => ({
  watched: [],
  streams: {},
  watch: (runIds) =>
    set({
      watched: runIds,
      streams: Object.fromEntries(runIds.map((id) => [id, { connection: "closed", events: [] }])),
    }),
  setConnection: (runId, connection) =>
    set((s) => {
      const stream = s.streams[runId];
      return stream ? { streams: { ...s.streams, [runId]: { ...stream, connection } } } : s;
    }),
  addEvent: (event) =>
    set((s) => {
      const stream = s.streams[event.run_id];
      if (!stream) return s;
      // Reconnects re-send history: keep each seq once. Events arrive in order,
      // so a seq at or below the last one is a duplicate.
      const last = stream.events[stream.events.length - 1];
      if (last && event.seq <= last.seq) return s;
      return { streams: { ...s.streams, [event.run_id]: { ...stream, events: [...stream.events, event] } } };
    }),
}));
