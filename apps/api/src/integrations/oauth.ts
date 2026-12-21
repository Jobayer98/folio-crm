import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import {
  integrationAccountRoutes as routes,
  integrationConnections as connections,
  integrationOauthStates as states,
} from "@folio/database/schema/integrations";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Response } from "express";
import { append } from "../audit/public.js";
import { webOrigin } from "../auth/public.js";
import { Database, Purges, RateLimiter, SecretVault, WorkRefused, apiError, notFound, type Transaction } from "../platform/public.js";
import { can, permissionsOf, resolveActor, type ActorContext } from "../tenancy/public.js";
import { Credentials } from "./credentials.js";
import { type GrantedCredentials, ProviderUnavailable } from "./ports.js";
import { IntegrationProviders, type RegisteredProvider } from "./registry.js";

/** How long a member has to finish at the provider (Integrations §F). */
const STATE_MINUTES = 10;
/** Starts per member per 10 minutes (D119). */
const STARTS_PER_WINDOW = 10;

export type CallbackError = "OAUTH_STATE_INVALID" | "OAUTH_DENIED" | "EXTERNAL_ACCOUNT_IN_USE" | "PROVIDER_UNAVAILABLE" | "ACCOUNT_MISMATCH";

const notAvailable = () => apiError(400, "PROVIDER_NOT_AVAILABLE", "This provider is not available on this server.");
const forbidden = () => apiError(403, "FORBIDDEN", "Only owners and admins can manage integrations.");
const revoked = () => apiError(409, "CONNECTION_REVOKED", "This connection was disconnected. Connect again instead.");
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This connection changed since you loaded it. Reload and try again.");
const sha256 = (value: string | Buffer) => createHash("sha256").update(value).digest();
/** The route key: provider and external account, hashed for the routing lookup. */
export const routeKey = (provider: string, accountId: string) => sha256(`${provider}|${accountId}`);
const member = (caller: ActorContext) => ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;

/** Ends the return with a code; refusing the work, so the unit of work rolls back without counting as a failure. */
class CallbackFailure extends WorkRefused {
  constructor(readonly code: CallbackError) {
    super(code);
  }
}

/** Where the provider sends the member back. Fixed per provider, never taken from a request (TM-81). */
export const redirectUri = (provider: string) => `${webOrigin().replace(/\/$/, "")}/api/v1/oauth/${provider}/callback`;

/**
 * Connecting a provider through OAuth (Integrations §12): a single-use state bound to the member, their workspace and
 * their session; PKCE where the provider supports it; the code exchanged outside any transaction; the connection,
 * sealed credentials, route and audit entry written together. The return address is always built from stored IDs.
 */
@Injectable()
export class OAuthConnections implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IntegrationProviders) private readonly providers: IntegrationProviders,
    @Inject(Credentials) private readonly credentials: Credentials,
    @Inject(SecretVault) private readonly vault: SecretVault,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(Purges) private readonly purges: Purges,
  ) {}

  onModuleInit() {
    this.purges.register({ name: "integrations.oauth-states", purgeExpired: (limit) => this.purgeStates(limit) });
  }

  /** States a day past expiry, spent or not. The purge's own setting limits what it sees to exactly those. */
  private purgeStates(limit: number) {
    return this.database.run({ systemJob: "purge-expired" }, async (tx) => {
      const expired = tx.select({ id: states.id }).from(states).limit(limit);
      return (await tx.delete(states).where(inArray(states.id, expired))).rowCount ?? 0;
    });
  }

  /** `startOAuthConnection`, and `reauthorizeConnection` when `reauthorize` names a connection. */
  async start(
    actor: ActorContext,
    res: Response,
    sessionKey: Buffer,
    provider: string,
    reauthorize?: { connectionId: string; expectedVersion: number },
  ) {
    const registered = this.providers.usable(provider);
    const authorizer = registered?.adapter.authorizer;
    if (!registered || !authorizer) throw notAvailable();
    await this.limiter.limit(res, {
      name: "integrations-oauth",
      key: `integrations:oauth:${actor.membershipId}`,
      max: STARTS_PER_WINDOW,
      windowSeconds: 600,
      failClosed: true,
    });
    const state = randomBytes(32).toString("base64url");
    const verifier = authorizer.pkce ? randomBytes(32).toString("base64url") : undefined;
    const expiresAt = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      if (reauthorize) {
        const [row] = await tx
          .select({ provider: connections.provider, status: connections.status, version: connections.version })
          .from(connections)
          .where(and(eq(connections.workspaceId, caller.workspaceId), eq(connections.id, reauthorize.connectionId)))
          .for("update");
        if (!row || row.provider !== provider) throw notFound();
        if (row.status === "REVOKED") throw revoked();
        if (row.version !== reauthorize.expectedVersion) throw versionConflict();
      }
      const id = randomUUID();
      const sealed = verifier ? this.vault.seal({ workspaceId: caller.workspaceId, purpose: "oauth.pkce", recordId: id }, Buffer.from(verifier)) : null;
      const [row] = await tx
        .insert(states)
        .values({
          id,
          workspaceId: caller.workspaceId,
          membershipId: caller.membershipId,
          sessionHash: sessionKey,
          provider,
          stateHash: sha256(state),
          ...(sealed
            ? { pkceKeyVersion: sealed.keyVersion, pkceWrappedKey: sealed.wrappedKey, pkceNonce: sealed.nonce, pkceCiphertext: sealed.ciphertext }
            : {}),
          reauthorizeConnectionId: reauthorize?.connectionId ?? null,
          expiresAt: sql`statement_timestamp() + make_interval(mins => ${STATE_MINUTES})`,
        })
        .returning({ expiresAt: states.expiresAt });
      return row?.expiresAt as Date;
    });
    const url = authorizer.authorizationUrl({
      state,
      ...(verifier ? { codeChallenge: createHash("sha256").update(verifier).digest("base64url") } : {}),
      redirectUri: redirectUri(provider),
      scopes: registered.descriptor.scopes,
    });
    return { data: { authorizationUrl: url.toString(), expiresAt: expiresAt.toISOString() } };
  }

  /**
   * `completeOAuthConnection`. Returns the fixed path to send the member to: the new connection, or the list with an
   * error code. Never throws for a provider or state problem; `userId` and `sessionKey` are the signed-in caller's.
   */
  async complete(provider: string, query: Record<string, unknown>, userId: string, sessionKey: Buffer): Promise<string> {
    const state = typeof query.state === "string" && query.state.length <= 512 ? query.state : "";
    const [stored] = state
      ? (await this.database.run({}, (tx) =>
          tx.execute<StoredState>(sql`select * from integrations_consume_oauth_state(${sha256(state)})`),
        )).rows
      : [];
    if (!stored || stored.provider !== provider || !sessionKey.equals(stored.session_hash)) return "/workspaces?error=OAUTH_STATE_INVALID";
    const list = `/w/${stored.workspace_id}/settings/integrations`;
    try {
      if (typeof query.error === "string" || typeof query.code !== "string" || query.code.length > 2048) throw new CallbackFailure("OAUTH_DENIED");
      const registered = this.providers.usable(provider);
      const authorizer = registered?.adapter.authorizer;
      if (!registered || !authorizer) throw new CallbackFailure("PROVIDER_UNAVAILABLE");
      const verifier = stored.pkce_ciphertext
        ? this.vault
            .open(
              { workspaceId: stored.workspace_id, purpose: "oauth.pkce", recordId: stored.id },
              { keyVersion: stored.pkce_key_version as number, wrappedKey: stored.pkce_wrapped_key as Buffer, nonce: stored.pkce_nonce as Buffer, ciphertext: stored.pkce_ciphertext },
            )
            .toString()
        : undefined;
      // Provider calls, outside any transaction.
      const granted = await call(() =>
        authorizer.exchange({ code: query.code as string, ...(verifier ? { codeVerifier: verifier } : {}), redirectUri: redirectUri(provider) }),
      );
      const account = await call(() => authorizer.account(granted));
      const connectionId = await this.database.run({ workspaceId: stored.workspace_id }, (tx) =>
        stored.reauthorize_connection_id
          ? this.reauthorized(tx, stored, userId, granted, account.id)
          : this.connected(tx, stored, userId, registered, granted, account),
      );
      return `${list}/${connectionId}`;
    } catch (error) {
      if (error instanceof CallbackFailure) return `${list}?error=${error.code}`;
      throw error;
    }
  }

  private async connected(
    tx: Transaction,
    stored: StoredState,
    userId: string,
    registered: RegisteredProvider,
    granted: GrantedCredentials,
    account: { id: string; name: string },
  ) {
    const caller = await this.callerOf(tx, stored, userId);
    const { descriptor } = registered;
    const held = new Set<string>(permissionsOf(caller.role));
    const ceiling = Object.values(descriptor.ceilingByCapability)
      .flat()
      .filter((permission, place, all) => held.has(permission) && all.indexOf(permission) === place);
    const id = randomUUID();
    await tx.insert(connections).values({
      id,
      workspaceId: caller.workspaceId,
      provider: descriptor.code,
      displayName: Array.from(account.name.trim() || descriptor.name).slice(0, 100).join(""),
      externalAccountId: account.id,
      externalAccountName: Array.from(account.name).slice(0, 200).join("") || null,
      grantedScopes: [...granted.scopes],
      ceiling,
      grantId: randomUUID(),
      createdByMembershipId: caller.membershipId,
    });
    await this.store(tx, caller.workspaceId, id, granted);
    // BR-INT-005: one active route per account across all workspaces. The unique index decides, so two workspaces
    // connecting at once cannot both win; the answer names no other workspace (TM-85).
    try {
      await tx.transaction((step) =>
        step.insert(routes).values({
          provider: descriptor.code,
          externalAccountId: account.id,
          routeKeyHash: routeKey(descriptor.code, account.id),
          workspaceId: caller.workspaceId,
          connectionId: id,
        }),
      );
    } catch (error) {
      if ((error as { cause?: { code?: string } }).cause?.code === "23505") throw new CallbackFailure("EXTERNAL_ACCOUNT_IN_USE");
      throw error;
    }
    await append(tx, member(caller), {
      action: "integration.connected",
      entityType: "integration",
      entityId: id,
      changes: { provider: descriptor.code, displayName: account.name, status: "ACTIVE", scopes: [...granted.scopes] },
    });
    return id;
  }

  /** New credentials for every connection sharing the grant; the account must be the same one. */
  private async reauthorized(tx: Transaction, stored: StoredState, userId: string, granted: GrantedCredentials, accountId: string) {
    const caller = await this.callerOf(tx, stored, userId);
    const connectionId = stored.reauthorize_connection_id as string;
    const [row] = await tx
      .select({ status: connections.status, externalAccountId: connections.externalAccountId, grantId: connections.grantId })
      .from(connections)
      .where(and(eq(connections.workspaceId, caller.workspaceId), eq(connections.id, connectionId)))
      .for("update");
    if (!row || row.status === "REVOKED") throw new CallbackFailure("OAUTH_STATE_INVALID");
    if (row.externalAccountId !== accountId) throw new CallbackFailure("ACCOUNT_MISMATCH");
    const sharing = row.grantId
      ? await tx
          .select({ id: connections.id, status: connections.status })
          .from(connections)
          .where(and(eq(connections.workspaceId, caller.workspaceId), eq(connections.grantId, row.grantId)))
      : [{ id: connectionId, status: row.status }];
    for (const one of sharing.filter((candidate) => candidate.status !== "REVOKED")) {
      await this.store(tx, caller.workspaceId, one.id, granted);
      await tx
        .update(connections)
        .set({
          status: one.status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE",
          statusReason: one.status === "SUSPENDED" ? "WORKSPACE_SUSPENDED" : null,
          grantedScopes: [...granted.scopes],
          version: sql`${connections.version} + 1`,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(and(eq(connections.workspaceId, caller.workspaceId), eq(connections.id, one.id)));
      await append(tx, member(caller), {
        action: "integration.reauthorized",
        entityType: "integration",
        entityId: one.id,
        changes: { status: { old: one.status, new: one.status === "SUSPENDED" ? "SUSPENDED" : "ACTIVE" }, scopes: [...granted.scopes] },
      });
    }
    return connectionId;
  }

  private async store(tx: Transaction, workspaceId: string, connectionId: string, granted: GrantedCredentials) {
    await this.credentials.put(tx, workspaceId, connectionId, "oauth.access", Buffer.from(granted.accessToken), granted.expiresAt ?? null);
    if (granted.refreshToken) await this.credentials.put(tx, workspaceId, connectionId, "oauth.refresh", Buffer.from(granted.refreshToken));
  }

  /** The member who started the flow, still active and still allowed to manage integrations. */
  private async callerOf(tx: Transaction, stored: StoredState, userId: string) {
    const caller = await resolveActor(tx, userId, stored.workspace_id).catch(() => null);
    if (!caller || caller.membershipId !== stored.membership_id || !can(caller.role, "integrations.manage")) {
      throw new CallbackFailure("OAUTH_STATE_INVALID");
    }
    return caller;
  }
}

interface StoredState extends Record<string, unknown> {
  id: string;
  workspace_id: string;
  membership_id: string;
  session_hash: Buffer;
  provider: string;
  pkce_key_version: number | null;
  pkce_wrapped_key: Buffer | null;
  pkce_nonce: Buffer | null;
  pkce_ciphertext: Buffer | null;
  reauthorize_connection_id: string | null;
}

/** Re-reads the caller inside the unit of work: a role taken away since the request began stops the change. */
export async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  if (!can(caller.role, "integrations.manage")) throw forbidden();
  return caller;
}

/** A provider call; anything but a clear answer is "the provider is unavailable". */
async function call<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ProviderUnavailable || error instanceof Error) throw new CallbackFailure("PROVIDER_UNAVAILABLE");
    throw error;
  }
}
