import type { Agent } from "@/build/api";
import { currentActivity, isWorking, type SessionLine } from "@/build/session";
import { roleColor, statusColor } from "@/agentColors";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { SessionView } from "./SessionView";
import { roleLabel } from "@/build/format";
import { api } from "@/build/api";
import { HoldToDelete } from "@/components/atomixui/hold-to-delete";

/** Agent Drawer: who the agent is, what it is doing, and its full live session. */
export function AgentDrawer({
  agent,
  lines,
  open,
  onOpenChange,
}: {
  agent: Agent | null;
  lines: SessionLine[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  if (!agent) return null;
  const working = isWorking(lines);
  const color = roleColor(agent.role);
  const tools = lines.filter((l) => l.kind === "tool_use");
  const files = [...new Set(tools.filter((l) => ["Write", "Edit"].includes(l.tool ?? "")).map((l) => l.text))];

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="w-full gap-0 p-0 data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle className="flex items-center gap-2.5 font-semibold">
            <span className="h-4 w-1 rounded-full" style={{ backgroundColor: color }} />
            {agent.name}
            <span className="font-normal text-muted-foreground">· {roleLabel(agent.role)}</span>
          </SheetTitle>
          <SheetDescription asChild>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="flex items-center gap-1.5">
                <span className="size-1.5 rounded-full" style={{ backgroundColor: statusColor(working ? "thinking" : agent.status === "error" ? "blocked" : "idle") }} />
                {working ? currentActivity(lines) ?? "working" : agent.status}
              </span>
              <span>{agent.engine === "ollama" ? `Ollama · ${agent.model}` : `Claude · ${agent.model}`}</span>
              <span>{agent.turns} turns</span>
              <span>${agent.cost_usd.toFixed(4)}</span>
              <span>{tools.length} tool calls</span>
              <span className="font-mono">session {agent.session_id.slice(0, 8)}</span>
            </div>
          </SheetDescription>
          <div className="mt-2">
            <HoldToDelete
              size="sm"
              label={`Hold to fire ${agent.name}`}
              deletedLabel="Fired"
              onDelete={() => {
                void api.fire(agent.id).then(() => onOpenChange(false));
              }}
            />
          </div>
          {files.length > 0 && (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {files.map((f) => (
                <span key={f} className="rounded-md border px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                  {f}
                </span>
              ))}
            </div>
          )}
        </SheetHeader>
        <div className="min-h-0 flex-1">
          <SessionView lines={lines} color={color} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
