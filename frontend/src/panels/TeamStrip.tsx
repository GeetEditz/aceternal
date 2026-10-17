import { Plus, TerminalSquare, UserMinus } from "lucide-react";
import { api, type Agent } from "@/build/api";
import { roleLabel } from "@/build/format";
import { currentActivity, isWorking, sessionLines } from "@/build/session";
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
}: {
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
        const working = isWorking(lines);
        const status = working ? "thinking" : a.status === "error" ? "blocked" : "idle";
        const label = working ? "working" : a.status === "error" ? "error" : "idle";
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
                  <span className={cn("size-1.5 rounded-full", working && "animate-pulse")} style={{ backgroundColor: statusColor(status) }} />
                  {label}
                </span>
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {working ? currentActivity(lines) : `${a.engine === "ollama" ? "Ollama" : "Claude"} · ${a.model}`}
              </div>
            </div>
            <div className="absolute top-1 right-1 hidden gap-0.5 rounded-md bg-background group-hover:flex">
              <Button variant="ghost" size="icon-xs" aria-label="Session view" onClick={(e) => { e.stopPropagation(); onSession(a.id); }}>
                <TerminalSquare />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Fire ${a.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  if (window.confirm(`Fire ${a.name}? Their session history is kept.`)) void api.fire(a.id);
                }}
              >
                <UserMinus />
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
