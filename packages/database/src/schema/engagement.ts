import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { companies, contacts } from "./customers.js";
import { leads } from "./leads.js";
import { deals } from "./sales.js";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Engagement-owned tables. Row-level security and the app-role grants (no DELETE: activities are archived, never
// removed, BR-ENG-012) live in the hand-written migration 0022_activities_rls.sql. Foreign keys to Tenancy, Customers,
// Leads and Sales grant integrity, never access: visibility is checked through each owner's public interface.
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
