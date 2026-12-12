import { Inject, Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { createDatabase } from "@folio/database";
import { eventHandlerFailures, outboxEvents, processedEvents } from "@folio/database/schema/platform";
import { and, eq, inArray, notExists, sql } from "drizzle-orm";
import { EventHandlers } from "./events.js";
import { observeQuery } from "./queries.js";
import { JobQueues } from "./queues.js";

const BATCH = 100;
const LEASE_SECONDS = 30;
const RECONCILE_BATCH = 500;

/**
 * The relay's own connection, as `folio_relay`. That role reads the outbox and its processing records across
 * workspaces and may only change publishing state and remove old finished rows; it has no right to any business table.
 */
@Injectable()
export class RelayDatabase implements OnApplicationShutdown {
  private connection?: ReturnType<typeof createDatabase>;

  get db() {
    this.connection ??= createDatabase(process.env, "relay", observeQuery);
    return this.connection.db;
  }

  /** The pool's connections, or undefined before its first use. */
  connections() {
    return this.connection?.connections();
  }

  ping() {
    this.connection ??= createDatabase(process.env, "relay", observeQuery);
    return this.connection.ping();
  }

  async onApplicationShutdown() {
    await this.connection?.close();
  }
}

/** Moves committed events from the outbox to the queue, at least once (D07). */
@Injectable()
export class OutboxRelay {
  constructor(
    @Inject(RelayDatabase) private readonly database: RelayDatabase,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(JobQueues) private readonly queues: JobQueues,
  ) {}

  /**
   * One round: claims up to 100 pending events under a 30-second lease, queues a job for each handler, then marks them
   * published. If queuing fails the round stops; the events stay pending and are claimed again when their lease ends.
   * Several relays can run at once. Returns how many events were claimed.
   */
  async relayOnce(): Promise<number> {
    const db = this.database.db;
    const due = db
      .select({ id: outboxEvents.id })
      .from(outboxEvents)
      .where(
        and(
          eq(outboxEvents.status, "PENDING"),
          sql`${outboxEvents.availableAt} <= now()`,
          sql`(${outboxEvents.leaseUntil} is null or ${outboxEvents.leaseUntil} < now())`,
        ),
      )
      .orderBy(outboxEvents.occurredAt)
      .limit(BATCH)
      .for("update", { skipLocked: true });
    const claimed = await db
      .update(outboxEvents)
      .set({
        leaseUntil: sql`now() + make_interval(secs => ${LEASE_SECONDS})`,
        publishAttempts: sql`${outboxEvents.publishAttempts} + 1`,
      })
      .where(inArray(outboxEvents.id, due))
      .returning({ id: outboxEvents.id, workspaceId: outboxEvents.workspaceId, type: outboxEvents.type, version: outboxEvents.version });
    for (const event of claimed) {
      for (const handler of this.handlers.for(event.type, event.version)) {
        await this.queues.addEvent({ eventId: event.id, handler: handler.name, workspaceId: event.workspaceId });
      }
      await db
        .update(outboxEvents)
        .set({ status: "PUBLISHED", publishedAt: sql`now()`, leaseUntil: null })
        .where(and(eq(outboxEvents.id, event.id), eq(outboxEvents.status, "PENDING")));
    }
    return claimed.length;
  }

  /** Events not queued yet, and how long the oldest has waited; a few during a round are normal. */
  async backlog(): Promise<{ pending: number; oldestSeconds: number }> {
    const [row] = await this.database.db
      .select({
        pending: sql<number>`count(*)::int`,
        oldestSeconds: sql<number>`coalesce(extract(epoch from now() - min(${outboxEvents.occurredAt})), 0)::float8`,
      })
      .from(outboxEvents)
      .where(eq(outboxEvents.status, "PENDING"));
    return row ?? { pending: 0, oldestSeconds: 0 };
  }

  /**
   * Queues again every event published more than `olderThanSeconds` ago that a registered handler has neither processed
   * nor given up on: its job was lost with Redis, or the handler is newer than the event. A job still waiting is kept
   * as it is. Returns how many jobs were added.
   */
  async reconcile(olderThanSeconds = 600): Promise<number> {
    const db = this.database.db;
    let added = 0;
    for (const handler of this.handlers.all()) {
      const missing = await db
        .select({ id: outboxEvents.id, workspaceId: outboxEvents.workspaceId })
        .from(outboxEvents)
        .where(
          and(
            eq(outboxEvents.status, "PUBLISHED"),
            eq(outboxEvents.type, handler.type),
            eq(outboxEvents.version, handler.version),
            sql`${outboxEvents.publishedAt} < now() - make_interval(secs => ${olderThanSeconds})`,
            notExists(
              db
                .select({ one: sql`1` })
                .from(processedEvents)
                .where(and(eq(processedEvents.eventId, outboxEvents.id), eq(processedEvents.handler, handler.name))),
            ),
            notExists(
              db
                .select({ one: sql`1` })
                .from(eventHandlerFailures)
                .where(and(eq(eventHandlerFailures.eventId, outboxEvents.id), eq(eventHandlerFailures.handler, handler.name))),
            ),
          ),
        )
        .orderBy(outboxEvents.occurredAt)
        .limit(RECONCILE_BATCH);
      for (const event of missing) {
        if (await this.queues.restoreEvent({ eventId: event.id, handler: handler.name, workspaceId: event.workspaceId })) added += 1;
      }
    }
    return added;
  }

  /** Where a failed event belongs, for an operator's replay; undefined when no failure is recorded. */
  async findFailure(eventId: string, handler: string) {
    const [row] = await this.database.db
      .select({ eventId: eventHandlerFailures.eventId, handler: eventHandlerFailures.handler, workspaceId: eventHandlerFailures.workspaceId })
      .from(eventHandlerFailures)
      .where(and(eq(eventHandlerFailures.eventId, eventId), eq(eventHandlerFailures.handler, handler)));
    return row;
  }

  /** Every recorded failure, oldest first, at most 200. */
  listFailures() {
    return this.database.db
      .select({
        eventId: eventHandlerFailures.eventId,
        handler: eventHandlerFailures.handler,
        workspaceId: eventHandlerFailures.workspaceId,
        attempts: eventHandlerFailures.attempts,
        lastErrorCode: eventHandlerFailures.lastErrorCode,
        failedAt: eventHandlerFailures.failedAt,
      })
      .from(eventHandlerFailures)
      .orderBy(eventHandlerFailures.failedAt)
      .limit(200);
  }
}
