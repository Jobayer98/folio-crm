"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { pipelinesApi, type Pipeline } from "./api";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them.
const keys = {
  all: (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "pipelines"] as const,
  list: (userId: string, workspaceId: string, includeArchived: boolean) =>
    ["identity", userId, "workspace", workspaceId, "pipelines", { includeArchived }] as const,
};

/** The workspace's pipelines with their stages; archived ones only when asked for (settings). */
export function usePipelines(workspaceId: string, includeArchived = false) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.list(identity.id, workspaceId, includeArchived),
    queryFn: ({ signal }) => pipelinesApi.list(workspaceId, includeArchived, signal),
  });
}

const isPipeline = (value: unknown): value is Pipeline =>
  typeof value === "object" && value !== null && "stages" in value && "version" in value;

/**
 * Every pipeline or stage command. Never optimistic (ui-ux interaction rules). A returned pipeline replaces its cached
 * copy at once, so the next command sends the new version even before the refetch lands (a quick second move is not a
 * false conflict); then, success or failure, the pipelines are refetched, so a real conflict shows the latest stages.
 */
export function usePipelineCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (result) => {
      if (!isPipeline(result)) return;
      client.setQueriesData<Pipeline[]>({ queryKey: keys.all(identity.id, workspaceId) }, (list) =>
        list?.map((pipeline) => (pipeline.id === result.id ? result : pipeline)),
      );
    },
    onSettled: () => client.invalidateQueries({ queryKey: keys.all(identity.id, workspaceId) }),
  });
}
