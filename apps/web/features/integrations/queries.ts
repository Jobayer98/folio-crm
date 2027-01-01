"use client";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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

export function useApiKeys(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...key(identity.id, workspaceId), "api-keys"],
    queryFn: ({ pageParam, signal }) => integrationsApi.apiKeys(workspaceId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled,
    refetchOnMount: "always",
  });
}

/** The workspace's outbound webhooks, all of them, with the limit and the events this server sends. */
export function useWebhooks(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "webhooks"],
    queryFn: ({ signal }) => integrationsApi.webhooks(workspaceId, signal),
    enabled,
    refetchOnMount: "always",
  });
}

/** One webhook's attempts, newest first, for one status filter ("" for all). */
export function useWebhookAttempts(workspaceId: string, webhookId: string, status: string) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...key(identity.id, workspaceId), "webhooks", webhookId, "attempts", status],
    queryFn: ({ pageParam, signal }) => integrationsApi.attempts(workspaceId, webhookId, status, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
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

/** A connection's deliveries, newest first, for one status filter ("" for all). */
export function useDeliveries(workspaceId: string, connectionId: string, status: string, enabled: boolean) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...key(identity.id, workspaceId), "connection", connectionId, "deliveries", status],
    queryFn: ({ pageParam, signal }) => integrationsApi.deliveries(workspaceId, connectionId, status, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled: enabled && isRecordId(connectionId),
    refetchOnMount: "always",
  });
}

/** A change to the workspace's integrations; every integrations view is asked again once it settles. */
export function useIntegrationsCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({ mutationFn: run, onSettled: () => client.invalidateQueries({ queryKey: key(identity.id, workspaceId) }) });
}
