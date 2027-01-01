"use client";
import { ChartColumn } from "lucide-react";
import Link from "next/link";
import { ErrorState, RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { PageHeader } from "../../components/shared/page-header";
import { Tabs } from "../../components/shared/tabs";
import { Button } from "../../components/ui/button";
import { failureMessage, failureReference, failureScope, useMembership, useWorkspaceId } from "../tenancy/public";
import { ChartSkeleton, ToolbarSkeleton } from "./dashboard-skeleton";
import { FunnelReport } from "./funnel";
import { LeadSourcesReport } from "./lead-sources";
import { useStageDuration } from "./queries";
import { ReportError } from "./report-error";
import { ReportToolbar, shownPipeline, useReportAddress, useReportFilters, type ReportFilters } from "./report-toolbar";
import { StageDurationPanel } from "./stage-chart";
import { SupportReport } from "./support-report";
import { TeamReport } from "./team-report";

const views = [
  { id: "funnel", label: "Funnel", permissions: ["deals.read"] },
  { id: "stage-duration", label: "Stage duration", permissions: ["deals.read"] },
  { id: "lead-sources", label: "Lead sources", permissions: ["leads.read"] },
  { id: "team", label: "Team", permissions: ["leads.read", "deals.read"] },
  { id: "support", label: "Support", permissions: ["tickets.read"] },
] as const;
type View = (typeof views)[number]["id"];
type PipelineView = Exclude<View, "lead-sources" | "team" | "support">;
const about: Record<PipelineView, string> = {
  funnel: "Open deals in each stage right now, by value and count. Closed deals are not part of the funnel.",
  "stage-duration":
    "How long deals stayed in each stage, for visits that began in this period. A deal that enters a stage twice counts as two visits, and a visit that is still going on is measured up to now.",
};

/** The reports the member may read, one tab each; the tab and what it shows are kept in the address. */
export function Reports() {
  const workspaceId = useWorkspaceId();
  const membership = useMembership(workspaceId);
  const { params, set } = useReportAddress();
  const permissions = membership.data?.permissions;
  const open = views.filter((one) => one.permissions.some((permission) => permissions?.includes(permission)));
  const view = (open.find((one) => one.id === params.get("view")) ?? open[0])?.id;
  return (
    <div className="grid min-w-0 grid-cols-1 gap-6">
      <PageHeader title="Reports" description="How deals move through your pipelines, where your leads come from, and how your team and your support are doing." />
      {membership.isError && !membership.data ? (
        <ErrorState message={failureMessage(membership.error)} requestId={failureReference(membership.error)} onRetry={() => void membership.refetch()} />
      ) : !membership.data ? (
        <ReportsLoading title="Open pipeline by stage" />
      ) : !view ? (
        <p className="m-0 text-sm text-ink-muted">Your role does not include any report. Ask an owner or admin for access.</p>
      ) : (
        <>
          <Tabs idPrefix="reports" label="Report" tabs={open} value={view} onChange={(next) => set({ view: next === open[0]?.id ? "" : next })} />
          <div id={`reports-panel-${view}`} role="tabpanel" aria-labelledby={`reports-tab-${view}`} className="grid min-w-0 gap-6">
            {view === "lead-sources" ? (
              <LeadSourcesReport workspaceId={workspaceId} />
            ) : view === "team" ? (
              <TeamReport workspaceId={workspaceId} />
            ) : view === "support" ? (
              <SupportReport workspaceId={workspaceId} />
            ) : (
              <PipelineReport workspaceId={workspaceId} view={view} />
            )}
          </div>
        </>
      )}
    </div>
  );
}

function ReportsLoading({ title }: { title: string }) {
  return (
    <div className="grid gap-6" aria-busy="true">
      <LoadingStatus label="Loading reports" />
      <ToolbarSkeleton />
      <ChartSkeleton title={title} />
    </div>
  );
}

/** A report on one pipeline, with its period and owner. */
function PipelineReport({ workspaceId, view }: { workspaceId: string; view: PipelineView }) {
  const filters = useReportFilters(workspaceId);
  if (filters.state === "failed") return <ErrorState message={failureMessage(filters.error)} requestId={failureReference(filters.error)} onRetry={filters.retry} />;
  if (filters.state === "loading") return <ReportsLoading title={view === "funnel" ? "Open pipeline by stage" : "Time in each stage"} />;
  if (filters.pipelines.length === 0) return <NoPipelines workspaceId={workspaceId} canManage={filters.me.permissions.includes("pipelines.manage")} />;
  return (
    <>
      <ReportToolbar workspaceId={workspaceId} filters={filters} onePipeline now={view === "funnel"} />
      <p className="m-0 max-w-content text-sm text-ink-muted">{about[view]}</p>
      {view === "funnel" ? <FunnelReport workspaceId={workspaceId} filters={filters} /> : <StageDurationReport workspaceId={workspaceId} filters={filters} />}
    </>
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
