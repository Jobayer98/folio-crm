import { builtInRoles, type BuiltInRole } from "@folio/contracts/tenancy";
import { customRoleGrants as grants, customRoles, workspaceMemberships as memberships, workspaces } from "@folio/database/schema/tenancy";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { notFound, type Transaction } from "../platform/public.js";
import { permissionsOf } from "./permissions.js";

/** How a workspace is set up: its settings and its roles, with how many active members hold each. */
export interface WorkspaceConfiguration {
  settings: { name: string; currency: string; timezone: string; defaultPhoneRegion: string | null; requireMfa: boolean };
  roles: Array<{ name: string; description: string | null; builtIn: boolean; members: number; permissions: string[] }>;
}
const roleNames: Record<BuiltInRole, string> = { OWNER: "Owner", ADMIN: "Admin", MANAGER: "Manager", REP: "Rep" };

/** Read in the caller's unit of work, which carries the workspace. No name of a member is in it. */
export async function workspaceConfiguration(tx: Transaction, workspaceId: string): Promise<WorkspaceConfiguration> {
  const [settings] = await tx
    .select({ name: workspaces.name, currency: workspaces.currency, timezone: workspaces.timezone, defaultPhoneRegion: workspaces.defaultPhoneRegion, requireMfa: workspaces.requireMfa })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  if (!settings) throw notFound();
  const holders = await tx
    .select({ role: memberships.role, customRoleId: memberships.customRoleId, members: count() })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.status, "ACTIVE")))
    .groupBy(memberships.role, memberships.customRoleId);
  const custom = await tx
    .select({ id: customRoles.id, name: customRoles.name, description: customRoles.description })
    .from(customRoles)
    .where(eq(customRoles.workspaceId, workspaceId))
    .orderBy(asc(sql`lower(${customRoles.name})`), asc(customRoles.id));
  const granted = await tx.select({ roleId: grants.roleId, permission: grants.permission, scope: grants.scope }).from(grants).where(eq(grants.workspaceId, workspaceId)).orderBy(asc(grants.permission));
  return {
    settings,
    roles: [
      ...builtInRoles.map((role) => ({ name: roleNames[role], description: null, builtIn: true, members: holders.find((held) => held.role === role)?.members ?? 0, permissions: permissionsOf({ role }) })),
      ...custom.map(({ id, name, description }) => ({
        name,
        description,
        builtIn: false,
        members: holders.find((held) => held.customRoleId === id)?.members ?? 0,
        permissions: granted.filter(({ roleId }) => roleId === id).map(({ permission, scope }) => (scope ? `${permission} (${scope.toLowerCase()})` : permission)),
      })),
    ],
  };
}
