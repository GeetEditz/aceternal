import { useEffect, useMemo, useState } from "react";
import { Link, Outlet, useLocation, useMatch, useNavigate, useOutletContext, useParams } from "react-router";
import { Flag, PanelRight, Plus, Settings2 } from "lucide-react";
import { api, type Agent, type Project } from "@/build/api";
import { sessionLines } from "@/build/session";
import { rememberProject } from "@/app/settings";
import { useTitle } from "@/app/useTitle";
import { Button } from "@/components/ui/button";
import { SlidingUnderlineTabs } from "@/components/microkit/sliding-underline-tabs";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { OfficeCanvas } from "@/office/OfficeCanvas";
import { AgentDrawer } from "@/panels/AgentDrawer";
import { HireAgentDialog } from "@/panels/HireAgentDialog";
import { InputBar } from "@/panels/InputBar";
import { LiveFeed } from "@/panels/LiveFeed";
import { ApprovalDialog, MissionBar, MissionBriefing, MissionHistory, useActiveMission, usePendingApprovals } from "@/panels/Missions";
import { RemoveProjectDialog } from "@/panels/RemoveProjectDialog";
import { CodeView } from "@/panels/CodeView";
import { PreviewBar } from "@/panels/PreviewBar";
import { TaskBoardPanel } from "@/panels/TaskBoardPanel";
import { TeamStrip } from "@/panels/TeamStrip";
import { useBuildStore } from "@/store/buildStore";
import { useRunStore } from "@/store/runStore";
import type { AceternalEvent } from "@/types/events";
import { connectRunStream } from "@/ws/client";

interface OfficeContext {
  project: Project;
  agents: Agent[];
  events: AceternalEvent[];
}

/**
 * /projects/:projectId: the project's 3D office. This route owns the canvas and
 * the WebSocket; its child routes (agent drawer, tasks, code) render as overlays
 * in the <Outlet/>, so switching between them never remounts or reconnects.
 */
export function ProjectOffice() {
  const { projectId = "" } = useParams();
  const navigate = useNavigate();
  const b = useBuildStore();
  const { streams, watch, addEvent, setConnection, addLive } = useRunStore();
  const allDrafts = useRunStore((s) => s.drafts);
  const [missing, setMissing] = useState(false);
  const [feed, setFeed] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  const [hire, setHire] = useState(false);
  const [removing, setRemoving] = useState(false);

  useEffect(() => {
    setMissing(false);
    void b.openProject(projectId).then((p) => {
      if (p) rememberProject(p.id);
      else setMissing(true);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  const project = b.project?.id === projectId ? b.project : null;
  useTitle(project ? `Office · ${project.name}` : "Office");

  const runId = project?.run_id ?? null;
  useEffect(() => {
    if (!runId) return;
    watch([runId]);
    return connectRunStream(runId, { onEvent: addEvent, onState: (s) => setConnection(runId, s), onLive: addLive });
  }, [runId, watch, addEvent, setConnection, addLive]);

  const events = useMemo(() => (runId ? streams[runId]?.events ?? [] : []), [runId, streams]);
  const mission = useActiveMission(events);
  const [pending, reloadPending] = usePendingApprovals(projectId, events);
  const decide = (id: string, d: "approved" | "denied" | "always") => void api.decide(id, d).finally(reloadPending);
  const drafts = useMemo(() => Object.values(allDrafts).filter((d) => b.agents.some((a) => a.id === d.agent.id)), [allDrafts, b.agents]);
  // Mission progress: tasks created since the mission started.
  const missionTasks = useMemo(() => {
    if (!mission) return { done: 0, total: 0 };
    const start = events.findIndex((e) => e.type === "mission_started" && e.payload.mission.id === mission.id);
    const status = new Map<string, string>();
    for (const e of events.slice(Math.max(0, start))) {
      if (e.type === "task_created" || (e.type === "task_updated" && status.has(e.payload.task.id))) status.set(e.payload.task.id, e.payload.task.status);
      if (e.type === "task_deleted") status.delete(e.payload.id);
    }
    return { done: [...status.values()].filter((s) => s === "done").length, total: status.size };
  }, [events, mission]);
  const last = events[events.length - 1];
  useEffect(() => {
    if (!last) return;
    if (last.type === "agent_hired" || last.type === "agent_removed" || last.type === "circuit_breaker" ||
        (last.type === "session_entry" && ["turn_completed", "error"].includes(last.payload.kind))) {
      void b.refreshAgents();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last?.seq]);

  const selected = b.agents.find((a) => a.id === b.selectedAgentId) ?? null;
  // The open drawer's agent (child route param) is where the camera flies.
  const drawerMatch = useMatch("/projects/:projectId/agents/:agentId");
  const focusId = drawerMatch?.params.agentId ?? null;
  const selectedLines = useMemo(() => (selected ? sessionLines(events, selected.id) : []), [events, selected]);

  if (missing) {
    return (
      <div className="flex h-full items-center justify-center p-6 text-center">
        <div>
          <p className="font-medium">Project not found</p>
          <Link to="/projects" className="mt-2 inline-block text-primary hover:underline">All projects</Link>
        </div>
      </div>
    );
  }
  if (!project || !runId) return <div className="flex h-full items-center justify-center text-muted-foreground">Loading project…</div>;


  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-10 shrink-0 items-center gap-4 border-b px-4">
          <span className="font-medium">{project.name}</span>
          <ProjectTabs projectId={project.id} />
          {!mission && b.agents.length > 0 && (
            <Button size="xs" variant="outline" className="ml-auto" onClick={() => navigate(`/projects/${project.id}/missions/new`)}>
              <Flag /> New mission
            </Button>
          )}
          <Button variant="ghost" size="icon-sm" className={cn(!(!mission && b.agents.length > 0) && "ml-auto")} onClick={() => setRemoving(true)} aria-label="Project settings" title="Project settings">
            <Settings2 />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => setFeed(!feed)} aria-label="Toggle live feed">
            <PanelRight />
          </Button>
        </div>
        {mission && <MissionBar mission={mission} tasks={missionTasks} onOpen={() => navigate(`/projects/${project.id}/missions`)} />}
        <PreviewBar projectId={project.id} events={events} />
        <div className="relative min-h-0 flex-1">
          <OfficeCanvas
            runId={runId}
            selectedId={selected?.id ?? null}
            focusId={focusId}
            onSelect={(id) => navigate(`/projects/${project.id}/agents/${id}`)}
            onOpenBoard={() => navigate(`/projects/${project.id}/tasks`)}
          />
          {b.agents.length === 0 && (
            <div className="pointer-events-none absolute inset-0 flex items-end justify-center pb-10">
              <div className="pointer-events-auto rounded-lg border bg-background px-5 py-4 text-center">
                <p className="font-medium">An empty studio</p>
                <p className="mt-0.5 text-muted-foreground">Hire Ace, the lead, to start working in this project.</p>
                <Button className="mt-3" onClick={() => setHire(true)}><Plus /> Hire Ace</Button>
              </div>
            </div>
          )}
        </div>
        <TeamStrip
          agents={b.agents}
          events={events}
          selectedId={b.selectedAgentId}
          onSelect={b.selectAgent}
          onSession={(id) => navigate(`/projects/${project.id}/agents/${id}`)}
          onHire={() => setHire(true)}
          onChanged={() => void b.refreshAgents()}
        />
        {selected && (
          <InputBar
            projectId={project.id}
            onAgentsChanged={() => void b.refreshAgents()}
            agents={b.agents}
            agent={selected}
            lines={selectedLines}
            onSelect={b.selectAgent}
            onOpenSession={() => navigate(`/projects/${project.id}/agents/${selected.id}`)}
          />
        )}
      </div>

      <aside
        className={cn(
          "shrink-0 overflow-hidden border-l bg-background transition-[width] duration-200 ease-out max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-20",
          feed ? "w-96" : "w-0 border-l-0",
        )}
      >
        <div className="flex h-full w-96 flex-col">
          <div className="flex h-10 shrink-0 items-center gap-2 border-b px-4 text-xs font-medium text-muted-foreground">
            Live Feed
            {drafts.length > 0 && <span className="flex items-center gap-1 font-normal"><span className="size-1.5 animate-pulse rounded-full bg-status-thinking" /> live</span>}
          </div>
          <div className="min-h-0 flex-1">
            <LiveFeed events={events} drafts={drafts} pending={pending} onDecide={decide} onReply={(a) => b.selectAgent(a.id)} />
          </div>
        </div>
      </aside>

      <HireAgentDialog
        projectId={project.id}
        open={hire}
        onOpenChange={setHire}
        onHired={(a) => void b.refreshAgents().then(() => b.selectAgent(a.id))}
      />
      <RemoveProjectDialog project={project} open={removing} onOpenChange={setRemoving} />
      <ApprovalDialog pending={pending} onDecide={decide} />
      <Outlet context={{ project, agents: b.agents, events } satisfies OfficeContext} />
    </div>
  );
}

const TABS = [
  { key: "", label: "Office" },
  { key: "tasks", label: "Tasks" },
  { key: "missions", label: "Missions" },
  { key: "code", label: "Code" },
];

function ProjectTabs({ projectId }: { projectId: string }) {
  const { pathname } = useLocation();
  const sub = pathname.split("/")[3] ?? "";
  const active = Math.max(0, TABS.findIndex((t) => t.key === (sub === "agents" ? "" : sub)));
  return (
    <SlidingUnderlineTabs
      label="Project views"
      className="w-80 self-end"
      tabs={TABS}
      active={active}
      renderTab={(t, i, className) => (
        <Link key={t.key} to={`/projects/${projectId}${t.key ? `/${t.key}` : ""}`} role="tab" aria-selected={i === active} className={className}>
          {t.label}
        </Link>
      )}
    />
  );
}

/** /projects/:projectId/agents/:agentId: the Agent Drawer, open over the office. */
export function AgentDrawerRoute() {
  const { agentId = "" } = useParams();
  const navigate = useNavigate();
  const { project, agents, events } = useOutletContext<OfficeContext>();
  const agent = agents.find((a) => a.id === agentId) ?? null;
  const lines = useMemo(() => sessionLines(events, agentId), [events, agentId]);
  useTitle(agent ? `${agent.name} · ${project.name}` : `Agent · ${project.name}`, 1);
  const close = () => navigate(`/projects/${project.id}`);
  const selectAgent = useBuildStore((s) => s.selectAgent);
  useEffect(() => {
    if (agent) selectAgent(agent.id);
  }, [agent, selectAgent]);
  if (!agent) {
    // Agents load just after the project; only complain once they have.
    return agents.length ? <PlaceholderSheet title="Agent not found" body="This agent is not on the team." onClose={close} /> : null;
  }
  return <AgentDrawer agent={agent} lines={lines} open onOpenChange={(open) => !open && close()} />;
}

function PlaceholderSheet({ title, body, onClose }: { title: string; body: string; onClose: () => void }) {
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="data-[side=right]:sm:max-w-lg">
        <SheetHeader className="px-5 py-4">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{body}</SheetDescription>
        </SheetHeader>
      </SheetContent>
    </Sheet>
  );
}

/** /projects/:projectId/tasks: the editable task board over the office. */
export function TasksRoute() {
  const { project, agents, events } = useOutletContext<OfficeContext>();
  const navigate = useNavigate();
  useTitle(`Tasks · ${project.name}`, 1);
  return (
    <Sheet open onOpenChange={(open) => !open && navigate(`/projects/${project.id}`)}>
      <SheetContent className="w-full gap-0 p-0 data-[side=right]:sm:max-w-[min(1240px,94vw)]">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle>Task board</SheetTitle>
          <SheetDescription>Drag cards between columns, click one to edit it. The office wall shows the same board.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1">
          <TaskBoardPanel projectId={project.id} agents={agents} events={events} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** /projects/:projectId/missions: past missions with their briefs and reports. */
export function MissionsRoute() {
  const { project, events } = useOutletContext<OfficeContext>();
  const navigate = useNavigate();
  useTitle(`Missions · ${project.name}`, 1);
  return (
    <Sheet open onOpenChange={(open) => !open && navigate(`/projects/${project.id}`)}>
      <SheetContent className="w-full gap-0 p-0 data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle>Missions</SheetTitle>
          <SheetDescription>Every mission's goal, each agent's brief and Ace's final report.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1">
          <MissionHistory projectId={project.id} events={events} onNew={() => navigate(`/projects/${project.id}/missions/new`)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** /projects/:projectId/missions/new: the mission briefing panel. */
export function NewMissionRoute() {
  const { project, agents } = useOutletContext<OfficeContext>();
  const navigate = useNavigate();
  const refreshAgents = useBuildStore((s) => s.refreshAgents);
  useTitle(`New mission · ${project.name}`, 1);
  const close = () => navigate(`/projects/${project.id}`);
  return (
    <Sheet open onOpenChange={(open) => !open && close()}>
      <SheetContent className="w-full gap-0 p-0 data-[side=right]:sm:max-w-2xl">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle>New mission</SheetTitle>
          <SheetDescription>Give the team one goal and each agent its own instructions. Ace turns it into tasks; the team coordinates from there.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1">
          <MissionBriefing projectId={project.id} agents={agents} onStarted={close} onCancel={close} onAgentsChanged={() => void refreshAgents()} />
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** /projects/:projectId/code: files, each agent's branch, diffs per branch and per commit. */
export function CodeRoute() {
  const { project, events } = useOutletContext<OfficeContext>();
  const navigate = useNavigate();
  useTitle(`Code · ${project.name}`, 1);
  return (
    <Sheet open onOpenChange={(open) => !open && navigate(`/projects/${project.id}`)}>
      <SheetContent className="w-full gap-0 p-0 data-[side=right]:sm:max-w-[min(1320px,96vw)]">
        <SheetHeader className="border-b px-5 py-4">
          <SheetTitle>Code</SheetTitle>
          <SheetDescription>Every branch, its files and its changes. Agents work on their own branches; finished work is merged into main after the final review.</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1">
          <CodeView projectId={project.id} events={events} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
