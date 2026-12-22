import { request, type Schema } from "../tenancy/public";

export type NotificationItem = Schema["NotificationItem"];
export type NotificationKind = NotificationItem["kind"];
export type NotificationPreference = Schema["NotificationPreference"];
export type NotificationPage = Schema["NotificationListResponse"];

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/me`;

export const notificationsApi = {
  list: (workspaceId: string, { unreadOnly, cursor, limit }: { unreadOnly: boolean; cursor: string | null; limit: number }, signal?: AbortSignal) => {
    const query = new URLSearchParams({ limit: String(limit) });
    if (unreadOnly) query.set("unreadOnly", "true");
    if (cursor) query.set("cursor", cursor);
    return request<NotificationPage>(`${base(workspaceId)}/notifications?${query}`, { signal });
  },
  markRead: (workspaceId: string, body: { ids: string[] } | { all: true }) =>
    request<Schema["UnreadCountResponse"]>(`${base(workspaceId)}/notifications/read`, { method: "POST", body }).then((r) => r.data),
  preferences: (workspaceId: string, signal?: AbortSignal) =>
    request<Schema["NotificationPreferencesResponse"]>(`${base(workspaceId)}/notification-preferences`, { signal }).then((r) => r.data),
  updatePreferences: (workspaceId: string, preferences: { kind: NotificationKind; enabled: boolean }[]) =>
    request<Schema["NotificationPreferencesResponse"]>(`${base(workspaceId)}/notification-preferences`, {
      method: "PUT",
      body: { preferences },
    }).then((r) => r.data),
};
