import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, foreignKey, index, integer, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { companies, contacts } from "./customers.js";
import { files } from "./files.js";
import { integrationConnections } from "./integrations.js";
import { leads } from "./leads.js";
import { teams, workspaceMemberships, workspaces } from "./tenancy.js";

// Communication-owned tables (MOD-COM). Row-level security lives in the migration.
const tsvector = customType<{ data: string }>({ dataType: () => "tsvector" });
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
export const conversationStatuses = ["OPEN", "PENDING", "CLOSED"] as const;
export type ConversationStatus = (typeof conversationStatuses)[number];
export const participantRoles = ["FROM", "TO", "CC"] as const;
export type ParticipantRole = (typeof participantRoles)[number];
export const linkOrigins = ["AUTO", "MANUAL"] as const;
export type LinkOrigin = (typeof linkOrigins)[number];
export const messageDirections = ["INBOUND", "OUTBOUND"] as const;
export type MessageDirection = (typeof messageDirections)[number];
export const messageVisibilities = ["EXTERNAL", "INTERNAL"] as const;
export type MessageVisibility = (typeof messageVisibilities)[number];
export const messageStatuses = ["QUEUED", "SENDING", "SENT", "DELIVERED", "FAILED"] as const;
export type MessageStatus = (typeof messageStatuses)[number];
/** A normalized email address, as accounts and participants keep it. */
const addressCheck = (column: unknown) =>
  sql`char_length(${column}) between 3 and 254 and ${column} = lower(${column}) and ${column} ~ '^[^@[:space:]]+@[^@[:space:]]+$'`;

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

/**
 * One thread of email on one account (BR-COM-004). `inbox_id` is the inbox the account fed when it started, null for a
 * personal account in no inbox. `matched` is false while a shared account's conversation waits in the unmatched list.
 */
export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    channelAccountId: uuid("channel_account_id").notNull(),
    inboxId: uuid("inbox_id"),
    subject: text("subject").notNull().default(""),
    status: text("status").$type<ConversationStatus>().notNull().default("OPEN"),
    matched: boolean("matched").notNull(),
    assigneeMembershipId: uuid("assignee_membership_id"),
    lastMessageAt: instant("last_message_at").notNull(),
    /** The provider's thread ID, the fallback for threading. */
    externalThreadId: text("external_thread_id"),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    unique("conversations_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "conversations_account_fk",
      columns: [t.workspaceId, t.channelAccountId],
      foreignColumns: [channelAccounts.workspaceId, channelAccounts.id],
    }).onDelete("restrict"),
    // The migration narrows this to SET NULL ("inbox_id"): a deleted inbox leaves its closed conversations on the account.
    foreignKey({
      name: "conversations_inbox_fk",
      columns: [t.workspaceId, t.inboxId],
      foreignColumns: [inboxes.workspaceId, inboxes.id],
    }).onDelete("set null"),
    foreignKey({
      name: "conversations_assignee_fk",
      columns: [t.workspaceId, t.assigneeMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("conversations_subject", sql`char_length(${t.subject}) <= 500 and ${t.subject} !~ '[[:cntrl:]]'`),
    check("conversations_status", sql`${t.status} in ('OPEN', 'PENDING', 'CLOSED')`),
    check("conversations_external_thread_id", sql`char_length(${t.externalThreadId}) between 1 and 255`),
    check("conversations_version_positive", sql`${t.version} >= 1`),
    // The list of every inbox, newest activity first, reads only as far as its page. The query sorts nulls first.
    index("conversations_recent").on(t.workspaceId, t.lastMessageAt.desc().nullsFirst(), t.id.desc().nullsFirst()),
    index("conversations_inbox_status").on(t.workspaceId, t.inboxId, t.status, t.lastMessageAt.desc()),
    index("conversations_account").on(t.workspaceId, t.channelAccountId, t.lastMessageAt.desc()),
    index("conversations_thread").on(t.workspaceId, t.channelAccountId, t.externalThreadId).where(sql`${t.externalThreadId} is not null`),
  ],
);

/** Every address that took part in a conversation, once, with the role it first had. */
export const conversationParticipants = pgTable(
  "conversation_participants",
  {
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    address: text("address").notNull(),
    role: text("role").$type<ParticipantRole>().notNull(),
    displayName: text("display_name"),
  },
  (t) => [
    primaryKey({ name: "conversation_participants_pkey", columns: [t.workspaceId, t.conversationId, t.address] }),
    foreignKey({
      name: "conversation_participants_conversation_fk",
      columns: [t.workspaceId, t.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    check("conversation_participants_address", addressCheck(t.address)),
    check("conversation_participants_role", sql`${t.role} in ('FROM', 'TO', 'CC')`),
    check("conversation_participants_display_name", sql`char_length(${t.displayName}) between 1 and 200 and ${t.displayName} !~ '[[:cntrl:]]'`),
  ],
);

/** A conversation's link to exactly one contact, lead or company (BR-COM-005). */
export const conversationLinks = pgTable(
  "conversation_links",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    contactId: uuid("contact_id"),
    leadId: uuid("lead_id"),
    companyId: uuid("company_id"),
    origin: text("origin").$type<LinkOrigin>().notNull(),
    createdByMembershipId: uuid("created_by_membership_id"),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    unique("conversation_links_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "conversation_links_conversation_fk",
      columns: [t.workspaceId, t.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "conversation_links_contact_fk",
      columns: [t.workspaceId, t.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "conversation_links_lead_fk",
      columns: [t.workspaceId, t.leadId],
      foreignColumns: [leads.workspaceId, leads.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "conversation_links_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [companies.workspaceId, companies.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "conversation_links_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("conversation_links_one_record", sql`num_nonnulls(${t.contactId}, ${t.leadId}, ${t.companyId}) = 1`),
    check("conversation_links_origin", sql`${t.origin} in ('AUTO', 'MANUAL')`),
    check("conversation_links_manual_author", sql`${t.origin} = 'AUTO' or ${t.createdByMembershipId} is not null`),
    uniqueIndex("conversation_links_contact_key").on(t.workspaceId, t.conversationId, t.contactId).where(sql`${t.contactId} is not null`),
    uniqueIndex("conversation_links_lead_key").on(t.workspaceId, t.conversationId, t.leadId).where(sql`${t.leadId} is not null`),
    uniqueIndex("conversation_links_company_key").on(t.workspaceId, t.conversationId, t.companyId).where(sql`${t.companyId} is not null`),
    index("conversation_links_contact").on(t.workspaceId, t.contactId).where(sql`${t.contactId} is not null`),
    index("conversation_links_lead").on(t.workspaceId, t.leadId).where(sql`${t.leadId} is not null`),
    index("conversation_links_company").on(t.workspaceId, t.companyId).where(sql`${t.companyId} is not null`),
  ],
);

/**
 * One email or internal note. Append-only except an outbound message's status. A provider message is stored once per
 * account (BR-COM-004). `body_html` stays empty until sanitized HTML is kept; `body_text` is the plain part.
 */
export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    channelAccountId: uuid("channel_account_id").notNull(),
    direction: text("direction").$type<MessageDirection>().notNull(),
    visibility: text("visibility").$type<MessageVisibility>().notNull().default("EXTERNAL"),
    externalMessageId: text("external_message_id"),
    /** The RFC 5322 Message-ID, which replies name in In-Reply-To and References. */
    rfcMessageId: text("rfc_message_id"),
    inReplyTo: text("in_reply_to"),
    fromAddress: text("from_address"),
    fromName: text("from_name"),
    toAddresses: text("to_addresses").array().notNull().default(sql`'{}'::text[]`),
    ccAddresses: text("cc_addresses").array().notNull().default(sql`'{}'::text[]`),
    sentAt: instant("sent_at").notNull(),
    subject: text("subject").notNull().default(""),
    bodyHtml: text("body_html"),
    bodyText: text("body_text").notNull().default(""),
    truncated: boolean("truncated").notNull().default(false),
    status: text("status").$type<MessageStatus>(),
    authorMembershipId: uuid("author_membership_id"),
    idempotencyKey: text("idempotency_key"),
    /** Why the latest attempt to send it failed; set exactly while it is FAILED. */
    failureCode: text("failure_code"),
    /** When it was last put in the queue: at first, and again by each retry. */
    queuedAt: instant("queued_at").defaultNow().notNull(),
    /** When the latest attempt to send it began; a later attempt first asks the provider whether it already went out. */
    attemptedAt: instant("attempted_at"),
    /** The words of the subject and the start of the text, for search. No language rules: customers write in any. */
    search: tsvector("search").generatedAlwaysAs(sql`to_tsvector('simple', left(subject || ' ' || body_text, 100000))`),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    unique("messages_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "messages_conversation_fk",
      columns: [t.workspaceId, t.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "messages_account_fk",
      columns: [t.workspaceId, t.channelAccountId],
      foreignColumns: [channelAccounts.workspaceId, channelAccounts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "messages_author_fk",
      columns: [t.workspaceId, t.authorMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("messages_direction", sql`${t.direction} in ('INBOUND', 'OUTBOUND')`),
    check("messages_visibility", sql`${t.visibility} in ('EXTERNAL', 'INTERNAL')`),
    // Only outbound email has a sending state; notes and inbound mail never do.
    check(
      "messages_status",
      sql`(${t.status} is null) or (${t.direction} = 'OUTBOUND' and ${t.visibility} = 'EXTERNAL' and ${t.status} in ('QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'FAILED'))`,
    ),
    check("messages_failure_code", sql`(${t.status} is not distinct from 'FAILED') = (${t.failureCode} is not null) and char_length(${t.failureCode}) between 1 and 60`),
    check("messages_external_message_id", sql`char_length(${t.externalMessageId}) between 1 and 255`),
    check("messages_rfc_message_id", sql`char_length(${t.rfcMessageId}) between 1 and 998`),
    check("messages_in_reply_to", sql`char_length(${t.inReplyTo}) between 1 and 998`),
    check("messages_from_address", addressCheck(t.fromAddress)),
    check("messages_from_name", sql`char_length(${t.fromName}) between 1 and 200`),
    check("messages_recipients", sql`cardinality(${t.toAddresses}) + cardinality(${t.ccAddresses}) <= 500`),
    check("messages_subject", sql`char_length(${t.subject}) <= 500`),
    check("messages_body_text", sql`octet_length(${t.bodyText}) <= 1048576`),
    check("messages_body_html", sql`octet_length(${t.bodyHtml}) <= 1048576`),
    // An internal note is written by a member in Folio and never comes from or goes to a mailbox.
    check(
      "messages_internal_note",
      sql`${t.visibility} = 'EXTERNAL' or (${t.authorMembershipId} is not null and ${t.externalMessageId} is null and ${t.status} is null)`,
    ),
    uniqueIndex("messages_external_key").on(t.workspaceId, t.channelAccountId, t.externalMessageId).where(sql`${t.externalMessageId} is not null`),
    index("messages_rfc").on(t.workspaceId, t.channelAccountId, t.rfcMessageId).where(sql`${t.rfcMessageId} is not null`),
    index("messages_in_reply_to").on(t.workspaceId, t.channelAccountId, t.inReplyTo).where(sql`${t.inReplyTo} is not null`),
    index("messages_conversation").on(t.workspaceId, t.conversationId, t.sentAt),
    index("messages_unsent").on(t.workspaceId, t.createdAt).where(sql`${t.status} in ('QUEUED', 'SENDING')`),
  ],
);

/** Where a received attachment's content is. An uploaded one starts STORED; what its file's scan says is the file's. */
export const attachmentStates = ["WAITING", "STORED", "REFUSED", "TOO_LARGE", "NO_ROOM", "FAILED"] as const;
export type AttachmentState = (typeof attachmentStates)[number];

/**
 * A file of an email (BR-COM-015). A received one is a placeholder until a job has fetched its content; one a member
 * adds while writing has no message until the email is sent. The file goes on its own, and the name stays.
 */
export const messageAttachments = pgTable(
  "message_attachments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    messageId: uuid("message_id"),
    fileId: uuid("file_id"),
    position: smallint("position").notNull().default(0),
    name: text("name").notNull(),
    size: bigint("size", { mode: "number" }).notNull(),
    /** What the mailbox's provider calls it, for a received one. */
    externalId: text("external_id"),
    state: text("state").$type<AttachmentState>().notNull(),
    attempts: smallint("attempts").notNull().default(0),
    nextAttemptAt: instant("next_attempt_at"),
    createdByMembershipId: uuid("created_by_membership_id"),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    unique("message_attachments_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "message_attachments_message_fk",
      columns: [t.workspaceId, t.messageId],
      foreignColumns: [messages.workspaceId, messages.id],
    }).onDelete("cascade"),
    // The migration narrows this to `SET NULL (file_id)`.
    foreignKey({
      name: "message_attachments_file_fk",
      columns: [t.workspaceId, t.fileId],
      foreignColumns: [files.workspaceId, files.id],
    }).onDelete("set null"),
    foreignKey({
      name: "message_attachments_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("message_attachments_name", sql`char_length(${t.name}) between 1 and 200 and ${t.name} !~ '[[:cntrl:]]'`),
    check("message_attachments_size", sql`${t.size} >= 0`),
    check("message_attachments_external_id", sql`char_length(${t.externalId}) between 1 and 1024`),
    check("message_attachments_state", sql`${t.state} in ('WAITING', 'STORED', 'REFUSED', 'TOO_LARGE', 'NO_ROOM', 'FAILED')`),
    check("message_attachments_file", sql`${t.fileId} is null or ${t.state} = 'STORED'`),
    check("message_attachments_waiting", sql`(${t.state} = 'WAITING') = (${t.nextAttemptAt} is not null) and (${t.state} <> 'WAITING' or ${t.externalId} is not null)`),
    check("message_attachments_attempts", sql`${t.attempts} between 0 and 5`),
    // Either a member added it, or it came with a message.
    check("message_attachments_source", sql`(${t.externalId} is null) = (${t.createdByMembershipId} is not null) and (${t.messageId} is not null or ${t.createdByMembershipId} is not null)`),
    index("message_attachments_message").on(t.workspaceId, t.messageId, t.position),
    index("message_attachments_of_file").on(t.workspaceId, t.fileId).where(sql`${t.fileId} is not null`),
    index("message_attachments_due").on(t.nextAttemptAt).where(sql`${t.state} = 'WAITING'`),
    index("message_attachments_drafts").on(t.createdAt).where(sql`${t.messageId} is null`),
  ],
);

/** What happened to a message Folio sent, append-only (BR-COM-008). The message's status only moves forward with it. */
export const messageDeliveryEvents = pgTable(
  "message_delivery_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    messageId: uuid("message_id").notNull(),
    event: text("event").$type<"SENT" | "DELIVERED" | "BOUNCED" | "FAILED">().notNull(),
    code: text("code"),
    at: instant("at").defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: "message_delivery_events_message_fk",
      columns: [t.workspaceId, t.messageId],
      foreignColumns: [messages.workspaceId, messages.id],
    }).onDelete("cascade"),
    check("message_delivery_events_event", sql`${t.event} in ('SENT', 'DELIVERED', 'BOUNCED', 'FAILED')`),
    check("message_delivery_events_code", sql`char_length(${t.code}) between 1 and 60`),
    index("message_delivery_events_message").on(t.workspaceId, t.messageId, t.at),
  ],
);

/** Saved email texts with merge fields (BR-COM-010): a member's own, or shared with the workspace. */
export const messageTemplates = pgTable(
  "message_templates",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    name: text("name").notNull(),
    subject: text("subject").notNull().default(""),
    body: text("body").notNull(),
    visibility: text("visibility").$type<"PERSONAL" | "SHARED">().notNull(),
    ownerMembershipId: uuid("owner_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    unique("message_templates_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "message_templates_owner_fk",
      columns: [t.workspaceId, t.ownerMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("message_templates_name", sql`char_length(${t.name}) between 1 and 60`),
    check("message_templates_subject", sql`char_length(${t.subject}) <= 200`),
    check("message_templates_body", sql`char_length(${t.body}) between 1 and 20000`),
    check("message_templates_visibility", sql`${t.visibility} in ('PERSONAL', 'SHARED')`),
    index("message_templates_owner").on(t.workspaceId, t.ownerMembershipId),
  ],
);

/**
 * Every change of a conversation's assignee, append-only (BR-COM-007). `actor_kind` SYSTEM is the default strategy;
 * a member's change names them in `actor_id`.
 */
export const conversationAssignments = pgTable(
  "conversation_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    fromMembershipId: uuid("from_membership_id"),
    toMembershipId: uuid("to_membership_id"),
    actorKind: text("actor_kind").$type<"MEMBER" | "SYSTEM">().notNull(),
    actorId: uuid("actor_id"),
    at: instant("at").defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: "conversation_assignments_conversation_fk",
      columns: [t.workspaceId, t.conversationId],
      foreignColumns: [conversations.workspaceId, conversations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "conversation_assignments_from_fk",
      columns: [t.workspaceId, t.fromMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "conversation_assignments_to_fk",
      columns: [t.workspaceId, t.toMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "conversation_assignments_actor_fk",
      columns: [t.workspaceId, t.actorId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("conversation_assignments_actor", sql`(${t.actorKind} = 'MEMBER' and ${t.actorId} is not null) or (${t.actorKind} = 'SYSTEM' and ${t.actorId} is null)`),
    check("conversation_assignments_change", sql`${t.fromMembershipId} is distinct from ${t.toMembershipId}`),
    index("conversation_assignments_conversation").on(t.workspaceId, t.conversationId, t.at.desc()),
  ],
);

/** Where an account's sync stands (BR-COM-014): the provider's cursor, the last success and error, and the lag. */
export const channelSyncStates = pgTable(
  "channel_sync_states",
  {
    workspaceId: uuid("workspace_id").notNull(),
    channelAccountId: uuid("channel_account_id").notNull(),
    /** Opaque to Folio; the adapter's resume point. */
    cursor: text("cursor"),
    lastSuccessAt: instant("last_success_at"),
    lastErrorCode: text("last_error_code"),
    lastErrorAt: instant("last_error_at"),
    lagSeconds: integer("lag_seconds"),
    nextReconcileAt: instant("next_reconcile_at"),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "channel_sync_states_pkey", columns: [t.workspaceId, t.channelAccountId] }),
    foreignKey({
      name: "channel_sync_states_account_fk",
      columns: [t.workspaceId, t.channelAccountId],
      foreignColumns: [channelAccounts.workspaceId, channelAccounts.id],
    }).onDelete("cascade"),
    check("channel_sync_states_cursor", sql`octet_length(${t.cursor}) between 1 and 2048`),
    check("channel_sync_states_error_code", sql`${t.lastErrorCode} ~ '^[A-Z][A-Z_]{0,49}$'`),
    check("channel_sync_states_lag", sql`${t.lagSeconds} >= 0`),
  ],
);

export const consentChannels = ["EMAIL", "WHATSAPP"] as const;
export type ConsentChannel = (typeof consentChannels)[number];
export const consentStatuses = ["SUBSCRIBED", "UNSUBSCRIBED", "UNKNOWN"] as const;
export type ConsentStatus = (typeof consentStatuses)[number];
export const consentSources = ["MEMBER", "FORM", "IMPORT", "UNSUBSCRIBE_LINK", "KEYWORD", "BOOKING", "MERGE", "CONVERSION"] as const;
export type ConsentSource = (typeof consentSources)[number];

/** One contact or one lead, a channel, and the state it got, from what, by whom and when. */
const consentColumns = {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull(),
  contactId: uuid("contact_id"),
  leadId: uuid("lead_id"),
  channel: text("channel").$type<ConsentChannel>().notNull(),
  status: text("status").$type<ConsentStatus>().notNull(),
  source: text("source").$type<ConsentSource>().notNull(),
  changedByMembershipId: uuid("changed_by_membership_id"),
  changedAt: instant("changed_at").defaultNow().notNull(),
};

/**
 * Whether a contact or lead agreed to messages on a channel, as it is now (BR-COM-022). No row means UNKNOWN. Rows are
 * never deleted: a merged contact keeps its own beside the survivor's.
 */
export const channelConsents = pgTable(
  "channel_consents",
  { ...consentColumns, version: integer("version").notNull().default(1) },
  (t) => [
    foreignKey({
      name: "channel_consents_contact_fk",
      columns: [t.workspaceId, t.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "channel_consents_lead_fk",
      columns: [t.workspaceId, t.leadId],
      foreignColumns: [leads.workspaceId, leads.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "channel_consents_changed_by_fk",
      columns: [t.workspaceId, t.changedByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("channel_consents_one_person", sql`num_nonnulls(${t.contactId}, ${t.leadId}) = 1`),
    check("channel_consents_channel", sql`${t.channel} in ('EMAIL', 'WHATSAPP')`),
    check("channel_consents_status", sql`${t.status} in ('SUBSCRIBED', 'UNSUBSCRIBED', 'UNKNOWN')`),
    check("channel_consents_source", sql`${t.source} in ('MEMBER', 'FORM', 'IMPORT', 'UNSUBSCRIBE_LINK', 'KEYWORD', 'BOOKING', 'MERGE', 'CONVERSION')`),
    check("channel_consents_member", sql`${t.source} <> 'MEMBER' or ${t.changedByMembershipId} is not null`),
    check("channel_consents_version_positive", sql`${t.version} >= 1`),
    uniqueIndex("channel_consents_contact_key").on(t.workspaceId, t.contactId, t.channel).where(sql`${t.contactId} is not null`),
    uniqueIndex("channel_consents_lead_key").on(t.workspaceId, t.leadId, t.channel).where(sql`${t.leadId} is not null`),
  ],
);

/**
 * Every change of a consent, append-only (BR-COM-022). Only whose event it is may change, when a contact is merged into
 * another.
 */
export const channelConsentEvents = pgTable("channel_consent_events", consentColumns, (t) => [
  foreignKey({
    name: "channel_consent_events_contact_fk",
    columns: [t.workspaceId, t.contactId],
    foreignColumns: [contacts.workspaceId, contacts.id],
  }).onDelete("restrict"),
  foreignKey({
    name: "channel_consent_events_lead_fk",
    columns: [t.workspaceId, t.leadId],
    foreignColumns: [leads.workspaceId, leads.id],
  }).onDelete("restrict"),
  foreignKey({
    name: "channel_consent_events_changed_by_fk",
    columns: [t.workspaceId, t.changedByMembershipId],
    foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
  }).onDelete("restrict"),
  check("channel_consent_events_one_person", sql`num_nonnulls(${t.contactId}, ${t.leadId}) = 1`),
  check("channel_consent_events_channel", sql`${t.channel} in ('EMAIL', 'WHATSAPP')`),
  check("channel_consent_events_status", sql`${t.status} in ('SUBSCRIBED', 'UNSUBSCRIBED', 'UNKNOWN')`),
  check("channel_consent_events_source", sql`${t.source} in ('MEMBER', 'FORM', 'IMPORT', 'UNSUBSCRIBE_LINK', 'KEYWORD', 'BOOKING', 'MERGE', 'CONVERSION')`),
  check("channel_consent_events_member", sql`${t.source} <> 'MEMBER' or ${t.changedByMembershipId} is not null`),
  index("channel_consent_events_contact").on(t.workspaceId, t.contactId, t.changedAt.desc(), t.id.desc()).where(sql`${t.contactId} is not null`),
  index("channel_consent_events_lead").on(t.workspaceId, t.leadId, t.changedAt.desc(), t.id.desc()).where(sql`${t.leadId} is not null`),
]);
