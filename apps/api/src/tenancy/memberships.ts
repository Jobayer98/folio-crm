import { Inject, Injectable } from "@nestjs/common";
import type { ListMembershipsQuery, MembershipStatus, UpdateMembershipInput, WorkspaceRole } from "@folio/contracts/tenancy";
import { customRoles, workspaceMemberships as memberships, teamMembers, workspaces } from "@folio/database/schema/tenancy";
import { and, asc, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { IdentityDirectory } from "../auth/public.js";
import { Database, apiError, notFound } from "../platform/public.js";
import { after, decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { membershipDeactivated, membershipRoleChanged } from "./events.js";
import { can } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";
import { assertWithinCeiling } from "./roles.js";
import { endMemberShares } from "./shares.js";

const DEFAULT_PAGE = 25;
const roleJoin = and(eq(customRoles.workspaceId, memberships.workspaceId), eq(customRoles.id, memberships.customRoleId));
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to change this member.");

interface MembershipRow {
  id: string;
  userId: string;
  role: WorkspaceRole;
  customRoleId: string | null;
  customRoleName: string | null;
  status: MembershipStatus;
  version: number;
  createdAt: Date;
}
const columns = {
  id: memberships.id,
  userId: memberships.userId,
  role: memberships.role,
  customRoleId: memberships.customRoleId,
  customRoleName: customRoles.name,
  status: memberships.status,
  version: memberships.version,
  createdAt: memberships.createdAt,
};

@Injectable()
export class Memberships {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
  ) {}

  /** Everyone sees names, roles and statuses; only Owner and Admin see emails. */
  async list(actor: ActorContext, query: ListMembershipsQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const status = query.status ?? "";
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, status) : undefined;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx
        .select({ ...columns, position: microseconds(memberships.createdAt) })
        .from(memberships)
        .leftJoin(customRoles, roleJoin)
        .where(
          and(
            eq(memberships.workspaceId, actor.workspaceId),
            query.status ? eq(memberships.status, query.status) : undefined,
            position ? after(memberships.createdAt, memberships.id, position) : undefined,
          ),
        )
        .orderBy(asc(memberships.createdAt), asc(memberships.id))
        .limit(limit + 1),
    );
    const page = rows.slice(0, limit) as Array<MembershipRow & { position: string }>;
    const people = await this.identity.describeUsers(page.map((row) => row.userId));
    const withEmail = can(actor, "members.email.read");
    const last = page.at(-1);
    return {
      data: page.map((row) => this.view(row, people.get(row.userId), withEmail)),
      nextCursor:
        rows.length > limit && last
          ? encodeCursor(actor.workspaceId, status, { at: last.position, id: last.id })
          : null,
    };
  }

  /**
   * BR-TEN-001, BR-TEN-004. Locks the workspace row, then the Owner memberships in ID order, then the target, so
   * concurrent demotions of the last Owners serialize and one of them fails with LAST_OWNER. Audited in the same
   * transaction.
   */
  async update(actor: ActorContext, membershipId: string, input: UpdateMembershipInput) {
    const result = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, actor.workspaceId)).for("update");
      const owners = await tx
        .select({ id: memberships.id })
        .from(memberships)
        .where(
          and(
            eq(memberships.workspaceId, actor.workspaceId),
            eq(memberships.role, "OWNER"),
            eq(memberships.status, "ACTIVE"),
          ),
        )
        .orderBy(asc(memberships.id))
        .for("update");
      const [target] = (await tx
        .select(columns)
        .from(memberships)
        .leftJoin(customRoles, roleJoin)
        .where(and(eq(memberships.workspaceId, actor.workspaceId), eq(memberships.id, membershipId)))
        .for("update", { of: memberships })) as MembershipRow[];
      if (!target) throw notFound();
      // BR-TEN-001 first: whoever tries to remove the last Active Owner gets LAST_OWNER, including the loser of two
      // concurrent demotions, whose own role the winner may just have changed.
      const losesOwner =
        target.status === "ACTIVE" &&
        target.role === "OWNER" &&
        (input.status === "DEACTIVATED" || (input.role !== undefined && input.role !== "OWNER"));
      if (losesOwner && owners.length <= 1) {
        throw apiError(409, "LAST_OWNER", "A workspace needs at least one active Owner. Promote someone else first.");
      }
      // The caller's own membership may have changed since the pipeline ran; re-read it under the same locks.
      const caller = await reconfirmActor(tx, actor);
      this.authorize(caller, target, input);
      if (target.version !== input.expectedVersion) {
        throw apiError(409, "VERSION_CONFLICT", "This member changed since you loaded it. Reload and try again.");
      }
      if (target.status === "DEACTIVATED") {
        throw apiError(409, "MEMBERSHIP_DEACTIVATED", "This member is deactivated. Invite them again to restore access.");
      }
      const customRoleId = input.role === "CUSTOM" ? (input.customRoleId ?? null) : null;
      let customRoleName: string | null = null;
      if (customRoleId) {
        // Share-locks the role, so a concurrent delete waits for this assignment and then finds it in use.
        const [role] = await tx
          .select({ id: customRoles.id, name: customRoles.name })
          .from(customRoles)
          .where(and(eq(customRoles.workspaceId, actor.workspaceId), eq(customRoles.id, customRoleId)))
          .for("share");
        if (!role) throw apiError(404, "NOT_FOUND", "This role is no longer available.");
        await assertWithinCeiling(tx, caller, customRoleId);
        customRoleName = role.name;
      }
      if (input.role !== undefined && input.role === target.role && customRoleId === target.customRoleId) return { row: target, caller };
      const [updated] = await tx
        .update(memberships)
        .set(
          input.status === "DEACTIVATED"
            ? { status: "DEACTIVATED", deactivatedAt: sql`statement_timestamp()`, version: target.version + 1 }
            : { role: input.role, customRoleId, version: target.version + 1 },
        )
        .where(eq(memberships.id, target.id))
        .returning({ id: memberships.id, userId: memberships.userId, role: memberships.role, customRoleId: memberships.customRoleId, status: memberships.status, version: memberships.version, createdAt: memberships.createdAt });
      if (!updated) throw notFound();
      // BR-TEN-037: a deactivated member's shares end, both those they received and those they made.
      if (input.status === "DEACTIVATED") {
        await endMemberShares(tx, actor.workspaceId, target.id);
        await membershipDeactivated(tx, { membershipId: target.id, actorMembershipId: actor.membershipId });
      }
      if (input.role !== undefined && updated.role !== target.role) {
        await membershipRoleChanged(tx, { membershipId: target.id, from: target.role, to: updated.role }, actor.membershipId);
      }
      const row: MembershipRow = {
        ...updated,
        role: updated.role as WorkspaceRole,
        status: updated.status as MembershipStatus,
        customRoleName: input.status === "DEACTIVATED" ? target.customRoleName : customRoleName,
      };
      // BR-TEN-017: leaving the Manager role clears every team-manager flag in this transaction. The target row is
      // locked above, and putTeamMember takes the same lock before setting a flag.
      const cleared =
        input.role !== undefined && target.role === "MANAGER" && input.role !== "MANAGER"
          ? await tx
              .update(teamMembers)
              .set({ isManager: false })
              .where(
                and(
                  eq(teamMembers.workspaceId, actor.workspaceId),
                  eq(teamMembers.membershipId, target.id),
                  eq(teamMembers.isManager, true),
                ),
              )
              .returning({ teamId: teamMembers.teamId })
          : [];
      await append(
        tx,
        { type: "MEMBER", workspaceId: actor.workspaceId, membershipId: actor.membershipId },
        input.status === "DEACTIVATED"
          ? {
              action: "membership.deactivated",
              entityType: "membership",
              entityId: target.id,
              changes: { status: { old: target.status, new: "DEACTIVATED" } },
            }
          : {
              action: "membership.role-changed",
              entityType: "membership",
              entityId: target.id,
              changes: {
                role: { old: target.role, new: row.role },
                ...(target.customRoleId !== row.customRoleId ? { customRoleId: { old: target.customRoleId, new: row.customRoleId } } : {}),
                ...(cleared.length ? { managerFlagsCleared: cleared.map((entry) => entry.teamId).sort() } : {}),
              },
            },
      );
      return { row, caller };
    });
    const people = await this.identity.describeUsers([result.row.userId]);
    return { data: this.view(result.row, people.get(result.row.userId), can(result.caller, "members.email.read")) };
  }

  /**
   * BR-TEN-004, the Admin-on-Admin rule, and BR-TEN-035: an Admin moves members only between Manager, Rep and custom
   * roles, and nobody gives themself a custom role or changes their own while holding one.
   */
  private authorize(caller: ActorContext, target: MembershipRow, input: UpdateMembershipInput) {
    if (input.status === "DEACTIVATED") {
      if (!can(caller, "members.deactivate")) throw forbidden();
      if (caller.role !== "OWNER" && (target.role === "OWNER" || target.role === "ADMIN")) throw forbidden();
      return;
    }
    if (!can(caller, "members.role.update")) throw forbidden();
    if (target.id === caller.membershipId && (input.role === "CUSTOM" || target.role === "CUSTOM")) {
      throw apiError(403, "FORBIDDEN", "You cannot give yourself a custom role.");
    }
    if (caller.role === "OWNER") return;
    const movable: WorkspaceRole[] = ["MANAGER", "REP", "CUSTOM"];
    if (!movable.includes(target.role) || !input.role || !movable.includes(input.role)) throw forbidden();
  }

  private view(row: MembershipRow, person: { name: string; email: string } | undefined, withEmail: boolean) {
    return {
      membershipId: row.id,
      userId: row.userId,
      name: person?.name ?? "Unknown member",
      ...(withEmail && person ? { email: person.email } : {}),
      role: row.role,
      customRoleId: row.customRoleId,
      customRoleName: row.customRoleName,
      status: row.status,
      version: row.version,
      joinedAt: row.createdAt.toISOString(),
    };
  }
}
