import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import type { CreateWorkspaceInput, UpdateWorkspaceInput } from "@folio/contracts/tenancy";
import { workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { and, asc, count, eq, or, sql } from "drizzle-orm";
import type { Response } from "express";
import { append } from "../audit/public.js";
import { Database, FeatureAccess, Participants, PlatformSettings, RateLimiter, apiError, defineKind, idempotent, notFound, type IdempotentResult, type Transaction, moduleKeys } from "../platform/public.js";
import { workspaceTimezoneChanged } from "./events.js";
import { can, permissionsOf } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";

/** What another module adds to a new workspace, in the unit of work that creates it. */
export interface WorkspaceCreatedParticipant {
  created(tx: Transaction, workspaceId: string): Promise<void>;
}
export const WorkspaceCreatedParticipants = defineKind<WorkspaceCreatedParticipant>("workspace-created", { owner: "tenancy" });
/** Initial creation limit, to be tuned from observed traffic. */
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

/** Settings fields that may appear in audit change sets (BR-AUD-002). */
const AUDITED_SETTINGS = ["name", "currency", "timezone", "defaultPhoneRegion"] as const;

@Injectable()
export class Workspaces {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(FeatureAccess) private readonly access: FeatureAccess,
    @Inject(PlatformSettings) private readonly platform: PlatformSettings,
  ) {}

  /**
   * One transaction for the workspace, the Owner membership, the `workspace.created` audit entry and the idempotency
   * record.
   */
  async create(
    res: Response,
    userId: string,
    key: string,
    input: CreateWorkspaceInput,
  ): Promise<IdempotentResult<{ data: WorkspaceView }>> {
    await this.limiter.limit(res, { name: "workspace-create", key: `tenancy:workspace-create:${userId}`, ...CREATION_LIMIT, failClosed: true });
    const workspaceId = randomUUID();
    return this.database.run({ userId, workspaceId }, (tx) =>
      idempotent(tx, { scope: { kind: "USER", id: userId }, operation: "createWorkspace", key, input }, async () => {
        // Serialize this user's creations so concurrent requests with different keys cannot pass the cap together.
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tenancy:workspace-create:${userId}`}, 0))`);
        // Asked here, so that repeating a request that was carried out still answers as it did.
        const { mode, workspacesPerUser } = await this.platform.read("registration", tx);
        if (mode !== "OPEN") throw apiError(403, "REGISTRATION_CLOSED", "New workspaces can't be created at the moment.");
        // BR-TEN-022. Who owns more than a lower limit allows keeps them all.
        const [owned] = await tx
          .select({ total: count() })
          .from(memberships)
          .where(and(eq(memberships.userId, userId), eq(memberships.role, "OWNER"), eq(memberships.status, "ACTIVE")));
        if ((owned?.total ?? 0) >= workspacesPerUser) {
          throw apiError(403, "WORKSPACE_LIMIT", `You can own at most ${workspacesPerUser} ${workspacesPerUser === 1 ? "workspace" : "workspaces"}.`);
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
        for (const { impl } of this.participants.list(WorkspaceCreatedParticipants)) await impl.created(tx, workspaceId);
        return { status: 201, body: { data: view(row) } };
      }),
    );
  }

  /** Read under the user's own context. Workspaces awaiting erasure are listed only for their Owners. */
  async listMine(userId: string) {
    const rows = await this.database.run({ userId }, (tx) =>
      tx
        .select({
          id: workspaces.id,
          name: workspaces.name,
          role: memberships.role,
          status: workspaces.status,
          erasureDueAt: workspaces.erasureDueAt,
          suspendedAt: workspaces.suspendedAt,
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
        suspended: row.suspendedAt !== null,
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
   * Optimistic concurrency on `version`; currency changes refused once locked (BR-TEN-005). Audited as
   * `workspace.updated` with old and new values of the changed fields.
   */
  async update(actor: ActorContext, input: UpdateWorkspaceInput) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [current] = await tx.select(settings).from(workspaces).where(eq(workspaces.id, actor.workspaceId)).for("update");
      if (!current) throw notFound();
      // The pipeline read the role in an earlier transaction; re-check it under the row lock.
      const caller = await reconfirmActor(tx, actor);
      if (!can(caller, "workspace.settings.update")) {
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
      if (changes.timezone) await workspaceTimezoneChanged(tx, actor.membershipId);
      return { data: view(row) };
    });
  }

  async myMembership(actor: ActorContext) {
    const { workspaceId } = actor;
    const closed = actor.closed ?? new Map();
    const features = await this.database.run({ workspaceId }, (tx) => this.access.features(tx, workspaceId, closed));
    return { membershipId: actor.membershipId, role: actor.role, permissions: permissionsOf(actor), modules: moduleKeys.filter((key) => !closed.has(key)), features };
  }
}
