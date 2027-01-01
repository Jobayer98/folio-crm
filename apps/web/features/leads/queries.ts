"use client";
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useSession } from "../tenancy/public";
import { leadsApi, scoringApi, type Lead, type LeadFilters } from "./api";
import { fetchFilters } from "./filters";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them.
const keys = {
  all: (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "leads"] as const,
  // Shown columns change no answer, so they are not part of the key.
  page: (userId: string, workspaceId: string, { columns: _columns, ...filters }: LeadFilters, viewId: string | undefined) =>
    ["identity", userId, "workspace", workspaceId, "leads", "list", filters, viewId ?? null] as const,
  one: (userId: string, workspaceId: string, leadId: string) =>
    ["identity", userId, "workspace", workspaceId, "leads", "one", leadId] as const,
  // Not under `leads`: changing a lead does not change the rules.
  scoring: (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "lead-scoring"] as const,
};

/**
 * One numbered page with the visible total. The previous page stays on screen while the next one loads. `viewId` is
 * an unchanged saved view, which the server applies.
 */
export function useLeadPage(workspaceId: string, filters: LeadFilters, viewId?: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.page(identity.id, workspaceId, filters, viewId),
    queryFn: ({ signal }) => leadsApi.list(workspaceId, fetchFilters(filters), signal, viewId),
    placeholderData: keepPreviousData,
  });
}

export function useLead(workspaceId: string, leadId: string, enabled = true) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.one(identity.id, workspaceId, leadId),
    queryFn: ({ signal }) => leadsApi.get(workspaceId, leadId, signal),
    enabled,
  });
}

/**
 * Every lead command. Never optimistic: after the server answers, the lead and the lists are refetched; a success
 * writes the returned lead straight into its detail entry.
 */
export function useLeadCommand<I>(workspaceId: string, run: (input: I) => Promise<Lead | undefined>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (lead) => {
      if (lead) client.setQueryData(keys.one(identity.id, workspaceId, lead.id), lead);
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.all(identity.id, workspaceId) }),
  });
}

/** How often the rescoring's progress is read while it runs. */
const PROGRESS_MS = 3000;

/** The scoring rules in use and any saved since. While leads are being rescored it follows the progress, then reloads the leads. */
export function useScoring(workspaceId: string, enabled = true) {
  const { identity } = useSession();
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [...keys.scoring(identity.id, workspaceId), "state"],
    queryFn: ({ signal }) => scoringApi.get(workspaceId, signal),
    refetchInterval: ({ state }) => (state.data?.models.some((model) => model.rescoring?.done === false) ? PROGRESS_MS : false),
    enabled,
  });
  const running = query.data?.models.some((model) => model.rescoring?.done === false) ?? false;
  const wasRunning = useRef(false);
  useEffect(() => {
    if (wasRunning.current && !running) void client.invalidateQueries({ queryKey: keys.all(identity.id, workspaceId) });
    wasRunning.current = running;
  }, [running, client, identity.id, workspaceId]);
  return query;
}

/** Every version of the rules, newest first. */
export function useScoringVersions(workspaceId: string) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...keys.scoring(identity.id, workspaceId), "versions"],
    queryFn: ({ pageParam, signal }) => scoringApi.versions(workspaceId, pageParam, signal),
    initialPageParam: undefined as number | undefined,
    getNextPageParam: (page) => page.nextBefore ?? undefined,
  });
}

/** A change to the rules. It also changes the score fields that lists filter by, and in time every lead. */
export function useScoringCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: keys.scoring(identity.id, workspaceId) }),
        client.invalidateQueries({ queryKey: ["identity", identity.id, "workspace", workspaceId, "fields", "leads"] }),
        client.invalidateQueries({ queryKey: keys.all(identity.id, workspaceId) }),
      ]),
  });
}
