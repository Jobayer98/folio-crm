import { workspaces } from "@folio/database/schema/tenancy";
import { eq, sql } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";

/**
 * Sales calls this in the first deal's unit of work. Idempotent and safe under concurrency: the row lock serializes
 * callers and the first lock time is kept. The transaction must carry the workspace's context.
 */
export async function lockCurrency(tx: Transaction, workspaceId: string): Promise<void> {
  await tx
    .update(workspaces)
    .set({ currencyLockedAt: sql`coalesce(${workspaces.currencyLockedAt}, statement_timestamp())` })
    .where(eq(workspaces.id, workspaceId));
}
