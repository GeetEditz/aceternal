import { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Play, RotateCcw, Swords } from "lucide-react";
import { api, type RunInfo } from "@/build/api";
import { useTitle } from "@/app/useTitle";
import { Button } from "@/components/ui/button";
import { OfficeCanvas } from "@/office/OfficeCanvas";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LiveFeed } from "@/panels/LiveFeed";
import { MetricsHud } from "@/panels/MetricsHud";
import { useRunStore } from "@/store/runStore";
import { connectRunStream } from "@/ws/client";
import { SpeedPicker, useRunsOfRace } from "./Pages";

/** Connect one WebSocket per run id and keep the streams in the run store. */
function useRunStreams(runIds: string[]) {
  const { streams, watch, addEvent, setConnection } = useRunStore();
  const key = runIds.join(",");
  useEffect(() => {
    if (!runIds.length) return;
    watch(runIds);
    const closers = runIds.map((id) => connectRunStream(id, { onEvent: addEvent, onState: (s) => setConnection(id, s) }));
    return () => closers.forEach((c) => c());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, watch, addEvent, setConnection]);
  return streams;
}

/** /runs/:runId: watch a run (fake, real or replay) in the office, and replay it. */
export function RunOffice() {
  const { runId = "" } = useParams();
  const navigate = useNavigate();
  const [run, setRun] = useState<RunInfo | null>(null);
  const [missing, setMissing] = useState(false);
  const [speed, setSpeed] = useState(2);
  const [mode, setMode] = useState<"waterfall" | "agile">("agile");
  useEffect(() => {
    if (run?.mode === "waterfall" || run?.mode === "agile") setMode(run.mode);
  }, [run?.mode]);
  const streams = useRunStreams(useMemo(() => [runId], [runId]));
  const events = streams[runId]?.events ?? [];
  const finished = events[events.length - 1]?.type === "run_completed";

  useEffect(() => {
    setMissing(false);
    api.run(runId).then(setRun).catch(() => setMissing(true));
  }, [runId, finished]);
  useTitle(run ? `${run.kind === "replay" ? "Replay" : "Run"} · ${run.mode}` : "Run");

  if (missing) {
    return (
      <div className="flex h-full items-center justify-center text-center">
        <div>
          <p className="font-medium">Run not found</p>
          <Link to="/projects" className="mt-2 inline-block text-primary hover:underline">Projects</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex h-10 shrink-0 items-center gap-3 border-b px-4">
          <Link to="/projects" className="text-muted-foreground hover:text-foreground">Projects</Link>
          <span className="text-muted-foreground">/</span>
          <span className="font-medium capitalize">{run?.mode ?? "…"}</span>
          <span className="text-xs text-muted-foreground">
            {run?.kind}{run?.replay_of ? ` of ${run.replay_of}` : ""} · {finished ? "completed" : run?.status}
          </span>
          <div className="ml-auto flex items-center gap-2">
            <Select value={mode} onValueChange={(v) => setMode(v as "waterfall" | "agile")}>
              <SelectTrigger className="w-32 shadow-none" aria-label="Process model"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="waterfall">Waterfall</SelectItem>
                <SelectItem value="agile">Agile</SelectItem>
              </SelectContent>
            </Select>
            <SpeedPicker value={speed} onChange={setSpeed} />
            <Button size="sm" onClick={() => void api.fakeRun(mode, speed).then((r) => navigate(`/runs/${r.id}`))}
                    title="Scripted run of the chosen process (real Experiment agents arrive in later milestones)">
              <Play /> Run simulation
            </Button>
            <Button size="sm" variant="outline" onClick={() => void api.fakeRace(speed).then((r) => navigate(`/race/${r.race_id}`))}
                    title="Waterfall and Agile side by side">
              <Swords /> Race
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!finished}
              onClick={() => void api.replay(runId, speed).then((r) => navigate(`/runs/${r.id}`))}
            >
              <RotateCcw /> Replay
            </Button>
          </div>
        </div>
        <div className="relative min-h-0 flex-1">
          <OfficeCanvas runId={runId} selectedId={null} onSelect={() => undefined} />
        </div>
        <MetricsHud events={events} mode={run?.mode ?? null} />
      </div>
      <aside className="hidden w-80 shrink-0 flex-col border-l lg:flex">
        <div className="flex h-10 shrink-0 items-center border-b px-4 text-xs font-medium text-muted-foreground">Live Feed</div>
        <div className="min-h-0 flex-1">
          <LiveFeed events={events} />
        </div>
      </aside>
    </div>
  );
}

/** /race/:raceId: Waterfall and Agile building the same task, side by side. */
export function RacePage() {
  const { raceId = "" } = useParams();
  const runs = useRunsOfRace(raceId);
  const ids = useMemo(() => (runs ?? []).map((r) => r.id), [runs]);
  const streams = useRunStreams(ids);
  useTitle("Race");

  if (runs && runs.length === 0) {
    return (
      <div className="flex h-full items-center justify-center text-center">
        <div>
          <p className="font-medium">Race not found</p>
          <Link to="/projects" className="mt-2 inline-block text-primary hover:underline">Projects</Link>
        </div>
      </div>
    );
  }
  return (
    <div className="grid min-h-0 flex-1 grid-rows-2 md:grid-cols-2 md:grid-rows-1">
      {(runs ?? []).map((r) => {
        const events = streams[r.id]?.events ?? [];
        return (
          <div key={r.id} className="flex min-h-0 flex-col border-r last:border-r-0">
            <div className="flex h-10 shrink-0 items-center gap-3 border-b px-4 text-xs">
              <Link to={`/runs/${r.id}`} className="text-sm font-medium capitalize hover:underline">{r.mode}</Link>
              <span className="text-muted-foreground">{r.mode === "waterfall" ? "The Tower" : "The Open Studio"}</span>
            </div>
            <div className="relative min-h-0 flex-1">
              <OfficeCanvas runId={r.id} selectedId={null} onSelect={() => undefined} />
            </div>
            <MetricsHud events={events} mode={r.mode} compact />
          </div>
        );
      })}
    </div>
  );
}
