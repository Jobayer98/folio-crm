import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { CreateWebhookSubscriptionInput, UpdateWebhookSubscriptionInput, WebhookEvent } from "@folio/contracts/integrations";
import { webhookDeliveries as deliveries, webhookSubscriptions as subscriptions } from "@folio/database/schema/integrations";
import { and, desc, eq, sql } from "drizzle-orm";
import type { Response } from "express";
import { append } from "../audit/public.js";
import { Database, Entitlements, RateLimiter, SafeHttp, SafeHttpError, SecretVault, apiError, idempotent, notFound, type Transaction } from "../platform/public.js";
import { MemberDirectory, can, resolveActor, type ActorContext } from "../tenancy/public.js";
import type { WebhookSubscription, WebhookSubscriptionListResponse, WebhookSubscriptionResponse } from "./types.js";
import { WEBHOOK_SECRET, webhookEndpoint } from "./webhook-deliveries.js";
import { newWebhookSecret, webhookHost } from "./webhook-rules.js";
import { WebhookSources } from "./webhook-sources.js";

/** BR-INT-022, while no plan says otherwise. */
export const MAX_WEBHOOKS = 10;

const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This webhook changed since you loaded it. Reload and try again.");
const badUrl = (message: string) => apiError(400, "INVALID_INPUT", "Check the details and try again.", { url: message });

/** Everything a list may show: never the sealed secret. */
const columns = {
  id: subscriptions.id,
  url: subscriptions.url,
  events: subscriptions.events,
  status: subscriptions.status,
  failureCount: subscriptions.failureCount,
  pausedAt: subscriptions.pausedAt,
  lastAttemptAt: subscriptions.lastAttemptAt,
  lastStatusCode: subscriptions.lastStatusCode,
  lastErrorCode: subscriptions.lastErrorCode,
  createdBy: subscriptions.createdByMembershipId,
  createdAt: subscriptions.createdAt,
  version: subscriptions.version,
};

/** Re-reads the caller inside the unit of work: a role taken away since the request began stops the change. */
async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await resolveActor(tx, actor);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  if (!can(caller, "integrations.manage")) throw apiError(403, "FORBIDDEN", "Only owners and admins can manage webhooks.");
  return caller;
}
const member = (caller: ActorContext) => ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;
const same = (left: readonly string[], right: readonly string[]) => left.length === right.length && left.every((value) => right.includes(value));

/** The workspace's outbound webhooks: where events go, which ones, and starting a paused one again. */
@Injectable()
export class WebhookSubscriptions {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Inject(SafeHttp) private readonly http: SafeHttp,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(WebhookSources) private readonly sources: WebhookSources,
  ) {}

  async list(actor: ActorContext): Promise<WebhookSubscriptionListResponse> {
    const { rows, limit } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => ({
      rows: await tx.select(columns).from(subscriptions).where(eq(subscriptions.workspaceId, actor.workspaceId)).orderBy(desc(subscriptions.createdAt), desc(subscriptions.id)),
      limit: (await this.entitlements.limit(tx, actor.workspaceId, "api_keys")) ?? MAX_WEBHOOKS,
    }));
    return { data: await this.views(actor, rows), limit, availableEvents: this.sources.available() };
  }

  /**
   * Creates a webhook. The signing secret is in this response only: a repeat with the same Idempotency-Key returns the
   * webhook with `signingSecret` null, because the secret is never stored readable.
   */
  async create(actor: ActorContext, res: Response, input: CreateWebhookSubscriptionInput, key: string) {
    this.assertAvailable(input.events);
    await this.assertReachable(actor, res, input.url);
    let secret: string | null = null;
    const result = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const { workspaceId } = caller;
      const scope = { kind: "MEMBERSHIP", id: caller.membershipId, workspaceId } as const;
      return idempotent(tx, { scope, operation: "createWebhook", key, input }, async () => {
        // Counting and adding happen one at a time per workspace, or two requests could both take the last place.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`integrations:webhooks:${workspaceId}`}, 0))`);
        const count = () => tx.$count(subscriptions, eq(subscriptions.workspaceId, workspaceId));
        const planned = await this.entitlements.check(tx, workspaceId, "api_keys", count);
        if (!planned && (await count()) >= MAX_WEBHOOKS) {
          throw apiError(409, "WEBHOOK_LIMIT", `A workspace can have ${MAX_WEBHOOKS} webhooks. Delete one you no longer use.`);
        }
        const id = randomUUID();
        secret = newWebhookSecret();
        const sealed = this.vault.seal({ workspaceId, purpose: WEBHOOK_SECRET, recordId: id }, Buffer.from(secret, "utf8"));
        await tx.insert(subscriptions).values({ id, workspaceId, url: input.url, events: input.events, ...sealed, createdByMembershipId: caller.membershipId });
        await append(tx, member(caller), {
          action: "webhook.created",
          entityType: "webhook",
          entityId: id,
          changes: { address: webhookHost(input.url), events: input.events.join(", ") },
        });
        return { status: 201, body: { webhookId: id } };
      });
    });
    return { status: result.status, body: { data: { webhook: await this.get(actor, result.body.webhookId), signingSecret: secret } } };
  }

  /** Changes the address or the events. The secret stays, and so does what waits: it goes to the new address. */
  async update(actor: ActorContext, res: Response, id: string, input: UpdateWebhookSubscriptionInput): Promise<WebhookSubscriptionResponse> {
    if (input.url) await this.assertReachable(actor, res, input.url);
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const row = await this.lock(tx, caller, id, input.expectedVersion);
      const url = input.url ?? row.url;
      const events = input.events ?? row.events;
      // An event it already had stays allowed, though this server no longer offers it.
      this.assertAvailable(events.filter((event) => !row.events.includes(event)));
      if (url === row.url && same(events, row.events)) return;
      await tx.update(subscriptions).set({ url, events, version: row.version + 1, updatedAt: sql`statement_timestamp()` }).where(mine(caller, id));
      await append(tx, member(caller), {
        action: "webhook.updated",
        entityType: "webhook",
        entityId: id,
        changes: {
          // A new path on the same host is a change of address too.
          ...(url === row.url ? {} : { address: { old: webhookHost(row.url), new: webhookHost(url) } }),
          ...(same(events, row.events) ? {} : { events: { old: row.events.join(", "), new: events.join(", ") } }),
        },
      });
    });
    return { data: await this.get(actor, id) };
  }

  /** Removes the webhook with its secret, its log and what still waits. */
  async delete(actor: ActorContext, id: string): Promise<void> {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const [row] = await tx.delete(subscriptions).where(mine(caller, id)).returning({ url: subscriptions.url });
      if (!row) throw notFound();
      await append(tx, member(caller), { action: "webhook.deleted", entityType: "webhook", entityId: id, changes: { address: webhookHost(row.url) } });
    });
  }

  /** Starts a paused webhook again: everything undelivered is due now, each record's oldest event first, with a fresh day of retries. */
  async resume(actor: ActorContext, id: string, expectedVersion: number): Promise<WebhookSubscriptionResponse> {
    const { workspaceId } = actor;
    await this.database.run({ workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const row = await this.lock(tx, caller, id, expectedVersion);
      if (row.status !== "PAUSED") throw apiError(409, "WEBHOOK_NOT_PAUSED", "This webhook is not paused.");
      await tx
        .update(subscriptions)
        .set({ status: "ACTIVE", pausedAt: null, failureCount: 0, version: row.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(mine(caller, id));
      await tx
        .update(deliveries)
        .set({ retry: 0, failingSince: null, nextAttemptAt: sql`statement_timestamp()` })
        .where(and(eq(deliveries.workspaceId, workspaceId), eq(deliveries.subscriptionId, id), eq(deliveries.status, "PENDING")));
      await append(tx, member(caller), { action: "webhook.resumed", entityType: "webhook", entityId: id, changes: { status: { old: "PAUSED", new: "ACTIVE" } } });
      this.database.afterCommit(() => this.sources.request({ workspaceId, subscriptionId: id }));
    });
    return { data: await this.get(actor, id) };
  }

  /** Only events this server can send: one that never comes would look like a webhook that does not work. */
  private assertAvailable(events: readonly string[]) {
    const missing = events.filter((event) => !this.sources.find(event));
    if (missing.length > 0) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { events: `Not available yet: ${missing.join(", ")}.` });
  }

  /** Refuses an address whose name leads to a private system or nowhere. Limited, because each call asks the DNS. */
  private async assertReachable(actor: ActorContext, res: Response, url: string) {
    await this.limiter.limit(res, { name: "webhook-address", key: `integrations:webhook-address:${actor.membershipId}`, max: 30, windowSeconds: 600, failClosed: true });
    try {
      await this.http.assertAllowed(webhookEndpoint("webhook-check", url), url);
    } catch (error) {
      if (!(error instanceof SafeHttpError)) throw error;
      throw badUrl(error.code === "UPSTREAM_ERROR" || error.code === "TIMEOUT" ? "This address could not be found. Check its spelling." : "Use a public address that Folio can reach.");
    }
  }

  private async lock(tx: Transaction, caller: ActorContext, id: string, expectedVersion: number) {
    const [row] = await tx.select(columns).from(subscriptions).where(mine(caller, id)).for("no key update");
    if (!row) throw notFound();
    if (row.version !== expectedVersion) throw versionConflict();
    return row;
  }

  private async get(actor: ActorContext, id: string): Promise<WebhookSubscription> {
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) => tx.select(columns).from(subscriptions).where(mine(actor, id)));
    const [view] = await this.views(actor, rows);
    if (!view) throw notFound();
    return view;
  }

  private async views(actor: ActorContext, rows: readonly Row[]): Promise<WebhookSubscription[]> {
    const creators = await this.members.describeMembers(actor, rows.map((row) => row.createdBy));
    return rows.map((row) => ({
      id: row.id,
      url: row.url,
      events: row.events as WebhookEvent[],
      status: row.status,
      failureCount: row.failureCount,
      pausedAt: row.pausedAt?.toISOString() ?? null,
      lastAttemptAt: row.lastAttemptAt?.toISOString() ?? null,
      lastStatusCode: row.lastStatusCode,
      lastErrorCode: row.lastErrorCode,
      createdBy: { membershipId: row.createdBy, name: creators.get(row.createdBy)?.name ?? "Unknown member" },
      createdAt: row.createdAt.toISOString(),
      version: row.version,
    }));
  }
}

type Row = Pick<typeof subscriptions.$inferSelect, Exclude<keyof typeof columns, "createdBy">> & { createdBy: string };
const mine = (actor: ActorContext, id: string) => and(eq(subscriptions.workspaceId, actor.workspaceId), eq(subscriptions.id, id));
