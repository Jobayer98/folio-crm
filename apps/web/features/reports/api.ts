import type { AttributionGrouping } from "@folio/contracts/reports";
import { queryRecords, type FilterLeaf } from "../analytics/public";
import { request, type Schema } from "../tenancy/public";

export type DashboardData = Schema["Dashboard"];
export type FunnelData = Schema["Funnel"];
export type StageDurationData = Schema["StageDuration"];
export type AttributionData = Schema["AttributionReport"];
export type TeamReportData = Schema["TeamReport"];
export type SupportReportData = Schema["SupportReport"];
export type ClosedDeals = Schema["DealListResponse"];
/** What the lead sources report covers. */
export interface AttributionQuery {
  from: string;
  to: string;
  groupBy: AttributionGrouping;
}
/** What the team report covers. An empty team means everyone the viewer can see. */
export interface TeamQuery {
  from: string;
  to: string;
  teamId: string;
}
/** What the support report covers. */
export interface SupportQuery {
  from: string;
  to: string;
}
/** What a report covers. An empty pipeline or owner means all that the viewer can see. */
export interface ReportQuery {
  from: string;
  to: string;
  pipelineId: string;
  owner: string;
}

const path = (workspaceId: string, report: string, params: Record<string, string>) =>
  `/api/v1/workspaces/${workspaceId}/reports/${report}?${new URLSearchParams(Object.entries(params).filter(([, value]) => value))}`;

export const reportsApi = {
  dashboard: (workspaceId: string, { from, to, pipelineId, owner }: ReportQuery, signal?: AbortSignal) =>
    request<Schema["DashboardResponse"]>(path(workspaceId, "dashboard", { from, to, pipelineId, ownerMembershipId: owner }), { signal }).then((r) => r.data),
  funnel: (workspaceId: string, pipelineId: string, owner: string, signal?: AbortSignal) =>
    request<Schema["FunnelResponse"]>(path(workspaceId, "funnel", { pipelineId, ownerMembershipId: owner }), { signal }).then((r) => r.data),
  stageDuration: (workspaceId: string, { from, to, pipelineId, owner }: ReportQuery, signal?: AbortSignal) =>
    request<Schema["StageDurationResponse"]>(path(workspaceId, "stage-duration", { pipelineId, from, to, ownerMembershipId: owner }), { signal }).then((r) => r.data),
  team: (workspaceId: string, { from, to, teamId }: TeamQuery, signal?: AbortSignal) =>
    request<Schema["TeamReportResponse"]>(path(workspaceId, "team", { from, to, teamId }), { signal }).then((r) => r.data),
  leadSources: (workspaceId: string, query: AttributionQuery, signal?: AbortSignal) =>
    request<Schema["AttributionReportResponse"]>(path(workspaceId, "lead-sources", { ...query }), { signal }).then((r) => r.data),
  support: (workspaceId: string, { from, to }: SupportQuery, signal?: AbortSignal) =>
    request<Schema["SupportReportResponse"]>(path(workspaceId, "support", { from, to }), { signal }).then((r) => r.data),
  /** The latest deals closed in the period. */
  closed: (workspaceId: string, query: ReportQuery, signal?: AbortSignal) =>
    queryRecords<ClosedDeals>(
      workspaceId,
      "deals",
      { filter: closedFilter(query), q: "", archived: "false", sort: [{ field: "closedAt", direction: "desc" }], limit: 5, page: 1 },
      signal,
    ),
};

/** The period's closed deals as the deal list's filter, so that "View all" opens exactly these. */
export function closedFilter({ from, to, pipelineId, owner }: ReportQuery): string {
  const children: FilterLeaf[] = [
    { field: "state", operator: "in", value: ["won", "lost"] },
    { field: "closedAt", operator: "gte", value: from },
    { field: "closedAt", operator: "lte", value: to },
  ];
  if (pipelineId) children.push({ field: "pipeline", operator: "eq", value: pipelineId });
  if (owner) children.push({ field: "owner", operator: "eq", value: owner });
  return JSON.stringify({ op: "and", children });
}
