import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, jsonb, pgTable, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Customers-owned tables. Row-level security and the app-role grants live in the hand-written migrations
// 0009_companies_rls.sql and 0011_contacts_rls.sql. Foreign keys to Tenancy grant integrity, never access.
const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Trimmed, 1–max code points, no control characters except where noted. */
const textBounds = (column: unknown, max: number) =>
  sql`char_length(${column}) between 1 and ${sql.raw(String(max))} and ${column} !~ '^[[:space:]]|[[:space:]]$' and ${column} !~ '[[:cntrl:]]'`;

export const companies = pgTable(
  "companies",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    domain: text("domain"),
    website: text("website"),
    industry: text("industry"),
    // A key of the workspace's LIFECYCLE_STAGE option set (BR-CFG-013), or none.
    lifecycleStage: text("lifecycle_stage"),
    // BR-CFG-007: custom values keyed by field ID; Customization validates them.
    customValues: jsonb("custom_values").$type<Record<string, unknown>>().notNull().default({}),
    tagIds: uuid("tag_ids").array().notNull().default(sql`'{}'::uuid[]`),
    // The import that created the record (REQ-DAT-007); no foreign key, as the job is Data transfer's.
    importJobId: uuid("import_job_id"),
    phone: text("phone"),
    address: text("address"),
    ownerMembershipId: uuid("owner_membership_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    check("companies_custom_values", sql`jsonb_typeof(${t.customValues}) = 'object' and octet_length(${t.customValues}::text) <= 131072`),
    index("companies_custom_values").using("gin", sql`${t.customValues} jsonb_path_ops`),
    // BR-CFG-009: at most 20 tags; Customization checks the IDs, as no foreign key reaches into an array.
    check("companies_tag_ids", sql`cardinality(${t.tagIds}) <= 20`),
    index("companies_tag_ids").using("gin", t.tagIds),
    index("companies_import_job").on(t.workspaceId, t.importJobId).where(sql`${t.importJobId} is not null`),
    unique("companies_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "companies_owner_fk",
      columns: [t.workspaceId, t.ownerMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    index("companies_owner").on(t.workspaceId, t.ownerMembershipId, t.createdAt, t.id),
    index("companies_domain").on(t.workspaceId, t.domain).where(sql`${t.domain} is not null`),
    check("companies_name_bounds", textBounds(t.name, 200)),
    // BR-CUS-012: lowercase LDH hostname with at least one dot, at most 253 characters; never a scheme or path.
    check(
      "companies_domain_hostname",
      sql`char_length(${t.domain}) <= 253 and ${t.domain} ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'`,
    ),
    // BR-CUS-012: absolute http or https URL, at most 2,048 characters, no whitespace or control characters.
    check(
      "companies_website_url",
      sql`char_length(${t.website}) <= 2048 and ${t.website} ~* '^https?://[^[:space:][:cntrl:]]+$'`,
    ),
    check("companies_industry_bounds", textBounds(t.industry, 100)),
    check("companies_lifecycle_stage_key", sql`${t.lifecycleStage} ~ '^[A-Z0-9_]{1,40}$'`),
    index("companies_lifecycle_stage").on(t.workspaceId, t.lifecycleStage),
    check("companies_phone_e164", sql`${t.phone} ~ '^\\+[1-9][0-9]{1,14}$'`),
    // Free text: line breaks allowed (BR-CUS-010), other control characters not.
    check(
      "companies_address_bounds",
      sql`char_length(${t.address}) between 1 and 500 and ${t.address} !~ '^[[:space:]]|[[:space:]]$' and ${t.address} !~ '[\\x01-\\x09\\x0b-\\x1f\\x7f]'`,
    ),
    check("companies_version", sql`${t.version} >= 1`),
  ],
);

export const contacts = pgTable(
  "contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    firstName: text("first_name"),
    lastName: text("last_name"),
    email: text("email"),
    // BR-CUS-014: compared and matched lowercase; derived by the database, so it is set exactly when `email` is.
    normalizedEmail: text("normalized_email").generatedAlwaysAs(sql`lower(email)`),
    phone: text("phone"),
    jobTitle: text("job_title"),
    lifecycleStage: text("lifecycle_stage"),
    // BR-CFG-007: custom values keyed by field ID; Customization validates them.
    customValues: jsonb("custom_values").$type<Record<string, unknown>>().notNull().default({}),
    tagIds: uuid("tag_ids").array().notNull().default(sql`'{}'::uuid[]`),
    // The import that created the record (REQ-DAT-007); no foreign key, as the job is Data transfer's.
    importJobId: uuid("import_job_id"),
    companyId: uuid("company_id"),
    ownerMembershipId: uuid("owner_membership_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    check("contacts_custom_values", sql`jsonb_typeof(${t.customValues}) = 'object' and octet_length(${t.customValues}::text) <= 131072`),
    index("contacts_custom_values").using("gin", sql`${t.customValues} jsonb_path_ops`),
    // BR-CFG-009: at most 20 tags; Customization checks the IDs, as no foreign key reaches into an array.
    check("contacts_tag_ids", sql`cardinality(${t.tagIds}) <= 20`),
    index("contacts_tag_ids").using("gin", t.tagIds),
    index("contacts_import_job").on(t.workspaceId, t.importJobId).where(sql`${t.importJobId} is not null`),
    unique("contacts_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "contacts_owner_fk",
      columns: [t.workspaceId, t.ownerMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    // A contact links only to a company of its own workspace; companies are never deleted while linked.
    foreignKey({
      name: "contacts_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [companies.workspaceId, companies.id],
    }).onDelete("restrict"),
    // BR-CUS-001: two active contacts never share a normalized email in a workspace; archived ones free it (BR-CUS-017).
    uniqueIndex("contacts_email_active")
      .on(t.workspaceId, t.normalizedEmail)
      .where(sql`${t.archivedAt} is null and ${t.normalizedEmail} is not null`),
    index("contacts_owner").on(t.workspaceId, t.ownerMembershipId, t.createdAt, t.id),
    index("contacts_company").on(t.workspaceId, t.companyId),
    index("contacts_phone").on(t.workspaceId, t.phone).where(sql`${t.phone} is not null`),
    check("contacts_first_name_bounds", textBounds(t.firstName, 200)),
    check("contacts_last_name_bounds", textBounds(t.lastName, 200)),
    // BR-CUS-011: at least one of first name and last name.
    check("contacts_name_present", sql`${t.firstName} is not null or ${t.lastName} is not null`),
    // Display form, trimmed, at most 254 bytes, one @ with text on both sides, no whitespace or control characters.
    check(
      "contacts_email_form",
      sql`octet_length(${t.email}) <= 254 and ${t.email} ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'`,
    ),
    check("contacts_phone_e164", sql`${t.phone} ~ '^\\+[1-9][0-9]{1,14}$'`),
    check("contacts_job_title_bounds", textBounds(t.jobTitle, 200)),
    check("contacts_lifecycle_stage_key", sql`${t.lifecycleStage} ~ '^[A-Z0-9_]{1,40}$'`),
    index("contacts_lifecycle_stage").on(t.workspaceId, t.lifecycleStage),
    check("contacts_version", sql`${t.version} >= 1`),
  ],
);
