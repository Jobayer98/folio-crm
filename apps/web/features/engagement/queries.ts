"use client";
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useSession } from "../tenancy/public";
import { activitiesApi, type ActivityTarget } from "./api";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them.
const scope = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId] as const;
const keys = {
  timelines: (userId: string, workspaceId: string) => [...scope(userId, workspaceId), "timeline"] as const,
  timeline: (userId: string, workspaceId: string, target: ActivityTarget) =>
    [...scope(userId, workspaceId), "timeline", target.type, target.id] as const,
};

/** A record's activities, newest first, 25 at a time. */
export function useTimeline(workspaceId: string, target: ActivityTarget) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: keys.timeline(identity.id, workspaceId, target),
    queryFn: ({ pageParam, signal }) => activitiesApi.timeline(workspaceId, target, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
  });
}

/** Every activity command. Never optimistic: success or failure, every timeline is refetched. */
export function useActivityCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSettled: () => client.invalidateQueries({ queryKey: keys.timelines(identity.id, workspaceId) }),
  });
}
