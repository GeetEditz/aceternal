import { useEffect, useRef, useState } from "react";
import type { SessionLine } from "@/build/session";
import { ImageThumbs } from "@/components/attachments";
import type { AttachmentRef } from "@/types/events";
import { cn } from "@/lib/utils";

/**
 * An agent's live session, rendered like a terminal: every thought, tool call
 * and result from its Claude Code stream, in order. Long blocks fold.
 */
export function SessionView({ lines, color }: { lines: SessionLine[]; color: string }) {
  const scroller = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  // Follow the output while the user is at the bottom; stop following if they scroll up.
  useEffect(() => {
    const el = scroller.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [lines.length]);

  return (
    <div
      ref={scroller}
      onScroll={(e) => {
        const el = e.currentTarget;
        stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
      }}
      className="h-full overflow-y-auto bg-surface px-5 py-4 font-mono text-[12.5px] leading-relaxed text-foreground"
    >
      {lines.length === 0 && <p className="text-muted-foreground">No activity yet. Send this agent a message.</p>}
      {lines.map((line) => (
        <Line key={line.seq} line={line} color={color} />
      ))}
    </div>
  );
}

function Fold({ text, lines = 6, className }: { text: string; lines?: number; className?: string }) {
  const [open, setOpen] = useState(false);
  const all = text.split("\n");
  const long = all.length > lines;
  return (
    <div className={className}>
      <pre className="whitespace-pre-wrap break-words">{open || !long ? text : all.slice(0, lines).join("\n")}</pre>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} className="text-muted-foreground hover:text-foreground">
          {open ? "▴ less" : `▾ ${all.length - lines} more lines`}
        </button>
      )}
    </div>
  );
}

function Line({ line, color }: { line: SessionLine; color: string }) {
  const time = new Date(line.timestamp.endsWith("Z") ? line.timestamp : line.timestamp + "Z").toLocaleTimeString();
  switch (line.kind) {
    case "user": {
      const data = (line.data ?? {}) as { source?: string; attachments?: AttachmentRef[] };
      const who = data.source === "brief" ? "mission brief" : data.source === "mail" ? "team mail" : "manager";
      return (
        <div className="mt-5 border-l border-foreground pl-3">
          <div className="font-medium">{who} › <span className="font-normal text-muted-foreground">{time}</span></div>
          <Fold text={line.text} lines={12} />
          <ImageThumbs images={data.attachments} size="sm" className="mt-1.5 font-sans" />
        </div>
      );
    }
    case "turn_started":
      return <div className="mt-2 text-muted-foreground">┌ turn started · {line.text}</div>;
    case "system":
      return <div className="text-muted-foreground">│ {line.text}</div>;
    case "thinking":
      return <Fold text={`✻ ${line.text}`} className="text-muted-foreground italic" lines={3} />;
    case "text":
      return <Fold text={line.text} className="my-1" lines={40} />;
    case "tool_use":
      return (
        <div className="mt-1">
          <span className="font-medium" style={{ color }}>→ {line.tool}</span> <span>{line.text}</span>
        </div>
      );
    case "tool_result":
      return (
        <Fold
          text={line.text || "(empty)"}
          className={cn("ml-4 border-l pl-2", line.is_error ? "text-status-blocked" : "text-muted-foreground")}
          lines={4}
        />
      );
    case "turn_completed": {
      const d = (line.data ?? {}) as { num_turns?: number; duration_ms?: number; cost_usd?: number };
      return (
        <div className="text-status-done">
          └ done · {d.num_turns ?? "?"} steps · {((d.duration_ms ?? 0) / 1000).toFixed(1)}s · $
          {(d.cost_usd ?? 0).toFixed(4)}
        </div>
      );
    }
    case "error":
      return <div className="text-status-blocked">└ ✗ {line.text}</div>;
  }
}
