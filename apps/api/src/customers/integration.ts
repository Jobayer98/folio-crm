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
