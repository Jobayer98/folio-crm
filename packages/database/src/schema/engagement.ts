import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, pgTable, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { companies, contacts } from "./customers.js";
import { leads } from "./leads.js";
import { deals } from "./sales.js";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Engagement-owned tables. Row-level security and the app-role grants (no DELETE: activities are archived and tasks
// cancelled, never removed, BR-ENG-012) live in the hand-written migrations 0022_activities_rls.sql,
// 0024_tasks_rls.sql and 0026_reminders_rls.sql. Foreign keys to Tenancy, Customers, Leads and Sales grant integrity, never access: visibility is
// checked through each owner's public interface.
const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Trimmed, 1–max code points, no control characters. */
const textBounds = (column: unknown, max: number) =>
  sql`char_length(${column}) between 1 and ${sql.raw(String(max))} and ${column} !~ '^[[:space:]]|[[:space:]]$' and ${column} !~ '[[:cntrl:]]'`;

export const activityTypes = ["CALL", "EMAIL", "MEETING", "NOTE"] as const;

export const activities = pgTable(
  "activities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    type: text("type", { enum: activityTypes }).notNull(),
    subject: text("subject").notNull(),
    description: text("description"),
    occurredAt: instant("occurred_at").notNull(),
    leadId: uuid("lead_id"),
    contactId: uuid("contact_id"),
    companyId: uuid("company_id"),
    dealId: uuid("deal_id"),
    authorMembershipId: uuid("author_membership_id").notNull(),
    // The automation rule that logged it in the author's name, and its name then. No foreign key to a higher context.
    ruleId: uuid("rule_id"),
    ruleName: text("rule_name"),
    archivedAt: instant("archived_at"),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("activities_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "activities_lead_fk",
      columns: [t.workspaceId, t.leadId],
      foreignColumns: [leads.workspaceId, leads.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "activities_contact_fk",
      columns: [t.workspaceId, t.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "activities_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [companies.workspaceId, companies.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "activities_deal_fk",
      columns: [t.workspaceId, t.dealId],
      foreignColumns: [deals.workspaceId, deals.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "activities_author_fk",
      columns: [t.workspaceId, t.authorMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    // BR-ENG-001: exactly one target, in the activity's own workspace (the composite keys above).
    check("activities_one_target", sql`num_nonnulls(${t.leadId}, ${t.contactId}, ${t.companyId}, ${t.dealId}) = 1`),
    check("activities_rule", sql`(${t.ruleId} is null) = (${t.ruleName} is null) and char_length(${t.ruleName}) between 1 and 100`),
    check("activities_type", sql`${t.type} in ('CALL', 'EMAIL', 'MEETING', 'NOTE')`),
    // BR-ENG-010: a single-line subject; a description keeps its line breaks.
    check("activities_subject_bounds", textBounds(t.subject, 200)),
    check("activities_description_bounds", sql`char_length(${t.description}) between 1 and 5000`),
    check("activities_version_positive", sql`${t.version} >= 1`),
    // A record's timeline: its unarchived activities, newest first.
    index("activities_lead_timeline")
      .on(t.workspaceId, t.leadId, t.occurredAt.desc(), t.id)
      .where(sql`${t.leadId} is not null and ${t.archivedAt} is null`),
    index("activities_contact_timeline")
      .on(t.workspaceId, t.contactId, t.occurredAt.desc(), t.id)
      .where(sql`${t.contactId} is not null and ${t.archivedAt} is null`),
    index("activities_company_timeline")
      .on(t.workspaceId, t.companyId, t.occurredAt.desc(), t.id)
      .where(sql`${t.companyId} is not null and ${t.archivedAt} is null`),
    index("activities_deal_timeline")
      .on(t.workspaceId, t.dealId, t.occurredAt.desc(), t.id)
      .where(sql`${t.dealId} is not null and ${t.archivedAt} is null`),
  ],
);

export const taskPriorities = ["LOW", "NORMAL", "HIGH"] as const;
export const taskStatuses = ["PENDING", "COMPLETED", "CANCELLED"] as const;

export const taskSources = ["MANUAL", "ONBOARDING"] as const;

export const tasks = pgTable(
  "tasks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    description: text("description"),
    dueAt: instant("due_at").notNull(),
    priority: text("priority", { enum: taskPriorities }).notNull().default("NORMAL"),
    status: text("status", { enum: taskStatuses }).notNull().default("PENDING"),
    completedAt: instant("completed_at"),
    cancelledAt: instant("cancelled_at"),
    leadId: uuid("lead_id"),
    contactId: uuid("contact_id"),
    companyId: uuid("company_id"),
    dealId: uuid("deal_id"),
    // Null only while an onboarding task waits for someone to assign it (BR-ENG-021).
    assigneeMembershipId: uuid("assignee_membership_id"),
    // Null only for tasks the system creates.
    createdByMembershipId: uuid("created_by_membership_id"),
    source: text("source", { enum: taskSources }).notNull().default("MANUAL"),
    // The won deal an onboarding task came from.
    sourceDealId: uuid("source_deal_id"),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("tasks_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "tasks_lead_fk",
      columns: [t.workspaceId, t.leadId],
      foreignColumns: [leads.workspaceId, leads.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "tasks_contact_fk",
      columns: [t.workspaceId, t.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "tasks_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [companies.workspaceId, companies.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "tasks_deal_fk",
      columns: [t.workspaceId, t.dealId],
      foreignColumns: [deals.workspaceId, deals.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "tasks_assignee_fk",
      columns: [t.workspaceId, t.assigneeMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "tasks_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    // BR-ENG-001: exactly one target, in the task's own workspace (the composite keys above).
    check("tasks_one_target", sql`num_nonnulls(${t.leadId}, ${t.contactId}, ${t.companyId}, ${t.dealId}) = 1`),
    // BR-ENG-003: at most one onboarding task for each deal, ever.
    unique("tasks_source_deal").on(t.workspaceId, t.sourceDealId),
    foreignKey({
      name: "tasks_source_deal_fk",
      columns: [t.workspaceId, t.sourceDealId],
      foreignColumns: [deals.workspaceId, deals.id],
    }).onDelete("restrict"),
    check("tasks_source", sql`${t.source} in ('MANUAL', 'ONBOARDING')`),
    check("tasks_source_deal_set", sql`(${t.source} = 'ONBOARDING') = (${t.sourceDealId} is not null)`),
    check("tasks_assignee_set", sql`${t.assigneeMembershipId} is not null or ${t.source} = 'ONBOARDING'`),
    check("tasks_priority", sql`${t.priority} in ('LOW', 'NORMAL', 'HIGH')`),
    check("tasks_status", sql`${t.status} in ('PENDING', 'COMPLETED', 'CANCELLED')`),
    // Each finishing time is set exactly while the task has that status.
    check("tasks_completed_at", sql`(${t.status} = 'COMPLETED') = (${t.completedAt} is not null)`),
    check("tasks_cancelled_at", sql`(${t.status} = 'CANCELLED') = (${t.cancelledAt} is not null)`),
    // BR-ENG-015: a single-line title; a description keeps its line breaks.
    check("tasks_title_bounds", textBounds(t.title, 200)),
    check("tasks_description_bounds", sql`char_length(${t.description}) between 1 and 5000`),
    check("tasks_version_positive", sql`${t.version} >= 1`),
    // My Tasks: a member's tasks by status, soonest due first.
    index("tasks_assignee_due").on(t.workspaceId, t.assigneeMembershipId, t.status, t.dueAt, t.id),
    // A record's Tasks panel.
    index("tasks_lead_due").on(t.workspaceId, t.leadId, t.dueAt, t.id).where(sql`${t.leadId} is not null`),
    index("tasks_contact_due").on(t.workspaceId, t.contactId, t.dueAt, t.id).where(sql`${t.contactId} is not null`),
    index("tasks_company_due").on(t.workspaceId, t.companyId, t.dueAt, t.id).where(sql`${t.companyId} is not null`),
    index("tasks_deal_due").on(t.workspaceId, t.dealId, t.dueAt, t.id).where(sql`${t.dealId} is not null`),
  ],
);

export const reminderStatuses = ["SCHEDULED", "SENT", "CANCELLED", "FAILED"] as const;
/** Why a reminder was not sent: a member or a task change cancelled it, or the check before sending refused it. */
export const reminderCancelReasons = ["member", "reassigned", "task_finished", "assignee_inactive", "target_not_visible", "workspace_suspended"] as const;

export const reminders = pgTable(
  "reminders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    taskId: uuid("task_id").notNull(),
    remindAt: instant("remind_at").notNull(),
    // Rises with every reschedule, so a delivery planned for an earlier time finds itself out of date.
    generation: integer("generation").notNull().default(1),
    status: text("status", { enum: reminderStatuses }).notNull().default("SCHEDULED"),
    cancelReason: text("cancel_reason", { enum: reminderCancelReasons }),
    sentAt: instant("sent_at"),
    attempts: smallint("attempts").notNull().default(0),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("reminders_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "reminders_task_fk",
      columns: [t.workspaceId, t.taskId],
      foreignColumns: [tasks.workspaceId, tasks.id],
    }).onDelete("restrict"),
    check("reminders_status", sql`${t.status} in ('SCHEDULED', 'SENT', 'CANCELLED', 'FAILED')`),
    check("reminders_cancel_reason", sql`(${t.status} = 'CANCELLED') = (${t.cancelReason} is not null)`),
    check(
      "reminders_cancel_reason_value",
      sql`${t.cancelReason} in ('member', 'reassigned', 'task_finished', 'assignee_inactive', 'target_not_visible', 'workspace_suspended')`,
    ),
    check("reminders_sent_at", sql`(${t.status} = 'SENT') = (${t.sentAt} is not null)`),
    check("reminders_generation_positive", sql`${t.generation} >= 1`),
    check("reminders_attempts", sql`${t.attempts} >= 0`),
    // A task's reminders.
    index("reminders_task").on(t.workspaceId, t.taskId),
    // Reminders that are due, for delivery.
    index("reminders_due").on(t.status, t.remindAt).where(sql`${t.status} = 'SCHEDULED'`),
  ],
);
