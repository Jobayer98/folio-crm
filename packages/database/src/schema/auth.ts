import { sql } from "drizzle-orm";
import { check, foreignKey, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

const instant = (name: string) => timestamp(name, { withTimezone: true });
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
  ...auditTimes(),
}, (t) => [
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
  check("auth_sessions_replacement", sql`${t.replacedBy} is null or (${t.replacedBy} <> ${t.id} and ${t.revokedAt} is not null)`),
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
