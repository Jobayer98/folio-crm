"use client";
import Link from "next/link";
import { PageHeader } from "../../components/shared/page-header";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { times } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import type { ImportSummary } from "./api";
import { entityLabels } from "./labels";
import { useImports } from "./queries";

const statuses: Record<ImportSummary["status"], { label: string; tone: "neutral" | "info" | "success" | "warning" | "danger" }> = {
  UPLOADED: { label: "Uploaded", tone: "neutral" },
  MAPPED: { label: "Mapped", tone: "neutral" },
  VALIDATING: { label: "Checking", tone: "info" },
  VALIDATED: { label: "Ready to import", tone: "info" },
  COMMITTING: { label: "Importing", tone: "info" },
  COMPLETED: { label: "Completed", tone: "success" },
  FAILED: { label: "Stopped", tone: "danger" },
  CANCELLED: { label: "Cancelled", tone: "neutral" },
};

function counts(job: ImportSummary) {
  if (job.status === "COMPLETED" || job.status === "FAILED") {
    return `${job.createdCount.toLocaleString("en")} created · ${job.duplicateCount.toLocaleString("en")} skipped · ${job.errorCount.toLocaleString("en")} errors`;
  }
  return `${job.rowCount.toLocaleString("en")} ${job.rowCount === 1 ? "row" : "rows"}`;
}

/** Past imports at `/w/{workspaceId}/imports` (Data transfer §J), newest first; each opens its wizard step. */
export function ImportsList() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const settings = useWorkspaceSettings(workspaceId);
  const query = useImports(workspaceId);
  const canImport = membership.data?.permissions.includes("data.import");
  const header = (
    <PageHeader
      title="Imports"
      description="Files imported into this workspace. Owners and Admins see every import; others see their own."
      actions={
        canImport ? (
          <Button asChild variant="primary">
            <Link href={`/w/${workspaceId}/imports/new`}>New import</Link>
          </Button>
        ) : undefined
      }
    />
  );
  const failed = [query, settings].find((item) => failureScope(item) === "load");
  if (failed) {
    return (
      <div className="grid min-w-0 gap-6">
        {header}
        <ErrorState message={failureMessage(failed.error)} requestId={failureReference(failed.error)} onRetry={() => void failed.refetch()} />
      </div>
    );
  }
  const zone = settings.data?.timezone;
  if (!query.data || !zone) {
    return (
      <div className="grid min-w-0 gap-6" aria-busy="true">
        {header}
        <LoadingStatus label="Loading imports" />
        <div className="grid gap-2" aria-hidden="true">
          {times(4).map((place) => (
            <Skeleton key={place} className="h-12 rounded-control" />
          ))}
        </div>
      </div>
    );
  }
  const jobs = query.data.pages.flatMap((page) => page.data);
  return (
    <div className="grid min-w-0 gap-6">
      {header}
      {failureScope(query) === "refresh" && <RefreshFailure requestId={failureReference(query.error)} onRetry={() => void query.refetch()} />}
      {jobs.length === 0 ? (
        <div className="grid justify-items-start gap-2 rounded-control border border-border-subtle bg-surface p-6">
          <h2 className="m-0 text-base font-semibold">No imports yet</h2>
          <p className="m-0 text-sm text-ink-muted">Import leads, contacts or companies from a CSV file. Nothing is saved until you confirm.</p>
        </div>
      ) : (
        <div className="min-w-0 overflow-x-auto rounded-control border border-border-subtle">
          <table className="w-full border-collapse text-left text-sm" aria-label="Imports">
            <thead className="bg-surface-subtle text-xs text-ink-subtle">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  File
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Type
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Rows
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  By
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Started
                </th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.id} className="border-t border-border-subtle align-top">
                  <td className="min-w-40 max-w-64 px-3 py-2 [overflow-wrap:anywhere]">
                    <Link href={`/w/${workspaceId}/imports/new?job=${job.id}`}>{job.fileName}</Link>
                  </td>
                  <td className="px-3 py-2">{entityLabels[job.entity].title}</td>
                  <td className="px-3 py-2">
                    <Badge tone={statuses[job.status].tone}>{statuses[job.status].label}</Badge>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">{counts(job)}</td>
                  <td className="px-3 py-2">{job.createdBy.name}</td>
                  <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                    <time dateTime={job.createdAt}>{formatInZone(job.createdAt, zone)}</time>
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
