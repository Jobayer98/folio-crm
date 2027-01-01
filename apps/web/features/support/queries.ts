"use client";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { type AccessStep, type NewSupportRequest, type SupportRequest, accessApi, supportApi } from "./api";

const scope = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "support-requests"] as const;
/** An answer shows within a minute on a page that stays open. */
const POLL_MS = 60_000;

export function useSupportRequests(workspaceId: string) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...scope(identity.id, workspaceId), "list"],
    queryFn: ({ pageParam, signal }) => supportApi.list(workspaceId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: POLL_MS,
  });
}
const oneKey = (identity: string, workspaceId: string, id: string) => [...scope(identity, workspaceId), "one", id] as const;
export function useSupportRequest(workspaceId: string, id: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({ queryKey: oneKey(identity.id, workspaceId, id), queryFn: ({ signal }) => supportApi.get(workspaceId, id, signal), enabled, refetchInterval: POLL_MS });
}

/** A change answers with the request as it is now, which the page shows at once; the list is read again. */
function useRequestChange<Input>(workspaceId: string, change: (input: Input) => Promise<SupportRequest>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: change,
    onSuccess: async (saved) => {
      const queryKey = oneKey(identity.id, workspaceId, saved.id);
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, saved);
      void client.invalidateQueries({ queryKey: [...scope(identity.id, workspaceId), "list"] });
    },
  });
}
export const useCreateRequest = (workspaceId: string) => useRequestChange(workspaceId, (body: NewSupportRequest) => supportApi.create(workspaceId, body));
export const useAnswerRequest = (workspaceId: string, id: string) => useRequestChange(workspaceId, (message: string) => supportApi.reply(workspaceId, id, message));
export const useSolveRequest = (workspaceId: string, id: string) => useRequestChange(workspaceId, () => supportApi.solve(workspaceId, id));

const accessKey = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "support-access"] as const;
/** Folio's access to the workspace. Owners only, so `enabled` says whether the reader is one. */
export function useSupportAccess(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: accessKey(identity.id, workspaceId),
    queryFn: ({ pageParam, signal }) => accessApi.list(workspaceId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    enabled,
    refetchInterval: POLL_MS,
  });
}
/** Also a step that came too late reads the list again: somebody else was first, and the page shows what they did. */
export function useDecideAccess(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, step, note }: { id: string; step: AccessStep; note?: string | undefined }) => accessApi.decide(workspaceId, id, step, note),
    onSettled: () => client.invalidateQueries({ queryKey: accessKey(identity.id, workspaceId) }),
  });
}
