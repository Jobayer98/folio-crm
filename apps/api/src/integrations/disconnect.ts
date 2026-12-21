import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { integrationAccountRoutes as routes, integrationConnections as connections } from "@folio/database/schema/integrations";
import { and, eq, ne, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, JobQueues, Jobs, RedisConnection, apiError, failureCode, log, notFound } from "../platform/public.js";
import type { ActorContext } from "../tenancy/public.js";
import { Connections } from "./connections.js";
import { Credentials } from "./credentials.js";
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
  ) {}

  onModuleInit() {
    this.jobs.handle({ name: REVOKE_JOB, run: (data) => this.revoke(data as { workspaceId: string; connectionId: string }) });
  }

  async disconnect(actor: ActorContext, connectionId: string, expectedVersion: number) {
    const tokens = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const [row] = await tx
        .select({ status: connections.status, version: connections.version, provider: connections.provider, displayName: connections.displayName })
        .from(connections)
        .where(and(eq(connections.workspaceId, caller.workspaceId), eq(connections.id, connectionId)))
        .for("update");
      if (!row) throw notFound();
      if (row.status === "REVOKED") throw revoked();
      if (row.version !== expectedVersion) throw versionConflict();
      await tx
        .update(connections)
        .set({
          status: "REVOKED",
          statusReason: null,
          revokedAt: sql`statement_timestamp()`,
          version: sql`${connections.version} + 1`,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(and(eq(connections.workspaceId, caller.workspaceId), eq(connections.id, connectionId)));
      await tx
        .update(routes)
        .set({ status: "RELEASED", releasedAt: sql`statement_timestamp()` })
        .where(and(eq(routes.workspaceId, caller.workspaceId), eq(routes.connectionId, connectionId), eq(routes.status, "ACTIVE")));
      await this.credentials.remove(tx, caller.workspaceId, connectionId, [
        "webhook.signing-secret",
        "webhook.signing-secret.previous",
        "webhook.shared-key",
        "webhook.shared-key.previous",
      ]);
      await append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, {
        action: "integration.disconnected",
        entityType: "integration",
        entityId: connectionId,
        changes: { provider: row.provider, displayName: row.displayName, status: { old: row.status, new: "REVOKED" } },
      });
      return (await this.credentials.stamped(tx, caller.workspaceId, connectionId, ["oauth.access", "oauth.refresh"])).size > 0;
    });
    if (tokens) {
      try {
        await this.queues.schedule({
          name: REVOKE_JOB,
          jobId: `revoke-${connectionId}`,
          runAt: new Date(),
          data: { workspaceId: actor.workspaceId, connectionId },
        });
      } catch (error) {
        // The disconnect stands; the tokens stay sealed and unused until revocation is run again.
        log.error("Revocation could not be queued.", { errorCode: failureCode(error) });
      }
    }
    return this.connections.get(actor, connectionId);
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
