import { useState } from "react";
import { ArrowUp, EyeOff, Square, TerminalSquare } from "lucide-react";
import { api, ApiError, type Agent } from "@/build/api";
import { currentActivity, isWorking, type SessionLine } from "@/build/session";
import { roleColor } from "@/agentColors";
import { AttachButton, DraftTray, useImageDraft } from "@/components/attachments";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { ThinkingDots } from "./ThinkingDots";

/** "<Agent>'s model can't see images …" with the two ways out. */
export function VisionWarning({ agent, onTextOnly, onSwitched, className }: {
  agent: Agent;
  onTextOnly?: () => void;
  onSwitched?: () => void;
  className?: string;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className={cn("flex flex-wrap items-center gap-2 rounded-md border border-status-tool/50 bg-surface px-3 py-2 text-xs", className)} role="alert">
      <EyeOff className="size-3.5 shrink-0 text-status-tool" />
      <span className="min-w-0 flex-1">
        {agent.name}&apos;s model can&apos;t see images. Send text only, or switch this agent to Claude / a vision model.
      </span>
      {onTextOnly && <Button size="xs" variant="outline" onClick={onTextOnly}>Send text only</Button>}
      <Button
        size="xs"
        variant="outline"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void api.updateAgent(agent.id, { engine: "claude" }).then(onSwitched).finally(() => setBusy(false));
        }}
      >
        Switch {agent.name} to Claude
      </Button>
    </div>
  );
}

/** Compact input bar at the bottom of the office: brief Ace (or any agent), with images. */
export function InputBar({
  projectId,
  agents,
  agent,
  lines,
  onSelect,
  onOpenSession,
  onAgentsChanged,
}: {
  projectId: string;
  agents: Agent[];
  agent: Agent;
  lines: SessionLine[];
  onSelect: (id: string) => void;
  onOpenSession: () => void;
  onAgentsChanged: () => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const draft = useImageDraft(projectId);
  const working = isWorking(lines);
  const blind = agent.vision === false && draft.items.length > 0;
  const canSend = (text.trim().length > 0 || draft.ids.length > 0) && !draft.uploading && !blind;

  const send = async (textOnly = false) => {
    const msg = text.trim();
    const ids = textOnly ? [] : draft.ids;
    if (!msg && !ids.length) return;
    setError(null);
    try {
      await api.message(agent.id, msg, ids);
      setText("");
      draft.clear();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className={cn("border-t bg-background px-3 py-2.5", draft.dragging && "bg-surface ring-2 ring-primary/40 ring-inset")} {...draft.dropProps}>
      {working && (
        <div className="mb-1.5 flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground">
          <ThinkingDots color={roleColor(agent.role)} />
          <span className="truncate">{agent.name}: {currentActivity(lines)}</span>
        </div>
      )}
      <DraftTray draft={draft} className="mb-2 px-1" />
      {blind && <VisionWarning agent={agent} className="mb-2" onTextOnly={() => void send(true)} onSwitched={onAgentsChanged} />}
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (canSend) void send();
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
        <AttachButton draft={draft} />
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={draft.onPaste}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              if (canSend) void send();
            }
          }}
          placeholder={working ? `${agent.name} is working; this waits for the next turn…` : `Brief ${agent.name}… (paste or drop images)`}
          className="max-h-40 min-h-10 resize-none shadow-none"
          rows={1}
        />
        {working && (
          <Button type="button" variant="outline" size="icon-lg" onClick={() => void api.stop(agent.id)} aria-label="Stop turn">
            <Square />
          </Button>
        )}
        <Button type="submit" size="icon-lg" disabled={!canSend} aria-label="Send">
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
