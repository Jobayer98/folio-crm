import { contactName } from "@folio/contracts/customers";
import { companies, contacts } from "@folio/database/schema/customers";
import { and, desc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";

/** The most IDs a duplicate lookup returns (D121). */
const DUPLICATE_LIMIT = 5;

/**
 * `duplicateContactIds`: active contacts of the workspace with an equal normalized email or E.164 phone, newest change
 * first, at most 5. IDs only and regardless of visibility: a caller filters before showing any (BR-ACQ-007).
 */
export async function duplicateContactIds(
  tx: Transaction,
  workspaceId: string,
  match: { normalizedEmail?: string | undefined; e164Phone?: string | undefined },
  limit = DUPLICATE_LIMIT,
): Promise<string[]> {
  const conditions = [
    ...(match.normalizedEmail ? [eq(contacts.normalizedEmail, sql`lower(${match.normalizedEmail})`)] : []),
    ...(match.e164Phone ? [eq(contacts.phone, match.e164Phone)] : []),
  ];
  if (conditions.length === 0) return [];
  const rows = await tx
    .select({ id: contacts.id })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, workspaceId), isNull(contacts.archivedAt), or(...conditions)))
    .orderBy(desc(contacts.updatedAt), desc(contacts.id))
    .limit(Math.min(Math.max(1, limit), DUPLICATE_LIMIT));
  return rows.map((row) => row.id);
}

/** The most addresses or domains one lookup takes; a caller with more asks in parts. */
const LOOKUP_LIMIT = 500;

/**
 * `findActiveContactIdsByEmail`: active contacts whose normalized email is one of `emails`, with that email. IDs only
 * and regardless of visibility: a caller links or filters, never shows them as they are (BR-COM-003).
 */
export async function findActiveContactIdsByEmail(tx: Transaction, workspaceId: string, emails: readonly string[]): Promise<Array<{ id: string; email: string }>> {
  const wanted = [...new Set(emails.map((email) => email.toLowerCase()))];
  if (wanted.length === 0) return [];
  if (wanted.length > LOOKUP_LIMIT) throw new Error(`Look up at most ${LOOKUP_LIMIT} addresses at once.`);
  const rows = await tx
    .select({ id: contacts.id, email: contacts.normalizedEmail })
    .from(contacts)
    .where(and(eq(contacts.workspaceId, workspaceId), isNull(contacts.archivedAt), inArray(contacts.normalizedEmail, wanted)));
  return rows.flatMap((row) => (row.email ? [{ id: row.id, email: row.email }] : []));
}

/**
 * `companyIdsByDomain`: active companies whose domain is exactly one of `domains` (lower case). IDs only and regardless
 * of visibility; a caller suggests only the ones its reader may see (BR-COM-005).
 */
export async function companyIdsByDomain(tx: Transaction, workspaceId: string, domains: readonly string[]): Promise<Array<{ id: string; domain: string }>> {
  const wanted = [...new Set(domains.map((domain) => domain.toLowerCase()))];
  if (wanted.length === 0) return [];
  if (wanted.length > LOOKUP_LIMIT) throw new Error(`Look up at most ${LOOKUP_LIMIT} domains at once.`);
  const rows = await tx
    .select({ id: companies.id, domain: companies.domain })
    .from(companies)
    .where(and(eq(companies.workspaceId, workspaceId), isNull(companies.archivedAt), inArray(companies.domain, wanted)));
  return rows.flatMap((row) => (row.domain ? [{ id: row.id, domain: row.domain }] : []));
}

/**
 * `customerNames`: the names of a company and a contact, regardless of visibility: only for what is written to that
 * very customer. A contact without a name has none here; their address is not a name to print.
 */
export async function customerNames(tx: Transaction, workspaceId: string, ids: { companyId: string | null; contactId: string | null }): Promise<{ company: string | null; contact: string | null }> {
  const [company] = ids.companyId ? await tx.select({ name: companies.name }).from(companies).where(and(eq(companies.workspaceId, workspaceId), eq(companies.id, ids.companyId))) : [];
  const [contact] = ids.contactId ? await tx.select({ firstName: contacts.firstName, lastName: contacts.lastName }).from(contacts).where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.id, ids.contactId))) : [];
  return { company: company?.name ?? null, contact: (contact && contactName(contact)) || null };
}

/** `recordCounts`: how many active contacts and companies the workspace has, for the platform's daily statistics. */
export async function recordCounts(tx: Transaction, workspaceId: string): Promise<{ contacts: number; companies: number }> {
  return {
    contacts: await tx.$count(contacts, and(eq(contacts.workspaceId, workspaceId), isNull(contacts.archivedAt))),
    companies: await tx.$count(companies, and(eq(companies.workspaceId, workspaceId), isNull(companies.archivedAt))),
  };
}

/** `companyOfContact`: the company the contact belongs to now, regardless of visibility; whoever shows it asks `summaries`. */
export async function companyOfContact(tx: Transaction, workspaceId: string, contactId: string): Promise<string | null> {
  const [row] = await tx.select({ companyId: contacts.companyId }).from(contacts).where(and(eq(contacts.workspaceId, workspaceId), eq(contacts.id, contactId)));
  return row?.companyId ?? null;
}
