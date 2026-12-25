import { createHash, randomUUID } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { inboundDeliveries } from "@folio/database/schema/platform";
import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { Database, type Transaction } from "./database.js";
import { EventHandlers, type StoredEvent } from "./events.js";
import { outbox } from "./outbox.js";
import { Participants, defineKind } from "./participants.js";
import { Purges } from "./purges.js";

/** A delivery as its source's processor sees it. */
export interface InboundDelivery {
  id: string;
  workspaceId: string;
  source: string;
  targetId: string | null;
  externalId: string;
  /** Null once the source's retention has ended. */
  payload: Buffer | null;
  receivedAt: Date;
}

/** One kind of inbound delivery, registered by the module that owns it (Integrations, Acquisition, Conversations). */
export interface InboundSource {
  /** From a closed list in code, for example `hook.custom`; at most 50 characters. */
  source: string;
  /** How long the raw body is kept, in days. */
  retentionDays: number;
  /**
   * Applies the delivery in `tx`, which carries the delivery's workspace; the ledger marks it processed in the same
   * transaction. Throw `InboundRejected` for a delivery that must not be retried. Provider calls happen before, never
   * inside, this transaction. Return `HANDED_OFF` when another module finishes the work later: the row stays
   * `RECEIVED` until that module calls `complete`. Return an outcome to record it and keep what was written, for a
   * refusal the source notes in its own tables.
   */
  process(tx: Transaction, delivery: InboundDelivery): Promise<undefined | typeof HANDED_OFF | InboundOutcome>;
}

/** What a source returns when a consumer will record the outcome itself (`InboundLedger.complete`). */
export const HANDED_OFF = "HANDED_OFF";

/** A consumer's final word on a delivery. */
export type InboundStatus = "RECEIVED" | "PROCESSED" | "REJECTED" | "FAILED";
/** A delivery as a list shows it: never its payload. */
export interface InboundListItem {
  id: string;
  receivedAt: Date;
  /** `receivedAt` at microsecond precision, for the next page's keyset. */
  position: string;
  status: InboundStatus;
  errorCode: string | null;
  attempts: number;
}
export type InboundOutcome = { status: "PROCESSED" } | { status: "REJECTED" | "FAILED"; errorCode: string };

export const InboundSources = defineKind<InboundSource>("inbound-source", { owner: "platform" });

/**
 * A delivery that will never succeed: recorded as REJECTED with the owner's error code, not retried. With
 * `discardPayload`, the body is deleted at once instead of at the end of its retention: the owner must not keep it.
 */
export class InboundRejected extends Error {
  constructor(
    readonly code: string,
    readonly options: { discardPayload?: boolean } = {},
  ) {
    super(code);
    if (!/^[A-Z][A-Z_]{0,49}$/.test(code)) throw new Error("Inbound error codes are upper-case words.");
  }
}

export const received = { type: "platform.inbound-received", version: 1 } as const;
/** Rows go 30 days after receipt, like outbox events. */
const ROW_DAYS = 30;

/**
 * The inbound ledger (B7). `receive` commits the delivery and its event before the caller acknowledges it
 * (BR-PLT-012); processing runs later as an outbox consumer. A delivery received twice is stored once.
 */
@Injectable()
export class InboundLedger implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(Purges) private readonly purges: Purges,
  ) {}

  onModuleInit() {
    this.handlers.register({
      name: "platform.inbound-process",
      ...received,
      handle: (tx, event) => this.process(tx, event),
      onGiveUp: (tx, event) => this.failed(tx, event),
    });
    this.purges.register({ name: "platform.inbound-payloads", purgeExpired: (limit) => this.expirePayloads(limit) });
    this.purges.register({ name: "platform.inbound-deliveries", after: ["platform.inbound-payloads"], purgeExpired: (limit) => this.expireRows(limit) });
  }

  /**
   * Stores one delivery in a short transaction of its own. `workspaceId` comes from a target the public endpoint
   * resolved under its policy (a verified source); null means a per-app delivery to resolve later. Without a provider
   * ID, the SHA-256 of the body identifies it. Returns whether it was new. A database failure throws 503, so the sender
   * retries.
   */
  async receive(input: { workspaceId: string | null; source: string; targetId: string | null; externalId?: string; body: Buffer }) {
    const source = this.participants.find(InboundSources, input.source);
    if (!source) throw new Error(`Unknown inbound source: ${input.source}`);
    if (input.body.length > 262_144) throw new Error("Inbound payloads are at most 256 KiB.");
    const id = randomUUID();
    const externalId = input.externalId ?? createHash("sha256").update(input.body).digest("hex");
    const context = input.workspaceId ? { workspaceId: input.workspaceId } : ({ systemJob: "inbound-intake" } as const);
    return this.database.run(context, async (tx) => {
      // No RETURNING: intake may not read unresolved rows back, and the ID is ours already.
      const inserted = await tx
        .insert(inboundDeliveries)
        .values({
          id,
          workspaceId: input.workspaceId,
          source: input.source,
          targetId: input.targetId,
          externalId,
          payload: input.body,
          payloadExpiresAt: sql`statement_timestamp() + make_interval(days => ${source.retentionDays})`,
        })
        .onConflictDoNothing();
      if ((inserted.rowCount ?? 0) === 0) return { deliveryId: null, duplicate: true };
      await outbox.add(tx, { ...received, payload: { deliveryId: id, source: input.source }, actorMembershipId: null });
      return { deliveryId: id, duplicate: false };
    });
  }

  /**
   * Sets an unresolved delivery's workspace, once, in a transaction that may see only that row, and queues it for
   * processing there. The caller found the workspace from a verified source (the provider account's connection).
   * False when it was resolved already.
   */
  async resolve(deliveryId: string, workspaceId: string): Promise<boolean> {
    const row = await this.database.run({ inboundDeliveryId: deliveryId }, async (tx) => {
      const [found] = await tx
        .select({ source: inboundDeliveries.source })
        .from(inboundDeliveries)
        .where(and(eq(inboundDeliveries.id, deliveryId), isNull(inboundDeliveries.workspaceId)));
      if (!found) return undefined;
      // A database function, conditional on the row still being unresolved, so two resolvers cannot both win makes the one change: afterwards the row is no longer visible to this context.
      const { rows } = await tx.execute<{ resolved: boolean }>(
        sql`select platform_resolve_inbound_delivery(${deliveryId}::uuid, ${workspaceId}::uuid) as resolved`,
      );
      return rows[0]?.resolved ? found : undefined;
    });
    if (!row) return false;
    await this.database.run({ workspaceId }, (tx) =>
      outbox.add(tx, { ...received, payload: { deliveryId, source: row.source }, actorMembershipId: null }),
    );
    return true;
  }

  /**
   * Records an unresolved delivery as REJECTED with the owner's code, when the owner finds no workspace for it (a
   * per-provider delivery for an account no workspace connects). Touches only that row, and only while unresolved.
   */
  async rejectUnresolved(deliveryId: string, errorCode: string): Promise<boolean> {
    return this.database.run({ inboundDeliveryId: deliveryId }, async (tx) => {
      const { rows } = await tx.execute<{ rejected: boolean }>(
        sql`select platform_reject_inbound_delivery(${deliveryId}::uuid, ${errorCode}) as rejected`,
      );
      return rows[0]?.rejected === true;
    });
  }

  /** Runs the source's processor and records the outcome in the same transaction. Unresolved deliveries wait. */
  private async process(tx: Transaction, event: StoredEvent) {
    const deliveryId = (event.payload as { deliveryId?: unknown } | null)?.deliveryId;
    if (!event.workspaceId || typeof deliveryId !== "string") return;
    const [row] = await tx
      .select()
      .from(inboundDeliveries)
      .where(and(eq(inboundDeliveries.id, deliveryId), eq(inboundDeliveries.status, "RECEIVED")))
      .for("update");
    if (!row?.workspaceId) return;
    const source = this.participants.find(InboundSources, row.source);
    if (!source) throw new Error(`Unknown inbound source: ${row.source}`);
    // The processor runs in a savepoint: a rejection undoes its partial work and records why; anything else retries.
    const outcome = await tx
      .transaction(async (step) => {
        try {
          const result = await source.process(step, { ...row, workspaceId: row.workspaceId as string });
          if (result === HANDED_OFF) return { status: "RECEIVED" as const, errorCode: null };
          if (result) return { status: result.status, errorCode: result.status === "PROCESSED" ? null : result.errorCode };
        } catch (error) {
          if (error instanceof InboundRejected) {
            throw new RolledBack({ status: "REJECTED", errorCode: error.code, discardPayload: error.options.discardPayload === true });
          }
          throw error;
        }
        return { status: "PROCESSED" as const, errorCode: null };
      })
      .catch((error: unknown) => {
        if (error instanceof RolledBack) return error.outcome;
        throw error;
      });
    await tx
      .update(inboundDeliveries)
      .set({
        status: outcome.status,
        errorCode: outcome.errorCode,
        processedAt: outcome.status === "RECEIVED" ? null : sql`statement_timestamp()`,
        attempts: sql`${inboundDeliveries.attempts} + 1`,
        ...("discardPayload" in outcome && outcome.discardPayload ? { payload: null } : {}),
      })
      .where(eq(inboundDeliveries.id, row.id));
  }

  /** A received delivery of the transaction's workspace, as its consumer reads it; undefined when there is none. */
  async read(tx: Transaction, deliveryId: string): Promise<(InboundDelivery & { status: InboundStatus; attempts: number }) | undefined> {
    const [row] = await tx.select().from(inboundDeliveries).where(eq(inboundDeliveries.id, deliveryId));
    if (!row?.workspaceId) return undefined;
    return { ...row, workspaceId: row.workspaceId };
  }

  /**
   * Records a handed-off delivery's outcome in the consumer's transaction. Only a `RECEIVED` row changes, so a
   * repeated or late call does nothing and returns false.
   */
  async complete(tx: Transaction, deliveryId: string, outcome: InboundOutcome): Promise<boolean> {
    const changed = await tx
      .update(inboundDeliveries)
      .set({ status: outcome.status, errorCode: outcome.status === "PROCESSED" ? null : outcome.errorCode, processedAt: sql`statement_timestamp()` })
      .where(and(eq(inboundDeliveries.id, deliveryId), eq(inboundDeliveries.status, "RECEIVED")));
    return (changed.rowCount ?? 0) > 0;
  }

  /**
   * One target's deliveries of the transaction's workspace, newest first, without payloads. `before` is the last row of
   * the previous page (receipt time at microsecond precision, then ID); one row more than `limit` says another page
   * follows.
   */
  async list(
    tx: Transaction,
    query: { targetId: string; status?: InboundStatus; before?: { at: string; id: string }; limit: number },
  ): Promise<InboundListItem[]> {
    return tx
      .select({
        id: inboundDeliveries.id,
        receivedAt: inboundDeliveries.receivedAt,
        position: sql<string>`to_char(${inboundDeliveries.receivedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
        status: inboundDeliveries.status,
        errorCode: inboundDeliveries.errorCode,
        attempts: inboundDeliveries.attempts,
      })
      .from(inboundDeliveries)
      .where(
        and(
          eq(inboundDeliveries.targetId, query.targetId),
          isNotNull(inboundDeliveries.workspaceId),
          query.status ? eq(inboundDeliveries.status, query.status) : undefined,
          query.before
            ? sql`(${inboundDeliveries.receivedAt}, ${inboundDeliveries.id}) < (${query.before.at}::timestamptz, ${query.before.id}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(inboundDeliveries.receivedAt), desc(inboundDeliveries.id))
      .limit(query.limit + 1);
  }

  /** Counts of one target's deliveries by status since a time, for a health summary. */
  async summary(tx: Transaction, targetId: string, since: Date): Promise<Record<InboundStatus, number>> {
    const rows = await tx
      .select({ status: inboundDeliveries.status, count: sql<number>`count(*)::int` })
      .from(inboundDeliveries)
      .where(and(eq(inboundDeliveries.targetId, targetId), isNotNull(inboundDeliveries.workspaceId), gte(inboundDeliveries.receivedAt, since)))
      .groupBy(inboundDeliveries.status);
    const counts: Record<InboundStatus, number> = { RECEIVED: 0, PROCESSED: 0, REJECTED: 0, FAILED: 0 };
    for (const row of rows) counts[row.status] = row.count;
    return counts;
  }

  /**
   * Processes a `FAILED` delivery once more: the row returns to `RECEIVED` and a new event queues it, so the source's
   * processor and its consumer run again as for a new delivery. Undefined when the row is not `FAILED` or its payload
   * is gone (nothing left to process); the caller says why.
   */
  async replay(tx: Transaction, deliveryId: string): Promise<{ source: string; targetId: string | null } | undefined> {
    const [row] = await tx
      .update(inboundDeliveries)
      .set({ status: "RECEIVED", errorCode: null, processedAt: null })
      .where(and(eq(inboundDeliveries.id, deliveryId), eq(inboundDeliveries.status, "FAILED"), isNotNull(inboundDeliveries.payload)))
      .returning({ source: inboundDeliveries.source, targetId: inboundDeliveries.targetId });
    if (!row) return undefined;
    await outbox.add(tx, { ...received, payload: { deliveryId, source: row.source }, actorMembershipId: null });
    return row;
  }

  /** Retries used up: the row is FAILED next to the handler's failure record. Replay re-queues the event, never edits it. */
  private async failed(tx: Transaction, event: StoredEvent) {
    const deliveryId = (event.payload as { deliveryId?: unknown } | null)?.deliveryId;
    if (!event.workspaceId || typeof deliveryId !== "string") return;
    await tx
      .update(inboundDeliveries)
      .set({ status: "FAILED", errorCode: "PROCESSING_FAILED", processedAt: sql`statement_timestamp()` })
      .where(and(eq(inboundDeliveries.id, deliveryId), eq(inboundDeliveries.status, "RECEIVED")));
  }

  /** Clears raw bodies past their source's retention. Runs under the purge's own setting. */
  private expirePayloads(limit: number) {
    return this.database.run({ systemJob: "purge-expired" }, async (tx) => {
      const expired = tx
        .select({ id: inboundDeliveries.id })
        .from(inboundDeliveries)
        .where(and(isNotNull(inboundDeliveries.payload), sql`${inboundDeliveries.payloadExpiresAt} < now()`))
        .limit(limit);
      return (await tx.update(inboundDeliveries).set({ payload: null }).where(inArray(inboundDeliveries.id, expired))).rowCount ?? 0;
    });
  }

  /** Deletes rows 30 days after receipt, resolved or not. */
  private expireRows(limit: number) {
    return this.database.run({ systemJob: "purge-expired" }, async (tx) => {
      const expired = tx
        .select({ id: inboundDeliveries.id })
        .from(inboundDeliveries)
        .where(sql`${inboundDeliveries.receivedAt} < now() - make_interval(days => ${ROW_DAYS})`)
        .limit(limit);
      return (await tx.delete(inboundDeliveries).where(inArray(inboundDeliveries.id, expired))).rowCount ?? 0;
    });
  }
}

class RolledBack extends Error {
  constructor(readonly outcome: { status: "REJECTED"; errorCode: string; discardPayload: boolean }) {
    super("rolled back");
  }
}
