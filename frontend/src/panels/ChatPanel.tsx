import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import { ArrowUp, Square, TerminalSquare, Wrench } from "lucide-react";
import { api, type Agent } from "@/build/api";
import { currentActivity, isWorking, type SessionLine } from "@/build/session";
import { roleColor } from "@/agentColors";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { InlineText } from "@/build/format";

/**
 * Direct chat with one agent: the manager's messages and the agent's replies.
 * Tool steps are shown as compact chips; the full stream lives in the session view.
 */
export function ChatPanel({ agent, lines, onOpenSession }: { agent: Agent; lines: SessionLine[]; onOpenSession: () => void }) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const working = isWorking(lines);
  const color = roleColor(agent.role);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [lines.length]);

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

  const visible = lines.filter((l) => l.kind === "user" || l.kind === "text" || l.kind === "tool_use" || l.kind === "error");

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
        <div className="mx-auto flex max-w-3xl flex-col gap-3">
          {visible.length === 0 && (
            <div className="mt-16 text-center text-sm text-muted-foreground">
              <p className="text-base text-foreground">Brief {agent.name}.</p>
              <p className="mt-1">Describe what you want built or changed in this project.</p>
            </div>
          )}
          {visible.map((l) => (
            <Bubble key={l.seq} line={l} agent={agent} color={color} />
          ))}
          {working && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <ThinkingDots color={color} />
              <span className="truncate">{currentActivity(lines)}</span>
            </div>
          )}
          <div ref={bottom} />
        </div>
      </div>

      <div className="border-t px-4 py-4 sm:px-6">
        <form
          className="mx-auto flex max-w-3xl items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
        >
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                void send();
              }
            }}
            placeholder={working ? `${agent.name} is working; new messages wait for the next turn…` : `Message ${agent.name}…`}
            className="max-h-48 min-h-10 resize-none shadow-none"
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
        {error && <p className="mx-auto mt-2 max-w-3xl text-sm text-destructive">{error}</p>}
      </div>
    </div>
  );
}

function Bubble({ line, agent, color }: { line: SessionLine; agent: Agent; color: string }) {
  if (line.kind === "tool_use") {
    return (
      <div className="flex items-center gap-1.5 pl-1 font-mono text-xs text-muted-foreground">
        <Wrench className="size-3" style={{ color }} />
        <span style={{ color }}>{line.tool}</span>
        <span className="truncate">{line.text}</span>
      </div>
    );
  }
  if (line.kind === "error") {
    return <div className="rounded-lg border px-3 py-2 text-sm text-status-blocked">{line.text}</div>;
  }
  const mine = line.kind === "user";
  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18 }}
      className={mine ? "flex justify-end" : "flex"}
    >
      <div
        className={
          mine
            ? "max-w-[85%] rounded-lg bg-surface-subtle px-4 py-2.5 whitespace-pre-wrap"
            : "max-w-[85%] rounded-lg border bg-background px-4 py-2.5 whitespace-pre-wrap"
        }
              >
        {!mine && <div className="mb-0.5 text-xs font-medium" style={{ color }}>{agent.name}</div>}
        {mine ? line.text : <InlineText text={line.text} />}
      </div>
    </motion.div>
  );
}

export function ThinkingDots({ color }: { color: string }) {
  return (
    <span className="inline-flex gap-1" aria-label="working">
      {[0, 1, 2].map((i) => (
        <motion.span
          key={i}
          className="size-1.5 rounded-full"
          style={{ backgroundColor: color }}
          animate={{ opacity: [0.25, 1, 0.25] }}
          transition={{ duration: 1, repeat: Infinity, delay: i * 0.18 }}
        />
      ))}
    </span>
  );
}
