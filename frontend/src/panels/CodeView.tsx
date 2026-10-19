import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronRight, File, FileMinus, FilePlus, FilePen, Folder, GitBranch, GitCommitHorizontal, RefreshCw } from "lucide-react";
import { api, type CodeBranch, type CodeCommit, type DiffFile } from "@/build/api";
import { roleColor } from "@/agentColors";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { AceternalEvent } from "@/types/events";

/**
 * Code view (Section 14.6): every branch (main and each agent's task
 * branches), its files, what it changes compared with main, and its commits
 * with their diffs. Read-only; it follows merges and task changes live.
 */
type Tab = "files" | "changes" | "commits";
type View = { kind: "file"; path: string } | { kind: "branch-diff" } | { kind: "commit"; commit: CodeCommit } | null;

export function CodeView({ projectId, events }: { projectId: string; events: AceternalEvent[] }) {
  const [git, setGit] = useState<boolean | null>(null);
  const [branches, setBranches] = useState<CodeBranch[]>([]);
  const [ref, setRef] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("files");
  const [files, setFiles] = useState<string[]>([]);
  const [commits, setCommits] = useState<CodeCommit[]>([]);
  const [view, setView] = useState<View>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  // New merges, finished tasks or commits: refresh.
  const marker = useMemo(() => events.filter((e) => e.type === "merge_completed" || e.type === "task_updated").length, [events]);

  useEffect(() => {
    void api.codeBranches(projectId).then((b) => {
      setGit(b.git);
      setBranches(b.branches);
      setRef((r) => (r && b.branches.some((x) => x.name === r) ? r : b.main));
    }).catch((e: unknown) => setError(String(e)));
  }, [projectId, marker, tick]);

  useEffect(() => {
    if (git === null) return;
    void api.codeTree(projectId, ref).then((t) => setFiles(t.files)).catch((e: unknown) => setError(String(e)));
    if (git && ref) void api.codeCommits(projectId, ref).then(setCommits).catch(() => setCommits([]));
  }, [projectId, ref, git, marker, tick]);

  const branch = branches.find((b) => b.name === ref) ?? null;

  return (
    <div className="grid h-full min-h-0 grid-cols-[300px_minmax(0,1fr)]">
      <aside className="flex min-h-0 flex-col border-r">
        <div className="flex items-center gap-2 border-b px-3 py-2.5">
          {git ? (
            <Select value={ref ?? ""} onValueChange={(v) => { setRef(v); setView(null); }}>
              <SelectTrigger className="h-8 min-w-0 flex-1 shadow-none" aria-label="Branch"><SelectValue placeholder="Branch" /></SelectTrigger>
              <SelectContent>
                {branches.map((b) => (
                  <SelectItem key={b.name} value={b.name}>
                    <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: b.agent ? roleColor(b.agent.role) : "var(--foreground)" }} />
                    <span className="truncate">{branchLabel(b)}</span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <span className="flex-1 text-xs text-muted-foreground">{git === false ? "Not a git repository: files only" : "Loading…"}</span>
          )}
          <Button variant="ghost" size="icon-sm" onClick={() => setTick((n) => n + 1)} aria-label="Refresh"><RefreshCw /></Button>
        </div>
        {branch && !branch.main && (
          <div className="border-b px-3 py-2 text-xs text-muted-foreground">
            <div className="truncate font-mono text-foreground/80">{branch.name}</div>
            <div>{branch.ahead} commit{branch.ahead === 1 ? "" : "s"} ahead of main{branch.behind ? `, ${branch.behind} behind` : ""}{branch.task ? ` · ${branch.task.ref} ${branch.task.title}` : ""}</div>
          </div>
        )}
        {git && (
          <div className="flex gap-1 border-b px-2 py-1.5 text-xs" role="tablist">
            {(["files", "changes", "commits"] as Tab[]).map((t) => (
              <button
                key={t}
                role="tab"
                aria-selected={tab === t}
                onClick={() => { setTab(t); if (t === "changes") setView({ kind: "branch-diff" }); }}
                className={cn("rounded-md px-2 py-1", tab === t ? "bg-surface-subtle font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
              >
                {{ files: "Files", changes: "Changes vs main", commits: "Commits" }[t]}
              </button>
            ))}
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto py-1">
          {error && <p className="px-3 py-2 text-xs text-status-blocked">{error}</p>}
          {(tab === "files" || !git) && <FileTree files={files} selected={view?.kind === "file" ? view.path : null} onOpen={(path) => setView({ kind: "file", path })} />}
          {git && tab === "changes" && (
            <p className="px-3 py-2 text-xs text-muted-foreground">{branch?.main ? "This is main. Pick an agent's branch to see what it changes." : "Shown on the right."}</p>
          )}
          {git && tab === "commits" && (
            <ul className="flex flex-col">
              {commits.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">No commits {branch?.main ? "yet" : "beyond main yet"}.</li>}
              {commits.map((c) => (
                <li key={c.sha}>
                  <button
                    onClick={() => setView({ kind: "commit", commit: c })}
                    className={cn("flex w-full flex-col gap-0.5 px-3 py-2 text-left hover:bg-surface-subtle", view?.kind === "commit" && view.commit.sha === c.sha && "bg-surface-subtle")}
                  >
                    <span className="truncate text-sm">{c.subject}</span>
                    <span className="text-xs text-muted-foreground">
                      <span className="font-mono">{c.short}</span> · {c.author} · {new Date(c.date).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}
                      {" · "}<span className="text-status-done">+{c.additions}</span> <span className="text-status-blocked">−{c.deletions}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
      <section className="min-h-0 overflow-y-auto">
        {view?.kind === "file" && <FileView projectId={projectId} gitRef={git ? ref : null} path={view.path} />}
        {view?.kind === "branch-diff" && ref && !branch?.main && <DiffPanel projectId={projectId} gitRef={ref} />}
        {view?.kind === "commit" && <DiffPanel projectId={projectId} commit={view.commit.sha} />}
        {!view && (
          <div className="flex h-full items-center justify-center p-8 text-center text-muted-foreground">
            <div>
              <GitBranch className="mx-auto mb-2 size-6" />
              <p>Pick a file, an agent's changes, or a commit.</p>
              <p className="mt-1 text-xs">Each agent works on its own branch; finished work is merged into main after the final review.</p>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function branchLabel(b: CodeBranch): string {
  if (b.main) return `${b.name} (main)`;
  if (b.agent && b.task) return `${b.agent.name} · ${b.task.ref} ${b.task.title}`;
  if (b.agent) return `${b.agent.name} · ${b.name.split("/").pop()}`;
  return b.name;
}

// --- file tree -------------------------------------------------------------------------

interface Node { name: string; path: string; children: Map<string, Node>; file: boolean }

function buildTree(files: string[]): Node {
  const root: Node = { name: "", path: "", children: new Map(), file: false };
  for (const f of files) {
    let n = root;
    const parts = f.split("/");
    parts.forEach((part, i) => {
      const path = parts.slice(0, i + 1).join("/");
      if (!n.children.has(part)) n.children.set(part, { name: part, path, children: new Map(), file: i === parts.length - 1 });
      n = n.children.get(part)!;
    });
  }
  return root;
}

function FileTree({ files, selected, onOpen }: { files: string[]; selected: string | null; onOpen: (path: string) => void }) {
  const tree = useMemo(() => buildTree(files), [files]);
  if (!files.length) return <p className="px-3 py-2 text-xs text-muted-foreground">No files yet.</p>;
  return <ul>{sorted(tree).map((n) => <TreeNode key={n.path} node={n} depth={0} selected={selected} onOpen={onOpen} />)}</ul>;
}

const sorted = (n: Node) => [...n.children.values()].sort((a, b) => Number(a.file) - Number(b.file) || a.name.localeCompare(b.name));

function TreeNode({ node, depth, selected, onOpen }: { node: Node; depth: number; selected: string | null; onOpen: (p: string) => void }) {
  const [open, setOpen] = useState(depth < 1);
  const pad = { paddingLeft: 10 + depth * 14 };
  if (node.file) {
    return (
      <li>
        <button onClick={() => onOpen(node.path)} style={pad} className={cn("flex w-full items-center gap-1.5 py-1 pr-2 text-left text-[13px] hover:bg-surface-subtle", selected === node.path && "bg-surface-subtle font-medium")}>
          <File className="size-3.5 shrink-0 text-muted-foreground" /> <span className="truncate">{node.name}</span>
        </button>
      </li>
    );
  }
  return (
    <li>
      <button onClick={() => setOpen(!open)} style={pad} className="flex w-full items-center gap-1.5 py-1 pr-2 text-left text-[13px] hover:bg-surface-subtle" aria-expanded={open}>
        <ChevronRight className={cn("size-3 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
        <Folder className="size-3.5 shrink-0 text-muted-foreground" /> <span className="truncate">{node.name}</span>
      </button>
      {open && <ul>{sorted(node).map((c) => <TreeNode key={c.path} node={c} depth={depth + 1} selected={selected} onOpen={onOpen} />)}</ul>}
    </li>
  );
}

// --- viewers ---------------------------------------------------------------------------

function FileView({ projectId, gitRef, path }: { projectId: string; gitRef: string | null; path: string }) {
  const [file, setFile] = useState<{ text: string; binary: boolean; truncated: boolean; size: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setFile(null);
    setError(null);
    void api.codeFile(projectId, path, gitRef).then(setFile).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [projectId, gitRef, path]);
  const lines = useMemo(() => (file?.text ?? "").replace(/\r\n/g, "\n").split("\n"), [file]);
  const lang = path.split(".").pop()?.toLowerCase() ?? "";
  return (
    <div>
      <div className="sticky top-0 z-10 flex items-center gap-2 border-b bg-background px-4 py-2 text-xs">
        <span className="font-mono text-foreground">{path}</span>
        {gitRef && <span className="text-muted-foreground">on {gitRef}</span>}
        {file && <span className="ml-auto text-muted-foreground">{file.size.toLocaleString()} bytes{file.truncated ? " (truncated)" : ""}</span>}
      </div>
      {error && <p className="p-4 text-sm text-status-blocked">{error}</p>}
      {file?.binary && <p className="p-4 text-sm text-muted-foreground">Binary file, not shown.</p>}
      {file && !file.binary && (
        <pre className="overflow-x-auto py-2 font-mono text-[12.5px] leading-[1.55]">
          {lines.map((line, i) => (
            <div key={i} className="flex">
              <span className="w-12 shrink-0 pr-3 text-right text-muted-foreground/60 select-none">{i + 1}</span>
              <code className="pr-4 whitespace-pre">{highlight(line, lang)}</code>
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

function DiffPanel({ projectId, gitRef, commit }: { projectId: string; gitRef?: string; commit?: string }) {
  const [data, setData] = useState<{ title: string; files: DiffFile[]; truncated: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setData(null);
    setError(null);
    void api.codeDiff(projectId, { ref: gitRef, commit }).then(setData).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
  }, [projectId, gitRef, commit]);
  if (error) return <p className="p-4 text-sm text-status-blocked">{error}</p>;
  if (!data) return <p className="p-4 text-sm text-muted-foreground">Loading…</p>;
  const adds = data.files.reduce((n, f) => n + f.additions, 0);
  const dels = data.files.reduce((n, f) => n + f.deletions, 0);
  return (
    <div>
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-x-3 gap-y-1 border-b bg-background px-4 py-2 text-xs">
        {commit ? <GitCommitHorizontal className="size-3.5" /> : <GitBranch className="size-3.5" />}
        <span className="font-medium text-foreground">{data.title}</span>
        <span className="text-muted-foreground">{data.files.length} file{data.files.length === 1 ? "" : "s"}</span>
        <span className="text-status-done">+{adds}</span>
        <span className="text-status-blocked">−{dels}</span>
        {data.truncated && <span className="text-status-tool">(truncated)</span>}
      </div>
      {data.files.length === 0 && <p className="p-4 text-sm text-muted-foreground">No changes.</p>}
      <div className="flex flex-col gap-4 p-4">
        {data.files.map((f) => <DiffFileCard key={f.path} file={f} />)}
      </div>
    </div>
  );
}

const STATUS_ICON = { added: FilePlus, deleted: FileMinus, modified: FilePen, renamed: FilePen } as const;

function DiffFileCard({ file }: { file: DiffFile }) {
  const Icon = STATUS_ICON[file.status];
  const lines = useMemo(() => numbered(file.patch), [file.patch]);
  return (
    <div className="overflow-hidden rounded-lg border">
      <div className="flex items-center gap-2 border-b bg-surface px-3 py-1.5 text-xs">
        <Icon className="size-3.5 text-muted-foreground" />
        <span className="font-mono text-foreground">{file.status === "renamed" ? `${file.old_path} → ${file.path}` : file.path}</span>
        <span className="text-muted-foreground">{file.status}</span>
        <span className="ml-auto text-status-done">+{file.additions}</span>
        <span className="text-status-blocked">−{file.deletions}</span>
      </div>
      {file.binary ? (
        <p className="px-3 py-2 text-xs text-muted-foreground">Binary file changed.</p>
      ) : (
        <pre className="overflow-x-auto font-mono text-[12px] leading-[1.5]">
          {lines.map((l, i) => (
            <div key={i} className={cn("flex", l.kind === "add" && "bg-status-done/10", l.kind === "del" && "bg-status-blocked/10", l.kind === "hunk" && "bg-surface-subtle text-muted-foreground")}>
              <span className="w-10 shrink-0 pr-2 text-right text-muted-foreground/60 select-none">{l.old ?? ""}</span>
              <span className="w-10 shrink-0 pr-2 text-right text-muted-foreground/60 select-none">{l.new ?? ""}</span>
              <span className={cn("w-4 shrink-0 select-none", l.kind === "add" ? "text-status-done" : l.kind === "del" ? "text-status-blocked" : "text-muted-foreground")}>
                {l.kind === "add" ? "+" : l.kind === "del" ? "−" : " "}
              </span>
              <code className="pr-4 whitespace-pre">{l.text}</code>
            </div>
          ))}
        </pre>
      )}
    </div>
  );
}

type DiffLine = { kind: "add" | "del" | "ctx" | "hunk"; text: string; old?: number; new?: number };

/** Unified diff lines with old/new line numbers. */
export function numbered(patch: string): DiffLine[] {
  const out: DiffLine[] = [];
  let o = 0;
  let n = 0;
  for (const raw of patch.replace(/\r\n/g, "\n").split("\n")) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (h) {
      o = Number(h[1]);
      n = Number(h[2]);
      out.push({ kind: "hunk", text: raw });
    } else if (raw.startsWith("+")) out.push({ kind: "add", text: raw.slice(1), new: n++ });
    else if (raw.startsWith("-")) out.push({ kind: "del", text: raw.slice(1), old: o++ });
    else if (raw.startsWith("\\")) out.push({ kind: "ctx", text: raw });
    else if (raw.length || out.length) out.push({ kind: "ctx", text: raw.slice(1), old: o++, new: n++ });
  }
  while (out.length && out[out.length - 1]!.kind === "ctx" && !out[out.length - 1]!.text) out.pop();
  return out;
}

// --- a small, dependency-free highlighter ------------------------------------------------

const KEYWORDS: Record<string, string[]> = {
  py: ["def", "class", "return", "if", "elif", "else", "for", "while", "import", "from", "as", "with", "try", "except", "finally", "raise", "pass", "lambda", "yield", "async", "await", "None", "True", "False", "and", "or", "not", "in", "is"],
  js: ["const", "let", "var", "function", "return", "if", "else", "for", "while", "import", "from", "export", "default", "class", "new", "async", "await", "try", "catch", "throw", "null", "undefined", "true", "false", "type", "interface", "extends"],
};
const LANG: Record<string, keyof typeof KEYWORDS> = { py: "py", js: "js", jsx: "js", ts: "js", tsx: "js", mjs: "js", cjs: "js" };
const COMMENT: Record<string, string> = { py: "#", sh: "#", yml: "#", yaml: "#", toml: "#", js: "//", jsx: "//", ts: "//", tsx: "//", css: "/*", go: "//", rs: "//", java: "//" };

/** Keywords, strings, numbers and line comments, coloured with text tokens only. */
export function highlight(line: string, ext: string): ReactNode {
  const kw = new Set(KEYWORDS[LANG[ext] ?? ""] ?? []);
  const cm = COMMENT[ext];
  const re = /("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b\d+(?:\.\d+)?\b)|([A-Za-z_]\w*)|(#.*|\/\/.*|\/\*.*)|([\s\S])/g;
  const out: ReactNode[] = [];
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = re.exec(line))) {
    const [tok, str, num, word, comment] = m;
    if (comment && cm && comment.startsWith(cm)) {
      out.push(<span key={i++} className="text-muted-foreground italic">{comment}</span>);
      break;
    }
    if (str) out.push(<span key={i++} className="text-status-done">{str}</span>);
    else if (num) out.push(<span key={i++} className="text-status-tool">{num}</span>);
    else if (word && kw.has(word)) out.push(<span key={i++} className="font-semibold text-status-thinking">{word}</span>);
    else out.push(<Fragment key={i++}>{tok}</Fragment>);
  }
  return out;
}
