import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { companies, contacts } from "@folio/database/schema/customers";
import { and, asc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Participants, apiError, type Transaction } from "../platform/public.js";
import { ReassignParticipants, assertActiveMember, can, memberScope, recordShareEnded, type ActorContext, type ReassignParticipant } from "../tenancy/public.js";

type Table = typeof companies | typeof contacts;

/** Registers active companies and contacts with bulk reassignment (Tenancy BR-TEN-031 to BR-TEN-033), through their reassign rules. */
@Injectable()
export class CustomerReassign implements OnModuleInit {
  constructor(@Inject(Participants) private readonly participants: Participants) {}

  onModuleInit() {
    this.participants.register(ReassignParticipants, { name: "customers.contacts", impl: participant("CONTACT", contacts, "contacts.reassign", "contact") });
    this.participants.register(ReassignParticipants, { name: "customers.companies", impl: participant("COMPANY", companies, "companies.reassign", "company") });
  }
}

function participant(
  entity: "CONTACT" | "COMPANY",
  table: Table,
  permission: "contacts.reassign" | "companies.reassign",
  noun: "contact" | "company",
): ReassignParticipant {
  const movable = (workspaceId: string, from: string) => and(eq(table.workspaceId, workspaceId), eq(table.ownerMembershipId, from), isNull(table.archivedAt));
  return {
    entity,
    allowed: (actor) => can(actor, permission),
    count: async (tx, actor, from) => {
      const [row] = await tx.select({ count: sql<number>`count(*)::int` }).from(table).where(movable(actor.workspaceId, from));
      return row?.count ?? 0;
    },
    reassign: async (tx: Transaction, actor: ActorContext, move, cursor, limit) => {
      if (!can(actor, permission)) throw apiError(403, "FORBIDDEN", `You can't reassign ${noun === "company" ? "companies" : "contacts"}.`);
      // BR-CUS-015: the new owner is an active member the actor's reassign permission reaches.
      await assertActiveMember(tx, actor, move.to, { within: await memberScope(tx, actor, permission) });
      const candidates = await tx
        .select({ id: table.id })
        .from(table)
        .where(and(movable(actor.workspaceId, move.from), cursor ? gt(table.id, cursor) : undefined))
        .orderBy(asc(table.id))
        .limit(limit);
      if (candidates.length === 0) return { moved: 0, skipped: 0, next: null };
      // Checked again on each row as it is now: one changed or archived meanwhile is skipped, not overwritten.
      const moved = await tx
        .update(table)
        .set({ ownerMembershipId: move.to, version: sql`${table.version} + 1`, updatedAt: sql`statement_timestamp()` })
        .where(and(movable(actor.workspaceId, move.from), inArray(table.id, candidates.map((row) => row.id))))
        .returning({ id: table.id });
      // BR-TEN-037: a share ends when the record changes owner.
      await recordShareEnded(tx, actor.workspaceId, entity, moved.map((row) => row.id));
      for (const { id } of moved) {
        await append(tx, { type: "MEMBER", workspaceId: actor.workspaceId, membershipId: actor.membershipId }, {
          action: `${noun}.reassigned`,
          entityType: noun,
          entityId: id,
          changes: { ownerMembershipId: { old: move.from, new: move.to }, reassignmentJobId: move.jobId },
        });
      }
      return { moved: moved.length, skipped: candidates.length - moved.length, next: candidates.length < limit ? null : (candidates.at(-1)?.id ?? null) };
    },
  };
}
