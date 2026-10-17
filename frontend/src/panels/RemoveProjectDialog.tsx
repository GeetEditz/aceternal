import { useState } from "react";
import { useNavigate } from "react-router";
import { api, type Project } from "@/build/api";
import { HoldToDelete } from "@/components/atomixui/hold-to-delete";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useBuildStore } from "@/store/buildStore";

/**
 * Remove a project from Aceternal: agents, sessions, tasks and history go;
 * the project's files on disk stay exactly as they are.
 */
export function RemoveProjectDialog({ project, open, onOpenChange }: { project: Project; open: boolean; onOpenChange: (o: boolean) => void }) {
  const navigate = useNavigate();
  const loadProjects = useBuildStore((s) => s.loadProjects);
  const [error, setError] = useState<string | null>(null);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Remove {project.name}?</DialogTitle>
          <DialogDescription>
            Its agents, their sessions, the task board and the history are removed from Aceternal. Your files are kept.
          </DialogDescription>
        </DialogHeader>
        <div className="rounded-lg border bg-surface px-3 py-2 font-mono text-xs break-all text-muted-foreground">{project.path}</div>
        <p className="text-xs text-muted-foreground">Only Aceternal&apos;s own <code className="font-mono">.aceternal</code> folder inside it is deleted.</p>
        {error && <p className="text-sm text-status-blocked">{error}</p>}
        <DialogFooter>
          <HoldToDelete
            label="Hold to remove project"
            deletedLabel="Removed"
            onDelete={() => {
              api
                .deleteProject(project.id)
                .then(async () => {
                  await loadProjects();
                  onOpenChange(false);
                  navigate("/projects");
                })
                .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)));
            }}
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
