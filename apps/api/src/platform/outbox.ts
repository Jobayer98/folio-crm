import { randomUUID } from "node:crypto";
import { eventHandlerFailures, outboxEvents, processedEvents } from "@folio/database/schema/platform";
import { sql, type SQL } from "drizzle-orm";
import type { Transaction } from "./database.js";
import { currentRequestId } from "./request-context.js";

/** Who caused an event, as the envelope carries it. */
export interface EventActor {
  /** The acting member, or null for a system action or a non-member principal. */
  actorMembershipId: string | null;
  /** A non-member principal that acted: the connection, key or rule. Omitted for members and the system. */
  actor?: { kind: "INTEGRATION" | "AUTOMATION"; id: string };
  /** Automation hops that led here, and the run that started the chain; 0 and none outside automation. */
  causationDepth?: number;
  originRunId?: string;
}

/** An event as its producer describes it; the envelope fields come from the unit of work. */
export interface OutboxEvent extends EventActor {
  /** `<context>.<name>`, for example `sales.deal-won`. */
  type: string;
  /** Starts at 1; an incompatible change adds a version. */
  version: number;
  /** IDs and the minimum facts the consumer needs; no secrets, no personal data beyond IDs; at most 16 KiB. */
  payload: Record<string, string | number | boolean | null>;
}

export type ActorKind = "MEMBER" | "SYSTEM" | "INTEGRATION" | "AUTOMATION";

/**
 * `outbox.add` inserts a PENDING event in the producer's unit of work. The workspace comes from the transaction's
 * tenant context, so RLS refuses a row for another workspace; only Identity's events may have none. The correlation ID
 * comes from the current request. If the transaction rolls back, the event never existed. The worker's relay publishes it after the commit.
 */
export const outbox = {
  async add(tx: Transaction, event: OutboxEvent): Promise<string> {
    const id = randomUUID();
    await tx
      .insert(outboxEvents)
      .values({
        id,
        workspaceId: sql`nullif(current_setting('app.workspace_id', true), '')::uuid`,
        type: event.type,
        version: event.version,
        occurredAt: sql`statement_timestamp()`,
        actorMembershipId: event.actorMembershipId,
        actorKind: event.actor?.kind ?? (event.actorMembershipId ? "MEMBER" : "SYSTEM"),
        actorId: event.actor?.id ?? null,
        causationDepth: event.causationDepth ?? 0,
        originRunId: event.originRunId ?? null,
        correlationId: currentRequestId() ?? null,
        payload: event.payload,
        availableAt: sql`statement_timestamp()`,
      });
    return id;
  },
};

/** When an event happened, to the database's microsecond: a JavaScript date would make two events of one change equal. */
export const eventInstant = (eventId: string): SQL<Date> => sql<Date>`(select ${outboxEvents.occurredAt} from ${outboxEvents} where ${outboxEvents.id} = ${eventId})`;

/** A handler whose events are about one record each, and where their payload names it. */
export interface RecordHandler {
  name: string;
  type: string;
  version: number;
  recordKey: string;
}

/**
 * Whether one of these handlers still has to take an earlier event of the record, for a consumer that keeps a record's
 * events in order. One that gave up is not waited for, nor one older than a day: an operator may run it again later,
 * and it then comes late. Runs in the workspace's unit of work.
 */
export async function earlierEventWaits(tx: Transaction, workspaceId: string, event: { id: string; recordId: string }, handlers: readonly RecordHandler[]): Promise<boolean> {
  if (handlers.length === 0) return false;
  const unhandled = handlers.map(
    (handler) => sql`(o.type = ${handler.type} and o.version = ${handler.version} and o.payload ->> ${handler.recordKey}::text = ${event.recordId}
      and not exists (select from ${processedEvents} p where p.event_id = o.id and p.handler = ${handler.name})
      and not exists (select from ${eventHandlerFailures} f where f.event_id = o.id and f.handler = ${handler.name}))`,
  );
  const { rows } = await tx.execute(sql`
    select 1 from ${outboxEvents} o join ${outboxEvents} e on e.id = ${event.id}
    where o.workspace_id = ${workspaceId} and o.occurred_at < e.occurred_at and o.occurred_at > e.occurred_at - interval '1 day'
      and (${sql.join(unhandled, sql` or `)})
    limit 1`);
  return rows.length > 0;
}
