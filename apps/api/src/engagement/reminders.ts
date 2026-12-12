import { remindAtProblem, type ReminderCancelReason, type ReminderStatus } from "@folio/contracts/engagement";
import { reminders } from "@folio/database/schema/engagement";
import { and, eq, inArray, sql } from "drizzle-orm";
import { append, type AuditActor } from "../audit/public.js";
import { apiError, type Transaction } from "../platform/public.js";

/** How many reminders a task is returned with: every Scheduled one, then the most recent others. */
const SHOWN = 20;

/** A reminder as the API returns it, inside its task. */
export interface ReminderView {
  id: string;
  remindAt: string;
  status: ReminderStatus;
  cancelReason: ReminderCancelReason | null;
  sentAt: string | null;
}

/** BR-ENG-017's time limits against the server's clock; `field` names the input in the 400. */
export function assertRemindAt(remindAt: string, field: "remindAt" | "reminders") {
  const problem = remindAtProblem(new Date(remindAt), new Date());
  if (problem) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { [field]: problem });
}

/** The tasks' reminders by task ID, soonest first; tasks without any are absent. */
export async function remindersOf(tx: Transaction, workspaceId: string, taskIds: readonly string[]) {
  const found = new Map<string, ReminderView[]>();
  if (taskIds.length === 0) return found;
  const ranked = tx
    .select({
      id: reminders.id,
      taskId: reminders.taskId,
      remindAt: reminders.remindAt,
      status: reminders.status,
      cancelReason: reminders.cancelReason,
      sentAt: reminders.sentAt,
      place: sql<number>`row_number() over (
        partition by ${reminders.taskId} order by ${reminders.status} = 'SCHEDULED' desc, ${reminders.remindAt} desc, ${reminders.id}
      )`.as("place"),
    })
    .from(reminders)
    .where(and(eq(reminders.workspaceId, workspaceId), inArray(reminders.taskId, [...taskIds])))
    .as("ranked");
  const rows = await tx.select().from(ranked).where(sql`${ranked.place} <= ${SHOWN}`).orderBy(ranked.remindAt, ranked.id);
  for (const row of rows) {
    const list = found.get(row.taskId) ?? [];
    list.push({
      id: row.id,
      remindAt: row.remindAt.toISOString(),
      status: row.status,
      cancelReason: row.cancelReason,
      sentAt: row.sentAt ? row.sentAt.toISOString() : null,
    });
    found.set(row.taskId, list);
  }
  return found;
}

/** Saves one Scheduled reminder with its audit entry. The caller holds the task's row lock and checked the limits. */
export async function scheduleReminder(tx: Transaction, actor: AuditActor, taskId: string, remindAt: string) {
  const [created] = await tx
    .insert(reminders)
    .values({ workspaceId: actor.workspaceId, taskId, remindAt: new Date(remindAt) })
    .returning({ id: reminders.id, workspaceId: reminders.workspaceId, generation: reminders.generation, remindAt: reminders.remindAt });
  if (!created) throw new Error("Insert returned no row.");
  await append(tx, actor, {
    action: "reminder.scheduled",
    entityType: "reminder",
    entityId: created.id,
    changes: { taskId, remindAt: created.remindAt.toISOString() },
  });
  return created;
}

/**
 * Cancels the task's Scheduled reminders, or only `reminderId`, each with its own audit entry; returns how many. The
 * caller holds the task's row lock. Sent, failed and already cancelled reminders keep their state.
 */
export async function cancelScheduled(
  tx: Transaction,
  actor: AuditActor,
  taskId: string,
  reason: ReminderCancelReason,
  reminderId?: string,
): Promise<number> {
  const cancelled = await tx
    .update(reminders)
    .set({ status: "CANCELLED", cancelReason: reason, updatedAt: sql`statement_timestamp()` })
    .where(
      and(
        eq(reminders.workspaceId, actor.workspaceId),
        eq(reminders.taskId, taskId),
        eq(reminders.status, "SCHEDULED"),
        reminderId ? eq(reminders.id, reminderId) : undefined,
      ),
    )
    .returning({ id: reminders.id });
  for (const { id } of cancelled) {
    await append(tx, actor, { action: "reminder.cancelled", entityType: "reminder", entityId: id, changes: { taskId, reason } });
  }
  return cancelled.length;
}
