import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { leads } from "@folio/database/schema/leads";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { leadAssigned } from "./events.js";
import { Participants, apiError, type Transaction } from "../platform/public.js";
import { ReassignParticipants, assertActiveMember, can, memberScope, recordShareEnded, type ActorContext } from "../tenancy/public.js";

/** BR-LEA-013: converted and disqualified leads are final, so their owner never changes; only these move. */
const openStatuses = ["NEW", "CONTACTED", "QUALIFIED"] as const;

/** Registers leads with bulk reassignment (Tenancy BR-TEN-031 to BR-TEN-033), through the `leads.assign` rule. */
@Injectable()
export class LeadReassign implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ReassignParticipants, {
      name: "leads.leads",
      impl: {
        entity: "LEAD",
        allowed: (actor) => can(actor, "leads.assign"),
        count: async (tx, actor, from) => {
          const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(leads).where(movable(actor.workspaceId, from));
          return row?.count ?? 0;
        },
        reassign: (tx, actor, move, cursor, limit) => reassign(tx, actor, move, cursor, limit),
      },
    });
  }
}

const movable = (workspaceId: string, from: string) =>
  and(eq(leads.workspaceId, workspaceId), eq(leads.ownerMembershipId, from), isNull(leads.archivedAt), inArray(leads.status, openStatuses));

async function reassign(
  tx: Transaction,
  actor: ActorContext,
  move: { from: string; to: string; jobId: string },
  cursor: string | null,
  limit: number,
) {
  if (!can(actor, "leads.assign")) throw apiError(403, "FORBIDDEN", "You can't reassign leads.");
  // BR-LEA-016: the new owner is an active member, that the actor's permission reaches.
  await assertActiveMember(tx, actor, move.to, { within: await memberScope(tx, actor, "leads.assign") });
  const candidates = await tx
    .select({ id: leads.id })
    .from(leads)
    .where(and(movable(actor.workspaceId, move.from), cursor ? gt(leads.id, cursor) : undefined))
    .orderBy(asc(leads.id))
    .limit(limit);
  if (candidates.length === 0) return { moved: 0, skipped: 0, next: null };
  // The conditions are checked again on each row as it is now: one changed meanwhile is skipped, not overwritten.
  const moved = await tx
    .update(leads)
    .set({ ownerMembershipId: move.to, version: sql`${leads.version} + 1`, updatedAt: sql`statement_timestamp()` })
    .where(and(movable(actor.workspaceId, move.from), inArray(leads.id, candidates.map((row) => row.id))))
    .returning({ id: leads.id });
  // BR-TEN-037: a share ends when the record changes owner.
  await recordShareEnded(tx, actor.workspaceId, "LEAD", moved.map((row) => row.id));
  for (const { id } of moved) {
    await append(tx, { type: "MEMBER", workspaceId: actor.workspaceId, membershipId: actor.membershipId }, {
      action: "lead.reassigned",
      entityType: "lead",
      entityId: id,
      changes: { ownerMembershipId: { old: move.from, new: move.to }, reassignmentJobId: move.jobId },
    });
    await leadAssigned(tx, { leadId: id, from: move.from, to: move.to, jobId: move.jobId, actorMembershipId: actor.membershipId });
  }
  return { moved: moved.length, skipped: candidates.length - moved.length, next: candidates.length < limit ? null : (candidates.at(-1)?.id ?? null) };
}
