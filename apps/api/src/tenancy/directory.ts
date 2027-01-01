import { Inject, Injectable } from "@nestjs/common";
import type { WorkspaceRole } from "@folio/contracts/tenancy";
import { workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { and, asc, eq, gt, inArray } from "drizzle-orm";
import { IdentityDirectory } from "../auth/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { can, type Permission } from "./permissions.js";
import { grantsOf, type ActorContext } from "./pipeline.js";
import type { MemberScope } from "./scope.js";

/** A member as other contexts may show them (`describeMembers`). */
export interface MemberSummary {
  membershipId: string;
  name: string;
  role: WorkspaceRole;
  /** Only for callers allowed to read member emails (Owner and Admin). */
  email?: string;
}

/** Read-only workspace settings for other contexts (`workspaceSettings`). */
export interface WorkspaceSettings {
  name: string;
  currency: string;
  currencyLocked: boolean;
  timezone: string;
  defaultPhoneRegion: string | null;
  status: string;
  /** Closed by the platform: nobody works in it, and nothing goes out for it. */
  suspended: boolean;
  /** When its last suspension ended. What was due before it is not sent late (BR-OPS-015). */
  reactivatedAt: Date | null;
}

/**
 * Whether the membership is an active member of the actor's workspace. The row is share-locked, so it cannot be
 * deactivated before the caller's transaction commits. Used where a caller reports its own error (Leads conversion:
 * OWNER_INACTIVE, BR-LEA-017).
 */
/** The next active workspaces by ID, for a system job that may see them all. */
export async function activeWorkspaceIds(tx: Transaction, after: string | null, limit: number): Promise<string[]> {
  const rows = await tx
    .select({ id: workspaces.id })
    .from(workspaces)
    .where(and(eq(workspaces.status, "ACTIVE"), after === null ? undefined : gt(workspaces.id, after)))
    .orderBy(asc(workspaces.id))
    .limit(limit);
  return rows.map(({ id }) => id);
}

/** Which of `ids` are active memberships of the workspace. */
export async function activeMembershipIds(tx: Transaction, workspaceId: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), inArray(memberships.id, [...ids]), eq(memberships.status, "ACTIVE")));
  return new Set(rows.map((row) => row.id));
}

/** How many active members the workspace has: the seats in use. */
export function activeMemberCount(tx: Transaction, workspaceId: string): Promise<number> {
  return tx.$count(memberships, and(eq(memberships.workspaceId, workspaceId), eq(memberships.status, "ACTIVE")));
}

export async function isActiveMember(tx: Transaction, actor: Pick<ActorContext, "workspaceId">, membershipId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: memberships.id })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, actor.workspaceId),
        eq(memberships.id, membershipId),
        eq(memberships.status, "ACTIVE"),
      ),
    )
    .for("share");
  return Boolean(row);
}

/**
 * `membersWithPermission`: the active members whose role holds `permission` now (custom roles through their grants),
 * for messages that go to whoever may act, such as Owners and Admins (Notifications). Read in the caller's unit of work.
 */
export async function membersWithPermission(tx: Transaction, workspaceId: string, permission: Permission): Promise<string[]> {
  const rows = await tx
    .select({ id: memberships.id, role: memberships.role, customRoleId: memberships.customRoleId })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.status, "ACTIVE")));
  const found: string[] = [];
  for (const row of rows) {
    const grants = row.role === "CUSTOM" ? await grantsOf(tx, workspaceId, row.customRoleId) : undefined;
    if (can({ role: row.role as WorkspaceRole, ...(grants ? { grants } : {}) }, permission)) found.push(row.id);
  }
  return found;
}

/**
 * `assertActiveMember`: the membership must be Active in the actor's workspace (400 INACTIVE_MEMBER otherwise, also for
 * an unknown or foreign ID, so a caller learns nothing about other workspaces) and, with `within`, allowed by that
 * member scope (403 FORBIDDEN). Runs in the caller's unit of work and takes a share lock on the membership, so a
 * concurrent deactivation (which locks it for update) waits for the caller's commit or is seen by it: a record is never
 * assigned to a member whose deactivation committed first.
 */
export async function assertActiveMember(
  tx: Transaction,
  actor: Pick<ActorContext, "workspaceId">,
  membershipId: string,
  options: { within?: MemberScope } = {},
): Promise<void> {
  if (!(await isActiveMember(tx, actor, membershipId))) {
    throw apiError(400, "INACTIVE_MEMBER", "Choose an active member of this workspace.");
  }
  if (options.within && !options.within.allows(membershipId)) {
    throw apiError(403, "FORBIDDEN", "You can only choose members of your teams.");
  }
}

/**
 * `memberActor`: the actor context of another Active member of the actor's workspace, so a caller can ask an owner's
 * visibility rules about that member (Engagement: a task's assignee must be able to see its record, BR-ENG-002). Null
 * for an unknown, foreign or inactive membership. Share-locks the membership like `isActiveMember`, so a concurrent
 * deactivation waits for the caller's commit or is seen by it.
 */
export async function memberActor(tx: Transaction, actor: Pick<ActorContext, "workspaceId">, membershipId: string): Promise<ActorContext | null> {
  const [row] = await tx
    .select({ id: memberships.id, userId: memberships.userId, role: memberships.role, customRoleId: memberships.customRoleId })
    .from(memberships)
    .where(
      and(
        eq(memberships.workspaceId, actor.workspaceId),
        eq(memberships.id, membershipId),
        eq(memberships.status, "ACTIVE"),
      ),
    )
    .for("share");
  if (!row) return null;
  const found: ActorContext = { workspaceId: actor.workspaceId, membershipId: row.id, userId: row.userId, role: row.role as WorkspaceRole };
  if (row.role === "CUSTOM") found.grants = await grantsOf(tx, actor.workspaceId, row.customRoleId);
  return found;
}

/** `workspaceSettings`, read in the caller's unit of work. */
export async function workspaceSettings(tx: Transaction, workspaceId: string): Promise<WorkspaceSettings> {
  const [row] = await tx
    .select({
      name: workspaces.name,
      currency: workspaces.currency,
      currencyLockedAt: workspaces.currencyLockedAt,
      timezone: workspaces.timezone,
      defaultPhoneRegion: workspaces.defaultPhoneRegion,
      status: workspaces.status,
      suspendedAt: workspaces.suspendedAt,
      reactivatedAt: workspaces.reactivatedAt,
    })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (!row) throw notFound();
  return {
    name: row.name,
    currency: row.currency,
    currencyLocked: row.currencyLockedAt !== null,
    timezone: row.timezone,
    defaultPhoneRegion: row.defaultPhoneRegion,
    status: row.status,
    suspended: row.suspendedAt !== null,
    reactivatedAt: row.reactivatedAt,
  };
}

/** `describeMembers`: names and roles of memberships (any status); emails only for Owner and Admin. */
@Injectable()
export class MemberDirectory {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
  ) {}

  /**
   * `activeMembersByEmail`: the active memberships of the actor's workspace whose accounts use these emails, keyed by
   * the lowercase email. Emails of no account, or of no active member, are absent. For an import's Owner column.
   */
  async activeMembersByEmail(actor: Pick<ActorContext, "workspaceId">, emails: readonly string[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    for (const email of new Set(emails.map((value) => value.trim().toLowerCase()).filter(Boolean))) {
      const userId = await this.identity.findUserByEmail(email);
      if (!userId) continue;
      const [row] = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
        tx
          .select({ id: memberships.id })
          .from(memberships)
          .where(and(eq(memberships.workspaceId, actor.workspaceId), eq(memberships.userId, userId), eq(memberships.status, "ACTIVE"))),
      );
      if (row) found.set(email, row.id);
    }
    return found;
  }

  /** `namesOf`: only the names, for what is shown to someone who is no member, such as a visitor who books a time. */
  async namesOf(workspaceId: string, membershipIds: readonly string[]): Promise<Map<string, string>> {
    const ids = [...new Set(membershipIds)];
    if (ids.length === 0) return new Map();
    const rows = await this.database.run({ workspaceId }, (tx) =>
      tx.select({ id: memberships.id, userId: memberships.userId }).from(memberships).where(and(eq(memberships.workspaceId, workspaceId), inArray(memberships.id, ids))),
    );
    const people = await this.identity.describeUsers(rows.map((row) => row.userId));
    return new Map(rows.flatMap((row) => (people.has(row.userId) ? [[row.id, people.get(row.userId)?.name ?? ""] as const] : [])));
  }

  async describeMembers(actor: ActorContext, membershipIds: readonly string[]): Promise<Map<string, MemberSummary>> {
    const ids = [...new Set(membershipIds)];
    if (ids.length === 0) return new Map();
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx
        .select({ id: memberships.id, userId: memberships.userId, role: memberships.role })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, actor.workspaceId), inArray(memberships.id, ids))),
    );
    const people = await this.identity.describeUsers(rows.map((row) => row.userId));
    const withEmail = can(actor, "members.email.read");
    return new Map(
      rows.map((row) => {
        const person = people.get(row.userId);
        const summary: MemberSummary = {
          membershipId: row.id,
          name: person?.name ?? "Unknown member",
          role: row.role as WorkspaceRole,
          ...(withEmail && person ? { email: person.email } : {}),
        };
        return [row.id, summary];
      }),
    );
  }
}
