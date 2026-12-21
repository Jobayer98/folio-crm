import { sql } from "drizzle-orm";
import { char, check, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

// Platform-owned idempotency records. Row-level security and grants are in migration 0003_tenancy_rls.sql. No foreign
// key to workspaces: Platform holds no business references.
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

/**
 * The transactional outbox. A producer inserts a PENDING row in its own unit of work (`outbox.add`), so the event
 * exists exactly when the change that caused it commits. The relay claims, publishes and marks rows; it connects as its
 * own role. Row-level security and grants are in migrations 0020_outbox_rls.sql and 0028_event_processing_rls.sql. No
 * foreign key to workspaces: Platform holds no business references.
 */
export const outboxEvents = pgTable(
  "outbox_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id"),
    type: text("type").notNull(),
    version: integer("version").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).defaultNow().notNull(),
    actorMembershipId: uuid("actor_membership_id"),
    actorKind: text("actor_kind").$type<"MEMBER" | "SYSTEM" | "INTEGRATION" | "AUTOMATION">().notNull(),
    actorId: uuid("actor_id"),
    // How many automation hops led here, and the run that started the chain: the runaway control reads both.
    causationDepth: smallint("causation_depth").notNull().default(0),
    originRunId: uuid("origin_run_id"),
    correlationId: uuid("correlation_id"),
    payload: jsonb("payload").notNull(),
    status: text("status").$type<"PENDING" | "PUBLISHED">().notNull().default("PENDING"),
    availableAt: timestamp("available_at", { withTimezone: true }).defaultNow().notNull(),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    publishAttempts: integer("publish_attempts").notNull().default(0),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (t) => [
    index("outbox_events_pending").on(t.status, t.availableAt),
    check("outbox_events_type", sql`${t.type} ~ '^[a-z]+[.][a-z][a-z-]{0,62}$'`),
    check("outbox_events_version", sql`${t.version} >= 1`),
    check("outbox_events_actor_kind", sql`${t.actorKind} in ('MEMBER', 'SYSTEM', 'INTEGRATION', 'AUTOMATION')`),
    check("outbox_events_causation_depth", sql`${t.causationDepth} >= 0`),
    check("outbox_events_status", sql`${t.status} in ('PENDING', 'PUBLISHED')`),
    check("outbox_events_published", sql`(${t.status} = 'PUBLISHED') = (${t.publishedAt} is not null)`),
    check("outbox_events_attempts", sql`${t.publishAttempts} >= 0`),
    check("outbox_events_payload_object", sql`jsonb_typeof(${t.payload}) = 'object'`),
    // IDs and minimal facts only, at most 16 KiB.
    check("outbox_events_payload_size", sql`octet_length(${t.payload}::text) <= 16384`),
  ],
);

/**
 * Which handler has processed which event. Written in the handler's own transaction, so a repeated delivery finds the
 * marker and does nothing. No foreign key: the outbox row may be purged first. Row-level security and grants are in
 * migration 0028_event_processing_rls.sql.
 */
export const processedEvents = pgTable(
  "processed_events",
  {
    eventId: uuid("event_id").notNull(),
    handler: text("handler").notNull(),
    workspaceId: uuid("workspace_id"),
    processedAt: timestamp("processed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "processed_events_pk", columns: [t.eventId, t.handler] }),
    check("processed_events_handler", sql`${t.handler} ~ '^[a-z]+[.][a-z][a-z-]{0,62}$'`),
    index("processed_events_processed_at").on(t.processedAt),
  ],
);

/** One row for each handler that used up its attempts on an event; an operator's replay removes it. */
export const eventHandlerFailures = pgTable(
  "event_handler_failures",
  {
    eventId: uuid("event_id").notNull(),
    handler: text("handler").notNull(),
    workspaceId: uuid("workspace_id"),
    attempts: smallint("attempts").notNull(),
    // A short code, never an error message: messages can carry data.
    lastErrorCode: text("last_error_code").notNull(),
    failedAt: timestamp("failed_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "event_handler_failures_pk", columns: [t.eventId, t.handler] }),
    check("event_handler_failures_handler", sql`${t.handler} ~ '^[a-z]+[.][a-z][a-z-]{0,62}$'`),
    check("event_handler_failures_attempts", sql`${t.attempts} >= 1`),
    check("event_handler_failures_code", sql`${t.lastErrorCode} ~ '^[A-Za-z0-9_]{1,64}$'`),
  ],
);
