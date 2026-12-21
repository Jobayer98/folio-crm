"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { acquisitionApi } from "./api";

const key = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "acquisition"] as const;

/**
 * The connection's live source with its mapping, or null when it has none. Archived sources are history: a connection
 * has at most one other (BR-ACQ-002), and a new one may follow an archived one.
 */
export function useConnectionSource(workspaceId: string, connectionId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...key(identity.id, workspaceId), "connection", connectionId],
    queryFn: async ({ signal }) => {
      const list = await acquisitionApi.sources(workspaceId, connectionId, signal);
      const live = list.data.find((source) => source.status !== "ARCHIVED");
      return live ? acquisitionApi.source(workspaceId, live.id, signal) : null;
    },
    enabled,
    refetchOnMount: "always",
  });
}

/** A change to lead capture; the workspace's capture views are asked again once it settles. */
export function useCaptureCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({ mutationFn: run, onSettled: () => client.invalidateQueries({ queryKey: key(identity.id, workspaceId) }) });
}
