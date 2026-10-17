/**
 * Adapted from atomix/ui "Create New" (https://atomixui.mihircodes.in/atomix4).
 * A pill that widens into a menu of create actions. Changes: actions passed
 * in (with callbacks), fits its container, Section 9A tokens instead of the
 * cream palette, no heavy shadows, Escape closes, real buttons for a11y.
 */
import { Plus, X, type LucideIcon } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useState } from "react";

export interface CreateAction {
  icon: LucideIcon;
  label: string;
  onSelect: () => void;
}

export function CreateNew({ actions, label = "Create new" }: { actions: CreateAction[]; label?: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="relative">
      <motion.div
        className="flex flex-col overflow-hidden rounded-lg border bg-background"
        animate={{ width: open ? "100%" : "9.5rem" }}
        transition={{ duration: 0.25, ease: "easeInOut" }}
      >
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          className="flex h-9 cursor-pointer items-center gap-2 px-3 text-left text-muted-foreground transition-colors hover:text-foreground"
        >
          <span className="flex h-4 items-center overflow-hidden">
            <motion.span animate={{ y: open ? "-100%" : "0%" }} transition={{ duration: 0.25, ease: "easeInOut" }}>
              <Plus size={16} />
            </motion.span>
          </span>
          <motion.span
            animate={{ x: open ? -20 : 0 }}
            transition={{ duration: 0.25, ease: "easeInOut" }}
            className="whitespace-nowrap select-none"
          >
            {label}
          </motion.span>
        </button>
        <AnimatePresence>
          {open && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: "auto", opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.25, ease: "easeInOut" }}
              className="overflow-hidden border-t"
            >
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                transition={{ delay: 0.12, duration: 0.18 }}
                className="grid grid-cols-2 gap-1 p-2"
              >
                {actions.map(({ icon: Icon, label: text, onSelect }) => (
                  <motion.button
                    key={text}
                    type="button"
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ ease: "easeOut", duration: 0.18 }}
                    onClick={() => {
                      setOpen(false);
                      onSelect();
                    }}
                    className="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md p-2 text-muted-foreground transition-colors hover:bg-surface-subtle hover:text-foreground"
                  >
                    <Icon size={18} />
                    <span className="text-xs">{text}</span>
                  </motion.button>
                ))}
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
      <AnimatePresence>
        {open && (
          <div className="absolute top-1.5 right-1.5 h-6 w-6 overflow-hidden">
            <motion.button
              type="button"
              aria-label="Close"
              onClick={() => setOpen(false)}
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-surface-subtle text-muted-foreground hover:text-foreground"
              initial={{ opacity: 0, y: "100%" }}
              animate={{ opacity: 1, y: "0%" }}
              exit={{ opacity: 0, y: "100%" }}
              transition={{ duration: 0.25, ease: "easeInOut" }}
            >
              <X size={14} />
            </motion.button>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
