import { Inject, Injectable, type BeforeApplicationShutdown, type OnModuleInit } from "@nestjs/common";
import { idempotencyKeys, outboxEvents, processedEvents } from "@folio/database/schema/platform";
import { and, eq, inArray, notExists, sql, type SQL } from "drizzle-orm";
import { failureCode } from "./failure.js";
import { Database, type Transaction } from "./database.js";
import { EventHandlers } from "./events.js";
import { Jobs } from "./jobs.js";
import { log } from "./log.js";
import { Participants, defineKind } from "./participants.js";
import { RelayDatabase } from "./relay.js";

/** Rows an owner keeps only for a fixed time. */
export interface Purge {
  /** `<context>.<what>`, for the log. */
  name: string;
  /** Deletes at most `limit` expired rows in one transaction of its own and returns how many. */
  purgeExpired(limit: number): Promise<number>;
  /** Purges that must run first. */
  after?: readonly string[];
}

/** The participant kind for the daily purge of expired technical rows. */
export const PurgeParticipants = defineKind<Purge>("purge", { owner: "platform" });

/**
 * A module's part of a workspace's erasure (Platform §10). The erasure runner calls `prepare` once, outside any
 * transaction, for work at other systems that must not stop the erasure when it fails; then `purge` repeatedly, in
 * the order `after` gives, each call in the runner's transaction, until it returns 0.
 */
export interface ErasurePurger {
  /** `<context>.<what>`, for the runner's ledger and log. */
  name: string;
  /** Purgers whose rows reference this one's, which must be gone first. */
  after?: readonly string[];
  prepare?(workspaceId: string): Promise<void>;
  /** Deletes at most `limit` of the workspace's rows and returns how many. */
  purge(tx: Transaction, workspaceId: string, limit: number): Promise<number>;
}

/** The participant kind the erasure runner reads; modules register at start-up. */
export const ErasurePurgers = defineKind<ErasurePurger>("erasure-purger", { owner: "platform" });

const BATCH = 1_000;

/** The daily removal of expired technical rows. Owners register theirs; business records and audit entries never are. */
@Injectable()
export class Purges implements OnModuleInit, BeforeApplicationShutdown {
  private stopping = false;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(RelayDatabase) private readonly relayDatabase: RelayDatabase,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    this.jobs.cron({ name: "platform.purge-expired", cron: "0 3 * * *", run: () => this.run() });
    this.register({ name: "platform.idempotency-keys", purgeExpired: (limit) => this.idempotencyKeys(limit) });
    this.register({ name: "platform.outbox-events", purgeExpired: (limit) => this.outboxEvents(limit) });
    // A marker goes only once its event is gone.
    this.register({ name: "platform.processed-events", after: ["platform.outbox-events"], purgeExpired: (limit) => this.processedEvents(limit) });
  }

  /** Registers an owner's purge at start-up; afterwards it throws (BR-PLT-007). */
  register(purge: Purge) {
    this.participants.register(PurgeParticipants, { name: purge.name, impl: purge, after: purge.after });
  }

  /**
   * Runs every purge until nothing expired is left. One that fails does not stop the others; the job then fails and is
   * retried, which is safe because a purge only ever looks at the age of rows. Stops between batches on shutdown.
   */
  async run(): Promise<void> {
    let failure: unknown;
    for (const { name, impl: { purgeExpired } } of this.participants.list(PurgeParticipants)) {
      let count = 0;
      try {
        for (let deleted = BATCH; deleted >= BATCH && !this.stopping; count += deleted) deleted = await purgeExpired(BATCH);
      } catch (error) {
        failure ??= error;
        log.error("Purge failed.", { handler: name, errorCode: failureCode(error), count });
        continue;
      }
      if (count > 0) log.info("Expired rows removed.", { handler: name, count });
    }
    if (failure) throw failure;
  }

  beforeApplicationShutdown() {
    this.stopping = true;
  }

  /** A key protects a request for 24 hours; afterwards the same key runs as new. */
  private idempotencyKeys(limit: number) {
    return this.database.run({ systemJob: "purge-expired" }, async (tx) => {
      const expired = tx
        .select({ id: idempotencyKeys.id })
        .from(idempotencyKeys)
        .where(sql`${idempotencyKeys.createdAt} < now() - interval '24 hours'`)
        .limit(limit);
      return (await tx.delete(idempotencyKeys).where(inArray(idempotencyKeys.id, expired))).rowCount ?? 0;
    });
  }

  /**
   * Events published 30 days ago that every registered handler has finished. One whose handler gave up has no marker,
   * so it stays for an operator to replay.
   */
  private async outboxEvents(limit: number) {
    const { db } = this.relayDatabase;
    const unfinished: SQL[] = this.handlers.all().map(
      (handler) => sql`not (${outboxEvents.type} = ${handler.type} and ${outboxEvents.version} = ${handler.version} and ${notExists(
        db
          .select({ one: sql`1` })
          .from(processedEvents)
          .where(and(eq(processedEvents.eventId, outboxEvents.id), eq(processedEvents.handler, handler.name))),
      )})`,
    );
    const expired = db
      .select({ id: outboxEvents.id })
      .from(outboxEvents)
      .where(and(eq(outboxEvents.status, "PUBLISHED"), sql`${outboxEvents.publishedAt} < now() - interval '30 days'`, ...unfinished))
      .limit(limit);
    return (await db.delete(outboxEvents).where(inArray(outboxEvents.id, expired))).rowCount ?? 0;
  }

  /**
   * Markers 30 days old whose event is gone. While the event exists its markers must too: without one, reconciliation
   * would run that handler a second time.
   */
  private async processedEvents(limit: number) {
    const { db } = this.relayDatabase;
    const key = sql`(${processedEvents.eventId}, ${processedEvents.handler})`;
    const expired = db
      .select({ eventId: processedEvents.eventId, handler: processedEvents.handler })
      .from(processedEvents)
      .where(
        and(
          sql`${processedEvents.processedAt} < now() - interval '30 days'`,
          notExists(db.select({ one: sql`1` }).from(outboxEvents).where(eq(outboxEvents.id, processedEvents.eventId))),
        ),
      )
      .limit(limit);
    return (await db.delete(processedEvents).where(sql`${key} in ${expired}`)).rowCount ?? 0;
  }
}
