"use client";
import { RefreshFailure } from "../../components/shared/error-state";
import { LoadingStatus } from "../../components/shared/loading-status";
import { failureReference, failureScope } from "../tenancy/public";
import { ChartSkeleton } from "./dashboard-skeleton";
import { useFunnel } from "./queries";
import { ReportError } from "./report-error";
import { shownPipeline, type ReportFilters } from "./report-toolbar";
import { FunnelPanel } from "./stage-chart";

/** The open deals of the chosen pipeline by stage, or of the first one; each stage leads to its deals. */
export function FunnelReport({ workspaceId, filters }: { workspaceId: string; filters: ReportFilters }) {
  const { owner } = filters.query;
  const pipelineId = shownPipeline(filters);
  const funnel = useFunnel(workspaceId, pipelineId, owner, Boolean(pipelineId));
  // Deals may all belong to archived pipelines; then there is no active one to chart.
  if (!pipelineId) return null;
  const scope = failureScope(funnel);
  if (scope === "load") return <ReportError error={funnel.error} filters={filters} onRetry={() => void funnel.refetch()} />;
  if (!funnel.data) {
    return (
      <div aria-busy="true">
        <LoadingStatus label="Loading the pipeline" />
        <ChartSkeleton title="Open pipeline by stage" />
      </div>
    );
  }
  const stageHref = (stageId: string) => `/w/${workspaceId}/deals?${new URLSearchParams({ pipelineId, stageId, state: "open", ...(owner ? { owner } : {}) })}`;
  return (
    <div className="grid min-w-0 gap-3">
      {scope === "refresh" && <RefreshFailure requestId={failureReference(funnel.error)} onRetry={() => void funnel.refetch()} />}
      <FunnelPanel funnel={funnel.data} busy={funnel.isPlaceholderData} stageHref={stageHref} />
    </div>
  );
}
