import type { ComponentProps } from "react";
import { cn } from "../../lib/cn";

/** Decorative placeholder shaped like the content it stands for; the container carries `aria-busy` and the status. */
export function Skeleton({ className, ...props }: ComponentProps<"div">) {
  // The default corner applies only when the caller names none: the class merger does not know the app's own radius
  // names, so it would keep both and let the default win over "rounded-full".
  const rounded = className?.includes("rounded-") ? "" : "rounded-inline";
  return <div aria-hidden="true" className={cn("skeleton bg-surface-muted", rounded, className)} {...props} />;
}
