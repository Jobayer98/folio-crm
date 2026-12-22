"use client";
import type { FilterableEntity } from "@folio/contracts/analytics";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { fieldsApi } from "./api";

/**
 * The fields an entity can be filtered by, loaded once for the lists. `fresh` loads them again when the view opens, for
 * a view that must know the workspace's latest fields.
 */
export function useFields(workspaceId: string, entity: FilterableEntity, enabled: boolean, fresh = false) {
  const { identity } = useSession();
  return useQuery({
    queryKey: ["identity", identity.id, "workspace", workspaceId, "fields", entity],
    queryFn: ({ signal }) => fieldsApi(workspaceId, entity, signal),
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnMount: fresh ? "always" : true,
    enabled,
  });
}
