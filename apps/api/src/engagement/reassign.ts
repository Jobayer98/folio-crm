import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { tasks } from "@folio/database/schema/engagement";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";
import { append, type AuditActor } from "../audit/public.js";
import { taskAssigned } from "./events.js";
import { Participants, apiError, type Transaction } from "../platform/public.js";
import { ReassignParticipants, can, memberActor, memberScope, type ActorContext } from "../tenancy/public.js";
import { cancelScheduled } from "./reminders.js";
import { describeTargets, targetOf } from "./targets.js";

/**
 * Registers open tasks with bulk reassignment (Tenancy BR-TEN-031 to BR-TEN-033), through BR-ENG-013: the new assignee
 * is an active member who can see the task's record. Reminders still scheduled are cancelled as on any reassignment.
 */
@Injectable()
export class TaskReassign implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ReassignParticipants, {
      name: "engagement.tasks",
      impl: {
        entity: "TASK",
        allowed: (actor) => can(actor, "tasks.update") && can(actor, "members.reassign"),
        count: async (tx, actor, from) => {
          const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(tasks).where(movable(actor.workspaceId, from));
          return row?.count ?? 0;
        },
        reassign: (tx, actor, move, cursor, limit) => reassign(tx, actor, move, cursor, limit),
      },
    });
  }
}

const movable = (workspaceId: string, from: string) => and(eq(tasks.workspaceId, workspaceId), eq(tasks.assigneeMembershipId, from), eq(tasks.status, "PENDING"));

async function reassign(
  tx: Transaction,
  actor: ActorContext,
  move: { from: string; to: string; jobId: string },
  cursor: string | null,
  limit: number,
) {
  const people = await memberScope(tx, actor, "tasks.update");
  if (people.none || people.onlySelf) throw apiError(403, "FORBIDDEN", "You can only assign tasks to yourself.");
  if (!people.allows(move.to)) throw apiError(403, "FORBIDDEN", "You can only assign tasks to members of your teams.");
  const assignee = await memberActor(tx, actor, move.to);
  if (!assignee) throw apiError(400, "INACTIVE_MEMBER", "Choose an active member of this workspace.");
  const candidates = await tx
    .select({ id: tasks.id, leadId: tasks.leadId, contactId: tasks.contactId, companyId: tasks.companyId, dealId: tasks.dealId })
    .from(tasks)
    .where(and(movable(actor.workspaceId, move.from), cursor ? gt(tasks.id, cursor) : undefined))
    .orderBy(asc(tasks.id))
    .limit(limit);
  if (candidates.length === 0) return { moved: 0, skipped: 0, next: null };
  // BR-ENG-013: a task whose record the new assignee cannot see stays where it is, reported as skipped.
  const names = await describeTargets(tx, assignee, candidates.map(targetOf));
  const eligible = candidates.filter((row) => names.visible(targetOf(row))).map((row) => row.id);
  const moved = eligible.length
    ? await tx
        .update(tasks)
        .set({ assigneeMembershipId: move.to, version: sql`${tasks.version} + 1`, updatedAt: sql`statement_timestamp()` })
        .where(and(movable(actor.workspaceId, move.from), inArray(tasks.id, eligible)))
        .returning({ id: tasks.id })
    : [];
  const auditActor: AuditActor = { type: "MEMBER", workspaceId: actor.workspaceId, membershipId: actor.membershipId };
  for (const { id } of moved) {
    await append(tx, auditActor, {
      action: "task.reassigned",
      entityType: "task",
      entityId: id,
      changes: { assigneeMembershipId: { old: move.from, new: move.to }, reassignmentJobId: move.jobId },
    });
    await cancelScheduled(tx, auditActor, id, "reassigned");
    await taskAssigned(tx, { taskId: id, from: move.from, to: move.to, jobId: move.jobId, actorMembershipId: actor.membershipId });
  }
  return { moved: moved.length, skipped: candidates.length - moved.length, next: candidates.length < limit ? null : (candidates.at(-1)?.id ?? null) };
}
