import { sql } from "drizzle-orm";
import { check, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";
import { workspaceMemberships, workspaces } from "./tenancy.js";

const instant = (name: string) => timestamp(name, { withTimezone: true });
const list = (values: readonly string[]) => sql.raw(values.map((value) => `'${value}'`).join(", "));

export const importEntities = ["COMPANY", "CONTACT", "LEAD"] as const;
/** BR-DAT-002. */
export const importStatuses = ["UPLOADED", "MAPPED", "VALIDATING", "VALIDATED", "COMMITTING", "COMPLETED", "FAILED", "CANCELLED"] as const;
export const importVerdicts = ["READY", "DUPLICATE", "ERROR"] as const;
export const importResults = ["CREATED", "SKIPPED", "ERROR"] as const;

/** What a column fills: a field key the owner offers for import, or nothing. */
export interface ImportMapping {
  columns: Array<{ index: number; field: string | null }>;
  defaultOwnerMembershipId: string | null;
  createMissingCompanies: boolean;
}

/** An import of one CSV file (BR-DAT-001 to BR-DAT-010). The file's bytes are never stored; its rows are staged. */
export const importJobs = pgTable(
  "import_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    workspaceId: uuid("workspace_id")
      .notNull()
      .references(() => workspaces.id, { onDelete: "restrict" }),
    entity: text("entity", { enum: importEntities }).notNull(),
    fileName: text("file_name").notNull(),
    status: text("status", { enum: importStatuses }).notNull().default("UPLOADED"),
    headers: jsonb("headers").$type<string[]>().notNull(),
    mapping: jsonb("mapping").$type<ImportMapping>(),
    rowCount: integer("row_count").notNull(),
    readyCount: integer("ready_count").notNull().default(0),
    duplicateCount: integer("duplicate_count").notNull().default(0),
    errorCount: integer("error_count").notNull().default(0),
    createdCount: integer("created_count").notNull().default(0),
    failureCode: text("failure_code"),
    createdByMembershipId: uuid("created_by_membership_id").notNull(),
    version: integer("version").notNull().default(1),
    createdAt: instant("created_at").defaultNow().notNull(),
    updatedAt: instant("updated_at").defaultNow().notNull(),
    finishedAt: instant("finished_at"),
    cellsPurgedAt: instant("cells_purged_at"),
  },
  (t) => [
    unique("import_jobs_tenant_key").on(t.workspaceId, t.id),
    index("import_jobs_recent").on(t.workspaceId, t.createdAt),
    index("import_jobs_status").on(t.workspaceId, t.status),
    foreignKey({
      name: "import_jobs_created_by_fk",
      columns: [t.workspaceId, t.createdByMembershipId],
      foreignColumns: [workspaceMemberships.workspaceId, workspaceMemberships.id],
    }).onDelete("restrict"),
    check("import_jobs_entity", sql`${t.entity} in (${list(importEntities)})`),
    check("import_jobs_status", sql`${t.status} in (${list(importStatuses)})`),
    check("import_jobs_file_name", sql`char_length(${t.fileName}) between 1 and 255`),
    check("import_jobs_headers", sql`jsonb_typeof(${t.headers}) = 'array' and jsonb_array_length(${t.headers}) between 1 and 100`),
    check(
      "import_jobs_counts",
      sql`${t.rowCount} between 1 and 10000 and ${t.readyCount} >= 0 and ${t.duplicateCount} >= 0 and ${t.errorCount} >= 0 and ${t.createdCount} >= 0`,
    ),
    check("import_jobs_failure", sql`(${t.status} = 'FAILED') = (${t.failureCode} is not null)`),
    check("import_jobs_version", sql`${t.version} >= 1`),
  ],
);

/** One staged data row. `cells` is cleared seven days after the job ends; codes and record IDs stay (BR-DAT-010). */
export const importRows = pgTable(
  "import_rows",
  {
    workspaceId: uuid("workspace_id").notNull(),
    jobId: uuid("job_id").notNull(),
    rowNo: integer("row_no").notNull(),
    cells: jsonb("cells").$type<string[]>(),
    verdict: text("verdict", { enum: importVerdicts }),
    result: text("result", { enum: importResults }),
    errorCode: text("error_code"),
    errorField: text("error_field"),
    /** The owner's sentence for the error, which may quote the cell; cleared with the cells (BR-DAT-010). */
    errorMessage: text("error_message"),
    warnings: text("warnings").array().notNull().default(sql`'{}'::text[]`),
    // No foreign keys: the owner's record may be archived or erased later.
    duplicateOfId: uuid("duplicate_of_id"),
    targetId: uuid("target_id"),
  },
  (t) => [
    primaryKey({ name: "import_rows_pk", columns: [t.workspaceId, t.jobId, t.rowNo] }),
    foreignKey({
      name: "import_rows_job_fk",
      columns: [t.workspaceId, t.jobId],
      foreignColumns: [importJobs.workspaceId, importJobs.id],
    }).onDelete("cascade"),
    index("import_rows_verdict").on(t.workspaceId, t.jobId, t.verdict),
    check("import_rows_row_no", sql`${t.rowNo} between 1 and 10000`),
    check("import_rows_verdict", sql`${t.verdict} is null or ${t.verdict} in (${list(importVerdicts)})`),
    check("import_rows_result", sql`${t.result} is null or ${t.result} in (${list(importResults)})`),
    check("import_rows_cells", sql`${t.cells} is null or (jsonb_typeof(${t.cells}) = 'array' and jsonb_array_length(${t.cells}) <= 100)`),
    check("import_rows_error_message", sql`${t.errorMessage} is null or char_length(${t.errorMessage}) <= 500`),
  ],
);
