import type { AceternalEvent, LiveDelta } from "../types/events";

export type ConnectionState = "connecting" | "open" | "closed";

export interface RunStreamHandlers {
  onEvent: (event: AceternalEvent) => void;
  onState: (state: ConnectionState) => void;
  /** Live-only frames (streaming text). */
  onLive?: (frame: LiveDelta) => void;
}

/**
 * Connects to /ws/runs/{runId} and reconnects with backoff if the socket drops.
 * The server re-sends the run's full history on every (re)connect, so callers
 * should de-duplicate by `seq` (the store does this).
 */
export function connectRunStream(runId: string, handlers: RunStreamHandlers): () => void {
  let socket: WebSocket | null = null;
  let retryMs = 500;
  let stopped = false;
  let retryTimer: number | undefined;

  const open = () => {
    const proto = window.location.protocol === "https:" ? "wss" : "ws";
    socket = new WebSocket(`${proto}://${window.location.host}/ws/runs/${runId}`);
    handlers.onState("connecting");

    socket.onopen = () => {
      retryMs = 500;
      handlers.onState("open");
    };
    socket.onmessage = (msg: MessageEvent<string>) => {
      const data = JSON.parse(msg.data) as AceternalEvent | LiveDelta;
      if ("live" in data) handlers.onLive?.(data);
      else handlers.onEvent(data);
    };
    socket.onclose = () => {
      handlers.onState("closed");
      if (stopped) return;
      retryTimer = window.setTimeout(open, retryMs);
      retryMs = Math.min(retryMs * 2, 8000);
    };
  };

  open();

  return () => {
    stopped = true;
    window.clearTimeout(retryTimer);
    socket?.close();
  };
}
