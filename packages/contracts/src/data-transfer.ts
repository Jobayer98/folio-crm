import { z } from "zod";
import { teamReportQuery } from "./reports.js";

/** Records an import can create (Data transfer §F). */
export const importEntities = ["COMPANY", "CONTACT", "LEAD"] as const;
export type ImportEntity = (typeof importEntities)[number];

/** BR-DAT-002. */
export const importStatuses = ["UPLOADED", "MAPPED", "VALIDATING", "VALIDATED", "COMMITTING", "COMPLETED", "FAILED", "CANCELLED"] as const;
export type ImportStatus = (typeof importStatuses)[number];

/** File limits (BR-DAT-001). */
export const importLimits = { bytes: 5 * 1024 * 1024, rows: 10_000, columns: 100, cellCharacters: 10_000, sampleRows: 5 } as const;

/** Why a file was refused (BR-DAT-001); `NO_ROWS` is a header without any data row. */
export const fileProblems = ["NOT_UTF8", "TOO_LARGE", "TOO_MANY_ROWS", "TOO_MANY_COLUMNS", "NO_HEADER", "NO_ROWS", "MALFORMED_ROW"] as const;
export type FileProblem = (typeof fileProblems)[number];

const version = z.number().int().min(1).max(2147483647);
const fieldKey = z.string().min(1).max(100);

export const importEntityInput = z.enum(importEntities, "Choose companies, contacts or leads.");

export const listImportsQuery = z.strictObject({
  cursor: z.string().min(1).max(1024).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 100.")
    .transform(Number)
    .refine((value) => value <= 100, "Use a whole number from 1 to 100.")
    .optional(),
});
export type ListImportsQuery = z.infer<typeof listImportsQuery>;

/** BR-DAT-004: which field each column fills; a column left out, or with a null field, is ignored. */
export const saveImportMappingInput = z.strictObject({
  expectedVersion: version,
  columns: z
    .array(z.strictObject({ index: z.number().int().min(0).max(importLimits.columns - 1), field: fieldKey.nullable() }))
    .max(importLimits.columns),
  defaultOwnerMembershipId: z.string().uuid("Choose an active member.").nullable().optional(),
  createMissingCompanies: z.boolean().optional(),
});
export type SaveImportMappingInput = z.infer<typeof saveImportMappingInput>;

export const importVersionInput = z.strictObject({ expectedVersion: version });
export type ImportVersionInput = z.infer<typeof importVersionInput>;

/** Normalizes a header or field name for matching: case, accents, spaces and punctuation are ignored. */
export function importNameKey(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

export const importVerdicts = ["READY", "DUPLICATE", "ERROR"] as const;
export const importResults = ["CREATED", "SKIPPED", "ERROR"] as const;

export const listImportRowsQuery = z.strictObject({
  verdict: z.enum(importVerdicts).optional(),
  result: z.enum(importResults).optional(),
  cursor: z.string().min(1).max(1024).optional(),
  limit: z
    .string()
    .regex(/^[1-9][0-9]{0,2}$/, "Use a whole number from 1 to 200.")
    .transform(Number)
    .refine((value) => value <= 200, "Use a whole number from 1 to 200.")
    .optional(),
});
export type ListImportRowsQuery = z.infer<typeof listImportRowsQuery>;

/** What a member can export: the record lists (BR-DAT-011) and the team report. */
export const exportEntities = ["COMPANY", "CONTACT", "DEAL", "LEAD", "TEAM_REPORT"] as const;
export type ExportEntity = (typeof exportEntities)[number];
export const exportStatuses = ["RUNNING", "READY", "FAILED", "EXPIRED"] as const;
export type ExportStatus = (typeof exportStatuses)[number];

/** BR-DAT-011 and BR-DAT-012: columns per export, and the rows sent in the response instead of a stored file. */
export const exportLimits = { columns: 50, streamRows: 5_000 } as const;

/**
 * An export of a list as it is shown: its filter or saved view, text search, archived rule and sort, which the list's
 * owner checks as it checks its own query, and the columns in order. The team report takes `report`, its own period and
 * team, instead of a list's query.
 */
export const createExportInput = z.strictObject({
  entity: z.enum(exportEntities, "Choose leads, contacts, companies, deals or the team report."),
  columns: z
    .array(fieldKey)
    .min(1, "Choose at least one column.")
    .max(exportLimits.columns, `Choose at most ${exportLimits.columns} columns.`)
    .refine((keys) => new Set(keys).size === keys.length, "Choose each column once."),
  filter: z.unknown().optional(),
  q: z.string().max(200).optional(),
  archived: z.enum(["false", "true", "all"]).optional(),
  sort: z.array(z.strictObject({ field: fieldKey, direction: z.enum(["asc", "desc"]) })).max(2).optional(),
  viewId: z.string().uuid().optional(),
  report: teamReportQuery.optional(),
}).superRefine((input, ctx) => {
  const isReport = input.entity === "TEAM_REPORT";
  if (isReport && !input.report) ctx.addIssue({ code: "custom", message: "Choose a period.", path: ["report"] });
  if (!isReport && input.report) ctx.addIssue({ code: "custom", message: "Only the team report takes a period.", path: ["report"] });
  if (!isReport) return;
  for (const key of ["filter", "q", "archived", "sort", "viewId"] as const) {
    if (input[key] !== undefined) ctx.addIssue({ code: "custom", message: "The team report takes only a period and a team.", path: [key] });
  }
});
export type CreateExportInput = z.infer<typeof createExportInput>;

export const listExportsQuery = listImportsQuery;
export type ListExportsQuery = ListImportsQuery;
