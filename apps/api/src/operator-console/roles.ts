import { operatorRoles as roles, operators } from "@folio/database/schema/operator-console";
import { operatorPermissions, type OperatorPermission, type OperatorRoleCreate, type OperatorRoleUpdate } from "@folio/contracts/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, eq, ne, sql } from "drizzle-orm";
import { OperatorDatabase, apiError, notFound, type Transaction } from "../platform/public.js";
import { administer, assertMayGive } from "./administration.js";
import type { Source } from "./http.js";
import { OperatorLog, writeLog, type LogEntry } from "./log.js";
import type { OperatorContext } from "./sign-in.js";
import { SUPER_ADMIN } from "./super-admin.js";

const columns = {
  id: roles.id,
  name: roles.name,
  description: roles.description,
  permissions: roles.permissions,
  builtIn: roles.builtIn,
  version: roles.version,
  // Written out: a query of one table leaves its name out of the columns, and "id" would then be the administrator's.
  holders: sql<number>`(select count(*)::int from "operators" "holder" where "holder"."role_id" = "operator_roles"."id")`,
};
const inOrder = (permissions: readonly string[]): OperatorPermission[] => operatorPermissions.filter((permission) => permissions.includes(permission));
const resource = (id: string, label: string) => ({ type: "role" as const, id, label });

/** Roles of administrators (BR-OPS-012). The built-in ones change with a release only; the database refuses it too. */
@Injectable()
export class OperatorRoles {
  constructor(
    @Inject(OperatorDatabase) private readonly database: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  /** Super Admin, the other built-in roles, then the custom ones; by name within each. */
  async list() {
    return this.database.run(async (tx) => ({ data: await this.read(tx) }));
  }

  get(id: string) {
    return this.database.run((tx) => this.one(tx, id));
  }

  create({ name, description, permissions }: OperatorRoleCreate, actor: OperatorContext, source: Source) {
    const entry: LogEntry = { actor, source, action: "role.create" };
    return this.log.attempt(entry, () =>
      this.database.run(async (tx) => {
        assertMayGive(await administer(tx, actor), permissions);
        await this.assertFree(tx, name);
        const [created] = await tx.insert(roles).values({ name, description, permissions }).returning({ id: roles.id });
        if (!created) throw notFound();
        await writeLog(tx, "SUCCESS", { ...entry, resource: resource(created.id, name), after: { name, description, permissions } });
        return this.one(tx, created.id);
      }),
    );
  }

  /** Permissions already in the role may stay although the caller lacks them; only adding one counts as giving it. */
  update(id: string, { version, name, description, permissions }: OperatorRoleUpdate, actor: OperatorContext, source: Source) {
    const entry: LogEntry = { actor, source, action: "role.update", details: { roleId: id } };
    return this.log.attempt(entry, () =>
      this.database.run(async (tx) => {
        const caller = await administer(tx, actor);
        const before = await this.lockCustom(tx, id);
        if (before.version !== version) throw apiError(409, "VERSION_CONFLICT", "This role was changed meanwhile. Reload the page and try again.");
        assertMayGive(caller, permissions.filter((permission) => !before.permissions.includes(permission)));
        await this.assertFree(tx, name, id);
        const held = inOrder(before.permissions);
        if (before.name !== name || before.description !== description || held.join() !== permissions.join()) {
          await tx.update(roles).set({ name, description, permissions, version: version + 1 }).where(eq(roles.id, id));
          await writeLog(tx, "SUCCESS", {
            actor, source, action: "role.update", resource: resource(id, name),
            before: { name: before.name, description: before.description, permissions: held }, after: { name, description, permissions },
          });
        }
        return this.one(tx, id);
      }),
    );
  }

  remove(id: string, actor: OperatorContext, source: Source): Promise<void> {
    return this.log.attempt({ actor, source, action: "role.delete", details: { roleId: id } }, () =>
      this.database.run(async (tx) => {
        await administer(tx, actor);
        const role = await this.lockCustom(tx, id);
        const [holder] = await tx.select({ id: operators.id }).from(operators).where(eq(operators.roleId, id)).limit(1);
        if (holder) throw apiError(409, "ROLE_IN_USE", "Administrators still have this role. Give them another one first.");
        await tx.delete(roles).where(eq(roles.id, id));
        await writeLog(tx, "SUCCESS", { actor, source, action: "role.delete", resource: resource(id, role.name), before: { name: role.name, description: role.description, permissions: inOrder(role.permissions) } });
      }),
    );
  }

  private async lockCustom(tx: Transaction, id: string) {
    const [role] = await tx.select().from(roles).where(eq(roles.id, id)).for("update");
    if (!role) throw notFound();
    if (role.builtIn) throw apiError(409, "ROLE_BUILT_IN", "Built-in roles cannot be changed or deleted.");
    return role;
  }

  /** Compares as the unique index does. No other change of a role runs meanwhile. */
  private async assertFree(tx: Transaction, name: string, except?: string): Promise<void> {
    const [same] = await tx.select({ id: roles.id }).from(roles).where(and(sql`lower(${roles.name}) = lower(${name})`, except ? ne(roles.id, except) : undefined));
    if (same) throw apiError(409, "DUPLICATE_NAME", "Another role already has this name.", { name: "Another role already has this name." });
  }

  private async read(tx: Transaction, where?: SQL) {
    const rows = await tx.select(columns).from(roles).where(where).orderBy(sql`${roles.builtIn} desc`, sql`(${roles.builtIn} and ${roles.name} = ${SUPER_ADMIN}) desc`, sql`lower(${roles.name})`);
    return rows.map((row) => ({ ...row, permissions: inOrder(row.permissions) }));
  }

  private async one(tx: Transaction, id: string) {
    const [role] = await this.read(tx, eq(roles.id, id));
    if (!role) throw notFound();
    return { data: role };
  }
}
