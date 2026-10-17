import { useState } from "react";
import { ArrowUp, Square, TerminalSquare } from "lucide-react";
import { api, type Agent } from "@/build/api";
import { currentActivity, isWorking, type SessionLine } from "@/build/session";
import { roleColor } from "@/agentColors";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { ThinkingDots } from "./ThinkingDots";

/** Compact input bar at the bottom of the office: brief Ace (or any agent). */
export function InputBar({
  agents,
  agent,
  lines,
  onSelect,
  onOpenSession,
}: {
  agents: Agent[];
  agent: Agent;
  lines: SessionLine[];
  onSelect: (id: string) => void;
  onOpenSession: () => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const working = isWorking(lines);

  const send = async () => {
    const msg = text.trim();
    if (!msg) return;
    setText("");
    setError(null);
    try {
      await api.message(agent.id, msg);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setText(msg);
    }
  };

  return (
    <div className="border-t bg-background px-3 py-2.5">
      {working && (
        <div className="mb-1.5 flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground">
          <ThinkingDots color={roleColor(agent.role)} />
          <span className="truncate">{agent.name}: {currentActivity(lines)}</span>
        </div>
      )}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <Select value={agent.id} onValueChange={onSelect}>
          <SelectTrigger className="h-10 w-auto max-w-40 shrink-0 shadow-none" aria-label="Talk to">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {agents.map((a) => (
              <SelectItem key={a.id} value={a.id}>
                <span className="h-3 w-1 rounded-full" style={{ backgroundColor: roleColor(a.role) }} />
                {a.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={working ? `${agent.name} is working; this waits for the next turn…` : `Brief ${agent.name}…`}
          className="max-h-40 min-h-10 resize-none shadow-none"
          rows={1}
        />
        {working && (
          <Button type="button" variant="outline" size="icon-lg" onClick={() => void api.stop(agent.id)} aria-label="Stop turn">
            <Square />
          </Button>
        )}
        <Button type="submit" size="icon-lg" disabled={!text.trim()} aria-label="Send">
          <ArrowUp />
        </Button>
        <Button type="button" variant="ghost" size="icon-lg" onClick={onOpenSession} aria-label="Open session view">
          <TerminalSquare />
        </Button>
      </form>
      {error && <p className="mt-1.5 px-1 text-sm text-status-blocked">{error}</p>}
    </div>
  );
}
