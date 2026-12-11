import type { ActivityTargetType, TaskPriority, TaskStatus } from "@folio/contracts/engagement";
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

export type Task = Schema["Task"];
export type TaskPage = Schema["TaskListResponse"];
export type CreateTaskBody = Schema["CreateTaskInput"];
export type UpdateTaskBody = Omit<Schema["UpdateTaskInput"], "expectedVersion">;
export type TaskTransition = "complete" | "cancel" | "reopen";

/** Which tasks a list shows: the member's own (My Tasks) or one record's (its Tasks panel). */
export type TaskFilter =
  | { assignee: "me"; status?: TaskStatus | undefined; priority?: TaskPriority | undefined }
  | { target: ActivityTarget; status?: TaskStatus | undefined };

const tasks = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/tasks`;

/** Tasks through the shared workspace transport: CSRF, session restore, standard errors. */
export const tasksApi = {
  list: (workspaceId: string, filter: TaskFilter, cursor: string | null, signal?: AbortSignal) => {
    const params = new URLSearchParams({ limit: "100" });
    if ("assignee" in filter) {
      params.set("assignee", filter.assignee);
      if (filter.priority) params.set("priority", filter.priority);
    } else {
      params.set("targetType", filter.target.type);
      params.set("targetId", filter.target.id);
    }
    if (filter.status) params.set("status", filter.status);
    if (cursor) params.set("cursor", cursor);
    return request<TaskPage>(`${tasks(workspaceId)}?${params}`, { signal });
  },
  create: (workspaceId: string, body: CreateTaskBody) =>
    request<Schema["TaskResponse"]>(tasks(workspaceId), { method: "POST", body }).then((r) => r.data),
  update: (workspaceId: string, task: Task, changes: UpdateTaskBody) =>
    request<Schema["TaskResponse"]>(`${tasks(workspaceId)}/${task.id}`, {
      method: "PATCH",
      body: { expectedVersion: task.version, ...changes },
    }).then((r) => r.data),
  transition: (workspaceId: string, task: Task, kind: TaskTransition) =>
    request<Schema["TaskResponse"]>(`${tasks(workspaceId)}/${task.id}/${kind}`, {
      method: "POST",
      body: { expectedVersion: task.version },
    }).then((r) => r.data),
};
