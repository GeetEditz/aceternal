import { useCallback, useEffect, useRef, useState } from "react";

export type CheckStatus = "waiting" | "checking" | "ok" | "warning" | "missing" | "outdated" | "error";

export interface CheckResult {
  status: Exclude<CheckStatus, "waiting" | "checking">;
  detail?: string;
  [key: string]: unknown;
}

const RECHECK_MS = 5000;

/**
 * One setup check. Runs when `enabled`, and re-runs every 5 s while failing
 * (`autoRetry`), so a step flips to done by itself once the user has finished
 * installing. `run()` re-checks on demand ("Check again").
 */
export function useCheck(fn: () => Promise<CheckResult>, { enabled = true, autoRetry = true } = {}) {
  const [status, setStatus] = useState<CheckStatus>(enabled ? "checking" : "waiting");
  const [result, setResult] = useState<CheckResult | null>(null);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const inflight = useRef(false);

  const run = useCallback(async (quiet = false) => {
    if (inflight.current) return;
    inflight.current = true;
    if (!quiet) setStatus("checking");
    try {
      const r = await fnRef.current();
      setResult(r);
      setStatus(r.status);
    } catch (e) {
      setResult({ status: "error", detail: e instanceof Error ? e.message : String(e) });
      setStatus("error");
    } finally {
      inflight.current = false;
    }
  }, []);

  useEffect(() => {
    if (enabled) void run();
    else {
      setStatus("waiting");
      setResult(null);
    }
  }, [enabled, run]);

  const failing = enabled && (status === "missing" || status === "outdated" || status === "error");
  useEffect(() => {
    if (!failing || !autoRetry) return;
    const t = window.setInterval(() => void run(true), RECHECK_MS);
    return () => window.clearInterval(t);
  }, [failing, autoRetry, run]);

  return { status, result, run: () => run(false), ok: status === "ok" };
}

export async function getJson<T extends CheckResult>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return (await res.json()) as T;
}
