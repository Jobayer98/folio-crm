import { Inject, Injectable } from "@nestjs/common";
import type { ListMembershipsQuery, MembershipStatus, UpdateMembershipInput, WorkspaceRole } from "@folio/contracts/tenancy";
import { workspaceMemberships as memberships, teamMembers, workspaces } from "@folio/database/schema/tenancy";
import { and, asc, eq, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { IdentityDirectory } from "../auth/public.js";
import { Database, apiError, notFound } from "../platform/public.js";
import { after, decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { can } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";

const DEFAULT_PAGE = 25;
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to change this member.");

interface MembershipRow {
  id: string;
  userId: string;
  role: WorkspaceRole;
  status: MembershipStatus;
  version: number;
  createdAt: Date;
}
const columns = {
  id: memberships.id,
  userId: memberships.userId,
  role: memberships.role,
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

  /** REQ-TEN-011: everyone sees names, roles and statuses; only Owner and Admin see emails (TM-20). */
  async list(actor: ActorContext, query: ListMembershipsQuery) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const status = query.status ?? "";
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, status) : undefined;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, (tx) =>
      tx
        .select({ ...columns, position: microseconds(memberships.createdAt) })
        .from(memberships)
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
    const withEmail = can(actor.role, "members.email.read");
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
   * REQ-TEN-008 and REQ-TEN-009 under BR-TEN-001 and BR-TEN-004. Locks the workspace row, then the Owner memberships
   * in ID order, then the target (Tenancy §F concurrency), so concurrent demotions of the last Owners serialize and
   * one of them fails with LAST_OWNER (AC-TEN-029). Audited in the same transaction (REQ-TEN-014).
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
        .where(and(eq(memberships.workspaceId, actor.workspaceId), eq(memberships.id, membershipId)))
        .for("update")) as MembershipRow[];
      if (!target) throw notFound();
      // BR-TEN-001 first: whoever tries to remove the last Active Owner gets LAST_OWNER (AC-TEN-028), including the
      // loser of two concurrent demotions, whose own role the winner may just have changed (AC-TEN-029).
      const losesOwner =
        target.status === "ACTIVE" &&
        target.role === "OWNER" &&
        (input.status === "DEACTIVATED" || (input.role !== undefined && input.role !== "OWNER"));
      if (losesOwner && owners.length <= 1) {
        throw apiError(409, "LAST_OWNER", "A workspace needs at least one active Owner. Promote someone else first.");
      }
      // The caller's own membership may have changed since the pipeline ran; re-read it under the same locks.
      const caller = (await reconfirmActor(tx, actor)).role;
      this.authorize(caller, target, input);
      if (target.version !== input.expectedVersion) {
        throw apiError(409, "VERSION_CONFLICT", "This member changed since you loaded it. Reload and try again.");
      }
      if (target.status === "DEACTIVATED") {
        throw apiError(409, "MEMBERSHIP_DEACTIVATED", "This member is deactivated. Invite them again to restore access.");
      }
      if (input.role !== undefined && input.role === target.role) return { row: target, caller };
      const [row] = (await tx
        .update(memberships)
        .set(
          input.status === "DEACTIVATED"
            ? { status: "DEACTIVATED", deactivatedAt: sql`statement_timestamp()`, version: target.version + 1 }
            : { role: input.role, version: target.version + 1 },
        )
        .where(eq(memberships.id, target.id))
        .returning(columns)) as MembershipRow[];
      if (!row) throw notFound();
      // BR-TEN-017 (W6, AC-TEN-030): leaving the Manager role clears every team-manager flag in this transaction. The
      // target row is locked above, and putTeamMember takes the same lock before setting a flag.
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
                ...(cleared.length ? { managerFlagsCleared: cleared.map((entry) => entry.teamId).sort() } : {}),
              },
            },
      );
      return { row, caller };
    });
    const people = await this.identity.describeUsers([result.row.userId]);
    return { data: this.view(result.row, people.get(result.row.userId), can(result.caller, "members.email.read")) };
  }

  /** BR-TEN-004 and the Admin-on-Admin rule (Tenancy §I note, D30). */
  private authorize(role: WorkspaceRole, target: MembershipRow, input: UpdateMembershipInput) {
    if (input.status === "DEACTIVATED") {
      if (!can(role, "members.deactivate")) throw forbidden();
      if (role !== "OWNER" && (target.role === "OWNER" || target.role === "ADMIN")) throw forbidden();
      return;
    }
    if (!can(role, "members.role.update")) throw forbidden();
    if (role === "OWNER") return;
    const movable: WorkspaceRole[] = ["MANAGER", "REP"];
    if (!movable.includes(target.role) || !input.role || !movable.includes(input.role)) throw forbidden();
  }

  private view(row: MembershipRow, person: { name: string; email: string } | undefined, withEmail: boolean) {
    return {
      membershipId: row.id,
      userId: row.userId,
      name: person?.name ?? "Unknown member",
      ...(withEmail && person ? { email: person.email } : {}),
      role: row.role,
      status: row.status,
      version: row.version,
      joinedAt: row.createdAt.toISOString(),
    };
  }
}
