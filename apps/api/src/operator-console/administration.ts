import { operatorRoles as roles, operatorSessions as sessions, operators } from "@folio/database/schema/operator-console";
import type { OperatorPermission } from "@folio/contracts/operator-console";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { apiError, notFound, type Transaction } from "../platform/public.js";
import { signInAgain } from "./http.js";
import type { OperatorContext } from "./sign-in.js";
import { SUPER_ADMIN, superAdminRole } from "./super-admin.js";

/** The caller as the change finds them, after every change before it. */
export interface Administrator {
  id: string;
  superAdmin: boolean;
  superAdminRoleId: string;
  permissions: ReadonlySet<string>;
}

export const forbidden = (message: string, details?: Record<string, string>) => apiError(403, "OPERATOR_FORBIDDEN", message, details);

/**
 * Lets changes of administrators and roles follow one another, by locking the Super Admin role, and reads the caller
 * again: one whom the change before suspended, signed out or gave another role changes nothing any more. They are rare
 * enough for a single line, and nothing else is as easy to get right with two people acting on each other.
 */
export async function administer(tx: Transaction, actor: OperatorContext): Promise<Administrator> {
  const superRoleId = await superAdminRole(tx);
  const [now] = await tx
    .select({ status: operators.status, roleId: operators.roleId, permissions: roles.permissions })
    .from(sessions)
    .innerJoin(operators, eq(operators.id, sessions.operatorId))
    .innerJoin(roles, eq(roles.id, operators.roleId))
    .where(and(eq(sessions.id, actor.sessionId), isNull(sessions.revokedAt)));
  if (now?.status !== "ACTIVE") throw signInAgain();
  const permissions = new Set(now.permissions);
  if (!permissions.has("admins.manage")) throw forbidden("Your role does not allow this.", { permission: "admins.manage" });
  return { id: actor.id, superAdmin: now.roleId === superRoleId, superAdminRoleId: superRoleId, permissions };
}

/** Nobody gives a permission they don't have (BR-OPS-012). */
export function assertMayGive(caller: Administrator, permissions: readonly string[]): void {
  const missing = permissions.filter((permission) => !caller.permissions.has(permission));
  if (missing.length) throw forbidden(`You cannot give a permission you do not have: ${missing.join(", ")}.`);
}

/** The administrator a change is about, locked. Nobody changes their own role or status (BR-OPS-011). */
export async function lockOther(tx: Transaction, caller: Administrator, operatorId: string, version?: number) {
  const [target] = await tx.select().from(operators).where(eq(operators.id, operatorId)).for("update");
  if (!target) throw notFound();
  if (target.id === caller.id) throw forbidden("You cannot do this to your own account. Ask another administrator.");
  if (version !== undefined && target.version !== version) throw apiError(409, "VERSION_CONFLICT", "This administrator was changed meanwhile. Check the current state and try again.");
  return target;
}

/** Only a Super Admin takes access away from a Super Admin, whatever else a role permits (BR-OPS-011). */
export function assertMayWeaken(caller: Administrator, target: { roleId: string }): void {
  if (target.roleId === caller.superAdminRoleId && !caller.superAdmin) throw forbidden("Only a Super Admin can do this to a Super Admin.");
}

/** The role of an administrator as the log and the answers name it. */
export async function roleOf(tx: Transaction, roleId: string) {
  const [role] = await tx.select({ id: roles.id, name: roles.name, permissions: roles.permissions }).from(roles).where(eq(roles.id, roleId));
  return role && { ...role, permissions: role.permissions as OperatorPermission[] };
}

/**
 * Refuses to take away the last Super Admin (BR-OPS-011). A locked one does not count as another, because nobody could
 * then sign in and unlock them. Needs the order `administer` sets up.
 */
export async function assertNotLastSuperAdmin(tx: Transaction, target: { id: string; roleId: string; status: string }): Promise<void> {
  if (target.status !== "ACTIVE") return;
  const [role] = await tx.select({ id: roles.id }).from(roles).where(and(eq(roles.id, target.roleId), eq(roles.name, SUPER_ADMIN), roles.builtIn));
  if (!role) return;
  const [other] = await tx
    .select({ found: sql`1` })
    .from(operators)
    .where(and(eq(operators.roleId, role.id), eq(operators.status, "ACTIVE"), isNull(operators.lockedAt), ne(operators.id, target.id)))
    .limit(1);
  if (!other) throw apiError(409, "LAST_SUPER_ADMIN", "No other active Super Admin could sign in. Give someone else the role first.");
}
