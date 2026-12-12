"use client";
import { ErrorState } from "../../components/shared/error-state";
import { Button } from "../../components/ui/button";
import { ApiFailure, failureMessage, failureReference } from "../tenancy/public";
import type { ReportFilters } from "./report-toolbar";

/**
 * A report that could not be loaded. A link may name a member this viewer may not report on; trying again cannot help
 * there, choosing everyone does.
 */
export function ReportError({ error, filters, onRetry }: { error: unknown; filters: ReportFilters; onRetry: () => void }) {
  if (!filters.query.owner || !(error instanceof ApiFailure) || error.status !== 403) {
    return <ErrorState message={failureMessage(error)} requestId={failureReference(error)} onRetry={onRetry} />;
  }
  return (
    <div role="alert" className="grid justify-items-start gap-2 rounded-control bg-warning-tint px-4 py-3">
      <p className="m-0 text-sm text-ink">You can only see figures of members whose records you can see.</p>
      <Button size="sm" onClick={() => filters.set({ owner: "" })}>
        Show everyone you can see
      </Button>
    </div>
  );
}
