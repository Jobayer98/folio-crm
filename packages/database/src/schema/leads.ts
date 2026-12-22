import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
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
  ],
);
