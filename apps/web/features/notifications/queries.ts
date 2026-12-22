"use client";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSession, useSignal } from "../tenancy/public";
import { type NotificationKind, type NotificationPreference, notificationsApi } from "./api";

const scope = (identity: string, workspaceId: string) => ["identity", identity, "workspace", workspaceId, "notifications"] as const;
/** The polling fallback when the live stream is closed (BR-NTF-007): a new notification shows within a minute. */
const POLL_MS = 60_000;
/** How many the bell's panel shows. */
export const PANEL_SIZE = 10;

/** Refetches every notification query of the workspace when the server signals a change. */
function useNotificationSignal(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  useSignal(
    "notifications",
    () =>
      void client.invalidateQueries({
        queryKey: scope(identity.id, workspaceId),
      }),
  );
}

/** The newest notifications and the unread count, for the bell: live through signals, polled as a fallback. */
export function useNotificationFeed(workspaceId: string) {
  const { identity } = useSession();
  useNotificationSignal(workspaceId);
  return useQuery({
    queryKey: [...scope(identity.id, workspaceId), "feed"],
    queryFn: ({ signal }) => notificationsApi.list(workspaceId, { unreadOnly: false, cursor: null, limit: PANEL_SIZE }, signal),
    refetchInterval: POLL_MS,
  });
}

/** Every notification, or the unread ones, newest first, in pages of 25. */
export function useNotifications(workspaceId: string, unreadOnly: boolean) {
  const { identity } = useSession();
  useNotificationSignal(workspaceId);
  return useInfiniteQuery({
    queryKey: [...scope(identity.id, workspaceId), "list", unreadOnly],
    queryFn: ({ pageParam, signal }) => notificationsApi.list(workspaceId, { unreadOnly, cursor: pageParam, limit: 25 }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextCursor,
    refetchInterval: POLL_MS,
  });
}

/** Marks some or all as read, then refetches what shows them. */
export function useMarkRead(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { ids: string[] } | { all: true }) => notificationsApi.markRead(workspaceId, body),
    onSettled: () => client.invalidateQueries({ queryKey: scope(identity.id, workspaceId) }),
  });
}

const preferencesKey = (identity: string, workspaceId: string) => [...scope(identity, workspaceId), "preferences"] as const;

export function useNotificationPreferences(workspaceId: string) {
  const { identity } = useSession();
  return useQuery({
    queryKey: preferencesKey(identity.id, workspaceId),
    queryFn: ({ signal }) => notificationsApi.preferences(workspaceId, signal),
  });
}

/** Turns one kind on or off; the switch shows the new state at once and returns to the old one if the save fails. */
export function useUpdatePreference(workspaceId: string) {
  const { identity } = useSession();
  const client = useQueryClient();
  const key = preferencesKey(identity.id, workspaceId);
  return useMutation({
    mutationFn: (change: { kind: NotificationKind; enabled: boolean }) => notificationsApi.updatePreferences(workspaceId, [change]),
    onMutate: async (change) => {
      await client.cancelQueries({ queryKey: key });
      const before = client.getQueryData<NotificationPreference[]>(key);
      client.setQueryData<NotificationPreference[]>(key, (list) =>
        list?.map((item) => (item.kind === change.kind ? { ...item, enabled: change.enabled } : item)),
      );
      return { before };
    },
    onError: (_error, _change, context) => client.setQueryData(key, context?.before),
    onSuccess: (list) => client.setQueryData(key, list),
  });
}
