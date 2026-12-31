import { createHash } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { importLimits, importNameKey, type ImportEntity, type ImportStatus, type ListImportRowsQuery, type SaveImportMappingInput } from "@folio/contracts/data-transfer";
import { importJobs, importRows, type ImportMapping } from "@folio/database/schema/data-transfer";
import { and, asc, desc, eq, gt, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import {
  Database,
  ImportParticipants,
  Participants,
  apiError,
  failureCode,
  idempotent,
  log,
  notFound,
  type ImportField,
  type ImportGroup,
  type Transaction,
  toCsv,
} from "../platform/public.js";
import { MemberDirectory, assertOpen, isActiveMember, isAdministrator, resolveActor, type ActorContext } from "../tenancy/public.js";
import { CsvProblem, parseCsv } from "./csv.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { moduleOf } from "./exports.js";
import { ImportRunner, mayImport } from "./process.js";
import type { ImportJobView, ImportListResponse, ImportMappingView, ImportRowListResponse, ImportSummary } from "./types.js";
import type { Upload } from "./upload.js";

type JobRow = typeof importJobs.$inferSelect;

const STAGE_BATCH = 500;
/** States in which the mapping may still change (BR-DAT-002); a validated job returns to `MAPPED`. */
const remappable: readonly ImportStatus[] = ["UPLOADED", "MAPPED", "VALIDATED"];
const cancellable: readonly ImportStatus[] = ["UPLOADED", "MAPPED", "VALIDATED"];

const fileInvalid = (problem: CsvProblem) => {
  const messages: Record<string, string> = {
    NOT_UTF8: "Save the file as CSV UTF-8 and upload it again.",
    TOO_LARGE: `The file is larger than ${importLimits.bytes / 1024 / 1024} MiB. Split it into smaller files.`,
    TOO_MANY_ROWS: `The file has more than ${importLimits.rows.toLocaleString("en")} rows. Split it into smaller files.`,
    TOO_MANY_COLUMNS: `The file has more than ${importLimits.columns} columns. Remove the columns you do not need.`,
    NO_HEADER: "The first row must name the columns.",
    NO_ROWS: "The file has a header but no rows to import.",
    MALFORMED_ROW: `Line ${problem.line ?? 1} cannot be read: check its quotes, its number of columns and that no cell exceeds ${importLimits.cellCharacters.toLocaleString("en")} characters.`,
  };
  return apiError(400, "FILE_INVALID", messages[problem.reason] ?? "The file cannot be read.", {
    reason: problem.reason,
    ...(problem.line ? { line: String(problem.line) } : {}),
  });
};
const versionConflict = () => apiError(409, "VERSION_CONFLICT", "This import changed since you loaded it. Reload and try again.");
const invalidTransition = () => apiError(409, "INVALID_TRANSITION", "This import can no longer be changed.");
const notImportable = () => apiError(403, "FORBIDDEN", "You do not have permission to create the records in this import.");
const ownerNotAllowed = (message: string) => apiError(400, "OWNER_NOT_ALLOWED", message, { defaultOwnerMembershipId: message });

/** Matches each column to the first field whose key, label or alias has the same normalized name; a field once. */
export function suggestMapping(headers: readonly string[], fields: readonly ImportField[]): ImportMapping {
  const names = new Map<string, string>();
  for (const field of fields) {
    for (const name of [field.key, field.label, ...field.aliases]) {
      const key = importNameKey(name);
      if (key && !names.has(key)) names.set(key, field.key);
    }
  }
  const taken = new Set<string>();
  const columns = headers.map((header, index) => {
    const field = names.get(importNameKey(header));
    if (!field || taken.has(field)) return { index, field: null };
    taken.add(field);
    return { index, field };
  });
  return { columns, defaultOwnerMembershipId: null, createMissingCompanies: false };
}

/**
 * Import jobs up to the mapping (BR-DAT-001 to BR-DAT-005): upload and staging, listing, reading, mapping and
 * cancelling. A job is seen by its creator, and by every Owner and Admin; the file's bytes are parsed in memory and
 * only its rows are kept.
 */
@Injectable()
export class Imports {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(ImportRunner) private readonly runner: ImportRunner,
  ) {}

  /**
   * `createImport`: parses the file, then stages its rows in one transaction with the job, once per Idempotency-Key.
   *
   * @throws 400 `FILE_INVALID` with the reason (and line) before anything is written.
   */
  async create(actor: ActorContext, key: string, upload: Upload): Promise<{ status: number; body: { data: ImportJobView } }> {
    if (!upload.bytes) throw fileInvalid(new CsvProblem("TOO_LARGE"));
    const bytes = upload.bytes;
    let parsed: ReturnType<typeof parseCsv>;
    try {
      parsed = parseCsv(bytes);
    } catch (error) {
      if (error instanceof CsvProblem) throw fileInvalid(error);
      throw error;
    }
    const digest = createHash("sha256").update(bytes).digest("hex");
    const stored = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      assertMayImport(caller, { entity: upload.entity, mapping: null });
      return idempotent(
        tx,
        {
          scope: { kind: "MEMBERSHIP", id: caller.membershipId, workspaceId: caller.workspaceId },
          operation: "createImport",
          key,
          input: { entity: upload.entity, fileName: upload.fileName, digest },
        },
        async () => {
          const [job] = await tx
            .insert(importJobs)
            .values({
              workspaceId: caller.workspaceId,
              entity: upload.entity,
              fileName: upload.fileName,
              headers: parsed.headers,
              rowCount: parsed.rows.length,
              createdByMembershipId: caller.membershipId,
            })
            .returning({ id: importJobs.id });
          if (!job) throw new Error("The import was not created.");
          for (let from = 0; from < parsed.rows.length; from += STAGE_BATCH) {
            await tx.insert(importRows).values(
              parsed.rows.slice(from, from + STAGE_BATCH).map((cells, offset) => ({
                workspaceId: caller.workspaceId,
                jobId: job.id,
                rowNo: from + offset + 1,
                cells,
              })),
            );
          }
          await audit(tx, caller, "import.uploaded", job.id, { fileName: upload.fileName, entity: upload.entity, rowCount: parsed.rows.length });
          // The key keeps the job's ID only: the rows' personal data stays in the job, which is purged on schedule.
          return { status: 201, body: { id: job.id } };
        },
      );
    });
    return { status: stored.status, body: { data: await this.get(actor, stored.body.id) } };
  }

  /** `listImports`: newest first; a Manager sees their own jobs, an Owner or Admin every job. */
  async list(actor: ActorContext, query: { cursor?: string; limit?: number }): Promise<ImportListResponse> {
    const limit = query.limit ?? 25;
    const filter = "all";
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter) : undefined;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const conditions: SQL[] = [eq(importJobs.workspaceId, caller.workspaceId)];
      if (!seesAll(caller)) conditions.push(eq(importJobs.createdByMembershipId, caller.membershipId));
      if (position) conditions.push(sql`(${importJobs.createdAt}, ${importJobs.id}) < (${position.at}::timestamptz, ${position.id}::uuid)`);
      return tx
        .select({ row: importJobs, position: microseconds(importJobs.createdAt) })
        .from(importJobs)
        .where(and(...conditions))
        .orderBy(desc(importJobs.createdAt), desc(importJobs.id))
        .limit(limit + 1);
    });
    const page = rows.slice(0, limit);
    const names = await this.members.describeMembers(actor, page.map(({ row }) => row.createdByMembershipId));
    const last = page.at(-1);
    return {
      data: page.map(({ row }) => summary(row, names.get(row.createdByMembershipId)?.name)),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { at: last.position, id: last.row.id }) : null,
    };
  }

  /** `getImport`: the job with its fields, sample rows and suggested mapping; 404 for anyone but its viewers. */
  async get(actor: ActorContext, jobId: string): Promise<ImportJobView> {
    const view = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const job = await visible(tx, caller, jobId);
      return this.view(tx, job);
    });
    const names = await this.members.describeMembers(actor, [view.createdBy.membershipId]);
    view.createdBy.name = names.get(view.createdBy.membershipId)?.name ?? view.createdBy.name;
    return view;
  }

  /**
   * `saveImportMapping` (BR-DAT-004, BR-DAT-005): the creator maps columns to the entity's importable fields. Every
   * required field and one field of every group must be mapped, each field at most once. A remapped `VALIDATED` job
   * returns to `MAPPED` and loses its verdicts.
   */
  async saveMapping(actor: ActorContext, jobId: string, input: SaveImportMappingInput): Promise<ImportJobView> {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const job = await this.editable(tx, caller, jobId, input.expectedVersion, remappable);
      const { fields, groups } = await this.describe(tx, caller.workspaceId, job.entity);
      const mapping = checkMapping(job, fields, groups, input);
      const owner = input.defaultOwnerMembershipId ?? null;
      if (owner !== null && owner !== caller.membershipId) {
        if (!seesAll(caller)) throw ownerNotAllowed("Only an Owner or Admin can choose another default owner.");
        if (!(await isActiveMember(tx, caller, owner))) throw ownerNotAllowed("Choose an active member of this workspace.");
      }
      if (mapping.createMissingCompanies && !seesAll(caller)) {
        throw apiError(403, "FORBIDDEN", "Only an Owner or Admin can create missing companies.", {
          createMissingCompanies: "Only an Owner or Admin can create missing companies.",
        });
      }
      if (job.status === "VALIDATED") {
        await tx
          .update(importRows)
          .set({ verdict: null, errorCode: null, errorField: null, warnings: sql`'{}'::text[]`, duplicateOfId: null })
          .where(and(eq(importRows.workspaceId, caller.workspaceId), eq(importRows.jobId, job.id)));
      }
      await tx
        .update(importJobs)
        .set({
          mapping: { ...mapping, defaultOwnerMembershipId: owner },
          status: "MAPPED",
          readyCount: 0,
          duplicateCount: 0,
          errorCount: 0,
          version: job.version + 1,
          updatedAt: sql`statement_timestamp()`,
        })
        .where(and(eq(importJobs.workspaceId, caller.workspaceId), eq(importJobs.id, job.id)));
    });
    return this.get(actor, jobId);
  }

  /** `cancelImport`: the creator, or an Owner or Admin, cancels a job not yet validating or committing. */
  async cancel(actor: ActorContext, jobId: string, expectedVersion: number): Promise<ImportJobView> {
    await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const job = await lockVisible(tx, caller, jobId);
      if (job.version !== expectedVersion) throw versionConflict();
      if (!cancellable.includes(job.status)) throw invalidTransition();
      await tx
        .update(importJobs)
        .set({ status: "CANCELLED", version: job.version + 1, updatedAt: sql`statement_timestamp()`, finishedAt: sql`statement_timestamp()` })
        .where(and(eq(importJobs.workspaceId, caller.workspaceId), eq(importJobs.id, job.id)));
      await audit(tx, caller, "import.cancelled", job.id, { entity: job.entity, status: job.status });
    });
    return this.get(actor, jobId);
  }

  /**
   * `validateImport` (BR-DAT-008): the creator starts the dry run of a `MAPPED` job; it runs in the worker. A job that
   * could not be queued is queued again by the recovery task.
   */
  async validate(actor: ActorContext, jobId: string, expectedVersion: number): Promise<ImportJobView> {
    return this.advance(actor, jobId, expectedVersion, ["MAPPED"], "VALIDATING");
  }

  /** `commitImport` (BR-DAT-009): the creator commits a `VALIDATED` job, or resumes a `FAILED` one. */
  async commit(actor: ActorContext, jobId: string, expectedVersion: number): Promise<ImportJobView> {
    return this.advance(actor, jobId, expectedVersion, ["VALIDATED", "FAILED"], "COMMITTING");
  }

  private async advance(actor: ActorContext, jobId: string, version: number, from: readonly ImportStatus[], to: "VALIDATING" | "COMMITTING") {
    const job = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const current = await this.editable(tx, caller, jobId, version, from);
      if (to === "COMMITTING" && current.status === "VALIDATED" && current.readyCount === 0) {
        throw apiError(409, "NOTHING_TO_IMPORT", "No row is ready to import. Fix the file and upload it again.");
      }
      const [next] = await tx
        .update(importJobs)
        .set({ status: to, failureCode: null, version: current.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(importJobs.workspaceId, caller.workspaceId), eq(importJobs.id, current.id)))
        .returning();
      if (!next) throw new Error("The import was not updated.");
      return next;
    });
    try {
      await this.runner.schedule(job);
    } catch (error) {
      // The job stays in its new state; recovery queues it again within minutes.
      log.error("Import step could not be queued.", { errorCode: failureCode(error) });
    }
    return this.get(actor, jobId);
  }

  /** `listImportRows`: staged rows in file order with their verdicts and results, cells until they are purged. */
  async rows(actor: ActorContext, jobId: string, query: ListImportRowsQuery): Promise<ImportRowListResponse> {
    const limit = query.limit ?? 50;
    const filter = `${jobId}|${query.verdict ?? ""}|${query.result ?? ""}`;
    const after = query.cursor ? rowCursor(query.cursor, actor.workspaceId, filter) : 0;
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const job = await visible(tx, caller, jobId);
      const conditions: SQL[] = [eq(importRows.workspaceId, job.workspaceId), eq(importRows.jobId, job.id), gt(importRows.rowNo, after)];
      if (query.verdict) conditions.push(eq(importRows.verdict, query.verdict));
      if (query.result) conditions.push(eq(importRows.result, query.result));
      const rows = await tx.select().from(importRows).where(and(...conditions)).orderBy(asc(importRows.rowNo)).limit(limit + 1);
      const page = rows.slice(0, limit);
      const labels = new Map((await this.describe(tx, job.workspaceId, job.entity)).fields.map((field) => [field.key, field.label]));
      const last = page.at(-1);
      return {
        data: page.map((row) => ({
          rowNo: row.rowNo,
          cells: row.cells,
          verdict: row.verdict,
          result: row.result,
          errorCode: row.errorCode,
          errorField: row.errorField,
          errorMessage: row.errorMessage,
          warnings: row.warnings,
          duplicateOfId: row.duplicateOfId,
          targetId: row.targetId,
          reason: row.verdict === "READY" && row.result !== "ERROR" && row.result !== "SKIPPED" ? null : row.verdict || row.result ? reasonOf(row, labels) : null,
        })),
        nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify({ w: actor.workspaceId, s: filter, r: last.rowNo })).toString("base64url") : null,
      };
    });
  }

  /**
   * `downloadImportIssues` (BR-DAT-010): every row not created, with its original cells and the reason, as CSV. 410
   * `CELLS_PURGED` once the cells are gone.
   */
  async issues(actor: ActorContext, jobId: string): Promise<{ fileName: string; body: string }> {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const job = await visible(tx, caller, jobId);
      if (job.cellsPurgedAt) throw apiError(410, "CELLS_PURGED", "The rows of this import were deleted 7 days after it ended.");
      const rows = await tx
        .select()
        .from(importRows)
        .where(
          and(
            eq(importRows.workspaceId, job.workspaceId),
            eq(importRows.jobId, job.id),
            or(and(isNull(importRows.result), inArray(importRows.verdict, ["DUPLICATE", "ERROR"])), inArray(importRows.result, ["SKIPPED", "ERROR"])),
          ),
        )
        .orderBy(asc(importRows.rowNo));
      const labels = new Map((await this.describe(tx, job.workspaceId, job.entity)).fields.map((field) => [field.key, field.label]));
      const body = toCsv([
        ["Row", ...job.headers, "Reason"],
        ...rows.map((row) => [String(row.rowNo), ...job.headers.map((_, index) => row.cells?.[index] ?? ""), reasonOf(row, labels)]),
      ]);
      const base = job.fileName.replace(/\.csv$/i, "");
      return { fileName: `${base}-issues.csv`, body };
    });
  }

  /** The job, locked, when the caller created it and it is at `version` in one of `states`. */
  private async editable(tx: Transaction, caller: ActorContext, jobId: string, version: number, states: readonly ImportStatus[]) {
    const job = await lockVisible(tx, caller, jobId);
    if (job.createdByMembershipId !== caller.membershipId) {
      throw apiError(403, "FORBIDDEN", "Only the member who uploaded this file can change its import.");
    }
    // The mapping counts when the import runs; saving a new one checks it on its own.
    assertMayImport(caller, { entity: job.entity, mapping: states === remappable ? null : job.mapping });
    if (job.version !== version) throw versionConflict();
    if (!states.includes(job.status)) throw invalidTransition();
    return job;
  }

  private async describe(tx: Transaction, workspaceId: string, entity: ImportEntity): Promise<{ fields: ImportField[]; groups: readonly ImportGroup[] }> {
    const registration = this.participants.list(ImportParticipants).find((entry) => entry.impl.entity === entity);
    if (!registration) throw new Error(`No import participant for ${entity}.`);
    return { fields: await registration.impl.fields(tx, workspaceId), groups: registration.impl.groups };
  }

  private async view(tx: Transaction, job: JobRow): Promise<ImportJobView> {
    const { fields, groups } = await this.describe(tx, job.workspaceId, job.entity);
    const samples = job.cellsPurgedAt
      ? []
      : await tx
          .select({ cells: importRows.cells })
          .from(importRows)
          .where(and(eq(importRows.workspaceId, job.workspaceId), eq(importRows.jobId, job.id)))
          .orderBy(asc(importRows.rowNo))
          .limit(importLimits.sampleRows);
    return {
      ...summary(job),
      headers: job.headers,
      sampleRows: samples.flatMap((sample) => (sample.cells ? [sample.cells] : [])),
      fields: fields.map(({ key, label, required }) => ({ key, label, required })),
      groups: groups.map((group) => ({ fields: [...group.fields], message: group.message })),
      suggestedMapping: mappingView(suggestMapping(job.headers, fields)),
      mapping: job.mapping ? mappingView(job.mapping) : null,
      cellsPurgedAt: job.cellsPurgedAt?.toISOString() ?? null,
      processedCount: await processed(tx, job),
    };
  }
}

/**
 * BR-DAT-004 on a requested mapping: columns that exist, each listed once; fields the entity offers, each taken once;
 * then every required field and one of every group mapped.
 *
 * @throws 400 `MAPPING_INVALID` or `MAPPING_INCOMPLETE` with per-field details.
 */
export function checkMapping(
  job: Pick<JobRow, "entity" | "headers">,
  fields: readonly ImportField[],
  groups: readonly ImportGroup[],
  input: Pick<SaveImportMappingInput, "columns" | "createMissingCompanies">,
): Omit<ImportMapping, "defaultOwnerMembershipId"> {
  const known = new Map(fields.map((field) => [field.key, field]));
  const seenColumns = new Set<number>();
  const seenFields = new Set<string>();
  const problems: Record<string, string> = {};
  for (const column of input.columns) {
    if (column.index >= job.headers.length) problems[`columns.${column.index}`] = "This column is not in the file.";
    else if (seenColumns.has(column.index)) problems[`columns.${column.index}`] = "Map each column once.";
    seenColumns.add(column.index);
    if (column.field === null) continue;
    if (!known.has(column.field)) problems[`columns.${column.index}`] = "Choose a field this import offers.";
    else if (seenFields.has(column.field)) problems[`columns.${column.index}`] = `${known.get(column.field)?.label} is already mapped to another column.`;
    seenFields.add(column.field);
  }
  if (input.createMissingCompanies && job.entity !== "CONTACT") problems.createMissingCompanies = "Only a contact import can create companies.";
  if (Object.keys(problems).length > 0) throw apiError(400, "MAPPING_INVALID", "Check the mapping and try again.", problems);
  const missing: Record<string, string> = {};
  for (const field of fields) if (field.required && !seenFields.has(field.key)) missing[field.key] = `Map a column to ${field.label}.`;
  for (const group of groups) {
    if (!group.fields.some((field) => seenFields.has(field))) missing[group.fields.join("|")] = group.message;
  }
  if (Object.keys(missing).length > 0) throw apiError(400, "MAPPING_INCOMPLETE", "Map the required fields before you continue.", missing);
  const columns = [...input.columns].sort((a, b) => a.index - b.index).map(({ index, field }) => ({ index, field }));
  return { columns, createMissingCompanies: input.createMissingCompanies ?? false };
}

/** Rows done in the job's current step: verdicts while validating, results while committing (the job's progress). */
async function processed(tx: Transaction, job: JobRow) {
  if (job.status !== "VALIDATING" && job.status !== "COMMITTING") return 0;
  const done = job.status === "VALIDATING" ? sql`${importRows.verdict} is not null` : sql`${importRows.result} is not null`;
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(importRows)
    .where(and(eq(importRows.workspaceId, job.workspaceId), eq(importRows.jobId, job.id), done));
  return row?.count ?? 0;
}

const codeReasons: Record<string, string> = {
  DUPLICATE: "Already in Folio",
  OWNER_NOT_ALLOWED: "The owner is not an active member you can assign",
  EMAIL_IN_USE: "Another active contact already uses this email address.",
  CELLS_PURGED: "The row's cells were deleted.",
};

/** The sentence a row not created shows in the issues file and on the review step. */
function reasonOf(row: typeof importRows.$inferSelect, labels: ReadonlyMap<string, string>) {
  const field = row.errorField ? (labels.get(row.errorField) ?? row.errorField) : null;
  if (row.errorMessage) return field ? `${field}: ${row.errorMessage}` : row.errorMessage;
  const reason = codeReasons[row.errorCode ?? ""] ?? "This row could not be imported.";
  return row.errorCode === "DUPLICATE" && field ? `${reason} (same ${field.toLowerCase()}).` : reason;
}

/** The position after the last row of a page, bound to the workspace and the list's filter. */
function rowCursor(value: string, workspaceId: string, filter: string): number {
  const invalidCursor = () => apiError(400, "INVALID_INPUT", "Invalid cursor.", { cursor: "Start again from the first page." });
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
  } catch {
    throw invalidCursor();
  }
  const cursor = parsed as { w?: unknown; s?: unknown; r?: unknown } | null;
  if (!cursor || cursor.w !== workspaceId || cursor.s !== filter || typeof cursor.r !== "number" || !Number.isInteger(cursor.r) || cursor.r < 1 || cursor.r > 10000) {
    throw invalidCursor();
  }
  return cursor.r;
}

/** Throws 402 or 404 when the module of the records is closed (BR-OPS-029), and 403 when the member may not create them. */
function assertMayImport(caller: ActorContext, job: Pick<JobRow, "entity" | "mapping">) {
  assertOpen(caller, moduleOf[job.entity]);
  if (!mayImport(caller, job)) throw notImportable();
}

function seesAll(caller: ActorContext) {
  return isAdministrator(caller);
}

async function member(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
  const caller = await resolveActor(tx, actor);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  return caller;
}

function whereVisible(caller: ActorContext, jobId: string) {
  const conditions: SQL[] = [eq(importJobs.workspaceId, caller.workspaceId), eq(importJobs.id, jobId)];
  if (!seesAll(caller)) conditions.push(eq(importJobs.createdByMembershipId, caller.membershipId));
  return and(...conditions);
}

async function visible(tx: Transaction, caller: ActorContext, jobId: string): Promise<JobRow> {
  const [job] = await tx.select().from(importJobs).where(whereVisible(caller, jobId));
  if (!job) throw notFound();
  return job;
}

async function lockVisible(tx: Transaction, caller: ActorContext, jobId: string): Promise<JobRow> {
  const [job] = await tx.select().from(importJobs).where(whereVisible(caller, jobId)).for("update");
  if (!job) throw notFound();
  return job;
}

function mappingView(mapping: ImportMapping): ImportMappingView {
  return {
    columns: mapping.columns.map(({ index, field }) => ({ index, field })),
    defaultOwnerMembershipId: mapping.defaultOwnerMembershipId,
    createMissingCompanies: mapping.createMissingCompanies,
  };
}

function summary(row: JobRow, creatorName = "Unknown member"): ImportSummary {
  return {
    id: row.id,
    entity: row.entity,
    fileName: row.fileName,
    status: row.status,
    rowCount: row.rowCount,
    readyCount: row.readyCount,
    duplicateCount: row.duplicateCount,
    errorCount: row.errorCount,
    createdCount: row.createdCount,
    failureCode: row.failureCode,
    createdBy: { membershipId: row.createdByMembershipId, name: creatorName },
    version: row.version,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
  };
}

async function audit(tx: Transaction, caller: ActorContext, action: string, jobId: string, changes: Record<string, unknown>) {
  await append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, {
    action,
    entityType: "import",
    entityId: jobId,
    changes,
  });
}
