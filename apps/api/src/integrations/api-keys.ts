import { createHash, randomBytes, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { apiKeyLifetimes, apiKeyPermissions, type CreateApiKeyInput, type ListApiKeysQuery } from "@folio/contracts/integrations";
import { apiKeys as keys } from "@folio/database/schema/integrations";
import { and, desc, eq, gt, isNull, lt, or, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, Entitlements, apiError, idempotent, notFound, type Transaction } from "../platform/public.js";
import {
  MemberDirectory,
  PrincipalResolvers,
  can,
  delegablePermissions,
  isAdministrator,
  resolveActor,
  workspaceSuspended,
  workspaceSettings,
  type ActorContext,
  type DelegatedPrincipal,
  type Permission,
} from "../tenancy/public.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import type { ApiKey, ApiKeyListResponse, ApiKeyResponse } from "./types.js";

export const API_KEY_RESOLVER = "integrations.api-key";
/** BR-INT-015, while no plan says otherwise. */
export const MAX_ACTIVE_KEYS = 20;
const MAX_LIFETIME_DAYS = 365;

const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const newPrefix = () => Array.from({ length: 8 }, () => alphabet.charAt(randomInt(alphabet.length))).join("");
/** `fk_<prefix>_<secret>`, the secret being 256 bits in base64url. The scheme's case does not matter; the key's does. */
const bearer = /^[Bb][Ee][Aa][Rr][Ee][Rr] fk_([A-Za-z0-9]{8})_([A-Za-z0-9_-]{43})$/;
const hashOf = (secret: string) => createHash("sha256").update(secret).digest();

const unauthorized = () => apiError(401, "UNAUTHORIZED", "A valid API key is required.");
const ceilingNotAllowed = (message: string) => apiError(400, "CEILING_NOT_ALLOWED", message);

type Row = typeof keys.$inferSelect;
const offered: ReadonlySet<string> = new Set(apiKeyPermissions);
const usable = () => and(isNull(keys.revokedAt), gt(keys.expiresAt, sql`now()`));

/** How many keys of the workspace work now. */
export const activeKeyCount = (tx: Transaction, workspaceId: string): Promise<number> => tx.$count(keys, and(eq(keys.workspaceId, workspaceId), usable()));

/** Re-reads the caller inside the unit of work: a role taken away since the request began stops the change. */
async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await resolveActor(tx, actor.userId, actor.workspaceId);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  if (!can(caller, "integrations.manage")) throw apiError(403, "FORBIDDEN", "Only owners and admins can manage API keys.");
  return caller;
}
const member = (caller: ActorContext) => ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;

/** BR-INT-014: a subset of the leads, contacts and companies permissions the creator holds; NONE keys only create. */
function assertCeiling(caller: ActorContext, input: CreateApiKeyInput) {
  for (const permission of input.ceiling) {
    if (!offered.has(permission) || !delegablePermissions.has(permission as Permission)) {
      throw ceilingNotAllowed(`The permission ${permission} cannot be given to an API key.`);
    }
    if (!can(caller, permission as Permission)) throw ceilingNotAllowed(`You cannot give a permission you do not hold (${permission}).`);
    if (input.visibility === "NONE" && /\.(read|update)$/.test(permission)) {
      throw ceilingNotAllowed("A key that may not read records can only create them.");
    }
  }
  if (input.visibility === "WORKSPACE" && !isAdministrator(caller)) {
    throw ceilingNotAllowed("Only an Owner or Admin can let a key read the workspace's records.");
  }
}

function principalOf(row: Row): DelegatedPrincipal {
  const ceiling = row.ceiling.filter((permission): permission is Permission => delegablePermissions.has(permission as Permission));
  return { kind: "INTEGRATION", workspaceId: row.workspaceId, id: row.id, source: "API_KEY", ceiling: new Set(ceiling), visibility: row.visibility, label: row.name };
}

/** The workspace's keys for the public API: creation, revocation, and turning a request's key into its principal. */
@Injectable()
export class ApiKeys implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(PrincipalResolvers) private readonly resolvers: PrincipalResolvers,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  onModuleInit() {
    this.resolvers.register({
      name: API_KEY_RESOLVER,
      kind: "INTEGRATION",
      reconfirm: async (tx, principal) => {
        const [row] = await tx
          .select()
          .from(keys)
          .where(and(eq(keys.workspaceId, principal.workspaceId), eq(keys.id, principal.id), usable()));
        return row ? principalOf(row) : null;
      },
    });
  }

  async list(actor: ActorContext, query: ListApiKeysQuery): Promise<ApiKeyListResponse> {
    const limit = query.limit ?? 25;
    const filter = "api-keys";
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter) : undefined;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx
        .select({ row: keys, position: microseconds(keys.createdAt) })
        .from(keys)
        .where(
          and(
            eq(keys.workspaceId, actor.workspaceId),
            position ? sql`(${keys.createdAt}, ${keys.id}) < (${position.at}::timestamptz, ${position.id}::uuid)` : undefined,
          ),
        )
        .orderBy(desc(keys.createdAt), desc(keys.id))
        .limit(limit + 1),
    );
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: await this.views(actor, page.map(({ row }) => row)),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { at: last.position, id: last.row.id }) : null,
    };
  }

  /**
   * Creates a key. The whole key is in this response only: a repeat with the same Idempotency-Key returns the key with
   * `secret` null, because the secret is never stored readable, not even with the idempotency record.
   */
  async create(actor: ActorContext, input: CreateApiKeyInput, idempotencyKey: string) {
    let secret: string | null = null;
    const result = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const scope = { kind: "MEMBERSHIP", id: caller.membershipId, workspaceId: caller.workspaceId } as const;
      return idempotent(tx, { scope, operation: "createApiKey", key: idempotencyKey, input }, async () => {
        assertCeiling(caller, input);
        if (input.expiresInDays > MAX_LIFETIME_DAYS) throw apiError(400, "EXPIRY_TOO_LONG", "A key may last at most one year.");
        if (!(apiKeyLifetimes as readonly number[]).includes(input.expiresInDays)) {
          throw apiError(400, "INVALID_INPUT", "Choose 30, 90, 180 or 365 days.");
        }
        // Counting and adding happen one at a time per workspace, or two requests could both take the last place.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`integrations:api-keys:${caller.workspaceId}`}, 0))`);
        const active = () => activeKeyCount(tx, caller.workspaceId);
        const planned = await this.entitlements.check(tx, caller.workspaceId, "api_keys", active);
        if (!planned && (await active()) >= MAX_ACTIVE_KEYS) {
          throw apiError(409, "KEY_LIMIT", `A workspace can have ${MAX_ACTIVE_KEYS} active keys. Revoke one you no longer use.`);
        }
        const id = randomUUID();
        const prefix = newPrefix();
        const part = randomBytes(32).toString("base64url");
        const ceiling = [...input.ceiling].sort();
        const [row] = await tx
          .insert(keys)
          .values({
            id,
            workspaceId: caller.workspaceId,
            name: input.name,
            prefix,
            secretHash: hashOf(part),
            ceiling,
            visibility: input.visibility,
            createdByMembershipId: caller.membershipId,
            expiresAt: sql`now() + make_interval(days => ${input.expiresInDays}::int)`,
          })
          .returning({ expiresAt: keys.expiresAt });
        await append(tx, member(caller), {
          action: "api-key.created",
          entityType: "api-key",
          entityId: id,
          changes: {
            name: input.name,
            prefix,
            permissions: ceiling.join(", "),
            visibility: input.visibility,
            expiresAt: row?.expiresAt.toISOString() ?? null,
          },
        });
        secret = `fk_${prefix}_${part}`;
        return { status: 201, body: { apiKeyId: id } };
      });
    });
    return { status: result.status, body: { data: { key: await this.get(actor, result.body.apiKeyId), secret } } };
  }

  /** Stops the key at once. Revoking it again changes nothing. */
  async revoke(actor: ActorContext, id: string): Promise<ApiKeyResponse> {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const mine = and(eq(keys.workspaceId, caller.workspaceId), eq(keys.id, id));
      const [row] = await tx.select({ name: keys.name, prefix: keys.prefix, revokedAt: keys.revokedAt }).from(keys).where(mine).for("update");
      if (!row) throw notFound();
      if (row.revokedAt) return;
      await tx.update(keys).set({ revokedAt: sql`now()` }).where(mine);
      await append(tx, member(caller), {
        action: "api-key.revoked",
        entityType: "api-key",
        entityId: id,
        changes: { name: row.name, prefix: row.prefix },
      });
    });
    return { data: await this.get(actor, id) };
  }

  /**
   * The principal of the key in an `Authorization` header, or the same 401 for a missing, malformed, unknown, wrong,
   * expired or revoked key and for a workspace that is not active (BR-INT-013, BR-INT-015). The holder of a good key of
   * a suspended workspace is told so (BR-OPS-014). Commands check the key
   * again in their own unit of work through `PrincipalResolvers.reconfirm`.
   */
  async authenticate(authorization: string | undefined): Promise<DelegatedPrincipal> {
    const [, prefix, secret] = bearer.exec(authorization ?? "") ?? [];
    if (!prefix || !secret) throw unauthorized();
    const [row] = await this.database.run({ apiKeyPrefix: prefix }, (tx) => tx.select().from(keys).where(eq(keys.prefix, prefix)));
    // The secret is compared first, so that only its holder could tell the other refusals apart by time.
    if (!row || !timingSafeEqual(row.secretHash, hashOf(secret))) throw unauthorized();
    if (row.revokedAt || row.expiresAt.getTime() <= Date.now()) throw unauthorized();
    await this.database.run({ workspaceId: row.workspaceId }, async (tx) => {
      const { status, suspended } = await workspaceSettings(tx, row.workspaceId);
      if (status !== "ACTIVE") throw unauthorized();
      if (suspended) throw workspaceSuspended();
      if (row.lastUsedAt && Date.now() - row.lastUsedAt.getTime() < 60_000) return;
      await tx
        .update(keys)
        .set({ lastUsedAt: sql`now()` })
        .where(
          and(
            eq(keys.workspaceId, row.workspaceId),
            eq(keys.id, row.id),
            or(isNull(keys.lastUsedAt), lt(keys.lastUsedAt, sql`now() - interval '1 minute'`)),
          ),
        );
    });
    return principalOf(row);
  }

  private async get(actor: ActorContext, id: string): Promise<ApiKey> {
    const [row] = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx.select().from(keys).where(and(eq(keys.workspaceId, actor.workspaceId), eq(keys.id, id))),
    );
    const [view] = row ? await this.views(actor, [row]) : [];
    if (!view) throw notFound();
    return view;
  }

  private async views(actor: ActorContext, rows: readonly Row[]): Promise<ApiKey[]> {
    const creators = await this.members.describeMembers(actor, rows.map((row) => row.createdByMembershipId));
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      prefix: row.prefix,
      ceiling: row.ceiling,
      visibility: row.visibility,
      status: row.revokedAt ? "REVOKED" : row.expiresAt.getTime() <= Date.now() ? "EXPIRED" : "ACTIVE",
      createdBy: { membershipId: row.createdByMembershipId, name: creators.get(row.createdByMembershipId)?.name ?? "Unknown member" },
      createdAt: row.createdAt.toISOString(),
      expiresAt: row.expiresAt.toISOString(),
      lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
      revokedAt: row.revokedAt?.toISOString() ?? null,
    }));
  }
}
