"use client";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { dealsApi, pipelinesApi, type Deal, type DealFilters, type Pipeline } from "./api";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them.
const scope = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId] as const;
const keys = {
  all: (userId: string, workspaceId: string) => [...scope(userId, workspaceId), "pipelines"] as const,
  list: (userId: string, workspaceId: string, includeArchived: boolean) =>
    [...scope(userId, workspaceId), "pipelines", { includeArchived }] as const,
  deals: (userId: string, workspaceId: string) => [...scope(userId, workspaceId), "deals"] as const,
  dealPage: (userId: string, workspaceId: string, filters: DealFilters) =>
    [...scope(userId, workspaceId), "deals", "list", filters] as const,
  deal: (userId: string, workspaceId: string, dealId: string) => [...scope(userId, workspaceId), "deals", "one", dealId] as const,
  history: (userId: string, workspaceId: string, dealId: string) =>
    [...scope(userId, workspaceId), "deals", "history", dealId] as const,
};

/** The workspace's pipelines with their stages; archived ones only when asked for (settings). */
export function usePipelines(workspaceId: string, includeArchived = false) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.list(identity.id, workspaceId, includeArchived),
    queryFn: ({ signal }) => pipelinesApi.list(workspaceId, includeArchived, signal),
  });
}

const isPipeline = (value: unknown): value is Pipeline =>
  typeof value === "object" && value !== null && "stages" in value && "version" in value;

/**
 * Every pipeline or stage command. Never optimistic (ui-ux interaction rules). A returned pipeline replaces its cached
 * copy at once, so the next command sends the new version even before the refetch lands (a quick second move is not a
 * false conflict); then, success or failure, the pipelines are refetched, so a real conflict shows the latest stages.
 * Deals are refetched too: they carry their stage's name and archived marker.
 */
export function usePipelineCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (result) => {
      if (!isPipeline(result)) return;
      client.setQueriesData<Pipeline[]>({ queryKey: keys.all(identity.id, workspaceId) }, (list) =>
        list?.map((pipeline) => (pipeline.id === result.id ? result : pipeline)),
      );
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: keys.all(identity.id, workspaceId) }),
        client.invalidateQueries({ queryKey: keys.deals(identity.id, workspaceId) }),
      ]),
  });
}

/** One numbered page of visible deals with the visible total (D61). The previous page stays while the next loads. */
export function useDealPage(workspaceId: string, filters: DealFilters) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.dealPage(identity.id, workspaceId, filters),
    queryFn: ({ signal }) => dealsApi.list(workspaceId, filters, signal),
    placeholderData: keepPreviousData,
  });
}

export function useDeal(workspaceId: string, dealId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.deal(identity.id, workspaceId, dealId),
    queryFn: ({ signal }) => dealsApi.get(workspaceId, dealId, signal),
  });
}

/** A deal's history, oldest entry first, 50 at a time (BR-SAL-024). Loaded only when its tab is shown. */
export function useDealHistory(workspaceId: string, dealId: string, enabled: boolean) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: keys.history(identity.id, workspaceId, dealId),
    queryFn: ({ pageParam, signal }) => dealsApi.history(workspaceId, dealId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled,
  });
}

/**
 * Every deal command. Never optimistic (ui-ux interaction rules): a returned deal is written into its detail entry at
 * once (the next command sends its new version), then the lists, the deal and its history are refetched.
 */
export function useDealCommand<I>(workspaceId: string, run: (input: I) => Promise<Deal | undefined>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (saved) => {
      if (saved) client.setQueryData(keys.deal(identity.id, workspaceId, saved.id), saved);
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.deals(identity.id, workspaceId) }),
  });
}
