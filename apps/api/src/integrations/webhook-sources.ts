import { Inject, Injectable } from "@nestjs/common";
import { webhookEvents, type WebhookEvent } from "@folio/contracts/integrations";
import { webhookDeliveries as deliveries, webhookSubscriptions as subscriptions } from "@folio/database/schema/integrations";
import { and, eq, sql } from "drizzle-orm";
import { Database, EventHandlers, JobQueues, WorkRefused, eventInstant, failureCode, log, type RecordHandler, type StoredEvent, type Transaction } from "../platform/public.js";

export const WEBHOOK_JOB = "integrations.webhook-delivery";
export interface WebhookJob {
  workspaceId: string;
  subscriptionId: string;
}

/** Where a webhook event comes from and how its record is read for the outside. The module that has both registers it. */
export interface WebhookSource {
  event: WebhookEvent;
  /** The outbox event behind it. */
  on: { type: string; version: number };
  recordType: "lead" | "contact" | "deal" | "ticket" | "meeting" | "invoice";
  /** The field of the event's payload with the record's ID. */
  recordKey: string;
  /** For an outbox event that says more than this one, such as any change of a status. */
  applies?(payload: Record<string, unknown>): boolean;
  /**
   * The record as the public API shows it, as it is now, or null when it is gone. Runs outside a unit of work and may
   * read every record of the workspace, whoever's it is: the webhook's Owner or Admin chose to send it.
   */
  read(workspaceId: string, subscriptionId: string, recordId: string): Promise<object | null>;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

class InvalidEvent extends WorkRefused {
  readonly code = "INVALID_EVENT";
}

/**
 * The webhook events this server can send. Each registered one gets a handler that writes a delivery for every webhook
 * that asked for the event, in the unit of work that marks the event as handled: none is lost and none doubled.
 */
@Injectable()
export class WebhookSources {
  private readonly sources = new Map<WebhookEvent, WebhookSource>();

  constructor(
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(Database) private readonly database: Database,
    @Inject(JobQueues) private readonly queues: JobQueues,
  ) {}

  /** At start-up only, like every event handler. */
  register(source: WebhookSource) {
    if (this.sources.has(source.event)) throw new Error(`Webhook event registered twice: ${source.event}`);
    this.sources.set(source.event, source);
    this.handlers.register({ name: handlerName(source.event), ...source.on, handle: (tx, event) => this.collect(tx, source, event) });
  }

  /** In the order of the closed list. */
  available(): WebhookEvent[] {
    return webhookEvents.filter((event) => this.sources.has(event));
  }

  find(event: string): WebhookSource | undefined {
    return this.sources.get(event as WebhookEvent);
  }

  /** The handlers whose events concern records of one kind. */
  handlersOf(recordType: string): RecordHandler[] {
    return [...this.sources.values()]
      .filter((source) => source.recordType === recordType)
      .map((source) => ({ name: handlerName(source.event), ...source.on, recordKey: source.recordKey }));
  }

  /** Asks the worker to send what is due. A failure is logged: the sweep asks again. */
  async request(job: WebhookJob) {
    try {
      await this.queues.restore({ name: WEBHOOK_JOB, jobId: `webhook-${job.subscriptionId}`, runAt: new Date(), data: { ...job } });
    } catch (error) {
      log.error("A webhook's deliveries could not be queued.", { errorCode: failureCode(error) });
    }
  }

  private async collect(tx: Transaction, source: WebhookSource, event: StoredEvent) {
    const { workspaceId } = event;
    const payload = (event.payload ?? {}) as Record<string, unknown>;
    const recordId = payload[source.recordKey];
    if (!workspaceId || typeof recordId !== "string" || !uuid.test(recordId)) throw new InvalidEvent("A webhook event without a workspace or record.");
    if (source.applies && !source.applies(payload)) return;
    const asked = await tx
      .select({ id: subscriptions.id })
      .from(subscriptions)
      .where(
        and(
          eq(subscriptions.workspaceId, workspaceId),
          sql`${source.event} = any(${subscriptions.events})`,
          // A webhook starts with what happens after it was made. Without this, a new release's handlers would send it the past month.
          sql`${subscriptions.createdAt} <= ${eventInstant(event.id)}`,
        ),
      );
    if (asked.length === 0) return;
    await tx.insert(deliveries).values(
      asked.map(({ id }) => ({
        workspaceId,
        subscriptionId: id,
        eventId: event.id,
        event: source.event,
        recordType: source.recordType,
        recordId,
        occurredAt: eventInstant(event.id),
        nextAttemptAt: sql`statement_timestamp()`,
      })),
    );
    this.database.afterCommit(async () => {
      for (const { id } of asked) await this.request({ workspaceId, subscriptionId: id });
    });
  }
}

/** Stored with every handled event, so it never changes. */
const handlerName = (event: WebhookEvent) => `integrations.webhook-${event.replace(".", "-")}`;
