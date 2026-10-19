import { useEffect, useMemo, useState } from "react";
import { ExternalLink, MonitorPlay, Square } from "lucide-react";
import { api, type PreviewInfo } from "@/build/api";
import { roleColor } from "@/agentColors";
import { Button } from "@/components/ui/button";
import type { AceternalEvent } from "@/types/events";

/** The Preview station's UI (Section 14.8): each live dev server, with Open preview and Stop. */
export function PreviewBar({ projectId, events }: { projectId: string; events: AceternalEvent[] }) {
  const [previews, setPreviews] = useState<PreviewInfo[]>([]);
  const marker = useMemo(() => events.filter((e) => e.type === "preview_ready" || e.type === "preview_stopped").length, [events]);
  useEffect(() => void api.previews(projectId).then(setPreviews).catch(() => setPreviews([])), [projectId, marker]);
  const ready = previews.filter((p) => p.status === "ready" && p.url);
  if (!ready.length) return null;
  return (
    <div className="flex shrink-0 flex-col divide-y border-b bg-surface">
      {ready.map((p) => (
        <div key={p.id} className="flex items-center gap-2 px-4 py-1.5 text-xs">
          <MonitorPlay className="size-3.5 shrink-0 text-status-done" />
          <span className="font-medium text-foreground">Preview ready</span>
          <span className="flex items-center gap-1 text-muted-foreground">
            <span className="size-1.5 rounded-full" style={{ backgroundColor: roleColor(p.agent.role) }} /> {p.agent.name}
          </span>
          <span className="min-w-0 truncate font-mono text-muted-foreground" title={p.command}>{p.url}</span>
          {p.exposed ? (
            <span className="shrink-0 text-status-blocked" title="It also answers on this computer's network address">reachable from your network</span>
          ) : (
            <span className="shrink-0 text-muted-foreground">this computer only</span>
          )}
          <div className="ml-auto flex shrink-0 gap-1">
            <Button size="xs" asChild>
              <a href={p.url!} target="_blank" rel="noreferrer noopener"><ExternalLink /> Open preview</a>
            </Button>
            <Button size="xs" variant="ghost" onClick={() => void api.stopPreview(p.id)}><Square /> Stop</Button>
          </div>
        </div>
      ))}
    </div>
  );
}
