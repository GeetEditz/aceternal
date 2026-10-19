import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "framer-motion";
import { ArrowRight, Check, ChevronRight, CircleAlert, ExternalLink, Flag, Megaphone, MonitorPlay, ShieldAlert, ShieldCheck, Wrench, X } from "lucide-react";
import type { PendingApproval } from "@/build/api";
import { roleLabel } from "@/build/format";
import { roleColor } from "@/agentColors";
import { ImageThumbs } from "@/components/attachments";
import { Markdown } from "@/components/Markdown";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Draft } from "@/store/runStore";
import type { AceternalEvent, AgentRef, AttachmentRef, MissionView } from "@/types/events";
import { ThinkingDots } from "./ThinkingDots";

/**
 * Live Feed (Section 9): the team's conversation, colour-coded per agent.
 * Messages read like a chat (Markdown, author headers, times); tool steps fold
 * into one line per burst; handoffs show who talks to whom; text that an agent
 * is still writing streams in live. Works for Build Mode and Experiment runs.
 */

type To = AgentRef | "team" | "manager" | "stand-up" | null;
type Tool = { tool: string; text: string };
type Item =
  | { key: string; at: string; kind: "manager"; to: AgentRef; text: string; images?: AttachmentRef[] }
  | { key: string; at: string; kind: "say"; from: AgentRef; to: To; text: string; images?: AttachmentRef[] }
  | { key: string; at: string; kind: "tools"; from: AgentRef; tools: Tool[] }
  | { key: string; at: string; kind: "brief"; to: AgentRef; text: string; images?: AttachmentRef[] }
  | { key: string; at: string; kind: "mission"; mission: MissionView; phase: "started" | "updated" | "completed" }
  | { key: string; at: string; kind: "approval"; agent: AgentRef; action: string; reason: string; decision: string | null }
  | { key: string; at: string; kind: "note"; text: string; tone?: "error" | "warn" | "good" }
  | { key: string; at: string; kind: "preview"; agent: AgentRef; url: string; command: string };

/** Team tools that already show up as their own card (a message) are not repeated as steps. */
const SHOWN_AS_MESSAGE = new Set(["mcp__team__send_message", "mcp__team__ask_manager", "mcp__team__request_review",
  "mcp__team__approval", "mcp__team__submit_review"]);

const TEAM_TOOL_LABEL: Record<string, string> = {
  mcp__team__create_task: "Create task",
  mcp__team__update_task: "Update task",
  mcp__team__list_tasks: "Check board",
  mcp__team__read_inbox: "Read inbox",
  mcp__team__remember: "Remember",
  mcp__team__recall: "Recall",
};

export function toolLabel(tool: string): string {
  return TEAM_TOOL_LABEL[tool] ?? tool.replace(/^mcp__\w+__/, "");
}

function stepText(tool: string, text: string): string {
  if (!tool.startsWith("mcp__team__")) return text;
  try {
    const input = JSON.parse(text) as Record<string, unknown>;
    if (typeof input.title === "string") return input.title;
    if (typeof input.id === "string") return [input.id, input.status, input.note].filter(Boolean).join(" · ");
    return "";
  } catch {
    return text;
  }
}

export function feedItems(events: AceternalEvent[]): Item[] {
  const items: Item[] = [];
  const push = (item: Item) => items.push(item);
  for (const e of events) {
    const key = String(e.seq);
    const at = e.timestamp;
    switch (e.type) {
      case "session_entry": {
        const p = e.payload;
        const data = (p.data ?? {}) as { source?: string; attachments?: AttachmentRef[] };
        const source = data.source;
        if (p.kind === "user") {
          if (source === "brief") push({ key, at, kind: "brief", to: p.agent, text: p.text, images: data.attachments });
          else if (source !== "mail") push({ key, at, kind: "manager", to: p.agent, text: p.text, images: data.attachments });
        } else if (p.kind === "text") {
          push({ key, at, kind: "say", from: p.agent, to: null, text: p.text });
        } else if (p.kind === "tool_use" && p.tool && !SHOWN_AS_MESSAGE.has(p.tool)) {
          const prev = items[items.length - 1];
          const step = { tool: p.tool, text: stepText(p.tool, p.text) };
          if (prev?.kind === "tools" && prev.from.id === p.agent.id) prev.tools.push(step);
          else push({ key, at, kind: "tools", from: p.agent, tools: [step] });
        } else if (p.kind === "error") {
          push({ key, at, kind: "note", text: `${p.agent.name}: ${p.text}`, tone: "error" });
        } else if (p.kind === "system" && p.is_error && !(p.data as { approval?: string } | null)?.approval) {
          push({ key, at, kind: "note", text: `${p.agent.name}: ${p.text}`, tone: "warn" });
        }
        break;
      }
      case "agent_message":
        push({ key, at, kind: "say", from: e.payload.from, to: e.payload.to, text: e.payload.full_text || e.payload.summary, images: e.payload.attachments });
        break;
      case "approval_request":
        push({ key, at, kind: "approval", agent: e.payload.agent, action: e.payload.action, reason: e.payload.reason, decision: null });
        break;
      case "approval_resolved": {
        const open = [...items].reverse().find(
          (i): i is Extract<Item, { kind: "approval" }> => i.kind === "approval" && i.decision == null && i.agent.id === e.payload.agent.id && i.action === e.payload.action,
        );
        if (open) open.decision = e.payload.decision;
        break;
      }
      case "mission_started":
        push({ key, at, kind: "mission", mission: e.payload.mission, phase: "started" });
        break;
      case "mission_completed":
        push({ key, at, kind: "mission", mission: e.payload.mission, phase: "completed" });
        break;
      case "mission_updated": {
        const prev = [...items].reverse().find((i): i is Extract<Item, { kind: "mission" }> => i.kind === "mission" && i.mission.id === e.payload.mission.id);
        const m = e.payload.mission;
        if (prev && prev.mission.status !== m.status) {
          const text = m.status === "paused" ? "Mission paused" : m.status === "running" ? "Mission resumed"
            : m.status === "wrapping_up" ? `Wrapping up (${m.outcome === "budget" ? "turn budget used" : m.outcome === "stalled" ? "team stalled" : "work approved"}): Ace writes the report` : null;
          if (text) push({ key, at, kind: "note", text, tone: m.status === "wrapping_up" && m.outcome === "success" ? "good" : undefined });
        }
        if (prev) prev.mission = { ...prev.mission, turns_used: m.turns_used, status: m.status };
        break;
      }
      case "preview_ready":
        push({ key, at, kind: "preview", agent: e.payload.agent, url: e.payload.url, command: e.payload.command });
        break;
      case "preview_stopped":
        push({ key, at, kind: "note", text: `Preview by ${e.payload.agent.name} stopped (${e.payload.reason})` });
        break;
      case "merge_completed": {
        const p = e.payload;
        const who = p.agent ? ` (${p.agent.name})` : "";
        push(p.ok
          ? { key, at, kind: "note", text: `Merged ${p.ref}${who} into main`, tone: "good" }
          : { key, at, kind: "note", text: `${p.ref}${who} does not merge into main${p.conflicts.length ? `: conflicts in ${p.conflicts.join(", ")}` : ""}. Sent back to its author.`, tone: "warn" });
        break;
      }
      case "circuit_breaker": {
        const p = e.payload;
        const text = {
          steer: `Circuit breaker steered ${p.agent.name}: it ${p.reason}`,
          pause: `Circuit breaker paused ${p.agent.name}: it ${p.reason}. Resume it from its card.`,
          stop: `Circuit breaker stopped ${p.agent.name} for this mission: it ${p.reason}`,
          released: `${p.agent.name} is working again (${p.reason})`,
        }[p.level];
        push({ key, at, kind: "note", text, tone: p.level === "released" ? "good" : p.level === "steer" ? "warn" : "error" });
        break;
      }
      case "review_verdict":
        push({ key, at, kind: "note", text: `Final review: ${e.payload.verdict === "approve" ? "approved" : "changes requested"}${e.payload.reasons[0] ? ` · ${e.payload.reasons[0]}` : ""}`, tone: e.payload.verdict === "approve" ? "good" : "warn" });
        break;
      case "tool_call": {
        const prev = items[items.length - 1];
        const step = { tool: e.payload.tool, text: e.payload.args_summary };
        if (prev?.kind === "tools" && prev.from.id === e.payload.agent.id) prev.tools.push(step);
        else push({ key, at, kind: "tools", from: e.payload.agent, tools: [step] });
        break;
      }
      case "standup":
        for (const u of e.payload.updates) push({ key: `${key}-${u.agent.id}`, at, kind: "say", from: u.agent, to: "stand-up", text: u.update });
        break;
      case "agent_hired":
        push({ key, at, kind: "note", text: `${e.payload.agent.name} joined the team` });
        break;
      case "agent_removed":
        push({ key, at, kind: "note", text: `${e.payload.agent.name} left the team` });
        break;
      case "phase_changed":
        push({ key, at, kind: "note", text: `Phase: ${e.payload.phase}` });
        break;
      case "run_completed":
        push({ key, at, kind: "note", text: `Run ${e.payload.outcome}`, tone: e.payload.outcome === "success" ? "good" : "error" });
        break;
      default:
        break;
    }
  }
  return items;
}

export function LiveFeed({
  events,
  drafts = [],
  pending = [],
  onDecide,
  onReply,
}: {
  events: AceternalEvent[];
  /** What agents are writing right now (streamed). */
  drafts?: Draft[];
  pending?: PendingApproval[];
  onDecide?: (approvalId: string, decision: "approved" | "denied" | "always") => void;
  /** Answer an agent that asked the manager something. */
  onReply?: (agent: AgentRef) => void;
}) {
  const items = useMemo(() => feedItems(events).slice(-300), [events]);
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const draftSize = drafts.reduce((n, d) => n + d.text.length + d.thinking.length, 0);
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [items.length, draftSize]);

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
      }}
      className="h-full overflow-y-auto px-3 py-3"
    >
      {items.length === 0 && drafts.length === 0 && (
        <p className="px-1 py-6 text-center text-muted-foreground">Nothing yet. Messages, handoffs and tool steps appear here.</p>
      )}
      <div className="flex flex-col">
        {items.map((item, i) => (
          <FeedRow key={item.key} item={item} prev={items[i - 1]} pending={pending} onDecide={onDecide} onReply={onReply} />
        ))}
        {drafts.map((d) => (
          <DraftRow key={d.agent.id} draft={d} />
        ))}
      </div>
    </div>
  );
}

// --- rows -----------------------------------------------------------------------------

function time(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function Avatar({ agent, size = "md" }: { agent: AgentRef; size?: "sm" | "md" }) {
  return (
    <span
      className={cn("grid shrink-0 place-items-center rounded-full font-semibold text-primary-foreground", size === "md" ? "size-7 text-xs" : "size-5 text-[10px]")}
      style={{ backgroundColor: roleColor(agent.role) }}
      aria-hidden
    >
      {agent.name.slice(0, 1).toUpperCase()}
    </span>
  );
}

function recipient(to: To): { label: string; icon: "team" | "you" | "agent" } | null {
  if (to == null) return null;
  if (to === "team" || to === "stand-up") return { label: to === "team" ? "Team" : "Stand-up", icon: "team" };
  if (to === "manager") return { label: "You", icon: "you" };
  return { label: to.name, icon: "agent" };
}

const enter = { initial: { opacity: 0, y: 4 }, animate: { opacity: 1, y: 0 }, transition: { duration: 0.18 } };

function FeedRow({
  item,
  prev,
  pending,
  onDecide,
  onReply,
}: {
  item: Item;
  prev: Item | undefined;
  pending: PendingApproval[];
  onDecide?: (id: string, d: "approved" | "denied" | "always") => void;
  onReply?: (agent: AgentRef) => void;
}) {
  switch (item.kind) {
    case "manager":
      return (
        <motion.div {...enter} className="mt-3 flex flex-col items-end">
          <div className="mb-1 flex items-center gap-1.5 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">You</span>
            <ArrowRight className="size-3" />
            <span>{item.to.name}</span>
            <span className="tabular-nums">{time(item.at)}</span>
          </div>
          <div className="max-w-[92%] rounded-2xl rounded-tr-sm bg-foreground px-3 py-2 text-background">
            {item.text && <div className="whitespace-pre-wrap break-words">{item.text}</div>}
            <ImageThumbs images={item.images} className={cn("justify-end", item.text && "mt-1.5")} />
          </div>
        </motion.div>
      );
    case "say": {
      const to = recipient(item.to);
      // Same author continuing (no recipient change): no repeated header.
      const continued = prev?.kind === "say" && prev.from.id === item.from.id && prev.to == null && item.to == null;
      const toYou = item.to === "manager";
      return (
        <motion.div {...enter} className={cn("flex gap-2.5", continued ? "mt-1.5" : "mt-3.5")}>
          <div className="w-7 shrink-0">{!continued && <Avatar agent={item.from} />}</div>
          <div className="min-w-0 flex-1">
            {!continued && (
              <div className="mb-0.5 flex flex-wrap items-center gap-x-1.5 text-xs">
                <span className="font-semibold" style={{ color: roleColor(item.from.role) }}>{item.from.name}</span>
                {to ? (
                  <>
                    {to.icon === "team" ? <Megaphone className="size-3 text-muted-foreground" /> : <ArrowRight className="size-3 text-muted-foreground" />}
                    <span className={cn("font-medium", toYou ? "text-foreground" : "text-muted-foreground")}>{to.label}</span>
                  </>
                ) : (
                  <span className="text-muted-foreground">{roleLabel(item.from.role)}</span>
                )}
                <span className="ml-auto tabular-nums text-muted-foreground">{time(item.at)}</span>
              </div>
            )}
            <div className={cn("break-words", to && "rounded-lg border px-2.5 py-1.5", toYou && "border-foreground/30 bg-surface")}>
              {item.text && <Markdown text={item.text} />}
              <ImageThumbs images={item.images} className={cn(item.text && "mt-1.5")} />
            </div>
            {toYou && onReply && (
              <button onClick={() => onReply(item.from)} className="mt-1 text-xs font-medium text-primary hover:underline">
                Reply to {item.from.name}
              </button>
            )}
          </div>
        </motion.div>
      );
    }
    case "tools":
      return <ToolBurst item={item} />;
    case "brief":
      return <Collapsible title={<><Flag className="size-3" /> Mission brief → {item.to.name}{item.images?.length ? ` · ${item.images.length} image${item.images.length > 1 ? "s" : ""}` : ""}</>} text={item.text} images={item.images} />;
    case "mission":
      return <MissionCard item={item} />;
    case "approval": {
      const open = pending.find((p) => p.agent?.id === item.agent.id && p.action === item.action);
      return (
        <motion.div {...enter} className={cn("mt-3 rounded-lg border px-3 py-2.5", open ? "border-status-tool/50 bg-surface" : "")}>
          <div className="flex items-center gap-1.5 text-xs">
            <ShieldAlert className="size-3.5 text-status-tool" />
            <span className="font-semibold" style={{ color: roleColor(item.agent.role) }}>{item.agent.name}</span>
            <span className="text-muted-foreground">wants to run</span>
            <span className="ml-auto tabular-nums text-muted-foreground">{time(item.at)}</span>
          </div>
          <pre className="mt-1.5 overflow-x-auto rounded-md bg-surface-subtle px-2 py-1.5 font-mono text-xs whitespace-pre-wrap break-all">{item.action}</pre>
          {item.reason && <p className="mt-1 text-xs text-muted-foreground">{item.reason}</p>}
          {open && onDecide ? (
            <div className="mt-2 flex flex-wrap gap-1.5">
              <Button size="xs" onClick={() => onDecide(open.id, "approved")}><Check /> Approve</Button>
              <Button size="xs" variant="outline" onClick={() => onDecide(open.id, "denied")}><X /> Deny</Button>
              <Button size="xs" variant="ghost" onClick={() => onDecide(open.id, "always")}>Always allow here</Button>
            </div>
          ) : item.decision ? (
            <div className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
              {item.decision === "approved" || item.decision === "always" ? <ShieldCheck className="size-3.5 text-status-done" /> : <X className="size-3.5 text-status-blocked" />}
              {item.decision === "always" ? "Approved (always for this project)" : item.decision === "approved" ? "Approved" : item.decision === "timeout" ? "No answer in time: not run" : "Denied"}
            </div>
          ) : onDecide ? (
            <div className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground">
              <ShieldAlert className="size-3.5" /> Waiting for an answer…
            </div>
          ) : null}
        </motion.div>
      );
    }
    case "preview":
      return (
        <motion.div {...enter} className="mt-3 rounded-lg border border-status-done/40 px-3 py-2.5">
          <div className="flex items-center gap-1.5 text-xs">
            <MonitorPlay className="size-3.5 text-status-done" />
            <span className="font-semibold" style={{ color: roleColor(item.agent.role) }}>{item.agent.name}</span>
            <span className="text-muted-foreground">started a preview</span>
            <span className="ml-auto tabular-nums text-muted-foreground">{time(item.at)}</span>
          </div>
          <div className="mt-1 truncate font-mono text-xs text-muted-foreground" title={item.command}>{item.command}</div>
          <a href={item.url} target="_blank" rel="noreferrer noopener" className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-foreground px-2.5 py-1 text-xs font-medium text-background hover:opacity-90">
            <ExternalLink className="size-3" /> Open preview · {item.url.replace(/^https?:\/\//, "")}
          </a>
        </motion.div>
      );
    case "note":
      return (
        <div
          className={cn(
            "mt-2.5 flex items-start gap-1.5 px-1 text-xs",
            item.tone === "error" ? "text-status-blocked" : item.tone === "warn" ? "text-status-tool" : item.tone === "good" ? "text-status-done" : "justify-center text-muted-foreground",
          )}
        >
          {(item.tone === "error" || item.tone === "warn") && <CircleAlert className="mt-px size-3.5 shrink-0" />}
          <span className="break-words">{item.text}</span>
        </div>
      );
  }
}

function ToolBurst({ item }: { item: Extract<Item, { kind: "tools" }> }) {
  const [open, setOpen] = useState(false);
  const counts = new Map<string, number>();
  for (const t of item.tools) counts.set(toolLabel(t.tool), (counts.get(toolLabel(t.tool)) ?? 0) + 1);
  const summary = [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(" · ");
  const single = item.tools.length === 1 ? item.tools[0]! : null;
  return (
    <div className="mt-1.5 flex gap-2.5">
      <div className="w-7 shrink-0" />
      <div className="min-w-0 flex-1">
        <button
          onClick={() => setOpen(!open)}
          className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-1 text-left text-xs text-muted-foreground hover:bg-surface-subtle"
          aria-expanded={open}
        >
          <Wrench className="size-3 shrink-0" style={{ color: roleColor(item.from.role) }} />
          {single ? (
            <span className="min-w-0 truncate">
              <span className="font-medium text-foreground/80">{toolLabel(single.tool)}</span>
              {single.text && <span className="font-mono"> {single.text}</span>}
            </span>
          ) : (
            <span className="min-w-0 truncate">
              <span className="font-medium text-foreground/80">{item.tools.length} steps</span> · {summary}
            </span>
          )}
          {!single && <ChevronRight className={cn("ml-auto size-3 shrink-0 transition-transform", open && "rotate-90")} />}
        </button>
        {open && !single && (
          <ul className="mt-0.5 mb-1 flex flex-col gap-0.5 border-l pl-3 ml-2.5">
            {item.tools.map((t, i) => (
              <li key={i} className="truncate font-mono text-[11px] text-muted-foreground">
                <span className="text-foreground/70">{toolLabel(t.tool)}</span> {t.text}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function Collapsible({ title, text, images }: { title: React.ReactNode; text: string; images?: AttachmentRef[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2.5">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-xs text-muted-foreground hover:bg-surface-subtle" aria-expanded={open}>
        <ChevronRight className={cn("size-3 transition-transform", open && "rotate-90")} />
        <span className="flex items-center gap-1">{title}</span>
      </button>
      {open && (
        <div className="mt-1 rounded-md border bg-surface px-2.5 py-2 text-xs whitespace-pre-wrap">
          {text}
          <ImageThumbs images={images} size="sm" className="mt-2" />
        </div>
      )}
    </div>
  );
}

const PROCESS = { free: "Free", agile: "Agile", waterfall: "Waterfall" } as const;
const OUTCOME = { success: "Completed", budget: "Turn budget used", stalled: "Stalled", stopped: "Stopped", failed: "Failed" } as const;

function MissionCard({ item }: { item: Extract<Item, { kind: "mission" }> }) {
  const m = item.mission;
  const done = item.phase === "completed";
  return (
    <motion.div {...enter} className={cn("mt-4 rounded-lg border px-3 py-2.5", done && m.outcome === "success" && "border-status-done/40")}>
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Flag className="size-3.5" />
        <span className="font-semibold text-foreground">{done ? `Mission ${OUTCOME[m.outcome ?? "success"].toLowerCase()}` : "Mission started"}</span>
        <span>· {PROCESS[m.process]}</span>
        <span className="ml-auto tabular-nums">{time(item.at)}</span>
      </div>
      <p className="mt-1 font-medium">{m.goal}</p>
      <ImageThumbs images={m.attachments} size="sm" className="mt-1.5" />
      {done ? (
        <>
          {m.summary && (
            <div className="mt-2 border-t pt-2">
              <div className="mb-1 text-xs text-muted-foreground">Ace's report</div>
              <Markdown text={m.summary} />
            </div>
          )}
          <p className="mt-1.5 text-xs text-muted-foreground">{m.turns_used} turns used</p>
        </>
      ) : (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {m.briefs.map((b) => (
            <span key={b.agent.id} className="flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px]">
              <Avatar agent={b.agent} size="sm" /> {b.agent.name}
            </span>
          ))}
        </div>
      )}
    </motion.div>
  );
}

function DraftRow({ draft }: { draft: Draft }) {
  const thinkingOnly = !draft.text.trim();
  return (
    <div className="mt-3.5 flex gap-2.5" aria-live="polite">
      <div className="w-7 shrink-0"><Avatar agent={draft.agent} /></div>
      <div className="min-w-0 flex-1">
        <div className="mb-0.5 flex items-center gap-1.5 text-xs">
          <span className="font-semibold" style={{ color: roleColor(draft.agent.role) }}>{draft.agent.name}</span>
          <span className="text-muted-foreground">{thinkingOnly ? "is thinking" : "is writing"}</span>
          <ThinkingDots color={roleColor(draft.agent.role)} />
        </div>
        {thinkingOnly ? (
          <p className="line-clamp-2 text-xs text-muted-foreground italic">{draft.thinking.trim().split("\n").pop()}</p>
        ) : (
          <div className="break-words">
            <Markdown text={draft.text} />
            <span className="ml-0.5 inline-block h-3.5 w-1.5 animate-pulse rounded-[1px] bg-foreground/60 align-middle" />
          </div>
        )}
      </div>
    </div>
  );
}
