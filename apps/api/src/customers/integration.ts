import { contacts } from "@folio/database/schema/customers";
import { and, desc, eq, isNull, or, sql } from "drizzle-orm";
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
