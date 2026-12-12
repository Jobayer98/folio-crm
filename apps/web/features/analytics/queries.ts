"use client";
import type { FilterableEntity } from "@folio/contracts/analytics";
import { useQuery } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { fieldsApi } from "./api";

/** The fields an entity can be filtered by. They only change with a release, so they are loaded once. */
export function useFields(workspaceId: string, entity: FilterableEntity, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: ["identity", identity.id, "workspace", workspaceId, "fields", entity],
    queryFn: ({ signal }) => fieldsApi(workspaceId, entity, signal),
    staleTime: Number.POSITIVE_INFINITY,
    enabled,
  });
}
