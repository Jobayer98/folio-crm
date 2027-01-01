import { departments, recordShares, teamMembers, teams, workspaceMemberships, type ShareEntity } from "@folio/database/schema/tenancy";
import type { GrantScope } from "@folio/contracts/tenancy";
import { and, asc, eq, inArray, isNotNull, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { apiError, notFound, type Transaction } from "../platform/public.js";
import { can, type Permission } from "./permissions.js";
import type { ActorContext } from "./pipeline.js";

/**
 * Which records one permission reaches (BR-TEN-038): every record, or only those owned by a set of members. Opaque:
 * other contexts build their conditions with `condition` and `allows`, never from the owner list, so the rule of who
 * sees what lives here alone.
 */
export class RecordScope {
  readonly #owners: readonly string[] | null;
  readonly #shared: readonly string[];

  private constructor(owners: readonly string[] | null, shared: readonly string[]) {
    this.#owners = owners;
    this.#shared = shared;
  }

  /** @internal Tenancy only. `shared`: records shared with the actor beyond their owners (BR-TEN-037). */
  static of(owners: readonly string[] | null, shared: readonly string[] = []): RecordScope {
    return new RecordScope(owners === null ? null : [...new Set(owners)].sort(), owners === null ? [] : [...new Set(shared)].sort());
  }

  /** Whether every record of the workspace is in scope. */
  get all(): boolean {
    return this.#owners === null;
  }

  /**
   * The condition on a record's owner column, ANDed into the caller's query: `undefined` when every record is in scope,
   * `false` when none is. An unassigned record (owner null) is in scope only when every record is. With the record's ID
   * column, records shared with the actor are in scope too; without it, only the role's reach counts.
   */
  condition(ownerColumn: SQLWrapper, idColumn?: SQLWrapper): SQL | undefined {
    if (this.#owners === null) return undefined;
    const parts = [
      this.#owners.length ? inArray(ownerColumn, [...this.#owners]) : undefined,
      idColumn && this.#shared.length ? inArray(idColumn, [...this.#shared]) : undefined,
    ].filter((part): part is SQL => part !== undefined);
    if (parts.length === 0) return sql`false`;
    return parts.length === 1 ? parts[0] : or(...parts);
  }

  /** The same rule for a record already read; pass its ID to count a share. */
  allows(ownerId: string | null, recordId?: string): boolean {
    if (this.#owners === null) return true;
    if (ownerId !== null && this.#owners.includes(ownerId)) return true;
    return recordId !== undefined && this.#shared.includes(recordId);
  }
}

/**
 * Whom an actor may choose for one permission (BR-TEN-038): as an owner or assignee, a reassignment source or target, or
 * a report's member. Shares never widen it. Opaque like `RecordScope`.
 */
export class MemberScope {
  readonly #members: readonly string[] | null;
  readonly #self: string;

  private constructor(members: readonly string[] | null, self: string) {
    this.#members = members;
    this.#self = self;
  }

  /** @internal Tenancy only. */
  static of(members: readonly string[] | null, self: string): MemberScope {
    return new MemberScope(members === null ? null : [...new Set(members)].sort(), self);
  }

  /** Any member of the workspace. */
  get all(): boolean {
    return this.#members === null;
  }

  /** Nobody: the actor does not hold the permission. */
  get none(): boolean {
    return this.#members !== null && this.#members.length === 0;
  }

  /** Only the actor themself. */
  get onlySelf(): boolean {
    return this.#members !== null && this.#members.length === 1 && this.#members[0] === this.#self;
  }

  allows(membershipId: string): boolean {
    return this.#members === null || this.#members.includes(membershipId);
  }
}

const managed = alias(teamMembers, "managed");

/**
 * The owners a member reaches through one permission. Owner and Admin: everything. Rep: their own records. Manager: their
 * own plus every member, in any status, of the teams where they hold the team-manager flag. A custom role: what the
 * grant's scope says (BR-TEN-034). Read inside the caller's unit of work, which carries the workspace context, and never
 * cached across requests, so a team, department or grant change applies on the next request.
 */
async function reach(tx: Transaction, actor: ActorContext, permission: Permission): Promise<readonly string[] | null> {
  if (actor.role === "CUSTOM") return customReach(tx, actor, actor.grants?.get(permission));
  if (actor.role === "OWNER" || actor.role === "ADMIN") return null;
  if (actor.role !== "MANAGER") return [actor.membershipId];
  const teamIds = tx
    .select({ teamId: managed.teamId })
    .from(managed)
    .where(
      and(
        eq(managed.workspaceId, actor.workspaceId),
        eq(managed.membershipId, actor.membershipId),
        eq(managed.isManager, true),
      ),
    );
  const rows = await tx
    .selectDistinct({ membershipId: teamMembers.membershipId })
    .from(teamMembers)
    .where(and(eq(teamMembers.workspaceId, actor.workspaceId), inArray(teamMembers.teamId, teamIds)));
  return [actor.membershipId, ...rows.map((row) => row.membershipId)];
}

const mine = alias(teamMembers, "mine");
const myTeams = alias(teams, "my_teams");

/**
 * A custom grant's reach (BR-TEN-034). `ALL`: everything. `TEAM`: the holder and every member, in any status, of each
 * team the holder belongs to. `DEPARTMENT`: that, plus every member of every team in the departments of those teams.
 * `OWN`, and a grant without a scope: the holder's own records only. No grant: nothing.
 */
async function customReach(tx: Transaction, actor: ActorContext, scope: GrantScope | null | undefined): Promise<readonly string[] | null> {
  if (scope === undefined) return [];
  if (scope === "ALL") return null;
  if (scope !== "TEAM" && scope !== "DEPARTMENT") return [actor.membershipId];
  const memberOf = tx
    .select({ teamId: mine.teamId })
    .from(mine)
    .where(and(eq(mine.workspaceId, actor.workspaceId), eq(mine.membershipId, actor.membershipId)));
  const teamIds =
    scope === "TEAM"
      ? memberOf
      : tx
          .select({ teamId: teams.id })
          .from(teams)
          .where(
            and(
              eq(teams.workspaceId, actor.workspaceId),
              or(
                inArray(teams.id, memberOf),
                inArray(
                  teams.departmentId,
                  tx
                    .select({ departmentId: myTeams.departmentId })
                    .from(myTeams)
                    .where(and(eq(myTeams.workspaceId, actor.workspaceId), isNotNull(myTeams.departmentId), inArray(myTeams.id, memberOf))),
                ),
              ),
            ),
          );
  const rows = await tx
    .selectDistinct({ membershipId: teamMembers.membershipId })
    .from(teamMembers)
    .where(and(eq(teamMembers.workspaceId, actor.workspaceId), inArray(teamMembers.teamId, teamIds)));
  return [actor.membershipId, ...rows.map((row) => row.membershipId)];
}

/**
 * `recordScope`: the records the member may reach through `permission` (for example `deals.read` for a list,
 * `deals.update` for an edit). A permission the member does not hold reaches nothing, so a combined read (search, the
 * dashboard, a timeline) shows no entity whose read the member lacks.
 */
export async function recordScope(tx: Transaction, actor: ActorContext, permission: Permission): Promise<RecordScope> {
  if (!can(actor, permission)) return RecordScope.of([]);
  const owners = await reach(tx, actor, permission);
  if (owners === null) return RecordScope.of(null);
  return RecordScope.of(owners, await sharedWith(tx, actor, permission));
}

/** Which records a share opens for each permission: reading for READ and EDIT shares, editing for EDIT only. */
const shareable: Partial<Record<Permission, { entity: ShareEntity; access: Array<"READ" | "EDIT"> }>> = {
  "leads.read": { entity: "LEAD", access: ["READ", "EDIT"] },
  "leads.update": { entity: "LEAD", access: ["EDIT"] },
  "contacts.read": { entity: "CONTACT", access: ["READ", "EDIT"] },
  "contacts.update": { entity: "CONTACT", access: ["EDIT"] },
  "companies.read": { entity: "COMPANY", access: ["READ", "EDIT"] },
  "companies.update": { entity: "COMPANY", access: ["EDIT"] },
  "deals.read": { entity: "DEAL", access: ["READ", "EDIT"] },
  "deals.update": { entity: "DEAL", access: ["EDIT"] },
};

/**
 * The records shared with the actor, directly or through a team they belong to, that `permission` may use (BR-TEN-037).
 * Every other permission (archive, reassign, convert, merge, share) reaches through the role alone.
 */
async function sharedWith(tx: Transaction, actor: ActorContext, permission: Permission): Promise<string[]> {
  const rule = shareable[permission];
  if (!rule) return [];
  const myTeams = tx
    .select({ teamId: teamMembers.teamId })
    .from(teamMembers)
    .where(and(eq(teamMembers.workspaceId, actor.workspaceId), eq(teamMembers.membershipId, actor.membershipId)));
  const rows = await tx
    .selectDistinct({ recordId: recordShares.recordId })
    .from(recordShares)
    .where(
      and(
        eq(recordShares.workspaceId, actor.workspaceId),
        eq(recordShares.entity, rule.entity),
        inArray(recordShares.access, rule.access),
        or(eq(recordShares.granteeMembershipId, actor.membershipId), inArray(recordShares.granteeTeamId, myTeams)),
      ),
    );
  return rows.map((row) => row.recordId);
}

/**
 * `memberScope`: the members the actor may choose through `permission` (for example `deals.reassign` to give a deal to
 * someone else, `members.reassign` for a reassignment's source and target). A permission the member does not hold
 * allows nobody; a Rep's own scope allows only themself.
 */
export async function memberScope(tx: Transaction, actor: ActorContext, permission: Permission): Promise<MemberScope> {
  if (!can(actor, permission)) return MemberScope.of([], actor.membershipId);
  return MemberScope.of(await reach(tx, actor, permission), actor.membershipId);
}

/**
 * The scope of a report (BR-ANL-009): what `permission` reaches, or only one member's records. A member outside the
 * actor's scope, or one who is not in the workspace, is 403. The member may be deactivated: their records still count.
 */
export async function reportScope(
  tx: Transaction,
  actor: ActorContext,
  permission: Permission,
  ownerMembershipId: string | undefined,
): Promise<RecordScope> {
  const scope = await recordScope(tx, actor, permission);
  if (!ownerMembershipId) return scope;
  const allowed = scope.all
    ? (
        await tx
          .select({ id: workspaceMemberships.id })
          .from(workspaceMemberships)
          .where(and(eq(workspaceMemberships.workspaceId, actor.workspaceId), eq(workspaceMemberships.id, ownerMembershipId)))
      ).length > 0
    : scope.allows(ownerMembershipId);
  if (!allowed) throw apiError(403, "FORBIDDEN", "You can only report on members whose records you can see.");
  return RecordScope.of([ownerMembershipId]);
}

/** The teams a member belongs to, by name, read inside the caller's unit of work so a team change applies at once. */
export async function teamsOf(tx: Transaction, actor: Pick<ActorContext, "workspaceId" | "membershipId">): Promise<Array<{ id: string; name: string }>> {
  return tx
    .select({ id: teams.id, name: teams.name })
    .from(teamMembers)
    .innerJoin(teams, and(eq(teams.workspaceId, teamMembers.workspaceId), eq(teams.id, teamMembers.teamId)))
    .where(and(eq(teamMembers.workspaceId, actor.workspaceId), eq(teamMembers.membershipId, actor.membershipId)))
    .orderBy(asc(sql`lower(${teams.name})`), asc(teams.id));
}

/**
 * Records owned by any of these members, whoever asks: for the system's own count of how much work each of them has,
 * as in lead routing. What a member may see is `recordScope`'s to say, never this.
 */
export const workloadOf = (members: readonly string[], ownerColumn: SQLWrapper): SQL => RecordScope.of(members).condition(ownerColumn) ?? sql`false`;

/** The members of a team, any status, always in the same order. None for a team that was deleted. */
export async function membersOfTeam(tx: Transaction, workspaceId: string, teamId: string): Promise<string[]> {
  const rows = await tx
    .select({ membershipId: teamMembers.membershipId })
    .from(teamMembers)
    .where(and(eq(teamMembers.workspaceId, workspaceId), eq(teamMembers.teamId, teamId)))
    .orderBy(asc(teamMembers.membershipId));
  return rows.map((row) => row.membershipId);
}

/** Who manages a team, any status, always in the same order. */
export async function teamManagers(tx: Transaction, workspaceId: string, teamId: string): Promise<string[]> {
  const rows = await tx
    .select({ membershipId: teamMembers.membershipId })
    .from(teamMembers)
    .where(and(eq(teamMembers.workspaceId, workspaceId), eq(teamMembers.teamId, teamId), eq(teamMembers.isManager, true)))
    .orderBy(asc(teamMembers.membershipId));
  return rows.map((row) => row.membershipId);
}

/** Team names by ID within the workspace, for showing who a team view is for. Unknown IDs are left out. */
export async function teamNames(tx: Transaction, workspaceId: string, ids: readonly string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(and(eq(teams.workspaceId, workspaceId), inArray(teams.id, [...ids])));
  return new Map(rows.map((row) => [row.id, row.name]));
}

/**
 * The members of every team in the given departments, any status: what a `DEPARTMENT` scope reaches (BR-TEN-034).
 * Built-in roles never reach through departments.
 */
export async function departmentMembers(tx: Transaction, workspaceId: string, departmentIds: readonly string[]): Promise<string[]> {
  if (departmentIds.length === 0) return [];
  const rows = await tx
    .selectDistinct({ membershipId: teamMembers.membershipId })
    .from(teamMembers)
    .innerJoin(teams, and(eq(teams.workspaceId, teamMembers.workspaceId), eq(teams.id, teamMembers.teamId)))
    .innerJoin(departments, and(eq(departments.workspaceId, teams.workspaceId), eq(departments.id, teams.departmentId)))
    .where(and(eq(teamMembers.workspaceId, workspaceId), inArray(departments.id, [...departmentIds])));
  return rows.map((row) => row.membershipId).sort();
}

/**
 * The teams an actor leads through `permission` (BR-TEN-038): every team for an Owner or Admin (`all`), for a Manager
 * those where they hold the team-manager flag, none for everyone else. Read in the caller's unit of work.
 */
export async function ledTeams(tx: Transaction, actor: ActorContext, permission: Permission): Promise<{ all: boolean; ids: ReadonlySet<string> }> {
  if (!can(actor, permission)) return { all: false, ids: new Set() };
  if (actor.role === "OWNER" || actor.role === "ADMIN") return { all: true, ids: new Set() };
  if (actor.role !== "MANAGER") return { all: false, ids: new Set() };
  const rows = await tx
    .select({ teamId: teamMembers.teamId })
    .from(teamMembers)
    .where(and(eq(teamMembers.workspaceId, actor.workspaceId), eq(teamMembers.membershipId, actor.membershipId), eq(teamMembers.isManager, true)));
  return { all: false, ids: new Set(rows.map((row) => row.teamId)) };
}

/** A member a team report may list. */
export interface ReportMember {
  membershipId: string;
  active: boolean;
}

/**
 * Whose rows a report over several permissions has: everyone within reach of at least one of them, so Owners and Admins
 * get every member, a Manager their teams and themself, and a Rep only themself (BR-ANL-016). With `team`, only those
 * of them who belong to it. Shares never add anyone.
 */
export function membersInReport(all: readonly ReportMember[], reaches: ReadonlyArray<readonly string[] | null>, team: readonly string[] | null): ReportMember[] {
  const everyone = reaches.some((owners) => owners === null);
  const reached = new Set(reaches.flatMap((owners) => owners ?? []));
  const inTeam = team && new Set(team);
  return all.filter(({ membershipId }) => (everyone || reached.has(membershipId)) && (!inTeam || inTeam.has(membershipId)));
}

/**
 * `reportMembers`: the members of a report as `membersInReport` says, read in the caller's unit of work. A permission the
 * actor does not hold reaches nobody. 404 for a team the workspace does not have.
 */
export async function reportMembers(tx: Transaction, actor: ActorContext, permissions: readonly Permission[], teamId?: string): Promise<ReportMember[]> {
  const reaches: Array<readonly string[] | null> = [];
  for (const permission of permissions) if (can(actor, permission)) reaches.push(await reach(tx, actor, permission));
  if (teamId && !(await teamNames(tx, actor.workspaceId, [teamId])).has(teamId)) throw notFound();
  const team = teamId ? await membersOfTeam(tx, actor.workspaceId, teamId) : null;
  const rows = await tx
    .select({ membershipId: workspaceMemberships.id, status: workspaceMemberships.status })
    .from(workspaceMemberships)
    .where(eq(workspaceMemberships.workspaceId, actor.workspaceId));
  return membersInReport(rows.map(({ membershipId, status }) => ({ membershipId, active: status === "ACTIVE" })), reaches, team);
}

/** The teams an actor leads through `permission`, by name, as `ledTeams` finds them. */
export async function ledTeamNames(tx: Transaction, actor: ActorContext, permission: Permission): Promise<Array<{ id: string; name: string }>> {
  const led = await ledTeams(tx, actor, permission);
  if (!led.all && led.ids.size === 0) return [];
  return tx
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(and(eq(teams.workspaceId, actor.workspaceId), led.all ? undefined : inArray(teams.id, [...led.ids])))
    .orderBy(asc(sql`lower(${teams.name})`), asc(teams.id));
}

/** Whether the workspace has this team. If so, it cannot be deleted before the caller's transaction ends. */
export async function teamExists(tx: Transaction, workspaceId: string, teamId: string): Promise<boolean> {
  const [row] = await tx
    .select({ id: teams.id })
    .from(teams)
    .where(and(eq(teams.workspaceId, workspaceId), eq(teams.id, teamId)))
    .for("key share");
  return Boolean(row);
}
