import type { GrantScope, WorkspaceRole } from "@folio/contracts/tenancy";

/** A custom role's grants, read with the actor in the request's own transaction and never cached (BR-TEN-035). */
export type Grants = ReadonlyMap<string, GrantScope | null>;

/** Who holds what: a built-in role, or a custom role with its grants. */
export interface RoleHolder {
  role: WorkspaceRole;
  grants?: Grants | undefined;
}

const ALL = ["OWNER", "ADMIN", "MANAGER", "REP"] as const;
const OWNER_ADMIN = ["OWNER", "ADMIN"] as const;
const NOT_REP = ["OWNER", "ADMIN", "MANAGER"] as const;

/**
 * The single role-to-permission table (BR-TEN-030): anything not listed is denied. A role listed here may attempt the
 * operation; record-level limits ("Scope", "Own", "Within scope") and order-sensitive rules (Admins change only
 * Managers and Reps; only Owners invite Admins) are enforced by the owning operation. Each module specification's
 * permission table is the source; a role it does not list is denied.
 */
const matrix = {
  // Tenancy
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
  "departments.manage": OWNER_ADMIN,
  // BR-TEN-035: an Admin only within their own grants (enforced by the roles service).
  "roles.manage": OWNER_ADMIN,
  "audit.read": OWNER_ADMIN,
  // BR-TEN-039: a Manager only between members of the teams they manage (enforced by the reassignment).
  "members.reassign": NOT_REP,
  // BR-TEN-037, BR-TEN-039: sharing also needs an edit right on the record through the role (enforced by the share).
  "records.share": NOT_REP,
  // Customers
  "companies.read": ALL,
  "companies.create": ALL,
  "companies.update": ALL,
  "companies.reassign": NOT_REP,
  "companies.archive": NOT_REP,
  "companies.merge": NOT_REP,
  "contacts.read": ALL,
  "contacts.create": ALL,
  "contacts.update": ALL,
  "contacts.reassign": NOT_REP,
  "contacts.archive": NOT_REP,
  "contacts.merge": NOT_REP,
  // Leads
  "leads.read": ALL,
  "leads.update": ALL,
  "leads.create": ALL,
  "leads.assign": NOT_REP,
  "leads.archive": NOT_REP,
  "leads.convert": ALL,
  // BR-LEA-026; not delegable
  "scoring.manage": OWNER_ADMIN,
  // Sales
  "pipelines.read": ALL,
  "pipelines.manage": OWNER_ADMIN,
  "deals.read": ALL,
  "deals.update": ALL,
  "deals.create": ALL,
  "deals.reassign": NOT_REP,
  "deals.archive": NOT_REP,
  // Engagement (activities: authorship and target visibility are the owning operation's, BR-ENG-011, BR-ENG-012)
  "activities.read": ALL,
  "activities.log": ALL,
  "activities.update": ALL,
  "activities.archive": OWNER_ADMIN,
  // Engagement tasks (assignee policy, task visibility and edit rights are the owning operation's, BR-ENG-013, BR-ENG-014)
  "tasks.read": ALL,
  "tasks.create": ALL,
  "tasks.update": ALL,
  // Integrations (BR-INT-002); neither is delegable
  "integrations.read": OWNER_ADMIN,
  "integrations.manage": OWNER_ADMIN,
  // Customization (BR-CFG-015); not delegable
  "customization.manage": OWNER_ADMIN,
  "tags.manage": NOT_REP,
  "views.share": NOT_REP,
  "data.import": NOT_REP,
  "data.export": NOT_REP,
  // Conversations (BR-COM-017): what a member sees comes from the conversation scope; replying is never delegable
  "conversations.read": ALL,
  "conversations.reply": ALL,
  "mailbox.connect": ALL,
  "inboxes.manage": OWNER_ADMIN,
  "templates.manage": NOT_REP,
  // Automation (BR-AUT-014); none is delegable
  "automation.read": NOT_REP,
  "automation.manage": OWNER_ADMIN,
  "routing.manage": OWNER_ADMIN,
  // Billing (BR-BIL-009); neither is delegable
  "billing.read": OWNER_ADMIN,
  "billing.manage": ["OWNER"],
  // Sales operations (BR-SOP-013); not delegable. Every member reads the catalog.
  "products.manage": OWNER_ADMIN,
  // BR-SOP-011: a Manager only for the teams they manage and their members (enforced by the operation).
  "targets.manage": NOT_REP,
} as const satisfies Record<string, readonly WorkspaceRole[]>;

export type Permission = keyof typeof matrix;

/** Every permission in the table, for the catalogue check. */
export const permissions = Object.keys(matrix) as Permission[];

/**
 * Deny by default: an unknown permission or role is never granted (BR-TEN-030); `CUSTOM` holds nothing by its name.
 * Tenancy-internal: others ask `can`.
 */
export function roleCan(role: WorkspaceRole, permission: Permission): boolean {
  if (!Object.hasOwn(matrix, permission)) return false;
  return (matrix[permission] as readonly WorkspaceRole[]).includes(role);
}

/**
 * Whether the member holds the permission. Takes the member, not a role name, so the rule of who holds what lives
 * here alone (BR-TEN-038).
 */
export function can(member: RoleHolder, permission: Permission): boolean {
  if (member.role === "CUSTOM") return Object.hasOwn(matrix, permission) && (member.grants?.has(permission) ?? false);
  return roleCan(member.role, permission);
}

/** Every permission the member holds. */
export function permissionsOf(member: RoleHolder): Permission[] {
  return permissions.filter((permission) => can(member, permission));
}

/**
 * Owners and Admins: the workspace's administrators, who see every job and unassigned work. Anything else, including
 * a role added later, is not.
 */
export function isAdministrator(member: RoleHolder): boolean {
  return member.role === "OWNER" || member.role === "ADMIN";
}
