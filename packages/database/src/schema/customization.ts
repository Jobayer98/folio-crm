import { sql } from "drizzle-orm";
import { check, foreignKey, integer, pgTable, primaryKey, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { workspaces } from "./tenancy.js";

// Customization-owned tables (Customization §F). Row-level security and the seed of existing workspaces live in the
// hand-written part of 0041_option_sets.sql.
const instant = (name: string) => timestamp(name, { withTimezone: true });
const list = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

export const optionSetKinds = ["SYSTEM", "FIELD"] as const;
export const optionSetPurposes = ["LEAD_SOURCE", "LIFECYCLE_STAGE"] as const;
/** BR-CFG-001: option keys. Also the shape of a lead source and a lifecycle stage on the owners' tables. */
export const optionKeyPattern = "^[A-Z0-9_]{1,40}$";

/** A pick list: one per system purpose, or one per select field (BR-CFG-001). */
export const optionSets = pgTable(
  "option_sets",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    kind: text("kind", { enum: optionSetKinds }).notNull(),
    purpose: text("purpose", { enum: optionSetPurposes }),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    unique("option_sets_tenant_key").on(t.workspaceId, t.id),
    uniqueIndex("option_sets_one_per_purpose").on(t.workspaceId, t.purpose).where(sql`${t.purpose} is not null`),
    check("option_sets_kind", sql`${t.kind} in (${list(optionSetKinds)})`),
    check("option_sets_purpose", sql`${t.purpose} in (${list(optionSetPurposes)})`),
    check("option_sets_purpose_kind", sql`(${t.kind} = 'SYSTEM') = (${t.purpose} is not null)`),
  ],
);

/** One choice of a set. The key never changes and is never reused; archiving hides it from new choices. */
export const optionSetOptions = pgTable(
  "option_set_options",
  {
    workspaceId: uuid("workspace_id").notNull(),
    optionSetId: uuid("option_set_id").notNull(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    position: integer("position").notNull(),
    archivedAt: instant("archived_at"),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "option_set_options_pkey", columns: [t.workspaceId, t.optionSetId, t.key] }),
    foreignKey({
      name: "option_set_options_set_fk",
      columns: [t.workspaceId, t.optionSetId],
      foreignColumns: [optionSets.workspaceId, optionSets.id],
    }).onDelete("restrict"),
    uniqueIndex("option_set_options_active_label")
      .on(t.workspaceId, t.optionSetId, sql`lower(${t.label})`)
      .where(sql`${t.archivedAt} is null`),
    check("option_set_options_key", sql`${t.key} ~ '${sql.raw(optionKeyPattern)}'`),
    check(
      "option_set_options_label",
      sql`char_length(${t.label}) between 1 and 60 and ${t.label} !~ '^[[:space:]]|[[:space:]]$' and ${t.label} !~ '[[:cntrl:]]'`,
    ),
    check("option_set_options_position", sql`${t.position} >= 0`),
    check("option_set_options_version", sql`${t.version} >= 1`),
  ],
);

/**
 * The options each workspace's system sets start with (BR-CFG-013, BR-CFG-014): the ten lead sources of BR-LEA-012 in
 * their order and wording, and three lifecycle stages. 0041_option_sets.sql seeds existing workspaces with the same.
 */
export const systemOptionSeeds: Record<(typeof optionSetPurposes)[number], readonly { key: string; label: string }[]> = {
  LEAD_SOURCE: [
    { key: "WEBSITE", label: "Website" },
    { key: "REFERRAL", label: "Referral" },
    { key: "PHONE", label: "Phone" },
    { key: "EMAIL", label: "Email" },
    { key: "WALK_IN", label: "Walk-in" },
    { key: "EVENT", label: "Event" },
    { key: "SOCIAL_MEDIA", label: "Social media" },
    { key: "ADVERTISING", label: "Advertising" },
    { key: "PARTNER", label: "Partner" },
    { key: "OTHER", label: "Other" },
  ],
  LIFECYCLE_STAGE: [
    { key: "PROSPECT", label: "Prospect" },
    { key: "CUSTOMER", label: "Customer" },
    { key: "FORMER_CUSTOMER", label: "Former customer" },
  ],
};
