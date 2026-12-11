import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

/** The one single-line text control (shadcn Input). Feature code uses this, never a bare `input`. */
export function Input({ className, type = "text", ...props }: ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "h-(--control-height) w-full min-w-0 rounded-control border border-border bg-surface px-3 font-sans text-[length:inherit] text-ink transition-colors duration-(--motion-fast) ease-standard placeholder:text-ink-subtle hover:enabled:border-ink-muted disabled:cursor-not-allowed disabled:bg-surface-muted aria-invalid:border-danger motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}
