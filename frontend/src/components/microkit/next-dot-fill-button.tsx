/**
 * Adapted from MicroKit UI "Next Dot Fill Button" (MIT, https://microkit.co).
 * The leading dot expands into a solid fill on hover/focus while the label
 * slides out and returns with an arrow. Reusable label, real button props,
 * a disabled state, and Section 9A tokens (accent blue, 8px-radius pill kept).
 */
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

export function NextDotFillButton({
  children,
  className,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { children: ReactNode }) {
  return (
    <button
      type="button"
      disabled={disabled}
      className={cn(
        "group relative inline-flex h-10 cursor-pointer appearance-none items-center justify-center overflow-hidden rounded-full border border-border bg-background pr-5 pl-9 font-medium text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring disabled:cursor-default disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <span
        className="absolute top-[calc(50%_-_4px)] left-4 z-[1] size-2 rounded-full bg-primary transition-transform duration-500 ease-[cubic-bezier(.16,1,.3,1)] group-enabled:group-hover:scale-[40] group-enabled:group-focus-visible:scale-[40] motion-reduce:transition-none"
        aria-hidden="true"
      />
      <span className="relative z-0 whitespace-nowrap [transition:transform_.35s_cubic-bezier(.16,1,.3,1),opacity_.3s_ease] group-enabled:group-hover:translate-x-10 group-enabled:group-hover:opacity-0 group-enabled:group-focus-visible:translate-x-10 group-enabled:group-focus-visible:opacity-0 motion-reduce:transition-none">
        {children}
      </span>
      <span
        className="absolute inset-0 z-[2] inline-flex translate-x-10 items-center justify-center gap-2 whitespace-nowrap text-primary-foreground opacity-0 [transition:transform_.35s_cubic-bezier(.16,1,.3,1),opacity_.3s_ease] group-enabled:group-hover:translate-x-0 group-enabled:group-hover:opacity-100 group-enabled:group-focus-visible:translate-x-0 group-enabled:group-focus-visible:opacity-100 motion-reduce:transition-none"
        aria-hidden="true"
      >
        {children}
        <ArrowRight className="size-4 shrink-0" />
      </span>
    </button>
  );
}
