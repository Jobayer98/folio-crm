import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { CreateWorkspaceInput, UpdateWorkspaceInput } from "@folio/contracts/tenancy";
import { workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { and, asc, count, eq, or, sql } from "drizzle-orm";
import type { Response } from "express";
import { append } from "../audit/public.js";
import { Database, RateLimiter, apiError, idempotent, notFound, type IdempotentResult } from "../platform/public.js";
import { can, permissionsOf } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";

/** BR-TEN-022 (W3, D45): a user may hold an Active Owner membership in at most this many workspaces. */
export const OWNED_WORKSPACE_CAP = 10;
/** Initial creation limit accepted with the specification (D30): 5 per user per hour. */
const CREATION_LIMIT = { max: 5, windowSeconds: 3600 };

export interface WorkspaceView {
  id: string;
  name: string;
  currency: string;
  currencyLocked: boolean;
  timezone: string;
  defaultPhoneRegion: string | null;
  version: number;
  createdAt: string;
}

const settings = {
  id: workspaces.id,
  name: workspaces.name,
  currency: workspaces.currency,
  currencyLockedAt: workspaces.currencyLockedAt,
  timezone: workspaces.timezone,
  defaultPhoneRegion: workspaces.defaultPhoneRegion,
  version: workspaces.version,
  createdAt: workspaces.createdAt,
};
interface SettingsRow {
  id: string;
  name: string;
  currency: string;
  currencyLockedAt: Date | null;
  timezone: string;
  defaultPhoneRegion: string | null;
  version: number;
  createdAt: Date;
}

function view(row: SettingsRow): WorkspaceView {
  return {
    id: row.id,
    name: row.name,
    currency: row.currency,
    currencyLocked: row.currencyLockedAt !== null,
    timezone: row.timezone,
    defaultPhoneRegion: row.defaultPhoneRegion,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Settings fields that may appear in audit change sets (BR-AUD-002, proposed with M03-C03). */
const AUDITED_SETTINGS = ["name", "currency", "timezone", "defaultPhoneRegion"] as const;

@Injectable()
export class Workspaces {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
  ) {}

  /**
   * REQ-TEN-001 and WF-01: one transaction for the workspace, the Owner membership, the `workspace.created` audit
   * entry and the idempotency record (AC-TEN-001, AC-TEN-002).
   */
  async create(
    res: Response,
    userId: string,
    key: string,
    input: CreateWorkspaceInput,
  ): Promise<IdempotentResult<{ data: WorkspaceView }>> {
    await this.limiter.limit(res, { key: `tenancy:workspace-create:${userId}`, ...CREATION_LIMIT, failClosed: true });
    const workspaceId = randomUUID();
    return this.database.run({ userId, workspaceId }, (tx) =>
      idempotent(tx, { scope: { kind: "USER", id: userId }, operation: "createWorkspace", key, input }, async () => {
        // Serialize this user's creations so concurrent requests with different keys cannot pass the cap together.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tenancy:workspace-create:${userId}`}, 0))`);
        const [owned] = await tx
          .select({ total: count() })
          .from(memberships)
          .where(and(eq(memberships.userId, userId), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE")));
        if ((owned?.total ?? 0) >= OWNED_WORKSPACE_CAP) {
          throw apiError(403, "WORKSPACE_LIMIT", `You can own at most ${OWNED_WORKSPACE_CAP} workspaces.`);
        }
        const [row] = await tx
          .insert(workspaces)
          .values({
            id: workspaceId,
            name: input.name,
            currency: input.currency,
            timezone: input.timezone,
            defaultPhoneRegion: input.defaultPhoneRegion ?? null,
            createdByUserId: userId,
          })
          .returning(settings);
        const [owner] = await tx
          .insert(memberships)
          .values({ workspaceId, userId, role: "OWNER" })
          .returning({ id: memberships.id });
        if (!row || !owner) throw new Error("Workspace insert returned no row.");
        await append(
          tx,
          { type: "MEMBER", workspaceId, membershipId: owner.id },
          {
            action: "workspace.created",
            entityType: "workspace",
            entityId: workspaceId,
            changes: {
              name: input.name,
              currency: input.currency,
              timezone: input.timezone,
              defaultPhoneRegion: input.defaultPhoneRegion ?? null,
            },
          },
        );
        return { status: 201, body: { data: view(row) } };
      }),
    );
  }

  /** REQ-TEN-002 under the user's own context (D31). Erasure-requested workspaces only for their Owners (V-10). */
  async listMine(userId: string) {
    const rows = await this.database.run({ userId }, (tx) =>
      tx
        .select({
          id: workspaces.id,
          name: workspaces.name,
          role: memberships.role,
          status: workspaces.status,
          erasureDueAt: workspaces.erasureDueAt,
        })
        .from(memberships)
        .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
        .where(
          and(
            eq(memberships.userId, userId),
            eq(memberships.status, "ACTIVE"),
            or(eq(workspaces.status, "ACTIVE"), eq(memberships.role, "OWNER")),
          ),
        )
        .orderBy(asc(workspaces.name), asc(workspaces.id)),
    );
    return {
      data: rows.map((row) => ({
        id: row.id,
        name: row.name,
        role: row.role,
        erasureRequested: row.status === "ERASURE_REQUESTED",
        erasureDueAt: row.erasureDueAt?.toISOString() ?? null,
      })),
    };
  }

  async get(actor: ActorContext) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [row] = await tx.select(settings).from(workspaces).where(eq(workspaces.id, actor.workspaceId));
      if (!row) throw notFound();
      return { data: view(row) };
    });
  }

  /**
   * REQ-TEN-003: optimistic concurrency on `version`; currency changes refused once locked (BR-TEN-005). Audited as
   * `workspace.updated` with old and new values of the changed fields.
   */
  async update(actor: ActorContext, input: UpdateWorkspaceInput) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [current] = await tx.select(settings).from(workspaces).where(eq(workspaces.id, actor.workspaceId)).for("update");
      if (!current) throw notFound();
      // CR-2: the pipeline read the role in an earlier transaction; re-check it under the row lock.
      const caller = await reconfirmActor(tx, actor);
      if (!can(caller.role, "workspace.settings.update")) {
        throw apiError(403, "FORBIDDEN", "You do not have permission to change workspace settings.");
      }
      if (current.version !== input.expectedVersion) {
        throw apiError(409, "VERSION_CONFLICT", "These settings changed since you loaded them. Reload and try again.");
      }
      if (input.currency !== undefined && input.currency !== current.currency && current.currencyLockedAt) {
        throw apiError(409, "CURRENCY_LOCKED", "The currency cannot change after the first deal is created.");
      }
      const changes: Record<string, { old: unknown; new: unknown }> = {};
      for (const field of AUDITED_SETTINGS) {
        const next = input[field];
        if (next !== undefined && next !== current[field]) changes[field] = { old: current[field], new: next };
      }
      if (Object.keys(changes).length === 0) return { data: view(current) };
      const [row] = await tx
        .update(workspaces)
        .set({
          ...(changes.name && { name: input.name }),
          ...(changes.currency && { currency: input.currency }),
          ...(changes.timezone && { timezone: input.timezone }),
          ...(changes.defaultPhoneRegion && { defaultPhoneRegion: input.defaultPhoneRegion ?? null }),
          version: current.version + 1,
        })
        .where(eq(workspaces.id, actor.workspaceId))
        .returning(settings);
      if (!row) throw notFound();
      await append(
        tx,
        { type: "MEMBER", workspaceId: actor.workspaceId, membershipId: actor.membershipId },
        { action: "workspace.updated", entityType: "workspace", entityId: actor.workspaceId, changes },
      );
      return { data: view(row) };
    });
  }

  myMembership(actor: ActorContext) {
    return { data: { membershipId: actor.membershipId, role: actor.role, permissions: permissionsOf(actor.role) } };
  }
}
