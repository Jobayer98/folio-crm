import { randomUUID } from "node:crypto";
import { outboxEvents } from "@folio/database/schema/platform";
import { sql } from "drizzle-orm";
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
