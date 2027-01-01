import { sql } from "drizzle-orm";
import { check, foreignKey, integer, jsonb, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Marketing-owned tables (MOD-MKT). Row-level security lives in the migration.
const instant = (name: string) => timestamp(name, { withTimezone: true });

/**
 * A saved group of contacts or leads (BR-MKT-001): the condition only. Who is in it is worked out each time, so it is
 * never stored here.
 */
export const segments = pgTable(
  "segments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    entity: text("entity").$type<"CONTACT" | "LEAD">().notNull(),
    /** A filter tree over the record's fields, checked again each time it is used. */
    filter: jsonb("filter").$type<Record<string, unknown>>().notNull(),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("segments_tenant_key").on(t.workspaceId, t.id),
    foreignKey({
      name: "segments_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("segments_name", sql`char_length(${t.name}) between 1 and 80 and ${t.name} !~ '^[[:space:]]|[[:space:]]$' and ${t.name} !~ '[[:cntrl:]]'`),
    check("segments_entity", sql`${t.entity} in ('CONTACT', 'LEAD')`),
    check("segments_filter", sql`jsonb_typeof(${t.filter}) = 'object'`),
    check("segments_version_positive", sql`${t.version} >= 1`),
  ],
);
