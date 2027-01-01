import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { inboundDeliveries as deliveries } from "@folio/database/schema/platform";
import { type SQL, and, eq, gte, ilike, inArray, lt, or, sql } from "drizzle-orm";
import { Database, type Transaction } from "./database.js";
import { apiError, notFound } from "./errors.js";
import { InboundSources, type InboundStatus, received } from "./inbound.js";
import { outbox } from "./outbox.js";
import { outlineOf, type FieldOutline } from "./outline.js";
import { Participants } from "./participants.js";

const columns = {
  id: deliveries.id,
  workspaceId: deliveries.workspaceId,
  source: deliveries.source,
  status: deliveries.status,
  errorCode: deliveries.errorCode,
  attempts: deliveries.attempts,
  receivedAt: deliveries.receivedAt,
  processedAt: deliveries.processedAt,
  payloadExpiresAt: deliveries.payloadExpiresAt,
  replayOf: deliveries.replayOf,
};
export interface DeliveryFilter {
  text?: string | undefined;
  /** Workspaces the text also stands for, by their name. */
  namedWorkspaces?: readonly string[];
  /** Those of one workspace only. */
  workspaceId?: string | undefined;
  source?: readonly string[] | undefined;
  status?: readonly InboundStatus[] | undefined;
  from?: SQL | undefined;
  to?: SQL | undefined;
}
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const matching = ({ text, namedWorkspaces = [], workspaceId, source, status, from, to }: DeliveryFilter): SQL | undefined =>
  and(
    text === undefined
      ? undefined
      : or(
          ilike(deliveries.source, `%${text.replace(/[\\%_]/g, "\\$&")}%`),
          uuid.test(text) ? or(eq(deliveries.id, text), eq(deliveries.replayOf, text)) : undefined,
          namedWorkspaces.length ? inArray(deliveries.workspaceId, [...namedWorkspaces]) : undefined,
        ),
    workspaceId ? eq(deliveries.workspaceId, workspaceId) : undefined,
    source && inArray(deliveries.source, [...source]),
    status && inArray(deliveries.status, [...status]),
    from && gte(deliveries.receivedAt, from),
    to && lt(deliveries.receivedAt, to),
  );

/** How the deliveries of each source went in the last seven days, and when one was last processed. */
export async function deliveryHealth(tx: Transaction, sources: readonly string[]) {
  if (sources.length === 0) return new Map<string, never>();
  const rows = await tx
    .select({
      source: deliveries.source,
      received: sql<number>`count(*)::int`,
      failed: sql<number>`(count(*) filter (where ${deliveries.status} = 'FAILED'))::int`,
      lastReceivedAt: sql<string>`max(${deliveries.receivedAt})`,
      lastProcessedAt: sql<string | null>`max(${deliveries.processedAt}) filter (where ${deliveries.status} = 'PROCESSED')`,
    })
    .from(deliveries)
    .where(and(inArray(deliveries.source, [...sources]), gte(deliveries.receivedAt, sql`statement_timestamp() - interval '7 days'`)))
    .groupBy(deliveries.source);
  const iso = (time: string) => new Date(time).toISOString();
  return new Map(rows.map(({ source, ...row }) => [source, { ...row, lastReceivedAt: iso(row.lastReceivedAt), lastProcessedAt: row.lastProcessedAt && iso(row.lastProcessedAt) }]));
}

/**
 * The inbound ledger over all workspaces, for staff. The reads take the console's transaction, whose role sees neither
 * bodies nor the senders' IDs; what is said about a body is worked out in the delivery's own context.
 */
@Injectable()
export class DeliveryLog {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  /** Every kind of delivery this server takes. */
  sources(): string[] {
    return this.participants.list(InboundSources).map(({ impl }) => impl.source).sort();
  }

  /** Matching deliveries, and how many there are up to `countLimit`. */
  async list(tx: Transaction, filter: DeliveryFilter, { offset, limit, oldestFirst, countLimit }: { offset: number; limit: number; oldestFirst: boolean; countLimit: number }) {
    const where = matching(filter);
    const direction = sql.raw(oldestFirst ? "asc" : "desc");
    const found = tx.select({ one: sql`1` }).from(deliveries).where(where).limit(countLimit).as("found");
    const total = await tx.$count(found);
    const rows = await tx.select(columns).from(deliveries).where(where).orderBy(sql`${deliveries.receivedAt} ${direction}`, sql`${deliveries.id} ${direction}`).limit(limit).offset(offset);
    return { rows, total };
  }

  async counts(tx: Transaction): Promise<Record<InboundStatus, number>> {
    const rows = await tx.select({ status: deliveries.status, count: sql<number>`count(*)::int` }).from(deliveries).groupBy(deliveries.status);
    const counts: Record<InboundStatus, number> = { RECEIVED: 0, PROCESSED: 0, REJECTED: 0, FAILED: 0 };
    for (const row of rows) counts[row.status] = row.count;
    return counts;
  }

  async find(tx: Transaction, id: string) {
    const [row] = await tx.select(columns).from(deliveries).where(eq(deliveries.id, id));
    return row;
  }

  /** Size and fields of a stored body; null once it is deleted. */
  async content({ id, workspaceId }: { id: string; workspaceId: string | null }): Promise<{ bytes: number; fields: FieldOutline[] } | null> {
    const [row] = await this.database.run(workspaceId ? { workspaceId } : { inboundDeliveryId: id }, (tx) => tx.select({ payload: deliveries.payload }).from(deliveries).where(eq(deliveries.id, id)));
    if (!row?.payload) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(row.payload.toString("utf8"));
    } catch {
      parsed = undefined; // An email or a form body: its size is all there is to say.
    }
    return { bytes: row.payload.length, fields: outlineOf(parsed, { foreign: true }) };
  }

  /**
   * Has a finished delivery processed again as a new one that names the first (BR-OPS-037). The sender's ID stays the
   * same, so its module recognises what it applied before. The copy is not kept longer than the first. 409
   * `CONTENT_EXPIRED` without a body, `DELIVERY_NOT_REPLAYABLE` while it or a replay of it still waits.
   */
  replay({ id, workspaceId }: { id: string; workspaceId: string | null }, alongside: (tx: Transaction, replayId: string) => Promise<void>): Promise<string> {
    if (!workspaceId) throw apiError(409, "DELIVERY_NOT_REPLAYABLE", "This delivery belongs to no business, so nothing can process it.");
    return this.database.run({ workspaceId }, async (tx) => {
      const [asked] = await tx.select({ firstId: sql<string>`coalesce(${deliveries.replayOf}, ${deliveries.id})` }).from(deliveries).where(eq(deliveries.id, id));
      if (!asked) throw notFound();
      // Locking the first of the chain lets one replay in at a time, whichever copy was chosen.
      await tx.select({ id: deliveries.id }).from(deliveries).where(eq(deliveries.id, asked.firstId)).for("update");
      const [row] = await tx.select().from(deliveries).where(eq(deliveries.id, id));
      if (!row) throw notFound();
      const [waiting] = await tx.select({ id: deliveries.id }).from(deliveries).where(and(or(eq(deliveries.id, asked.firstId), eq(deliveries.replayOf, asked.firstId)), eq(deliveries.status, "RECEIVED"))).limit(1);
      if (waiting) throw apiError(409, "DELIVERY_NOT_REPLAYABLE", "This delivery is still waiting to be processed.");
      if (!row.payload) throw apiError(409, "CONTENT_EXPIRED", "The content of this delivery has been deleted, so it cannot be processed again.");
      const replayId = randomUUID();
      await tx.insert(deliveries).values({
        id: replayId,
        workspaceId,
        source: row.source,
        targetId: row.targetId,
        externalId: row.externalId,
        payload: row.payload,
        payloadExpiresAt: row.payloadExpiresAt,
        replayOf: asked.firstId,
      });
      await outbox.add(tx, { ...received, payload: { deliveryId: replayId, source: row.source }, actorMembershipId: null });
      await alongside(tx, replayId);
      return replayId;
    });
  }
}
