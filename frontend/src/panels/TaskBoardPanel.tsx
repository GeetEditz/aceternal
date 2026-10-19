import { useCallback, useEffect, useMemo, useState, type DragEvent } from "react";
import { Lock, Plus } from "lucide-react";
import { api, type Agent, type TaskHistoryItem, type TaskRow } from "@/build/api";
import { roleColor } from "@/agentColors";
import { HoldToDelete } from "@/components/atomixui/hold-to-delete";
import { FocusField } from "@/components/microkit/focus-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { TASK_COLUMNS, type AceternalEvent, type TaskStatus } from "@/types/events";

/**
 * The project's task board (Section 14.4): To do -> Doing -> Done.
 * Drag cards between columns (or onto a card to put it before
 * that one), add cards, click to edit. Every change goes through the API,
 * which emits task events; the board, the office wall and other browsers all
 * follow those events. Cards show their number (T3), what blocks them, and
 * open with their full history (who moved it, notes, review requests).
 */
export function TaskBoardPanel({ projectId, agents, events }: { projectId: string; agents: Agent[]; events: AceternalEvent[] }) {
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<TaskRow | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overColumn, setOverColumn] = useState<TaskStatus | null>(null);

  const reload = useCallback(() => {
    api.tasks(projectId).then(setTasks).catch((e: unknown) => setError(String(e)));
  }, [projectId]);

  // Refresh whenever a task event arrives on the project's stream.
  const taskSeq = useMemo(() => {
    for (let i = events.length - 1; i >= 0; i--) if (events[i]!.type.startsWith("task_")) return events[i]!.seq;
    return 0;
  }, [events]);
  useEffect(() => reload(), [reload, taskSeq]);

  const byColumn = useMemo(() => {
    const map = new Map<TaskStatus, TaskRow[]>(TASK_COLUMNS.map((c) => [c.status, []]));
    for (const t of [...tasks].sort((a, b) => a.order - b.order)) map.get(t.status)?.push(t);
    return map;
  }, [tasks]);

  const refOf = useMemo(() => new Map(tasks.map((t) => [t.id, `T${t.number}`])), [tasks]);
  const run = (p: Promise<unknown>) => p.then(reload).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));

  /** Drop `dragId` into `status`, before `beforeId` (or at the end). */
  const drop = (status: TaskStatus, beforeId: string | null) => {
    const id = dragId;
    setDragId(null);
    setOverColumn(null);
    if (!id) return;
    const col = (byColumn.get(status) ?? []).filter((t) => t.id !== id);
    let order: number;
    const idx = beforeId ? col.findIndex((t) => t.id === beforeId) : -1;
    if (idx === -1) order = (col[col.length - 1]?.order ?? -1) + 1;
    else order = idx === 0 ? col[0]!.order - 1 : (col[idx - 1]!.order + col[idx]!.order) / 2;
    // Optimistic: move it now, the event confirms it.
    setTasks((ts) => ts.map((t) => (t.id === id ? { ...t, status, order } : t)));
    void run(api.updateTask(id, { status, order }));
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      {error && (
        <div className="flex items-center justify-between border-b px-5 py-2 text-sm text-status-blocked">
          {error}
          <button className="text-muted-foreground hover:text-foreground" onClick={() => setError(null)}>dismiss</button>
        </div>
      )}
      <div className="grid min-h-0 flex-1 grid-cols-[repeat(3,minmax(220px,1fr))] gap-3 overflow-x-auto p-4">
        {TASK_COLUMNS.map((c) => {
          const cards = byColumn.get(c.status) ?? [];
          return (
            <section
              key={c.status}
              onDragOver={(e) => {
                e.preventDefault();
                setOverColumn(c.status);
              }}
              onDragLeave={() => setOverColumn((s) => (s === c.status ? null : s))}
              onDrop={(e) => {
                e.preventDefault();
                drop(c.status, null);
              }}
              className={cn(
                "flex min-h-0 flex-col rounded-lg border bg-surface transition-colors duration-150",
                overColumn === c.status && "border-primary/50 bg-surface-subtle",
              )}
              aria-label={c.label}
            >
              <header className="flex items-center justify-between px-3 pt-3 pb-2">
                <span className="text-xs font-medium text-muted-foreground">{c.label}</span>
                <span className="text-xs text-muted-foreground">{cards.length}</span>
              </header>
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-2 pb-2">
                {cards.map((t) => (
                  <article
                    key={t.id}
                    draggable
                    onDragStart={(e: DragEvent) => {
                      setDragId(t.id);
                      e.dataTransfer.effectAllowed = "move";
                      e.dataTransfer.setData("text/plain", t.id);
                    }}
                    onDragEnd={() => setDragId(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      drop(c.status, t.id);
                    }}
                    onClick={() => setEditing(t)}
                    className={cn(
                      "cursor-grab rounded-lg border bg-background px-3 py-2 transition-[opacity,border-color] duration-150 hover:border-muted-foreground/40 active:cursor-grabbing",
                      dragId === t.id && "opacity-40",
                    )}
                  >
                    <div className="mb-1 flex items-center gap-2">
                      <span className="font-mono text-[11px] text-muted-foreground">T{t.number}</span>
                      {t.assignee && <span className="h-1 w-6 rounded-full" style={{ backgroundColor: roleColor(t.assignee.role) }} />}
                      {t.blocked_by.length > 0 && t.status !== "done" && (
                        <span className="ml-auto flex items-center gap-1 rounded-full bg-surface-subtle px-1.5 py-px text-[11px] text-status-tool" title="Waits until these are done">
                          <Lock className="size-3" /> {t.blocked_by.map((id) => refOf.get(id) ?? "?").join(", ")}
                        </span>
                      )}
                    </div>
                    <div className="font-medium">{t.title}</div>
                    {t.description && <div className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{t.description}</div>}
                    <div className="mt-1.5 flex items-center gap-2 text-xs text-muted-foreground">
                      {t.assignee ? <span>{t.assignee.name}</span> : <span>Unassigned</span>}
                      {t.depends_on.length > 0 && t.blocked_by.length === 0 && t.status !== "done" && (
                        <span className="ml-auto">after {t.depends_on.map((id) => refOf.get(id) ?? "?").join(", ")}</span>
                      )}
                    </div>
                  </article>
                ))}
                <AddCard onAdd={(title) => run(api.createTask(projectId, { title, status: c.status }))} />
              </div>
            </section>
          );
        })}
      </div>
      <EditTaskDialog
        task={editing}
        agents={agents}
        onClose={() => setEditing(null)}
        onSave={(changes) => {
          if (!editing) return;
          void run(api.updateTask(editing.id, changes));
          setEditing(null);
        }}
        onDelete={() => {
          if (!editing) return;
          void run(api.deleteTask(editing.id));
          setEditing(null);
        }}
      />
    </div>
  );
}

function AddCard({ onAdd }: { onAdd: (title: string) => void }) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="flex items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground"
      >
        <Plus className="size-3.5" /> Add
      </button>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (title.trim()) onAdd(title.trim());
        setTitle("");
        setOpen(false);
      }}
    >
      <input
        autoFocus
        value={title}
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => !title.trim() && setOpen(false)}
        onKeyDown={(e) => e.key === "Escape" && setOpen(false)}
        placeholder="Task title, then Enter"
        className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm outline-none focus:border-primary"
      />
    </form>
  );
}

function EditTaskDialog({
  task,
  agents,
  onClose,
  onSave,
  onDelete,
}: {
  task: TaskRow | null;
  agents: Agent[];
  onClose: () => void;
  onSave: (changes: { title: string; description: string; status: TaskStatus; assignee_id: string }) => void;
  onDelete: () => void;
}) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<TaskStatus>("todo");
  const [assignee, setAssignee] = useState("none");
  useEffect(() => {
    if (!task) return;
    setTitle(task.title);
    setDescription(task.description);
    setStatus(task.status);
    setAssignee(task.assignee?.id ?? "none");
  }, [task]);

  return (
    <Dialog open={!!task} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{task ? `T${task.number} · Edit task` : "Edit task"}</DialogTitle>
          <DialogDescription>Changes show on the office board straight away.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim()) onSave({ title: title.trim(), description, status, assignee_id: assignee === "none" ? "" : assignee });
          }}
        >
          <FocusField id="task-title" label="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
          <label className="grid gap-1.5">
            <span className="text-xs font-medium text-muted-foreground">Description</span>
            <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={3} className="shadow-none" />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="grid gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Status</span>
              <Select value={status} onValueChange={(v) => setStatus(v as TaskStatus)}>
                <SelectTrigger className="w-full shadow-none"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {TASK_COLUMNS.map((c) => (
                    <SelectItem key={c.status} value={c.status}>{c.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            <label className="grid gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">Assignee</span>
              <Select value={assignee} onValueChange={setAssignee}>
                <SelectTrigger className="w-full shadow-none"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">Unassigned</SelectItem>
                  {agents.map((a) => (
                    <SelectItem key={a.id} value={a.id}>
                      <span className="h-3 w-1 rounded-full" style={{ backgroundColor: roleColor(a.role) }} />
                      {a.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
          </div>
          {task && <TaskHistory taskId={task.id} />}
          <DialogFooter className="items-center sm:justify-between">
            <HoldToDelete size="sm" label="Hold to delete task" deletedLabel="Deleted" onDelete={onDelete} />
            <Button type="submit" disabled={!title.trim()}>Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Verb shown before the detail (the detail already reads "created by …", "assigned to …"). */
const ACTION_LABEL: Record<TaskHistoryItem["action"], string> = {
  created: "",
  status: "moved it",
  assigned: "",
  edited: "",
  note: "noted:",
  review_requested: "",
};

/** Who did what to the task, oldest first. */
function TaskHistory({ taskId }: { taskId: string }) {
  const [items, setItems] = useState<TaskHistoryItem[] | null>(null);
  useEffect(() => void api.taskHistory(taskId).then(setItems).catch(() => setItems([])), [taskId]);
  if (!items?.length) return null;
  return (
    <div className="grid gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">History</span>
      <ol className="flex max-h-48 flex-col gap-1.5 overflow-y-auto rounded-md border bg-surface px-3 py-2">
        {items.map((h, i) => {
          const who = typeof h.actor === "string" ? (h.actor === "manager" ? "You" : "Aceternal") : h.actor.name;
          const colour = typeof h.actor === "string" ? undefined : roleColor(h.actor.role);
          return (
            <li key={i} className="grid grid-cols-[auto_1fr] gap-x-2 text-xs">
              <span className="tabular-nums text-muted-foreground">{new Date(h.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
              <span className="min-w-0">
                <span className="font-medium" style={{ color: colour }}>{who}</span>{" "}
                <span className="text-muted-foreground">{ACTION_LABEL[h.action]}</span>{" "}
                <span className={cn(h.action === "note" && "text-foreground")}>{h.detail}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
