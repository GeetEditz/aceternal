/** App settings from the backend (SQLite), cached for route loaders and the top bar. */

export type EngineChoice = "claude" | "ollama" | "demo";

export interface AppSettings {
  configured: boolean;
  engine: EngineChoice | null;
  ollama_model: string | null;
  claude_model: string;
}

let cache: Promise<AppSettings> | null = null;
const listeners = new Set<(s: AppSettings) => void>();

export function loadSettings(force = false): Promise<AppSettings> {
  if (!cache || force) {
    cache = fetch("/api/settings").then((r) => {
      if (!r.ok) throw new Error(`settings: ${r.status}`);
      return r.json() as Promise<AppSettings>;
    });
    cache.catch(() => (cache = null));
  }
  return cache;
}

export async function saveEngine(engine: EngineChoice, ollamaModel: string | null = null): Promise<AppSettings> {
  const res = await fetch("/api/settings/engine", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ engine, ollama_model: ollamaModel }),
  });
  if (!res.ok) throw new Error(`could not save the engine (${res.status})`);
  const saved = (await res.json()) as AppSettings;
  cache = Promise.resolve(saved);
  listeners.forEach((fn) => fn(saved));
  return saved;
}

/** Tests only: forget the cached settings. */
export function resetSettingsCache(): void {
  cache = null;
}

export function onSettingsChange(fn: (s: AppSettings) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Paths that work before an engine is chosen. */
const OPEN_PATHS = ["/setup", "/dev"];

/**
 * Route guard (pure, so it is easy to test): while no engine is configured,
 * every route except /setup and /dev redirects to /setup.
 */
export function guardRedirect(pathname: string, settings: AppSettings): string | null {
  const open = OPEN_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"));
  if (!settings.configured && !open) return "/setup";
  return null;
}

export function engineLabel(s: AppSettings | null): string {
  if (!s?.configured || !s.engine) return "Engine: not set";
  if (s.engine === "demo") return "Demo mode";
  return s.engine === "claude" ? "Engine: Claude Code" : `Engine: Ollama · ${s.ollama_model ?? "?"}`;
}

const LAST_PROJECT_KEY = "aceternal.lastProject";

export function rememberProject(id: string): void {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, id);
  } catch {
    /* storage unavailable */
  }
}

export function lastProject(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY);
  } catch {
    return null;
  }
}
