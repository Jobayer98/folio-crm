import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

/** Decorative placeholder shaped like the content it stands for; the container carries `aria-busy` and the status. */
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  return <div aria-hidden="true" className={cn("skeleton rounded-inline bg-surface-muted", className)} {...props} />;
}
