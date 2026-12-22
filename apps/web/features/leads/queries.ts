"use client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { leadsApi, type Lead, type LeadFilters } from "./api";
import { fetchFilters } from "./filters";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them.
const keys = {
  all: (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "leads"] as const,
  // Shown columns change no answer, so they are not part of the key.
  page: (userId: string, workspaceId: string, { columns: _columns, ...filters }: LeadFilters, viewId: string | undefined) =>
    ["identity", userId, "workspace", workspaceId, "leads", "list", filters, viewId ?? null] as const,
  one: (userId: string, workspaceId: string, leadId: string) =>
    ["identity", userId, "workspace", workspaceId, "leads", "one", leadId] as const,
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

export function useLead(workspaceId: string, leadId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.one(identity.id, workspaceId, leadId),
    queryFn: ({ signal }) => leadsApi.get(workspaceId, leadId, signal),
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
