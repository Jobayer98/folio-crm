import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { deals } from "@folio/database/schema/sales";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { dealAssigned } from "./events.js";
import { Participants, apiError, type Transaction } from "../platform/public.js";
import { ReassignParticipants, assertActiveMember, can, memberScope, recordShareEnded, type ActorContext } from "../tenancy/public.js";

/** Registers active deals with bulk reassignment (Tenancy BR-TEN-031 to BR-TEN-033), through the `deals.reassign` rule. */
@Injectable()
export class DealReassign implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ReassignParticipants, {
      name: "sales.deals",
      impl: {
        entity: "DEAL",
        allowed: (actor) => can(actor, "deals.reassign"),
        count: async (tx, actor, from, { openOnly }) => {
          const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(deals).where(movable(actor.workspaceId, from, openOnly));
          return row?.count ?? 0;
        },
        reassign: (tx, actor, move, cursor, limit) => reassign(tx, actor, move, cursor, limit),
      },
    });
  }
}

/** Active deals of `from`; with `openOnly`, only those not yet closed. */
const movable = (workspaceId: string, from: string, openOnly: boolean) =>
  and(eq(deals.workspaceId, workspaceId), eq(deals.ownerMembershipId, from), isNull(deals.archivedAt), openOnly ? isNull(deals.closedAt) : undefined);

async function reassign(
  tx: Transaction,
  actor: ActorContext,
  move: { from: string; to: string; openOnly: boolean; jobId: string },
  cursor: string | null,
  limit: number,
) {
  if (!can(actor, "deals.reassign")) throw apiError(403, "FORBIDDEN", "You can't reassign deals.");
  // BR-SAL owner rule: the new owner is an active member, that the actor's permission reaches.
  await assertActiveMember(tx, actor, move.to, { within: await memberScope(tx, actor, "deals.reassign") });
  const where = movable(actor.workspaceId, move.from, move.openOnly);
  const candidates = await tx
    .select({ id: deals.id })
    .from(deals)
    .where(and(where, cursor ? gt(deals.id, cursor) : undefined))
    .orderBy(asc(deals.id))
    .limit(limit);
  if (candidates.length === 0) return { moved: 0, skipped: 0, next: null };
  // Checked again on each row as it is now: one changed, closed or archived meanwhile is skipped, not overwritten.
  const moved = await tx
    .update(deals)
    .set({ ownerMembershipId: move.to, version: sql`${deals.version} + 1`, updatedAt: sql`statement_timestamp()` })
    .where(and(where, inArray(deals.id, candidates.map((row) => row.id))))
    .returning({ id: deals.id });
  // BR-TEN-037: a share ends when the record changes owner.
  await recordShareEnded(tx, actor.workspaceId, "DEAL", moved.map((row) => row.id));
  for (const { id } of moved) {
    await append(tx, { type: "MEMBER", workspaceId: actor.workspaceId, membershipId: actor.membershipId }, {
      action: "deal.reassigned",
      entityType: "deal",
      entityId: id,
      changes: { ownerMembershipId: { old: move.from, new: move.to }, reassignmentJobId: move.jobId },
    });
    await dealAssigned(tx, { dealId: id, from: move.from, to: move.to, jobId: move.jobId, actorMembershipId: actor.membershipId });
  }
  return { moved: moved.length, skipped: candidates.length - moved.length, next: candidates.length < limit ? null : (candidates.at(-1)?.id ?? null) };
}
