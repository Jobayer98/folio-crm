import { outboxEvents } from "@folio/database/schema/platform";
import { sql } from "drizzle-orm";
import type { Transaction } from "./database.js";
import { currentRequestId } from "./request-context.js";

/** An event as its producer describes it (event catalog §1); the envelope fields come from the unit of work. */
export interface OutboxEvent {
  /** `<context>.<name>`, for example `sales.deal-won`. */
  type: string;
  /** Starts at 1; an incompatible change adds a version. */
  version: number;
  /** IDs and the minimum facts the consumer needs; no secrets, no personal data beyond IDs; at most 16 KiB. */
  payload: Record<string, string | number | boolean | null>;
  /** The acting member, or null for a system action. */
  actorMembershipId: string | null;
}

/**
 * Platform §7 (REQ-PLT-010, M05-C04): `outbox.add` inserts a PENDING event in the producer's unit of work. The
 * workspace comes from the transaction's tenant context (so RLS refuses a row for another workspace) and the
 * correlation ID from the current request. If the transaction rolls back, the event never existed (AC-PLT-015). The
 * relay that publishes it arrives in M07.
 */
export const outbox = {
  async add(tx: Transaction, event: OutboxEvent): Promise<string> {
    const [row] = await tx
      .insert(outboxEvents)
      .values({
        workspaceId: sql`nullif(current_setting('app.workspace_id', true), '')::uuid`,
        type: event.type,
        version: event.version,
        occurredAt: sql`statement_timestamp()`,
        actorMembershipId: event.actorMembershipId,
        correlationId: currentRequestId() ?? null,
        payload: event.payload,
        availableAt: sql`statement_timestamp()`,
      })
      .returning({ id: outboxEvents.id });
    if (!row) throw new Error("The outbox insert returned no row.");
    return row.id;
  },
};
