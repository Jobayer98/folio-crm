import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, date, doublePrecision, foreignKey, index, inet, integer, jsonb, pgTable, pgView, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import type { securityEventKinds } from "./auth.js";
import type { CancelCategory, SubscriptionEventDetails, SubscriptionEventKind } from "./billing.js";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// The people who run Folio, apart from `users`. These tables belong to no workspace, so access is by database role: the
// console's own role works with them, the application's role may only add log entries. The grants, the built-in roles and
// the rule that they never change are the hand-written part of 0084_operator_identity.sql.

const instant = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
const auditTimes = () => ({
  createdAt: instant("created_at").defaultNow().notNull(),
  updatedAt: instant("updated_at").defaultNow().notNull().$onUpdate(() => new Date()),
});

export const operatorRoles = pgTable("operator_roles", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  permissions: text("permissions").array().notNull(),
  builtIn: boolean("built_in").notNull().default(false),
  version: integer("version").notNull().default(1),
  ...auditTimes(),
}, (t) => [
  uniqueIndex("operator_roles_name").on(sql`lower(${t.name})`),
  check("operator_roles_name_bounds", sql`char_length(${t.name}) between 1 and 40 and ${t.name} = btrim(${t.name})`),
  check("operator_roles_description", sql`char_length(${t.description}) <= 120`),
  check("operator_roles_permissions", sql`cardinality(${t.permissions}) between 1 and 100`),
]);

export const operators = pgTable("operators", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  jobTitle: text("job_title"),
  /** Null until the invitation is accepted. */
  passwordHash: text("password_hash"),
  roleId: uuid("role_id").notNull().references(() => operatorRoles.id, { onDelete: "restrict" }),
  status: text("status").$type<"INVITED" | "ACTIVE" | "SUSPENDED">().notNull().default("INVITED"),
  // The authenticator's key, sealed by the vault. It counts once a first code has confirmed it.
  totpKeyVersion: integer("totp_key_version"),
  totpWrappedKey: bytea("totp_wrapped_key"),
  totpNonce: bytea("totp_nonce"),
  totpCiphertext: bytea("totp_ciphertext"),
  totpConfirmedAt: instant("totp_confirmed_at"),
  /** The time step of the last accepted code: no code of it or of an earlier one is accepted again. */
  totpLastStep: bigint("totp_last_step", { mode: "number" }),
  /** Wrong passwords and codes since the last complete sign-in. */
  failedCount: smallint("failed_count").notNull().default(0),
  lockedAt: instant("locked_at"),
  lastSignInAt: instant("last_sign_in_at"),
  preferences: jsonb("preferences").$type<Record<string, unknown>>().notNull().default({}),
  version: integer("version").notNull().default(1),
  ...auditTimes(),
}, (t) => [
  index("operators_role").on(t.roleId),
  check("operators_email_canonical", sql`octet_length(${t.email}) <= 254 and ${t.email} = lower(${t.email}) and ${t.email} ~ '^[^[:space:]@]+@[^[:space:]@]+$'`),
  check("operators_name_bounds", sql`char_length(${t.name}) between 1 and 80 and ${t.name} = btrim(${t.name})`),
  check("operators_job_title", sql`char_length(${t.jobTitle}) between 1 and 80`),
  check("operators_password_hash_encoded", sql`${t.passwordHash} ~ '^[$]argon2id[$]v=19[$]m=[0-9]+,t=[0-9]+,p=[0-9]+[$][A-Za-z0-9+/]+[$][A-Za-z0-9+/]+$'`),
  check("operators_status", sql`${t.status} in ('INVITED', 'ACTIVE', 'SUSPENDED')`),
  check("operators_active_password", sql`${t.status} <> 'ACTIVE' or ${t.passwordHash} is not null`),
  check("operators_totp_sealed", sql`num_nulls(${t.totpKeyVersion}, ${t.totpWrappedKey}, ${t.totpNonce}, ${t.totpCiphertext}) in (0, 4)`),
  check("operators_totp_confirmed", sql`${t.totpConfirmedAt} is null or ${t.totpCiphertext} is not null`),
  check("operators_failed_count", sql`${t.failedCount} >= 0`),
  check("operators_preferences", sql`jsonb_typeof(${t.preferences}) = 'object' and octet_length(${t.preferences}::text) <= 4096`),
]);

/**
 * A sign-in. After the password alone it has no `confirmed_at` and opens the code step only; the correct code ends it and
 * starts a confirmed one with a new secret.
 */
export const operatorSessions = pgTable("operator_sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  operatorId: uuid("operator_id").notNull().references(() => operators.id, { onDelete: "restrict" }),
  tokenHash: text("token_hash").notNull().unique(),
  confirmedAt: instant("confirmed_at"),
  codeFailures: smallint("code_failures").notNull().default(0),
  ip: inet("ip"),
  device: text("device"),
  lastSeenAt: instant("last_seen_at").defaultNow().notNull(),
  /** How long it may rest, as it was set when it started; null for one from before that was kept, which is 30. */
  idleMinutes: smallint("idle_minutes"),
  expiresAt: instant("expires_at").notNull(),
  revokedAt: instant("revoked_at"),
  createdAt: instant("created_at").defaultNow().notNull(),
}, (t) => [
  index("operator_sessions_operator").on(t.operatorId, t.createdAt),
  check("operator_sessions_digest", sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check("operator_sessions_expiry", sql`${t.expiresAt} > ${t.createdAt}`),
  check("operator_sessions_code_failures", sql`${t.codeFailures} between 0 and 3`),
  check("operator_sessions_idle", sql`${t.idleMinutes} between 1 and 1440`),
  check("operator_sessions_device", sql`char_length(${t.device}) <= 300`),
]);

export const operatorTokens = pgTable("operator_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  operatorId: uuid("operator_id").notNull().references(() => operators.id, { onDelete: "restrict" }),
  kind: text("kind").$type<"INVITE" | "RESET">().notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: instant("expires_at").notNull(),
  consumedAt: instant("consumed_at"),
  createdAt: instant("created_at").defaultNow().notNull(),
}, (t) => [
  index("operator_tokens_operator").on(t.operatorId, t.kind),
  check("operator_tokens_kind", sql`${t.kind} in ('INVITE', 'RESET')`),
  check("operator_tokens_digest", sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check("operator_tokens_expiry", sql`${t.expiresAt} > ${t.createdAt}`),
]);

/**
 * What operators did, tried and were refused. Rows are only ever added: no role of the application may change or delete
 * one. Names are kept as they were, and `business_id` has no foreign key, because an entry outlives what it is about.
 */
export const operatorAuditLogs = pgTable("operator_audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  occurredAt: instant("occurred_at").default(sql`statement_timestamp()`).notNull(),
  /** Null for a server command, and for a sign-in that named no account. */
  operatorId: uuid("operator_id").references(() => operators.id, { onDelete: "restrict" }),
  operatorName: text("operator_name").notNull(),
  operatorRole: text("operator_role"),
  action: text("action").notNull(),
  result: text("result").$type<"SUCCESS" | "FAILURE" | "DENIED">().notNull(),
  resourceType: text("resource_type"),
  resourceId: text("resource_id"),
  resourceLabel: text("resource_label"),
  businessId: uuid("business_id"),
  reason: text("reason"),
  before: jsonb("before").$type<Record<string, unknown>>(),
  after: jsonb("after").$type<Record<string, unknown>>(),
  details: jsonb("details").$type<Record<string, unknown>>(),
  ip: inet("ip"),
  requestId: uuid("request_id"),
}, (t) => [
  index("operator_audit_logs_recent").on(t.occurredAt.desc(), t.id.desc()),
  index("operator_audit_logs_operator").on(t.operatorId, t.occurredAt.desc(), t.id.desc()),
  index("operator_audit_logs_business").on(t.businessId, t.occurredAt.desc(), t.id.desc()).where(sql`${t.businessId} is not null`),
  index("operator_audit_logs_action").on(t.action, t.occurredAt.desc(), t.id.desc()),
  // The search looks in every one of these; one without an index would make it read the whole log.
  index("operator_audit_logs_names").using("gin", t.operatorName.op("gin_trgm_ops"), t.resourceLabel.op("gin_trgm_ops")),
  index("operator_audit_logs_resource").on(t.resourceId),
  index("operator_audit_logs_request").on(t.requestId),
  index("operator_audit_logs_ip").on(t.ip),
  check("operator_audit_logs_action_name", sql`${t.action} ~ '^[a-z]+(-[a-z]+)*[.][a-z]+(-[a-z]+)*$' and char_length(${t.action}) <= 80`),
  check("operator_audit_logs_result", sql`${t.result} in ('SUCCESS', 'FAILURE', 'DENIED')`),
  check("operator_audit_logs_reason", sql`char_length(${t.reason}) <= 500`),
  check("operator_audit_logs_size", sql`octet_length(coalesce(${t.before}::text, '') || coalesce(${t.after}::text, '') || coalesce(${t.details}::text, '')) <= 32768`),
]);

/**
 * What a business had on one day, counted in its own context by the worker (BR-OPS-012). Counts only: the console never
 * reads the records.
 */
export const workspaceStatistics = pgTable("workspace_statistics", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "restrict" }),
  day: date("day").notNull(),
  members: integer("members").notNull(),
  contacts: integer("contacts").notNull(),
  companies: integer("companies").notNull(),
  leads: integer("leads").notNull(),
  deals: integer("deals").notNull(),
  storageBytes: bigint("storage_bytes", { mode: "number" }).notNull(),
  automationRules: integer("automation_rules").notNull(),
  apiKeys: integer("api_keys").notNull(),
  lastActivityAt: instant("last_activity_at"),
  countedAt: instant("counted_at").defaultNow().notNull(),
}, (t) => [
  primaryKey({ name: "workspace_statistics_pk", columns: [t.workspaceId, t.day] }),
  index("workspace_statistics_day").on(t.day),
  index("workspace_statistics_activity").on(t.workspaceId, t.lastActivityAt),
  check("workspace_statistics_counts", sql`least(${t.members}, ${t.contacts}, ${t.companies}, ${t.leads}, ${t.deals}, ${t.storageBytes}, ${t.automationRules}, ${t.apiKeys}) >= 0`),
]);

/**
 * What was subscribed on one day, per plan, and what it brings in a month. Subscriptions keep no history of their own.
 * No business is named, so an erasure leaves the past as it was.
 */
export const subscriptionStatistics = pgTable("subscription_statistics", {
  day: date("day").notNull(),
  planCode: text("plan_code").notNull(),
  currency: text("currency").notNull(),
  trialing: integer("trialing").notNull(),
  active: integer("active").notNull(),
  pastDue: integer("past_due").notNull(),
  mrrMinor: bigint("mrr_minor", { mode: "number" }).notNull(),
  countedAt: instant("counted_at").defaultNow().notNull(),
}, (t) => [
  primaryKey({ name: "subscription_statistics_pk", columns: [t.day, t.planCode] }),
  check("subscription_statistics_counts", sql`least(${t.trialing}, ${t.active}, ${t.pastDue}, ${t.mrrMinor}) >= 0`),
]);

export const operatorNoticeKinds = ["NEW_BUSINESS", "PAYMENT_FAILED", "BUSINESS_SUSPENDED", "BUSINESS_REACTIVATED", "INCIDENT", "DEAD_JOB", "WEEKLY_SUMMARY", "UNASSIGNED_TICKET", "DISPUTE", "DISPUTE_DUE", "ACCESS_DECISION"] as const;
export type OperatorNoticeKind = (typeof operatorNoticeKinds)[number];

/**
 * A notice to one operator (BR-OPS-044). `subject` says what happened, so that the same thing is told once however often
 * it is found. It holds no name: names are looked up when the notice is read. `business_id` has no foreign key, because a
 * notice may outlive its business.
 */
export const operatorNotifications = pgTable("operator_notifications", {
  id: uuid("id").defaultRandom().primaryKey(),
  operatorId: uuid("operator_id").notNull().references(() => operators.id, { onDelete: "restrict" }),
  kind: text("kind").$type<OperatorNoticeKind>().notNull(),
  subject: text("subject").notNull(),
  businessId: uuid("business_id"),
  createdAt: instant("created_at").default(sql`statement_timestamp()`).notNull(),
  readAt: instant("read_at"),
}, (t) => [
  uniqueIndex("operator_notifications_once").on(t.operatorId, t.kind, t.subject),
  index("operator_notifications_recent").on(t.operatorId, t.createdAt.desc(), t.id.desc()),
  index("operator_notifications_subject").on(t.kind, t.subject),
  index("operator_notifications_age").on(t.createdAt),
  check("operator_notifications_kind", sql`${t.kind} in (${sql.raw(operatorNoticeKinds.map((kind) => `'${kind}'`).join(", "))})`),
  check("operator_notifications_subject_bounds", sql`char_length(${t.subject}) between 1 and 300`),
]);

// The console lists, filters and sorts by facts of several contexts at once. These views are its only way to them. They
// run with the rights of whoever asks, so row security and the column grants of folio_operator still decide.

/** The state of subscription `s` now: a period that is over reads as locked before Billing's job has recorded it. */
const subscriptionState = sql.raw(`case when s.trial_ends_at <= statement_timestamp() and s.state = 'TRIALING' or s.grace_ends_at <= statement_timestamp() and s.state = 'PAST_DUE'
      or s.period_ends_at <= statement_timestamp() and s.state = 'CANCELING' then 'LOCKED' else s.state end`);

/** A message to members of the CRM (BR-OPS-034). From `starts_at` to `ends_at` a published one is shown: until then it is scheduled. */
export const announcements = pgTable("announcements", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  message: text("message").notNull(),
  priority: text("priority").$type<"INFO" | "IMPORTANT" | "CRITICAL">().notNull(),
  audience: text("audience").$type<"ALL" | "BUSINESSES" | "PLANS">().notNull(),
  /** IDs of businesses, or codes of plans. */
  audienceIds: text("audience_ids").array().notNull(),
  state: text("state").$type<"DRAFT" | "PUBLISHED" | "ARCHIVED">().notNull().default("DRAFT"),
  startsAt: instant("starts_at"),
  endsAt: instant("ends_at"),
  createdBy: uuid("created_by").notNull().references(() => operators.id, { onDelete: "restrict" }),
  version: integer("version").notNull().default(1),
  ...auditTimes(),
}, (t) => [
  check("announcements_title", sql`char_length(${t.title}) between 1 and 70 and ${t.title} !~ '[[:cntrl:]]'`),
  check("announcements_message", sql`char_length(${t.message}) between 1 and 240 and ${t.message} !~ '[[:cntrl:]]'`),
  check("announcements_priority", sql`${t.priority} in ('INFO', 'IMPORTANT', 'CRITICAL')`),
  check("announcements_audience", sql`(${t.audience} = 'ALL' and cardinality(${t.audienceIds}) = 0) or (${t.audience} in ('BUSINESSES', 'PLANS') and cardinality(${t.audienceIds}) between 1 and 200)`),
  check("announcements_state", sql`${t.state} in ('DRAFT', 'ARCHIVED') or (${t.state} = 'PUBLISHED' and ${t.startsAt} is not null)`),
  check("announcements_time", sql`${t.endsAt} > ${t.startsAt}`),
  // A critical message stays until it is archived.
  check("announcements_critical", sql`${t.priority} <> 'CRITICAL' or ${t.endsAt} is null`),
  index("announcements_start").on(t.startsAt.desc(), t.id.desc()),
  index("announcements_published").on(t.startsAt).where(sql`${t.state} = 'PUBLISHED'`),
]);

/** A member closed a message for good. */
export const announcementDismissals = pgTable("announcement_dismissals", {
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "restrict" }),
  membershipId: uuid("membership_id").notNull(),
  announcementId: uuid("announcement_id").notNull().references(() => announcements.id, { onDelete: "restrict" }),
  dismissedAt: instant("dismissed_at").defaultNow().notNull(),
}, (t) => [
  primaryKey({ name: "announcement_dismissals_pk", columns: [t.workspaceId, t.membershipId, t.announcementId] }),
  foreignKey({
    name: "announcement_dismissals_member_fk",
    columns: [t.workspaceId, t.membershipId],
    foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
  }).onDelete("restrict"),
]);

export const supportCategories = ["PROBLEM", "HOW_TO", "BILLING", "ACCOUNT", "OTHER"] as const;
export const supportPriorities = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;
export const supportStatuses = ["OPEN", "PENDING", "ON_HOLD", "SOLVED", "CLOSED"] as const;
const oneOf = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

/**
 * A question of a member to Folio's support (BR-OPS-039). The CRM's role reads only what its columns' grant names, so
 * priority, assignee and what the console did stay with the console.
 */
export const supportRequests = pgTable("support_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "restrict" }),
  /** Said and written as FS-1001. Counted over all businesses. */
  number: integer("number").notNull().generatedAlwaysAsIdentity({ startWith: 1001 }),
  requesterMembershipId: uuid("requester_membership_id").notNull(),
  category: text("category").$type<(typeof supportCategories)[number]>().notNull(),
  subject: text("subject").notNull(),
  status: text("status").$type<(typeof supportStatuses)[number]>().notNull().default("OPEN"),
  priority: text("priority").$type<(typeof supportPriorities)[number]>().notNull().default("NORMAL"),
  assigneeId: uuid("assignee_id").references(() => operators.id, { onDelete: "restrict" }),
  /** Of the latest message that is not a note: when, and the member or the name of Folio's operator. */
  lastMessageAt: instant("last_message_at").notNull().defaultNow(),
  lastMembershipId: uuid("last_membership_id"),
  lastSupportName: text("last_support_name"),
  version: integer("version").notNull().default(1),
  ...auditTimes(),
}, (t) => [
  uniqueIndex("support_requests_number").on(t.number),
  unique("support_requests_workspace_id").on(t.workspaceId, t.id),
  foreignKey({
    name: "support_requests_requester_fk",
    columns: [t.workspaceId, t.requesterMembershipId],
    foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
  }).onDelete("restrict"),
  index("support_requests_workspace_latest").on(t.workspaceId, t.lastMessageAt.desc(), t.id.desc()),
  index("support_requests_updated").on(t.updatedAt.desc(), t.id.desc()),
  index("support_requests_waiting").on(t.createdAt).where(sql`${t.status} = 'OPEN'`),
  check("support_requests_category", sql`${t.category} in (${oneOf(supportCategories)})`),
  check("support_requests_subject", sql`char_length(${t.subject}) between 1 and 120 and ${t.subject} !~ '[[:cntrl:]]'`),
  check("support_requests_status", sql`${t.status} in (${oneOf(supportStatuses)})`),
  check("support_requests_priority", sql`${t.priority} in (${oneOf(supportPriorities)})`),
  check("support_requests_last", sql`num_nonnulls(${t.lastMembershipId}, ${t.lastSupportName}) = 1`),
]);

/** A message of a member or of Folio, or a note that only the console sees. Never changed. */
export const supportMessages = pgTable("support_messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull(),
  requestId: uuid("request_id").notNull(),
  membershipId: uuid("membership_id"),
  operatorId: uuid("operator_id").references(() => operators.id, { onDelete: "restrict" }),
  /** The operator's first name as the customer reads it; the CRM cannot look an operator up. */
  supportName: text("support_name"),
  internal: boolean("internal").notNull().default(false),
  text: text("text").notNull(),
  createdAt: instant("created_at").notNull().defaultNow(),
}, (t) => [
  foreignKey({
    name: "support_messages_request_fk",
    columns: [t.workspaceId, t.requestId],
    foreignColumns: [supportRequests.workspaceId, supportRequests.id],
  }).onDelete("restrict"),
  foreignKey({
    name: "support_messages_member_fk",
    columns: [t.workspaceId, t.membershipId],
    foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
  }).onDelete("restrict"),
  index("support_messages_request").on(t.workspaceId, t.requestId, t.createdAt, t.id),
  check("support_messages_author", sql`(${t.membershipId} is not null and ${t.operatorId} is null and ${t.supportName} is null and not ${t.internal}) or (${t.membershipId} is null and ${t.operatorId} is not null and ${t.supportName} is not null)`),
  check("support_messages_text", sql`char_length(${t.text}) between 1 and 2000`),
]);

export const accessScopes = ["CONFIGURATION", "INTEGRATIONS", "JOBS", "BILLING"] as const;
export const storedAccessStates = ["PENDING_APPROVAL", "ACTIVE", "DENIED", "REVOKED"] as const;

/**
 * Folio asks a business for a look inside, and an Owner of it decides (BR-OPS-040). A request that waited or was open past
 * `expires_at` has expired, whatever its state says: nothing has to run for that. The console may add and end a request,
 * the CRM's role may answer and end one, and only for an Owner.
 */
export const supportAccessRequests = pgTable("support_access_requests", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "restrict" }),
  /** Said and written as SA-1001. Counted over all businesses. */
  number: integer("number").notNull().generatedAlwaysAsIdentity({ startWith: 1001 }),
  supportRequestId: uuid("support_request_id"),
  operatorId: uuid("operator_id").notNull().references(() => operators.id, { onDelete: "restrict" }),
  /** The operator's name as the Owner reads it; the CRM cannot look an operator up. */
  operatorName: text("operator_name").notNull(),
  scopes: text("scopes").array().$type<Array<(typeof accessScopes)[number]>>().notNull(),
  hours: smallint("hours").$type<1 | 4 | 24>().notNull(),
  reason: text("reason").notNull(),
  state: text("state").$type<(typeof storedAccessStates)[number]>().notNull().default("PENDING_APPROVAL"),
  /** Until when it can be answered; once approved, until when it is open. */
  expiresAt: instant("expires_at").notNull(),
  decidedBy: uuid("decided_by"),
  decidedAt: instant("decided_at"),
  denialNote: text("denial_note"),
  endedAt: instant("ended_at"),
  /** One of the two for a request that was withdrawn or ended early. */
  endedByMembershipId: uuid("ended_by_membership_id"),
  endedByOperatorId: uuid("ended_by_operator_id").references(() => operators.id, { onDelete: "restrict" }),
  version: integer("version").notNull().default(1),
  ...auditTimes(),
}, (t) => [
  uniqueIndex("support_access_requests_number").on(t.number),
  unique("support_access_requests_workspace_id").on(t.workspaceId, t.id),
  foreignKey({
    name: "support_access_requests_ticket_fk",
    columns: [t.workspaceId, t.supportRequestId],
    foreignColumns: [supportRequests.workspaceId, supportRequests.id],
  }).onDelete("restrict"),
  foreignKey({
    name: "support_access_requests_decided_fk",
    columns: [t.workspaceId, t.decidedBy],
    foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
  }).onDelete("restrict"),
  foreignKey({
    name: "support_access_requests_ended_fk",
    columns: [t.workspaceId, t.endedByMembershipId],
    foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
  }).onDelete("restrict"),
  index("support_access_requests_workspace_latest").on(t.workspaceId, t.createdAt.desc(), t.id.desc()),
  index("support_access_requests_open").on(t.expiresAt).where(sql`${t.state} in ('PENDING_APPROVAL', 'ACTIVE')`),
  check("support_access_requests_name", sql`char_length(${t.operatorName}) between 1 and 80`),
  check("support_access_requests_scopes", sql`${t.scopes} <@ array[${oneOf(accessScopes)}]::text[] and cardinality(${t.scopes}) between 1 and ${sql.raw(String(accessScopes.length))}`),
  check("support_access_requests_hours", sql`${t.hours} in (1, 4, 24)`),
  check("support_access_requests_reason", sql`char_length(${t.reason}) between 15 and 400`),
  check("support_access_requests_state", sql`${t.state} in (${oneOf(storedAccessStates)})`),
  check("support_access_requests_note", sql`${t.denialNote} is null or (${t.state} = 'DENIED' and char_length(${t.denialNote}) between 1 and 200)`),
  // Nothing is open without the member who allowed it, nor for longer than was asked.
  check("support_access_requests_decision", sql`(${t.decidedBy} is null) = (${t.decidedAt} is null) and (${t.state} = 'REVOKED' or (${t.state} = 'PENDING_APPROVAL') = (${t.decidedBy} is null))`),
  check("support_access_requests_time", sql`${t.state} <> 'ACTIVE' or ${t.expiresAt} <= ${t.decidedAt} + make_interval(hours => ${t.hours})`),
  check("support_access_requests_end", sql`(${t.state} = 'REVOKED') = (${t.endedAt} is not null) and num_nonnulls(${t.endedByMembershipId}, ${t.endedByOperatorId}) = case when ${t.state} = 'REVOKED' then 1 else 0 end`),
]);

/** One scope that an operator opened, and when. Never changed; the Owner sees the list (BR-OPS-041). */
export const supportAccessViews = pgTable("support_access_views", {
  id: uuid("id").defaultRandom().primaryKey(),
  workspaceId: uuid("workspace_id").notNull(),
  requestId: uuid("request_id").notNull(),
  scope: text("scope").$type<(typeof accessScopes)[number]>().notNull(),
  viewedAt: instant("viewed_at").notNull().default(sql`clock_timestamp()`),
}, (t) => [
  foreignKey({
    name: "support_access_views_request_fk",
    columns: [t.workspaceId, t.requestId],
    foreignColumns: [supportAccessRequests.workspaceId, supportAccessRequests.id],
  }).onDelete("restrict"),
  index("support_access_views_request").on(t.workspaceId, t.requestId, t.viewedAt.desc(), t.id.desc()),
  check("support_access_views_scope", sql`${t.scope} in (${oneOf(accessScopes)})`),
]);

/**
 * One row per business: the workspace, its longest-standing active Owner, its subscription and its latest day. A trial,
 * grace period or paid period that is over reads as locked, whether or not Billing's job has recorded it yet.
 */
export const operatorBusinesses = pgView("operator_businesses", {
  id: uuid("id").notNull(),
  name: text("name").notNull(),
  createdAt: instant("created_at").notNull(),
  version: integer("version").notNull(),
  status: text("status").$type<"ACTIVE" | "SUSPENDED" | "ERASING">().notNull(),
  suspendedAt: instant("suspended_at"),
  suspensionCategory: text("suspension_category"),
  suspensionNote: text("suspension_note"),
  suspendedBy: uuid("suspended_by"),
  erasureDueAt: instant("erasure_due_at"),
  ownerId: uuid("owner_id"),
  ownerName: text("owner_name"),
  ownerEmail: text("owner_email"),
  members: integer("members").notNull(),
  planCode: text("plan_code"),
  planName: text("plan_name"),
  planInterval: text("plan_interval").$type<"MONTH" | "YEAR">(),
  priceMinor: integer("price_minor"),
  priceCurrency: text("price_currency"),
  entitlements: jsonb("entitlements").$type<Record<string, number>>(),
  subscriptionState: text("subscription_state").$type<"TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELING" | "PAUSED" | "LOCKED">(),
  seats: integer("seats"),
  trialEndsAt: instant("trial_ends_at"),
  periodEndsAt: instant("period_ends_at"),
  graceEndsAt: instant("grace_ends_at"),
  countedDay: date("counted_day"),
  contacts: integer("contacts"),
  companies: integer("companies"),
  leads: integer("leads"),
  deals: integer("deals"),
  storageBytes: bigint("storage_bytes", { mode: "number" }),
  automationRules: integer("automation_rules"),
  apiKeys: integer("api_keys"),
  lastActivityAt: instant("last_activity_at"),
  planVersion: integer("plan_version"),
}).with({ securityInvoker: true }).as(sql`
  select w.id, w.name, w.created_at, w.version,
    case when w.status <> 'ACTIVE' then 'ERASING' when w.suspended_at is not null then 'SUSPENDED' else 'ACTIVE' end as status,
    w.suspended_at, w.suspension_category, w.suspension_note, w.suspended_by, w.erasure_due_at,
    o.id as owner_id, o.name as owner_name, o.normalized_email as owner_email,
    (select count(*)::int from workspace_memberships m where m.workspace_id = w.id and m.status = 'ACTIVE') as members,
    s.plan_code, p.name as plan_name, s.interval as plan_interval, case s.interval when 'YEAR' then v.yearly_minor else v.monthly_minor end as price_minor, p.currency as price_currency, v.entitlements,
    ${subscriptionState} as subscription_state, s.seats, s.trial_ends_at, s.period_ends_at, s.grace_ends_at,
    d.day as counted_day, d.contacts, d.companies, d.leads, d.deals, d.storage_bytes, d.automation_rules, d.api_keys, d.last_activity_at,
    v.number as plan_version
  from workspaces w
  left join lateral (
    select u.id, u.name, u.normalized_email from workspace_memberships m join users u on u.id = m.user_id
    where m.workspace_id = w.id and m.role = 'OWNER' and m.status = 'ACTIVE' order by m.created_at, m.id limit 1
  ) o on true
  left join subscriptions s on s.workspace_id = w.id
  left join billing_plans p on p.code = s.plan_code
  left join billing_plan_versions v on v.id = s.plan_version_id
  left join lateral (select * from workspace_statistics c where c.workspace_id = w.id order by c.day desc limit 1) d on true`);

/** One row per subscription with its price: what the figures of the whole platform need, without the rest of a business. */
export const operatorSubscriptions = pgView("operator_subscriptions", {
  businessId: uuid("business_id").notNull(),
  planCode: text("plan_code").notNull(),
  state: text("state").$type<"TRIALING" | "ACTIVE" | "PAST_DUE" | "CANCELING" | "PAUSED" | "LOCKED">().notNull(),
  seats: integer("seats").notNull(),
  trialEndsAt: instant("trial_ends_at"),
  graceEndsAt: instant("grace_ends_at"),
  planVersion: integer("plan_version").notNull(),
  interval: text("interval").$type<"MONTH" | "YEAR">().notNull(),
  priceMinor: integer("price_minor"),
  /** The coupon whose discount runs now. */
  couponId: uuid("coupon_id"),
  /** What one interval costs: seats and add-ons, less a discount that is for more than one invoice. */
  recurringMinor: doublePrecision("recurring_minor").notNull(),
}).with({ securityInvoker: true }).as(sql`
  select s.workspace_id as business_id, s.plan_code, ${subscriptionState} as state, s.seats, s.trial_ends_at, s.grace_ends_at,
    v.number as plan_version, s.interval, case s.interval when 'YEAR' then v.yearly_minor else v.monthly_minor end as price_minor, c.id as coupon_id,
    greatest(0, round((coalesce(case s.interval when 'YEAR' then v.yearly_minor else v.monthly_minor end, 0)::numeric * s.seats + x.minor) * case when c.duration <> 'ONCE' and c.kind = 'PERCENT' then 100 - c.percent else 100 end / 100)
      - case when c.duration <> 'ONCE' and c.kind = 'AMOUNT' then c.amount_minor else 0 end)::double precision as recurring_minor
  from subscriptions s join billing_plan_versions v on v.id = s.plan_version_id
  left join billing_coupons c on c.id = s.coupon_id and (s.discount_ends_at is null or s.discount_ends_at > statement_timestamp())
  cross join lateral (
    select coalesce(sum(h.quantity * coalesce(case s.interval when 'YEAR' then a.yearly_minor else a.monthly_minor end, 0)::numeric), 0) as minor
    from subscription_addons h join billing_addons a on a.id = h.addon_id where h.workspace_id = s.workspace_id
  ) x`);

/**
 * One row per subscription as staff read it. One whose trial ran out reads as expired, one that was canceled as canceled,
 * and one that is not paid as past due for as long as the provider still has it, also after its business became read-only.
 */
export const operatorSubscriptionList = pgView("operator_subscription_list", {
  businessId: uuid("business_id").notNull(),
  businessName: text("business_name").notNull(),
  businessStatus: text("business_status").$type<"ACTIVE" | "SUSPENDED" | "ERASING">().notNull(),
  planCode: text("plan_code").notNull(),
  planName: text("plan_name").notNull(),
  planVersion: integer("plan_version").notNull(),
  currency: text("currency").notNull(),
  interval: text("interval").$type<"MONTH" | "YEAR">().notNull(),
  seats: integer("seats").notNull(),
  status: text("status").$type<"TRIALING" | "ACTIVE" | "PAST_DUE" | "PAUSED" | "CANCELED" | "EXPIRED">().notNull(),
  ending: boolean("ending").notNull(),
  readOnly: boolean("read_only").notNull(),
  mrrMinor: doublePrecision("mrr_minor").notNull(),
  nextKind: text("next_kind").$type<"TRIAL_ENDS" | "RENEWS" | "ENDS" | "READ_ONLY" | "PAUSED" | "CANCELED" | "EXPIRED">(),
  nextAt: instant("next_at"),
  pendingKind: text("pending_kind").$type<SubscriptionEventKind>(),
  startedAt: instant("started_at").notNull(),
  periodEndsAt: instant("period_ends_at"),
  plannedPlanCode: text("planned_plan_code"),
  plannedPlanName: text("planned_plan_name"),
  plannedPlanVersion: integer("planned_plan_version"),
  plannedInterval: text("planned_interval").$type<"MONTH" | "YEAR">(),
  plannedMinor: doublePrecision("planned_minor"),
  plannedAt: instant("planned_at"),
  couponId: uuid("coupon_id"),
  discountEndsAt: instant("discount_ends_at"),
}).with({ securityInvoker: true }).as(sql`
  select x.workspace_id as business_id, w.name as business_name, case when w.status <> 'ACTIVE' then 'ERASING' when w.suspended_at is not null then 'SUSPENDED' else 'ACTIVE' end as business_status,
    x.plan_code, p.name as plan_name, v.number as plan_version, p.currency, x.interval, x.seats, x.status, x.now_state = 'CANCELING' as ending, x.now_state in ('PAUSED', 'LOCKED') as read_only,
    case when x.now_state in ('ACTIVE', 'CANCELING', 'PAST_DUE') then round(r.recurring_minor::numeric / case x.interval when 'YEAR' then 12 else 1 end) else 0 end::double precision as mrr_minor,
    case when x.now_state = 'CANCELING' then 'ENDS' else case x.status when 'TRIALING' then 'TRIAL_ENDS' when 'ACTIVE' then case when x.period_ends_at is not null then 'RENEWS' end when 'PAST_DUE' then case when x.now_state = 'PAST_DUE' then 'READ_ONLY' end else x.status end end as next_kind,
    case x.status when 'TRIALING' then x.trial_ends_at when 'ACTIVE' then x.period_ends_at when 'PAST_DUE' then case when x.now_state = 'PAST_DUE' then x.grace_ends_at end when 'PAUSED' then x.paused_at
      when 'CANCELED' then coalesce(x.ended_at, x.period_ends_at) else coalesce(x.ended_at, x.trial_ends_at) end as next_at,
    e.kind as pending_kind, x.created_at as started_at, x.period_ends_at, x.planned_plan_code, q.name as planned_plan_name, n.number as planned_plan_version, x.planned_interval, x.planned_minor::double precision as planned_minor, x.planned_at,
    r.coupon_id, x.discount_ends_at
  from (
    select s.*, ${subscriptionState} as now_state,
      case ${subscriptionState} when 'LOCKED' then case when s.state = 'TRIALING' or s.ended_as = 'EXPIRED' then 'EXPIRED' when s.state = 'CANCELING' or s.ended_as = 'CANCELED' then 'CANCELED' else 'PAST_DUE' end
        when 'CANCELING' then 'ACTIVE' else s.state end as status
    from (select workspace_id, plan_code, plan_version_id, interval, state, seats, trial_ends_at, period_ends_at, grace_ends_at, paused_at, ended_at, ended_as, planned_plan_code, planned_plan_version_id, planned_interval, planned_minor, planned_at, discount_ends_at, created_at from subscriptions) s
  ) x
  join workspaces w on w.id = x.workspace_id join billing_plans p on p.code = x.plan_code join billing_plan_versions v on v.id = x.plan_version_id join operator_subscriptions r on r.business_id = x.workspace_id
  left join billing_plans q on q.code = x.planned_plan_code left join billing_plan_versions n on n.id = x.planned_plan_version_id
  left join subscription_events e on e.workspace_id = x.workspace_id and e.state = 'SENDING'`);

/** The history of every subscription with the names of the operators who asked for something. */
export const operatorSubscriptionEvents = pgView("operator_subscription_events", {
  id: uuid("id").notNull(),
  businessId: uuid("business_id").notNull(),
  kind: text("kind").$type<SubscriptionEventKind>().notNull(),
  state: text("state").$type<"SENDING" | "DONE" | "FAILED">().notNull(),
  details: jsonb("details").$type<SubscriptionEventDetails>().notNull(),
  category: text("category").$type<CancelCategory>(),
  reason: text("reason"),
  requestedBy: text("requested_by"),
  failureCode: text("failure_code"),
  occurredAt: instant("occurred_at").notNull(),
}).with({ securityInvoker: true }).as(sql`
  select e.id, e.workspace_id as business_id, e.kind, e.state, e.details, e.category, e.reason, o.name as requested_by, e.failure_code, e.occurred_at
  from subscription_events e left join operators o on o.id = e.requested_by`);

/** Every coupon with how often it is used and what can be done with it now. A use that a checkout holds counts as taken. */
export const operatorCoupons = pgView("operator_coupons", {
  id: uuid("id").notNull(),
  code: text("code").notNull(),
  name: text("name").notNull(),
  kind: text("kind").$type<"PERCENT" | "AMOUNT">().notNull(),
  percent: integer("percent"),
  amountMinor: integer("amount_minor"),
  currency: text("currency"),
  duration: text("duration").$type<"ONCE" | "MONTHS" | "FOREVER">().notNull(),
  months: integer("months"),
  validFrom: date("valid_from").notNull(),
  validUntil: date("valid_until").notNull(),
  maxUses: integer("max_uses"),
  enabled: boolean("enabled").notNull(),
  createdAt: instant("created_at").notNull(),
  createdBy: uuid("created_by"),
  updatedAt: instant("updated_at").notNull(),
  version: integer("version").notNull(),
  used: integer("used").notNull(),
  pending: integer("pending").notNull(),
  status: text("status").$type<"SCHEDULED" | "ACTIVE" | "EXHAUSTED" | "EXPIRED" | "DISABLED">().notNull(),
  planCodes: text("plan_codes").array().notNull(),
}).with({ securityInvoker: true }).as(sql`
  select c.id, c.code, c.name, c.kind, c.percent, c.amount_minor, c.currency, c.duration, c.months, c.valid_from, c.valid_until, c.max_uses, c.enabled, c.created_at, c.created_by, c.updated_at, c.version,
    c.erased_uses + r.redeemed as used, r.reserved as pending,
    case when not c.enabled then 'DISABLED' when c.valid_until < (statement_timestamp() at time zone 'UTC')::date then 'EXPIRED' when c.erased_uses + r.redeemed + r.reserved >= c.max_uses then 'EXHAUSTED'
      when c.valid_from > (statement_timestamp() at time zone 'UTC')::date then 'SCHEDULED' else 'ACTIVE' end as status,
    array(select p.plan_code from billing_coupon_plans p where p.coupon_id = c.id order by p.plan_code) as plan_codes
  from billing_coupons c
  cross join lateral (
    select count(*) filter (where u.state = 'REDEEMED')::int as redeemed, count(*) filter (where u.state = 'RESERVED')::int as reserved from billing_redemptions u where u.coupon_id = c.id
  ) r`);

/** Which business used which coupon, and whether its discount still runs. */
export const operatorCouponRedemptions = pgView("operator_coupon_redemptions", {
  couponId: uuid("coupon_id").notNull(),
  businessId: uuid("business_id").notNull(),
  name: text("name").notNull(),
  planName: text("plan_name").notNull(),
  redeemedAt: instant("redeemed_at").notNull(),
  running: boolean("running").notNull(),
  endsAt: instant("ends_at"),
}).with({ securityInvoker: true }).as(sql`
  select r.coupon_id, r.workspace_id as business_id, w.name, p.name as plan_name, r.redeemed_at,
    coalesce(s.coupon_id = r.coupon_id and s.state <> 'LOCKED' and (s.discount_ends_at is null or s.discount_ends_at > statement_timestamp()), false) as running,
    case when s.coupon_id = r.coupon_id then s.discount_ends_at end as ends_at
  from billing_redemptions r join workspaces w on w.id = r.workspace_id join billing_plans p on p.code = r.plan_code left join subscriptions s on s.workspace_id = r.workspace_id
  where r.state = 'REDEEMED'`);

/** Every invoice. The provider counts only automatic attempts, so a failed payment that is known counts as well. */
export const operatorInvoices = pgView("operator_invoices", {
  id: uuid("id").notNull(),
  businessId: uuid("business_id").notNull(),
  businessName: text("business_name").notNull(),
  number: text("number"),
  status: text("status").$type<"OPEN" | "PAID" | "VOID" | "UNCOLLECTIBLE">().notNull(),
  currency: text("currency").notNull(),
  subtotalMinor: doublePrecision("subtotal_minor").notNull(),
  discountMinor: doublePrecision("discount_minor").notNull(),
  totalMinor: doublePrecision("total_minor").notNull(),
  dueMinor: doublePrecision("due_minor").notNull(),
  couponId: uuid("coupon_id"),
  couponCode: text("coupon_code"),
  couponMinor: doublePrecision("coupon_minor").notNull(),
  lines: jsonb("lines").$type<Array<{ description: string; quantity: number | null; amountMinor: number; from: string | null; to: string | null }>>().notNull(),
  moreLines: boolean("more_lines").notNull(),
  attempts: integer("attempts").notNull(),
  nextAttemptAt: instant("next_attempt_at"),
  issuedAt: instant("issued_at").notNull(),
  dueAt: instant("due_at"),
  paidAt: instant("paid_at"),
  retryAskedAt: instant("retry_asked_at"),
  failedAt: instant("failed_at"),
  failureCode: text("failure_code"),
}).with({ securityInvoker: true }).as(sql`
  select i.id, i.workspace_id as business_id, w.name as business_name, i.number, i.status, i.currency, i.subtotal_minor::double precision as subtotal_minor, i.discount_minor::double precision as discount_minor,
    i.total_minor::double precision as total_minor, i.due_minor::double precision as due_minor, i.coupon_id, c.code as coupon_code, i.coupon_minor::double precision as coupon_minor, i.lines, i.more_lines,
    greatest(i.attempts, f.failures) as attempts, i.next_attempt_at, i.issued_at, i.due_at, i.paid_at, i.retry_asked_at, f.failed_at, f.failure_code
  from billing_invoices i join workspaces w on w.id = i.workspace_id left join billing_coupons c on c.id = i.coupon_id
  cross join lateral (
    select count(*)::int as failures, max(p.occurred_at) as failed_at, (array_agg(p.failure_code order by p.occurred_at desc, p.id))[1] as failure_code
    from billing_payments p where p.workspace_id = i.workspace_id and p.invoice_id = i.id and p.status = 'FAILED'
  ) f`);

/** Every attempt to collect money. A refund takes its amount from the payment until it is known to have failed. A dispute that took the money says more than a refund. */
export const operatorPayments = pgView("operator_payments", {
  id: uuid("id").notNull(),
  businessId: uuid("business_id").notNull(),
  businessName: text("business_name").notNull(),
  invoiceId: uuid("invoice_id"),
  invoiceNumber: text("invoice_number"),
  status: text("status").$type<"SUCCEEDED" | "PENDING" | "FAILED" | "PARTIALLY_REFUNDED" | "REFUNDED" | "DISPUTED" | "DISPUTE_LOST">().notNull(),
  currency: text("currency").notNull(),
  amountMinor: doublePrecision("amount_minor").notNull(),
  refundedMinor: doublePrecision("refunded_minor").notNull(),
  refundOpen: boolean("refund_open").notNull(),
  method: text("method"),
  cardBrand: text("card_brand"),
  cardLast4: text("card_last4"),
  failureCode: text("failure_code"),
  occurredAt: instant("occurred_at").notNull(),
}).with({ securityInvoker: true }).as(sql`
  select p.id, p.workspace_id as business_id, w.name as business_name, p.invoice_id, i.number as invoice_number,
    case when d.open then 'DISPUTED' when d.lost then 'DISPUTE_LOST' when p.status <> 'SUCCEEDED' or r.returned = 0 then p.status when r.returned >= p.amount_minor then 'REFUNDED' else 'PARTIALLY_REFUNDED' end as status,
    p.currency, p.amount_minor::double precision as amount_minor, r.taken::double precision as refunded_minor, r.open as refund_open, p.method, p.card_brand, p.card_last4, p.failure_code, p.occurred_at
  from billing_payments p join workspaces w on w.id = p.workspace_id left join billing_invoices i on i.id = p.invoice_id
  cross join lateral (
    select coalesce(sum(x.amount_minor) filter (where x.state in ('SENDING', 'PENDING', 'SUCCEEDED')), 0) as taken, coalesce(sum(x.amount_minor) filter (where x.state in ('PENDING', 'SUCCEEDED')), 0) as returned,
      coalesce(bool_or(x.state = 'SENDING'), false) as open
    from billing_refunds x where x.workspace_id = p.workspace_id and x.payment_id = p.id
  ) r
  cross join lateral (
    select coalesce(bool_or(y.state = 'OPEN'), false) as open, coalesce(bool_or(y.state = 'LOST'), false) as lost from billing_disputes y where y.workspace_id = p.workspace_id and y.payment_id = p.id
  ) d`);

/** Every dispute, with the invoice that its payment was for. */
export const operatorDisputes = pgView("operator_disputes", {
  id: uuid("id").notNull(),
  paymentId: uuid("payment_id").notNull(),
  invoiceId: uuid("invoice_id"),
  state: text("state").$type<"INQUIRY" | "OPEN" | "WON" | "LOST" | "CLOSED">().notNull(),
  currency: text("currency").notNull(),
  amountMinor: doublePrecision("amount_minor").notNull(),
  reason: text("reason"),
  respondBy: instant("respond_by"),
  openedAt: instant("opened_at").notNull(),
}).with({ securityInvoker: true }).as(sql`
  select d.id, d.payment_id, p.invoice_id, d.state, d.currency, d.amount_minor::double precision as amount_minor, d.reason, d.respond_by, d.opened_at
  from billing_disputes d join billing_payments p on p.id = d.payment_id`);

/** Every refund with who asked for it. One whose answer is still missing reads as unknown. */
export const operatorRefunds = pgView("operator_refunds", {
  id: uuid("id").notNull(),
  businessId: uuid("business_id").notNull(),
  businessName: text("business_name").notNull(),
  paymentId: uuid("payment_id").notNull(),
  invoiceId: uuid("invoice_id"),
  invoiceNumber: text("invoice_number"),
  state: text("state").$type<"UNKNOWN" | "PENDING" | "SUCCEEDED" | "FAILED" | "CANCELED">().notNull(),
  currency: text("currency").notNull(),
  amountMinor: doublePrecision("amount_minor").notNull(),
  reason: text("reason"),
  requestedBy: text("requested_by"),
  failureCode: text("failure_code"),
  occurredAt: instant("occurred_at").notNull(),
}).with({ securityInvoker: true }).as(sql`
  select r.id, r.workspace_id as business_id, w.name as business_name, r.payment_id, p.invoice_id, i.number as invoice_number, case r.state when 'SENDING' then 'UNKNOWN' else r.state end as state,
    p.currency, r.amount_minor::double precision as amount_minor, r.reason, o.name as requested_by, r.failure_code, r.occurred_at
  from billing_refunds r join billing_payments p on p.id = r.payment_id join workspaces w on w.id = r.workspace_id left join billing_invoices i on i.id = p.invoice_id left join operators o on o.id = r.requested_by`);

/** What came in, went back and was taken by disputes that are open or lost, on each day in UTC, in each currency, with the sums of businesses that were erased since. */
export const operatorRevenueDays = pgView("operator_revenue_days", {
  day: date("day").notNull(),
  currency: text("currency").notNull(),
  collectedMinor: doublePrecision("collected_minor").notNull(),
  refundedMinor: doublePrecision("refunded_minor").notNull(),
  failed: integer("failed").notNull(),
  failedMinor: doublePrecision("failed_minor").notNull(),
  disputedMinor: doublePrecision("disputed_minor").notNull(),
}).with({ securityInvoker: true }).as(sql`
  select (p.occurred_at at time zone 'UTC')::date as day, p.currency, coalesce(sum(p.amount_minor) filter (where p.status = 'SUCCEEDED'), 0)::double precision as collected_minor, 0::double precision as refunded_minor,
    count(*) filter (where p.status = 'FAILED')::int as failed, coalesce(sum(p.amount_minor) filter (where p.status = 'FAILED'), 0)::double precision as failed_minor, 0::double precision as disputed_minor
  from billing_payments p group by 1, 2
  union all select (r.occurred_at at time zone 'UTC')::date, p.currency, 0, sum(r.amount_minor)::double precision, 0, 0, 0 from billing_refunds r join billing_payments p on p.id = r.payment_id where r.state = 'SUCCEEDED' group by 1, 2
  union all select (d.opened_at at time zone 'UTC')::date, d.currency, 0, 0, 0, 0, sum(d.amount_minor)::double precision from billing_disputes d where d.state in ('OPEN', 'LOST') group by 1, 2
  union all select e.day, e.currency, e.paid_minor::double precision, e.refunded_minor::double precision, 0, 0, e.disputed_minor::double precision from billing_erased_revenue e`);

/** What a business has on top of its plan, at the price of its own interval. */
export const operatorBusinessAddons = pgView("operator_business_addons", {
  businessId: uuid("business_id").notNull(),
  id: uuid("id").notNull(),
  name: text("name").notNull(),
  entitlement: text("entitlement").notNull(),
  amount: bigint("amount", { mode: "number" }).notNull(),
  quantity: integer("quantity").notNull(),
  priceMinor: integer("price_minor").notNull(),
}).with({ securityInvoker: true }).as(sql`
  select h.workspace_id as business_id, a.id, a.name, a.entitlement, a.amount, h.quantity, coalesce(case s.interval when 'YEAR' then a.yearly_minor else a.monthly_minor end, 0) as price_minor
  from subscription_addons h join billing_addons a on a.id = h.addon_id join subscriptions s on s.workspace_id = h.workspace_id`);

/**
 * Every plan with the version that counts: the published one, or the draft of a plan that was never published. A plan
 * that has a published version and is not offered any more is archived.
 */
export const operatorPlans = pgView("operator_plans", {
  code: text("code").notNull(),
  name: text("name").notNull(),
  currency: text("currency").notNull(),
  isDefault: boolean("is_default").notNull(),
  version: integer("version").notNull(),
  updatedAt: instant("updated_at").notNull(),
  status: text("status").$type<"ACTIVE" | "DRAFT" | "ARCHIVED">().notNull(),
  number: integer("number").notNull(),
  description: text("description").notNull(),
  monthlyMinor: integer("monthly_minor"),
  yearlyMinor: integer("yearly_minor"),
  trialDays: integer("trial_days"),
  sample: boolean("sample").notNull(),
  draftNumber: integer("draft_number"),
}).with({ securityInvoker: true }).as(sql`
  select p.code, p.name, p.currency, p.is_default, p.version, p.updated_at,
    case when v.state = 'DRAFT' then 'DRAFT' when p.active then 'ACTIVE' else 'ARCHIVED' end as status,
    v.number, v.description, v.monthly_minor, v.yearly_minor, v.trial_days, v.sample, d.number as draft_number
  from billing_plans p
  left join billing_plan_versions d on d.plan_code = p.code and d.state = 'DRAFT'
  join lateral (
    select c.state, c.number, c.description, c.monthly_minor, c.yearly_minor, c.trial_days, c.sample from billing_plan_versions c
    where c.plan_code = p.code and c.state in ('PUBLISHED', 'DRAFT') order by c.state desc limit 1
  ) v on true`);

/** Every business there is or was: when it registered, and when its erasure was complete. */
export const operatorBusinessLives = pgView("operator_business_lives", {
  id: uuid("id").notNull(),
  registeredAt: instant("registered_at"),
  erasedAt: instant("erased_at"),
}).with({ securityInvoker: true }).as(sql`
  select w.id, w.created_at as registered_at, null::timestamptz as erased_at from workspaces w
  union all select l.workspace_id, l.registered_at, l.completed_at from erasure_ledger l where l.completed_at is not null`);

/** One row per membership, with the person behind it. */
export const operatorBusinessMembers = pgView("operator_business_members", {
  id: uuid("id").notNull(),
  businessId: uuid("business_id").notNull(),
  userId: uuid("user_id").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  verified: boolean("verified").notNull(),
  role: text("role").$type<"OWNER" | "ADMIN" | "MANAGER" | "REP" | "CUSTOM">().notNull(),
  status: text("status").$type<"ACTIVE" | "DEACTIVATED">().notNull(),
  joinedAt: instant("joined_at").notNull(),
}).with({ securityInvoker: true }).as(sql`
  select m.id, m.workspace_id as business_id, m.user_id, u.name, u.normalized_email as email, u.verified_at is not null as verified,
    m.role, m.status, m.created_at as joined_at
  from workspace_memberships m join users u on u.id = m.user_id`);

/** What a business connected, and who did it: no credential, no name of an outside account. */
export const operatorBusinessConnections = pgView("operator_business_connections", {
  id: uuid("id").notNull(),
  businessId: uuid("business_id").notNull(),
  provider: text("provider").notNull(),
  scope: text("scope").$type<"WORKSPACE" | "PERSONAL">().notNull(),
  status: text("status").$type<"ACTIVE" | "ERROR" | "NEEDS_REAUTH" | "SUSPENDED" | "REVOKED">().notNull(),
  connectedById: uuid("connected_by_id").notNull(),
  connectedBy: text("connected_by").notNull(),
  createdAt: instant("created_at").notNull(),
  lastSuccessAt: instant("last_success_at"),
  lastErrorAt: instant("last_error_at"),
  lastErrorCode: text("last_error_code"),
}).with({ securityInvoker: true }).as(sql`
  select c.id, c.workspace_id as business_id, c.provider, c.scope, c.status, u.id as connected_by_id, u.name as connected_by,
    c.created_at, c.last_success_at, c.last_error_at, c.last_error_code
  from integration_connections c
  join workspace_memberships m on m.workspace_id = c.workspace_id and m.id = c.created_by_membership_id
  join users u on u.id = m.user_id`);

/** What a business used of its monthly limits. */
export const operatorBusinessMeters = pgView("operator_business_meters", {
  businessId: uuid("business_id").notNull(),
  key: text("key").notNull(),
  period: text("period").notNull(),
  used: bigint("used", { mode: "number" }).notNull(),
}).with({ securityInvoker: true }).as(sql`select workspace_id as business_id, key, period, used from usage_meters`);

/** One row per user, with what is open for them. Disabled comes before locked, and both before an unverified email. */
export const operatorUsers = pgView("operator_users", {
  id: uuid("id").notNull(),
  name: text("name").notNull(),
  email: text("email").notNull(),
  status: text("status").$type<"ACTIVE" | "PENDING" | "DISABLED" | "LOCKED">().notNull(),
  verified: boolean("verified").notNull(),
  createdAt: instant("created_at").notNull(),
  lastActiveAt: instant("last_active_at"),
  lockedAt: instant("locked_at"),
  disabledAt: instant("disabled_at"),
  disabledReason: text("disabled_reason"),
  businesses: integer("businesses").notNull(),
  sessions: integer("sessions").notNull(),
}).with({ securityInvoker: true }).as(sql`
  select u.id, u.name, u.normalized_email as email,
    case when u.disabled_at is not null then 'DISABLED' when u.locked_at is not null then 'LOCKED' when u.verified_at is null then 'PENDING' else 'ACTIVE' end as status,
    u.verified_at is not null as verified, u.created_at, u.last_active_at, u.locked_at, u.disabled_at, u.disabled_reason,
    (select count(*)::int from workspace_memberships m where m.user_id = u.id and m.status = 'ACTIVE') as businesses,
    (select count(*)::int from auth_sessions s where s.user_id = u.id and s.revoked_at is null and s.expires_at > statement_timestamp()) as sessions
  from users u`);

/** A user's open sessions. Renewing one adds a row to its family, so the family is the session and the open row its last use. */
export const operatorUserSessions = pgView("operator_user_sessions", {
  id: uuid("id").notNull(),
  userId: uuid("user_id").notNull(),
  ip: inet("ip"),
  device: text("device"),
  startedAt: instant("started_at").notNull(),
  lastSeenAt: instant("last_seen_at").notNull(),
}).with({ securityInvoker: true }).as(sql`
  select s.family_id as id, s.user_id, s.ip, s.user_agent as device,
    (select min(f.created_at) from auth_sessions f where f.user_id = s.user_id and f.family_id = s.family_id) as started_at, s.created_at as last_seen_at
  from auth_sessions s where s.revoked_at is null and s.expires_at > statement_timestamp()`);

/** What happened to a user's sign-in, as Identity recorded it. */
export const operatorUserSecurityEvents = pgView("operator_user_security_events", {
  id: uuid("id").notNull(),
  userId: uuid("user_id").notNull(),
  kind: text("kind").$type<(typeof securityEventKinds)[number]>().notNull(),
  ip: inet("ip"),
  device: text("device"),
  occurredAt: instant("occurred_at").notNull(),
}).with({ securityInvoker: true }).as(sql`select id, user_id, kind, ip, device, occurred_at from user_security_events`);
