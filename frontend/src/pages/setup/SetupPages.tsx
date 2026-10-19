import { useEffect, useState, type ReactNode } from "react";
import { Link, Outlet } from "react-router";
import { ArrowLeft, ArrowRight, Cpu, Sparkles } from "lucide-react";
import { useTitle } from "@/app/useTitle";
import { CodeBox } from "@/components/CodeBox";

export interface InstallStep {
  label: string;
  command?: string;
  url?: string;
}

export type ModelFit = "fast" | "ok" | "tight" | "too_large";

/** How well a model fits this PC, as a small coloured label (text plus icon tone, never colour alone). */
export const FIT_TONE: Record<ModelFit, string> = {
  fast: "text-status-done",
  ok: "text-muted-foreground",
  tight: "text-status-tool",
  too_large: "text-status-blocked",
};

export interface SetupInfo {
  os: "windows" | "macos" | "linux";
  claude_install: InstallStep[];
  claude_login: InstallStep;
  ollama_install: InstallStep[];
  ollama_min_version: string;
  recommended_models: { name: string; size: string; ram: string; context: string; note: string; badges?: string[]; min_ollama?: string; fit?: ModelFit; fit_label?: string }[];
  /** This PC: total RAM and GPU memory (GB). */
  memory?: { ram_gb: number; vram_gb: number; unified: boolean };
}

let infoCache: Promise<SetupInfo> | null = null;
export function useSetupInfo(): SetupInfo | null {
  const [info, setInfo] = useState<SetupInfo | null>(null);
  useEffect(() => {
    infoCache ??= fetch("/api/setup/info").then((r) => r.json() as Promise<SetupInfo>);
    infoCache.then(setInfo).catch(() => (infoCache = null));
  }, []);
  return info;
}

export const OS_NAME = { windows: "Windows", macos: "macOS", linux: "Linux" } as const;

export function InstallSteps({ steps }: { steps: InstallStep[] }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">
      {steps.map((s) =>
        s.command ? (
          <CodeBox key={s.label} label={s.label} command={s.command} />
        ) : (
          <a key={s.label} href={s.url} target="_blank" rel="noreferrer" className="text-primary underline-offset-4 hover:underline">
            {s.label} ↗
          </a>
        ),
      )}
    </div>
  );
}

/** White, centred frame for the whole first-run flow. */
export function SetupLayout() {
  return (
    <div className="min-h-dvh bg-background">
      <header className="flex h-12 items-center border-b px-4">
        <span className="font-semibold tracking-tight">Aceternal</span>
      </header>
      <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:py-14">
        <Outlet />
      </main>
    </div>
  );
}

export function BackLink() {
  return (
    <Link to="/setup" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground">
      <ArrowLeft className="size-4" /> Choose a different engine
    </Link>
  );
}

function EngineCard({ to, icon, title, body, note }: { to: string; icon: ReactNode; title: string; body: string; note: string }) {
  return (
    <Link
      to={to}
      className="group flex flex-col gap-3 rounded-lg border bg-background p-6 transition-colors duration-200 hover:border-foreground"
    >
      <span className="flex size-10 items-center justify-center rounded-lg bg-surface-subtle">{icon}</span>
      <span className="text-lg font-semibold tracking-tight">{title}</span>
      <span className="text-muted-foreground">{body}</span>
      <span className="mt-auto flex items-center justify-between pt-2 text-xs text-muted-foreground">
        {note}
        <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}

export function ChooseEngine() {
  useTitle("Choose your engine");
  return (
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">Choose your engine</h1>
      <p className="mt-2 text-muted-foreground">
        Every agent in Aceternal runs on Claude Code. Pick what powers it. You can switch any time from the top bar.
      </p>
      <div className="mt-8 grid gap-4 sm:grid-cols-2">
        <EngineCard
          to="/setup/claude"
          icon={<Sparkles className="size-5" />}
          title="Claude Code"
          body="Uses your Claude subscription. Most capable."
          note="Needs a Claude Pro, Max, Team or Enterprise plan"
        />
        <EngineCard
          to="/setup/ollama"
          icon={<Cpu className="size-5" />}
          title="Ollama (free, local)"
          body="Runs free AI models on your own PC. No account needed."
          note="Needs a few GB of disk and RAM"
        />
      </div>
    </div>
  );
}
