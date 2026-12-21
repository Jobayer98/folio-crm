import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { integrationConnections } from "./integrations.js";
import { leadSources, leads } from "./leads.js";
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

export const submissionOutcomes = ["CREATED", "REJECTED"] as const;
export const ownerApplied = ["DEFAULT_OWNER", "UNASSIGNED", "UNASSIGNED_INACTIVE_OWNER"] as const;
/** Acquisition §11's closed list; `@folio/contracts/acquisition` holds the same codes for the API. */
export const submissionRejectionCodes = [
  "PATH_NOT_SCALAR",
  "LAST_NAME_MISSING",
  "EMAIL_OR_PHONE_MISSING",
  "EMAIL_INVALID",
  "PHONE_INVALID",
  "FIELD_TOO_LONG",
  "SOURCE_NOT_CONFIGURED",
  "SOURCE_NOT_ACTIVE",
  "PAYLOAD_NOT_JSON",
] as const;

/**
 * One delivered submission and what became of it (Acquisition §F): the lead it created, or the reason it was
 * rejected. Never the submitted values (BR-ACQ-010). Written once.
 */
export const leadSubmissions = pgTable(
  "lead_submissions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id").notNull(),
    sourceId: uuid("source_id").notNull(),
    // The inbound ledger row; no foreign key, because ledger rows are purged after their retention.
    deliveryId: uuid("delivery_id").notNull(),
    externalSubmissionId: text("external_submission_id").notNull(),
    submittedAt: instant("submitted_at"),
    receivedAt: instant("received_at").notNull(),
    mappingVersion: integer("mapping_version"),
    outcome: text("outcome", { enum: submissionOutcomes }).notNull(),
    leadId: uuid("lead_id"),
    rejectionCode: text("rejection_code", { enum: submissionRejectionCodes }),
    rejectionField: text("rejection_field"),
    ownerApplied: text("owner_applied", { enum: ownerApplied }).notNull(),
    duplicateLeadIds: uuid("duplicate_lead_ids").array().notNull().default(sql`'{}'::uuid[]`),
    duplicateContactIds: uuid("duplicate_contact_ids").array().notNull().default(sql`'{}'::uuid[]`),
    attribution: jsonb("attribution").notNull().default(sql`'{}'::jsonb`),
    isTest: boolean("is_test").notNull().default(false),
    consentTextRef: text("consent_text_ref"),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    unique("lead_submissions_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "lead_submissions_source_fk",
      columns: [t.workspaceId, t.sourceId],
      foreignColumns: [captureSources.workspaceId, captureSources.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "lead_submissions_lead_fk",
      columns: [t.workspaceId, t.leadId],
      foreignColumns: [leads.workspaceId, leads.id],
    }).onDelete("restrict"),
    // BR-ACQ-005: one submission, and so one lead at most, per source and external submission.
    unique("lead_submissions_once").on(t.workspaceId, t.sourceId, t.externalSubmissionId),
    check("lead_submissions_external_id", sql`char_length(${t.externalSubmissionId}) between 1 and 200`),
    check("lead_submissions_outcome", sql`${t.outcome} in (${list(submissionOutcomes)})`),
    check("lead_submissions_owner_applied", sql`${t.ownerApplied} in (${list(ownerApplied)})`),
    check("lead_submissions_rejection_code", sql`${t.rejectionCode} in (${list(submissionRejectionCodes)})`),
    check("lead_submissions_rejection_field", sql`${t.rejectionField} ~ '^[A-Za-z][A-Za-z.]{0,63}$'`),
    check(
      "lead_submissions_outcome_fields",
      sql`(${t.outcome} = 'CREATED' and ${t.leadId} is not null and ${t.rejectionCode} is null and ${t.rejectionField} is null)
        or (${t.outcome} = 'REJECTED' and ${t.leadId} is null and ${t.rejectionCode} is not null)`,
    ),
    check("lead_submissions_mapping_version", sql`${t.mappingVersion} >= 1`),
    check("lead_submissions_duplicates", sql`cardinality(${t.duplicateLeadIds}) <= 5 and cardinality(${t.duplicateContactIds}) <= 5`),
    check("lead_submissions_attribution", sql`jsonb_typeof(${t.attribution}) = 'object' and octet_length(${t.attribution}::text) <= 4096`),
    check("lead_submissions_consent", sql`char_length(${t.consentTextRef}) between 1 and 200`),
    index("lead_submissions_lead").on(t.workspaceId, t.leadId),
    index("lead_submissions_source").on(t.workspaceId, t.sourceId, t.receivedAt.desc(), t.id),
  ],
);
