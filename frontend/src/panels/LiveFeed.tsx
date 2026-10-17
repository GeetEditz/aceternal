import { useEffect, useMemo, useRef } from "react";
import { motion } from "framer-motion";
import { Wrench } from "lucide-react";
import { InlineText } from "@/build/format";
import { roleColor } from "@/agentColors";
import type { AceternalEvent, AgentRef } from "@/types/events";

/**
 * Live Feed (Section 9): the team's conversation, colour-coded per agent.
 * Works for Build Mode sessions and for Experiment Mode runs alike.
 */
type Item =
  | { seq: number; kind: "manager"; to: AgentRef; text: string }
  | { seq: number; kind: "say"; from: AgentRef; to: string | null; text: string }
  | { seq: number; kind: "tool"; from: AgentRef; text: string }
  | { seq: number; kind: "note"; text: string; error?: boolean };

function feedItems(events: AceternalEvent[]): Item[] {
  const items: Item[] = [];
  for (const e of events) {
    switch (e.type) {
      case "session_entry": {
        const p = e.payload;
        if (p.kind === "user") items.push({ seq: e.seq, kind: "manager", to: p.agent, text: p.text });
        else if (p.kind === "text") items.push({ seq: e.seq, kind: "say", from: p.agent, to: null, text: p.text });
        else if (p.kind === "tool_use") items.push({ seq: e.seq, kind: "tool", from: p.agent, text: `${p.tool} ${p.text}` });
        else if (p.kind === "error") items.push({ seq: e.seq, kind: "note", text: `${p.agent.name}: ${p.text}`, error: true });
        break;
      }
      case "agent_message": {
        const to = typeof e.payload.to === "string" ? e.payload.to : e.payload.to.name;
        items.push({ seq: e.seq, kind: "say", from: e.payload.from, to, text: e.payload.summary });
        break;
      }
      case "tool_call":
        items.push({ seq: e.seq, kind: "tool", from: e.payload.agent, text: `${e.payload.tool} ${e.payload.args_summary}` });
        break;
      case "standup":
        for (const u of e.payload.updates) items.push({ seq: e.seq, kind: "say", from: u.agent, to: "stand-up", text: u.update });
        break;
      case "agent_hired":
        items.push({ seq: e.seq, kind: "note", text: `${e.payload.agent.name} joined the team` });
        break;
      case "agent_removed":
        items.push({ seq: e.seq, kind: "note", text: `${e.payload.agent.name} left the team` });
        break;
      case "phase_changed":
        items.push({ seq: e.seq, kind: "note", text: `Phase: ${e.payload.phase}` });
        break;
      case "run_completed":
        items.push({ seq: e.seq, kind: "note", text: `Run ${e.payload.outcome}` });
        break;
      default:
        break;
    }
  }
  return items;
}

export function LiveFeed({ events }: { events: AceternalEvent[] }) {
  const items = useMemo(() => feedItems(events).slice(-300), [events]);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items.length]);

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className="h-full overflow-y-auto px-4 py-4"
    >
      {items.length === 0 && <p className="text-muted-foreground">Nothing yet. Messages and tool calls appear here.</p>}
      <div className="flex flex-col gap-3">
        {items.map((item) => (
          <FeedItem key={`${item.seq}-${item.kind}-${item.text.slice(0, 12)}`} item={item} />
        ))}
      </div>
    </div>
  );
}

function FeedItem({ item }: { item: Item }) {
  switch (item.kind) {
    case "manager":
      return (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }} className="rounded-lg bg-surface-subtle px-3 py-2">
          <div className="mb-0.5 text-xs text-muted-foreground">You → {item.to.name}</div>
          <div className="whitespace-pre-wrap">{item.text}</div>
        </motion.div>
      );
    case "say":
      return (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.18 }} className="border-l-2 pl-3" style={{ borderLeftColor: roleColor(item.from.role) }}>
          <div className="mb-0.5 text-xs">
            <span className="font-medium" style={{ color: roleColor(item.from.role) }}>{item.from.name}</span>
            {item.to && <span className="text-muted-foreground"> → {item.to}</span>}
          </div>
          <div className="whitespace-pre-wrap"><InlineText text={item.text} /></div>
        </motion.div>
      );
    case "tool":
      return (
        <div className="flex items-center gap-1.5 pl-3 font-mono text-xs text-muted-foreground">
          <Wrench className="size-3 shrink-0" style={{ color: roleColor(item.from.role) }} />
          <span className="truncate">{item.text}</span>
        </div>
      );
    case "note":
      return <div className={item.error ? "text-xs text-status-blocked" : "text-xs text-muted-foreground"}>{item.text}</div>;
  }
}
