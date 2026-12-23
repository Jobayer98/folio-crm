"use client";
import Link from "next/link";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { TextSkeleton } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { rejectionReason } from "./labels";
import { useSourceSubmissions } from "./queries";

/**
 * The source's recent submissions (Acquisition §J): the lead each created, linked, or why none was. The submitted
 * values are never stored, so they are never shown.
 */
export function RecentSubmissions({ sourceId, zone, empty = "Nothing has arrived since lead capture was set up." }: { sourceId: string; zone: string; empty?: string }) {
  const workspaceId = useWorkspaceId();
  const query = useSourceSubmissions(workspaceId, sourceId);
  const heading = (
    <h4 id="capture-submissions" className="m-0 text-meta font-medium text-ink">
      Recent submissions
    </h4>
  );
  if (failureScope(query) === "load") {
    return (
      <div className="grid gap-2">
        {heading}
        <ErrorState message={failureMessage(query.error)} requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />
      </div>
    );
  }
  if (!query.data) {
    return (
      <div className="grid gap-2" aria-busy="true">
        {heading}
        <LoadingStatus label="Loading recent submissions" />
        <div className="grid gap-2" aria-hidden="true">
          <TextSkeleton line="h-4" className="w-full" />
          <TextSkeleton line="h-4" className="w-3/4" />
        </div>
      </div>
    );
  }
  const rows = query.data.pages.flatMap((page) => page.data);
  return (
    <div className="grid min-w-0 gap-2">
      {failureScope(query) === "refresh" && <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />}
      {heading}
      {rows.length === 0 ? (
        <p className="m-0 text-sm text-ink-muted">{empty}</p>
      ) : (
        <div className="min-w-0 overflow-x-auto rounded-control border border-border-subtle">
          <table className="w-full border-collapse text-left text-sm" aria-labelledby="capture-submissions">
            <thead className="bg-surface-subtle text-xs text-ink-subtle">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Received
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Result
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-border-subtle align-top">
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">{formatInZone(row.receivedAt, zone)}</td>
                  <td className="px-3 py-2">
                    {row.outcome === "CREATED" ? (
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Badge tone="success">Lead created</Badge>
                        {row.leadId && row.leadName ? <Link href={`/w/${workspaceId}/leads/${row.leadId}`}>{row.leadName}</Link> : null}
                        {row.ownerApplied === "UNASSIGNED_INACTIVE_OWNER" && <span className="text-ink-muted">unassigned: the owner was deactivated</span>}
                        {row.ownerApplied === "ROUTED" && <span className="text-ink-muted">assigned by routing</span>}
                        {row.duplicateCount > 0 && <span className="text-ink-muted">possible duplicate</span>}
                        {row.isTest && <Badge tone="info">Test</Badge>}
                      </span>
                    ) : (
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Badge tone="warning">Rejected</Badge>
                        <span>{rejectionReason(row.rejectionCode)}</span>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {query.hasNextPage && (
        <div>
          <Button size="sm" variant="ghost" pending={query.isFetchingNextPage} pendingLabel="Loading…" onClick={() => void query.fetchNextPage()}>
            Show more
          </Button>
        </div>
      )}
    </div>
  );
}
