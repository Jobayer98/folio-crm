import { outbox, type Transaction } from "../platform/public.js";

/** EVT-engagement.task-assigned.v1: a task got an assignee other than the one it had. */
export const taskAssignedEvent = { type: "engagement.task-assigned", version: 1 } as const;
export interface TaskAssignedPayloadV1 {
  taskId: string;
  assigneeMembershipId: string;
  /** The bulk reassignment that moved it, so its notifications collapse (BR-NTF-002). */
  jobId: string | null;
}

/** Adds the event in the caller's unit of work; nothing when the task has no assignee now or kept its assignee. */
export async function taskAssigned(tx: Transaction, input: { taskId: string; from: string | null; to: string | null; jobId?: string | null; actorMembershipId: string | null }) {
  if (!input.to || input.to === input.from) return;
  const payload: TaskAssignedPayloadV1 = { taskId: input.taskId, assigneeMembershipId: input.to, jobId: input.jobId ?? null };
  await outbox.add(tx, { ...taskAssignedEvent, payload: { ...payload }, actorMembershipId: input.actorMembershipId });
}
