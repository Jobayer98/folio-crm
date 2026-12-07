import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { workspaces } from "./tenancy.js";

// Sales-owned tables (Sales specification §F). M05-C01 adds pipelines and stages; deals, deal contacts and deal history
// arrive in M05-C02. Row-level security, the app-role grants (no DELETE, BR-SAL-026), the fixed-category trigger
// (BR-SAL-010) and the deferrable position exclusion live in the hand-written migration 0015_sales_rls.sql.
const instant = (name: string) => timestamp(name, { withTimezone: true });

/** Trimmed, 1–max code points, no control characters (validation standards). */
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
    // The deals foreign key (M05-C02) names the pipeline too, so a deal's stage always belongs to its pipeline
    // (BR-SAL-002).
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
