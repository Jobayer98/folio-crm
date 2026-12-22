import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { integrationAccountRoutes as routes, integrationConnections as connections } from "@folio/database/schema/integrations";
import { and, eq, ne, sql } from "drizzle-orm";
import { append, type AuditActor } from "../audit/public.js";
import { Database, EventHandlers, JobQueues, Jobs, Participants, RedisConnection, apiError, failureCode, log, notFound, type StoredEvent, type Transaction } from "../platform/public.js";
import { membershipDeactivatedEvent, type ActorContext, type MembershipDeactivatedPayloadV1 } from "../tenancy/public.js";
import { Connections } from "./connections.js";
import { Credentials } from "./credentials.js";
import { ConnectionListeners } from "./listeners.js";
import { manager } from "./oauth.js";
import { IntegrationProviders } from "./registry.js";

export const REVOKE_JOB = "integrations.revoke";
/** Tries at the provider before the tokens are deleted anyway (BR-INT-011). */
const REVOKE_TRIES = 5;

const revoked = () => apiError(409, "CONNECTION_REVOKED", "This connection is already disconnected.");
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This connection changed since you loaded it. Reload and try again.");

/**
 * Disconnecting (Integrations §12). Intake stops at once: in one transaction the connection is REVOKED, its routes
 * released and its signing secrets deleted. Revocation at the provider runs afterwards as a job with retries and never
 * blocks the disconnect; whatever its outcome, the remaining tokens are then deleted (BR-INT-011).
 */
@Injectable()
export class Disconnections implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Credentials) private readonly credentials: Credentials,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(Connections) private readonly connections: Connections,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
  ) {}

  onModuleInit() {
    this.jobs.handle({ name: REVOKE_JOB, run: (data) => this.revoke(data as { workspaceId: string; connectionId: string }) });
    this.handlers.register({ name: "integrations.personal-disconnect", ...membershipDeactivatedEvent, handle: (tx, event) => this.disconnectPersonal(tx, event) });
  }

  async disconnect(actor: ActorContext, connectionId: string, expectedVersion: number) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const [row] = await tx
        .select({ status: connections.status, version: connections.version })
        .from(connections)
        .where(and(eq(connections.workspaceId, caller.workspaceId), eq(connections.id, connectionId)))
        .for("update");
      if (!row) throw notFound();
      if (row.status === "REVOKED") throw revoked();
      if (row.version !== expectedVersion) throw versionConflict();
      await this.revokeIn(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, connectionId);
    });
    return this.connections.get(actor, connectionId);
  }

  /**
   * Disconnects in the caller's unit of work, which has authorized it: the connection is REVOKED, its routes released,
   * its signing secrets deleted, listeners told, and revocation at the provider queued for after the commit. Throws
   * 404 for an unknown connection and 409 for one already disconnected.
   */
  async revokeIn(tx: Transaction, actor: AuditActor, connectionId: string) {
    const { workspaceId } = actor;
    const [row] = await tx
      .select({ status: connections.status, provider: connections.provider, displayName: connections.displayName })
      .from(connections)
      .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)))
      .for("update");
    if (!row) throw notFound();
    if (row.status === "REVOKED") throw revoked();
    await tx
      .update(connections)
      .set({
        status: "REVOKED",
        statusReason: null,
        revokedAt: sql`statement_timestamp()`,
        version: sql`${connections.version} + 1`,
        updatedAt: sql`statement_timestamp()`,
      })
      .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)));
    await tx
      .update(routes)
      .set({ status: "RELEASED", releasedAt: sql`statement_timestamp()` })
      .where(and(eq(routes.workspaceId, workspaceId), eq(routes.connectionId, connectionId), eq(routes.status, "ACTIVE")));
    await this.credentials.remove(tx, workspaceId, connectionId, [
      "webhook.signing-secret",
      "webhook.signing-secret.previous",
      "webhook.shared-key",
      "webhook.shared-key.previous",
    ]);
    await append(tx, actor, {
      action: "integration.disconnected",
      entityType: "integration",
      entityId: connectionId,
      changes: { provider: row.provider, displayName: row.displayName, status: { old: row.status, new: "REVOKED" } },
    });
    for (const listener of this.participants.list(ConnectionListeners)) await listener.impl.disconnected(tx, { workspaceId, connectionId, actor });
    if ((await this.credentials.stamped(tx, workspaceId, connectionId, ["oauth.access", "oauth.refresh"])).size === 0) return;
    this.database.afterCommit(async () => {
      try {
        await this.queues.schedule({ name: REVOKE_JOB, jobId: `revoke-${connectionId}`, runAt: new Date(), data: { workspaceId, connectionId } });
      } catch (error) {
        // The disconnect stands; the tokens stay sealed and unused until revocation is run again.
        log.error("Revocation could not be queued.", { errorCode: failureCode(error) });
      }
    });
  }

  /**
   * BR-INT-018: a deactivated member's personal connections are disconnected, in the event's unit of work, with the
   * system as the actor.
   */
  private async disconnectPersonal(tx: Transaction, event: StoredEvent) {
    const payload = (event.payload ?? {}) as Partial<MembershipDeactivatedPayloadV1>;
    if (!event.workspaceId || typeof payload.membershipId !== "string") return;
    const owned = await tx
      .select({ id: connections.id })
      .from(connections)
      .where(
        and(
          eq(connections.workspaceId, event.workspaceId),
          eq(connections.scope, "PERSONAL"),
          eq(connections.ownerMembershipId, payload.membershipId),
          ne(connections.status, "REVOKED"),
        ),
      );
    for (const { id } of owned) await this.revokeIn(tx, { type: "SYSTEM", workspaceId: event.workspaceId }, id);
  }

  /** The revocation job. Never uses the tokens for anything else; deletes them once done or out of tries. */
  async revoke({ workspaceId, connectionId }: { workspaceId: string; connectionId: string }) {
    const state = await this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx
        .select({ status: connections.status, provider: connections.provider, grantId: connections.grantId, accountId: connections.externalAccountId })
        .from(connections)
        .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)));
      if (row?.status !== "REVOKED") return null;
      const sharing = row.grantId
        ? await tx
            .select({ id: connections.id })
            .from(connections)
            .where(and(eq(connections.workspaceId, workspaceId), eq(connections.grantId, row.grantId), ne(connections.status, "REVOKED")))
        : [];
      const tokens = await this.credentials.open(tx, workspaceId, connectionId, ["oauth.access", "oauth.refresh"]);
      return { ...row, shared: sharing.length > 0, access: tokens.get("oauth.access")?.toString(), refresh: tokens.get("oauth.refresh")?.toString() };
    });
    if (!state || (!state.access && !state.refresh)) return;
    const adapter = this.providers.registered(state.provider)?.adapter;
    const tries = await this.redis.client.incr(`integrations:revoke:${connectionId}`);
    await this.redis.client.expire(`integrations:revoke:${connectionId}`, 86_400);
    try {
      if (adapter?.subscriptions && state.access && state.accountId) await adapter.subscriptions.unsubscribe(state.access, state.accountId);
      // A grant still held by another connection is revoked with the last one (D127).
      if (!state.shared && adapter?.authorizer?.revoke) {
        await adapter.authorizer.revoke({
          ...(state.access ? { accessToken: state.access } : {}),
          ...(state.refresh ? { refreshToken: state.refresh } : {}),
        });
      }
    } catch (error) {
      if (tries < REVOKE_TRIES) throw error;
      log.error("Revocation at the provider failed; deleting the tokens anyway.", { errorCode: failureCode(error) });
    }
    await this.database.run({ workspaceId }, (tx) => this.credentials.remove(tx, workspaceId, connectionId, ["oauth.access", "oauth.refresh"]));
  }
}
