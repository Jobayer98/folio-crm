import { Inject, Injectable } from "@nestjs/common";
import type { MembershipStatus, WorkspaceRole } from "@folio/contracts/tenancy";
import { workspaceMemberships as memberships, teamMembers, teams } from "@folio/database/schema/tenancy";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { IdentityDirectory } from "../auth/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { can } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";

export interface TeamMemberView {
  membershipId: string;
  name: string;
  role: WorkspaceRole;
  status: MembershipStatus;
  isManager: boolean;
}
export interface TeamView {
  teamId: string;
  name: string;
  createdAt: string;
  members: TeamMemberView[];
}

interface TeamRow {
  id: string;
  name: string;
  createdAt: Date;
}
interface MemberRow {
  teamId: string;
  membershipId: string;
  userId: string;
  role: WorkspaceRole;
  status: MembershipStatus;
  isManager: boolean;
}

const teamColumns = { id: teams.id, name: teams.name, createdAt: teams.createdAt };
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const duplicate = () => apiError(409, "DUPLICATE_NAME", "Another team already has this name.", { name: "Another team already has this name." });

function sqlState(error: unknown): string | undefined {
  for (let current = error; current && typeof current === "object"; current = (current as { cause?: unknown }).cause) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

/** Re-reads the caller under the command's transaction (review CR-2); a demoted caller gets 403. */
async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await reconfirmActor(tx, actor);
  if (!can(caller.role, "teams.manage")) throw forbidden();
  return caller;
}

/**
 * Teams and team members (REQ-TEN-010, BR-TEN-006, 017, 019). Every statement runs in the workspace's unit of work,
 * so RLS confines it to that workspace and an ID from another workspace is simply not found (AC-TEN-021). Every change
 * writes one audit entry in the same transaction; a request that changes nothing writes none (BR-TEN-025).
 */
@Injectable()
export class Teams {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
  ) {}

  /** REQ-TEN-011: every role reads teams with member names, roles, statuses and flags; never emails. */
  async list(actor: ActorContext) {
    const { rows, members } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const rows = (await tx
        .select(teamColumns)
        .from(teams)
        .where(eq(teams.workspaceId, actor.workspaceId))
        .orderBy(asc(sql`lower(${teams.name})`), asc(teams.id))) as TeamRow[];
      return { rows, members: await this.members(tx, actor.workspaceId, rows.map((row) => row.id)) };
    });
    return { data: await this.views(rows, members) };
  }

  async create(actor: ActorContext, name: string) {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      // DO NOTHING without a target covers the case-insensitive unique index, including a concurrent create.
      const [created] = (await tx
        .insert(teams)
        .values({ workspaceId: actor.workspaceId, name })
        .onConflictDoNothing()
        .returning(teamColumns)) as TeamRow[];
      if (!created) throw duplicate();
      await append(tx, member(caller), { action: "team.created", entityType: "team", entityId: created.id, changes: { name } });
      return created;
    });
    return { data: { teamId: row.id, name: row.name, createdAt: row.createdAt.toISOString(), members: [] } };
  }

  async rename(actor: ActorContext, teamId: string, name: string) {
    const { row, members } = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const [current] = (await tx
        .select(teamColumns)
        .from(teams)
        .where(and(eq(teams.workspaceId, actor.workspaceId), eq(teams.id, teamId)))
        .for("update")) as TeamRow[];
      if (!current) throw notFound();
      let row = current;
      if (current.name !== name) {
        try {
          // A savepoint, so a unique violation from a concurrent rename becomes 409 instead of aborting the unit.
          [row] = (await tx.transaction((savepoint) =>
            savepoint.update(teams).set({ name }).where(eq(teams.id, teamId)).returning(teamColumns),
          )) as [TeamRow];
        } catch (error) {
          if (sqlState(error) === "23505") throw duplicate();
          throw error;
        }
        await append(tx, member(caller), {
          action: "team.renamed",
          entityType: "team",
          entityId: teamId,
          changes: { name: { old: current.name, new: name } },
        });
      }
      return { row, members: await this.members(tx, actor.workspaceId, [teamId]) };
    });
    const [view] = await this.views([row], members);
    return { data: view };
  }

  /** BR-TEN-019: deletes the team and, by cascade, its member rows; memberships and records are untouched. */
  async delete(actor: ActorContext, teamId: string) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const [gone] = await tx
        .delete(teams)
        .where(and(eq(teams.workspaceId, actor.workspaceId), eq(teams.id, teamId)))
        .returning({ name: teams.name });
      if (!gone) throw notFound();
      await append(tx, member(caller), { action: "team.deleted", entityType: "team", entityId: teamId, changes: { name: gone.name } });
    });
  }

  /**
   * Adds a member or sets their flag. Locks the team (so it cannot be deleted meanwhile), then the membership, the
   * same row `updateMembership` locks before clearing flags, so a flag is never left on a non-Manager (BR-TEN-017).
   */
  async putMember(actor: ActorContext, teamId: string, membershipId: string, isManager: boolean) {
    const result = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const [team] = await tx
        .select({ id: teams.id })
        .from(teams)
        .where(and(eq(teams.workspaceId, actor.workspaceId), eq(teams.id, teamId)))
        .for("share");
      const [target] = await tx
        .select({ id: memberships.id, userId: memberships.userId, role: memberships.role, status: memberships.status })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, actor.workspaceId), eq(memberships.id, membershipId)))
        .for("update");
      if (!team || !target) throw notFound();
      if (target.status !== "ACTIVE") {
        throw apiError(400, "INACTIVE_MEMBER", "Only active members can join a team or change their flag.");
      }
      if (isManager && target.role !== "MANAGER") {
        throw apiError(400, "NOT_MANAGER_ROLE", "Only members with the Manager role can manage a team.");
      }
      const [existing] = await tx
        .select({ isManager: teamMembers.isManager })
        .from(teamMembers)
        .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.membershipId, membershipId)))
        .for("update");
      if (!existing) {
        await tx.insert(teamMembers).values({ workspaceId: actor.workspaceId, teamId, membershipId, isManager });
        await append(tx, member(caller), {
          action: "team.member-added",
          entityType: "team",
          entityId: teamId,
          changes: { membershipId, isManager },
        });
      } else if (existing.isManager !== isManager) {
        await tx
          .update(teamMembers)
          .set({ isManager })
          .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.membershipId, membershipId)));
        await append(tx, member(caller), {
          action: "team.manager-changed",
          entityType: "team",
          entityId: teamId,
          changes: { membershipId, isManager: { old: existing.isManager, new: isManager } },
        });
      }
      return target;
    });
    const people = await this.identity.describeUsers([result.userId]);
    const data: TeamMemberView = {
      membershipId: result.id,
      name: people.get(result.userId)?.name ?? "Unknown member",
      role: result.role as WorkspaceRole,
      status: result.status as MembershipStatus,
      isManager,
    };
    return { data };
  }

  async removeMember(actor: ActorContext, teamId: string, membershipId: string) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const [gone] = await tx
        .delete(teamMembers)
        .where(
          and(
            eq(teamMembers.workspaceId, actor.workspaceId),
            eq(teamMembers.teamId, teamId),
            eq(teamMembers.membershipId, membershipId),
          ),
        )
        .returning({ isManager: teamMembers.isManager });
      if (!gone) throw notFound();
      await append(tx, member(caller), {
        action: "team.member-removed",
        entityType: "team",
        entityId: teamId,
        changes: { membershipId, isManager: gone.isManager },
      });
    });
  }

  private async members(tx: Transaction, workspaceId: string, teamIds: string[]): Promise<MemberRow[]> {
    if (teamIds.length === 0) return [];
    return (await tx
      .select({
        teamId: teamMembers.teamId,
        membershipId: teamMembers.membershipId,
        userId: memberships.userId,
        role: memberships.role,
        status: memberships.status,
        isManager: teamMembers.isManager,
      })
      .from(teamMembers)
      .innerJoin(
        memberships,
        and(eq(memberships.workspaceId, teamMembers.workspaceId), eq(memberships.id, teamMembers.membershipId)),
      )
      .where(and(eq(teamMembers.workspaceId, workspaceId), inArray(teamMembers.teamId, teamIds)))) as MemberRow[];
  }

  private async views(rows: TeamRow[], members: MemberRow[]): Promise<TeamView[]> {
    const people = await this.identity.describeUsers(members.map((m) => m.userId));
    const byTeam = new Map<string, TeamMemberView[]>();
    for (const m of members) {
      const list = byTeam.get(m.teamId) ?? [];
      list.push({
        membershipId: m.membershipId,
        name: people.get(m.userId)?.name ?? "Unknown member",
        role: m.role,
        status: m.status,
        isManager: m.isManager,
      });
      byTeam.set(m.teamId, list);
    }
    const order = (a: TeamMemberView, b: TeamMemberView) =>
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }) || a.membershipId.localeCompare(b.membershipId);
    return rows.map((row) => ({
      teamId: row.id,
      name: row.name,
      createdAt: row.createdAt.toISOString(),
      members: (byTeam.get(row.id) ?? []).sort(order),
    }));
  }
}

const member = (caller: ActorContext) =>
  ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;
