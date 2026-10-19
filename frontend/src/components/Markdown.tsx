import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A small, safe Markdown renderer for agent replies: headings, paragraphs,
 * bullet and numbered lists, quotes, fenced code, inline code, bold, italics
 * and http(s) links. Builds React elements only (never raw HTML), and copes
 * with half-written input, so it can render text while it streams in.
 */
export function Markdown({ text, className }: { text: string; className?: string }) {
  return <div className={cn("flex flex-col gap-2 leading-relaxed", className)}>{blocks(text)}</div>;
}

type Block =
  | { kind: "p"; lines: string[] }
  | { kind: "h"; level: number; text: string }
  | { kind: "ul" | "ol"; items: string[] }
  | { kind: "quote"; lines: string[] }
  | { kind: "code"; lang: string; lines: string[] }
  | { kind: "hr" };

function parse(text: string): Block[] {
  const out: Block[] = [];
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    const fence = /^\s*```(\S*)/.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i]!)) body.push(lines[i++]!);
      i++; // closing fence (or end of a half-streamed block)
      out.push({ kind: "code", lang: fence[1] ?? "", lines: body });
      continue;
    }
    if (!line.trim()) {
      i++;
      continue;
    }
    const heading = /^(#{1,4})\s+(.*)$/.exec(line);
    if (heading) {
      out.push({ kind: "h", level: heading[1]!.length, text: heading[2]! });
      i++;
      continue;
    }
    if (/^\s*(?:-\s*){3,}$|^\s*(?:\*\s*){3,}$|^\s*(?:_\s*){3,}$/.test(line)) {
      out.push({ kind: "hr" });
      i++;
      continue;
    }
    const bullet = /^\s*[-*+]\s+/;
    const numbered = /^\s*\d+[.)]\s+/;
    if (bullet.test(line) || numbered.test(line)) {
      const ordered = numbered.test(line);
      const pattern = ordered ? numbered : bullet;
      const items: string[] = [];
      while (i < lines.length && (pattern.test(lines[i]!) || (/^\s{2,}\S/.test(lines[i]!) && items.length))) {
        const l = lines[i]!;
        if (pattern.test(l)) items.push(l.replace(pattern, ""));
        else items[items.length - 1] += ` ${l.trim()}`;
        i++;
      }
      out.push({ kind: ordered ? "ol" : "ul", items });
      continue;
    }
    if (/^\s*>/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i]!)) q.push(lines[i++]!.replace(/^\s*>\s?/, ""));
      out.push({ kind: "quote", lines: q });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && lines[i]!.trim() && !/^\s*(```|#{1,4}\s|[-*+]\s|\d+[.)]\s|>)/.test(lines[i]!)) {
      para.push(lines[i++]!);
    }
    if (!para.length) para.push(lines[i++]!);
    out.push({ kind: "p", lines: para });
  }
  return out;
}

function blocks(text: string): ReactNode[] {
  return parse(text).map((b, k) => {
    switch (b.kind) {
      case "h":
        return (
          <div key={k} className={cn("font-semibold text-foreground", b.level <= 2 ? "text-[0.95rem]" : "text-sm")}>
            {inline(b.text)}
          </div>
        );
      case "p":
        return (
          <p key={k}>
            {b.lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(l)}
              </Fragment>
            ))}
          </p>
        );
      case "ul":
      case "ol": {
        const List = b.kind === "ul" ? "ul" : "ol";
        return (
          <List key={k} className={cn("flex flex-col gap-1 pl-5", b.kind === "ul" ? "list-disc" : "list-decimal", "marker:text-muted-foreground")}>
            {b.items.map((item, j) => (
              <li key={j} className="pl-0.5">{inline(item)}</li>
            ))}
          </List>
        );
      }
      case "quote":
        return (
          <blockquote key={k} className="border-l-2 border-border pl-3 text-muted-foreground">
            {b.lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                {inline(l)}
              </Fragment>
            ))}
          </blockquote>
        );
      case "code":
        return (
          <pre key={k} className="overflow-x-auto rounded-md border bg-surface px-3 py-2 font-mono text-xs leading-relaxed">
            <code>{b.lines.join("\n")}</code>
          </pre>
        );
      case "hr":
        return <hr key={k} className="border-border" />;
    }
  });
}

/** `code`, **bold**, *italic* / _italic_, [label](https://…). */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(`[^`]+`)|(\*\*[^*]+\*\*|__[^_]+__)|(\*[^*\s][^*]*\*|_[^_\s][^_]*_)|(\[[^\]]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const token = m[0];
    if (m[1]) {
      out.push(<code key={n++} className="rounded-sm bg-surface-subtle px-1 py-px font-mono text-[0.88em]">{token.slice(1, -1)}</code>);
    } else if (m[2]) {
      out.push(<strong key={n++} className="font-semibold text-foreground">{inline(token.slice(2, -2))}</strong>);
    } else if (m[3]) {
      out.push(<em key={n++}>{inline(token.slice(1, -1))}</em>);
    } else if (m[4]) {
      const label = token.slice(1, token.indexOf("]("));
      out.push(
        <a key={n++} href={m[5]} target="_blank" rel="noreferrer noopener" className="text-primary underline-offset-2 hover:underline">
          {label}
        </a>,
      );
    }
    last = m.index + token.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
