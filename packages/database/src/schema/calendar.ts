import { sql } from "drizzle-orm";
import { boolean, check, customType, foreignKey, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { contacts } from "./customers.js";
import { integrationConnections } from "./integrations.js";
import { leads } from "./leads.js";
import { deals } from "./sales.js";
import { teams, workspaceMemberships, workspaces } from "./tenancy.js";

// Calendar-owned tables. Row-level security and the app-role grants live at the end of the migration that creates them.
// Foreign keys to Tenancy, Customers, Leads and Sales grant integrity, never access: visibility is checked through each
// owner's public interface.
const instant = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
const slugged = "^[a-z0-9]+(-[a-z0-9]+)*$";

/**
 * The workspace's part of its booking pages' addresses, made from its name with its first page. It stays when the
 * workspace is renamed, so that links already shared go on working.
 */
export const bookingAddresses = pgTable(
  "booking_addresses",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    slug: text("slug").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [unique("booking_addresses_slug_key").on(t.slug), check("booking_addresses_slug", sql`${t.slug} ~ '${sql.raw(slugged)}' and char_length(${t.slug}) <= 60`)],
);

/** One kind of meeting a page offers, as stored. The API validates it before it is written. */
export interface StoredBookingType {
  id: string;
  name: string;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  noticeHours: number;
  horizonDays: number;
  location: string | null;
  questions: Array<{ key: "companyName" | "phone" | "topic"; required: boolean }>;
}

/** BR-CAL-006: where visitors book a time, with one member or with a team whose members take turns. One page each. */
export const bookingPages = pgTable(
  "booking_pages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    slug: text("slug").notNull(),
    // SHA-256 of `<workspace slug>/<page slug>`: a visitor's request names no workspace and finds the page by this.
    publicHash: bytea("public_hash").notNull(),
    ownerMembershipId: uuid("owner_membership_id"),
    ownerTeamId: uuid("owner_team_id"),
    meetingTypes: jsonb("meeting_types").$type<StoredBookingType[]>().notNull(),
    active: boolean("active").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("booking_pages_tenant_key").on(t.workspaceId, t.id),
    unique("booking_pages_slug_key").on(t.workspaceId, t.slug),
    unique("booking_pages_public_hash_key").on(t.publicHash),
    unique("booking_pages_member_key").on(t.workspaceId, t.ownerMembershipId),
    unique("booking_pages_team_key").on(t.workspaceId, t.ownerTeamId),
    foreignKey({
      name: "booking_pages_member_fk",
      columns: [t.workspaceId, t.ownerMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    // A deleted team takes its page with it: nobody is left to take the bookings.
    foreignKey({
      name: "booking_pages_team_fk",
      columns: [t.workspaceId, t.ownerTeamId],
      foreignColumns: [teams.workspaceId, teams.id],
    }).onDelete("cascade"),
    check("booking_pages_owner", sql`num_nonnulls(${t.ownerMembershipId}, ${t.ownerTeamId}) = 1`),
    check("booking_pages_slug", sql`${t.slug} ~ '${sql.raw(slugged)}' and char_length(${t.slug}) <= 60`),
    check("booking_pages_public_hash", sql`octet_length(${t.publicHash}) = 32`),
    check("booking_pages_types", sql`jsonb_typeof(${t.meetingTypes}) = 'array' and octet_length(${t.meetingTypes}::text) <= 65536`),
    check("booking_pages_version", sql`${t.version} >= 1`),
  ],
);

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
    // For a meeting a visitor booked: the page, its type of meeting, and the ID of the form that was sent, which makes
    // one booking of a form sent twice.
    bookingPageId: uuid("booking_page_id"),
    bookingTypeId: uuid("booking_type_id"),
    bookingRequestId: text("booking_request_id"),
    // Time kept free around it when further bookings are offered.
    bufferBeforeMinutes: smallint("buffer_before_minutes").notNull().default(0),
    bufferAfterMinutes: smallint("buffer_after_minutes").notNull().default(0),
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
    // The migration narrows this to the page's own column: the workspace of a meeting never goes.
    foreignKey({
      name: "meetings_booking_page_fk",
      columns: [t.workspaceId, t.bookingPageId],
      foreignColumns: [bookingPages.workspaceId, bookingPages.id],
    }).onDelete("set null"),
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
    check("meetings_booking_request", sql`${t.bookingRequestId} ~ '^[A-Za-z0-9_-]{22}$'`),
    check("meetings_buffers", sql`${t.bufferBeforeMinutes} between 0 and 60 and ${t.bufferAfterMinutes} between 0 and 60`),
    uniqueIndex("meetings_booking_request_once").on(t.workspaceId, t.bookingRequestId).where(sql`${t.bookingRequestId} is not null`),
    // Whose turn it is on a team's page.
    index("meetings_booking_page").on(t.workspaceId, t.bookingPageId, t.organizerMembershipId, t.createdAt).where(sql`${t.bookingPageId} is not null`),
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

/** A visitor's private link to the meeting they booked. Only the token's hash is kept; it opens nothing once the meeting began. */
export const bookingLinks = pgTable(
  "booking_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    meetingId: uuid("meeting_id").notNull(),
    tokenHash: bytea("token_hash").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    unique("booking_links_token_key").on(t.tokenHash),
    foreignKey({
      name: "booking_links_meeting_fk",
      columns: [t.workspaceId, t.meetingId],
      foreignColumns: [meetings.workspaceId, meetings.id],
    }).onDelete("restrict"),
    check("booking_links_token", sql`octet_length(${t.tokenHash}) = 32`),
    index("booking_links_meeting").on(t.workspaceId, t.meetingId),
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

export const calendarLinkStatuses = ["ACTIVE", "DISCONNECTED"] as const;

/**
 * A member's own calendar at Google or Microsoft, on their Integrations connection. A disconnected one is kept: when the
 * same account comes back, Folio goes on with the events it wrote there instead of writing them a second time.
 */
export const calendarLinks = pgTable(
  "calendar_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    membershipId: uuid("membership_id").notNull(),
    connectionId: uuid("connection_id").notNull(),
    provider: text("provider").notNull(),
    address: text("address").notNull(),
    status: text("status", { enum: calendarLinkStatuses }).notNull().default("ACTIVE"),
    // The calendar Folio made for its events, at a provider where it makes one.
    externalCalendarId: text("external_calendar_id"),
    // The provider's notices of changes: they end by themselves and are asked for again before that.
    watchExpiresAt: instant("watch_expires_at"),
    lastSuccessAt: instant("last_success_at"),
    lastErrorAt: instant("last_error_at"),
    lastErrorCode: text("last_error_code"),
    // Failed syncs since the last good one; they set how long the next try waits.
    failures: smallint("failures").notNull().default(0),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("calendar_links_tenant_key").on(t.workspaceId, t.id),
    unique("calendar_links_connection_key").on(t.workspaceId, t.connectionId),
    unique("calendar_links_account_key").on(t.workspaceId, t.membershipId, t.provider, t.address),
    foreignKey({
      name: "calendar_links_member_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "calendar_links_connection_fk",
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [integrationConnections.workspaceId, integrationConnections.id],
    }).onDelete("restrict"),
    check("calendar_links_provider", sql`${t.provider} ~ '^[a-z]+(-[a-z]+)*$' and char_length(${t.provider}) <= 50`),
    check("calendar_links_address", sql`char_length(${t.address}) between 3 and 254 and ${t.address} = lower(${t.address})`),
    check("calendar_links_status", sql`${t.status} in ('ACTIVE', 'DISCONNECTED')`),
    check("calendar_links_external_calendar", sql`char_length(${t.externalCalendarId}) between 1 and 1024`),
    check("calendar_links_error_code", sql`${t.lastErrorCode} ~ '^[A-Z][A-Z_]{0,49}$'`),
    check("calendar_links_failures", sql`${t.failures} >= 0`),
    check("calendar_links_version", sql`${t.version} >= 1`),
  ],
);

/** A meeting as one linked calendar holds it. The ID also names the event to the provider, so a repeat makes no second one. */
export const calendarEvents = pgTable(
  "calendar_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    linkId: uuid("link_id").notNull(),
    meetingId: uuid("meeting_id").notNull(),
    // Null until the provider answered. With a version set, the provider refused the event.
    externalId: text("external_id"),
    // The version of the meeting the calendar shows; 0 before the first answer.
    meetingVersion: integer("meeting_version").notNull().default(0),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    unique("calendar_events_meeting_key").on(t.workspaceId, t.linkId, t.meetingId),
    foreignKey({
      name: "calendar_events_link_fk",
      columns: [t.workspaceId, t.linkId],
      foreignColumns: [calendarLinks.workspaceId, calendarLinks.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "calendar_events_meeting_fk",
      columns: [t.workspaceId, t.meetingId],
      foreignColumns: [meetings.workspaceId, meetings.id],
    }).onDelete("restrict"),
    check("calendar_events_external_id", sql`char_length(${t.externalId}) between 1 and 1024`),
    check("calendar_events_version", sql`${t.meetingVersion} >= 0`),
    index("calendar_events_meeting").on(t.workspaceId, t.meetingId),
  ],
);

/** BR-CAL-005: when a linked calendar is busy, and nothing else about it. The times of one link never overlap. */
export const busyBlocks = pgTable(
  "busy_blocks",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    linkId: uuid("link_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    startsAt: instant("starts_at").notNull(),
    endsAt: instant("ends_at").notNull(),
  },
  (t) => [
    primaryKey({ name: "busy_blocks_pk", columns: [t.workspaceId, t.linkId, t.startsAt] }),
    foreignKey({
      name: "busy_blocks_link_fk",
      columns: [t.workspaceId, t.linkId],
      foreignColumns: [calendarLinks.workspaceId, calendarLinks.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "busy_blocks_member_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("busy_blocks_times", sql`${t.endsAt} > ${t.startsAt}`),
    index("busy_blocks_member").on(t.workspaceId, t.membershipId, t.startsAt),
    index("busy_blocks_ended").on(t.endsAt),
  ],
);
