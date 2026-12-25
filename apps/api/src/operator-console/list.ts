import { operatorListLimit } from "@folio/contracts/operator-console";
import { type SQL, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { Transaction } from "../platform/public.js";

/**
 * Counts matching rows up to the most a list pages through, so that a count of a very large table stays quick.
 * `more` says that others match beyond it.
 */
export async function countRows(tx: Transaction, table: PgTable | SQL, where: SQL | undefined): Promise<{ total: number; more: boolean }> {
  const { rows } = await tx.execute<{ found: number }>(
    sql`select count(*)::int as found from (select 1 from ${table} ${where ? sql`where ${where}` : sql``} limit ${operatorListLimit + 1}) as matching`,
  );
  const found = rows[0]?.found ?? 0;
  return { total: Math.min(found, operatorListLimit), more: found > operatorListLimit };
}

/** The part of a list a page shows; past the end of what can be paged through it is empty. */
export function pageOf({ page, limit }: { page: number; limit: number }): { offset: number; limit: number } {
  const offset = (page - 1) * limit;
  return { offset, limit: Math.max(0, Math.min(limit, operatorListLimit - offset)) };
}
