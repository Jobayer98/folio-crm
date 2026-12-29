import { Inject, Injectable } from "@nestjs/common";
import { readCustomRolesMax } from "@folio/config/env";
import {
  builtInRoles,
  isGrantable,
  isScopedPermission,
  type CreateRoleInput,
  type GrantScope,
  type UpdateRoleInput,
} from "@folio/contracts/tenancy";
import { customRoleGrants, customRoles, workspaceMemberships as memberships } from "@folio/database/schema/tenancy";
import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import { Database, apiError, notFound, type Transaction } from "../platform/public.js";
import { can, holds, permissionsOf, type Permission } from "./permissions.js";
import { grantsOf, reconfirmActor, type ActorContext } from "./pipeline.js";
import type { BuiltInRoleView, CustomRole } from "./types.js";

interface RoleRow {
  id: string;
  name: string;
  description: string | null;
  version: number;
  createdAt: Date;
  updatedAt: Date;
}
type Grant = { permission: string; scope: GrantScope | null };

const columns = {
  id: customRoles.id,
  name: customRoles.name,
  description: customRoles.description,
  version: customRoles.version,
  createdAt: customRoles.createdAt,
  updatedAt: customRoles.updatedAt,
};
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const duplicate = () => apiError(409, "DUPLICATE_NAME", "Another role already has this name.", { name: "Another role already has this name." });
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This role changed since you loaded it. Reload and try again.");
const notAllowed = (permission: string) =>
  apiError(400, "GRANT_NOT_ALLOWED", `The permission ${permission} cannot be granted here.`, {
    grants: `The permission ${permission} cannot be granted here.`,
  });
const rank: Record<GrantScope, number> = { OWN: 0, TEAM: 1, DEPARTMENT: 2, ALL: 3 };

function sqlState(error: unknown): string | undefined {
  for (let current = error; current && typeof current === "object"; current = (current as { cause?: unknown }).cause) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return undefined;
}

/** How far the caller reaches through one permission: a built-in role reaches as its role does, a custom one its grant. */
function callerScope(caller: ActorContext, permission: string): GrantScope {
  if (caller.role !== "CUSTOM") return caller.role === "OWNER" || caller.role === "ADMIN" ? "ALL" : "OWN";
  return caller.grants?.get(permission) ?? "OWN";
}

/**
 * BR-TEN-035: every grant is on the allow-list, held by the caller, and no wider than the caller's own scope for it.
 * 400 `GRANT_NOT_ALLOWED` names the first that is not.
 */
function assertGrantable(caller: ActorContext, grants: readonly Grant[]) {
  for (const grant of grants) {
    if (!isGrantable(grant.permission) || !holds(caller, grant.permission as Permission)) throw notAllowed(grant.permission);
    if (isScopedPermission(grant.permission) !== (grant.scope !== null)) throw notAllowed(grant.permission);
    if (grant.scope && rank[grant.scope] > rank[callerScope(caller, grant.permission)]) throw notAllowed(grant.permission);
  }
}

/**
 * The assignment ceiling (BR-TEN-035): whoever assigns a custom role must hold everything it grants, as widely. Read in
 * the caller's unit of work, after the role row is locked.
 */
export async function assertWithinCeiling(tx: Transaction, caller: ActorContext, roleId: string): Promise<void> {
  const grants = await grantsOf(tx, caller.workspaceId, roleId);
  assertGrantable(caller, [...(grants ?? new Map())].map(([permission, scope]) => ({ permission, scope })));
}

/** Re-reads the caller under the command's transaction; one who lost `roles.manage` gets 403. */
async function manager(tx: Transaction, actor: ActorContext) {
  const caller = await reconfirmActor(tx, actor);
  if (!can(caller, "roles.manage")) throw forbidden();
  return caller;
}

const sortGrants = (grants: readonly Grant[]) => [...grants].sort((a, b) => a.permission.localeCompare(b.permission));
const sameGrants = (a: readonly Grant[], b: readonly Grant[]) =>
  JSON.stringify(sortGrants(a).map((g) => [g.permission, g.scope])) === JSON.stringify(sortGrants(b).map((g) => [g.permission, g.scope]));

/**
 * Custom roles (BR-TEN-035, BR-TEN-036). Every statement runs in the workspace's unit of work, so RLS confines it to that
 * workspace. Writes lock the role row first; assigning a role share-locks it, so a delete and an assignment never
 * interleave. Grants are replaced as a whole and read again by every holder's next request. Every change is audited in
 * the same transaction.
 */
@Injectable()
export class Roles {
  private readonly limit = readCustomRolesMax(process.env);

  constructor(@Inject(Database) private readonly database: Database) {}

  /** The built-in roles, read-only, and the custom roles, each with its grants and its active holders. */
  async list(actor: ActorContext) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const rows = (await tx
        .select(columns)
        .from(customRoles)
        .where(eq(customRoles.workspaceId, actor.workspaceId))
        .orderBy(asc(sql`lower(${customRoles.name})`), asc(customRoles.id))) as RoleRow[];
      const holders = await tx
        .select({ role: memberships.role, customRoleId: memberships.customRoleId, holders: count() })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, actor.workspaceId), eq(memberships.status, "ACTIVE")))
        .groupBy(memberships.role, memberships.customRoleId);
      const builtIn: BuiltInRoleView[] = builtInRoles.map((role) => ({
        role,
        permissions: permissionsOf({ role }),
        holderCount: holders.find((h) => h.role === role)?.holders ?? 0,
      }));
      const custom = await this.views(tx, actor.workspaceId, rows, new Map(holders.flatMap((h) => (h.customRoleId ? [[h.customRoleId, h.holders]] : []))));
      return { data: custom, builtIn };
    });
  }

  async get(actor: ActorContext, roleId: string) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const [row] = (await tx
        .select(columns)
        .from(customRoles)
        .where(and(eq(customRoles.workspaceId, actor.workspaceId), eq(customRoles.id, roleId)))) as RoleRow[];
      if (!row) throw notFound();
      const [view] = await this.views(tx, actor.workspaceId, [row]);
      return { data: view as CustomRole };
    });
  }

  async create(actor: ActorContext, input: CreateRoleInput) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      assertGrantable(caller, input.grants);
      // Counting under an advisory lock keyed by the workspace, so two creates cannot both pass the limit.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`custom-roles:${caller.workspaceId}`}, 0))`);
      const [existing] = await tx.select({ n: count() }).from(customRoles).where(eq(customRoles.workspaceId, caller.workspaceId));
      if ((existing?.n ?? 0) >= this.limit) {
        throw apiError(409, "ROLE_LIMIT", `A workspace can have at most ${this.limit} custom roles.`);
      }
      const [created] = (await tx
        .insert(customRoles)
        .values({ workspaceId: caller.workspaceId, name: input.name, description: input.description || null, createdByMembershipId: caller.membershipId })
        .onConflictDoNothing()
        .returning(columns)) as RoleRow[];
      if (!created) throw duplicate();
      await this.writeGrants(tx, caller.workspaceId, created.id, input.grants);
      await append(tx, member(caller), {
        action: "role.created",
        entityType: "role",
        entityId: created.id,
        changes: { name: created.name, grants: sortGrants(input.grants) },
      });
      const [view] = await this.views(tx, caller.workspaceId, [created]);
      return { data: view as CustomRole };
    });
  }

  /** BR-TEN-036: the new grants apply on every holder's next request. */
  async update(actor: ActorContext, roleId: string, input: UpdateRoleInput) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const current = await this.lock(tx, caller.workspaceId, roleId);
      if (current.version !== input.expectedVersion) throw versionConflict();
      // An Admin edits only a role within their own grants, so they cannot widen what they could not create.
      await assertWithinCeiling(tx, caller, roleId);
      const changes: Record<string, unknown> = {};
      const set: Partial<{ name: string; description: string | null }> = {};
      if (input.name !== undefined && input.name !== current.name) {
        set.name = input.name;
        changes.name = { old: current.name, new: input.name };
      }
      const description = input.description === undefined ? undefined : input.description || null;
      if (description !== undefined && description !== current.description) {
        set.description = description;
        changes.description = { old: current.description, new: description };
      }
      if (input.grants !== undefined) {
        assertGrantable(caller, input.grants);
        const before = await this.grantsOf(tx, caller.workspaceId, roleId);
        if (!sameGrants(before, input.grants)) {
          await tx.delete(customRoleGrants).where(and(eq(customRoleGrants.workspaceId, caller.workspaceId), eq(customRoleGrants.roleId, roleId)));
          await this.writeGrants(tx, caller.workspaceId, roleId, input.grants);
          changes.grants = { old: sortGrants(before), new: sortGrants(input.grants) };
        }
      }
      let row = current;
      if (Object.keys(changes).length) {
        try {
          // A savepoint, so a unique violation from a concurrent rename becomes 409 instead of aborting the unit.
          [row] = (await tx.transaction((savepoint) =>
            savepoint
              .update(customRoles)
              .set({ ...set, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
              .where(and(eq(customRoles.workspaceId, caller.workspaceId), eq(customRoles.id, roleId)))
              .returning(columns),
          )) as [RoleRow];
        } catch (error) {
          if (sqlState(error) === "23505") throw duplicate();
          throw error;
        }
        await append(tx, member(caller), { action: "role.updated", entityType: "role", entityId: roleId, changes });
      }
      const [view] = await this.views(tx, caller.workspaceId, [row]);
      return { data: view as CustomRole };
    });
  }

  /**
   * BR-TEN-036: 409 `ROLE_IN_USE` while an active member holds the role. Deactivated holders, who have no access and
   * whose role cannot be changed, move to Rep so the role can go; the audit entry lists them.
   */
  async delete(actor: ActorContext, roleId: string) {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await manager(tx, actor);
      const current = await this.lock(tx, caller.workspaceId, roleId);
      await assertWithinCeiling(tx, caller, roleId);
      const holders = await tx
        .select({ id: memberships.id, status: memberships.status, version: memberships.version })
        .from(memberships)
        .where(and(eq(memberships.workspaceId, caller.workspaceId), eq(memberships.customRoleId, roleId)))
        .orderBy(asc(memberships.id))
        .for("update");
      const active = holders.filter((h) => h.status === "ACTIVE").length;
      if (active) {
        throw apiError(409, "ROLE_IN_USE", `${active === 1 ? "1 member holds" : `${active} members hold`} this role. Give them another role first.`, {
          holders: String(active),
        });
      }
      const former = holders.map((h) => h.id);
      if (former.length) {
        await tx
          .update(memberships)
          .set({ role: "REP", customRoleId: null, version: sql`${memberships.version} + 1` })
          .where(and(eq(memberships.workspaceId, caller.workspaceId), inArray(memberships.id, former)));
      }
      await tx.delete(customRoles).where(and(eq(customRoles.workspaceId, caller.workspaceId), eq(customRoles.id, roleId)));
      await append(tx, member(caller), {
        action: "role.deleted",
        entityType: "role",
        entityId: roleId,
        changes: { name: current.name, ...(former.length ? { formerHoldersMovedToRep: former } : {}) },
      });
    });
  }

  private async lock(tx: Transaction, workspaceId: string, roleId: string): Promise<RoleRow> {
    const [row] = (await tx
      .select(columns)
      .from(customRoles)
      .where(and(eq(customRoles.workspaceId, workspaceId), eq(customRoles.id, roleId)))
      .for("update")) as RoleRow[];
    if (!row) throw notFound();
    return row;
  }

  private async grantsOf(tx: Transaction, workspaceId: string, roleId: string): Promise<Grant[]> {
    const rows = await tx
      .select({ permission: customRoleGrants.permission, scope: customRoleGrants.scope })
      .from(customRoleGrants)
      .where(and(eq(customRoleGrants.workspaceId, workspaceId), eq(customRoleGrants.roleId, roleId)))
      .orderBy(asc(customRoleGrants.permission));
    return rows.map((row) => ({ permission: row.permission, scope: row.scope }));
  }

  private async writeGrants(tx: Transaction, workspaceId: string, roleId: string, grants: readonly Grant[]) {
    await tx.insert(customRoleGrants).values(grants.map((g) => ({ workspaceId, roleId, permission: g.permission, scope: g.scope })));
  }

  private async views(tx: Transaction, workspaceId: string, rows: RoleRow[], counts?: Map<string, number>): Promise<CustomRole[]> {
    const ids = rows.map((row) => row.id);
    if (!ids.length) return [];
    const grants = await tx
      .select({ roleId: customRoleGrants.roleId, permission: customRoleGrants.permission, scope: customRoleGrants.scope })
      .from(customRoleGrants)
      .where(and(eq(customRoleGrants.workspaceId, workspaceId), inArray(customRoleGrants.roleId, ids)))
      .orderBy(asc(customRoleGrants.permission));
    const holders =
      counts ??
      new Map(
        (
          await tx
            .select({ roleId: memberships.customRoleId, holders: count() })
            .from(memberships)
            .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.status, "ACTIVE"), inArray(memberships.customRoleId, ids)))
            .groupBy(memberships.customRoleId)
        ).flatMap((row) => (row.roleId ? [[row.roleId, row.holders] as const] : [])),
      );
    return rows.map((row) => ({
      roleId: row.id,
      name: row.name,
      description: row.description,
      grants: grants.filter((g) => g.roleId === row.id).map((g) => ({ permission: g.permission, scope: g.scope })),
      holderCount: holders.get(row.id) ?? 0,
      version: row.version,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }
}

const member = (caller: ActorContext) =>
  ({ type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }) as const;
