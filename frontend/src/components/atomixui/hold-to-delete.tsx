/**
 * Adapted from atomix/ui "Hold to Delete" (https://atomixui.mihircodes.in/atomix12).
 * Hold the button to confirm a destructive action; releasing early rewinds.
 * Changes: Section 9A tokens (status red), pointer + keyboard (hold Space/Enter)
 * support, a size prop, and no auto-reset when the item is gone.
 */
import { Trash } from "lucide-react";
import { animate, motion, useMotionValue, useTransform } from "motion/react";
import { useCallback, useRef, useState, type KeyboardEvent } from "react";
import { cn } from "@/lib/utils";

interface HoldToDeleteProps {
  holdDuration?: number;
  label?: string;
  deletedLabel?: string;
  onDelete?: () => void;
  size?: "sm" | "md";
  className?: string;
}

export function HoldToDelete({
  holdDuration = 1200,
  label = "Hold to delete",
  deletedLabel = "Done",
  onDelete,
  size = "md",
  className,
}: HoldToDeleteProps) {
  const [deleted, setDeleted] = useState(false);
  const progress = useMotionValue(0);
  const width = useTransform(progress, [0, 100], ["0%", "100%"]);
  const anim = useRef<ReturnType<typeof animate> | null>(null);

  const startHold = useCallback(() => {
    if (deleted || anim.current) return;
    const remaining = ((100 - progress.get()) / 100) * holdDuration;
    anim.current = animate(progress, 100, {
      duration: remaining / 1000,
      ease: "linear",
      onComplete: () => {
        anim.current = null;
        setDeleted(true);
        onDelete?.();
      },
    });
  }, [deleted, holdDuration, onDelete, progress]);

  const stopHold = useCallback(() => {
    anim.current?.stop();
    anim.current = null;
    if (!deleted) animate(progress, 0, { duration: 0.3, ease: "easeOut" });
  }, [deleted, progress]);

  const onKey = (e: KeyboardEvent, down: boolean) => {
    if (e.key !== " " && e.key !== "Enter") return;
    e.preventDefault();
    if (down && !e.repeat) startHold();
    if (!down) stopHold();
  };

  return (
    <motion.button
      type="button"
      onPointerDown={startHold}
      onPointerUp={stopHold}
      onPointerLeave={stopHold}
      onKeyDown={(e) => onKey(e, true)}
      onKeyUp={(e) => onKey(e, false)}
      onClick={(e) => e.stopPropagation()}
      whileTap={!deleted ? { scale: 0.97 } : {}}
      transition={{ type: "spring", stiffness: 300, damping: 20 }}
      aria-label={label}
      className={cn(
        "relative flex cursor-pointer items-center gap-1.5 overflow-hidden rounded-lg border border-status-blocked/40 font-medium text-status-blocked select-none",
        size === "sm" ? "h-7 px-2 text-xs" : "h-9 px-3 text-sm",
        className,
      )}
    >
      <motion.span
        animate={{ opacity: deleted ? 0 : 1, width: deleted ? 0 : "auto" }}
        transition={{ duration: 0.2 }}
        className="flex items-center overflow-hidden"
      >
        <Trash size={size === "sm" ? 12 : 14} />
      </motion.span>
      <span className="relative">
        <motion.span animate={{ opacity: deleted ? 0 : 1, y: deleted ? -8 : 0 }} transition={{ duration: 0.2 }} className="block whitespace-nowrap">
          {label}
        </motion.span>
        <motion.span
          animate={{ opacity: deleted ? 1 : 0, y: deleted ? 0 : 8 }}
          transition={{ duration: 0.2 }}
          className="absolute inset-0 flex items-center justify-center whitespace-nowrap"
        >
          {deletedLabel}
        </motion.span>
      </span>
      <motion.div style={{ width }} className="absolute top-0 left-0 h-full bg-status-blocked/12" />
    </motion.button>
  );
}
