import { Plus, TerminalSquare } from "lucide-react";
import { api, type Agent } from "@/build/api";
import { roleLabel } from "@/build/format";
import { agentState, currentTask, doingNow, sessionLines } from "@/build/session";
import { roleColor, statusColor } from "@/agentColors";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AceternalEvent } from "@/types/events";

/** The team as a strip of cards under the office: who is here, and what each is doing. */
export function TeamStrip({
  agents,
  events,
  selectedId,
  onSelect,
  onSession,
  onHire,
  onChanged = () => undefined,
}: {
  onChanged?: () => void;
  agents: Agent[];
  events: AceternalEvent[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onSession: (id: string) => void;
  onHire: () => void;
}) {
  return (
    <div className="flex shrink-0 gap-2 overflow-x-auto border-t bg-surface px-3 py-2.5">
      {agents.map((a) => {
        const lines = sessionLines(events, a.id);
        const state = agentState(lines);
        const working = state === "working";
        const task = currentTask(events, a.id);
        const status = working ? "thinking" : state === "approval" || state === "queued" ? "tool" : state === "error" ? "blocked" : "idle";
        const held = a.held;
        const label = held ? (held.level === "stop" ? "stopped" : "paused") : { working: "working", queued: "queued", approval: "needs you", error: "error", idle: "idle" }[state];
        return (
          <div
            key={a.id}
            role="button"
            tabIndex={0}
            onClick={() => onSelect(a.id)}
            onKeyDown={(e) => e.key === "Enter" && onSelect(a.id)}
            className={cn(
              "group relative flex w-56 shrink-0 cursor-pointer gap-2.5 rounded-lg border bg-background px-3 py-2 text-left transition-colors hover:border-muted-foreground/40",
              a.id === selectedId && "border-foreground hover:border-foreground",
            )}
          >
            <span className="mt-0.5 h-8 w-1 shrink-0 rounded-full" style={{ backgroundColor: roleColor(a.role) }} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="truncate font-medium">{a.name}</span>
                <span className="text-xs text-muted-foreground">{roleLabel(a.role)}</span>
                <span className="ml-auto flex items-center gap-1 text-xs text-muted-foreground">
                  <span className={cn("size-1.5 rounded-full", working && "animate-pulse")} style={{ backgroundColor: statusColor(held ? "blocked" : status) }} />
                  {label}
                </span>
              </div>
              {held ? (
                <div className="flex min-w-0 items-center gap-1.5 text-xs">
                  <span className="truncate text-status-blocked" title={held.reason}>Circuit breaker: {held.reason}</span>
                  <button
                    className="shrink-0 font-medium text-primary hover:underline"
                    onClick={(e) => {
                      e.stopPropagation();
                      void api.resume(a.id).then(onChanged);
                    }}
                  >
                    Resume
                  </button>
                </div>
              ) : (
              <div className="truncate text-xs text-muted-foreground" title={task?.title}>
                {state === "idle" || state === "error"
                  ? task ? `On ${task.ref} · ${task.title}` : `${a.engine === "ollama" ? "Ollama" : "Claude"} · ${a.model}${a.workdir ? " · own branch" : ""}`
                  : doingNow(lines, task)}
              </div>
              )}
            </div>
            <div className="absolute top-1 right-1 hidden gap-0.5 rounded-md bg-background group-hover:flex">
              <Button variant="ghost" size="icon-xs" aria-label="Session view" onClick={(e) => { e.stopPropagation(); onSession(a.id); }}>
                <TerminalSquare />
              </Button>
            </div>
          </div>
        );
      })}
      <button
        onClick={onHire}
        className="flex w-36 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-dashed text-muted-foreground transition-colors hover:border-muted-foreground/50 hover:text-foreground"
      >
        <Plus className="size-4" /> Add agent
      </button>
    </div>
  );
}
