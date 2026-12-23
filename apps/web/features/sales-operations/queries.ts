"use client";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { productsApi, type ProductFilters } from "./api";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them.
const productsKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "products"] as const;

/** One numbered page with the total. The previous page stays on screen while the next one loads. */
export function useProductPage(workspaceId: string, filters: ProductFilters) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...productsKey(identity.id, workspaceId), "list", filters],
    queryFn: ({ signal }) => productsApi.list(workspaceId, filters, signal),
    placeholderData: keepPreviousData,
  });
}

/** Every product command. Once the server answers, also with a refusal, the list is read again. */
export function useProductCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => client.invalidateQueries({ queryKey: productsKey(identity.id, workspaceId) }),
  });
}
