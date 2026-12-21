import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { integrationConnections } from "./integrations.js";
import { leadSources } from "./leads.js";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Acquisition-owned tables (Acquisition §F). Row-level security and the app-role grants live in the hand-written part
// of 0039_acquisition.sql.
const instant = (name: string) => timestamp(name, { withTimezone: true });
const list = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));
/** Trimmed, 1–max code points, no control characters. */
const textBounds = (column: unknown, max: number) =>
  sql`char_length(${column}) between 1 and ${sql.raw(String(max))} and ${column} !~ '^[[:space:]]|[[:space:]]$' and ${column} !~ '[[:cntrl:]]'`;

export const captureSourceStatuses = ["DRAFT", "ACTIVE", "PAUSED", "ARCHIVED"] as const;
export const captureAttentionCodes = ["ASSIGNEE_INACTIVE", "MAPPING_REJECTS"] as const;

/** Where captured leads come from: a webhook connection, or one form of a provider connection (BR-ACQ-002). */
export const captureSources = pgTable(
  "capture_sources",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    connectionId: uuid("connection_id").notNull(),
    externalFormId: text("external_form_id"),
    externalFormName: text("external_form_name"),
    displayName: text("display_name").notNull(),
    status: text("status", { enum: captureSourceStatuses }).notNull().default("DRAFT"),
    leadSource: text("lead_source", { enum: leadSources }).notNull(),
    defaultOwnerMembershipId: uuid("default_owner_membership_id"),
    currentMappingVersion: integer("current_mapping_version"),
    attentionCode: text("attention_code", { enum: captureAttentionCodes }),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    archivedAt: instant("archived_at"),
  },
  (t) => [
    unique("capture_sources_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "capture_sources_connection_fk",
      columns: [t.workspaceId, t.connectionId],
      foreignColumns: [integrationConnections.workspaceId, integrationConnections.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "capture_sources_default_owner_fk",
      columns: [t.workspaceId, t.defaultOwnerMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "capture_sources_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("capture_sources_display_name", textBounds(t.displayName, 100)),
    check("capture_sources_external_form_id", sql`char_length(${t.externalFormId}) between 1 and 200`),
    check("capture_sources_external_form_name", sql`char_length(${t.externalFormName}) <= 200`),
    check("capture_sources_status", sql`${t.status} in (${list(captureSourceStatuses)})`),
    check("capture_sources_lead_source", sql`${t.leadSource} in (${list(leadSources)})`),
    check("capture_sources_attention", sql`${t.attentionCode} in (${list(captureAttentionCodes)})`),
    check("capture_sources_mapping_version", sql`${t.currentMappingVersion} >= 1`),
    // BR-ACQ-004 holds in the service; the database guarantees an active source has a mapping at all.
    check("capture_sources_active_mapped", sql`${t.status} in ('DRAFT', 'ARCHIVED') or ${t.currentMappingVersion} is not null`),
    check("capture_sources_archived_at", sql`(${t.status} = 'ARCHIVED') = (${t.archivedAt} is not null)`),
    check("capture_sources_version", sql`${t.version} >= 1`),
    // BR-ACQ-002: one live source per webhook connection, and per form of a provider connection.
    uniqueIndex("capture_sources_one_per_connection")
      .on(t.workspaceId, t.connectionId)
      .where(sql`${t.externalFormId} is null and ${t.status} <> 'ARCHIVED'`),
    uniqueIndex("capture_sources_one_per_form")
      .on(t.workspaceId, t.connectionId, t.externalFormId)
      .where(sql`${t.externalFormId} is not null and ${t.status} <> 'ARCHIVED'`),
    index("capture_sources_list").on(t.workspaceId, t.createdAt, t.id),
  ],
);

/** A mapping version: written once and never changed (BR-ACQ-003). */
export const captureFieldMappings = pgTable(
  "capture_field_mappings",
  {
    workspaceId: uuid("workspace_id").notNull(),
    sourceId: uuid("source_id").notNull(),
    version: integer("version").notNull(),
    rules: jsonb("rules").notNull(),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "capture_field_mappings_pkey", columns: [t.workspaceId, t.sourceId, t.version] }),
    foreignKey({
      name: "capture_field_mappings_source_fk",
      columns: [t.workspaceId, t.sourceId],
      foreignColumns: [captureSources.workspaceId, captureSources.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "capture_field_mappings_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("capture_field_mappings_version", sql`${t.version} >= 1`),
    check("capture_field_mappings_rules", sql`jsonb_typeof(${t.rules}) = 'array' and octet_length(${t.rules}::text) <= 16384`),
  ],
);
