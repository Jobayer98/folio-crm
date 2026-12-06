import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Customers-owned tables (Customers specification §F). Row-level security and the app-role grants live in the
// hand-written migration 0009_companies_rls.sql. Foreign keys to Tenancy grant integrity, never access (D14).
const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Trimmed, 1–max code points, no control characters except where noted (validation standards). */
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
    phone: text("phone"),
    address: text("address"),
    ownerMembershipId: uuid("owner_membership_id"),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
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
    check("companies_phone_e164", sql`${t.phone} ~ '^\\+[1-9][0-9]{1,14}$'`),
    // Free text: line breaks allowed (BR-CUS-010), other control characters not.
    check(
      "companies_address_bounds",
      sql`char_length(${t.address}) between 1 and 500 and ${t.address} !~ '^[[:space:]]|[[:space:]]$' and ${t.address} !~ '[\\x01-\\x09\\x0b-\\x1f\\x7f]'`,
    ),
    check("companies_version", sql`${t.version} >= 1`),
  ],
);
