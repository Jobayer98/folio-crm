import { cn } from "../../lib/cn";

/**
 * Decorative progress mark for a user action in flight (pending buttons, "Signing out…"). Always next to text that
 * says what is happening; hidden from assistive technology; static under reduced motion (`.button-spinner`).
 */
export function Spinner({ className }: { className?: string }) {
  return <span className={cn("button-spinner", className)} aria-hidden="true" />;
}
