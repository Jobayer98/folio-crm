import { contactName } from "@folio/contracts/customers";
import { companies, contacts } from "@folio/database/schema/customers";
import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { notFound, type Transaction } from "../platform/public.js";
import { principalScope, recordScope, type ActorContext, type Caller } from "../tenancy/public.js";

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
export async function summaries(tx: Transaction, actor: Caller, ids: CustomerIds) {
  const companyIds = [...new Set(ids.companyIds ?? [])];
  const contactIds = [...new Set(ids.contactIds ?? [])];
  const companyRows = companyIds.length
    ? await tx
        .select({ id: companies.id, name: companies.name, archivedAt: companies.archivedAt })
        .from(companies)
        .where(and(eq(companies.workspaceId, actor.workspaceId), inArray(companies.id, companyIds), (await principalScope(tx, actor, "companies.read")).condition(companies.ownerMembershipId, companies.id)))
    : [];
  const contactRows = contactIds.length
    ? await tx
        .select({ id: contacts.id, firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email, archivedAt: contacts.archivedAt })
        .from(contacts)
        .where(and(eq(contacts.workspaceId, actor.workspaceId), inArray(contacts.id, contactIds), (await principalScope(tx, actor, "contacts.read")).condition(contacts.ownerMembershipId, contacts.id)))
    : [];
  const companyMap = new Map<string, CustomerSummary>(companyIds.map((id) => [id, { id, restricted: true }]));
  for (const row of companyRows) companyMap.set(row.id, { id: row.id, restricted: false, name: row.name, archived: row.archivedAt !== null });
  const contactMap = new Map<string, CustomerSummary>(contactIds.map((id) => [id, { id, restricted: true }]));
  for (const row of contactRows) {
    contactMap.set(row.id, { id: row.id, restricted: false, name: contactName(row) || row.email || "", archived: row.archivedAt !== null });
  }
  return { companies: companyMap, contacts: contactMap };
}

/**
 * The IDs of the contacts and of the companies the actor can see, archived ones included, as subqueries for another
 * context's `IN` condition in the same unit of work. The visibility rule stays here; callers never read the tables.
 */
export async function visibleCustomerIds(tx: Transaction, actor: ActorContext) {
  const [contactScope, companyScope] = [await recordScope(tx, actor, "contacts.read"), await recordScope(tx, actor, "companies.read")];
  return {
    contactIds: tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(and(eq(contacts.workspaceId, actor.workspaceId), contactScope.condition(contacts.ownerMembershipId, contacts.id))),
    companyIds: tx
      .select({ id: companies.id })
      .from(companies)
      .where(and(eq(companies.workspaceId, actor.workspaceId), companyScope.condition(companies.ownerMembershipId, companies.id))),
  };
}

/** Not found (404) unless every ID exists in the workspace and is visible to the actor. */
export async function assertVisible(tx: Transaction, actor: Caller, ids: CustomerIds) {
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
  const scope = await recordScope(tx, actor, "contacts.read");
  const rows = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(
      and(
        eq(contacts.workspaceId, actor.workspaceId),
        eq(contacts.companyId, companyId),
        scope.condition(contacts.ownerMembershipId, contacts.id),
      ),
    )
    .orderBy(desc(contacts.createdAt), asc(contacts.id))
    .limit(limit);
  return rows.map((row) => row.id);
}

/**
 * The fields an email template may take from a contact or company the actor can see (404 otherwise). A contact brings its
 * company's name only when the actor can see that company too.
 */
export async function mergeValues(tx: Transaction, actor: ActorContext, ids: { contactId?: string | undefined; companyId?: string | undefined }) {
  await assertVisible(tx, actor, { contactIds: ids.contactId ? [ids.contactId] : [], companyIds: ids.companyId ? [ids.companyId] : [] });
  const [contact] = ids.contactId
    ? await tx
        .select({ firstName: contacts.firstName, lastName: contacts.lastName, companyId: contacts.companyId })
        .from(contacts)
        .where(and(eq(contacts.workspaceId, actor.workspaceId), eq(contacts.id, ids.contactId)))
    : [];
  const companyId = ids.companyId ?? contact?.companyId;
  const company = companyId ? (await summaries(tx, actor, { companyIds: [companyId] })).companies.get(companyId) : undefined;
  return {
    contact: contact ? { firstName: contact.firstName, lastName: contact.lastName, fullName: contactName(contact) || null } : null,
    companyName: company && !company.restricted ? company.name : null,
  };
}

/** The name and address of a contact the actor can see, to write to them as that member asks; null when hidden or missing. */
export async function contactAddress(tx: Transaction, actor: ActorContext, id: string): Promise<{ name: string | null; email: string | null } | null> {
  const scope = await recordScope(tx, actor, "contacts.read");
  const [row] = await tx
    .select({ firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, actor.workspaceId), eq(contacts.id, id), scope.condition(contacts.ownerMembershipId, contacts.id)));
  return row ? { name: contactName(row) || null, email: row.email } : null;
}

/** Which of these addresses belong to a contact the actor can see, in any case; each comes back as it was given. */
export async function visibleAddresses(tx: Transaction, actor: ActorContext, emails: readonly string[]): Promise<Set<string>> {
  if (emails.length === 0) return new Set();
  const scope = await recordScope(tx, actor, "contacts.read");
  const rows = await tx
    .selectDistinct({ email: contacts.normalizedEmail })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, actor.workspaceId), inArray(contacts.normalizedEmail, [...new Set(emails.map((email) => email.toLowerCase()))]), scope.condition(contacts.ownerMembershipId, contacts.id)));
  const seen = new Set(rows.map(({ email }) => email));
  return new Set(emails.filter((email) => seen.has(email.toLowerCase())));
}

/** What a rule needs to know of one contact the caller can see: how it is called, whose it is, and what an update starts from. */
export async function contactFacts(tx: Transaction, caller: Caller, id: string) {
  const scope = await principalScope(tx, caller, "contacts.read");
  const [row] = await tx
    .select({ firstName: contacts.firstName, lastName: contacts.lastName, email: contacts.email, ownerMembershipId: contacts.ownerMembershipId, tagIds: contacts.tagIds, version: contacts.version })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, caller.workspaceId), eq(contacts.id, id), scope.condition(contacts.ownerMembershipId, contacts.id)));
  return row ? { name: contactName(row) || row.email || "Unnamed contact", ownerMembershipId: row.ownerMembershipId, tagIds: row.tagIds, version: row.version } : null;
}

/** What a rule needs to know of one company the caller can see: how it is called, whose it is, and what an update starts from. */
export async function companyFacts(tx: Transaction, caller: Caller, id: string) {
  const scope = await principalScope(tx, caller, "companies.read");
  const [row] = await tx
    .select({ name: companies.name, ownerMembershipId: companies.ownerMembershipId, tagIds: companies.tagIds, version: companies.version })
    .from(companies)
    .where(and(eq(companies.workspaceId, caller.workspaceId), eq(companies.id, id), scope.condition(companies.ownerMembershipId, companies.id)));
  return row ? { name: row.name, ownerMembershipId: row.ownerMembershipId, tagIds: row.tagIds, version: row.version } : null;
}

/**
 * Whether the actor may change this contact and whether it is archived, for what another context keeps with it; 404 when
 * they cannot see it. With `lock` the contact can be neither archived nor merged until the unit of work ends.
 */
export async function contactAccess(tx: Transaction, actor: ActorContext, id: string, lock = false): Promise<{ editable: boolean; archived: boolean }> {
  const [readable, changeable] = [await recordScope(tx, actor, "contacts.read"), await recordScope(tx, actor, "contacts.update")];
  const query = tx
    .select({ ownerMembershipId: contacts.ownerMembershipId, archivedAt: contacts.archivedAt })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, actor.workspaceId), eq(contacts.id, id), readable.condition(contacts.ownerMembershipId, contacts.id)));
  const [row] = await (lock ? query.for("key share") : query);
  if (!row) throw notFound();
  return { editable: changeable.allows(row.ownerMembershipId, id), archived: row.archivedAt !== null };
}

/**
 * Whether the actor may change this company and whether it is archived, for what another context keeps with it; 404 when
 * they cannot see it. With `lock` the company can be neither archived nor merged until the unit of work ends.
 */
export async function companyAccess(tx: Transaction, actor: ActorContext, id: string, lock = false): Promise<{ editable: boolean; archived: boolean }> {
  const [readable, changeable] = [await recordScope(tx, actor, "companies.read"), await recordScope(tx, actor, "companies.update")];
  const query = tx
    .select({ ownerMembershipId: companies.ownerMembershipId, archivedAt: companies.archivedAt })
    .from(companies)
    .where(and(eq(companies.workspaceId, actor.workspaceId), eq(companies.id, id), readable.condition(companies.ownerMembershipId, companies.id)));
  const [row] = await (lock ? query.for("key share") : query);
  if (!row) throw notFound();
  return { editable: changeable.allows(row.ownerMembershipId, id), archived: row.archivedAt !== null };
}

/**
 * `lockSurvivor`: for what arrives without a member, such as an unsubscribe link. The contact itself, or the one it was
 * merged into, however often; undefined for a missing one. It is not merged before the caller's unit of work ends.
 */
export async function lockSurvivor(tx: Transaction, workspaceId: string, id: string): Promise<string | undefined> {
  for (let current = id; ; ) {
    const [row] = await tx
      .select({ mergedIntoId: contacts.mergedIntoId })
      .from(contacts)
      .where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.id, current)))
      .for("key share");
    if (!row?.mergedIntoId) return row && current;
    current = row.mergedIntoId;
  }
}

/** The contact each of these is now: itself, or the one it was merged into, however often. Nothing is locked. */
export async function survivorsOf(tx: Transaction, workspaceId: string, ids: readonly string[]): Promise<Map<string, string>> {
  const survivors = new Map(ids.map((id) => [id, id]));
  for (let open = [...survivors.keys()]; open.length > 0; ) {
    const rows = await tx
      .select({ id: contacts.id, mergedIntoId: contacts.mergedIntoId })
      .from(contacts)
      .where(and(eq(contacts.workspaceId, workspaceId), inArray(contacts.id, open), isNotNull(contacts.mergedIntoId)));
    const into = new Map(rows.map((row) => [row.id, row.mergedIntoId]));
    for (const [id, current] of survivors) survivors.set(id, into.get(current) ?? current);
    open = [...new Set([...into.values()].filter((id) => id !== null))];
  }
  return survivors;
}
