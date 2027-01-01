import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { companies, contacts } from "./customers.js";
import { deals } from "./sales.js";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Leads-owned table. Row-level security and the app-role grants live in the hand-written migration 0013_leads_rls.sql.
// The converted-record foreign keys are composite, so a lead can only point at records of its own workspace, and
// restrict deletes (BR-LEA-019). Foreign keys to Tenancy, Customers and Sales grant integrity, never access.
const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Trimmed, 1–max code points, no control characters. */
const textBounds = (column: unknown, max: number) =>
  sql`char_length(${column}) between 1 and ${sql.raw(String(max))} and ${column} !~ '^[[:space:]]|[[:space:]]$' and ${column} !~ '[[:cntrl:]]'`;

export const leadStatuses = ["NEW", "CONTACTED", "QUALIFIED", "CONVERTED", "DISQUALIFIED"] as const;
export const leadSources = [
  "WEBSITE",
  "REFERRAL",
  "PHONE",
  "EMAIL",
  "WALK_IN",
  "EVENT",
  "SOCIAL_MEDIA",
  "ADVERTISING",
  "PARTNER",
  "OTHER",
] as const;
const list = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

export const leads = pgTable(
  "leads",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    firstName: text("first_name"),
    lastName: text("last_name"),
    companyName: text("company_name"),
    email: text("email"),
    // BR-LEA-011 follows BR-CUS-014: compared lowercase; derived by the database, so it is set exactly with `email`.
    normalizedEmail: text("normalized_email").generatedAlwaysAs(sql`lower(email)`),
    phone: text("phone"),
    // A key of the workspace's LEAD_SOURCE option set (BR-CFG-014); the ten seeded keys are `leadSources`.
    source: text("source"),
    // BR-CFG-007: custom values keyed by field ID; Customization validates them.
    customValues: jsonb("custom_values").$type<Record<string, unknown>>().notNull().default({}),
    tagIds: uuid("tag_ids").array().notNull().default(sql`'{}'::uuid[]`),
    // The import that created the record (REQ-DAT-007); no foreign key, as the job is Data transfer's.
    importJobId: uuid("import_job_id"),
    status: text("status", { enum: leadStatuses }).notNull().default("NEW"),
    disqualificationReason: text("disqualification_reason"),
    ownerMembershipId: uuid("owner_membership_id"),
    convertedAt: instant("converted_at"),
    convertedContactId: uuid("converted_contact_id"),
    convertedCompanyId: uuid("converted_company_id"),
    convertedDealId: uuid("converted_deal_id"),
    archivedAt: instant("archived_at"),
    // BR-LEA-023: derived by the scoring job, never written by clients; all empty until the lead is first scored.
    // `scoredVersion` is the model's version, `scoredLeadVersion` the lead's own when it was scored.
    score: integer("score"),
    scoreBand: text("score_band"),
    scoreBreakdown: jsonb("score_breakdown").$type<ScoreReason[]>(),
    scoredVersion: integer("scored_version"),
    scoredLeadVersion: integer("scored_lead_version"),
    scoredAt: instant("scored_at"),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    check("leads_custom_values", sql`jsonb_typeof(${t.customValues}) = 'object' and octet_length(${t.customValues}::text) <= 131072`),
    index("leads_custom_values").using("gin", sql`${t.customValues} jsonb_path_ops`),
    // BR-CFG-009: at most 20 tags; Customization checks the IDs, as no foreign key reaches into an array.
    check("leads_tag_ids", sql`cardinality(${t.tagIds}) <= 20`),
    index("leads_tag_ids").using("gin", t.tagIds),
    index("leads_import_job").on(t.workspaceId, t.importJobId).where(sql`${t.importJobId} is not null`),
    unique("leads_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "leads_owner_fk",
      columns: [t.workspaceId, t.ownerMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "leads_converted_contact_fk",
      columns: [t.workspaceId, t.convertedContactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "leads_converted_company_fk",
      columns: [t.workspaceId, t.convertedCompanyId],
      foreignColumns: [companies.workspaceId, companies.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "leads_converted_deal_fk",
      columns: [t.workspaceId, t.convertedDealId],
      foreignColumns: [deals.workspaceId, deals.id],
    }).onDelete("restrict"),
    index("leads_status").on(t.workspaceId, t.status, t.createdAt, t.id),
    index("leads_owner").on(t.workspaceId, t.ownerMembershipId, t.createdAt, t.id),
    index("leads_email").on(t.workspaceId, t.normalizedEmail).where(sql`${t.normalizedEmail} is not null`),
    index("leads_phone").on(t.workspaceId, t.phone).where(sql`${t.phone} is not null`),
    index("leads_converted_contact").on(t.workspaceId, t.convertedContactId),
    index("leads_converted_company").on(t.workspaceId, t.convertedCompanyId),
    check("leads_first_name_bounds", textBounds(t.firstName, 200)),
    check("leads_last_name_bounds", textBounds(t.lastName, 200)),
    check("leads_company_name_bounds", textBounds(t.companyName, 200)),
    // BR-LEA-010: at least one identifying field.
    check(
      "leads_identified",
      sql`coalesce(${t.firstName}, ${t.lastName}, ${t.companyName}, ${t.email}, ${t.phone}) is not null`,
    ),
    check(
      "leads_email_form",
      sql`octet_length(${t.email}) <= 254 and ${t.email} ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'`,
    ),
    check("leads_phone_e164", sql`${t.phone} ~ '^\\+[1-9][0-9]{1,14}$'`),
    check("leads_source_key", sql`${t.source} ~ '^[A-Z0-9_]{1,40}$'`),
    check("leads_status", sql`${t.status} in (${list(leadStatuses)})`),
    // BR-LEA-014: free text, line breaks allowed, other control characters not; set exactly when Disqualified.
    check(
      "leads_reason_bounds",
      sql`char_length(${t.disqualificationReason}) between 1 and 500 and ${t.disqualificationReason} !~ '^[[:space:]]|[[:space:]]$' and ${t.disqualificationReason} !~ '[\\x01-\\x09\\x0b-\\x1f\\x7f]'`,
    ),
    check("leads_reason_when_disqualified", sql`(${t.status} = 'DISQUALIFIED') = (${t.disqualificationReason} is not null)`),
    // BR-LEA-019: the conversion result exists exactly when Converted.
    check(
      "leads_converted_when_converted",
      sql`(${t.status} = 'CONVERTED') = (${t.convertedAt} is not null) and (${t.status} = 'CONVERTED') = (${t.convertedContactId} is not null)`,
    ),
    check(
      "leads_converted_records_only_when_converted",
      sql`${t.status} = 'CONVERTED' or (${t.convertedCompanyId} is null and ${t.convertedDealId} is null)`,
    ),
    check("leads_version", sql`${t.version} >= 1`),
    index("leads_converted_deal").on(t.workspaceId, t.convertedDealId).where(sql`${t.convertedDealId} is not null`),
    index("leads_score").on(t.workspaceId, t.score.desc().nullsFirst(), t.id),
    // The leads that changed since they were scored; the scoring job empties it, so it stays small.
    index("leads_unscored").on(t.workspaceId, t.updatedAt).where(sql`${t.archivedAt} is null and ${t.scoredLeadVersion} is distinct from ${t.version}`),
    check("leads_score_bounds", sql`${t.score} between -1000 and 1000`),
    check(
      "leads_scored_together",
      sql`num_nonnulls(${t.score}, ${t.scoreBreakdown}, ${t.scoredVersion}, ${t.scoredLeadVersion}, ${t.scoredAt}) in (0, 5) and (${t.scoreBand} is null or ${t.score} is not null)`,
    ),
    check("leads_score_breakdown", sql`jsonb_typeof(${t.scoreBreakdown}) = 'array' and jsonb_array_length(${t.scoreBreakdown}) <= 50`),
  ],
);

/**
 * Every time a lead got an owner: at its creation and at each reassignment. The app role only adds and reads, so a
 * report can say whose lead it became, and when, after later moves.
 */
export const leadAssignments = pgTable(
  "lead_assignments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    leadId: uuid("lead_id").notNull(),
    ownerMembershipId: uuid("owner_membership_id").notNull(),
    assignedAt: instant("assigned_at").defaultNow().notNull(),
  },
  (t) => [
    foreignKey({
      name: "lead_assignments_lead_fk",
      columns: [t.workspaceId, t.leadId],
      foreignColumns: [leads.workspaceId, leads.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "lead_assignments_owner_fk",
      columns: [t.workspaceId, t.ownerMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    index("lead_assignments_owner").on(t.workspaceId, t.ownerMembershipId, t.assignedAt),
    index("lead_assignments_lead").on(t.workspaceId, t.leadId),
  ],
);

/** A rule that gave a lead points: its place in the model, from 0, with what it said then. */
export interface ScoreReason {
  rule: number;
  label: string;
  points: number;
}
export interface ScoringRuleRow {
  label: string;
  points: number;
  /** A filter tree, checked against the lead fields when it is saved and again whenever it is used. */
  condition: unknown;
}
export interface ScoringBandRow {
  name: string;
  minimum: number;
}
export const scoringModelStatuses = ["DRAFT", "ACTIVE", "SUPERSEDED"] as const;

/**
 * A version of the workspace's scoring model (BR-LEA-022). Its rules and bands never change: the app role may update
 * only the status and the progress of the rescoring that its activation started.
 */
export const scoringModels = pgTable(
  "scoring_models",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    version: integer("version").notNull(),
    rules: jsonb("rules").$type<ScoringRuleRow[]>().notNull(),
    bands: jsonb("bands").$type<ScoringBandRow[]>().notNull(),
    status: text("status", { enum: scoringModelStatuses }).notNull().default("DRAFT"),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    activatedAt: instant("activated_at"),
    // The rescoring of every active lead, in ID order: the last lead done, how many, and of how many at the start.
    rescoring: boolean("rescoring").notNull().default(false),
    rescoreCursor: uuid("rescore_cursor"),
    rescoredCount: integer("rescored_count").notNull().default(0),
    rescoreTotal: integer("rescore_total").notNull().default(0),
  },
  (t) => [
    unique("scoring_models_version_once").on(t.workspaceId, t.version),
    uniqueIndex("scoring_models_one_active").on(t.workspaceId).where(sql`${t.status} = 'ACTIVE'`),
    foreignKey({
      name: "scoring_models_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("scoring_models_version", sql`${t.version} >= 1`),
    check("scoring_models_status", sql`${t.status} in (${list(scoringModelStatuses)})`),
    check("scoring_models_activated", sql`${t.status} = 'DRAFT' or ${t.activatedAt} is not null`),
    check("scoring_models_rescoring", sql`not ${t.rescoring} or ${t.status} = 'ACTIVE'`),
    check("scoring_models_rules", sql`jsonb_typeof(${t.rules}) = 'array' and jsonb_array_length(${t.rules}) between 1 and 50 and octet_length(${t.rules}::text) <= 65536`),
    check("scoring_models_bands", sql`jsonb_typeof(${t.bands}) = 'array' and jsonb_array_length(${t.bands}) between 1 and 5`),
    check("scoring_models_progress", sql`${t.rescoredCount} >= 0 and ${t.rescoreTotal} >= 0`),
  ],
);
