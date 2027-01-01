"use client";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { reportsApi, type AttributionQuery, type ReportQuery, type SupportQuery, type TeamQuery } from "./api";

const key = (userId: string, workspaceId: string, ...rest: unknown[]) => ["identity", userId, "workspace", workspaceId, "reports", ...rest];

// The previous figures stay on screen, marked busy, while those of another period, pipeline or owner load. Going back to
// a choice made moments ago shows its figures without asking again, because a member's reports are limited per minute;
// opening the page always asks again, because deals may have changed elsewhere.
const shown = { placeholderData: keepPreviousData, staleTime: 30_000, refetchOnMount: "always" } as const;

export function useDashboard(workspaceId: string, query: ReportQuery) {
  const { identity } = useSession();
  return useQuery({
    queryKey: key(identity.id, workspaceId, "dashboard", query),
    queryFn: ({ signal }) => reportsApi.dashboard(workspaceId, query, signal),
    ...shown,
  });
}

export function useFunnel(workspaceId: string, pipelineId: string, owner: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: key(identity.id, workspaceId, "funnel", pipelineId, owner),
    queryFn: ({ signal }) => reportsApi.funnel(workspaceId, pipelineId, owner, signal),
    ...shown,
    enabled,
  });
}

export function useStageDuration(workspaceId: string, query: ReportQuery) {
  const { identity } = useSession();
  return useQuery({
    queryKey: key(identity.id, workspaceId, "stage-duration", query),
    queryFn: ({ signal }) => reportsApi.stageDuration(workspaceId, query, signal),
    ...shown,
  });
}

export function useLeadSources(workspaceId: string, query: AttributionQuery) {
  const { identity } = useSession();
  return useQuery({
    queryKey: key(identity.id, workspaceId, "lead-sources", query),
    queryFn: ({ signal }) => reportsApi.leadSources(workspaceId, query, signal),
    ...shown,
  });
}

export function useTeamReport(workspaceId: string, query: TeamQuery) {
  const { identity } = useSession();
  return useQuery({
    queryKey: key(identity.id, workspaceId, "team", query),
    queryFn: ({ signal }) => reportsApi.team(workspaceId, query, signal),
    ...shown,
  });
}

export function useSupportReport(workspaceId: string, query: SupportQuery) {
  const { identity } = useSession();
  return useQuery({
    queryKey: key(identity.id, workspaceId, "support", query),
    queryFn: ({ signal }) => reportsApi.support(workspaceId, query, signal),
    ...shown,
  });
}

export function useClosedDeals(workspaceId: string, query: ReportQuery) {
  const { identity } = useSession();
  return useQuery({
    queryKey: key(identity.id, workspaceId, "closed", query),
    queryFn: ({ signal }) => reportsApi.closed(workspaceId, query, signal),
    ...shown,
  });
}
