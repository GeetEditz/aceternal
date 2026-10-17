import { useEffect, useMemo, useState } from "react";
import { FolderOpen, FolderPlus, PanelLeft, PanelRight, Plus } from "lucide-react";
import { sessionLines } from "@/build/session";
import { statusColor } from "@/agentColors";
import { Button } from "@/components/ui/button";
import { AgentDrawer } from "@/panels/AgentDrawer";
import { InputBar } from "@/panels/InputBar";
import { LiveFeed } from "@/panels/LiveFeed";
import { TeamStrip } from "@/panels/TeamStrip";
import { OfficeCanvas } from "@/office/OfficeCanvas";
import { HireAgentDialog } from "@/panels/HireAgentDialog";
import { NewProjectDialog, OpenProjectDialog } from "@/panels/ProjectDialogs";
import { useBuildStore } from "@/store/buildStore";
import { useRunStore } from "@/store/runStore";
import { connectRunStream } from "@/ws/client";
import { cn } from "@/lib/utils";

const isNarrow = () => window.matchMedia("(max-width: 767px)").matches;

/** Build Mode (Section 14): the project's 3D office, the team, the Live Feed and the input bar. */
export function BuildPage() {
  const b = useBuildStore();
  const { streams, watch, addEvent, setConnection } = useRunStore();
  // On phones the sidebar floats over the chat and starts closed.
  const [sidebar, setSidebar] = useState(() => !isNarrow());
  const closeIfNarrow = () => isNarrow() && setSidebar(false);
  const [feed, setFeed] = useState(() => window.matchMedia("(min-width: 1024px)").matches);
  const [dialog, setDialog] = useState<"new" | "open" | "hire" | null>(null);

  useEffect(() => {
    void b.init();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // One event stream per open project (its long-lived build channel).
  const runId = b.project?.run_id ?? null;
  useEffect(() => {
    if (!runId) return;
    watch([runId]);
    return connectRunStream(runId, { onEvent: addEvent, onState: (s) => setConnection(runId, s) });
  }, [runId, watch, addEvent, setConnection]);

  const events = useMemo(() => (runId ? streams[runId]?.events ?? [] : []), [runId, streams]);
  const last = events[events.length - 1];

  // Agent counters (turns, cost, status) live in the DB: refresh when a turn ends.
  useEffect(() => {
    if (!last || last.type === "agent_hired" || last.type === "agent_removed" || (last.type === "session_entry" && ["turn_completed", "error"].includes(last.payload.kind))) {
      void b.refreshAgents();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last?.seq]);

  const selected = b.agents.find((a) => a.id === b.selectedAgentId) ?? null;
  const selectedLines = useMemo(() => (selected ? sessionLines(events, selected.id) : []), [events, selected]);

  const onProject = (p: Parameters<typeof b.openProject>[0]) => {
    void b.loadProjects();
    void b.openProject(p);
  };

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b px-3">
        <Button variant="ghost" size="icon" onClick={() => setSidebar(!sidebar)} aria-label="Toggle sidebar">
          <PanelLeft />
        </Button>
        <span className="font-semibold tracking-tight">Aceternal</span>
        {b.project && (
          <span className="hidden min-w-0 items-baseline gap-2 truncate sm:flex">
            <span className="text-muted-foreground">/</span>
            <span className="font-medium">{b.project.name}</span>
            <span className="hidden truncate font-mono text-xs text-muted-foreground md:inline">{b.project.path}</span>
          </span>
        )}
        <div className="ml-auto flex items-center gap-3 text-xs text-muted-foreground">
          {b.health && (
            <span className="flex items-center gap-1.5">
              <span
                className="size-1.5 rounded-full"
                style={{ backgroundColor: statusColor(b.health.engine.logged_in ? "done" : "blocked") }}
              />
              <span className="hidden whitespace-nowrap lg:inline">{b.health.engine.detail}</span>
            </span>
          )}
          <a href="/dev" className="hover:text-foreground">dev</a>
          {b.project && (
            <Button variant="ghost" size="icon" onClick={() => setFeed(!feed)} aria-label="Toggle live feed">
              <PanelRight />
            </Button>
          )}
        </div>
      </header>

      {b.error && (
        <div className="flex items-center justify-between border-b px-4 py-2 text-sm text-status-blocked">
          {b.error}
          <button className="text-muted-foreground hover:text-foreground" onClick={() => b.setError(null)}>dismiss</button>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        <aside
          className={cn(
            "shrink-0 overflow-hidden border-r bg-surface transition-[width] duration-200 ease-out max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-20",
            sidebar ? "w-64" : "w-0 border-r-0",
          )}
        >
          <div className="flex h-full w-64 flex-col gap-6 overflow-y-auto p-3">
            <section>
              <SectionTitle>Projects</SectionTitle>
              <div className="flex flex-col">
                {b.projects.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => {
                      void b.openProject(p);
                      closeIfNarrow();
                    }}
                    className={cn(
                      "truncate rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-subtle",
                      p.id === b.project?.id && "bg-surface-subtle font-medium",
                    )}
                    title={p.path}
                  >
                    {p.name}
                  </button>
                ))}
              </div>
              <div className="mt-2 flex gap-1.5">
                <Button variant="outline" size="sm" onClick={() => setDialog("new")}>
                  <FolderPlus /> New
                </Button>
                <Button variant="outline" size="sm" onClick={() => setDialog("open")}>
                  <FolderOpen /> Open
                </Button>
              </div>
            </section>

          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          {!b.project ? (
            <EmptyState
              title="Open a project"
              body="Create a new project folder or open an existing one. Your AI team works inside it."
              actions={
                <>
                  <Button onClick={() => setDialog("new")}><FolderPlus /> New project</Button>
                  <Button variant="outline" onClick={() => setDialog("open")}><FolderOpen /> Open folder</Button>
                </>
              }
            />
          ) : (
            <>
              <div className="relative min-h-0 flex-1">
                {runId && (
                  <OfficeCanvas
                    runId={runId}
                    selectedId={b.selectedAgentId}
                    onSelect={(id) => {
                      b.selectAgent(id);
                      b.setDrawerOpen(true);
                    }}
                  />
                )}
                {b.agents.length === 0 && (
                  <div className="pointer-events-none absolute inset-0 flex items-end justify-center pb-10">
                    <div className="pointer-events-auto rounded-lg border bg-background px-5 py-4 text-center">
                      <p className="font-medium">An empty studio</p>
                      <p className="mt-0.5 text-muted-foreground">Hire Ace, the lead, to start working in this project.</p>
                      <Button className="mt-3" onClick={() => setDialog("hire")}><Plus /> Hire Ace</Button>
                    </div>
                  </div>
                )}
              </div>
              <TeamStrip
                agents={b.agents}
                events={events}
                selectedId={b.selectedAgentId}
                onSelect={b.selectAgent}
                onSession={(id) => {
                  b.selectAgent(id);
                  b.setDrawerOpen(true);
                }}
                onHire={() => setDialog("hire")}
              />
              {selected && (
                <InputBar
                  agents={b.agents}
                  agent={selected}
                  lines={selectedLines}
                  onSelect={b.selectAgent}
                  onOpenSession={() => b.setDrawerOpen(true)}
                />
              )}
            </>
          )}
        </main>

        {b.project && (
          <aside
            className={cn(
              "shrink-0 overflow-hidden border-l bg-background transition-[width] duration-200 ease-out max-lg:absolute max-lg:inset-y-0 max-lg:right-0 max-lg:z-20",
              feed ? "w-80" : "w-0 border-l-0",
            )}
          >
            <div className="flex h-full w-80 flex-col">
              <div className="flex h-10 shrink-0 items-center border-b px-4 text-xs font-medium text-muted-foreground">Live Feed</div>
              <div className="min-h-0 flex-1">
                <LiveFeed events={events} />
              </div>
            </div>
          </aside>
        )}
      </div>

      <AgentDrawer agent={selected} lines={selectedLines} open={b.drawerOpen} onOpenChange={b.setDrawerOpen} />
      <NewProjectDialog open={dialog === "new"} onOpenChange={(o) => setDialog(o ? "new" : null)} onDone={onProject} />
      <OpenProjectDialog open={dialog === "open"} onOpenChange={(o) => setDialog(o ? "open" : null)} onDone={onProject} />
      {b.project && (
        <HireAgentDialog
          projectId={b.project.id}
          open={dialog === "hire"}
          onOpenChange={(o) => setDialog(o ? "hire" : null)}
          onHired={(a) => {
            void b.refreshAgents().then(() => b.selectAgent(a.id));
          }}
        />
      )}
    </div>
  );
}

function SectionTitle({ children }: { children: React.ReactNode }) {
  return <h3 className="mb-1.5 px-2 text-xs font-medium text-muted-foreground">{children}</h3>;
}

function EmptyState({ title, body, actions }: { title: string; body: string; actions: React.ReactNode }) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="max-w-sm text-center">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <p className="mt-1.5 text-muted-foreground">{body}</p>
        <div className="mt-5 flex justify-center gap-2">{actions}</div>
      </div>
    </div>
  );
}
