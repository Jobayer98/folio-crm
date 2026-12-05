import type { WorkspaceRole } from "@folio/contracts/tenancy";

/**
 * Tenancy's rows of the role matrix (Tenancy specification §I, BR-TEN-030): anything not listed is denied.
 * Order-sensitive rules (Admins change only Managers and Reps; only Owners invite Admins) are enforced by the
 * operations that need them (M03-C03, M03-C04). M03-C03 adds the other modules' permissions to this table.
 */
const matrix = {
  "workspace.settings.read": ["OWNER", "ADMIN", "MANAGER", "REP"],
  "workspace.settings.update": ["OWNER", "ADMIN"],
  "workspace.erase": ["OWNER"],
  "members.read": ["OWNER", "ADMIN", "MANAGER", "REP"],
  "members.email.read": ["OWNER", "ADMIN"],
  "members.role.update": ["OWNER", "ADMIN"],
  "members.deactivate": ["OWNER", "ADMIN"],
  "invitations.manage": ["OWNER", "ADMIN"],
  "teams.read": ["OWNER", "ADMIN", "MANAGER", "REP"],
  "teams.manage": ["OWNER", "ADMIN"],
  "audit.read": ["OWNER", "ADMIN"],
} as const satisfies Record<string, readonly WorkspaceRole[]>;

export type Permission = keyof typeof matrix;

/** Deny by default: an unknown permission or role is never granted (BR-TEN-030). */
export function can(role: WorkspaceRole, permission: Permission): boolean {
  if (!Object.hasOwn(matrix, permission)) return false;
  return (matrix[permission] as readonly WorkspaceRole[]).includes(role);
}

export function permissionsOf(role: WorkspaceRole): Permission[] {
  return (Object.keys(matrix) as Permission[]).filter((permission) => can(role, permission));
}
