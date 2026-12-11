import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

/** The one multi-line text control (shadcn Textarea). */
export function Textarea({ className, ...props }: ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "w-full min-w-0 resize-y rounded-control border border-border bg-surface px-3 py-2 font-sans text-[length:inherit] text-ink transition-colors duration-(--motion-fast) ease-standard placeholder:text-ink-subtle hover:enabled:border-ink-muted disabled:cursor-not-allowed disabled:bg-surface-muted aria-invalid:border-danger motion-reduce:transition-none",
        className,
      )}
      {...props}
    />
  );
}
