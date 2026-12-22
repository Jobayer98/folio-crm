import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { integrationConnections } from "./integrations.js";
import { teams, workspaceMemberships, workspaces } from "./tenancy.js";

// Communication-owned tables (MOD-COM). Row-level security lives in the migration.
const instant = (name: string) => timestamp(name, { withTimezone: true });
/** Trimmed, 1–max code points, no control characters. */
const textBounds = (column: unknown, max: number) =>
  sql`char_length(${column}) between 1 and ${sql.raw(String(max))} and ${column} !~ '^[[:space:]]|[[:space:]]$' and ${column} !~ '[[:cntrl:]]'`;

export const channelTypes = ["EMAIL"] as const;
export const channelAccountKinds = ["PERSONAL", "SHARED"] as const;
export type ChannelAccountKind = (typeof channelAccountKinds)[number];
export const channelAccountStatuses = ["ACTIVE", "PAUSED", "DISCONNECTED"] as const;
export type ChannelAccountStatus = (typeof channelAccountStatuses)[number];
export const assignmentStrategies = ["UNASSIGNED", "ROUND_ROBIN"] as const;
export type AssignmentStrategy = (typeof assignmentStrategies)[number];

/**
 * A mailbox Folio reads and sends from (BR-COM-001), one per Integrations connection. A PERSONAL account belongs to the
 * member who connected it; a SHARED one to the workspace. Health comes from the connection.
 */
export const channelAccounts = pgTable(
  "channel_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    connectionId: uuid("connection_id").notNull(),
    channelType: text("channel_type").$type<(typeof channelTypes)[number]>().notNull().default("EMAIL"),
    kind: text("kind").$type<ChannelAccountKind>().notNull(),
    ownerMembershipId: uuid("owner_membership_id"),
    /** The mailbox's address, lower case. */
    address: text("address").notNull(),
    displayName: text("display_name").notNull(),
    status: text("status").$type<ChannelAccountStatus>().notNull().default("ACTIVE"),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    unique("channel_accounts_tenant_key").on(t.workspaceId, t.id),
    uniqueIndex("channel_accounts_connection_key").on(t.workspaceId, t.connectionId),
    foreignKey({
      name: "channel_accounts_connection_fk",
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [integrationConnections.workspaceId, integrationConnections.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "channel_accounts_owner_fk",
      columns: [t.workspaceId, t.ownerMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("channel_accounts_channel_type", sql`${t.channelType} in ('EMAIL')`),
    check("channel_accounts_kind", sql`${t.kind} in ('PERSONAL', 'SHARED')`),
    check(
      "channel_accounts_kind_owner",
      sql`(${t.kind} = 'PERSONAL' and ${t.ownerMembershipId} is not null) or (${t.kind} = 'SHARED' and ${t.ownerMembershipId} is null)`,
    ),
    check("channel_accounts_status", sql`${t.status} in ('ACTIVE', 'PAUSED', 'DISCONNECTED')`),
    check("channel_accounts_address", sql`char_length(${t.address}) between 3 and 254 and ${t.address} = lower(${t.address}) and ${t.address} ~ '^[^@[:space:]]+@[^@[:space:]]+$'`),
    check("channel_accounts_display_name", textBounds(t.displayName, 100)),
    check("channel_accounts_version_positive", sql`${t.version} >= 1`),
    index("channel_accounts_owner").on(t.workspaceId, t.ownerMembershipId),
  ],
);

/** A shared place for conversations (BR-COM-002): its members, the accounts feeding it and its default assignment. */
export const inboxes = pgTable(
  "inboxes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    teamId: uuid("team_id"),
    assignmentStrategy: text("assignment_strategy").$type<AssignmentStrategy>().notNull().default("UNASSIGNED"),
    /** The member who got the last round-robin assignment; the next goes to the one after. */
    roundRobinCursor: uuid("round_robin_cursor"),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    unique("inboxes_tenant_key").on(t.workspaceId, t.id),
    uniqueIndex("inboxes_name_unique").on(t.workspaceId, sql`lower(${t.name})`),
    // The migration narrows this to SET NULL ("team_id"): a deleted team leaves its inboxes without a team.
    foreignKey({
      name: "inboxes_team_fk",
      columns: [t.workspaceId, t.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
    }).onDelete("set null"),
    check("inboxes_name_bounds", textBounds(t.name, 60)),
    check("inboxes_assignment_strategy", sql`${t.assignmentStrategy} in ('UNASSIGNED', 'ROUND_ROBIN')`),
    check("inboxes_version_positive", sql`${t.version} >= 1`),
  ],
);

/** Which inbox an account feeds: at most one (BR-COM-002). */
export const inboxChannels = pgTable(
  "inbox_channels",
  {
    workspaceId: uuid("workspace_id").notNull(),
    channelAccountId: uuid("channel_account_id").notNull(),
    inboxId: uuid("inbox_id").notNull(),
  },
  (t) => [
    primaryKey({ name: "inbox_channels_pkey", columns: [t.workspaceId, t.channelAccountId] }),
    foreignKey({
      name: "inbox_channels_account_fk",
      columns: [t.workspaceId, t.channelAccountId],
      foreignColumns: [channelAccounts.workspaceId, channelAccounts.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "inbox_channels_inbox_fk",
      columns: [t.workspaceId, t.inboxId],
      foreignColumns: [inboxes.workspaceId, inboxes.id],
    }).onDelete("cascade"),
    index("inbox_channels_inbox").on(t.workspaceId, t.inboxId),
  ],
);

/** An inbox's members. Only active ones take part; a deactivated member's row stays for a later reactivation. */
export const inboxMembers = pgTable(
  "inbox_members",
  {
    workspaceId: uuid("workspace_id").notNull(),
    inboxId: uuid("inbox_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
  },
  (t) => [
    primaryKey({ name: "inbox_members_pkey", columns: [t.workspaceId, t.inboxId, t.membershipId] }),
    foreignKey({
      name: "inbox_members_inbox_fk",
      columns: [t.workspaceId, t.inboxId],
      foreignColumns: [inboxes.workspaceId, inboxes.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "inbox_members_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    index("inbox_members_membership").on(t.workspaceId, t.membershipId),
  ],
);
