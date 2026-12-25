import { operatorListLimit, type OperatorDeliveryFilter, type OperatorDeliveryPage } from "@folio/contracts/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { DeliveryLog, OperatorDatabase, endOfDay, notFound, startOfDay, toCsv, type DeliveryFilter, type Transaction } from "../platform/public.js";
import { workspaceNames, workspacesNamed } from "../tenancy/public.js";
import type { Source } from "./http.js";
import { pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogActor, type LogEntry } from "./log.js";

type Row = NonNullable<Awaited<ReturnType<DeliveryLog["find"]>>>;
const summary = (row: Row, names: Map<string, string>) => ({
  id: row.id,
  source: row.source,
  business: row.workspaceId ? { id: row.workspaceId, name: names.get(row.workspaceId) ?? null } : null,
  status: row.status,
  errorCode: row.errorCode,
  attempts: row.attempts,
  receivedAt: row.receivedAt.toISOString(),
  processedAt: row.processedAt?.toISOString() ?? null,
  durationMs: row.processedAt ? Math.max(0, row.processedAt.getTime() - row.receivedAt.getTime()) : null,
  replayOf: row.replayOf,
});

/** What other systems sent to the businesses, without its content (BR-OPS-035), and replaying it (BR-OPS-037). */
@Injectable()
export class Deliveries {
  constructor(
    @Inject(DeliveryLog) private readonly deliveries: DeliveryLog,
    @Inject(OperatorDatabase) private readonly database: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  async list(query: OperatorDeliveryPage) {
    const page = pageOf(query);
    return this.database.run(async (tx) => {
      const { rows, total } = await this.deliveries.list(tx, await this.filter(tx, query), { ...page, oldestFirst: query.sort === "received", countLimit: operatorListLimit + 1 });
      const names = await workspaceNames(tx, rows.map((row) => row.workspaceId));
      return { data: rows.map((row) => summary(row, names)), total: Math.min(total, operatorListLimit), more: total > operatorListLimit };
    });
  }

  /** The same rows as CSV, and the record that they were taken out, in one transaction (BR-OPS-010). */
  async export(query: OperatorDeliveryFilter, actor: LogActor, source: Source) {
    return this.database.run(async (tx) => {
      const found = await this.deliveries.list(tx, await this.filter(tx, query), { offset: 0, limit: operatorListLimit, oldestFirst: query.sort === "received", countLimit: operatorListLimit + 1 });
      const names = await workspaceNames(tx, found.rows.map((row) => row.workspaceId));
      const complete = found.total <= operatorListLimit;
      const { sort: _order, ...filters } = query;
      await writeLog(tx, "SUCCESS", { actor, source, action: "delivery.export", details: { rows: found.rows.length, complete, filters } });
      const head = ["Received (UTC)", "Delivery ID", "Source", "Business", "Business ID", "Status", "Error", "Attempts", "Processed (UTC)", "Duration (ms)", "Replay of"];
      const body = found.rows
        .map((row) => summary(row, names))
        .map((row) => [row.receivedAt, row.id, row.source, row.business?.name, row.business?.id, row.status, row.errorCode, row.attempts, row.processedAt, row.durationMs, row.replayOf].map((cell) => String(cell ?? "")));
      return { csv: toCsv([head, ...body]), rows: found.rows.length, complete };
    });
  }

  async counts() {
    const statuses = await this.database.run((tx) => this.deliveries.counts(tx));
    return { data: { statuses, sources: this.deliveries.sources() } };
  }

  async get(id: string) {
    const { row, names } = await this.database.run(async (tx) => {
      const row = await this.deliveries.find(tx, id);
      if (!row) throw notFound();
      return { row, names: await workspaceNames(tx, [row.workspaceId]) };
    });
    const content = await this.deliveries.content(row);
    return { data: { ...summary(row, names), content, contentExpiresAt: content ? row.payloadExpiresAt.toISOString() : null } };
  }

  async replay(id: string, actor: LogActor, source: Source) {
    const row = await this.database.run((tx) => this.deliveries.find(tx, id));
    if (!row) throw notFound();
    const entry: LogEntry = { actor, source, action: "delivery.replay", resource: { type: "delivery", id, label: row.source }, ...(row.workspaceId && { businessId: row.workspaceId }) };
    const replayId = await this.log.attempt(entry, () => this.deliveries.replay(row, (tx, replay) => writeLog(tx, "SUCCESS", { ...entry, details: { replay } })));
    return this.get(replayId);
  }

  private async filter(tx: Transaction, { search, source, status, from, to }: OperatorDeliveryFilter): Promise<DeliveryFilter> {
    return {
      text: search,
      namedWorkspaces: search ? await workspacesNamed(tx, search) : [],
      source,
      status,
      from: from ? startOfDay(from, "UTC") : undefined,
      to: to ? endOfDay(to, "UTC") : undefined,
    };
  }
}
