"use client";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { isRecordId } from "../../lib/record-id";
import { ApiFailure, useSession } from "../tenancy/public";
import { integrationsApi } from "./api";

const key = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "integrations"] as const;

/** The providers this server offers, with the workspace's counts. Asked again on every visit: health changes on its own. */
export function useProviders(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "providers"],
    queryFn: ({ signal }) => integrationsApi.providers(workspaceId, signal).then((body) => body.data),
    enabled,
    refetchOnMount: "always",
  });
}

export function useConnections(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...key(identity.id, workspaceId), "connections"],
    queryFn: ({ pageParam, signal }) => integrationsApi.connections(workspaceId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled,
    refetchOnMount: "always",
  });
}

export function useConnection(workspaceId: string, connectionId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "connection", connectionId],
    queryFn: ({ signal }) => integrationsApi.connection(workspaceId, connectionId, signal).then((body) => body.data),
    enabled: enabled && isRecordId(connectionId),
    refetchOnMount: "always",
    retry: (count, error) => count < 2 && !(error instanceof ApiFailure && error.status === 404),
  });
}
