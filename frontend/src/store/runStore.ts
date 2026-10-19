import { create } from "zustand";
import type { AceternalEvent, LiveDelta } from "../types/events";
import type { ConnectionState } from "../ws/client";

export interface RunStream {
  connection: ConnectionState;
  events: AceternalEvent[];
}

/** Text an agent is writing right now (streamed), until its final message lands. */
export interface Draft {
  agent: LiveDelta["agent"];
  text: string;
  thinking: string;
}

interface RunState {
  /** Runs currently on screen: one normally, two in Race mode. */
  watched: string[];
  streams: Record<string, RunStream>;
  watch: (runIds: string[]) => void;
  setConnection: (runId: string, state: ConnectionState) => void;
  addEvent: (event: AceternalEvent) => void;
  /** Live drafts by agent id (only for the run on screen). */
  drafts: Record<string, Draft>;
  addLive: (frame: LiveDelta) => void;
}

/** Session entries that end what the agent was streaming. */
const ENDS_DRAFT = new Set(["text", "tool_use", "turn_completed", "error", "turn_started"]);

export const useRunStore = create<RunState>((set) => ({
  watched: [],
  streams: {},
  drafts: {},
  addLive: (frame) =>
    set((s) => {
      if (!s.streams[frame.run_id]) return s;
      const d = s.drafts[frame.agent.id] ?? { agent: frame.agent, text: "", thinking: "" };
      const next = frame.block === "text" ? { ...d, text: d.text + frame.text } : { ...d, thinking: d.thinking + frame.text };
      return { drafts: { ...s.drafts, [frame.agent.id]: next } };
    }),
  watch: (runIds) =>
    set({
      watched: runIds,
      streams: Object.fromEntries(runIds.map((id) => [id, { connection: "closed", events: [] }])),
      drafts: {},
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
      const streams = { ...s.streams, [event.run_id]: { ...stream, events: [...stream.events, event] } };
      if (event.type === "session_entry" && ENDS_DRAFT.has(event.payload.kind) && s.drafts[event.payload.agent.id]) {
        const drafts = { ...s.drafts };
        delete drafts[event.payload.agent.id];
        return { streams, drafts };
      }
      return { streams };
    }),
}));
