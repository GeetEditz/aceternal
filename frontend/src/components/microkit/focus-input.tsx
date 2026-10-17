/**
 * Adapted from MicroKit UI "Focus Input" (MIT, https://microkit.co).
 * A labelled input whose border and soft ring ease in on focus. Reusable,
 * forwards all input props, and uses the Section 9A tokens (accent blue).
 */
import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { cn } from "@/lib/utils";

export const FocusField = forwardRef<
  HTMLInputElement,
  InputHTMLAttributes<HTMLInputElement> & { label: ReactNode; hint?: ReactNode }
>(function FocusField({ label, hint, className, id, ...props }, ref) {
  return (
    <label className="grid gap-1.5" htmlFor={id}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <input
        ref={ref}
        id={id}
        className={cn(
          "h-9 w-full rounded-lg border border-input bg-background px-3 text-foreground shadow-[0_0_0_0_transparent] outline-none transition-[border-color,box-shadow] duration-[320ms] ease-[cubic-bezier(.22,1,.36,1)] placeholder:text-muted-foreground/70 focus:border-primary focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_15%,transparent)] motion-reduce:transition-none",
          className,
        )}
        {...props}
      />
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
});
