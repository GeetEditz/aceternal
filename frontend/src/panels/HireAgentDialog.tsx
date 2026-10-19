import { useEffect, useState } from "react";
import { UserPlus } from "lucide-react";
import { api, BUILD_ROLES, type Agent, type BuildRole } from "@/build/api";
import { roleColor } from "@/agentColors";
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
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

const DEFAULT_NAMES: Record<BuildRole, string> = {
  ace: "Ace",
  analyst: "Ana",
  architect: "Archie",
  developer: "Dev",
  tester: "Tess",
  reviewer: "Rhea",
};

export function HireAgentDialog({
  projectId,
  open,
  onOpenChange,
  onHired,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onHired: (agent: Agent) => void;
}) {
  const [role, setRole] = useState<BuildRole>("ace");
  const [name, setName] = useState(DEFAULT_NAMES.ace);
  const [error, setError] = useState<string | null>(null);
  // Engine per agent: Claude (the default) or a local Ollama model.
  const [engine, setEngine] = useState<"claude" | "ollama">("claude");
  const [model, setModel] = useState("");
  const [ollama, setOllama] = useState<string[] | null>(null);

  useEffect(() => {
    if (open) {
      setRole("ace");
      setName(DEFAULT_NAMES.ace);
      setError(null);
      setEngine("claude");
      setModel("");
    }
  }, [open]);
  useEffect(() => {
    if (engine !== "ollama" || ollama) return;
    void api.ollamaModels().then((r) => {
      const names = r.models.map((m) => m.name);
      setOllama(names);
      setModel((m) => m || names[0] || "");
    }).catch(() => setOllama([]));
  }, [engine, ollama]);

  const submit = async () => {
    try {
      onHired(await api.hire(projectId, name.trim(), role, engine, engine === "ollama" ? model : undefined));
      onOpenChange(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Hire an agent</DialogTitle>
          <DialogDescription>Each agent is its own long-lived Claude Code session in this project, on Claude or a local Ollama model.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="grid gap-1.5">
            <Label>Role</Label>
            <Select
              value={role}
              onValueChange={(v) => {
                const next = v as BuildRole;
                if (name === DEFAULT_NAMES[role]) setName(DEFAULT_NAMES[next]);
                setRole(next);
              }}
            >
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {BUILD_ROLES.map((r) => (
                  <SelectItem key={r} value={r}>
                    <span className="size-2 rounded-full" style={{ backgroundColor: roleColor(r) }} />
                    {r === "ace" ? "Ace (lead)" : r[0]!.toUpperCase() + r.slice(1)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="ha-name">Name</Label>
            <Input id="ha-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>Engine</Label>
              <Select value={engine} onValueChange={(v) => setEngine(v as "claude" | "ollama")}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="claude">Claude (Sonnet)</SelectItem>
                  <SelectItem value="ollama">Ollama (local)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {engine === "ollama" && (
              <div className="grid gap-1.5">
                <Label>Model</Label>
                {ollama && ollama.length === 0 ? (
                  <p className="pt-2 text-xs text-muted-foreground">No Ollama models found. Download one in Settings.</p>
                ) : (
                  <Select value={model} onValueChange={setModel}>
                    <SelectTrigger className="w-full"><SelectValue placeholder="Loading…" /></SelectTrigger>
                    <SelectContent>
                      {(ollama ?? []).map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                    </SelectContent>
                  </Select>
                )}
              </div>
            )}
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <DialogFooter>
            <Button type="submit" disabled={!name.trim() || (engine === "ollama" && !model)}>
              <UserPlus /> Hire
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
