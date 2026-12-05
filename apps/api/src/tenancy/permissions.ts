import type { WorkspaceRole } from "@folio/contracts/tenancy";

const ALL = ["OWNER", "ADMIN", "MANAGER", "REP"] as const;
const OWNER_ADMIN = ["OWNER", "ADMIN"] as const;
const NOT_REP = ["OWNER", "ADMIN", "MANAGER"] as const;

/**
 * The single role-to-permission table (Tenancy §I, V-08 and D40; BR-TEN-030): anything not listed is denied.
 * A role listed here may attempt the operation; record-level limits ("Scope", "Own", "Within scope") and
 * order-sensitive rules (Admins change only Managers and Reps; only Owners invite Admins) are enforced by the owning
 * operation. Sources: Tenancy §I, Customers §I, Leads §I, Sales §I. "—" in a source means the role is not listed.
 */
const matrix = {
  // Tenancy §I
  "workspace.settings.read": ALL,
  "workspace.settings.update": OWNER_ADMIN,
  "workspace.erase": ["OWNER"],
  "members.read": ALL,
  "members.email.read": OWNER_ADMIN,
  "members.role.update": OWNER_ADMIN,
  "members.deactivate": OWNER_ADMIN,
  "invitations.manage": OWNER_ADMIN,
  "teams.read": ALL,
  "teams.manage": OWNER_ADMIN,
  "audit.read": OWNER_ADMIN,
  // Customers §I
  "companies.read": ALL,
  "companies.create": ALL,
  "companies.update": ALL,
  "companies.reassign": NOT_REP,
  "companies.archive": NOT_REP,
  "contacts.read": ALL,
  "contacts.create": ALL,
  "contacts.update": ALL,
  "contacts.reassign": NOT_REP,
  "contacts.archive": NOT_REP,
  // Leads §I
  "leads.read": ALL,
  "leads.update": ALL,
  "leads.create": ALL,
  "leads.assign": NOT_REP,
  "leads.archive": NOT_REP,
  "leads.convert": ALL,
  // Sales §I
  "pipelines.read": ALL,
  "pipelines.manage": OWNER_ADMIN,
  "deals.read": ALL,
  "deals.update": ALL,
  "deals.create": ALL,
  "deals.reassign": NOT_REP,
  "deals.archive": NOT_REP,
} as const satisfies Record<string, readonly WorkspaceRole[]>;

export type Permission = keyof typeof matrix;

/** Every permission in the table, for the catalogue check (AC-TEN-057). */
export const permissions = Object.keys(matrix) as Permission[];

/** Deny by default: an unknown permission or role is never granted (BR-TEN-030). */
export function can(role: WorkspaceRole, permission: Permission): boolean {
  if (!Object.hasOwn(matrix, permission)) return false;
  return (matrix[permission] as readonly WorkspaceRole[]).includes(role);
}

/** The role's column of the matrix (AC-TEN-016). */
export function permissionsOf(role: WorkspaceRole): Permission[] {
  return permissions.filter((permission) => can(role, permission));
}
