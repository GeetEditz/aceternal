import { createContext, useContext } from "react";
import { createStore, useStore, type StoreApi } from "zustand";
import type { AceternalEvent } from "@/types/events";
import { applyEvent, arrived, emptyOffice, removeAgent, visitDone, type OfficeState } from "./model";

/**
 * More new events than this in one animation frame means we are catching up
 * (page load, reconnect, a 20x replay burst): apply them without transient
 * effects so animations never pile up.
 */
export const CATCH_UP_BATCH = 24;
/** Events older than this are history, never animated (replays re-emit with fresh timestamps). */
export const LIVE_WINDOW_MS = 8000;

function isFresh(timestamp: string, nowWall: number): boolean {
  const t = Date.parse(/[zZ]|[+-]\d\d:\d\d$/.test(timestamp) ? timestamp : timestamp + "Z");
  return Number.isNaN(t) || nowWall - t < LIVE_WINDOW_MS;
}

export interface OfficeStore {
  runId: string | null;
  cursor: number; // how many of the run's events are applied
  office: OfficeState;
  reset: (runId: string | null) => void;
  ingest: (runId: string, events: AceternalEvent[], now: number) => void;
  arrived: (id: string) => void;
  departed: (id: string) => void;
  visited: (id: string) => void;
}

/** One store per office canvas, so Race mode can show two offices side by side. */
export function createOfficeStore(): StoreApi<OfficeStore> {
  return createStore<OfficeStore>((set, get) => ({
    runId: null,
    cursor: 0,
    office: emptyOffice(),
    reset: (runId) => set({ runId, cursor: 0, office: emptyOffice() }),
    ingest: (runId, events, now) => {
      const { cursor, office } = get();
      if (get().runId !== runId || events.length <= cursor) return;
      const fresh = events.slice(cursor);
      const smallBatch = fresh.length <= CATCH_UP_BATCH;
      const wall = Date.now();
      let next = office;
      for (const e of fresh) next = applyEvent(next, e, smallBatch && isFresh(e.timestamp, wall), now);
      set({ office: next, cursor: events.length });
    },
    arrived: (id) => set((s) => ({ office: arrived(s.office, id) })),
    departed: (id) => set((s) => ({ office: removeAgent(s.office, id) })),
    visited: (id) => set((s) => ({ office: visitDone(s.office, id) })),
  }));
}

export const OfficeStoreContext = createContext<StoreApi<OfficeStore> | null>(null);

export function useOffice<T>(selector: (s: OfficeStore) => T): T {
  const store = useContext(OfficeStoreContext);
  if (!store) throw new Error("useOffice must be used inside an OfficeCanvas");
  return useStore(store, selector);
}
