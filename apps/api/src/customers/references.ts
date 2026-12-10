import { contactName } from "@folio/contracts/customers";
import { companies, contacts } from "@folio/database/schema/customers";
import { and, asc, desc, eq, inArray, type SQL } from "drizzle-orm";
import { notFound, type Transaction } from "../platform/public.js";
import { visibilityScope, type ActorContext } from "../tenancy/public.js";

/** A company or contact as another context may show it (`summaries`). */
export type CustomerSummary =
  | { id: string; restricted: false; name: string; archived: boolean }
  | { id: string; restricted: true };

export interface CustomerIds {
  companyIds?: readonly string[];
  contactIds?: readonly string[];
}

/**
 * Display names and archived flags for the records the actor can see, inside the caller's unit of work (RLS confines it
 * to the workspace). Any other ID, missing or hidden, gets the same restricted marker, so the answer never tells the
 * two apart.
 */
export async function summaries(tx: Transaction, actor: ActorContext, ids: CustomerIds) {
  const scope = await visibilityScope(tx, actor);
  const owned = (column: typeof companies.ownerMembershipId | typeof contacts.ownerMembershipId): SQL | undefined =>
    scope.all ? undefined : inArray(column, scope.membershipIds);
  const companyIds = [...new Set(ids.companyIds ?? [])];
  const contactIds = [...new Set(ids.contactIds ?? [])];
  const companyRows = companyIds.length
    ? await tx
        .select({ id: companies.id, name: companies.name, archivedAt: companies.archivedAt })
        .from(companies)
        .where(and(eq(companies.workspaceId, actor.workspaceId), inArray(companies.id, companyIds), owned(companies.ownerMembershipId)))
    : [];
  const contactRows = contactIds.length
    ? await tx
        .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email, archivedAt: contacts.archivedAt })
        .from(contacts)
        .where(and(eq(contacts.workspaceId, actor.workspaceId), inArray(contacts.id, contactIds), owned(contacts.ownerMembershipId)))
    : [];
  const companyMap = new Map<string, CustomerSummary>(companyIds.map((id) => [id, { id, restricted: true }]));
  for (const row of companyRows) companyMap.set(row.id, { id: row.id, restricted: false, name: row.name, archived: row.archivedAt !== null });
  const contactMap = new Map<string, CustomerSummary>(contactIds.map((id) => [id, { id, restricted: true }]));
  for (const row of contactRows) {
    contactMap.set(row.id, { id: row.id, restricted: false, name: contactName(row) || row.email || "", archived: row.archivedAt !== null });
  }
  return { companies: companyMap, contacts: contactMap };
}

/** Not found (404) unless every ID exists in the workspace and is visible to the actor. */
export async function assertVisible(tx: Transaction, actor: ActorContext, ids: CustomerIds) {
  const found = await summaries(tx, actor, ids);
  for (const summary of [...found.companies.values(), ...found.contacts.values()]) {
    if (summary.restricted) throw notFound();
  }
  return found;
}

/**
 * IDs of the company's contacts the actor can see, newest first (created, then ID), at most `limit`. Read-only, inside
 * the caller's unit of work; archived contacts are included because their history still belongs to the company. The
 * company itself is not checked: callers confirm it is visible first.
 */
export async function contactIdsForCompany(tx: Transaction, actor: ActorContext, companyId: string, limit: number) {
  if (limit < 1) return [];
  const scope = await visibilityScope(tx, actor);
  const rows = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        eq(contacts.workspaceId, actor.workspaceId),
        eq(contacts.companyId, companyId),
        scope.all ? undefined : inArray(contacts.ownerMembershipId, scope.membershipIds),
      ),
    )
    .orderBy(desc(contacts.createdAt), asc(contacts.id))
    .limit(limit);
  return rows.map((row) => row.id);
}
