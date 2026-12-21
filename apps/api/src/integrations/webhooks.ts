import { createHash, randomBytes, randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { CreateWebhookInput, UpdateConnectionInput } from "@folio/contracts/integrations";
import { integrationConnections as connections } from "@folio/database/schema/integrations";
import { and, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, apiError, idempotent, notFound, type Transaction } from "../platform/public.js";
import { can, permissionsOf, resolveActor, type ActorContext } from "../tenancy/public.js";
import { Connections } from "./connections.js";
import { Credentials } from "./credentials.js";
import { customWebhook } from "./registry.js";
import type { IntegrationConnectionResponse } from "./types.js";

/** How long a rotated-out signing secret keeps working (BR-INT-009). */
export const PREVIOUS_SECRET_HOURS = 24;

const forbidden = () => apiError(403, "FORBIDDEN", "Only owners and admins can manage integrations.");
const revoked = () => apiError(409, "CONNECTION_REVOKED", "This connection was disconnected. Create a new one instead.");
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This connection changed since you loaded it. Reload and try again.");

/** A 256-bit signing secret as the customer stores it. The HMAC key is this text, as UTF-8. */
const newSecret = () => `whsec_${randomBytes(32).toString("base64url")}`;

/** Re-reads the caller inside the unit of work: a role taken away since the request began stops the change. */
async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  if (!can(caller.role, "integrations.manage")) throw forbidden();
  return caller;
}

const member = (caller: ActorContext) => ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;

/**
 * Custom-webhook connections and the commands every connection shares (rename). Every change writes one audit entry in
 * the same transaction (BR-INT audited actions); none ever records a secret (BR-INT-008).
 */
@Injectable()
export class Webhooks {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Credentials) private readonly credentials: Credentials,
    @Inject(Connections) private readonly connections: Connections,
  ) {}

  /**
   * Creates the connection, its public intake ID and a signing secret. The secret is in this response only: a repeat
   * with the same Idempotency-Key returns the connection with `signingSecret` null, because the secret is never
   * stored readable, not even with the idempotency record.
   */
  async create(actor: ActorContext, input: CreateWebhookInput, key: string) {
    let secret: string | null = null;
    const result = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const scope = { kind: "MEMBERSHIP", id: caller.membershipId, workspaceId: caller.workspaceId } as const;
      return idempotent(tx, { scope, operation: "createWebhookConnection", key, input }, async () => {
        const id = randomUUID();
        const publicId = randomBytes(16).toString("base64url");
        // BR-INT-006: the capability's permissions that the creator holds, frozen now.
        const held = new Set<string>(permissionsOf(caller.role));
        const ceiling = (customWebhook.ceilingByCapability["lead-source"] ?? []).filter((permission) => held.has(permission));
        await tx.insert(connections).values({
          id,
          workspaceId: caller.workspaceId,
          provider: customWebhook.code,
          displayName: input.displayName,
          intakePublicId: publicId,
          intakePublicIdHash: createHash("sha256").update(publicId).digest(),
          ceiling,
          createdByMembershipId: caller.membershipId,
        });
        secret = newSecret();
        await this.credentials.put(tx, caller.workspaceId, id, "webhook.signing-secret", Buffer.from(secret, "utf8"));
        await append(tx, member(caller), {
          action: "integration.connected",
          entityType: "integration",
          entityId: id,
          changes: { provider: customWebhook.code, displayName: input.displayName, status: "ACTIVE" },
        });
        return { status: 201, body: { connectionId: id } };
      });
    });
    const { data } = await this.connections.get(actor, result.body.connectionId);
    return { status: result.status, body: { data: { connection: data, signingSecret: secret } } };
  }

  /** Renames any connection that is not disconnected (BR-INT-002). */
  async rename(actor: ActorContext, connectionId: string, input: UpdateConnectionInput): Promise<IntegrationConnectionResponse> {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const row = await this.lock(tx, caller, connectionId, input.expectedVersion);
      if (row.displayName === input.displayName) return;
      await tx
        .update(connections)
        .set({ displayName: input.displayName, version: sql`${connections.version} + 1`, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(connections.workspaceId, caller.workspaceId), eq(connections.id, connectionId)));
      await append(tx, member(caller), {
        action: "integration.renamed",
        entityType: "integration",
        entityId: connectionId,
        changes: { displayName: { old: row.displayName, new: input.displayName } },
      });
    });
    return this.connections.get(actor, connectionId);
  }

  /**
   * Issues a new signing secret. The previous one keeps working for 24 hours (BR-INT-009); an older previous one is
   * dropped. The new secret is in this response only.
   */
  async rotate(actor: ActorContext, connectionId: string, expectedVersion: number) {
    const secret = newSecret();
    const previousValidUntil = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const row = await this.lock(tx, caller, connectionId, expectedVersion);
      if (row.provider !== customWebhook.code) throw notFound();
      const validUntil = new Date(Date.now() + PREVIOUS_SECRET_HOURS * 3_600_000);
      await this.credentials.retire(tx, caller.workspaceId, connectionId, "webhook.signing-secret", "webhook.signing-secret.previous", validUntil);
      await this.credentials.put(tx, caller.workspaceId, connectionId, "webhook.signing-secret", Buffer.from(secret, "utf8"));
      await tx
        .update(connections)
        .set({ version: sql`${connections.version} + 1`, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(connections.workspaceId, caller.workspaceId), eq(connections.id, connectionId)));
      await append(tx, member(caller), {
        action: "integration.secret-rotated",
        entityType: "integration",
        entityId: connectionId,
        changes: { previousValidUntil: validUntil.toISOString() },
      });
      return validUntil;
    });
    return { data: { signingSecret: secret, previousValidUntil: previousValidUntil.toISOString() } };
  }

  /** The connection, locked for the change, at the version the caller saw; never a disconnected one. */
  private async lock(tx: Transaction, caller: ActorContext, connectionId: string, expectedVersion: number) {
    const [row] = await tx
      .select({ provider: connections.provider, displayName: connections.displayName, status: connections.status, version: connections.version })
      .from(connections)
      .where(and(eq(connections.workspaceId, caller.workspaceId), eq(connections.id, connectionId)))
      .for("update");
    if (!row) throw notFound();
    if (row.status === "REVOKED") throw revoked();
    if (row.version !== expectedVersion) throw versionConflict();
    return row;
  }
}
