import type { ActivityTargetType } from "@folio/contracts/engagement";
import { request, type Schema } from "../tenancy/public";

export type Activity = Schema["Activity"];
export type ActivityType = Activity["type"];
/** An activity as a timeline shows it, with the "From lead" marker. */
export type TimelineActivity = Schema["TimelineActivity"];
export type TimelinePage = Schema["TimelineResponse"];
export type LogActivityBody = Schema["LogActivityInput"];
export type UpdateActivityBody = Omit<Schema["UpdateActivityInput"], "expectedVersion">;
/** The record whose activities are shown and logged. */
export interface ActivityTarget {
  type: ActivityTargetType;
  id: string;
}

const activities = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/activities`;

/** Activities through the shared workspace transport: CSRF, session restore, standard errors. */
export const activitiesApi = {
  timeline: (workspaceId: string, target: ActivityTarget, cursor: string | null, signal?: AbortSignal) => {
    const params = new URLSearchParams({ targetType: target.type, targetId: target.id });
    if (cursor) params.set("cursor", cursor);
    return request<TimelinePage>(`/api/v1/workspaces/${workspaceId}/timeline?${params}`, { signal });
  },
  log: (workspaceId: string, body: LogActivityBody) =>
    request<Schema["ActivityResponse"]>(activities(workspaceId), { method: "POST", body }).then((r) => r.data),
  update: (workspaceId: string, activity: Activity, changes: UpdateActivityBody) =>
    request<Schema["ActivityResponse"]>(`${activities(workspaceId)}/${activity.id}`, {
      method: "PATCH",
      body: { expectedVersion: activity.version, ...changes },
    }).then((r) => r.data),
  archive: (workspaceId: string, activity: Activity) =>
    request<void>(`${activities(workspaceId)}/${activity.id}?expectedVersion=${activity.version}`, { method: "DELETE" }),
};
