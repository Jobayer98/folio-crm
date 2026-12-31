import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { contacts } from "./customers.js";
import { leads } from "./leads.js";
import { deals } from "./sales.js";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Calendar-owned tables. Row-level security and the app-role grants live at the end of the migration that creates them.
// Foreign keys to Tenancy, Customers, Leads and Sales grant integrity, never access: visibility is checked through each
// owner's public interface.
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const meetingStatuses = ["SCHEDULED", "COMPLETED", "NO_SHOW", "CANCELED"] as const;

export const meetings = pgTable(
  "meetings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    title: text("title").notNull(),
    startsAt: instant("starts_at").notNull(),
    endsAt: instant("ends_at").notNull(),
    // The zone it was planned in, for showing and for the customer's email; the instants above decide everything else.
    timeZone: text("time_zone").notNull(),
    location: text("location"),
    notes: text("notes"),
    status: text("status", { enum: meetingStatuses }).notNull().default("SCHEDULED"),
    organizerMembershipId: uuid("organizer_membership_id").notNull(),
    leadId: uuid("lead_id"),
    contactId: uuid("contact_id"),
    dealId: uuid("deal_id"),
    reminderMinutes: smallint("reminder_minutes").notNull().default(15),
    // When attendees are reminded; null when it was already under way when it was saved.
    remindAt: instant("remind_at"),
    // Rises whenever the reminder moves, so a job planned for an earlier time finds itself out of date.
    reminderGeneration: integer("reminder_generation").notNull().default(1),
    // Set once the reminder was sent, or when it was too late to send it.
    reminderDoneAt: instant("reminder_done_at"),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("meetings_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "meetings_organizer_fk",
      columns: [t.workspaceId, t.organizerMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "meetings_lead_fk",
      columns: [t.workspaceId, t.leadId],
      foreignColumns: [leads.workspaceId, leads.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "meetings_contact_fk",
      columns: [t.workspaceId, t.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "meetings_deal_fk",
      columns: [t.workspaceId, t.dealId],
      foreignColumns: [deals.workspaceId, deals.id],
    }).onDelete("restrict"),
    // BR-CAL-001.
    check("meetings_one_target", sql`num_nonnulls(${t.leadId}, ${t.contactId}, ${t.dealId}) <= 1`),
    check("meetings_length", sql`${t.endsAt} - ${t.startsAt} between interval '5 minutes' and interval '12 hours'`),
    check(
      "meetings_title_bounds",
      sql`char_length(${t.title}) between 1 and 200 and ${t.title} !~ '^[[:space:]]|[[:space:]]$' and ${t.title} !~ '[[:cntrl:]]'`,
    ),
    check("meetings_location_bounds", sql`char_length(${t.location}) between 1 and 500 and ${t.location} !~ '[[:cntrl:]]'`),
    check("meetings_notes_bounds", sql`char_length(${t.notes}) between 1 and 5000`),
    check("meetings_time_zone", sql`char_length(${t.timeZone}) between 1 and 64`),
    check("meetings_status", sql`${t.status} in ('SCHEDULED', 'COMPLETED', 'NO_SHOW', 'CANCELED')`),
    // BR-CAL-004.
    check("meetings_reminder_minutes", sql`${t.reminderMinutes} in (0, 5, 15, 30, 60)`),
    check("meetings_reminder_generation", sql`${t.reminderGeneration} >= 1`),
    check("meetings_version", sql`${t.version} >= 1`),
    // The meetings that touch a stretch of time: a meeting is at most 12 hours, so the start bounds both ends.
    index("meetings_start").on(t.workspaceId, t.startsAt, t.id),
    // Merging contacts re-points what refers to them.
    index("meetings_contact").on(t.workspaceId, t.contactId).where(sql`${t.contactId} is not null`),
    // Reminders that wait to be sent.
    index("meetings_reminder_due").on(t.remindAt, t.id).where(sql`${t.status} = 'SCHEDULED' and ${t.reminderDoneAt} is null`),
  ],
);

/** Who takes part: a member, or the invited customer by the address the invitation went to. */
export const meetingAttendees = pgTable(
  "meeting_attendees",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    meetingId: uuid("meeting_id").notNull(),
    membershipId: uuid("membership_id"),
    email: text("email"),
    name: text("name"),
    // How many emails the customer was due after the first, so an older one is not sent after a newer one.
    inviteSequence: integer("invite_sequence"),
  },
  (t) => [
    foreignKey({
      name: "meeting_attendees_meeting_fk",
      columns: [t.workspaceId, t.meetingId],
      foreignColumns: [meetings.workspaceId, meetings.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "meeting_attendees_member_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("meeting_attendees_one", sql`num_nonnulls(${t.membershipId}, ${t.email}) = 1`),
    check("meeting_attendees_customer", sql`(${t.email} is null) = (${t.inviteSequence} is null) and (${t.name} is null or ${t.email} is not null)`),
    check("meeting_attendees_email", sql`char_length(${t.email}) between 3 and 254`),
    check("meeting_attendees_name", sql`char_length(${t.name}) between 1 and 401`),
    check("meeting_attendees_sequence", sql`${t.inviteSequence} >= 0`),
    uniqueIndex("meeting_attendees_member").on(t.workspaceId, t.membershipId, t.meetingId).where(sql`${t.membershipId} is not null`),
    uniqueIndex("meeting_attendees_customer_once").on(t.workspaceId, t.meetingId).where(sql`${t.email} is not null`),
    index("meeting_attendees_meeting").on(t.workspaceId, t.meetingId),
  ],
);

/** A member's working hours: stretches of minutes from midnight on their zone's wall clock. Monday is 1. */
export const availability = pgTable(
  "availability",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    membershipId: uuid("membership_id").notNull(),
    weekday: smallint("weekday").notNull(),
    startMinute: smallint("start_minute").notNull(),
    endMinute: smallint("end_minute").notNull(),
    timeZone: text("time_zone").notNull(),
  },
  (t) => [
    primaryKey({ name: "availability_pk", columns: [t.workspaceId, t.membershipId, t.weekday, t.startMinute] }),
    foreignKey({
      name: "availability_member_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("availability_weekday", sql`${t.weekday} between 1 and 7`),
    check("availability_minutes", sql`${t.startMinute} >= 0 and ${t.endMinute} > ${t.startMinute} and ${t.endMinute} <= 1440`),
    check("availability_time_zone", sql`char_length(${t.timeZone}) between 1 and 64`),
  ],
);
