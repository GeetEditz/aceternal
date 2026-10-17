import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, useOutletContext } from "react-router";
import { FolderOpen, FolderPlus, Trash2 } from "lucide-react";
import { api, type Project, type RunInfo } from "@/build/api";
import { RemoveProjectDialog } from "@/panels/RemoveProjectDialog";
import type { LayoutContext } from "@/app/AppLayout";
import { engineLabel, loadSettings, type AppSettings } from "@/app/settings";
import { useTitle } from "@/app/useTitle";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useBuildStore } from "@/store/buildStore";

function PageFrame({ title, intro, actions, children }: { title: string; intro?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
            {intro && <p className="mt-1 text-muted-foreground">{intro}</p>}
          </div>
          <div className="ml-auto flex flex-wrap gap-2">{actions}</div>
        </div>
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}

const when = (iso: string) => new Date(/[zZ]|[+-]\d\d:\d\d$/.test(iso) ? iso : iso + "Z").toLocaleString();

// --- /projects ---------------------------------------------------------------------

export function ProjectsPage() {
  useTitle("Projects");
  const { projects } = useBuildStore();
  const { openNewProject, openExistingProject } = useOutletContext<LayoutContext>();
  const [removing, setRemoving] = useState<Project | null>(null);
  return (
    <PageFrame
      title="Projects"
      intro="Each project is a folder your AI team works in."
      actions={
        <>
          <Button onClick={openNewProject}><FolderPlus /> New project</Button>
          <Button variant="outline" onClick={openExistingProject}><FolderOpen /> Open folder</Button>
        </>
      }
    >
      {projects.length === 0 ? (
        <p className="text-muted-foreground">No projects yet.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((p) => (
            <Link key={p.id} to={`/projects/${p.id}`} className="group relative rounded-lg border p-4 transition-colors hover:border-foreground">
              <button
                type="button"
                aria-label={`Remove ${p.name}`}
                title="Remove project"
                onClick={(e) => {
                  e.preventDefault();
                  setRemoving(p);
                }}
                className="absolute top-2 right-2 hidden rounded-md p-1.5 text-muted-foreground hover:bg-surface-subtle hover:text-status-blocked group-hover:block"
              >
                <Trash2 className="size-4" />
              </button>
              <div className="pr-6 font-medium">{p.name}</div>
              <div className="mt-1 truncate font-mono text-xs text-muted-foreground" title={p.path}>{p.path}</div>
              <div className="mt-3 text-xs text-muted-foreground">Opened {when(p.last_opened_at)}</div>
            </Link>
          ))}
        </div>
      )}
      {removing && <RemoveProjectDialog project={removing} open onOpenChange={(o) => !o && setRemoving(null)} />}
    </PageFrame>
  );
}

// --- /runs -------------------------------------------------------------------------

export const SPEEDS = [0.5, 1, 2, 5, 10, 20];

export function SpeedPicker({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger className="w-24 shadow-none" aria-label="Speed">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {SPEEDS.map((s) => (
          <SelectItem key={s} value={String(s)}>{s}x</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

// --- /settings, 404 ------------------------------------------------------

export function SettingsPage() {
  useTitle("Settings");
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [graphics, setGraphics] = useState(() => {
    try {
      return localStorage.getItem("aceternal.graphics") ?? "high";
    } catch {
      return "high";
    }
  });
  useEffect(() => void loadSettings(true).then(setSettings), []);
  const [music, setMusic] = useState(() => {
    try {
      return localStorage.getItem("aceternal.music") ?? "on";
    } catch {
      return "on";
    }
  });
  const setMusicPref = (v: string) => {
    setMusic(v);
    try {
      localStorage.setItem("aceternal.music", v);
    } catch {
      /* per-browser preference only */
    }
    window.dispatchEvent(new Event("aceternal:music"));
  };
  const setQuality = (v: string) => {
    setGraphics(v);
    try {
      localStorage.setItem("aceternal.graphics", v);
    } catch {
      /* per-browser preference only */
    }
    window.dispatchEvent(new Event("aceternal:graphics"));
  };
  const row = (label: string, value: ReactNode, action?: ReactNode) => (
    <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3 last:border-b-0">
      <span className="w-40 text-muted-foreground">{label}</span>
      <span className="min-w-0 flex-1">{value}</span>
      {action}
    </div>
  );
  return (
    <PageFrame title="Settings">
      <div className="overflow-hidden rounded-lg border">
        {row("Engine", engineLabel(settings), <Button variant="outline" size="sm" asChild><Link to="/setup">Change</Link></Button>)}
        {row("Claude model", <span className="font-mono">{settings?.claude_model ?? "…"}</span>)}
        {row(
          "Graphics",
          "High: soft shadows, ambient occlusion and bloom. Low: faster on older laptops.",
          <Select value={graphics} onValueChange={setQuality}>
            <SelectTrigger className="w-28 shadow-none" aria-label="Graphics quality"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="high">High</SelectItem>
              <SelectItem value="low">Low</SelectItem>
            </SelectContent>
          </Select>,
        )}
        {row(
          "Music",
          "Speakers in the office dance while Spotify plays on this PC (only playing / paused is read, never the song).",
          <Select value={music} onValueChange={setMusicPref}>
            <SelectTrigger className="w-28 shadow-none" aria-label="Music in the office"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="on">On</SelectItem>
              <SelectItem value="off">Off</SelectItem>
            </SelectContent>
          </Select>,
        )}
        {row("Limits", <span className="text-muted-foreground">Fix rounds, sprints and LLM-call caps are set in <code className="font-mono">.env</code></span>)}
      </div>
    </PageFrame>
  );
}

export function NotFound() {
  useTitle("Not found");
  return (
    <div className="flex min-h-dvh items-center justify-center p-6 text-center">
      <div>
        <p className="text-4xl font-semibold tracking-tight">404</p>
        <p className="mt-2 text-muted-foreground">There is nothing at this address.</p>
        <Link to="/" className="mt-4 inline-block text-primary hover:underline">Go home</Link>
      </div>
    </div>
  );
}

export function useRunsOfRace(raceId: string): RunInfo[] | null {
  const [runs, setRuns] = useState<RunInfo[] | null>(null);
  useEffect(() => void api.runs(raceId).then(setRuns).catch(() => setRuns([])), [raceId]);
  // Waterfall (Tower) on the left, Agile (Studio) on the right.
  return useMemo(() => runs && [...runs].sort((a, b) => b.mode.localeCompare(a.mode)), [runs]);
}
