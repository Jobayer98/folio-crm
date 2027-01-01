import { randomUUID } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { ListWebhookDeliveriesQuery, WebhookEvent } from "@folio/contracts/integrations";
import { webhookDeliveries as deliveries, webhookSubscriptions as subscriptions } from "@folio/database/schema/integrations";
import { and, asc, desc, eq, exists, inArray, lt, lte, notExists, notInArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Response } from "express";
import { append } from "../audit/public.js";
import {
  Database,
  Entitlements,
  Jobs,
  NotificationSubjects,
  Participants,
  Purges,
  RateLimiter,
  RunLater,
  SafeHttp,
  SafeHttpError,
  SealedSecretHolders,
  SecretVault,
  earlierEventWaits,
  notFound,
  type DescribedSubject,
  type ProviderEndpoint,
  type SealedSecret,
  type Transaction,
} from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { webhookPaused } from "./events.js";
import type { WebhookDelivery, WebhookDeliveryListResponse, WebhookTestResponse } from "./types.js";
import { afterFailure, answerError, webhookBody, webhookHost, webhookSignature } from "./webhook-rules.js";
import { WEBHOOK_JOB, WebhookSources, type WebhookJob } from "./webhook-sources.js";

/** The vault's purpose for a webhook's signing secret. */
export const WEBHOOK_SECRET = "webhook.subscription-secret";
/** Long after an attempt has ended: past this, the worker that made it died. */
const CLAIM_SECONDS = 60;
const TIMEOUT_MS = 10_000;
/** How long one job sends for one webhook before others get its place. */
const RUN_MS = 30_000;
/**
 * How many of a worker's few job slots webhooks may hold, and one workspace's: receivers decide how long a job takes,
 * and reminders and other customers' webhooks must not wait for slow ones.
 */
const SLOTS = 3;
const WORKSPACE_SLOTS = 2;
const TURN_SECONDS = 2;
const SWEEP_SECONDS = 15;
const SWEEP_BATCH = 500;
/** An earlier event of the record is still on its way through the outbox. */
const ORDER_WAIT_SECONDS = 5;

/**
 * How Folio calls a webhook. Each has a circuit of its own, so one that is down never stops another.
 */
export const webhookEndpoint = (name: string, url: string): ProviderEndpoint => ({
  provider: name,
  allowedHosts: [new URL(url).hostname],
  timeoutMs: TIMEOUT_MS,
  privatePath: true,
});

/** How one attempt ended. */
interface Attempt {
  statusCode: number | null;
  errorCode: string | null;
  durationMs: number;
}
type Pending = typeof deliveries.$inferSelect;
interface Claim {
  delivery: Pending;
  url: string;
  sealed: SealedSecret;
}
interface Target {
  workspaceId: string;
  subscriptionId: string;
  url: string;
  sealed: SealedSecret;
}

const sealedColumns = { keyVersion: subscriptions.keyVersion, wrappedKey: subscriptions.wrappedKey, nonce: subscriptions.nonce, ciphertext: subscriptions.ciphertext };
const now = sql`statement_timestamp()`;
const soon = (seconds: number) => sql`statement_timestamp() + make_interval(secs => ${seconds})`;

/**
 * Sends webhook deliveries (BR-INT-019 to BR-INT-021): each record's events in order, at least once, signed, with
 * retries, until the webhook works again or is paused. A request is never made inside a unit of work.
 */
@Injectable()
export class WebhookDeliveries implements OnModuleInit {
  /** The workspaces of the jobs this process runs now, one entry for each job. */
  private readonly running: string[] = [];

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(SafeHttp) private readonly http: SafeHttp,
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(Purges) private readonly purges: Purges,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(WebhookSources) private readonly sources: WebhookSources,
  ) {}

  onModuleInit() {
    this.jobs.handle({ name: WEBHOOK_JOB, run: (data) => this.runJob(data as WebhookJob) });
    this.jobs.every({ name: "integrations.webhook-sweep", everySeconds: SWEEP_SECONDS, run: () => this.sweep() });
    this.purges.register({ name: "integrations.webhook-deliveries", purgeExpired: (limit) => this.purgeExpired(limit) });
    this.participants.register(SealedSecretHolders, {
      name: "integrations.webhooks",
      impl: { name: "integrations.webhooks", rewrap: (limit, current) => this.rewrap(limit, current), countByVersion: () => this.countByVersion() },
    });
  }

  /** Queues the webhooks with something due: a retry whose time has come, or work whose job or worker was lost. */
  async sweep() {
    const held = new Set<string>();
    for (;;) {
      const due = await this.database.run({ systemJob: "webhook-delivery" }, (tx) =>
        tx
          .selectDistinct({ workspaceId: deliveries.workspaceId, subscriptionId: deliveries.subscriptionId })
          .from(deliveries)
          .innerJoin(subscriptions, and(eq(subscriptions.workspaceId, deliveries.workspaceId), eq(subscriptions.id, deliveries.subscriptionId)))
          .where(
            and(
              eq(deliveries.status, "PENDING"),
              lte(deliveries.nextAttemptAt, now),
              eq(subscriptions.status, "ACTIVE"),
              held.size > 0 ? notInArray(deliveries.workspaceId, [...held]) : undefined,
            ),
          )
          .limit(SWEEP_BATCH),
      );
      const waiting = await this.entitlements.heldAmong(due.map((job) => job.workspaceId), "api");
      for (const job of due) if (!waiting.has(job.workspaceId)) await this.sources.request(job);
      // A full batch with held workspaces in it may hide other webhooks behind them.
      if (waiting.size === 0 || due.length < SWEEP_BATCH) return;
      for (const workspaceId of waiting) held.add(workspaceId);
    }
  }

  /** `deliver` when a slot is free; otherwise the job gives up its place and comes back. */
  private async runJob(job: WebhookJob) {
    const { workspaceId } = job;
    if (this.running.length >= SLOTS || this.running.filter((one) => one === workspaceId).length >= WORKSPACE_SLOTS) throw new RunLater(TURN_SECONDS);
    this.running.push(workspaceId);
    try {
      await this.deliver(job);
    } finally {
      this.running.splice(this.running.indexOf(workspaceId), 1);
    }
  }

  /**
   * Sends what is due for one webhook, oldest first. Stops at the first failure: the others would most likely fail too,
   * each after a full timeout, while other webhooks wait. The sweep brings them back.
   */
  async deliver(job: WebhookJob, until = Date.now() + RUN_MS) {
    while (Date.now() < until) {
      if (await this.entitlements.isHeld(job.workspaceId, undefined, "api")) return;
      const claim = await this.claim(job);
      if (claim === "NOTHING_DUE") return;
      if (claim === "NOT_YET") continue;
      if (!(await this.attempt(claim))) return;
    }
  }

  /** A signed message about no record, sent now, also to a paused webhook. It is logged and counts for nothing else. */
  async test(actor: ActorContext, res: Response, id: string): Promise<WebhookTestResponse> {
    await this.limiter.limit(res, { name: "webhook-test", key: `integrations:webhook-test:${actor.membershipId}`, max: 10, windowSeconds: 600, failClosed: true });
    const { workspaceId } = actor;
    const [webhook] = await this.database.run({ workspaceId }, (tx) =>
      tx.select({ url: subscriptions.url, ...sealedColumns }).from(subscriptions).where(this.mine(workspaceId, id)),
    );
    if (!webhook) throw notFound();
    const { url, ...sealed } = webhook;
    const [eventId, occurredAt] = [randomUUID(), new Date()];
    const body = webhookBody({ eventId, event: "webhook.test", occurredAt, data: { message: "This is a test from Folio." } });
    // A circuit of its own: a webhook just repaired can be tested at once.
    const outcome = await this.send({ workspaceId, subscriptionId: id, url, sealed }, body, "webhook-test");
    const attempt = "retryAt" in outcome ? { statusCode: null, errorCode: "THROTTLED", durationMs: 0 } : outcome;
    const delivered = attempt.errorCode === null;
    await this.database.run({ workspaceId }, async (tx) => {
      // Deleted while the test was under way: there is no log any more.
      const [still] = await tx.select({ id: subscriptions.id }).from(subscriptions).where(this.mine(workspaceId, id)).for("key share");
      if (!still) return;
      await tx.insert(deliveries).values({ workspaceId, subscriptionId: id, eventId, event: "webhook.test", occurredAt, ...ended(attempt) });
    });
    return { data: { delivered, ...attempt } };
  }

  /** The log of one webhook, newest first. A record's name is there for a reader who may see the record now. */
  async list(actor: ActorContext, id: string, query: ListWebhookDeliveriesQuery): Promise<WebhookDeliveryListResponse> {
    const { workspaceId } = actor;
    const limit = query.limit ?? 25;
    const filter = `webhook-deliveries:${id}:${query.status ?? ""}`;
    const position = query.cursor ? decodeCursor(query.cursor, workspaceId, filter) : undefined;
    return this.database.run({ workspaceId }, async (tx) => {
      const [webhook] = await tx.select({ id: subscriptions.id }).from(subscriptions).where(this.mine(workspaceId, id));
      if (!webhook) throw notFound();
      const rows = await tx
        .select({ row: deliveries, position: microseconds(deliveries.createdAt) })
        .from(deliveries)
        .where(
          and(
            eq(deliveries.workspaceId, workspaceId),
            eq(deliveries.subscriptionId, id),
            query.status ? eq(deliveries.status, query.status) : undefined,
            position ? sql`(${deliveries.createdAt}, ${deliveries.id}) < (${position.at}::timestamptz, ${position.id}::uuid)` : undefined,
          ),
        )
        .orderBy(desc(deliveries.createdAt), desc(deliveries.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page.at(-1);
      const names = await this.describe(tx, actor, page.map(({ row }) => row));
      return {
        data: page.map(({ row }) => deliveryView(row, names.get(`${row.recordType}:${row.recordId}`))),
        nextCursor: rows.length > limit && last ? encodeCursor(workspaceId, filter, { at: last.position, id: last.row.id }) : null,
      };
    });
  }

  /**
   * Takes the next due delivery with no earlier undelivered event of its record before it. Taking it moves its time
   * ahead, so no other worker takes it meanwhile, and it comes back by itself when this one dies.
   */
  private claim({ workspaceId, subscriptionId }: WebhookJob): Promise<Claim | "NOTHING_DUE" | "NOT_YET"> {
    const earlier = alias(deliveries, "earlier");
    const undelivered = (tx: Transaction) =>
      tx
        .select({ one: sql`1` })
        .from(earlier)
        .where(
          and(
            eq(earlier.workspaceId, deliveries.workspaceId),
            eq(earlier.subscriptionId, deliveries.subscriptionId),
            eq(earlier.recordId, deliveries.recordId),
            eq(earlier.status, "PENDING"),
            sql`(${earlier.occurredAt}, ${earlier.eventId}) < (${deliveries.occurredAt}, ${deliveries.eventId})`,
          ),
        );
    return this.database.run({ workspaceId }, async (tx) => {
      const [webhook] = await tx
        .select({ url: subscriptions.url, status: subscriptions.status, ...sealedColumns })
        .from(subscriptions)
        .where(this.mine(workspaceId, subscriptionId))
        .for("key share");
      if (webhook?.status !== "ACTIVE") return "NOTHING_DUE";
      const [delivery] = await tx
        .select()
        .from(deliveries)
        .where(
          and(
            eq(deliveries.workspaceId, workspaceId),
            eq(deliveries.subscriptionId, subscriptionId),
            eq(deliveries.status, "PENDING"),
            lte(deliveries.nextAttemptAt, now),
            notExists(undelivered(tx)),
          ),
        )
        .orderBy(asc(deliveries.occurredAt), asc(deliveries.eventId))
        .limit(1)
        .for("update", { of: deliveries, skipLocked: true });
      if (!delivery?.recordId || !delivery.recordType) return "NOTHING_DUE";
      // The outbox first, then the deliveries once more: an earlier event that left the outbox after the search above has
      // its delivery by now, and would be in neither.
      const early =
        (await earlierEventWaits(tx, workspaceId, { id: delivery.eventId, recordId: delivery.recordId }, this.sources.handlersOf(delivery.recordType))) ||
        (await tx.select({ id: deliveries.id }).from(deliveries).where(and(this.pending(workspaceId, delivery.id), exists(undelivered(tx))))).length > 0;
      await tx
        .update(deliveries)
        .set({ nextAttemptAt: soon(early ? ORDER_WAIT_SECONDS : CLAIM_SECONDS) })
        .where(this.pending(workspaceId, delivery.id));
      if (early) return "NOT_YET";
      const { url, status: _status, ...sealed } = webhook;
      return { delivery, url, sealed };
    });
  }

  /** One attempt with the record as it is now. True when it was delivered. */
  private async attempt({ delivery, url, sealed }: Claim): Promise<boolean> {
    const { workspaceId, subscriptionId } = delivery;
    const source = this.sources.find(delivery.event);
    // A release that no longer has the event: it waits, and the log keeps it for its 30 days.
    if (!source || !delivery.recordId) return false;
    const data = await source.read(workspaceId, subscriptionId, delivery.recordId);
    const body = webhookBody({ eventId: delivery.eventId, event: delivery.event as WebhookEvent, occurredAt: delivery.occurredAt, data });
    const outcome = await this.send({ workspaceId, subscriptionId, url, sealed }, body, "webhook");
    if ("retryAt" in outcome) {
      // Not sent, so not an attempt: the webhook asked for a pause, or its circuit is open.
      await this.database.run({ workspaceId }, (tx) => tx.update(deliveries).set({ nextAttemptAt: outcome.retryAt }).where(this.pending(workspaceId, delivery.id)));
      return false;
    }
    await this.record(delivery, outcome);
    return outcome.errorCode === null;
  }

  private async send(target: Target, body: string, name: "webhook" | "webhook-test"): Promise<Attempt | { retryAt: Date }> {
    const secret = this.vault.open({ workspaceId: target.workspaceId, purpose: WEBHOOK_SECRET, recordId: target.subscriptionId }, target.sealed);
    const started = Date.now();
    const took = () => Date.now() - started;
    try {
      const response = await this.http.request(webhookEndpoint(`${name}-${target.subscriptionId}`, target.url), {
        method: "POST",
        url: target.url,
        headers: { "Content-Type": "application/json", "Folio-Signature": webhookSignature(secret.toString("utf8"), body, new Date()) },
        body,
      });
      return { statusCode: response.status, errorCode: answerError(response.status), durationMs: took() };
    } catch (error) {
      if (!(error instanceof SafeHttpError)) throw error;
      if (error.retryAt) return { retryAt: error.retryAt };
      return { statusCode: null, errorCode: error.code, durationMs: took() };
    } finally {
      secret.fill(0);
    }
  }

  /** Writes how an attempt ended, and what follows: nothing, the next attempt, or the end of all until someone resumes. */
  private async record(delivery: Pending, attempt: Attempt) {
    const { workspaceId, subscriptionId } = delivery;
    const failed = attempt.errorCode !== null;
    await this.database.run({ workspaceId }, async (tx) => {
      const [webhook] = await tx
        .select({ url: subscriptions.url, status: subscriptions.status, failureCount: subscriptions.failureCount })
        .from(subscriptions)
        .where(this.mine(workspaceId, subscriptionId))
        .for("no key update");
      if (!webhook) return;
      const { rowCount } = await tx.update(deliveries).set({ ...ended(attempt), nextAttemptAt: null }).where(this.pending(workspaceId, delivery.id));
      // Another worker took it over and has written its own result.
      if (!rowCount) return;
      const failureCount = failed ? webhook.failureCount + 1 : 0;
      const next = failed ? afterFailure({ retry: delivery.retry, failingSince: delivery.failingSince, failuresInARow: failureCount }, new Date()) : null;
      const pauses = next?.pause === true && webhook.status === "ACTIVE";
      await tx
        .update(subscriptions)
        .set({
          failureCount,
          lastAttemptAt: now,
          lastStatusCode: attempt.statusCode,
          lastErrorCode: attempt.errorCode,
          ...(pauses ? { status: "PAUSED" as const, pausedAt: now, version: sql`${subscriptions.version} + 1`, updatedAt: now } : {}),
        })
        .where(this.mine(workspaceId, subscriptionId));
      if (!next) return;
      await tx.insert(deliveries).values({
        workspaceId,
        subscriptionId,
        eventId: delivery.eventId,
        event: delivery.event,
        recordType: delivery.recordType,
        recordId: delivery.recordId,
        // Copied in the database: a JavaScript date would round it and could change the order.
        occurredAt: sql`(select ${deliveries.occurredAt} from ${deliveries} where ${deliveries.id} = ${delivery.id})`,
        attempt: delivery.attempt + 1,
        retry: delivery.retry + 1,
        failingSince: next.pause ? delivery.failingSince : next.failingSince,
        nextAttemptAt: next.pause ? now : next.nextAttemptAt,
      });
      if (!pauses) return;
      await append(tx, { type: "SYSTEM", workspaceId }, {
        action: "webhook.paused",
        entityType: "webhook",
        entityId: subscriptionId,
        changes: { address: webhookHost(webhook.url), status: { old: "ACTIVE", new: "PAUSED" } },
      });
      await webhookPaused(tx, { webhookId: subscriptionId });
    });
  }

  private async describe(tx: Transaction, actor: ActorContext, rows: readonly Pending[]): Promise<Map<string, DescribedSubject>> {
    const found = new Map<string, DescribedSubject>();
    for (const { impl } of this.participants.list(NotificationSubjects)) {
      const ids = new Set(rows.flatMap((row) => (row.recordType === impl.type && row.recordId ? [row.recordId] : [])));
      if (ids.size === 0) continue;
      for (const subject of await impl.describe(tx, actor, [...ids])) found.set(`${impl.type}:${subject.id}`, subject);
    }
    return found;
  }

  /** Attempts of more than 30 days ago (BR-INT-021), and what a webhook paused that long never sent. */
  private purgeExpired(limit: number) {
    return this.database.run({ systemJob: "purge-expired" }, async (tx) => {
      const old = tx.select({ id: deliveries.id }).from(deliveries).where(sql`${deliveries.createdAt} < now() - interval '30 days'`).limit(limit);
      return (await tx.delete(deliveries).where(inArray(deliveries.id, old))).rowCount ?? 0;
    });
  }

  private rewrap(limit: number, current: number) {
    return this.database.run({ systemJob: "secrets-rewrap" }, async (tx) => {
      const rows = await tx
        .select({ id: subscriptions.id, workspaceId: subscriptions.workspaceId, ...sealedColumns })
        .from(subscriptions)
        .where(lt(subscriptions.keyVersion, current))
        .limit(limit)
        .for("update", { skipLocked: true });
      for (const { id, workspaceId, ...stored } of rows) {
        const sealed = this.vault.rewrap({ workspaceId, purpose: WEBHOOK_SECRET, recordId: id }, stored);
        await tx.update(subscriptions).set({ keyVersion: sealed.keyVersion, wrappedKey: sealed.wrappedKey }).where(this.mine(workspaceId, id));
      }
      return rows.length;
    });
  }

  private countByVersion(): Promise<Record<number, number>> {
    return this.database.run({ systemJob: "secrets-rewrap" }, async (tx) => {
      const rows = await tx.select({ version: subscriptions.keyVersion, count: sql<number>`count(*)::int` }).from(subscriptions).groupBy(subscriptions.keyVersion);
      return Object.fromEntries(rows.map((row) => [row.version, row.count]));
    });
  }

  private mine(workspaceId: string, id: string) {
    return and(eq(subscriptions.workspaceId, workspaceId), eq(subscriptions.id, id));
  }

  private pending(workspaceId: string, id: string) {
    return and(eq(deliveries.workspaceId, workspaceId), eq(deliveries.id, id), eq(deliveries.status, "PENDING"));
  }
}

const ended = ({ statusCode, errorCode, durationMs }: Attempt) => ({
  status: errorCode === null ? ("DELIVERED" as const) : ("FAILED" as const),
  statusCode,
  errorCode,
  durationMs,
  attemptedAt: now,
  deliveredAt: errorCode === null ? now : null,
});

function deliveryView(row: Pending, subject: DescribedSubject | undefined): WebhookDelivery {
  return {
    id: row.id,
    eventId: row.eventId,
    event: row.event as WebhookDelivery["event"],
    record: row.recordType && row.recordId ? { type: row.recordType, id: row.recordId, name: subject?.title ?? null } : null,
    attempt: row.attempt,
    status: row.status,
    statusCode: row.statusCode,
    errorCode: row.errorCode,
    durationMs: row.durationMs,
    occurredAt: row.occurredAt.toISOString(),
    attemptedAt: row.attemptedAt?.toISOString() ?? null,
    nextAttemptAt: row.nextAttemptAt?.toISOString() ?? null,
  };
}
