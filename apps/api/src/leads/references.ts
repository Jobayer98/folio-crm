import { leadName } from "@folio/contracts/leads";
import { leads } from "@folio/database/schema/leads";
import { and, asc, desc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { notFound, type Transaction } from "../platform/public.js";
import { principalScope, recordScope, type ActorContext, type Caller } from "../tenancy/public.js";

/**
 * Not found (404) unless every lead exists in the workspace and is visible to the actor: Owner and Admin see every lead,
 * others the leads whose owner is in their scope. Runs inside the caller's unit of work, so RLS confines it to the
 * workspace; archived leads stay visible. Missing and hidden leads fail the same way.
 */
export async function assertVisible(tx: Transaction, actor: Caller, leadIds: readonly string[]) {
  const ids = [...new Set(leadIds)];
  if (ids.length === 0) return;
  const scope = await principalScope(tx, actor, "leads.read");
  const rows = await tx
    .select({ id: leads.id })
    .from(leads)
    .where(
      and(
        eq(leads.workspaceId, actor.workspaceId),
        inArray(leads.id, ids),
        scope.condition(leads.ownerMembershipId, leads.id),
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
  const scope = await recordScope(tx, actor, "leads.read");
  const rows = await tx
    .select({ id: leads.id })
    .from(leads)
    .where(
      and(
        eq(leads.workspaceId, actor.workspaceId),
        eq(leads.status, "CONVERTED"),
        produced,
        scope.condition(leads.ownerMembershipId, leads.id),
      ),
    )
    .orderBy(desc(leads.convertedAt), asc(leads.id))
    .limit(limit);
  return rows.map((row) => row.id);
}

/** A lead as another context may show it (`summaries`). */
/**
 * The IDs of the leads the actor can see, archived ones included, as a subquery for another context's `IN` condition
 * in the same unit of work. The visibility rule stays here; callers never read the table. Wrapped in an object: a
 * query returned bare from an async function would run.
 */
export async function visibleLeadIds(tx: Transaction, actor: ActorContext) {
  const scope = await recordScope(tx, actor, "leads.read");
  return {
    leadIds: tx.select({ id: leads.id }).from(leads).where(and(eq(leads.workspaceId, actor.workspaceId), scope.condition(leads.ownerMembershipId, leads.id))),
  };
}

/**
 * The active leads the actor can see, with their source and status, as a subquery another context joins in the same unit
 * of work to count what became of them (BR-ANL-009, BR-ANL-010).
 */
export async function visibleActiveLeads(tx: Transaction, actor: ActorContext) {
  const scope = await recordScope(tx, actor, "leads.read");
  return {
    visible: tx
      .select({ id: leads.id, source: leads.source, status: leads.status })
      .from(leads)
      .where(and(eq(leads.workspaceId, actor.workspaceId), isNull(leads.archivedAt), scope.condition(leads.ownerMembershipId, leads.id)))
      .as("visible_leads"),
  };
}

export type LeadSummary = { id: string; restricted: false; name: string; archived: boolean } | { id: string; restricted: true };

/**
 * Display names and archived flags for the leads the actor can see, inside the caller's unit of work (RLS confines it
 * to the workspace). Any other ID, missing or hidden, gets the same restricted marker, so the answer never tells the
 * two apart.
 */
export async function summaries(tx: Transaction, actor: ActorContext, leadIds: readonly string[]) {
  const ids = [...new Set(leadIds)];
  const found = new Map<string, LeadSummary>(ids.map((id) => [id, { id, restricted: true }]));
  if (ids.length === 0) return found;
  const scope = await recordScope(tx, actor, "leads.read");
  const rows = await tx
    .select({
      id: leads.id,
      firstName: leads.firstName,
      lastName: leads.lastName,
      companyName: leads.companyName,
      email: leads.email,
      phone: leads.phone,
      archivedAt: leads.archivedAt,
    })
    .from(leads)
    .where(
      and(
        eq(leads.workspaceId, actor.workspaceId),
        inArray(leads.id, ids),
        scope.condition(leads.ownerMembershipId, leads.id),
      ),
    );
  for (const row of rows) found.set(row.id, { id: row.id, restricted: false, name: leadName(row), archived: row.archivedAt !== null });
  return found;
}

/** The fields an email template may take from a lead the actor can see (404 otherwise). */
export async function mergeValues(tx: Transaction, actor: ActorContext, leadId: string) {
  await assertVisible(tx, actor, [leadId]);
  const [lead] = await tx
    .select({ firstName: leads.firstName, lastName: leads.lastName, companyName: leads.companyName })
    .from(leads)
    .where(and(eq(leads.workspaceId, actor.workspaceId), eq(leads.id, leadId)));
  if (!lead) throw notFound();
  return lead;
}

/** The name and address of a lead the actor can see, to write to them as that member asks; null when hidden or missing. */
export async function leadAddress(tx: Transaction, actor: ActorContext, id: string): Promise<{ name: string | null; email: string | null } | null> {
  const scope = await recordScope(tx, actor, "leads.read");
  const [row] = await tx
    .select({ firstName: leads.firstName, lastName: leads.lastName, email: leads.email })
    .from(leads)
    .where(and(eq(leads.workspaceId, actor.workspaceId), eq(leads.id, id), scope.condition(leads.ownerMembershipId, leads.id)));
  return row ? { name: [row.firstName, row.lastName].filter(Boolean).join(" ") || null, email: row.email } : null;
}

/** What a rule needs to know of one lead the caller can see: how it is called, whose it is, and what an update starts from. */
export async function leadFacts(tx: Transaction, caller: Caller, id: string) {
  const scope = await principalScope(tx, caller, "leads.read");
  const [row] = await tx
    .select({ firstName: leads.firstName, lastName: leads.lastName, companyName: leads.companyName, email: leads.email, phone: leads.phone, ownerMembershipId: leads.ownerMembershipId, tagIds: leads.tagIds, version: leads.version })
    .from(leads)
    .where(and(eq(leads.workspaceId, caller.workspaceId), eq(leads.id, id), scope.condition(leads.ownerMembershipId, leads.id)));
  return row ? { name: leadName(row), ownerMembershipId: row.ownerMembershipId, tagIds: row.tagIds, version: row.version } : null;
}

/**
 * Whether the actor may change this lead and whether it is archived, for what another context keeps with it; 404 when
 * they cannot see it. `contactId` is the contact a converted lead became. With `lock` the lead can be neither archived,
 * merged nor converted until the unit of work ends.
 */
export async function leadAccess(tx: Transaction, actor: ActorContext, id: string, lock = false): Promise<{ editable: boolean; archived: boolean; contactId: string | null }> {
  const [readable, changeable] = [await recordScope(tx, actor, "leads.read"), await recordScope(tx, actor, "leads.update")];
  const query = tx
    .select({ ownerMembershipId: leads.ownerMembershipId, archivedAt: leads.archivedAt, contactId: leads.convertedContactId })
    .from(leads)
    .where(and(eq(leads.workspaceId, actor.workspaceId), eq(leads.id, id), readable.condition(leads.ownerMembershipId, leads.id)));
  const [row] = await (lock ? query.for("key share") : query);
  if (!row) throw notFound();
  return { editable: changeable.allows(row.ownerMembershipId, id), archived: row.archivedAt !== null, contactId: row.contactId };
}

/**
 * `lockLead`: for what arrives without a member, such as an unsubscribe link. Undefined for a missing lead, otherwise the
 * contact it was converted into, or null. It is not converted before the caller's unit of work ends.
 */
export async function lockLead(tx: Transaction, workspaceId: string, id: string): Promise<{ contactId: string | null } | undefined> {
  const [row] = await tx
    .select({ contactId: leads.convertedContactId })
    .from(leads)
    .where(and(eq(leads.workspaceId, workspaceId), eq(leads.id, id)))
    .for("key share");
  return row;
}

/** The contact each converted one of these leads became; the others are not in the answer. Nothing is locked. */
export async function convertedContacts(tx: Transaction, workspaceId: string, ids: readonly string[]): Promise<Map<string, string>> {
  const rows = await tx
    .select({ id: leads.id, contactId: leads.convertedContactId })
    .from(leads)
    .where(and(eq(leads.workspaceId, workspaceId), inArray(leads.id, [...ids]), isNotNull(leads.convertedContactId)));
  return new Map(rows.flatMap(({ id, contactId }) => (contactId ? [[id, contactId] as const] : [])));
}
