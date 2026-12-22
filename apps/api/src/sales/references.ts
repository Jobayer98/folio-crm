import { dealContacts, dealHistory, deals } from "@folio/database/schema/sales";
import { and, asc, desc, eq, exists, inArray, or, sql } from "drizzle-orm";
import { notFound, type Transaction } from "../platform/public.js";
import { principalScope, recordScope, type ActorContext, type Caller } from "../tenancy/public.js";

/**
 * Not found (404) unless every deal exists in the workspace and is visible to the actor: Owner and Admin see every
 * deal, others the deals whose owner is in their scope. Runs inside the caller's unit of work, so RLS confines it to
 * the workspace; archived and closed deals stay visible. Missing and hidden deals fail the same way.
 */
export async function assertVisible(tx: Transaction, actor: Caller, dealIds: readonly string[]) {
  const ids = [...new Set(dealIds)];
  if (ids.length === 0) return;
  const scope = await principalScope(tx, actor, "deals.read");
  const rows = await tx
    .select({ id: deals.id })
    .from(deals)
    .where(
      and(
        eq(deals.workspaceId, actor.workspaceId),
        inArray(deals.id, ids),
        scope.condition(deals.ownerMembershipId, deals.id),
      ),
    );
  if (rows.length !== ids.length) throw notFound();
}

/** Which deals `dealIdsFor` relates to a record: those of the company, those with the contact, or either. */
export interface DealRelation {
  companyId?: string;
  contactId?: string;
}

/**
 * IDs of the deals of the company or with the contact that the actor can see, newest first (created, then ID), at
 * most `limit`; each deal once. Read-only, inside the caller's unit of work; archived and closed deals are included,
 * because their history still belongs to the record. The related record itself is not checked.
 */
export async function dealIdsFor(tx: Transaction, actor: ActorContext, relation: DealRelation, limit: number) {
  const related = [
    relation.companyId === undefined ? undefined : eq(deals.companyId, relation.companyId),
    relation.contactId === undefined
      ? undefined
      : exists(
          tx
            .select({ one: sql`1` })
            .from(dealContacts)
            .where(
              and(
                eq(dealContacts.workspaceId, deals.workspaceId),
                eq(dealContacts.dealId, deals.id),
                eq(dealContacts.contactId, relation.contactId),
              ),
            ),
        ),
  ].filter((condition) => condition !== undefined);
  if (limit < 1 || related.length === 0) return [];
  const scope = await recordScope(tx, actor, "deals.read");
  const rows = await tx
    .select({ id: deals.id })
    .from(deals)
    .where(
      and(
        eq(deals.workspaceId, actor.workspaceId),
        or(...related),
        scope.condition(deals.ownerMembershipId, deals.id),
      ),
    )
    .orderBy(desc(deals.createdAt), asc(deals.id))
    .limit(limit);
  return rows.map((row) => row.id);
}

/** A deal as another context may show it (`summaries`). */
export type DealSummary = { id: string; restricted: false; title: string; archived: boolean } | { id: string; restricted: true };

/**
 * Titles and archived flags for the deals the actor can see, inside the caller's unit of work (RLS confines it to the
 * workspace). Any other ID, missing or hidden, gets the same restricted marker, so the answer never tells the two
 * apart.
 */
export async function summaries(tx: Transaction, actor: ActorContext, dealIds: readonly string[]) {
  const ids = [...new Set(dealIds)];
  const found = new Map<string, DealSummary>(ids.map((id) => [id, { id, restricted: true }]));
  if (ids.length === 0) return found;
  const scope = await recordScope(tx, actor, "deals.read");
  const rows = await tx
    .select({ id: deals.id, title: deals.title, archivedAt: deals.archivedAt })
    .from(deals)
    .where(
      and(
        eq(deals.workspaceId, actor.workspaceId),
        inArray(deals.id, ids),
        scope.condition(deals.ownerMembershipId, deals.id),
      ),
    );
  for (const row of rows) found.set(row.id, { id: row.id, restricted: false, title: row.title, archived: row.archivedAt !== null });
  return found;
}

/** A deal as one close as Won left it: the title and owner it has now, and when it was closed. */
export interface WonDeal {
  title: string;
  ownerMembershipId: string | null;
  closedAt: Date;
}

/**
 * The close an `EVT-sales.deal-won.v1` event is about, or null when this workspace has no such close. For the system,
 * which acts for nobody, so no visibility applies; the caller shows the result to no one.
 */
export async function wonDeal(tx: Transaction, workspaceId: string, dealId: string, historySequence: number): Promise<WonDeal | null> {
  const [row] = await tx
    .select({ title: deals.title, ownerMembershipId: deals.ownerMembershipId, closedAt: dealHistory.changedAt })
    .from(dealHistory)
    .innerJoin(deals, and(eq(deals.workspaceId, dealHistory.workspaceId), eq(deals.id, dealHistory.dealId)))
    .where(
      and(
        eq(dealHistory.workspaceId, workspaceId),
        eq(dealHistory.dealId, dealId),
        eq(dealHistory.sequence, historySequence),
        eq(dealHistory.kind, "WON"),
      ),
    );
  return row ?? null;
}

/** The contacts of a deal the actor can see (404 otherwise), whether or not they can see each contact. */
export async function contactIdsOfDeal(tx: Transaction, actor: ActorContext, dealId: string) {
  await assertVisible(tx, actor, [dealId]);
  const rows = await tx
    .select({ contactId: dealContacts.contactId })
    .from(dealContacts)
    .where(and(eq(dealContacts.workspaceId, actor.workspaceId), eq(dealContacts.dealId, dealId)));
  return rows.map((row) => row.contactId);
}

/** What a rule needs to know of one deal the caller can see: how it is called, whose it is, and what an update starts from. */
export async function dealFacts(tx: Transaction, caller: Caller, id: string) {
  const scope = await principalScope(tx, caller, "deals.read");
  const [row] = await tx
    .select({ title: deals.title, ownerMembershipId: deals.ownerMembershipId, tagIds: deals.tagIds, version: deals.version })
    .from(deals)
    .where(and(eq(deals.workspaceId, caller.workspaceId), eq(deals.id, id), scope.condition(deals.ownerMembershipId, deals.id)));
  return row ? { name: row.title, ownerMembershipId: row.ownerMembershipId, tagIds: row.tagIds, version: row.version } : null;
}
