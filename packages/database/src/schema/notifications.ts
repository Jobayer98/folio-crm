import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Notifications-owned tables (MOD-NTF). Row-level security, including the recipient policy, lives in the migration.
const instant = (name: string) => timestamp(name, { withTimezone: true });

/** The closed list of kinds (BR-NTF-001); kinds of later modules are added with them. */
export const notificationKinds = [
  "LEAD_ASSIGNED",
  "DEAL_ASSIGNED",
  "TASK_ASSIGNED",
  "IMPORT_FINISHED",
  "EXPORT_READY",
  "INTEGRATION_ATTENTION",
  "CONVERSATION_ASSIGNED",
  "CONVERSATION_REPLY",
  "AUTOMATION_NOTICE",
  "AUTOMATION_PAUSED",
  "QUOTE_STATUS_CHANGED",
  "MEETING_REMINDER",
  "SLA_WARNING",
  "SLA_BREACHED",
] as const;
export type NotificationKind = (typeof notificationKinds)[number];
/** Kinds a member cannot turn off (BR-NTF-004). */
export const mandatoryNotificationKinds: readonly NotificationKind[] = ["INTEGRATION_ATTENTION", "AUTOMATION_PAUSED"];

/**
 * One notification for one member (BR-NTF-003): IDs only, composed into words when read. `subject_id` has no foreign
 * key, as the subject belongs to another context. Rows of one bulk job and kind collapse into one, counted in
 * `item_count` (BR-NTF-002).
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    recipientMembershipId: uuid("recipient_membership_id").notNull(),
    kind: text("kind").$type<NotificationKind>().notNull(),
    subjectType: text("subject_type"),
    subjectId: uuid("subject_id"),
    actorKind: text("actor_kind").$type<"MEMBER" | "SYSTEM" | "INTEGRATION" | "AUTOMATION">(),
    actorId: uuid("actor_id"),
    jobId: uuid("job_id"),
    itemCount: integer("item_count").default(1).notNull(),
    eventId: uuid("event_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    readAt: instant("read_at"),
  },
  (t) => [
    check(
      "notifications_kind",
      sql`${t.kind} in ('LEAD_ASSIGNED', 'DEAL_ASSIGNED', 'TASK_ASSIGNED', 'IMPORT_FINISHED', 'EXPORT_READY', 'INTEGRATION_ATTENTION', 'CONVERSATION_ASSIGNED', 'CONVERSATION_REPLY', 'AUTOMATION_NOTICE', 'AUTOMATION_PAUSED', 'QUOTE_STATUS_CHANGED', 'MEETING_REMINDER', 'SLA_WARNING', 'SLA_BREACHED')`,
    ),
    check("notifications_subject", sql`(${t.subjectType} is null) = (${t.subjectId} is null)`),
    check("notifications_count", sql`${t.itemCount} >= 1`),
    uniqueIndex("notifications_event_recipient").on(t.workspaceId, t.eventId, t.recipientMembershipId),
    uniqueIndex("notifications_job").on(t.workspaceId, t.recipientMembershipId, t.kind, t.jobId).where(sql`${t.jobId} is not null`),
    index("notifications_recipient").on(t.workspaceId, t.recipientMembershipId, t.createdAt.desc(), t.id.desc()),
    index("notifications_unread").on(t.workspaceId, t.recipientMembershipId, t.createdAt.desc()).where(sql`${t.readAt} is null`),
    index("notifications_age").on(t.workspaceId, t.createdAt),
    foreignKey({
      name: "notifications_recipient_fk",
      columns: [t.workspaceId, t.recipientMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
  ],
);

/** A member's choice per kind (BR-NTF-004); a kind without a row is on. */
export const notificationPreferences = pgTable(
  "notification_preferences",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    membershipId: uuid("membership_id").notNull(),
    kind: text("kind").$type<NotificationKind>().notNull(),
    enabled: boolean("enabled").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.workspaceId, t.membershipId, t.kind] }),
    foreignKey({
      name: "notification_preferences_member_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
  ],
);
