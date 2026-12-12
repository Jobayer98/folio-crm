"use client";
import { ChartColumn } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { Tabs } from "../../components/shared/tabs";
import { Button } from "../../components/ui/button";
import { failureMessage, failureReference, failureScope, useWorkspaceId } from "../tenancy/public";
import { ChartSkeleton, ToolbarSkeleton } from "./dashboard-skeleton";
import { FunnelReport } from "./funnel";
import { useStageDuration } from "./queries";
import { ReportError } from "./report-error";
import { ReportToolbar, shownPipeline, useReportFilters, type ReportFilters } from "./report-toolbar";
import { StageDurationPanel } from "./stage-chart";

const views = [
  { id: "funnel", label: "Funnel" },
  { id: "stage-duration", label: "Stage duration" },
] as const;
type View = (typeof views)[number]["id"];
const about: Record<View, string> = {
  funnel: "Open deals in each stage right now, by value and count. Closed deals are not part of the funnel.",
  "stage-duration":
    "How long deals stayed in each stage, for visits that began in this period. A deal that enters a stage twice counts as two visits, and a visit that is still going on is measured up to now.",
};

/** Reports on one pipeline, one tab each; the tab, pipeline, period and owner are kept in the address. */
export function Reports() {
  const workspaceId = useWorkspaceId();
  const filters = useReportFilters(workspaceId);
  const params = useSearchParams();
  const view: View = params.get("view") === "stage-duration" ? "stage-duration" : "funnel";
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <PageHeader title="Reports" description="Where deals are now, and how long they stay in each stage." />
      {filters.state === "failed" ? (
        <ErrorState message={failureMessage(filters.error)} requestId={failureReference(filters.error)} onRetry={filters.retry} />
      ) : filters.state === "loading" ? (
        <div className="grid gap-6" aria-busy="true">
          <LoadingStatus label="Loading reports" />
          <ToolbarSkeleton />
          <ChartSkeleton title={view === "funnel" ? "Open pipeline by stage" : "Time in each stage"} />
        </div>
      ) : filters.pipelines.length === 0 ? (
        <NoPipelines workspaceId={workspaceId} canManage={filters.me.permissions.includes("pipelines.manage")} />
      ) : (
        <>
          <Tabs idPrefix="reports" label="Report" tabs={views} value={view} onChange={(next) => filters.set({ view: next === "funnel" ? "" : next })} />
          <div id={`reports-panel-${view}`} role="tabpanel" aria-labelledby={`reports-tab-${view}`} className="grid min-w-0 gap-6">
            <ReportToolbar workspaceId={workspaceId} filters={filters} onePipeline now={view === "funnel"} />
            <p className="m-0 max-w-content text-sm text-ink-muted">{about[view]}</p>
            {view === "funnel" ? <FunnelReport workspaceId={workspaceId} filters={filters} /> : <StageDurationReport workspaceId={workspaceId} filters={filters} />}
          </div>
        </>
      )}
    </div>
  );
}

function StageDurationReport({ workspaceId, filters }: { workspaceId: string; filters: ReportFilters }) {
  const report = useStageDuration(workspaceId, { ...filters.query, pipelineId: shownPipeline(filters) });
  const scope = failureScope(report);
  if (scope === "load") return <ReportError error={report.error} filters={filters} onRetry={() => void report.refetch()} />;
  if (!report.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the report" />
        <ChartSkeleton title="Time in each stage" />
      </div>
    );
  }
  return (
    <div className="grid min-w-0 gap-3">
      {scope === "refresh" && <RefreshFailure requestId={failureReference(report.error)} onRetry={() => void report.refetch()} />}
      <StageDurationPanel report={report.data} busy={report.isPlaceholderData} />
    </div>
  );
}

function NoPipelines({ workspaceId, canManage }: { workspaceId: string; canManage: boolean }) {
  return (
    <div className="grid justify-items-center gap-2 rounded-surface border border-border-subtle bg-surface px-6 py-10 text-center">
      <ChartColumn className="box-content size-5 rounded-control border border-border-subtle bg-surface-subtle p-2.5 text-ink-subtle" aria-hidden="true" />
      <h2 className="m-0 text-base font-semibold text-ink">No pipelines yet</h2>
      <p className="m-0 max-w-md text-sm text-ink-muted">Reports show the deals of a pipeline. {canManage ? "Create one first." : "Ask an owner or admin to create one."}</p>
      {canManage && (
        <Button asChild variant="primary" className="mt-2">
          <Link href={`/w/${workspaceId}/settings/pipelines`}>Set up pipelines</Link>
        </Button>
      )}
    </div>
  );
}
