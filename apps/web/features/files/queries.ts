"use client";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useSession } from "../tenancy/public";
import { filesApi, type RecordRef } from "./api";

// Keys start with the identity and the workspace, like Tenancy's, so a workspace or identity change drops them.
const filesKey = (userId: string, workspaceId: string) => ["identity", userId, "workspace", workspaceId, "files"] as const;

/** How often a list is read again while one of its files is being checked. */
const CHECKING_MS = 3000;

/** A record's files, newest first. While one is being checked the list keeps itself up to date. */
export function useRecordFiles(workspaceId: string, record: RecordRef) {
  const { identity } = useSession();
  return useInfiniteQuery({
    queryKey: [...filesKey(identity.id, workspaceId), "record", record.type, record.id],
    queryFn: ({ pageParam, signal }) => filesApi.list(workspaceId, record, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: ({ state }) => (state.data?.pages.some((page) => page.data.some((file) => file.scanStatus === "PENDING")) ? CHECKING_MS : false),
  });
}

/** Reads the workspace's lists of files, and its storage, again. */
export function useRefreshFiles(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useCallback(() => client.invalidateQueries({ queryKey: filesKey(identity.id, workspaceId) }), [client, identity.id, workspaceId]);
}

/** Every command on a file. Once the server answers, also with a refusal, the lists are read again. */
export function useFileCommand<I, O>(workspaceId: string, run: (input: I) => Promise<O>) {
  const refresh = useRefreshFiles(workspaceId);
  return useMutation({ mutationFn: run, onSettled: refresh });
}

export function useStorageUsage(workspaceId: string, enabled: boolean) {
  const { identity } = useSession();
  return useQuery({
    queryKey: [...filesKey(identity.id, workspaceId), "usage"],
    queryFn: ({ signal }) => filesApi.usage(workspaceId, signal),
    enabled,
  });
}
