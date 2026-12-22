import type { ActivityTargetType, TaskPriority, TaskStatus } from "@folio/contracts/engagement";
import { request, type Schema } from "../tenancy/public";

export type Activity = Schema["Activity"];
export type ActivityType = Activity["type"];
/** An activity as a timeline shows it, with the "From lead" marker. */
export type TimelineActivity = Schema["TimelineActivity"];
export type TimelineEmail = Schema["TimelineEmail"];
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
export type Reminder = Task["reminders"][number];
export type TaskTransition = "complete" | "cancel" | "reopen";

/** Which tasks a list shows: the member's own (My Tasks), those nobody has, or one record's (its Tasks panel). */
export type TaskFilter =
  | { assignee: "me"; status?: TaskStatus | undefined; priority?: TaskPriority | undefined }
  | { unassigned: true; status?: TaskStatus | undefined }
  | { target: ActivityTarget; status?: TaskStatus | undefined };

const tasks = (workspaceId: string) => `/api/v1/workspaces/${workspaceId}/tasks`;

/** Tasks through the shared workspace transport: CSRF, session restore, standard errors. */
export const tasksApi = {
  list: (workspaceId: string, filter: TaskFilter, cursor: string | null, signal?: AbortSignal) => {
    const params = new URLSearchParams({ limit: "100" });
    if ("assignee" in filter) {
      params.set("assignee", filter.assignee);
      if (filter.priority) params.set("priority", filter.priority);
    } else if ("unassigned" in filter) {
      params.set("unassigned", "true");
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
  addReminder: (workspaceId: string, task: Task, remindAt: string) =>
    request<Schema["TaskResponse"]>(`${tasks(workspaceId)}/${task.id}/reminders`, {
      method: "POST",
      body: { expectedVersion: task.version, remindAt },
    }).then((r) => r.data),
  rescheduleReminder: (workspaceId: string, task: Task, reminderId: string, remindAt: string) =>
    request<Schema["TaskResponse"]>(`${tasks(workspaceId)}/${task.id}/reminders/${reminderId}`, {
      method: "PATCH",
      body: { expectedVersion: task.version, remindAt },
    }).then((r) => r.data),
  cancelReminder: (workspaceId: string, task: Task, reminderId: string) =>
    request<Schema["TaskResponse"]>(`${tasks(workspaceId)}/${task.id}/reminders/${reminderId}?expectedVersion=${task.version}`, {
      method: "DELETE",
    }).then((r) => r.data),
};

/** What an edit changes: task fields, and reminders to cancel, move and add. */
export interface TaskEdit {
  fields: UpdateTaskBody;
  cancel: string[];
  move: Array<{ id: string; remindAt: string }>;
  add: string[];
}

/** Thrown when part of an edit was saved before `cause` stopped the rest. */
export class PartlySaved extends Error {
  constructor(readonly failure: unknown) {
    super("Some of your changes were saved.");
  }
}

/**
 * Saves an edit: the fields first, then each reminder change, every step from the version the last one returned.
 * Cancelling before adding keeps within the limit of five. A failure after the first step is a `PartlySaved`.
 */
export async function saveTaskEdit(workspaceId: string, task: Task, edit: TaskEdit): Promise<Task> {
  const steps: Array<(current: Task) => Promise<Task>> = [
    ...(Object.keys(edit.fields).length > 0 ? [(current: Task) => tasksApi.update(workspaceId, current, edit.fields)] : []),
    ...edit.cancel.map((id) => (current: Task) => tasksApi.cancelReminder(workspaceId, current, id)),
    ...edit.move.map(({ id, remindAt }) => (current: Task) => tasksApi.rescheduleReminder(workspaceId, current, id, remindAt)),
    ...edit.add.map((remindAt) => (current: Task) => tasksApi.addReminder(workspaceId, current, remindAt)),
  ];
  let current = task;
  for (const step of steps) {
    try {
      current = await step(current);
    } catch (error) {
      throw current === task ? error : new PartlySaved(error);
    }
  }
  return current;
}
