import { sql } from "drizzle-orm";
import { char, check, jsonb, pgTable, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

// Platform-owned idempotency records (Platform specification §4). Row-level security and grants are in
// migration 0003_tenancy_rls.sql. No foreign key to workspaces: Platform holds no business references.
export const idempotencyKeys = pgTable(
  "idempotency_keys",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id"),
    scopeKind: text("scope_kind").$type<"USER" | "MEMBERSHIP">().notNull(),
    scopeId: uuid("scope_id").notNull(),
    operation: text("operation").notNull(),
    key: text("key").notNull(),
    fingerprint: char("fingerprint", { length: 64 }).notNull(),
    responseStatus: smallint("response_status").notNull(),
    responseBody: jsonb("response_body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    unique("idempotency_keys_scope_operation_key").on(t.scopeKind, t.scopeId, t.operation, t.key),
    check("idempotency_keys_scope_kind", sql`${t.scopeKind} in ('USER', 'MEMBERSHIP')`),
    check("idempotency_keys_workspace_scope", sql`(${t.workspaceId} is null) = (${t.scopeKind} = 'USER')`),
    check("idempotency_keys_operation", sql`${t.operation} ~ '^[A-Za-z][A-Za-z0-9]{0,63}$'`),
    check("idempotency_keys_key", sql`${t.key} ~ '^[A-Za-z0-9_-]{1,64}$'`),
    check("idempotency_keys_fingerprint", sql`${t.fingerprint} ~ '^[0-9a-f]{64}$'`),
    check("idempotency_keys_status", sql`${t.responseStatus} between 100 and 599`),
  ],
);
