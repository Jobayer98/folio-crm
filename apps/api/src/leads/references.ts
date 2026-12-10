import { leads } from "@folio/database/schema/leads";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import { notFound, type Transaction } from "../platform/public.js";
import { visibilityScope, type ActorContext } from "../tenancy/public.js";

/**
 * Not found (404) unless every lead exists in the workspace and is visible to the actor: Owner and Admin see every lead,
 * others the leads whose owner is in their scope. Runs inside the caller's unit of work, so RLS confines it to the
 * workspace; archived leads stay visible. Missing and hidden leads fail the same way.
 */
export async function assertVisible(tx: Transaction, actor: ActorContext, leadIds: readonly string[]) {
  const ids = [...new Set(leadIds)];
  if (ids.length === 0) return;
  const scope = await visibilityScope(tx, actor);
  const rows = await tx
    .select({ id: leads.id })
    .from(leads)
    .where(
      and(
        eq(leads.workspaceId, actor.workspaceId),
        inArray(leads.id, ids),
        scope.all ? undefined : inArray(leads.ownerMembershipId, scope.membershipIds),
      ),
    );
  if (rows.length !== ids.length) throw notFound();
}

/** The record a converted lead produced: its contact, its company or its deal. */
export type ConvertedInto = { contactId: string } | { companyId: string } | { dealId: string };

/**
 * IDs of the visible converted leads that produced the record, newest conversion first (then ID), at most `limit`.
 * Read-only, inside the caller's unit of work; archived leads are included, because their history still belongs to
 * the record. The record itself is not checked.
 */
export async function convertedLeadsFor(tx: Transaction, actor: ActorContext, into: ConvertedInto, limit: number) {
  if (limit < 1) return [];
  const produced =
    "contactId" in into
      ? eq(leads.convertedContactId, into.contactId)
      : "companyId" in into
        ? eq(leads.convertedCompanyId, into.companyId)
        : eq(leads.convertedDealId, into.dealId);
  const scope = await visibilityScope(tx, actor);
  const rows = await tx
    .select({ id: leads.id })
    .from(leads)
    .where(
      and(
        eq(leads.workspaceId, actor.workspaceId),
        eq(leads.status, "CONVERTED"),
        produced,
        scope.all ? undefined : inArray(leads.ownerMembershipId, scope.membershipIds),
      ),
    )
    .orderBy(desc(leads.convertedAt), asc(leads.id))
    .limit(limit);
  return rows.map((row) => row.id);
}
