import { operatorAuditLogs as logs } from "@folio/database/schema/operator-console";
import type { OperatorAuditFilter } from "@folio/contracts/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { OperatorDatabase, apiError, endOfDay, notFound, startOfDay } from "../platform/public.js";

const position = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z)\|([0-9a-f-]{36})$/;
function readCursor(cursor: string | undefined) {
  if (cursor === undefined) return undefined;
  const [, at, id] = position.exec(Buffer.from(cursor, "base64url").toString()) ?? [];
  if (!at || !id) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { cursor: "Start again from the first page." });
  return { at, id };
}

const columns = {
  id: logs.id,
  occurredAt: logs.occurredAt,
  operatorId: logs.operatorId,
  operatorName: logs.operatorName,
  operatorRole: logs.operatorRole,
  action: logs.action,
  result: logs.result,
  resourceType: logs.resourceType,
  resourceId: logs.resourceId,
  resourceLabel: logs.resourceLabel,
  businessId: logs.businessId,
  reason: logs.reason,
};
type Row = Pick<typeof logs.$inferSelect, keyof typeof columns>;

const summary = (row: Row) => ({
  id: row.id,
  occurredAt: row.occurredAt.toISOString(),
  operator: { id: row.operatorId, name: row.operatorName, role: row.operatorRole },
  action: row.action,
  result: row.result,
  resource: row.resourceType ? { type: row.resourceType, id: row.resourceId, label: row.resourceLabel } : null,
  businessId: row.businessId,
  reason: row.reason,
});

/** Reads of the operator log. There is no operation that changes or deletes an entry. */
@Injectable()
export class OperatorAudit {
  constructor(@Inject(OperatorDatabase) private readonly database: OperatorDatabase) {}

  /** Entries that match every filter, newest first. */
  async list(filter: OperatorAuditFilter) {
    const after = readCursor(filter.cursor);
    const rows = await this.database.run((tx) =>
      tx
        .select({ ...columns, at: sql<string>`to_char(${logs.occurredAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` })
        .from(logs)
        .where(
          and(
            filter.operatorId ? eq(logs.operatorId, filter.operatorId) : undefined,
            filter.businessId ? eq(logs.businessId, filter.businessId) : undefined,
            filter.action ? eq(logs.action, filter.action) : undefined,
            filter.result ? eq(logs.result, filter.result) : undefined,
            filter.from ? gte(logs.occurredAt, startOfDay(filter.from, "UTC")) : undefined,
            filter.to ? lt(logs.occurredAt, endOfDay(filter.to, "UTC")) : undefined,
            after ? sql`(${logs.occurredAt}, ${logs.id}) < (${after.at}::timestamptz, ${after.id}::uuid)` : undefined,
          ),
        )
        // Word for word the order of the index. A plain "desc" means nulls first, and every entry would be read and sorted.
        .orderBy(sql`${logs.occurredAt} desc nulls last`, sql`${logs.id} desc nulls last`)
        .limit(filter.limit + 1),
    );
    const page = rows.slice(0, filter.limit);
    const last = page.at(-1);
    return {
      data: page.map(summary),
      nextCursor: rows.length > filter.limit && last ? Buffer.from(`${last.at}|${last.id}`).toString("base64url") : null,
    };
  }

  async get(id: string) {
    const [row] = await this.database.run((tx) => tx.select().from(logs).where(eq(logs.id, id)));
    if (!row) throw notFound();
    return { data: { ...summary(row), before: row.before, after: row.after, details: row.details, ip: row.ip, requestId: row.requestId } };
  }
}
