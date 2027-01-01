import { sql } from "drizzle-orm";
import {
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";

// Tenancy-owned tables. Row-level security, the composite erasure-requester foreign key and the app-role grants live in
// the hand-written migrations 0003_tenancy_rls.sql (workspaces, memberships) and 0007_teams_invitations_rls.sql (teams,
// team members, invitations).
const instant = (name: string) => timestamp(name, { withTimezone: true });
const auditTimes = () => ({
  createdAt: instant("created_at").defaultNow().notNull(),
  updatedAt: instant("updated_at").defaultNow().notNull().$onUpdate(() => new Date()),
});

/** The four built-in roles, then `CUSTOM`: a member holding a workspace-defined role (BR-TEN-035). */
export const workspaceRoles = ["OWNER", "ADMIN", "MANAGER", "REP", "CUSTOM"] as const;
export type WorkspaceRole = (typeof workspaceRoles)[number];
export const grantScopes = ["OWN", "TEAM", "DEPARTMENT", "ALL"] as const;
export type GrantScope = (typeof grantScopes)[number];

/** Why the platform closed a business (BR-OPS-014). Kept for administrators; the workspace only learns that it is closed. */
export const suspensionCategories = ["TERMS_VIOLATION", "PAYMENT_ABUSE", "SECURITY_INCIDENT", "OWNER_REQUEST", "OTHER"] as const;
export type SuspensionCategory = (typeof suspensionCategories)[number];

export const workspaces = pgTable(
  "workspaces",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    currency: char("currency", { length: 3 }).notNull(),
    timezone: text("timezone").notNull(),
    defaultPhoneRegion: char("default_phone_region", { length: 2 }),
    currencyLockedAt: instant("currency_locked_at"),
    status: text("status").notNull().default("ACTIVE"),
    erasureRequestedAt: instant("erasure_requested_at"),
    erasureDueAt: instant("erasure_due_at"),
    erasureRequestedBy: uuid("erasure_requested_by"),
    erasureStartedAt: instant("erasure_started_at"),
    suspendedAt: instant("suspended_at"),
    suspensionCategory: text("suspension_category").$type<SuspensionCategory>(),
    suspensionNote: text("suspension_note"),
    // An administrator of the platform. No foreign key: the console's tables stand above this one.
    suspendedBy: uuid("suspended_by"),
    // When the last suspension ended. What was due before it is not sent late (BR-OPS-015).
    reactivatedAt: instant("reactivated_at"),
    // Members without two-step sign-in are kept out until they set it up (BR-IDN-011).
    requireMfa: boolean("require_mfa").notNull().default(false),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    version: integer("version").notNull().default(1),
    ...auditTimes(),
  },
  (t) => [
    check(
      "workspaces_name_bounds",
      sql`char_length(${t.name}) between 1 and 200 and ${t.name} !~ '^[[:space:]]|[[:space:]]$' and ${t.name} !~ '[[:cntrl:]]'`,
    ),
    check("workspaces_currency_code", sql`${t.currency} ~ '^[A-Z]{3}$'`),
    check("workspaces_timezone_bounds", sql`char_length(${t.timezone}) between 1 and 64`),
    check("workspaces_phone_region_code", sql`${t.defaultPhoneRegion} ~ '^[A-Z]{2}$'`),
    check("workspaces_status", sql`${t.status} in ('ACTIVE', 'ERASURE_REQUESTED')`),
    check(
      "workspaces_erasure_state",
      sql`(${t.status} = 'ACTIVE' and ${t.erasureRequestedAt} is null and ${t.erasureDueAt} is null
        and ${t.erasureRequestedBy} is null and ${t.erasureStartedAt} is null)
        or (${t.status} = 'ERASURE_REQUESTED' and ${t.erasureRequestedAt} is not null and ${t.erasureDueAt} is not null)`,
    ),
    check("workspaces_version", sql`${t.version} >= 1`),
    check(
      "workspaces_suspension",
      sql`num_nonnulls(${t.suspendedAt}, ${t.suspensionCategory}, ${t.suspensionNote}, ${t.suspendedBy}) in (0, 4)`,
    ),
    check("workspaces_suspension_category", sql`${t.suspensionCategory} in ('TERMS_VIOLATION', 'PAYMENT_ABUSE', 'SECURITY_INCIDENT', 'OWNER_REQUEST', 'OTHER')`),
    check("workspaces_suspension_note", sql`char_length(${t.suspensionNote}) between 1 and 500`),
    // The platform's list of businesses, newest first.
    index("workspaces_registered").on(t.createdAt, t.id),
  ],
);

export const workspaceMemberships = pgTable(
  "workspace_memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    role: text("role").$type<WorkspaceRole>().notNull(),
    /** Set exactly when `role` is `CUSTOM`. */
    customRoleId: uuid("custom_role_id"),
    status: text("status").$type<"ACTIVE" | "DEACTIVATED">().notNull().default("ACTIVE"),
    deactivatedAt: instant("deactivated_at"),
    version: integer("version").notNull().default(1),
    ...auditTimes(),
  },
  (t) => [
    unique("workspace_memberships_one_per_user").on(t.workspaceId, t.userId),
    unique("workspace_memberships_tenant_key").on(t.workspaceId, t.id),
    index("workspace_memberships_user").on(t.userId),
    index("workspace_memberships_active_user").on(t.userId).where(sql`${t.status} = 'ACTIVE'`),
    check("workspace_memberships_role", sql`${t.role} in ('OWNER', 'ADMIN', 'MANAGER', 'REP', 'CUSTOM')`),
    check("workspace_memberships_custom_role", sql`(${t.role} = 'CUSTOM') = (${t.customRoleId} is not null)`),
    // A role in use cannot be deleted (BR-TEN-036).
    foreignKey({
      name: "workspace_memberships_custom_role_fk",
      columns: [t.workspaceId, t.customRoleId],
      foreignColumns: [customRoles.workspaceId, customRoles.id],
    }).onDelete("restrict"),
    index("workspace_memberships_custom_role").on(t.workspaceId, t.customRoleId),
    check("workspace_memberships_status", sql`${t.status} in ('ACTIVE', 'DEACTIVATED')`),
    check(
      "workspace_memberships_deactivation",
      sql`(${t.status} = 'DEACTIVATED') = (${t.deactivatedAt} is not null)`,
    ),
    check("workspace_memberships_version", sql`${t.version} >= 1`),
  ],
);

/**
 * Workspace-defined roles (BR-TEN-035). Names are unique ignoring case and never a built-in role's name. Grants live in
 * `custom_role_grants`; a role held by a member cannot be deleted.
 */
export const customRoles = pgTable(
  "custom_roles",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    description: text("description"),
    // No foreign key: memberships already reference this table, and the audit log records who created the role.
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    version: integer("version").notNull().default(1),
    ...auditTimes(),
  },
  (t) => [
    unique("custom_roles_tenant_key").on(t.workspaceId, t.id),
    uniqueIndex("custom_roles_name_unique").on(t.workspaceId, sql`lower(${t.name})`),
    check(
      "custom_roles_name_bounds",
      sql`char_length(${t.name}) between 1 and 40 and ${t.name} !~ '^[[:space:]]|[[:space:]]$' and ${t.name} !~ '[[:cntrl:]]'
        and lower(${t.name}) not in ('owner', 'admin', 'manager', 'rep')`,
    ),
    check("custom_roles_description_bounds", sql`char_length(${t.description}) <= 200 and ${t.description} !~ '[[:cntrl:]]'`),
    check("custom_roles_version", sql`${t.version} >= 1`),
  ],
);

/** One row per permission a custom role grants; `scope` is set exactly for record permissions (BR-TEN-035). */
export const customRoleGrants = pgTable(
  "custom_role_grants",
  {
    workspaceId: uuid("workspace_id").notNull(),
    roleId: uuid("role_id").notNull(),
    permission: text("permission").notNull(),
    scope: text("scope").$type<GrantScope>(),
  },
  (t) => [
    primaryKey({ name: "custom_role_grants_pk", columns: [t.workspaceId, t.roleId, t.permission] }),
    foreignKey({
      name: "custom_role_grants_role_fk",
      columns: [t.workspaceId, t.roleId],
      foreignColumns: [customRoles.workspaceId, customRoles.id],
    }).onDelete("cascade"),
    check("custom_role_grants_scope", sql`${t.scope} in ('OWN', 'TEAM', 'DEPARTMENT', 'ALL')`),
    check("custom_role_grants_permission", sql`${t.permission} ~ '^[a-z]+(-[a-z]+)*([.][a-z]+)+$'`),
  ],
);

// Same rule as workspace names (BR-TEN-021), applied to team names.
const nameBounds = (column: unknown) =>
  sql`char_length(${column}) between 1 and 200 and ${column} !~ '^[[:space:]]|[[:space:]]$' and ${column} !~ '[[:cntrl:]]'`;

/**
 * Groups of whole teams (BR-TEN-034). The head is a label and grants nothing; a department with teams cannot be deleted
 * (the teams' foreign key restricts it).
 */
export const departments = pgTable(
  "departments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    headMembershipId: uuid("head_membership_id"),
    version: integer("version").notNull().default(1),
    ...auditTimes(),
  },
  (t) => [
    unique("departments_tenant_key").on(t.workspaceId, t.id),
    uniqueIndex("departments_name_unique").on(t.workspaceId, sql`lower(${t.name})`),
    check(
      "departments_name_bounds",
      sql`char_length(${t.name}) between 1 and 60 and ${t.name} !~ '^[[:space:]]|[[:space:]]$' and ${t.name} !~ '[[:cntrl:]]'`,
    ),
    check("departments_version", sql`${t.version} >= 1`),
    foreignKey({
      name: "departments_head_fk",
      columns: [t.workspaceId, t.headMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
  ],
);

export const teams = pgTable(
  "teams",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    /** A team is in at most one department (BR-TEN-034). */
    departmentId: uuid("department_id"),
    ...auditTimes(),
  },
  (t) => [
    unique("teams_tenant_key").on(t.workspaceId, t.id),
    uniqueIndex("teams_name_unique").on(t.workspaceId, sql`lower(${t.name})`),
    check("teams_name_bounds", nameBounds(t.name)),
    foreignKey({
      name: "teams_department_fk",
      columns: [t.workspaceId, t.departmentId],
      foreignColumns: [departments.workspaceId, departments.id],
    }).onDelete("restrict"),
    index("teams_department").on(t.workspaceId, t.departmentId),
  ],
);

export const shareEntities = ["LEAD", "CONTACT", "COMPANY", "DEAL"] as const;
export type ShareEntity = (typeof shareEntities)[number];

/**
 * One record shared with one member or one team (BR-TEN-037). `record_id` has no foreign key: the record belongs to
 * another context, which ends its shares through `recordShareEnded`. Deleting a team deletes its shares.
 */
export const recordShares = pgTable(
  "record_shares",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    entity: text("entity").$type<ShareEntity>().notNull(),
    recordId: uuid("record_id").notNull(),
    granteeMembershipId: uuid("grantee_membership_id"),
    granteeTeamId: uuid("grantee_team_id"),
    access: text("access").$type<"READ" | "EDIT">().notNull(),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    check("record_shares_entity", sql`${t.entity} in ('LEAD', 'CONTACT', 'COMPANY', 'DEAL')`),
    check("record_shares_access", sql`${t.access} in ('READ', 'EDIT')`),
    check("record_shares_one_grantee", sql`(${t.granteeMembershipId} is null) <> (${t.granteeTeamId} is null)`),
    uniqueIndex("record_shares_member_unique")
      .on(t.workspaceId, t.entity, t.recordId, t.granteeMembershipId)
      .where(sql`${t.granteeMembershipId} is not null`),
    uniqueIndex("record_shares_team_unique").on(t.workspaceId, t.entity, t.recordId, t.granteeTeamId).where(sql`${t.granteeTeamId} is not null`),
    index("record_shares_member").on(t.workspaceId, t.granteeMembershipId, t.entity),
    index("record_shares_team").on(t.workspaceId, t.granteeTeamId, t.entity),
    index("record_shares_record").on(t.workspaceId, t.entity, t.recordId),
    foreignKey({
      name: "record_shares_member_fk",
      columns: [t.workspaceId, t.granteeMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "record_shares_team_fk",
      columns: [t.workspaceId, t.granteeTeamId],
      foreignColumns: [teams.workspaceId, teams.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "record_shares_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
  ],
);

/**
 * Both foreign keys carry `workspace_id`, so a row can never join a team and a membership of different workspaces
 * Deleting a team deletes its rows (BR-TEN-019); memberships are never deleted by the app role.
 */
export const teamMembers = pgTable(
  "team_members",
  {
    workspaceId: uuid("workspace_id").notNull(),
    teamId: uuid("team_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    isManager: boolean("is_manager").notNull().default(false),
    ...auditTimes(),
  },
  (t) => [
    primaryKey({ name: "team_members_pk", columns: [t.teamId, t.membershipId] }),
    foreignKey({
      name: "team_members_team_fk",
      columns: [t.workspaceId, t.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "team_members_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    index("team_members_scope").on(t.workspaceId, t.membershipId),
  ],
);

export const invitationRoles = ["ADMIN", "MANAGER", "REP"] as const;
export type InvitationRole = (typeof invitationRoles)[number];
export type InvitationStatus = "PENDING" | "ACCEPTED" | "REVOKED";

export const invitations = pgTable(
  "invitations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    email: text("email").notNull(),
    role: text("role").$type<InvitationRole>().notNull(),
    status: text("status").$type<InvitationStatus>().notNull().default("PENDING"),
    // SHA-256 hex of the link secret, minted at send time; null between issue and delivery.
    tokenHash: text("token_hash"),
    expiresAt: instant("expires_at").notNull(),
    invitedBy: uuid("invited_by").notNull(),
    acceptedMembershipId: uuid("accepted_membership_id"),
    ...auditTimes(),
  },
  (t) => [
    unique("invitations_tenant_key").on(t.workspaceId, t.id),
    unique("invitations_token_hash").on(t.tokenHash),
    uniqueIndex("invitations_one_pending").on(t.workspaceId, t.email).where(sql`${t.status} = 'PENDING'`),
    foreignKey({
      name: "invitations_inviter_fk",
      columns: [t.workspaceId, t.invitedBy],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "invitations_accepted_membership_fk",
      columns: [t.workspaceId, t.acceptedMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check(
      "invitations_email",
      sql`octet_length(${t.email}) between 3 and 254 and ${t.email} = lower(btrim(${t.email})) and ${t.email} like '%_@_%'`,
    ),
    check("invitations_role", sql`${t.role} in ('ADMIN', 'MANAGER', 'REP')`),
    check("invitations_status", sql`${t.status} in ('PENDING', 'ACCEPTED', 'REVOKED')`),
    check("invitations_token_hash_format", sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check("invitations_accepted", sql`(${t.status} = 'ACCEPTED') = (${t.acceptedMembershipId} is not null)`),
  ],
);

export const reassignEntities = ["LEAD", "CONTACT", "COMPANY", "DEAL", "TASK"] as const;
/** BR-TEN-032. */
export const reassignmentStatuses = ["QUEUED", "RUNNING", "COMPLETED", "CANCELLED", "FAILED"] as const;
const quoted = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

/** Counts per entity, such as `{LEAD: 23, TASK: 4}`. */
export type ReassignCounts = Partial<Record<(typeof reassignEntities)[number], number>>;

/**
 * A bulk reassignment of one member's records to another (BR-TEN-031 to BR-TEN-033). `cursors` holds, per entity, the
 * last record moved or `"done"`, written in the same unit of work as the batch, so a resume never moves a record twice.
 */
export const reassignmentJobs = pgTable(
  "reassignment_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    sourceMembershipId: uuid("source_membership_id").notNull(),
    targetMembershipId: uuid("target_membership_id").notNull(),
    entities: text("entities").array().notNull(),
    openOnly: boolean("open_only").notNull(),
    status: text("status", { enum: reassignmentStatuses }).notNull().default("QUEUED"),
    cursors: jsonb("cursors").$type<Partial<Record<string, string>>>().notNull().default(sql`'{}'::jsonb`),
    previewCounts: jsonb("preview_counts").$type<ReassignCounts>().notNull(),
    movedCounts: jsonb("moved_counts").$type<ReassignCounts>().notNull().default(sql`'{}'::jsonb`),
    skippedCounts: jsonb("skipped_counts").$type<ReassignCounts>().notNull().default(sql`'{}'::jsonb`),
    failureCode: text("failure_code"),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    finishedAt: instant("finished_at"),
  },
  (t) => [
    unique("reassignment_jobs_tenant_key").on(t.workspaceId, t.id),
    index("reassignment_jobs_recent").on(t.workspaceId, t.createdAt),
    // BR-TEN-032: one job at a time per source member.
    uniqueIndex("reassignment_jobs_one_running")
      .on(t.workspaceId, t.sourceMembershipId)
      .where(sql`${t.status} in ('QUEUED', 'RUNNING')`),
    foreignKey({ name: "reassignment_jobs_source_fk", columns: [t.workspaceId, t.sourceMembershipId], foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id] }).onDelete("restrict"),
    foreignKey({ name: "reassignment_jobs_target_fk", columns: [t.workspaceId, t.targetMembershipId], foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id] }).onDelete("restrict"),
    foreignKey({ name: "reassignment_jobs_creator_fk", columns: [t.workspaceId, t.createdByMembershipId], foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id] }).onDelete("restrict"),
    check("reassignment_jobs_status", sql`${t.status} in (${quoted(reassignmentStatuses)})`),
    check("reassignment_jobs_entities", sql`cardinality(${t.entities}) between 1 and 5 and ${t.entities} <@ array[${quoted(reassignEntities)}]::text[]`),
    check("reassignment_jobs_people", sql`${t.sourceMembershipId} <> ${t.targetMembershipId}`),
    check("reassignment_jobs_failure", sql`(${t.status} = 'FAILED') = (${t.failureCode} is not null)`),
    check("reassignment_jobs_version", sql`${t.version} >= 1`),
  ],
);
