import { sql } from "drizzle-orm";
import { boolean, check, foreignKey, index, integer, jsonb, pgTable, primaryKey, smallint, text, timestamp, unique, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { teams, workspaceMemberships, workspaces } from "./tenancy.js";

// Customization-owned tables (Customization §F). Row-level security and the seed of existing workspaces live in the
// hand-written parts of 0041_option_sets.sql and 0042_custom_fields.sql.
const instant = (name: string) => timestamp(name, { withTimezone: true });
const list = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

export const optionSetKinds = ["SYSTEM", "FIELD"] as const;
export const optionSetPurposes = ["LEAD_SOURCE", "LIFECYCLE_STAGE", "TICKET_CATEGORY"] as const;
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

export const customFieldEntities = ["LEAD", "CONTACT", "COMPANY", "DEAL"] as const;
export const customFieldTypes = ["TEXT", "LONG_TEXT", "NUMBER", "MONEY", "DATE", "BOOLEAN", "SELECT", "MULTI_SELECT", "URL", "EMAIL", "PHONE"] as const;
/** BR-CFG-003: field keys, as records' `custom_values` and filter descriptors (`custom.<key>`) name them. */
export const fieldKeyPattern = "^[a-z][a-z0-9_]{0,39}$";

/** A workspace's own field on one entity (BR-CFG-003, BR-CFG-004). Key, type and scale never change. */
export const customFieldDefinitions = pgTable(
  "custom_field_definitions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    entity: text("entity", { enum: customFieldEntities }).notNull(),
    key: text("key").notNull(),
    label: text("label").notNull(),
    helpText: text("help_text"),
    type: text("type", { enum: customFieldTypes }).notNull(),
    numberScale: smallint("number_scale"),
    optionSetId: uuid("option_set_id"),
    required: boolean("required").notNull().default(false),
    position: integer("position").notNull(),
    archivedAt: instant("archived_at"),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    unique("custom_field_definitions_tenant_key").on(t.workspaceId, t.id),
    unique("custom_field_definitions_key").on(t.workspaceId, t.entity, t.key),
    unique("custom_field_definitions_option_set").on(t.workspaceId, t.optionSetId),
    uniqueIndex("custom_field_definitions_active_label")
      .on(t.workspaceId, t.entity, sql`lower(${t.label})`)
      .where(sql`${t.archivedAt} is null`),
    foreignKey({
      name: "custom_field_definitions_option_set_fk",
      columns: [t.workspaceId, t.optionSetId],
      foreignColumns: [optionSets.workspaceId, optionSets.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "custom_field_definitions_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("custom_field_definitions_entity", sql`${t.entity} in (${list(customFieldEntities)})`),
    check("custom_field_definitions_type", sql`${t.type} in (${list(customFieldTypes)})`),
    check("custom_field_definitions_key_shape", sql`${t.key} ~ '${sql.raw(fieldKeyPattern)}'`),
    check(
      "custom_field_definitions_label",
      sql`char_length(${t.label}) between 1 and 60 and ${t.label} !~ '^[[:space:]]|[[:space:]]$' and ${t.label} !~ '[[:cntrl:]]'`,
    ),
    check("custom_field_definitions_help_text", sql`char_length(${t.helpText}) between 1 and 200`),
    check(
      "custom_field_definitions_number_scale",
      sql`(${t.type} = 'NUMBER') = (${t.numberScale} is not null) and (${t.numberScale} is null or ${t.numberScale} between 0 and 6)`,
    ),
    check("custom_field_definitions_options", sql`(${t.type} in ('SELECT', 'MULTI_SELECT')) = (${t.optionSetId} is not null)`),
    check("custom_field_definitions_position", sql`${t.position} >= 0`),
    check("custom_field_definitions_version", sql`${t.version} >= 1`),
  ],
);

/** BR-CFG-009: the tag colours, each a design-system tag token. */
export const tagColors = ["GRAY", "BLUE", "TEAL", "GREEN", "AMBER", "RED", "PURPLE", "PINK"] as const;

/** A free label for grouping records (BR-CFG-009). Archived, never deleted; records keep archived tags. */
export const tags = pgTable(
  "tags",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    color: text("color", { enum: tagColors }).notNull(),
    archivedAt: instant("archived_at"),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    unique("tags_tenant_key").on(t.workspaceId, t.id),
    uniqueIndex("tags_active_name").on(t.workspaceId, sql`lower(${t.name})`).where(sql`${t.archivedAt} is null`),
    foreignKey({
      name: "tags_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("tags_name", sql`char_length(${t.name}) between 1 and 40 and ${t.name} !~ '^[[:space:]]|[[:space:]]$' and ${t.name} !~ '[[:cntrl:]]'`),
    check("tags_color", sql`${t.color} in (${list(tagColors)})`),
    check("tags_version", sql`${t.version} >= 1`),
  ],
);

export const viewVisibilities = ["PRIVATE", "TEAM", "WORKSPACE"] as const;

/**
 * A saved list view (BR-CFG-010): a filter tree, columns and one sort, stored as data and checked again whenever it is
 * used. A team view goes with its team.
 */
export const savedViews = pgTable(
  "saved_views",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    entity: text("entity", { enum: customFieldEntities }).notNull(),
    name: text("name").notNull(),
    filter: jsonb("filter"),
    columns: jsonb("columns").$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    sort: jsonb("sort").$type<{ field: string; direction: "asc" | "desc" } | null>(),
    visibility: text("visibility", { enum: viewVisibilities }).notNull(),
    teamId: uuid("team_id"),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    unique("saved_views_tenant_key").on(t.workspaceId, t.id),
    uniqueIndex("saved_views_name").on(t.workspaceId, t.createdByMembershipId, t.entity, sql`lower(${t.name})`),
    index("saved_views_entity").on(t.workspaceId, t.entity),
    foreignKey({
      name: "saved_views_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "saved_views_team_fk",
      columns: [t.workspaceId, t.teamId],
      foreignColumns: [teams.workspaceId, teams.id],
    }).onDelete("cascade"),
    check("saved_views_name", sql`char_length(${t.name}) between 1 and 60 and ${t.name} !~ '^[[:space:]]|[[:space:]]$' and ${t.name} !~ '[[:cntrl:]]'`),
    check("saved_views_entity", sql`${t.entity} in (${list(customFieldEntities)})`),
    check("saved_views_visibility", sql`${t.visibility} in (${list(viewVisibilities)})`),
    check("saved_views_team", sql`(${t.visibility} = 'TEAM') = (${t.teamId} is not null)`),
    check("saved_views_filter", sql`${t.filter} is null or (jsonb_typeof(${t.filter}) = 'object' and octet_length(${t.filter}::text) <= 16384)`),
    check("saved_views_columns", sql`jsonb_typeof(${t.columns}) = 'array' and jsonb_array_length(${t.columns}) <= 20`),
    check("saved_views_sort", sql`${t.sort} is null or jsonb_typeof(${t.sort}) = 'object'`),
    check("saved_views_version", sql`${t.version} >= 1`),
  ],
);

/** Each member's default view per entity (BR-CFG-012); it goes when the view is deleted. */
export const memberViewDefaults = pgTable(
  "member_view_defaults",
  {
    workspaceId: uuid("workspace_id").notNull(),
    membershipId: uuid("membership_id").notNull(),
    entity: text("entity", { enum: customFieldEntities }).notNull(),
    savedViewId: uuid("saved_view_id").notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    primaryKey({ name: "member_view_defaults_pk", columns: [t.workspaceId, t.membershipId, t.entity] }),
    foreignKey({
      name: "member_view_defaults_membership_fk",
      columns: [t.workspaceId, t.membershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "member_view_defaults_view_fk",
      columns: [t.workspaceId, t.savedViewId],
      foreignColumns: [savedViews.workspaceId, savedViews.id],
    }).onDelete("cascade"),
    index("member_view_defaults_view").on(t.workspaceId, t.savedViewId),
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
  // One neutral option, since a list is never empty: the categories themselves are the workspace's to name.
  TICKET_CATEGORY: [{ key: "GENERAL", label: "General" }],
};
