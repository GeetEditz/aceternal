import { useEffect, useState } from "react";
import { ChevronUp, Folder, FolderOpen, FolderPlus } from "lucide-react";
import { api, type DirListing, type Project } from "@/build/api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone: (project: Project) => void;
}

export function NewProjectDialog({ open, onOpenChange, onDone }: DialogProps) {
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setName("");
      setParent("");
      setError(null);
    }
  }, [open]);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(await api.createProject(name.trim(), parent.trim() || undefined));
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>Creates an empty folder and runs git init.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="np-name">Name</Label>
            <Input id="np-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="todo-app" />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="np-parent">Parent folder (optional)</Label>
            <Input
              id="np-parent"
              value={parent}
              onChange={(e) => setParent(e.target.value)}
              placeholder="Default: ~/AceternalProjects"
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || busy}>
              <FolderPlus /> Create
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function OpenProjectDialog({ open, onOpenChange, onDone }: DialogProps) {
  const [listing, setListing] = useState<DirListing | null>(null);
  const [path, setPath] = useState("");
  const [error, setError] = useState<string | null>(null);

  const browse = async (target?: string) => {
    setError(null);
    try {
      const next = await api.dirs(target);
      setListing(next);
      setPath(next.path);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    if (open) void browse();
  }, [open]);

  const submit = async () => {
    setError(null);
    try {
      onDone(await api.openProject(path.trim()));
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const sep = listing?.path.includes("\\") ? "\\" : "/";
  const join = (dir: string) => (listing!.path.endsWith(sep) ? listing!.path + dir : listing!.path + sep + dir);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Open a folder</DialogTitle>
          <DialogDescription>Pick any existing project folder. Your files are not changed.</DialogDescription>
        </DialogHeader>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void browse(path.trim());
          }}
        >
          <Input value={path} onChange={(e) => setPath(e.target.value)} aria-label="Folder path" className="font-mono text-xs" />
          <Button type="button" variant="outline" size="icon" disabled={!listing?.parent} onClick={() => void browse(listing?.parent ?? undefined)} aria-label="Parent folder">
            <ChevronUp />
          </Button>
        </form>
        <div className="h-64 overflow-y-auto rounded-lg border bg-background/40 p-1">
          {listing?.dirs.length === 0 && <p className="p-3 text-sm text-muted-foreground">No sub-folders.</p>}
          {listing?.dirs.map((dir) => (
            <button
              key={dir}
              type="button"
              onClick={() => void browse(join(dir))}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
            >
              <Folder className="size-4 shrink-0 text-muted-foreground" />
              <span className="truncate">{dir}</span>
            </button>
          ))}
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button onClick={() => void submit()} disabled={!path.trim()}>
            <FolderOpen /> Open this folder
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
