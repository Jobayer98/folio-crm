import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

const badgeVariants = cva(
  "inline-flex h-5.5 shrink-0 items-center gap-1 rounded-inline px-2 text-xs leading-none font-medium whitespace-nowrap [&_svg]:size-3 [&_svg]:shrink-0",
  {
    variants: {
      tone: {
        neutral: "bg-surface-muted text-ink-muted",
        outline: "bg-transparent text-ink-muted shadow-[inset_0_0_0_1px_var(--border-subtle)]",
        accent: "bg-action-tint text-action-ink",
        info: "bg-info-tint text-info",
        warning: "bg-warning-tint text-warning",
        success: "bg-success-tint text-success",
        danger: "bg-danger-tint text-danger",
      },
    },
    defaultVariants: { tone: "neutral" },
  },
);

/** A short status or kind label. Always text, never colour alone. */
export function Badge({ className, tone, ...props }: ComponentProps<"span"> & VariantProps<typeof badgeVariants>) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
