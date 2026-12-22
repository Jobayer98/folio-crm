import { sql } from "drizzle-orm";
import { check, foreignKey, index, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Audit-owned table. RLS and the INSERT/SELECT-only grant are in migration 0005_audit_rls.sql. No foreign key on
// entity_id: an entry must outlive any change to its record.
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().default(sql`statement_timestamp()`),
    actorType: text("actor_type").$type<"MEMBER" | "SYSTEM" | "INTEGRATION" | "AUTOMATION">().notNull(),
    actorMembershipId: uuid("actor_membership_id"),
    // The connection, key or rule that acted. No foreign key: the entry outlives its actor.
    actorId: uuid("actor_id"),
    actorLabel: text("actor_label"),
    // The automation run that acted. No foreign key either.
    actorRunId: uuid("actor_run_id"),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    changes: jsonb("changes").notNull(),
    requestId: text("request_id"),
  },
  (t) => [
    unique("audit_logs_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "audit_logs_actor_membership_fk",
      columns: [t.workspaceId, t.actorMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    index("audit_logs_recent").on(t.workspaceId, t.occurredAt.desc(), t.id.desc()),
    index("audit_logs_record_history").on(t.workspaceId, t.entityType, t.entityId, t.occurredAt.desc()),
    check("audit_logs_actor_kind", sql`${t.actorType} in ('MEMBER', 'SYSTEM', 'INTEGRATION', 'AUTOMATION')`),
    check(
      "audit_logs_actor_identity",
      sql`(${t.actorType} = 'MEMBER') = (${t.actorMembershipId} is not null)
        and (${t.actorType} in ('INTEGRATION', 'AUTOMATION')) = (${t.actorId} is not null)
        and (${t.actorId} is null) = (${t.actorLabel} is null)`,
    ),
    check("audit_logs_actor_run", sql`${t.actorRunId} is null or ${t.actorType} = 'AUTOMATION'`),
    check("audit_logs_actor_label", sql`char_length(${t.actorLabel}) between 1 and 100`),
    check(
      "audit_logs_action",
      sql`char_length(${t.action}) <= 100 and ${t.action} ~ '^[a-z]+(-[a-z]+)*\\.[a-z]+(-[a-z]+)*$'`,
    ),
    check("audit_logs_entity_type", sql`char_length(${t.entityType}) between 1 and 50 and ${t.entityType} ~ '^[a-z]+(-[a-z]+)*$'`),
    // Backstop only: the service enforces 8 KiB of serialized JSON (BR-AUD-004); jsonb adds header bytes.
    check(
      "audit_logs_changes",
      sql`jsonb_typeof(${t.changes}) = 'object' and pg_column_size(${t.changes}) <= 9216`,
    ),
    check("audit_logs_request_id", sql`${t.requestId} ~ '^[A-Za-z0-9-]{8,64}$'`),
  ],
);
