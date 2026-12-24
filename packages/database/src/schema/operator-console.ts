import { sql } from "drizzle-orm";
import { bigint, boolean, check, customType, index, inet, integer, jsonb, pgTable, smallint, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";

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
  expiresAt: instant("expires_at").notNull(),
  revokedAt: instant("revoked_at"),
  createdAt: instant("created_at").defaultNow().notNull(),
}, (t) => [
  index("operator_sessions_operator").on(t.operatorId, t.createdAt),
  check("operator_sessions_digest", sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check("operator_sessions_expiry", sql`${t.expiresAt} > ${t.createdAt}`),
  check("operator_sessions_code_failures", sql`${t.codeFailures} between 0 and 3`),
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
