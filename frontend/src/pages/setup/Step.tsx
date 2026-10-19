import type { ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AlertCircle, CheckCircle2, Circle, Loader2, RotateCw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CheckStatus } from "./useCheck";

const ICON: Record<CheckStatus, ReactNode> = {
  waiting: <Circle className="size-5 text-muted-foreground/50" />,
  checking: <Loader2 className="size-5 animate-spin text-muted-foreground" />,
  ok: <CheckCircle2 className="size-5 text-status-done" />,
  warning: <AlertCircle className="size-5 text-status-tool" />,
  missing: <XCircle className="size-5 text-status-blocked" />,
  error: <XCircle className="size-5 text-status-blocked" />,
  outdated: <AlertCircle className="size-5 text-status-tool" />,
};

const LABEL: Record<CheckStatus, string> = {
  waiting: "waiting",
  checking: "checking…",
  ok: "done",
  warning: "works, with a problem",
  missing: "missing",
  error: "failed",
  outdated: "update needed",
};

/** One row of a setup checklist: status icon, title, detail, and help when it fails. */
export function Step({
  n,
  title,
  status,
  detail,
  onRecheck,
  alwaysOpen = false,
  children,
}: {
  n: number;
  title: string;
  status: CheckStatus;
  detail?: string;
  onRecheck?: () => void;
  /** Show the body even when the step is done (e.g. the model picker). */
  alwaysOpen?: boolean;
  children?: ReactNode;
}) {
  const failing = status === "missing" || status === "error" || status === "outdated" || status === "warning";
  return (
    <li className="border-b py-4 last:border-b-0" data-step={n} data-status={status}>
      <div className="flex items-start gap-3">
        <span className="mt-0.5 shrink-0" aria-label={LABEL[status]}>{ICON[status]}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span className="font-medium">
              {n}. {title}
            </span>
            <span className="text-xs text-muted-foreground">{detail ?? LABEL[status]}</span>
          </div>
          <AnimatePresence initial={false}>
            {(failing || (alwaysOpen && status === "ok")) && children && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2 }}
                className="overflow-hidden"
              >
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 pt-3">{children}</div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        {failing && onRecheck && (
          <Button variant="outline" size="sm" onClick={onRecheck}>
            <RotateCw /> Check again
          </Button>
        )}
      </div>
    </li>
  );
}
