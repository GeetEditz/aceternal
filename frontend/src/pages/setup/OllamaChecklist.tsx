import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Download, RotateCw } from "lucide-react";
import { loadSettings, saveEngine } from "@/app/settings";
import { useTitle } from "@/app/useTitle";
import { CodeBox } from "@/components/CodeBox";
import { Button } from "@/components/ui/button";
import { NextDotFillButton } from "@/components/microkit/next-dot-fill-button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { BackLink, FIT_TONE, InstallSteps, OS_NAME, useSetupInfo, type ModelFit, type SetupInfo } from "./SetupPages";
import { Step } from "./Step";
import { getJson, useCheck, type CheckResult } from "./useCheck";

interface ModelsResult extends CheckResult {
  models: { name: string; size: number | null; fit?: ModelFit; fit_label?: string }[];
}

interface PullState {
  status: string;
  percent: number | null;
  error?: string;
  done?: boolean;
}

const gb = (bytes: number | null) => (bytes ? `${(bytes / 1e9).toFixed(1)} GB` : "");

function versionAtLeast(version: string | undefined, min: string | undefined): boolean {
  if (!min) return true;
  const parse = (v: string) => (v.match(/\d+/g) ?? []).slice(0, 3).map(Number);
  const [a, b] = [parse(version ?? "0"), parse(min)];
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return true;
}

/** Pull a model through the backend (Ollama /api/pull), reporting streamed progress. */
async function pullModel(model: string, onProgress: (p: PullState) => void): Promise<void> {
  const res = await fetch("/api/setup/ollama/pull", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model }),
  });
  if (!res.ok || !res.body) throw new Error(`download failed (${res.status})`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line) as { status?: string; total?: number; completed?: number; error?: string };
      if (msg.error) throw new Error(msg.error);
      const percent = msg.total ? Math.round(((msg.completed ?? 0) / msg.total) * 100) : null;
      onProgress({ status: msg.status ?? "", percent, done: msg.status === "success" });
    }
  }
}

function RecommendedModels({
  info,
  onPulled,
  ollamaVersion,
  have = [],
  intro = "No models yet. Download one of these coding models (sizes are download sizes):",
}: {
  info: SetupInfo;
  onPulled: () => void;
  ollamaVersion?: string;
  have?: string[];
  intro?: string;
}) {
  const [pulls, setPulls] = useState<Record<string, PullState>>({});
  const start = (name: string) => {
    setPulls((p) => ({ ...p, [name]: { status: "starting", percent: 0 } }));
    pullModel(name, (state) => setPulls((p) => ({ ...p, [name]: state })))
      .then(onPulled)
      .catch((e: unknown) => setPulls((p) => ({ ...p, [name]: { status: "failed", percent: null, error: String(e) } })));
  };
  return (
    <div className="grid gap-3">
      <p>{intro}</p>
      {info.memory && (
        <p className="text-xs text-muted-foreground">
          This PC: {info.memory.ram_gb} GB RAM{info.memory.unified ? " (shared with the GPU)" : info.memory.vram_gb ? ` + ${info.memory.vram_gb} GB GPU memory` : ", no separate GPU"}. Models are sorted by how well they fit.
        </p>
      )}
      {info.recommended_models.filter((m) => !have.includes(m.name) && !have.includes(`${m.name}:latest`)).map((m) => {
        const pull = pulls[m.name];
        const busy = pull && !pull.done && !pull.error;
        const supported = versionAtLeast(ollamaVersion, m.min_ollama);
        return (
          <div key={m.name} className="grid gap-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-mono font-medium">{m.name}</span>
              <span className="text-xs text-muted-foreground">
                {m.size} · {m.ram} · {m.context} context
              </span>
              {m.badges?.map((b) => (
                <span key={b} className="rounded-sm border px-1.5 text-[11px] text-muted-foreground">{b}</span>
              ))}
              {m.fit && <span className={`text-xs font-medium ${FIT_TONE[m.fit]}`}>{m.fit_label}</span>}
              {m.fit === "too_large" ? (
                <span className="ml-auto text-xs text-muted-foreground">Not offered: it would not fit in memory</span>
              ) : supported ? (
                <Button size="sm" className="ml-auto" disabled={busy || pull?.done} onClick={() => start(m.name)}>
                  <Download /> {pull?.done ? "Downloaded" : busy ? "Downloading…" : "Download"}
                </Button>
              ) : (
                <a
                  href="https://ollama.com/download"
                  target="_blank"
                  rel="noreferrer"
                  className="ml-auto text-xs text-status-tool underline-offset-4 hover:underline"
                >
                  Needs Ollama {m.min_ollama}+ (you have {ollamaVersion}): update Ollama ↗
                </a>
              )}
            </div>
            <p className="text-xs text-muted-foreground">{m.note}</p>
            {pull && !pull.done && (
              <div className="grid gap-1">
                <div className="h-1.5 overflow-hidden rounded-full bg-surface-subtle">
                  <div
                    className="h-full rounded-full bg-primary transition-[width] duration-200"
                    style={{ width: `${pull.percent ?? 0}%` }}
                  />
                </div>
                <span className={pull.error ? "text-xs text-status-blocked" : "text-xs text-muted-foreground"}>
                  {pull.error ?? `${pull.status}${pull.percent != null ? ` · ${pull.percent}%` : ""}`}
                </span>
              </div>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
              <CodeBox label="or in a terminal (download only)" command={`ollama pull ${m.name}`} />
              <CodeBox label="or download and try it" command={`ollama run ${m.name}`} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function OllamaChecklist() {
  useTitle("Set up Ollama");
  const navigate = useNavigate();
  const info = useSetupInfo();
  const [model, setModel] = useState<string | null>(null);

  const ollama = useCheck(() => getJson<CheckResult>("/api/setup/ollama"));
  const cli = useCheck(() => getJson<CheckResult>("/api/setup/cli"));
  const models = useCheck(() => getJson<ModelsResult>("/api/setup/ollama/models"), { enabled: ollama.ok });
  const available = (models.result as ModelsResult | null)?.models ?? [];

  // Default model: the saved one if still downloaded, else the first.
  useEffect(() => {
    if (!available.length || (model && available.some((m) => m.name === model))) return;
    void loadSettings().then((s) => {
      const saved = available.find((m) => m.name === s.ollama_model);
      setModel((saved ?? available[0])!.name);
    });
  }, [available, model]);

  const ready = ollama.ok && cli.ok && models.ok && !!model;
  const test = useCheck(
    () => getJson<CheckResult>("/api/setup/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engine: "ollama", model }),
    }),
    { enabled: ready, autoRetry: false },
  );
  // Picking another model re-runs the test for that model.
  useEffect(() => {
    if (ready) void test.run();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);

  const allOk = ready && (test.ok || test.status === "warning");
  const ollamaDetail =
    ollama.status === "outdated"
      ? `${ollama.result?.detail}. Update Ollama.`
      : ollama.result?.detail;

  return (
    <div>
      <BackLink />
      <h1 className="mt-6 text-2xl font-semibold tracking-tight">Set up Ollama</h1>
      <p className="mt-2 text-muted-foreground">
        Free AI models on your own PC. Failed steps re-check every 5 seconds, so they turn green on their own.
      </p>

      <ol className="mt-6 rounded-lg border px-5">
        <Step n={1} title="Ollama installed and running" status={ollama.status} detail={ollamaDetail} onRecheck={ollama.run}>
          {ollama.status === "outdated" ? (
            <p>Claude Code needs Ollama {info?.ollama_min_version ?? "0.14.0"} or newer. Install the latest version:</p>
          ) : (
            <p>Install Ollama for {info ? OS_NAME[info.os] : "your computer"}, then make sure it is running (its icon is in the system tray / menu bar).</p>
          )}
          {info && <InstallSteps steps={info.ollama_install} />}
          {info?.os !== "windows" && <CodeBox label="start it if it is not running" command="ollama serve" />}
        </Step>
        <Step n={2} title="Claude Code CLI installed" status={cli.status} detail={cli.result?.detail} onRecheck={cli.run}>
          <p>Claude Code is still the agent engine. It is free to install, and you don't need a Claude account for Ollama.</p>
          {info && <InstallSteps steps={info.claude_install} />}
        </Step>
        <Step n={3} title="A model downloaded" status={models.status} detail={models.result?.detail} onRecheck={models.run} alwaysOpen>
          {models.ok ? (
            <div className="grid gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-muted-foreground">Default model</span>
              <Select value={model ?? undefined} onValueChange={setModel}>
                <SelectTrigger className="w-72 shadow-none">
                  <SelectValue placeholder="Pick a model" />
                </SelectTrigger>
                <SelectContent>
                  {available.map((m) => (
                    <SelectItem key={m.name} value={m.name}>
                      <span className="font-mono">{m.name}</span>
                      <span className="text-xs text-muted-foreground">{gb(m.size)}</span>
                      {m.fit && m.fit !== "ok" && <span className={`text-xs ${FIT_TONE[m.fit]}`}>· {m.fit_label}</span>}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {info && (
              <details className="group rounded-lg border px-3 py-2">
                <summary className="cursor-pointer text-muted-foreground select-none hover:text-foreground">
                  Download another model (e.g. Muse Glimmer)
                </summary>
                <div className="pt-3">
                  <RecommendedModels
                    info={info}
                    onPulled={() => void models.run()}
                    ollamaVersion={ollama.result?.version as string | undefined}
                    have={available.map((m) => m.name)}
                    intro="Recommended for Claude Code agents:"
                  />
                </div>
              </details>
            )}
            </div>
          ) : (
            info && (
              <RecommendedModels info={info} onPulled={() => void models.run()} ollamaVersion={ollama.result?.version as string | undefined} />
            )
          )}
        </Step>
        <Step
          n={4}
          title="Test connection"
          status={test.status}
          detail={test.status === "checking" ? `running one tiny turn on ${model}… (the first load can take a minute)` : test.result?.detail}
          onRecheck={test.run}
        >
          {test.status === "warning" && test.result?.fix ? (
            <>
              <p className="text-status-tool">{test.result.detail}</p>
              <CodeBox
                label={`1. Set it (${info ? OS_NAME[info.os] : "your computer"}):`}
                command={(test.result.fix as Record<string, string>)[info?.os === "macos" ? "mac" : info?.os ?? "windows"] ?? ""}
              />
              <p className="text-sm text-muted-foreground">2. Quit Ollama (its icon in the system tray / menu bar) and start it again, then press Check again.</p>
            </>
          ) : (
            <p className="text-status-blocked">{test.result?.detail}</p>
          )}
        </Step>
      </ol>

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <NextDotFillButton disabled={!allOk} onClick={() => void saveEngine("ollama", model).then(() => navigate("/"))}>
          Continue to office
        </NextDotFillButton>
        <Button
          variant="outline"
          onClick={() => {
            void ollama.run();
            void cli.run();
            if (ollama.ok) void models.run();
            if (ready) void test.run();
          }}
        >
          <RotateCw /> Re-check all
        </Button>
      </div>
    </div>
  );
}
