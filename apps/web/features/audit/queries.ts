"use client";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { auditApi, type AuditFilter } from "./api";

/** The audit log, newest first, 25 at a time. Opening the page always asks again: the log grows with every change. */
export function useAuditEntries(workspaceId: string, filter: AuditFilter) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: ["identity", identity.id, "workspace", workspaceId, "audit", filter],
    queryFn: ({ pageParam, signal }) => auditApi.list(workspaceId, filter, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    placeholderData: keepPreviousData,
    refetchOnMount: "always",
  });
}
