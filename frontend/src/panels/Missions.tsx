import { useEffect, useMemo, useState } from "react";
import { Check, ChevronRight, Flag, Pause, Play, ShieldAlert, Square, X } from "lucide-react";
import { api, type Agent, type Mission, type MissionDefaults, type PendingApproval } from "@/build/api";
import { roleLabel } from "@/build/format";
import { roleColor } from "@/agentColors";
import { AttachButton, DraftTray, ImageThumbs, useImageDraft } from "@/components/attachments";
import { VisionWarning } from "./InputBar";
import { Markdown } from "@/components/Markdown";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import type { AceternalEvent, AgentRef, MissionProcess, MissionView } from "@/types/events";

/** The project's mission that has not ended, from the event stream. */
export function useActiveMission(events: AceternalEvent[]): MissionView | null {
  return useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i]!;
      if (e.type === "mission_started" || e.type === "mission_updated" || e.type === "mission_completed") {
        const m = e.payload.mission;
        return m.status === "completed" || m.status === "stopped" ? null : m;
      }
    }
    return null;
  }, [events]);
}

/** Pending approvals, refreshed whenever one is asked for or answered. */
export function usePendingApprovals(projectId: string, events: AceternalEvent[]): [PendingApproval[], () => void] {
  const [pending, setPending] = useState<PendingApproval[]>([]);
  const marker = useMemo(
    () => events.filter((e) => e.type === "approval_request" || e.type === "approval_resolved").length,
    [events],
  );
  const reload = () => void api.approvals(projectId).then(setPending).catch(() => setPending([]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reload, [projectId, marker]);
  return [pending, reload];
}

const PROCESSES: { value: MissionProcess; label: string; hint: string }[] = [
  { value: "free", label: "Free", hint: "Ace assigns tasks freely; work follows the dependencies." },
  { value: "agile", label: "Agile", hint: "Short sprints with a stand-up, each giving a working increment." },
  { value: "waterfall", label: "Waterfall", hint: "Requirements → design → build → test → review, strictly in order." },
];

/**
 * Mission briefing: one shared goal, one instruction box per agent (pre-filled
 * from their role), the process model and a turn budget.
 */
export function MissionBriefing({ projectId, agents, onStarted, onCancel, onAgentsChanged }: {
  projectId: string;
  agents: Agent[];
  onStarted: (m: Mission) => void;
  onCancel: () => void;
  onAgentsChanged?: () => void;
}) {
  const [defaults, setDefaults] = useState<MissionDefaults | null>(null);
  const [goal, setGoal] = useState("");
  const [process, setProcess] = useState<MissionProcess>("free");
  const [briefs, setBriefs] = useState<Record<string, string>>({});
  const [briefImages, setBriefImages] = useState<Record<string, { ids: string[]; count: number; uploading: boolean }>>({});
  const [budget, setBudget] = useState(60);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const goalImages = useImageDraft(projectId);

  useEffect(() => {
    void api.missionDefaults(projectId).then((d) => {
      setDefaults(d);
      setBudget(d.turn_budget);
      setBriefs(Object.fromEntries(d.briefs.map((b) => [b.agent.id, b.instructions])));
    });
  }, [projectId, agents.length]);

  // Agents whose model can't see the images they would get (goal images go to everyone).
  const blind = agents.filter((a) => a.vision === false && (goalImages.items.length > 0 || (briefImages[a.id]?.count ?? 0) > 0));
  const uploading = goalImages.uploading || Object.values(briefImages).some((b) => b.uploading);

  const start = async (textOnlyOk = false) => {
    setBusy(true);
    setError(null);
    try {
      const m = await api.startMission(projectId, {
        goal: goal.trim(),
        process,
        turn_budget: budget,
        attachments: goalImages.ids,
        text_only_ok: textOnlyOk,
        briefs: Object.entries(briefs).map(([agent_id, instructions]) => ({ agent_id, instructions, attachments: briefImages[agent_id]?.ids ?? [] })),
      });
      onStarted(m);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  if (!defaults) return <div className="p-6 text-muted-foreground">Loading the team…</div>;
  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
        <Label htmlFor="mission-goal" className="text-sm font-medium">Mission goal</Label>
        <p className="mb-1.5 text-xs text-muted-foreground">Shared by the whole team. Be concrete about what done looks like. Attach mockups or screenshots if they help.</p>
        <div className={cn("rounded-md", goalImages.dragging && "ring-2 ring-primary/40")} {...goalImages.dropProps}>
          <Textarea
            id="mission-goal"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            onPaste={goalImages.onPaste}
            rows={3}
            placeholder="e.g. A small Express web app that greets a user by name, with tests and a README."
            className="shadow-none"
          />
          <div className="mt-1.5 flex items-start gap-2">
            <AttachButton draft={goalImages} size="icon-sm" />
            <DraftTray draft={goalImages} className="min-w-0 flex-1 pt-0.5" />
          </div>
        </div>

        <div className="mt-5 text-sm font-medium">Process model</div>
        <div className="mt-1.5 grid gap-2 sm:grid-cols-3">
          {PROCESSES.map((p) => (
            <button
              key={p.value}
              type="button"
              onClick={() => setProcess(p.value)}
              aria-pressed={process === p.value}
              className={cn("rounded-lg border px-3 py-2 text-left transition-colors hover:border-muted-foreground/50",
                process === p.value && "border-foreground hover:border-foreground")}
            >
              <div className="font-medium">{p.label}</div>
              <div className="mt-0.5 text-xs text-muted-foreground">{p.hint}</div>
            </button>
          ))}
        </div>

        <div className="mt-5 flex items-baseline justify-between">
          <div className="text-sm font-medium">Instructions per agent</div>
          <span className="text-xs text-muted-foreground">{defaults.briefs.length} on the team</span>
        </div>
        <p className="mb-2 text-xs text-muted-foreground">Each agent gets its own box plus the goal, the roster and the team rules. Ace plans around these.</p>
        {!defaults.has_lead && (
          <p className="mb-2 rounded-md border border-status-tool/40 bg-surface px-3 py-2 text-xs">Hire Ace (the lead) first: Ace turns the goal into tasks.</p>
        )}
        <div className="flex flex-col gap-2.5">
          {defaults.briefs.map((b) => (
            <BriefBox
              key={b.agent.id}
              projectId={projectId}
              agent={b.agent}
              value={briefs[b.agent.id] ?? ""}
              onChange={(v) => setBriefs((x) => ({ ...x, [b.agent.id]: v }))}
              onImages={(ids, count, up) => setBriefImages((x) => ({ ...x, [b.agent.id]: { ids, count, uploading: up } }))}
            />
          ))}
        </div>

        <div className="mt-5 flex items-center gap-3">
          <Label htmlFor="mission-budget" className="text-sm font-medium">Turn budget</Label>
          <Input id="mission-budget" type="number" min={1} max={500} value={budget}
                 onChange={(e) => setBudget(Math.max(1, Number(e.target.value) || 1))} className="w-24 shadow-none" />
          <span className="text-xs text-muted-foreground">All agents' turns together. At the limit Ace writes the final report.</span>
        </div>
        {blind.length > 0 && (
          <div className="mt-4 flex flex-col gap-2">
            {blind.map((a) => <VisionWarning key={a.id} agent={a} onSwitched={onAgentsChanged} />)}
          </div>
        )}
      </div>
      <div className="flex items-center gap-2 border-t px-5 py-3">
        {error && <span className="text-sm text-status-blocked">{error}</span>}
        <Button variant="ghost" className="ml-auto" onClick={onCancel}>Cancel</Button>
        {blind.length > 0 ? (
          <Button disabled={busy || uploading || !goal.trim() || !defaults.has_lead} onClick={() => void start(true)}
                  title={`${blind.map((a) => a.name).join(", ")} get the text only (and are told images were attached)`}>
            <Flag /> Start, text only for {blind.map((a) => a.name).join(", ")}
          </Button>
        ) : (
          <Button disabled={busy || uploading || !goal.trim() || !defaults.has_lead} onClick={() => void start()}>
            <Flag /> Start mission
          </Button>
        )}
      </div>
    </div>
  );
}

/** One agent's instruction box, with its own images. */
function BriefBox({ projectId, agent, value, onChange, onImages }: {
  projectId: string;
  agent: AgentRef;
  value: string;
  onChange: (v: string) => void;
  onImages: (ids: string[], count: number, uploading: boolean) => void;
}) {
  const draft = useImageDraft(projectId);
  const key = `${draft.ids.join(",")}|${draft.items.length}|${draft.uploading}`;
  useEffect(() => onImages(draft.ids, draft.items.length, draft.uploading),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key]);
  return (
    <div className={cn("rounded-lg border px-3 py-2.5", draft.dragging && "ring-2 ring-primary/40")} {...draft.dropProps}>
      <div className="mb-1.5 flex items-center gap-2">
        <span className="size-2.5 rounded-full" style={{ backgroundColor: roleColor(agent.role) }} />
        <span className="font-medium">{agent.name}</span>
        <span className="text-xs text-muted-foreground">{roleLabel(agent.role)}</span>
        <AttachButton draft={draft} size="icon-xs" className="ml-auto" />
      </div>
      <Textarea
        aria-label={`Instructions for ${agent.name}`}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onPaste={draft.onPaste}
        rows={2}
        className="shadow-none"
      />
      <DraftTray draft={draft} className="mt-1.5" />
    </div>
  );
}

const STATUS_LABEL: Record<MissionView["status"], string> = {
  running: "Running",
  paused: "Paused",
  wrapping_up: "Wrapping up",
  completed: "Completed",
  stopped: "Stopped",
};
const OUTCOME_LABEL = { success: "Success", budget: "Turn budget used", stalled: "Stalled", stopped: "Stopped", failed: "Failed" } as const;
const PROCESS_LABEL = { free: "Free", agile: "Agile", waterfall: "Waterfall" } as const;

/** The running mission over the office: goal, progress and Pause / Resume / Stop. */
export function MissionBar({ mission, tasks, onOpen }: { mission: MissionView; tasks: { done: number; total: number }; onOpen: () => void }) {
  const [busy, setBusy] = useState(false);
  const act = (action: "pause" | "resume" | "stop") => {
    setBusy(true);
    void api.missionAction(mission.id, action).finally(() => setBusy(false));
  };
  const pct = Math.min(100, Math.round((mission.turns_used / Math.max(1, mission.turn_budget)) * 100));
  return (
    <div className="flex shrink-0 items-center gap-3 border-b bg-surface px-4 py-1.5 text-xs">
      <Flag className="size-3.5 shrink-0 text-muted-foreground" />
      <button onClick={onOpen} className="min-w-0 truncate text-left font-medium text-foreground hover:underline" title={mission.goal}>
        {mission.goal}
      </button>
      <span className="shrink-0 rounded-full border px-1.5 py-px text-muted-foreground">{PROCESS_LABEL[mission.process]}</span>
      <span className={cn("shrink-0", mission.status === "paused" ? "text-status-tool" : "text-muted-foreground")}>{STATUS_LABEL[mission.status]}</span>
      <span className="shrink-0 tabular-nums text-muted-foreground">tasks {tasks.done}/{tasks.total}</span>
      <span className="flex shrink-0 items-center gap-1.5 tabular-nums text-muted-foreground" title="Turns used of the budget">
        <span className="h-1 w-16 overflow-hidden rounded-full bg-surface-subtle">
          <span className="block h-full bg-foreground/60" style={{ width: `${pct}%` }} />
        </span>
        {mission.turns_used}/{mission.turn_budget}
      </span>
      <div className="ml-auto flex shrink-0 gap-1">
        {mission.status === "paused" ? (
          <Button size="xs" variant="outline" disabled={busy} onClick={() => act("resume")}><Play /> Resume</Button>
        ) : (
          <Button size="xs" variant="outline" disabled={busy || mission.status === "wrapping_up"} onClick={() => act("pause")}><Pause /> Pause</Button>
        )}
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => act("stop")}><Square /> Stop</Button>
      </div>
    </div>
  );
}

/** Past (and current) missions with their briefs and Ace's report. */
export function MissionHistory({ projectId, events, onNew }: { projectId: string; events: AceternalEvent[]; onNew: () => void }) {
  const [missions, setMissions] = useState<Mission[] | null>(null);
  const marker = events.filter((e) => e.type.startsWith("mission_")).length;
  useEffect(() => void api.missions(projectId).then(setMissions), [projectId, marker]);
  const [open, setOpen] = useState<string | null>(null);
  if (!missions) return <div className="p-6 text-muted-foreground">Loading…</div>;
  return (
    <div className="h-full overflow-y-auto px-5 py-4">
      <div className="mb-3 flex items-center">
        <span className="text-xs text-muted-foreground">{missions.length} mission{missions.length === 1 ? "" : "s"}</span>
        <Button size="sm" className="ml-auto" onClick={onNew}><Flag /> New mission</Button>
      </div>
      {missions.length === 0 && <p className="py-8 text-center text-muted-foreground">No missions yet. Brief the team to start one.</p>}
      <div className="flex flex-col gap-2">
        {missions.map((m) => {
          const expanded = open === m.id || (open == null && m === missions[0]);
          return (
            <div key={m.id} className="rounded-lg border">
              <button onClick={() => setOpen(expanded ? "" : m.id)} className="flex w-full items-center gap-2 px-3 py-2.5 text-left" aria-expanded={expanded}>
                <ChevronRight className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform", expanded && "rotate-90")} />
                <span className="min-w-0 flex-1 truncate font-medium">{m.goal}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{PROCESS_LABEL[m.process]}</span>
                <span className={cn("shrink-0 text-xs", m.outcome === "success" ? "text-status-done" : m.outcome ? "text-status-tool" : "text-muted-foreground")}>
                  {m.outcome ? OUTCOME_LABEL[m.outcome] : STATUS_LABEL[m.status]}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{new Date(m.created_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</span>
              </button>
              {expanded && (
                <div className="border-t px-3 py-3">
                  <div className="text-xs text-muted-foreground">Goal</div>
                  <p className="mb-2 whitespace-pre-wrap">{m.goal}</p>
                  <ImageThumbs images={m.attachments} className="mb-3" />
                  <div className="mb-1 text-xs text-muted-foreground">Briefs</div>
                  <ul className="mb-3 flex flex-col gap-1.5">
                    {m.briefs.map((b) => (
                      <li key={b.agent.id} className="flex gap-2">
                        <span className="mt-1.5 size-2 shrink-0 rounded-full" style={{ backgroundColor: roleColor(b.agent.role) }} />
                        <span className="min-w-0">
                          <span className="font-medium">{b.agent.name}</span> <span className="text-muted-foreground">({roleLabel(b.agent.role)})</span>: {b.instructions}
                          <ImageThumbs images={b.attachments} size="sm" className="mt-1" />
                        </span>
                      </li>
                    ))}
                  </ul>
                  <div className="text-xs text-muted-foreground">{m.turns_used} of {m.turn_budget} turns used</div>
                  {m.summary && (
                    <div className="mt-3 rounded-md border bg-surface px-3 py-2">
                      <div className="mb-1 text-xs text-muted-foreground">Ace's report</div>
                      <Markdown text={m.summary} />
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** The Manager's door: the oldest pending request, with the exact command. */
export function ApprovalDialog({ pending, onDecide }: { pending: PendingApproval[]; onDecide: (id: string, d: "approved" | "denied" | "always") => void }) {
  const first = pending[0] ?? null;
  const [dismissed, setDismissed] = useState<string | null>(null);
  const open = first != null && dismissed !== first.id;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && first && setDismissed(first.id)}>
      <DialogContent className="sm:max-w-lg">
        {first && (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                <ShieldAlert className="size-4 text-status-tool" />
                {first.agent?.name ?? "An agent"} is asking for permission
              </DialogTitle>
              <DialogDescription>
                {first.tool === "Bash" ? "It wants to run this command in the project folder:" : `It wants to use ${first.tool}:`}
              </DialogDescription>
            </DialogHeader>
            <pre className="overflow-x-auto rounded-md border bg-surface px-3 py-2 font-mono text-xs whitespace-pre-wrap break-all">{first.action}</pre>
            {first.reason && <p className="text-sm text-muted-foreground">{first.reason}</p>}
            {first.warning && (
              <p className="flex gap-2 rounded-md border border-status-blocked/50 bg-status-blocked/5 px-3 py-2 text-sm text-status-blocked" role="alert">
                <ShieldAlert className="mt-0.5 size-4 shrink-0" /> {first.warning}
              </p>
            )}
            {pending.length > 1 && <p className="text-xs text-muted-foreground">{pending.length - 1} more waiting after this one.</p>}
            <DialogFooter className="gap-2 sm:justify-between">
              <Button variant="ghost" onClick={() => onDecide(first.id, "always")}>Always allow for this project</Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => onDecide(first.id, "denied")}><X /> Deny</Button>
                <Button onClick={() => onDecide(first.id, "approved")}><Check /> Approve</Button>
              </div>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
