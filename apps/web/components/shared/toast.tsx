"use client";
import { CircleCheck, X } from "lucide-react";
import { useEffect } from "react";

/** Confirmation shown only after the server confirms a change. Polite live region; dismisses after 4 seconds. */
export function Toast({ message, onDismiss }: { message: string | null; onDismiss: () => void }) {
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(onDismiss, 4000);
    return () => window.clearTimeout(timer);
  }, [message, onDismiss]);
  return (
    <div aria-live="polite" role="status" className="pointer-events-none fixed right-4 bottom-4 left-4 z-toast flex justify-end">
      {message && (
        <div className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-control border border-border-subtle bg-surface py-3 pr-2 pl-4 text-sm text-ink shadow-overlay">
          <CircleCheck className="size-5 shrink-0 text-success" aria-hidden="true" />
          <span className="min-w-0 flex-1">{message}</span>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss"
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-control border-0 bg-transparent text-ink-muted hover:bg-surface-muted"
          >
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
