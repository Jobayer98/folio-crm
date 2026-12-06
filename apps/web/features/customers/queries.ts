"use client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { companiesApi, type Company, type CompanyFilters } from "./api";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them
// (AppShell removes every ["identity", id, "workspace", other, ...] entry).
const keys = {
  all: (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "companies"] as const,
  page: (userId: string, workspaceId: string, filters: CompanyFilters) =>
    ["identity", userId, "workspace", workspaceId, "companies", "list", filters] as const,
  one: (userId: string, workspaceId: string, companyId: string) =>
    ["identity", userId, "workspace", workspaceId, "companies", "one", companyId] as const,
};

/** One numbered page with the visible total (D57). The previous page stays on screen while the next one loads. */
export function useCompanyPage(workspaceId: string, filters: CompanyFilters) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.page(identity.id, workspaceId, filters),
    queryFn: ({ signal }) => companiesApi.list(workspaceId, filters, signal),
    placeholderData: keepPreviousData,
  });
}

export function useCompany(workspaceId: string, companyId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.one(identity.id, workspaceId, companyId),
    queryFn: ({ signal }) => companiesApi.get(workspaceId, companyId, signal),
  });
}

/**
 * Every company command. After the server answers, the company and the lists are refetched, so screens always show
 * server state (ui-ux §12); a success writes the returned company straight into its detail entry.
 */
export function useCompanyCommand<I>(workspaceId: string, run: (input: I) => Promise<Company | undefined>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (company) => {
      if (company) client.setQueryData(keys.one(identity.id, workspaceId, company.id), company);
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.all(identity.id, workspaceId) }),
  });
}
