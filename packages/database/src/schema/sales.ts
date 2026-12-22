import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { companies, contacts } from "./customers.js";
import { workspaceMemberships, workspaces } from "./tenancy.js";

// Sales-owned tables: pipelines, stages, deals, deal contacts and the append-only deal history. Row-level security, the
// app-role grants (no DELETE on pipelines, stages and deals, BR-SAL-026; insert and read only on history, BR-SAL-025),
// the fixed-category trigger (BR-SAL-010), the history's refusing trigger and the deferrable position exclusion live in
// the hand-written migrations 0015 and 0017. Foreign keys to Tenancy and Customers grant integrity, never access.
const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Trimmed, 1–max code points, no control characters. */
const textBounds = (column: unknown, max: number) =>
  sql`char_length(${column}) between 1 and ${sql.raw(String(max))} and ${column} !~ '^[[:space:]]|[[:space:]]$' and ${column} !~ '[[:cntrl:]]'`;

export const stageCategories = ["OPEN", "WON", "LOST"] as const;

export const pipelines = pgTable(
  "pipelines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    archivedAt: instant("archived_at"),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("pipelines_tenant_key").on(t.workspaceId, t.id),
    // BR-SAL-011: unique (case-insensitive) among the workspace's active pipelines.
    uniqueIndex("pipelines_active_name")
      .on(t.workspaceId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    index("pipelines_created").on(t.workspaceId, t.createdAt, t.id),
    check("pipelines_name_bounds", textBounds(t.name, 100)),
    check("pipelines_version_positive", sql`${t.version} >= 1`),
  ],
);

export const pipelineStages = pgTable(
  "pipeline_stages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    pipelineId: uuid("pipeline_id").notNull(),
    name: text("name").notNull(),
    category: text("category", { enum: stageCategories }).notNull(),
    probability: smallint("probability").notNull(),
    position: integer("position").notNull(),
    archivedAt: instant("archived_at"),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    unique("pipeline_stages_tenant_key").on(t.workspaceId, t.id),
    // The deals foreign key names the pipeline too, so a deal's stage always belongs to its pipeline (BR-SAL-002).
    unique("pipeline_stages_pipeline_key").on(t.workspaceId, t.pipelineId, t.id),
    foreignKey({
      name: "pipeline_stages_pipeline_fk",
      columns: [t.workspaceId, t.pipelineId],
      foreignColumns: [pipelines.workspaceId, pipelines.id],
    }).onDelete("restrict"),
    // BR-SAL-011: unique (case-insensitive) among the pipeline's active stages.
    uniqueIndex("pipeline_stages_active_name")
      .on(t.workspaceId, t.pipelineId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} is null`),
    index("pipeline_stages_pipeline").on(t.workspaceId, t.pipelineId, t.position),
    check("pipeline_stages_name_bounds", textBounds(t.name, 100)),
    check("pipeline_stages_category", sql`${t.category} in ('OPEN', 'WON', 'LOST')`),
    // BR-SAL-004, BR-SAL-010: Won is 100 and Lost 0, both fixed; Open 0–100.
    check(
      "pipeline_stages_probability",
      sql`(${t.category} = 'WON' and ${t.probability} = 100) or (${t.category} = 'LOST' and ${t.probability} = 0) or (${t.category} = 'OPEN' and ${t.probability} between 0 and 100)`,
    ),
    check("pipeline_stages_position_positive", sql`${t.position} >= 1`),
  ],
);

export const dealHistoryKinds = ["CREATED", "AMOUNT_CHANGED", "STAGE_CHANGED", "WON", "LOST", "REOPENED"] as const;

/** BR-SAL-015: a non-negative amount with at most 2 decimals, up to 9999999999999999.99. */
const amountBounds = (column: unknown) => sql`${column} >= 0 and ${column} <= 9999999999999999.99`;

export const deals = pgTable(
  "deals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    pipelineId: uuid("pipeline_id").notNull(),
    stageId: uuid("stage_id").notNull(),
    title: text("title").notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    closingAmount: numeric("closing_amount", { precision: 18, scale: 2 }),
    companyId: uuid("company_id"),
    ownerMembershipId: uuid("owner_membership_id"),
    expectedCloseDate: date("expected_close_date"),
    closedAt: instant("closed_at"),
    lostReason: text("lost_reason"),
    // BR-CFG-007: custom values keyed by field ID; Customization validates them.
    customValues: jsonb("custom_values").$type<Record<string, unknown>>().notNull().default({}),
    tagIds: uuid("tag_ids").array().notNull().default(sql`'{}'::uuid[]`),
    sortOrder: bigint("sort_order", { mode: "number" }).notNull(),
    version: integer("version").notNull().default(1),
    archivedAt: instant("archived_at"),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (t) => [
    check("deals_custom_values", sql`jsonb_typeof(${t.customValues}) = 'object' and octet_length(${t.customValues}::text) <= 131072`),
    index("deals_custom_values").using("gin", sql`${t.customValues} jsonb_path_ops`),
    // BR-CFG-009: at most 20 tags; Customization checks the IDs, as no foreign key reaches into an array.
    check("deals_tag_ids", sql`cardinality(${t.tagIds}) <= 20`),
    index("deals_tag_ids").using("gin", t.tagIds),
    unique("deals_tenant_key").on(t.workspaceId, t.id),
    // BR-SAL-002: the stage belongs to the deal's pipeline, enforced by the key that names both.
    foreignKey({
      name: "deals_stage_fk",
      columns: [t.workspaceId, t.pipelineId, t.stageId],
      foreignColumns: [pipelineStages.workspaceId, pipelineStages.pipelineId, pipelineStages.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "deals_company_fk",
      columns: [t.workspaceId, t.companyId],
      foreignColumns: [companies.workspaceId, companies.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "deals_owner_fk",
      columns: [t.workspaceId, t.ownerMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    index("deals_board")
      .on(t.workspaceId, t.pipelineId, t.stageId, t.sortOrder, t.id)
      .where(sql`${t.archivedAt} is null`),
    index("deals_owner").on(t.workspaceId, t.ownerMembershipId, t.createdAt, t.id),
    index("deals_company").on(t.workspaceId, t.companyId),
    index("deals_closed").on(t.workspaceId, t.closedAt).where(sql`${t.closedAt} is not null`),
    check("deals_title_bounds", textBounds(t.title, 200)),
    check("deals_amount_bounds", amountBounds(t.amount)),
    check("deals_closing_amount_bounds", amountBounds(t.closingAmount)),
    check("deals_lost_reason_bounds", sql`char_length(${t.lostReason}) between 1 and 500`),
    check("deals_version_positive", sql`${t.version} >= 1`),
    // A closed deal has a close time and a closing amount, an open one neither; a loss reason only on a closed deal.
    // Whether the stage is Won or Lost is checked by the service, which locks the stage.
    check("deals_close_fields", sql`(${t.closedAt} is null) = (${t.closingAmount} is null)`),
    check("deals_lost_reason_closed", sql`${t.lostReason} is null or ${t.closedAt} is not null`),
  ],
);

export const dealContacts = pgTable(
  "deal_contacts",
  {
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    dealId: uuid("deal_id").notNull(),
    contactId: uuid("contact_id").notNull(),
    isPrimary: boolean("is_primary").notNull().default(false),
    relationshipLabel: text("relationship_label"),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (t) => [
    // BR-SAL-003: each contact at most once per deal, and at most one primary contact.
    primaryKey({ name: "deal_contacts_pkey", columns: [t.dealId, t.contactId] }),
    uniqueIndex("deal_contacts_one_primary").on(t.dealId).where(sql`${t.isPrimary}`),
    foreignKey({
      name: "deal_contacts_deal_fk",
      columns: [t.workspaceId, t.dealId],
      foreignColumns: [deals.workspaceId, deals.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "deal_contacts_contact_fk",
      columns: [t.workspaceId, t.contactId],
      foreignColumns: [contacts.workspaceId, contacts.id],
    }).onDelete("restrict"),
    index("deal_contacts_contact").on(t.workspaceId, t.contactId),
    check("deal_contacts_label_bounds", textBounds(t.relationshipLabel, 100)),
  ],
);

export const dealHistory = pgTable(
  "deal_history",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    dealId: uuid("deal_id").notNull(),
    sequence: integer("sequence").notNull(),
    kind: text("kind", { enum: dealHistoryKinds }).notNull(),
    pipelineId: uuid("pipeline_id").notNull(),
    fromStageId: uuid("from_stage_id"),
    toStageId: uuid("to_stage_id").notNull(),
    toCategory: text("to_category", { enum: stageCategories }).notNull(),
    toProbability: smallint("to_probability").notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    previousAmount: numeric("previous_amount", { precision: 18, scale: 2 }),
    closingAmount: numeric("closing_amount", { precision: 18, scale: 2 }),
    lostReason: text("lost_reason"),
    changedByMembershipId: uuid("changed_by_membership_id"),
    requestId: uuid("request_id"),
    changedAt: instant("changed_at").defaultNow().notNull(),
  },
  (t) => [
    unique("deal_history_sequence").on(t.dealId, t.sequence),
    foreignKey({
      name: "deal_history_deal_fk",
      columns: [t.workspaceId, t.dealId],
      foreignColumns: [deals.workspaceId, deals.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "deal_history_to_stage_fk",
      columns: [t.workspaceId, t.pipelineId, t.toStageId],
      foreignColumns: [pipelineStages.workspaceId, pipelineStages.pipelineId, pipelineStages.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "deal_history_from_stage_fk",
      columns: [t.workspaceId, t.pipelineId, t.fromStageId],
      foreignColumns: [pipelineStages.workspaceId, pipelineStages.pipelineId, pipelineStages.id],
    }).onDelete("restrict"),
    foreignKey({
      name: "deal_history_actor_fk",
      columns: [t.workspaceId, t.changedByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    index("deal_history_deal").on(t.workspaceId, t.dealId, t.sequence),
    check("deal_history_sequence_positive", sql`${t.sequence} >= 1`),
    check("deal_history_kind", sql`${t.kind} in ('CREATED', 'AMOUNT_CHANGED', 'STAGE_CHANGED', 'WON', 'LOST', 'REOPENED')`),
    check("deal_history_category", sql`${t.toCategory} in ('OPEN', 'WON', 'LOST')`),
    check("deal_history_probability", sql`${t.toProbability} between 0 and 100`),
    check("deal_history_amount_bounds", amountBounds(t.amount)),
    // Previous amount exactly for AMOUNT_CHANGED; closing amount exactly for WON and LOST; reason exactly for LOST.
    check("deal_history_previous_amount", sql`(${t.kind} = 'AMOUNT_CHANGED') = (${t.previousAmount} is not null)`),
    check("deal_history_closing_amount", sql`(${t.kind} in ('WON', 'LOST')) = (${t.closingAmount} is not null)`),
    check("deal_history_lost_reason", sql`(${t.kind} = 'LOST') = (${t.lostReason} is not null)`),
  ],
);
