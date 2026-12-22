import { Inject, Injectable } from "@nestjs/common";
import type { CreateDepartmentInput, UpdateDepartmentInput } from "@folio/contracts/tenancy";
import { departments, workspaceMemberships as memberships, teams } from "@folio/database/schema/tenancy";
import { and, asc, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { IdentityDirectory } from "../auth/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { assertActiveMember } from "./directory.js";
import { can } from "./permissions.js";
import { reconfirmActor, type ActorContext } from "./pipeline.js";
import type { Department } from "./types.js";

interface DepartmentRow {
  id: string;
  name: string;
  headMembershipId: string | null;
  version: number;
  createdAt: Date;
}

const columns = {
  id: departments.id,
  name: departments.name,
  headMembershipId: departments.headMembershipId,
  version: departments.version,
  createdAt: departments.createdAt,
};
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const duplicate = () => apiError(409, "DUPLICATE_NAME", "Another department already has this name.", { name: "Another department already has this name." });
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This department changed since you loaded it. Reload and try again.");
const hasTeams = () => apiError(409, "DEPARTMENT_HAS_TEAMS", "This department still has teams. Move or remove them first.");

function sqlState(error: unknown): string | undefined {
  for (let current = error; current && typeof current === "object"; current = (current as { cause?: unknown }).cause) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

/** Re-reads the caller under the command's transaction; one who lost `departments.manage` gets 403. */
async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await reconfirmActor(tx, actor);
  if (!can(caller, "departments.manage")) throw forbidden();
  return caller;
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

/**
 * Departments (BR-TEN-034): groups of whole teams with an optional head, who is a label and gains nothing. Every
 * statement runs in the workspace's unit of work, so RLS confines it to that workspace and another workspace's ID is
 * simply not found. Writes lock the department row first, so a delete and a change of its teams never interleave. Every
 * change writes one audit entry in the same transaction; a request that changes nothing writes none.
 */
@Injectable()
export class Departments {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(IdentityDirectory) private readonly identity: IdentityDirectory,
  ) {}

  /** Every role reads departments, their heads' names and their teams. */
  async list(actor: ActorContext) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const rows = (await tx
        .select(columns)
        .from(departments)
        .where(eq(departments.workspaceId, actor.workspaceId))
        .orderBy(asc(sql`lower(${departments.name})`), asc(departments.id))) as DepartmentRow[];
      return this.load(tx, actor.workspaceId, rows);
    });
    return { data: await this.views(loaded) };
  }

  async create(actor: ActorContext, input: CreateDepartmentInput) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const head = input.headMembershipId?.toLowerCase() ?? null;
      if (head) await assertActiveMember(tx, caller, head);
      // DO NOTHING without a target covers the case-insensitive unique index, including a concurrent create.
      const [created] = (await tx
        .insert(departments)
        .values({ workspaceId: caller.workspaceId, name: input.name, headMembershipId: head })
        .onConflictDoNothing()
        .returning(columns)) as DepartmentRow[];
      if (!created) throw duplicate();
      const teamIds = await this.placeTeams(tx, caller.workspaceId, created.id, (input.teamIds ?? []).map((id) => id.toLowerCase()));
      await append(tx, member(caller), {
        action: "department.created",
        entityType: "department",
        entityId: created.id,
        changes: { name: created.name, headMembershipId: head, teamIds },
      });
      return this.load(tx, caller.workspaceId, [created]);
    });
    const [view] = await this.views(loaded);
    return { data: view };
  }

  async update(actor: ActorContext, departmentId: string, input: UpdateDepartmentInput) {
    const loaded = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const current = await this.lock(tx, caller.workspaceId, departmentId);
      if (current.version !== input.expectedVersion) throw versionConflict();
      const changes: Record<string, unknown> = {};
      let row = current;
      const set: Partial<{ name: string; headMembershipId: string | null }> = {};
      if (input.name !== undefined && input.name !== current.name) {
        set.name = input.name;
        changes.name = { old: current.name, new: input.name };
      }
      const head = input.headMembershipId === undefined ? undefined : (input.headMembershipId?.toLowerCase() ?? null);
      if (head !== undefined && head !== current.headMembershipId) {
        if (head) await assertActiveMember(tx, caller, head);
        set.headMembershipId = head;
        changes.headMembershipId = { old: current.headMembershipId, new: head };
      }
      if (input.teamIds !== undefined) {
        const before = await this.teamsOf(tx, caller.workspaceId, departmentId);
        const wanted = input.teamIds.map((id) => id.toLowerCase());
        if (!sameSet(before, wanted)) {
          await tx
            .update(teams)
            .set({ departmentId: null })
            .where(and(eq(teams.workspaceId, caller.workspaceId), eq(teams.departmentId, departmentId)));
          await this.placeTeams(tx, caller.workspaceId, departmentId, wanted);
          changes.teamIds = { old: before, new: wanted };
        }
      }
      if (Object.keys(changes).length === 0) return this.load(tx, caller.workspaceId, [current]);
      try {
        // A savepoint, so a unique violation from a concurrent rename becomes 409 instead of aborting the unit.
        [row] = (await tx.transaction((savepoint) =>
          savepoint
            .update(departments)
            .set({ ...set, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
            .where(and(eq(departments.workspaceId, caller.workspaceId), eq(departments.id, departmentId)))
            .returning(columns),
        )) as [DepartmentRow];
      } catch (error) {
        if (sqlState(error) === "23505") throw duplicate();
        throw error;
      }
      await append(tx, member(caller), { action: "department.updated", entityType: "department", entityId: departmentId, changes });
      return this.load(tx, caller.workspaceId, [row]);
    });
    const [view] = await this.views(loaded);
    return { data: view };
  }

  /** BR-TEN-034: only a department without teams; its row lock holds off a concurrent change of its teams. */
  async delete(actor: ActorContext, departmentId: string) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const current = await this.lock(tx, caller.workspaceId, departmentId);
      if ((await this.teamsOf(tx, caller.workspaceId, departmentId)).length) throw hasTeams();
      await tx.delete(departments).where(and(eq(departments.workspaceId, caller.workspaceId), eq(departments.id, departmentId)));
      await append(tx, member(caller), { action: "department.deleted", entityType: "department", entityId: departmentId, changes: { name: current.name } });
    });
  }

  private async lock(tx: Transaction, workspaceId: string, departmentId: string): Promise<DepartmentRow> {
    const [row] = (await tx
      .select(columns)
      .from(departments)
      .where(and(eq(departments.workspaceId, workspaceId), eq(departments.id, departmentId)))
      .for("update")) as DepartmentRow[];
    if (!row) throw notFound();
    return row;
  }

  private async teamsOf(tx: Transaction, workspaceId: string, departmentId: string): Promise<string[]> {
    const rows = await tx
      .select({ id: teams.id })
      .from(teams)
      .where(and(eq(teams.workspaceId, workspaceId), eq(teams.departmentId, departmentId)))
      .orderBy(asc(teams.id));
    return rows.map((row) => row.id);
  }

  /**
   * Puts the teams in the department, locking them in ID order. An unknown team is 404; one already in another
   * department is 409 TEAM_IN_DEPARTMENT (a team is in at most one department; move it out there first).
   */
  private async placeTeams(tx: Transaction, workspaceId: string, departmentId: string, teamIds: string[]): Promise<string[]> {
    if (teamIds.length === 0) return [];
    const found = await tx
      .select({ id: teams.id, name: teams.name, departmentId: teams.departmentId })
      .from(teams)
      .where(and(eq(teams.workspaceId, workspaceId), inArray(teams.id, teamIds)))
      .orderBy(asc(teams.id))
      .for("update");
    if (found.length !== teamIds.length) throw apiError(404, "NOT_FOUND", "A team you chose was not found.");
    const taken = found.find((team) => team.departmentId !== null && team.departmentId !== departmentId);
    if (taken) {
      throw apiError(409, "TEAM_IN_DEPARTMENT", `The team ${taken.name} is already in another department. Remove it there first.`, {
        teamIds: `The team ${taken.name} is already in another department.`,
      });
    }
    await tx
      .update(teams)
      .set({ departmentId })
      .where(and(eq(teams.workspaceId, workspaceId), inArray(teams.id, teamIds)));
    return [...teamIds].sort();
  }

  /** Each department's teams (ordered by team name) and its head's account, in the caller's unit of work. */
  private async load(tx: Transaction, workspaceId: string, rows: DepartmentRow[]) {
    const ids = rows.map((row) => row.id);
    const placed = ids.length
      ? await tx
          .select({ id: teams.id, departmentId: teams.departmentId })
          .from(teams)
          .where(and(eq(teams.workspaceId, workspaceId), isNotNull(teams.departmentId), inArray(teams.departmentId, ids)))
          .orderBy(asc(sql`lower(${teams.name})`), asc(teams.id))
      : [];
    const headIds = [...new Set(rows.flatMap((row) => (row.headMembershipId ? [row.headMembershipId] : [])))];
    const heads = headIds.length
      ? await tx
          .select({ id: memberships.id, userId: memberships.userId })
          .from(memberships)
          .where(and(eq(memberships.workspaceId, workspaceId), inArray(memberships.id, headIds)))
      : [];
    return { rows, placed, heads };
  }

  private async views({ rows, placed, heads }: Awaited<ReturnType<Departments["load"]>>): Promise<Department[]> {
    const people = await this.identity.describeUsers(heads.map((head) => head.userId));
    const headName = new Map(heads.map((head) => [head.id, people.get(head.userId)?.name ?? "Unknown member"]));
    return rows.map((row) => ({
      departmentId: row.id,
      name: row.name,
      headMembershipId: row.headMembershipId,
      headName: row.headMembershipId ? (headName.get(row.headMembershipId) ?? "Unknown member") : null,
      teamIds: placed.filter((team) => team.departmentId === row.id).map((team) => team.id),
      version: row.version,
      createdAt: row.createdAt.toISOString(),
    }));
  }
}

const member = (caller: ActorContext) =>
  ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;
