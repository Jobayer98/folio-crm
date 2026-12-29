import { operatorAuditLogs as logs, operatorBusinesses as businesses } from "@folio/database/schema/operator-console";
import { and, desc, eq } from "drizzle-orm";
import type { Transaction } from "../platform/public.js";
import type { OperatorFeatureHistoryEntry } from "./features-types.js";

/** The page shows this many; the operator log has all of them. */
const SHOWN = 50;

/** The latest changes that were made to a module, a flag, an announcement or a ticket. */
export async function featureHistory(tx: Transaction, type: "module" | "flag" | "announcement" | "ticket", id: string): Promise<OperatorFeatureHistoryEntry[]> {
  const rows = await tx
    .select({
      id: logs.id, occurredAt: logs.occurredAt, operatorName: logs.operatorName, action: logs.action, reason: logs.reason, before: logs.before, after: logs.after, businessName: businesses.name,
    })
    .from(logs)
    .leftJoin(businesses, eq(businesses.id, logs.businessId))
    .where(and(eq(logs.resourceType, type), eq(logs.resourceId, id), eq(logs.result, "SUCCESS")))
    .orderBy(desc(logs.occurredAt), desc(logs.id))
    .limit(SHOWN);
  return rows.map((row) => ({ ...row, occurredAt: row.occurredAt.toISOString(), before: row.before as Record<string, unknown> | null, after: row.after as Record<string, unknown> | null }));
}
