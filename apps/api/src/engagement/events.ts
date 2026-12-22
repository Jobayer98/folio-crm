import { outbox, type EventActor, type Transaction } from "../platform/public.js";
import type { RecordTarget } from "./targets.js";

/** EVT-engagement.task-assigned.v1: a task got an assignee other than the one it had. */
export const taskAssignedEvent = { type: "engagement.task-assigned", version: 1 } as const;
export interface TaskAssignedPayloadV1 {
  taskId: string;
  assigneeMembershipId: string;
  /** The bulk reassignment that moved it, so its notifications collapse (BR-NTF-002). */
  jobId: string | null;
}

/** Adds the event in the caller's unit of work; nothing when the task has no assignee now or kept its assignee. */
export async function taskAssigned(tx: Transaction, { taskId, from, to, jobId, ...actor }: { taskId: string; from: string | null; to: string | null; jobId?: string | null } & EventActor) {
  if (!to || to === from) return;
  const payload: TaskAssignedPayloadV1 = { taskId, assigneeMembershipId: to, jobId: jobId ?? null };
  await outbox.add(tx, { ...taskAssignedEvent, payload: { ...payload }, ...actor });
}

/** EVT-engagement.task-completed.v1, with the record the task is about. */
export const taskCompletedEvent = { type: "engagement.task-completed", version: 1 } as const;
export interface TaskCompletedPayloadV1 {
  taskId: string;
  targetType: RecordTarget["type"];
  targetId: string;
}
export async function taskCompleted(tx: Transaction, payload: TaskCompletedPayloadV1, actor: EventActor) {
  await outbox.add(tx, { ...taskCompletedEvent, payload: { ...payload }, ...actor });
}
