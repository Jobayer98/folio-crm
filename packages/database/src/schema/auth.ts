import { sql } from "drizzle-orm";
import { bigint, check, customType, foreignKey, index, inet, integer, pgTable, primaryKey, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

const instant = (name: string) => timestamp(name, { withTimezone: true });
const bytea = customType<{ data: Buffer; driverData: Buffer }>({ dataType: () => "bytea" });
const auditTimes = () => ({
  createdAt: instant("created_at").defaultNow().notNull(),
  updatedAt: instant("updated_at").defaultNow().notNull().$onUpdate(() => new Date()),
});

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  normalizedEmail: text("normalized_email").unique().notNull(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  verifiedAt: instant("verified_at"),
  /** Closed by an operator, and why. Memberships stay. */
  disabledAt: instant("disabled_at"),
  disabledReason: text("disabled_reason"),
  /** Failed sign-ins since the last one that worked, and since when there were too many. */
  failedCount: integer("failed_count").notNull().default(0),
  lockedAt: instant("locked_at"),
  /** The last sign-in or renewed session. */
  lastActiveAt: instant("last_active_at"),
  ...auditTimes(),
}, (t) => [
  index("users_registered").on(t.createdAt, t.id),
  check("users_disabled", sql`num_nonnulls(${t.disabledAt}, ${t.disabledReason}) in (0, 2) and char_length(${t.disabledReason}) between 1 and 500`),
  check("users_failed_count", sql`${t.failedCount} >= 0`),
  check("users_email_canonical", sql`octet_length(${t.normalizedEmail}) <= 254
    and ${t.normalizedEmail} = lower(${t.normalizedEmail})
    and ${t.normalizedEmail} ~ '^[^[:space:]@]+@[^[:space:]@]+$'`),
  check("users_name_bounds", sql`char_length(${t.name}) between 1 and 200 and ${t.name} !~ '^[[:space:]]|[[:space:]]$'`),
  check("users_password_hash_encoded", sql`${t.passwordHash} ~ '^[$]argon2id[$]v=19[$]m=[0-9]+,t=[0-9]+,p=[0-9]+[$][A-Za-z0-9+/]+[$][A-Za-z0-9+/]+$'`),
]);

export const authSessions = pgTable("auth_sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  familyId: uuid("family_id").notNull(),
  accessHash: text("access_hash").unique(),
  refreshHash: text("refresh_hash").notNull().unique(),
  expiresAt: instant("expires_at").notNull(),
  revokedAt: instant("revoked_at"),
  replacedBy: uuid("replaced_by"),
  /** Where the browser was when it got this session. A renewed one is a new row, so its creation is when it was last seen. */
  ip: inet("ip"),
  userAgent: text("user_agent"),
  ...auditTimes(),
}, (t) => [
  unique("auth_sessions_family_member").on(t.userId, t.familyId, t.id),
  unique("auth_sessions_one_predecessor").on(t.replacedBy),
  foreignKey({
    name: "auth_sessions_replacement_in_family",
    columns: [t.userId, t.familyId, t.replacedBy],
    foreignColumns: [t.userId, t.familyId, t.id],
  }).onDelete("restrict"),
  check("auth_sessions_access_digest", sql`${t.accessHash} ~ '^[0-9a-f]{64}$'`),
  check("auth_sessions_refresh_digest", sql`${t.refreshHash} ~ '^[0-9a-f]{64}$'`),
  check("auth_sessions_expiry", sql`${t.expiresAt} > ${t.createdAt}`),
  check("auth_sessions_revocation", sql`${t.revokedAt} >= ${t.createdAt}`),
  check("auth_sessions_user_agent", sql`char_length(${t.userAgent}) <= 300`),
  check("auth_sessions_replacement", sql`${t.replacedBy} is null or (${t.replacedBy} <> ${t.id} and ${t.revokedAt} is not null)`),
]);

export const securityEventKinds = [
  "SIGNED_IN", "SIGN_IN_FAILED", "SIGN_IN_REFUSED", "LOCKED", "UNLOCKED", "SIGNED_OUT", "SESSION_REPLAYED", "SESSION_ENDED", "SESSIONS_ENDED",
  "PASSWORD_RESET_REQUESTED", "PASSWORD_RESET", "EMAIL_VERIFIED", "DISABLED", "ENABLED",
  "MFA_ENABLED", "MFA_DISABLED", "MFA_RECOVERY_USED", "MFA_CODES_REPLACED",
] as const;
/** What happened to an account's sign-in. The application adds events and cannot change one; operators read them. */
export const userSecurityEvents = pgTable("user_security_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  kind: text("kind").$type<(typeof securityEventKinds)[number]>().notNull(),
  /** Null for what an operator did: the operator log has their address. */
  ip: inet("ip"),
  device: text("device"),
  occurredAt: instant("occurred_at").default(sql`clock_timestamp()`).notNull(),
}, (t) => [
  index("user_security_events_recent").on(t.userId, t.occurredAt.desc(), t.id.desc()),
  check("user_security_events_kind", sql`${t.kind} in ('SIGNED_IN', 'SIGN_IN_FAILED', 'SIGN_IN_REFUSED', 'LOCKED', 'UNLOCKED', 'SIGNED_OUT', 'SESSION_REPLAYED', 'SESSION_ENDED', 'SESSIONS_ENDED', 'PASSWORD_RESET_REQUESTED', 'PASSWORD_RESET', 'EMAIL_VERIFIED', 'DISABLED', 'ENABLED', 'MFA_ENABLED', 'MFA_DISABLED', 'MFA_RECOVERY_USED', 'MFA_CODES_REPLACED')`),
  check("user_security_events_device", sql`char_length(${t.device}) <= 300`),
]);

function tokenTable<T extends string>(name: T) {
  return pgTable(name, {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    tokenHash: text("token_hash").notNull().unique(),
    expiresAt: instant("expires_at").notNull(),
    consumedAt: instant("consumed_at"),
    ...auditTimes(),
  }, (t) => [
    check(`${name}_digest`, sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
    check(`${name}_expiry`, sql`${t.expiresAt} > ${t.createdAt}`),
    check(`${name}_consumption`, sql`${t.consumedAt} >= ${t.createdAt} and ${t.consumedAt} < ${t.expiresAt}`),
  ]);
}

export const passwordResetTokens = tokenTable("password_reset_tokens");
export const emailVerificationTokens = tokenTable("email_verification_tokens");

/** An account's authenticator. Its key is sealed by the vault, and counts once a first code has confirmed it. */
export const userMfa = pgTable("user_mfa", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "restrict" }),
  secretKeyVersion: integer("secret_key_version").notNull(),
  secretWrappedKey: bytea("secret_wrapped_key").notNull(),
  secretNonce: bytea("secret_nonce").notNull(),
  secretCiphertext: bytea("secret_ciphertext").notNull(),
  enabledAt: instant("enabled_at"),
  /** The time step of the last accepted code: no code of it or of an earlier one is accepted again. */
  lastStep: bigint("last_step", { mode: "number" }),
  ...auditTimes(),
}, (t) => [
  check("user_mfa_enabled", sql`(${t.enabledAt} is null) = (${t.lastStep} is null)`),
]);

export const mfaRecoveryCodes = pgTable("mfa_recovery_codes", {
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  codeHash: text("code_hash").notNull(),
  usedAt: instant("used_at"),
  createdAt: instant("created_at").defaultNow().notNull(),
}, (t) => [
  primaryKey({ name: "mfa_recovery_codes_pk", columns: [t.userId, t.codeHash] }),
  check("mfa_recovery_codes_digest", sql`${t.codeHash} ~ '^[0-9a-f]{64}$'`),
]);

/** A sign-in whose password was right and whose code is still to come. It is no session and opens nothing. */
export const mfaChallenges = pgTable("mfa_challenges", {
  tokenHash: text("token_hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
  expiresAt: instant("expires_at").notNull(),
  /** Wrong codes so far. */
  attempts: smallint("attempts").notNull().default(0),
  createdAt: instant("created_at").defaultNow().notNull(),
}, (t) => [
  index("mfa_challenges_user").on(t.userId),
  check("mfa_challenges_digest", sql`${t.tokenHash} ~ '^[0-9a-f]{64}$'`),
  check("mfa_challenges_expiry", sql`${t.expiresAt} > ${t.createdAt}`),
  check("mfa_challenges_attempts", sql`${t.attempts} between 0 and 5`),
]);
