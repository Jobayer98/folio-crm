"use client";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { isRecordId } from "../../lib/record-id";
import { ApiFailure, useSession } from "../tenancy/public";
import { automationApi, type RunFilters } from "./api";

const key = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "automation"] as const;
/** How often unfinished runs are asked again. */
const FOLLOW_MS = 4000;
const unfinished = (status: string | undefined) => status === "QUEUED" || status === "RUNNING";
const again = (count: number, error: unknown) => count < 2 && !(error instanceof ApiFailure && error.status === 404);

/** The workspace's rules by name: those in use, or the disabled ones. */
export function useRules(workspaceId: string, disabled: boolean, enabled = true) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "rules", disabled],
    queryFn: ({ signal }) => automationApi.rules(workspaceId, disabled, signal),
    enabled,
    refetchOnMount: "always",
  });
}

/** One rule with its current version. A missing one is the page's 404 to show. */
export function useRule(workspaceId: string, ruleId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "rule", ruleId],
    queryFn: ({ signal }) => automationApi.rule(workspaceId, ruleId, signal),
    enabled: enabled && isRecordId(ruleId),
    retry: again,
    refetchOnMount: "always",
  });
}

/** What rules did, newest first. Asks again while a shown run has not finished. */
export function useRuns(workspaceId: string, filters: RunFilters) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...key(identity.id, workspaceId), "runs", filters.ruleId, filters.status],
    queryFn: ({ pageParam, signal }) => automationApi.runs(workspaceId, filters, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: ({ state }) => (state.data?.pages.some((page) => page.data.some((run) => unfinished(run.status))) ? FOLLOW_MS : false),
    refetchOnMount: "always",
  });
}

export function useRun(workspaceId: string, runId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "run", runId],
    queryFn: ({ signal }) => automationApi.run(workspaceId, runId, signal),
    retry: again,
    refetchInterval: ({ state }) => (unfinished(state.data?.status) ? FOLLOW_MS : false),
    refetchOnMount: "always",
  });
}

/** The lead routing rules in their order, and the fallback. */
export function useRouting(workspaceId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "routing"],
    queryFn: ({ signal }) => automationApi.routing(workspaceId, signal),
    refetchOnMount: "always",
  });
}

/** A change to a rule or run. Everything about automation is asked again once it settles, also after a conflict. */
export function useAutomationCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => client.invalidateQueries({ queryKey: key(identity.id, workspaceId) }),
  });
}
