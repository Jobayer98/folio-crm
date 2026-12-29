import { request, type Schema } from "../tenancy/public";

export type Announcement = Schema["Announcement"];

const base = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/me/announcements`;
export const announcementsApi = {
  list: (workspaceId: string, signal?: AbortSignal) => request<Schema["AnnouncementListResponse"]>(base(workspaceId), { signal }).then((r) => r.data),
  dismiss: (workspaceId: string, id: string) => request<Schema["AnnouncementListResponse"]>(`${base(workspaceId)}/${id}/dismiss`, { method: "POST" }).then((r) => r.data),
};
