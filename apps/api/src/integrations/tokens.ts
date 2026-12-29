import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { integrationConnections as connections, integrationCredentials as credentialRows } from "@folio/database/schema/integrations";
import { and, eq, ne, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { connectionAttention } from "./events.js";
import { Database, RedisConnection, apiError } from "../platform/public.js";
import { Credentials } from "./credentials.js";
import { GrantRefused } from "./ports.js";
import { IntegrationProviders } from "./registry.js";

/** A token expiring within this is refreshed before use (Integrations §12). */
const REFRESH_AHEAD_MS = 5 * 60_000;
/** The refresh lock (single flight per connection). */
const LOCK_MS = 60_000;
const POLL_MS = 50;

/** Staff switched the provider off for now. The connection keeps its status and goes on once it is back (BR-OPS-032). */
const providerOff = () => apiError(409, "PROVIDER_DISABLED", "Folio has switched this provider off for now.");
/** The connection does not make provider calls now (BR-INT-004), or it needs reauthorizing. */
export const connectionInactive = () => apiError(409, "CONNECTION_INACTIVE", "This connection is not active.");

/**
 * Access tokens for provider calls. A token close to expiry is refreshed once per connection however many calls need it
 * (a Redis lock), and the new tokens are written only if nobody wrote since they were read (compare-and-set), so two
 * refreshes never overwrite each other (TM-87). A refused refresh moves every connection of the grant to NEEDS_REAUTH.
 */
@Injectable()
export class AccessTokens {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
    @Inject(Credentials) private readonly credentials: Credentials,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
  ) {}

  /** A usable access token, refreshed first when needed. Call outside any transaction. */
  async access(workspaceId: string, connectionId: string): Promise<string> {
    const deadline = Date.now() + LOCK_MS * 2;
    for (;;) {
      const current = await this.read(workspaceId, connectionId);
      if (!(await this.providers.isOn(current.provider))) throw providerOff();
      if (current.fresh) return current.access;
      const token = randomUUID();
      const lock = `integrations:refresh:${connectionId}`;
      if ((await this.redis.client.set(lock, token, "PX", LOCK_MS, "NX")) === "OK") {
        try {
          return await this.refresh(workspaceId, connectionId);
        } finally {
          // Release only our own lock: a slow refresh may have outlived it.
          await this.redis.client.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0", 1, lock, token);
        }
      }
      if (Date.now() > deadline) throw apiError(503, "UNAVAILABLE", "Service temporarily unavailable.");
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  private read(workspaceId: string, connectionId: string) {
    return this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx
        .select({ status: connections.status, provider: connections.provider, grantId: connections.grantId })
        .from(connections)
        .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)));
      if (!row || (row.status !== "ACTIVE" && row.status !== "ERROR")) throw connectionInactive();
      const stored = await this.credentials.stamped(tx, workspaceId, connectionId, ["oauth.access", "oauth.refresh"]);
      const access = stored.get("oauth.access");
      if (!access) throw connectionInactive();
      const fresh = !access.expiresAt || access.expiresAt.getTime() - Date.now() > REFRESH_AHEAD_MS;
      return { ...row, access: access.value.toString(), fresh, stamp: access.stamp, refreshToken: stored.get("oauth.refresh")?.value.toString() };
    });
  }

  /** Holder of the lock: re-read (another holder may have refreshed), ask the provider, then compare-and-set. */
  private async refresh(workspaceId: string, connectionId: string): Promise<string> {
    const current = await this.read(workspaceId, connectionId);
    if (current.fresh) return current.access;
    const refresh = this.providers.registered(current.provider)?.adapter.authorizer?.refresh;
    if (!refresh || !current.refreshToken) throw connectionInactive();
    let granted: Awaited<ReturnType<typeof refresh>>;
    try {
      granted = await refresh(current.refreshToken);
    } catch (error) {
      if (error instanceof GrantRefused) {
        await this.needsReauth(workspaceId, connectionId, current.grantId);
        throw connectionInactive();
      }
      throw error;
    }
    const written = await this.database.run({ workspaceId }, async (tx) => {
      const changed = await tx
        .update(credentialRows)
        .set({ updatedAt: sql`statement_timestamp()` })
        .where(
          and(
            eq(credentialRows.workspaceId, workspaceId),
            eq(credentialRows.connectionId, connectionId),
            eq(credentialRows.purpose, "oauth.access"),
            sql`${credentialRows.updatedAt} = ${current.stamp}::timestamptz`,
          ),
        );
      if ((changed.rowCount ?? 0) === 0) return false;
      await this.credentials.put(tx, workspaceId, connectionId, "oauth.access", Buffer.from(granted.accessToken), granted.expiresAt ?? null);
      if (granted.refreshToken) await this.credentials.put(tx, workspaceId, connectionId, "oauth.refresh", Buffer.from(granted.refreshToken));
      return true;
    });
    // Someone wrote in between: their tokens are as new as ours.
    return written ? granted.accessToken : (await this.read(workspaceId, connectionId)).access;
  }

  /**
   * A provider call was refused because the grant itself is gone, such as access revoked at the provider. Like a refused
   * refresh, every connection holding the grant needs reauthorizing. Call outside any transaction.
   */
  async refused(workspaceId: string, connectionId: string) {
    const grantId = await this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx
        .select({ grantId: connections.grantId })
        .from(connections)
        .where(and(eq(connections.workspaceId, workspaceId), eq(connections.id, connectionId)));
      return row?.grantId ?? null;
    });
    await this.needsReauth(workspaceId, connectionId, grantId);
  }

  /** The provider refused the grant: every connection holding it needs reauthorizing (D127). */
  private async needsReauth(workspaceId: string, connectionId: string, grantId: string | null) {
    await this.database.run({ workspaceId }, async (tx) => {
      const affected = await tx
        .update(connections)
        .set({ status: "NEEDS_REAUTH", statusReason: "REFRESH_REFUSED", version: sql`${connections.version} + 1`, updatedAt: sql`statement_timestamp()` })
        .where(
          and(
            eq(connections.workspaceId, workspaceId),
            grantId ? eq(connections.grantId, grantId) : eq(connections.id, connectionId),
            sql`${connections.status} in ('ACTIVE', 'ERROR')`,
            ne(connections.status, "REVOKED"),
          ),
        )
        .returning({ id: connections.id });
      for (const row of affected) {
        await append(tx, { type: "SYSTEM", workspaceId }, {
          action: "integration.status-changed",
          entityType: "integration",
          entityId: row.id,
          changes: { status: "NEEDS_REAUTH", reason: "REFRESH_REFUSED" },
        });
        await connectionAttention(tx, { connectionId: row.id, status: "NEEDS_REAUTH" });
      }
    });
  }
}
