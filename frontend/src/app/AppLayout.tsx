import { useEffect, useState } from "react";
import { Link, NavLink, Outlet, useNavigate, useParams } from "react-router";
import { FolderOpen, FolderPlus, PanelLeft } from "lucide-react";
import { CreateNew } from "@/components/atomixui/create-new";
import { SpotlightList } from "@/components/microkit/spotlight-indicator";
import type { Project } from "@/build/api";
import { statusColor } from "@/agentColors";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { NewProjectDialog, OpenProjectDialog } from "@/panels/ProjectDialogs";
import { useBuildStore } from "@/store/buildStore";
import { engineLabel, loadSettings, onSettingsChange, type AppSettings } from "./settings";

const isNarrow = () => window.matchMedia("(max-width: 767px)").matches;

const NAV = [
  { to: "/projects", label: "Projects" },
  { to: "/runs", label: "Runs" },
  { to: "/results", label: "Results" },
  { to: "/settings", label: "Settings" },
];

/**
 * Persistent shell (top bar + sidebar). Child routes render in the <Outlet/>,
 * so moving between them never remounts the shell; the project office route
 * keeps its canvas and WebSocket while its own sub-routes change.
 */
export function AppLayout() {
  const navigate = useNavigate();
  const { projects, health, error, loadProjects, loadHealth, setError } = useBuildStore();
  const { projectId } = useParams();
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [sidebar, setSidebar] = useState(() => !isNarrow());
  const [dialog, setDialog] = useState<"new" | "open" | null>(null);

  useEffect(() => {
    void loadProjects();
    void loadHealth();
    void loadSettings().then(setSettings);
    return onSettingsChange(setSettings);
  }, [loadProjects, loadHealth]);

  const engineOk =
    settings?.engine === "ollama" ? true : settings?.engine === "claude" ? health?.engine.logged_in !== false : false;

  const opened = (p: Project) => {
    void loadProjects();
    navigate(`/projects/${p.id}`);
  };

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-12 shrink-0 items-center gap-3 border-b px-3">
        <Button variant="ghost" size="icon" onClick={() => setSidebar(!sidebar)} aria-label="Toggle sidebar">
          <PanelLeft />
        </Button>
        <Link to="/" className="font-semibold tracking-tight">Aceternal</Link>
        <nav className="hidden items-center gap-1 md:flex">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              className={({ isActive }) =>
                cn("rounded-md px-2 py-1 text-muted-foreground transition-colors hover:text-foreground", isActive && "text-foreground")
              }
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-3 text-xs text-muted-foreground">
          <Link
            to={settings?.engine === "ollama" ? "/setup/ollama" : settings?.engine === "claude" ? "/setup/claude" : "/setup"}
            className="flex items-center gap-1.5 rounded-md border px-2 py-1 transition-colors hover:border-muted-foreground/40 hover:text-foreground"
            title="Change engine"
          >
            <span className="size-1.5 rounded-full" style={{ backgroundColor: statusColor(engineOk ? "done" : "tool") }} />
            {engineLabel(settings)}
          </Link>
          <Link to="/dev" className="hover:text-foreground">dev</Link>
        </div>
      </header>

      {error && (
        <div className="flex items-center justify-between border-b px-4 py-2 text-sm text-status-blocked">
          {error}
          <button className="text-muted-foreground hover:text-foreground" onClick={() => setError(null)}>dismiss</button>
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        <aside
          className={cn(
            "shrink-0 overflow-hidden border-r bg-surface transition-[width] duration-200 ease-out max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-30",
            sidebar ? "w-60" : "w-0 border-r-0",
          )}
        >
          <div className="flex h-full w-60 flex-col gap-1 overflow-y-auto p-3">
            <nav className="mb-4 flex flex-col md:hidden">
              {NAV.map((n) => (
                <NavLink key={n.to} to={n.to} onClick={() => isNarrow() && setSidebar(false)} className="rounded-md px-2 py-1.5 hover:bg-surface-subtle">
                  {n.label}
                </NavLink>
              ))}
            </nav>
            <h3 className="mb-1.5 px-2 text-xs font-medium text-muted-foreground">Projects</h3>
            <SpotlightList
              items={projects}
              activeIndex={projects.findIndex((p) => p.id === projectId)}
              getKey={(p) => p.id}
              renderItem={(p, active) => (
                <Link
                  to={`/projects/${p.id}`}
                  onClick={() => isNarrow() && setSidebar(false)}
                  title={p.path}
                  className={cn(
                    "block truncate rounded-md px-3 py-1.5 transition-colors hover:bg-surface-subtle",
                    active ? "font-medium text-foreground" : "text-muted-foreground",
                  )}
                >
                  {p.name}
                </Link>
              )}
            />
            <div className="mt-3">
              <CreateNew
                label="New project"
                actions={[
                  { icon: FolderPlus, label: "New folder", onSelect: () => setDialog("new") },
                  { icon: FolderOpen, label: "Open folder", onSelect: () => setDialog("open") },
                ]}
              />
            </div>
          </div>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          <Outlet context={{ openNewProject: () => setDialog("new"), openExistingProject: () => setDialog("open") }} />
        </main>
      </div>

      <NewProjectDialog open={dialog === "new"} onOpenChange={(o) => setDialog(o ? "new" : null)} onDone={opened} />
      <OpenProjectDialog open={dialog === "open"} onOpenChange={(o) => setDialog(o ? "open" : null)} onDone={opened} />
    </div>
  );
}

export interface LayoutContext {
  openNewProject: () => void;
  openExistingProject: () => void;
}
