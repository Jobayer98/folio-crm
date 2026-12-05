"use client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { tenancyApi, type Schema, type Workspace } from "./api";
import { useSession } from "./session";

// Query keys always start with the identity, and workspace data also carries the workspace ID, so switching
// workspace or identity can cancel and drop exactly the right entries (ui-ux §12 API integration).
export const keys = {
  workspaces: (userId: string) => ["identity", userId, "workspaces"] as const,
  workspace: (userId: string, id: string) => ["identity", userId, "workspace", id] as const,
  settings: (userId: string, id: string) => ["identity", userId, "workspace", id, "settings"] as const,
  membership: (userId: string, id: string) => ["identity", userId, "workspace", id, "membership"] as const,
};

export function useWorkspaces() {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.workspaces(identity.id),
    queryFn: ({ signal }) => tenancyApi.listWorkspaces(signal),
  });
}

export function useWorkspaceSettings(id: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.settings(identity.id, id),
    queryFn: ({ signal }) => tenancyApi.getWorkspace(id, signal),
  });
}

export function useMembership(id: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: keys.membership(identity.id, id),
    queryFn: ({ signal }) => tenancyApi.getMyMembership(id, signal),
  });
}

export function useCreateWorkspace() {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ input, key }: { input: Schema["CreateWorkspaceInput"]; key: string }) =>
      tenancyApi.createWorkspace(input, key),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: keys.workspaces(identity.id) });
    },
  });
}

export function useUpdateWorkspace(id: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: Schema["UpdateWorkspaceInput"]) => tenancyApi.updateWorkspace(id, input),
    onSuccess: async (workspace: Workspace) => {
      client.setQueryData(keys.settings(identity.id, id), workspace);
      await client.invalidateQueries({ queryKey: keys.workspaces(identity.id) });
    },
  });
}
