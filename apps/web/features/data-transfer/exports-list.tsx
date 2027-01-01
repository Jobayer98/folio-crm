"use client";
import { Download } from "lucide-react";
import { PageHeader } from "../../components/shared/page-header";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { times } from "../../components/shared/skeletons";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Skeleton } from "../../components/ui/skeleton";
import { formatInZone } from "../engagement/public";
import { failureMessage, failureReference, failureScope, useSuspended, useWorkspaceId, useWorkspaceSettings } from "../tenancy/public";
import { dataTransferApi, type ExportJob } from "./api";
import { ExportEverything } from "./export-everything";
import { useExports } from "./queries";

const types: Record<ExportJob["entity"], string> = { LEAD: "Leads", CONTACT: "Contacts", COMPANY: "Companies", DEAL: "Deals", TEAM_REPORT: "Team report" };

function state(job: ExportJob): { label: string; tone: "neutral" | "info" | "success" | "danger" } {
  if (job.status === "RUNNING") return { label: "Preparing", tone: "info" };
  if (job.status === "FAILED") return { label: "Failed", tone: "danger" };
  if (job.downloadable) return { label: "Ready", tone: "success" };
  if (job.status === "READY" && job.expiresAt === null) return { label: "Downloaded", tone: "neutral" };
  return { label: "Expired", tone: "neutral" };
}

/** The member's exports at `/w/{workspaceId}/exports` (Data transfer §J): stored files to download until they expire. */
export function ExportsList() {
  const workspaceId = useWorkspaceId();
  const settings = useWorkspaceSettings(workspaceId);
  const query = useExports(workspaceId);
  const suspended = useSuspended(workspaceId);
  const header = (
    <>
      <PageHeader title="Exports" description="Lists you exported. Large exports are kept here for a few days; only you can download them." />
      {suspended && <ExportEverything workspaceId={workspaceId} />}
    </>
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
        <LoadingStatus label="Loading exports" />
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
          <h2 className="m-0 text-base font-semibold">No exports yet</h2>
          <p className="m-0 text-sm text-ink-muted">
            {suspended ? "Files that take longer to prepare appear here." : "Export a list of leads, contacts, companies or deals from its Export button."}
          </p>
        </div>
      ) : (
        <div className="relative min-w-0 overflow-x-auto rounded-control border border-border-subtle">
          <table className="w-full border-collapse text-left text-sm" aria-label="Exports">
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
                  Exported
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  <span className="sr-only">Download</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => {
                const shown = state(job);
                return (
                  <tr key={job.id} className="border-t border-border-subtle align-top">
                    <td className="min-w-40 px-3 py-2 [overflow-wrap:anywhere]">{job.fileName}</td>
                    <td className="px-3 py-2">{types[job.entity]}</td>
                    <td className="px-3 py-2">
                      <Badge tone={shown.tone}>{shown.label}</Badge>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">{job.rowCount.toLocaleString("en")}</td>
                    <td className="px-3 py-2 whitespace-nowrap tabular-nums">
                      <time dateTime={job.createdAt}>{formatInZone(job.createdAt, zone)}</time>
                      {job.downloadable && job.expiresAt && (
                        <span className="block text-meta text-ink-muted">
                          Until <time dateTime={job.expiresAt}>{formatInZone(job.expiresAt, zone)}</time>
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right">
                      {job.downloadable && (
                        <Button asChild size="sm" variant="ghost">
                          <a href={dataTransferApi.exportFileHref(workspaceId, job.id)} download aria-label={`Download ${job.fileName}`}>
                            <Download aria-hidden="true" />
                            Download
                          </a>
                        </Button>
                      )}
                    </td>
                  </tr>
                );
              })}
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
