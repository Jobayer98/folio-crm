import { CircleAlert, TriangleAlert } from "lucide-react";
import { cn } from "../../lib/cn";
import { Button } from "../ui/button";

/** Inline error with a recovery action and the request reference support can trace. */
export function ErrorState({
  message,
  requestId,
  onRetry,
  tone = "danger",
}: {
  /** `warning` for recoverable conflicts where the latest data is already shown. */
  tone?: "danger" | "warning";
  message: string;
  requestId?: string | undefined;
  onRetry?: () => void;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "flex items-start gap-3 rounded-control border p-4 text-ink",
        tone === "danger" ? "border-danger/30 bg-danger-tint" : "border-warning/30 bg-warning-tint",
      )}
    >
      {tone === "danger" ? (
        <CircleAlert className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden="true" />
      ) : (
        <TriangleAlert className="mt-0.5 size-5 shrink-0 text-warning" aria-hidden="true" />
      )}
      <div className="grid min-w-0 gap-2">
        <p className="m-0 text-sm">{message}</p>
        {requestId && <p className="m-0 text-xs text-ink-muted [overflow-wrap:anywhere]">Reference: {requestId}</p>}
        {onRetry && (
          <div>
            <Button size="sm" onClick={onRetry}>
              Try again
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A background refresh failed but the data already shown is still valid to keep: say so above the content, offer a
 * retry, and never replace the content with an error.
 */
export function RefreshFailure({ requestId, onRetry }: { requestId?: string | undefined; onRetry: () => void }) {
  return (
    <ErrorState
      tone="warning"
      message="Could not refresh. Showing what was loaded earlier."
      requestId={requestId}
      onRetry={onRetry}
    />
  );
}
