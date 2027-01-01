import { Inject, Injectable } from "@nestjs/common";
import { eventHandlerFailures, outboxEvents, processedEvents } from "@folio/database/schema/platform";
import { and, eq, sql } from "drizzle-orm";
import { Database, WorkRefused, type Transaction, type TransactionContext } from "./database.js";
import { EventHandlers, type EventHandler, type StoredEvent } from "./events.js";
import { failureCode } from "./failure.js";
import { MailSender } from "./mail.js";
import { runAs } from "./request-context.js";

/** What a queue job carries: which event, for which handler. Never trusted for content or tenancy. */
export interface EventJob {
  eventId: string;
  handler: string;
  workspaceId: string | null;
}

/** The job names no event its tenant context can read, or no known handler. Repeating it cannot help. */
export class EventNotFound extends WorkRefused {}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Runs one handler for one event, at least once and with one effect. The job's workspace ID only selects the tenant
 * context; the event itself is read back under row-level security, so a job naming another workspace finds nothing.
 */
@Injectable()
export class EventConsumer {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(MailSender) private readonly mail: MailSender,
  ) {}

  /** Throws when the attempt failed and should be repeated, or `EventNotFound` when it should not. */
  async consume(job: EventJob): Promise<void> {
    const handler = this.handlers.named(job.handler);
    if (!handler || !uuid.test(job.eventId) || (job.workspaceId !== null && !uuid.test(job.workspaceId))) {
      throw new EventNotFound("The job names no known handler or event.");
    }
    const context = contextOf(job);
    if ("handle" in handler) {
      await this.database.run(context, async (tx) => {
        const event = await this.read(tx, job, handler);
        // The marker goes in first: a second delivery at the same moment waits on it, then finds it taken.
        if (await this.mark(tx, event, handler.name)) await runAs(handler.name, event.correlationId, () => handler.handle(tx, event));
      });
      return;
    }
    if ("run" in handler) {
      const event = await this.database.run(context, async (tx) => {
        const found = await this.read(tx, job, handler);
        return (await this.processed(tx, found.id, handler.name)) ? null : found;
      });
      if (event) await runAs(handler.name, event.correlationId, () => handler.run(event));
      await this.database.run(context, async (tx) => {
        await this.mark(tx, await this.read(tx, job, handler), handler.name);
      });
      return;
    }
    const message = await this.database.run(context, async (tx) => {
      const event = await this.read(tx, job, handler);
      if (await this.processed(tx, event.id, handler.name)) return null;
      return runAs(handler.name, event.correlationId, () => handler.prepare(tx, event));
    });
    if (message) await this.mail.send({ ...message, purpose: handler.name, idempotencyKey: `${job.eventId}.${handler.name}` });
    await this.database.run(context, async (tx) => {
      await this.mark(tx, await this.read(tx, job, handler), handler.name);
    });
  }

  /** Records that a handler used up its attempts, so an operator can see it and replay the event. */
  async recordFailure(job: EventJob, attempts: number, error: unknown): Promise<void> {
    await this.database.run(contextOf(job), async (tx) => {
      const handler = this.handlers.named(job.handler);
      if (handler && "onGiveUp" in handler && handler.onGiveUp) {
        const event = await this.read(tx, job, handler).catch(() => undefined);
        if (event) await handler.onGiveUp(tx, event);
      }
      await tx
        .insert(eventHandlerFailures)
        .values({ eventId: job.eventId, handler: job.handler, workspaceId: job.workspaceId, attempts, lastErrorCode: failureCode(error) })
        .onConflictDoUpdate({
          target: [eventHandlerFailures.eventId, eventHandlerFailures.handler],
          set: { attempts, lastErrorCode: failureCode(error), failedAt: sql`statement_timestamp()` },
        });
    });
  }

  /**
   * Marks a handler's work on an event as over without doing it, for a job that staff cancelled. False when it was done
   * already. `alongside` commits with it.
   */
  async abandon(job: EventJob, alongside: (tx: Transaction) => Promise<void>): Promise<boolean> {
    const handler = this.handlers.named(job.handler);
    if (!handler) return false;
    return this.database.run(contextOf(job), async (tx) => {
      const event = await this.read(tx, job, handler).catch((error: unknown) => {
        if (error instanceof EventNotFound) return undefined;
        throw error;
      });
      if (event) {
        if (!(await this.mark(tx, event, handler.name))) return false;
        if ("onGiveUp" in handler && handler.onGiveUp) await handler.onGiveUp(tx, event);
      }
      await alongside(tx);
      return true;
    });
  }

  private async read(tx: Transaction, job: EventJob, handler: EventHandler): Promise<StoredEvent & { correlationId: string | null }> {
    const [event] = await tx
      .select({
        id: outboxEvents.id,
        type: outboxEvents.type,
        version: outboxEvents.version,
        workspaceId: outboxEvents.workspaceId,
        occurredAt: outboxEvents.occurredAt,
        correlationId: outboxEvents.correlationId,
        payload: outboxEvents.payload,
        actorKind: outboxEvents.actorKind,
        actorMembershipId: outboxEvents.actorMembershipId,
        actorId: outboxEvents.actorId,
        causationDepth: outboxEvents.causationDepth,
        originRunId: outboxEvents.originRunId,
      })
      .from(outboxEvents)
      .where(and(eq(outboxEvents.id, job.eventId), eq(outboxEvents.type, handler.type), eq(outboxEvents.version, handler.version)));
    if (!event) throw new EventNotFound("No such event in this context.");
    return event;
  }

  private async processed(tx: Transaction, eventId: string, handler: string) {
    const [row] = await tx
      .select({ eventId: processedEvents.eventId })
      .from(processedEvents)
      .where(and(eq(processedEvents.eventId, eventId), eq(processedEvents.handler, handler)));
    return Boolean(row);
  }

  /** True for the one transaction that gets to process the event. */
  private async mark(tx: Transaction, event: StoredEvent, handler: string) {
    const rows = await tx
      .insert(processedEvents)
      .values({ eventId: event.id, handler, workspaceId: event.workspaceId })
      .onConflictDoNothing()
      .returning({ eventId: processedEvents.eventId });
    return rows.length > 0;
  }
}

/** A workspace event runs in its workspace; a global one sees only its own row. */
export function contextOf(job: EventJob): TransactionContext {
  return job.workspaceId === null ? { eventId: job.eventId } : { workspaceId: job.workspaceId };
}

/** Removes a handler's failure record; false when there is none. */
export async function clearFailure(tx: Transaction, eventId: string, handler: string): Promise<boolean> {
  const rows = await tx
    .delete(eventHandlerFailures)
    .where(and(eq(eventHandlerFailures.eventId, eventId), eq(eventHandlerFailures.handler, handler)))
    .returning({ eventId: eventHandlerFailures.eventId });
  return rows.length > 0;
}
