import { operatorAuditLogs as logs, operators } from "@folio/database/schema/operator-console";
import { isAddress, operatorListLimit, type OperatorAuditFilter, type OperatorAuditPage } from "@folio/contracts/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { OperatorDatabase, endOfDay, notFound, startOfDay, textMatch, toCsv } from "../platform/public.js";
import type { Source } from "./http.js";
import { countRows, pageOf } from "./list.js";
import { operatorActions, operatorResources, writeLog, type LogActor } from "./log.js";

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
  ip: logs.ip,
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
  ip: row.ip,
});

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Names are found by any part; IDs and addresses only whole. */
function search(text: string): SQL {
  const id = uuid.test(text) ? sql` or ${logs.requestId} = ${text}::uuid` : sql``;
  const ip = isAddress(text) ? sql` or ${logs.ip} = ${text}::inet` : sql``;
  return sql`(${textMatch(text, [sql`${logs.operatorName}`, sql`${logs.resourceLabel}`]).contains} or ${logs.resourceId} = ${text}${id}${ip})`;
}
const matching = (filter: OperatorAuditFilter) =>
  and(
    filter.search ? search(filter.search) : undefined,
    filter.operatorId ? inArray(logs.operatorId, filter.operatorId) : undefined,
    filter.businessId ? inArray(logs.businessId, filter.businessId) : undefined,
    filter.action ? inArray(logs.action, filter.action) : undefined,
    filter.resourceType ? inArray(logs.resourceType, filter.resourceType) : undefined,
    filter.result ? inArray(logs.result, filter.result) : undefined,
    filter.from ? gte(logs.occurredAt, startOfDay(filter.from, "UTC")) : undefined,
    filter.to ? lt(logs.occurredAt, endOfDay(filter.to, "UTC")) : undefined,
  );
// Word for word the order of the index, or its reverse. A plain "desc" means nulls first, and every entry would be sorted.
const order = {
  "-time": [sql`${logs.occurredAt} desc nulls last`, sql`${logs.id} desc nulls last`],
  time: [sql`${logs.occurredAt} asc nulls first`, sql`${logs.id} asc nulls first`],
};

/** Reads of the operator log. There is no operation that changes or deletes an entry. */
@Injectable()
export class OperatorAudit {
  constructor(@Inject(OperatorDatabase) private readonly database: OperatorDatabase) {}

  /** A page of the entries that match every filter. */
  async list(filter: OperatorAuditPage) {
    const { limit, offset } = pageOf(filter);
    return this.database.run(async (tx) => {
      const where = matching(filter);
      const counted = await countRows(tx, logs, where);
      const rows = await tx.select(columns).from(logs).where(where).orderBy(...order[filter.sort]).limit(limit).offset(offset);
      return { data: rows.map(summary), ...counted };
    });
  }

  /** The same entries as CSV, and the record that they were taken out, in one transaction (BR-OPS-010). */
  async export(filter: OperatorAuditFilter, actor: LogActor, source: Source) {
    return this.database.run(async (tx) => {
      const found = await tx
        .select({ ...columns, requestId: logs.requestId })
        .from(logs)
        .where(matching(filter))
        .orderBy(...order[filter.sort])
        .limit(operatorListLimit + 1);
      const rows = found.slice(0, operatorListLimit);
      const complete = rows.length === found.length;
      const { sort: _order, ...used } = filter;
      await writeLog(tx, "SUCCESS", { actor, source, action: "audit.export", details: { rows: rows.length, complete, filters: used } });
      const head = ["Time (UTC)", "Administrator", "Role", "Action", "Result", "Resource", "Resource name", "Resource ID", "Business", "Reason", "IP address", "Request ID"];
      const body = rows.map((row) =>
        [row.occurredAt.toISOString(), row.operatorName, row.operatorRole, row.action, row.result, row.resourceType, row.resourceLabel, row.resourceId, row.businessId, row.reason, row.ip, row.requestId].map((cell) => cell ?? ""),
      );
      return { csv: toCsv([head, ...body]), rows: rows.length, complete };
    });
  }

  /** What the filters offer. Actions and kinds of resources are those the console knows, used or not. */
  async filters() {
    const people = await this.database.run((tx) => tx.select({ id: operators.id, name: operators.name }).from(operators).orderBy(asc(sql`lower(${operators.name})`), asc(operators.id)));
    return { data: { operators: people, actions: [...operatorActions], resourceTypes: [...operatorResources] } };
  }

  async get(id: string) {
    const [row] = await this.database.run((tx) => tx.select().from(logs).where(eq(logs.id, id)));
    if (!row) throw notFound();
    return { data: { ...summary(row), before: row.before, after: row.after, details: row.details, requestId: row.requestId } };
  }
}
