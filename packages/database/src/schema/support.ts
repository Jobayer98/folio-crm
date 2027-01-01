import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { conversations, inboxes } from "./communication.js";
import { companies, contacts } from "./customers.js";
import { teams, workspaceMemberships, workspaces } from "./tenancy.js";

// Support-owned tables (MOD-SUP). Row-level security lives in the migration.
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const ticketStatuses = ["NEW", "OPEN", "PENDING", "RESOLVED", "CLOSED"] as const;
export type TicketStatus = (typeof ticketStatuses)[number];
export const ticketPriorities = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export type TicketPriority = (typeof ticketPriorities)[number];
export const ticketEventTypes = ["CREATED", "STATUS_CHANGED", "ASSIGNED", "TEAM_CHANGED", "PRIORITY_CHANGED", "CATEGORY_CHANGED", "SUBJECT_CHANGED"] as const;
export type TicketEventType = (typeof ticketEventTypes)[number];
export const ticketActorKinds = ["MEMBER", "CUSTOMER", "SYSTEM"] as const;
export type TicketActorKind = (typeof ticketActorKinds)[number];

/** The next ticket number of each workspace (BR-SUP-001). */
export const ticketNumberSequences = pgTable(
  "ticket_number_sequences",
  {
    workspaceId: uuid("workspace_id")
      .primaryKey()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    nextValue: integer("next_value").notNull().default(1),
  },
  (t) => [check("ticket_number_sequences_next_value", sql`${t.nextValue} >= 1`)],
);

/**
 * A customer's problem (BR-SUP-001, BR-SUP-002). `previous_ticket_id` is the closed ticket whose conversation went on;
 * a ticket never opens again after it closed.
 */
export const tickets = pgTable(
  "tickets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    number: integer("number").notNull(),
    subject: text("subject").notNull(),
    requesterContactId: uuid("requester_contact_id").notNull(),
    companyId: uuid("company_id"),
    priority: text("priority").$type<TicketPriority>().notNull().default("NORMAL"),
    /** A key of the workspace's ticket category pick list. */
    category: text("category"),
    status: text("status").$type<TicketStatus>().notNull().default("NEW"),
    assigneeMembershipId: uuid("assignee_membership_id"),
    teamId: uuid("team_id"),
    conversationId: uuid("conversation_id"),
    previousTicketId: uuid("previous_ticket_id"),
    firstRespondedAt: instant("first_responded_at"),
    resolvedAt: instant("resolved_at"),
    closedAt: instant("closed_at"),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    unique("tickets_tenant_key").on(t.workspaceId, t.id),
    unique("tickets_number").on(t.workspaceId, t.number),
    foreignKey({
      name: "tickets_requester_fk",
      columns: [t.workspaceId, t.requesterContactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "tickets_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [companies.workspaceId, companies.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "tickets_assignee_fk",
      columns: [t.workspaceId, t.assigneeMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    // The migration narrows the next three to the column itself, so the workspace stays.
    foreignKey({
      name: "tickets_team_fk",
      columns: [t.workspaceId, t.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
    }).onDelete("set null"),
    foreignKey({
      name: "tickets_conversation_fk",
      columns: [t.workspaceId, t.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("set null"),
    foreignKey({
      name: "tickets_previous_fk",
      columns: [t.workspaceId, t.previousTicketId],
      foreignColumns: [t.workspaceId, t.id],
    }).onDelete("set null"),
    check("tickets_number_positive", sql`${t.number} >= 1`),
    check("tickets_subject", sql`char_length(${t.subject}) between 1 and 200 and ${t.subject} !~ '^[[:space:]]|[[:space:]]$' and ${t.subject} !~ '[[:cntrl:]]'`),
    check("tickets_priority", sql`${t.priority} in ('LOW', 'NORMAL', 'HIGH', 'URGENT')`),
    check("tickets_status", sql`${t.status} in ('NEW', 'OPEN', 'PENDING', 'RESOLVED', 'CLOSED')`),
    check("tickets_category_key", sql`${t.category} ~ '^[A-Z0-9_]{1,40}$'`),
    check("tickets_resolved_at", sql`(${t.status} in ('RESOLVED', 'CLOSED')) = (${t.resolvedAt} is not null)`),
    check("tickets_closed_at", sql`(${t.status} = 'CLOSED') = (${t.closedAt} is not null)`),
    check("tickets_not_its_own_previous", sql`${t.previousTicketId} <> ${t.id}`),
    check("tickets_version_positive", sql`${t.version} >= 1`),
    // BR-SUP-001: one ticket that is not closed per conversation, also between two requests at once.
    uniqueIndex("tickets_open_conversation").on(t.workspaceId, t.conversationId).where(sql`${t.conversationId} is not null and ${t.status} <> 'CLOSED'`),
    index("tickets_conversation").on(t.workspaceId, t.conversationId, t.number),
    index("tickets_status_created").on(t.workspaceId, t.status, t.createdAt.desc(), t.id.desc()),
    index("tickets_assignee").on(t.workspaceId, t.assigneeMembershipId, t.status),
    index("tickets_team").on(t.workspaceId, t.teamId, t.status),
    index("tickets_requester").on(t.workspaceId, t.requesterContactId),
    index("tickets_company").on(t.workspaceId, t.companyId).where(sql`${t.companyId} is not null`),
    index("tickets_previous").on(t.workspaceId, t.previousTicketId).where(sql`${t.previousTicketId} is not null`),
    index("tickets_resolved").on(t.workspaceId, t.resolvedAt).where(sql`${t.status} = 'RESOLVED'`),
  ],
);

/** A ticket's history, append-only: one row per changed field, in the order of `position`. */
export const ticketEvents = pgTable(
  "ticket_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    ticketId: uuid("ticket_id").notNull(),
    position: integer("position").notNull(),
    type: text("type").$type<TicketEventType>().notNull(),
    from: text("from"),
    to: text("to"),
    actorKind: text("actor_kind").$type<TicketActorKind>().notNull(),
    actorMembershipId: uuid("actor_membership_id"),
    at: instant("at").defaultNow().notNull(),
  },
  (t) => [
    unique("ticket_events_position").on(t.workspaceId, t.ticketId, t.position),
    foreignKey({
      name: "ticket_events_ticket_fk",
      columns: [t.workspaceId, t.ticketId],
      foreignColumns: [tickets.workspaceId, tickets.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "ticket_events_actor_fk",
      columns: [t.workspaceId, t.actorMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("ticket_events_position_positive", sql`${t.position} >= 1`),
    check("ticket_events_type", sql`${t.type} in ('CREATED', 'STATUS_CHANGED', 'ASSIGNED', 'TEAM_CHANGED', 'PRIORITY_CHANGED', 'CATEGORY_CHANGED', 'SUBJECT_CHANGED')`),
    check("ticket_events_values", sql`char_length(${t.from}) <= 200 and char_length(${t.to}) <= 200`),
    check("ticket_events_actor", sql`${t.actorKind} in ('MEMBER', 'CUSTOMER', 'SYSTEM') and (${t.actorKind} = 'MEMBER') = (${t.actorMembershipId} is not null)`),
  ],
);

/**
 * Whether an inbox creates a ticket for each new conversation (BR-SUP-006). Kept here, not on the inbox: Conversations
 * knows nothing of tickets. `enabled_at` is when it was last turned on; older mail gets no ticket.
 */
export const ticketInboxes = pgTable(
  "ticket_inboxes",
  {
    workspaceId: uuid("workspace_id").notNull(),
    inboxId: uuid("inbox_id").notNull(),
    enabled: boolean("enabled").notNull(),
    enabledAt: instant("enabled_at"),
    defaultPriority: text("default_priority").$type<TicketPriority>().notNull().default("NORMAL"),
    teamId: uuid("team_id"),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    primaryKey({ name: "ticket_inboxes_pkey", columns: [t.workspaceId, t.inboxId] }),
    foreignKey({
      name: "ticket_inboxes_inbox_fk",
      columns: [t.workspaceId, t.inboxId],
      foreignColumns: [inboxes.workspaceId, inboxes.id],
    }).onDelete("cascade"),
    // The migration narrows this to SET NULL ("team_id").
    foreignKey({
      name: "ticket_inboxes_team_fk",
      columns: [t.workspaceId, t.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
    }).onDelete("set null"),
    check("ticket_inboxes_enabled_at", sql`${t.enabled} = (${t.enabledAt} is not null)`),
    check("ticket_inboxes_priority", sql`${t.defaultPriority} in ('LOW', 'NORMAL', 'HIGH', 'URGENT')`),
    check("ticket_inboxes_version_positive", sql`${t.version} >= 1`),
  ],
);
