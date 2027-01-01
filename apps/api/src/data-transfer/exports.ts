import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { readExportLimits } from "@folio/config/env";
import { exportLimits, type CreateExportInput, type ExportEntity } from "@folio/contracts/data-transfer";
import { exportJobs, type ExportQuery } from "@folio/database/schema/data-transfer";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
import type { Response } from "express";
import { append } from "../audit/public.js";
import {
  BlobNotFound,
  BlobStore,
  Database,
  ExportParticipants,
  JobQueues,
  Jobs,
  Participants,
  Purges,
  RateLimiter,
  apiError,
  blobKey,
  failureCode,
  log,
  notFound,
  outbox,
  type BlobKey,
  type ExportActor,
  type ExportParticipant,
  type Transaction,
  Signals,
} from "../platform/public.js";
import { MemberDirectory, assertOpen, can, memberActor, resolveActor, workspaceSettings, type ActorContext, type Permission } from "../tenancy/public.js";
import { decodeCursor, encodeCursor, microseconds } from "./cursor.js";
import { exportLayout, isoInZone } from "./export-format.js";
import type { ExportJobView, ExportListResponse } from "./types.js";

export const EXPORT_JOB = "data-transfer.export";
export const exportReadyEvent = { type: "data-transfer.export-ready", version: 1 } as const;
/** A technical ceiling on one stored file, far above 100,000 rows of 50 columns; not a business limit. */
const MAX_FILE_BYTES = 256 * 1024 * 1024;

/** The exporting member left or lost `data.export` while the file was being written. */
class ExporterGone extends Error {}

type JobRow = typeof exportJobs.$inferSelect;
const fileNames: Record<ExportEntity, string> = { LEAD: "leads", CONTACT: "contacts", COMPANY: "companies", DEAL: "deals", TEAM_REPORT: "team-report" };
/** Any one of these reads the list; the team report's own columns each need theirs. */
const readPermissions: Record<ExportEntity, readonly Permission[]> = {
  LEAD: ["leads.read"],
  CONTACT: ["contacts.read"],
  COMPANY: ["companies.read"],
  DEAL: ["deals.read"],
  TEAM_REPORT: ["leads.read", "deals.read"],
};
/** The module that has the records of each kind. */
export const moduleOf = { LEAD: "leads", CONTACT: "contacts", COMPANY: "contacts", DEAL: "deals", TEAM_REPORT: "reports" } as const;

/** What `create` answers: the file itself for a small list, or the job that will store it. */
export type CreatedExport = { kind: "stream"; fileName: string; lines: AsyncIterable<string> } | { kind: "job"; job: ExportJobView };

/**
 * CSV exports of lists (Data transfer BR-DAT-011 to BR-DAT-014). Rows come from the list owner's own query as the
 * member, so an export never holds a record or field the member could not see on the list. Up to 5,000 rows stream in
 * the response; more are written by the worker to the Blob store and kept until they expire.
 */
@Injectable()
export class Exports implements OnModuleInit {
  private readonly limits = readExportLimits(process.env);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(RateLimiter) private readonly limiter: RateLimiter,
    @Inject(BlobStore) private readonly blobs: BlobStore,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(Purges) private readonly purges: Purges,
    @Inject(Signals) private readonly signals: Signals,
  ) {}

  onModuleInit() {
    this.jobs.handle({ name: EXPORT_JOB, run: (data) => this.run(data as { workspaceId: string; exportId: string }), cancel: (tx, data) => this.stop(tx, data as { workspaceId: string; exportId: string }) });
    this.purges.register({ name: "data-transfer.export-files", purgeExpired: (limit) => this.purgeFiles(limit) });
  }

  /**
   * Starts an export of the list `input` describes. Throws 402 or 404 when the list's module is closed, 400 `COLUMN_NOT_ALLOWED` for a field the member may not show,
   * the owner's 400 for a filter it refuses, 400 `EXPORT_TOO_LARGE` past the row limit, and 429 past the hourly limit.
   * Audited as `export.created` with the query, columns and row count, never the cells.
   */
  async create(actor: ActorContext, input: CreateExportInput, res: Response): Promise<CreatedExport> {
    const caller = await this.database.run({ workspaceId: actor.workspaceId }, (tx) => member(tx, actor));
    assertOpen(caller, moduleOf[input.entity]);
    if (!readPermissions[input.entity].some((permission) => can(caller, permission))) throw apiError(403, "FORBIDDEN", "You can't read this list.");
    const participant = this.participant(input.entity);
    const fields = await participant.fields(caller);
    const known = new Set(fields.map((field) => field.key));
    const refused = input.columns.filter((key) => !known.has(key));
    if (refused.length) {
      throw apiError(400, "COLUMN_NOT_ALLOWED", "Choose only fields you can see on this list.", { columns: `Not available: ${refused.join(", ")}.` });
    }
    const query = listQuery(input);
    const first = await participant.page(caller, { ...query }, input.columns, null);
    const total = first.total ?? first.rows.length;
    if (total > this.limits.maxRows) {
      throw apiError(400, "EXPORT_TOO_LARGE", `An export can hold at most ${this.limits.maxRows.toLocaleString("en")} rows. Narrow the filter.`, {
        filter: `This list has ${total.toLocaleString("en")} rows.`,
      });
    }
    await this.limiter.limit(res, {
      name: "data-export",
      key: `data-transfer:export:${caller.workspaceId}:${caller.membershipId}`,
      max: this.limits.perHour,
      windowSeconds: 3600,
      failClosed: false,
    });
    const stream = total <= exportLimits.streamRows;
    const { row, settings } = await this.database.run({ workspaceId: caller.workspaceId }, async (tx) => {
      const settings = await workspaceSettings(tx, caller.workspaceId);
      const id = randomUUID();
      const [row] = await tx
        .insert(exportJobs)
        .values({
          id,
          workspaceId: caller.workspaceId,
          entity: input.entity,
          query,
          columns: input.columns,
          status: stream ? "READY" : "RUNNING",
          rowCount: total,
          fileName: `${fileNames[input.entity]}-${isoInZone(new Date(), settings.timezone).slice(0, 10)}.csv`,
          blobKey: stream ? null : blobKey(caller.workspaceId, "export", id),
          createdByMembershipId: caller.membershipId,
          finishedAt: stream ? sql`statement_timestamp()` : null,
        })
        .returning();
      if (!row) throw new Error("The export was not recorded.");
      await append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, {
        action: "export.created",
        entityType: "export",
        entityId: row.id,
        changes: { entity: input.entity, query, columns: input.columns, rowCount: total, stored: !stream },
      });
      return { row, settings };
    });
    if (stream) {
      return { kind: "stream", fileName: row.fileName, lines: this.lines(caller, participant, row, settings, first) };
    }
    await this.schedule(row);
    return { kind: "job", job: view(row) };
  }

  /** The member's own exports, newest first. */
  async list(actor: ActorContext, query: { cursor?: string; limit?: number }): Promise<ExportListResponse> {
    const limit = query.limit ?? 25;
    const filter = "own";
    const position = query.cursor ? decodeCursor(query.cursor, actor.workspaceId, filter) : undefined;
    const rows = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const conditions: SQL[] = [eq(exportJobs.workspaceId, caller.workspaceId), eq(exportJobs.createdByMembershipId, caller.membershipId)];
      if (position) conditions.push(sql`(${exportJobs.createdAt}, ${exportJobs.id}) < (${position.at}::timestamptz, ${position.id}::uuid)`);
      return tx
        .select({ row: exportJobs, position: microseconds(exportJobs.createdAt), now: sql<string>`statement_timestamp()` })
        .from(exportJobs)
        .where(and(...conditions))
        .orderBy(desc(exportJobs.createdAt), desc(exportJobs.id))
        .limit(limit + 1);
    });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map(({ row, now }) => view(row, new Date(now))),
      nextCursor: rows.length > limit && last ? encodeCursor(actor.workspaceId, filter, { at: last.position, id: last.row.id }) : null,
    };
  }

  /**
   * A stored export's file, for its creator only (BR-DAT-014), audited as `export.downloaded`. Anyone else, a file not
   * ready, expired or missing: 404. The file is read after the unit of work ends.
   */
  async download(actor: ActorContext, exportId: string): Promise<{ fileName: string; body: Readable }> {
    const row = await this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      const caller = await member(tx, actor);
      const [row] = await tx
        .select()
        .from(exportJobs)
        .where(
          and(
            eq(exportJobs.workspaceId, caller.workspaceId),
            eq(exportJobs.id, exportId),
            eq(exportJobs.createdByMembershipId, caller.membershipId),
            eq(exportJobs.status, "READY"),
            sql`${exportJobs.blobKey} is not null and ${exportJobs.expiresAt} > statement_timestamp()`,
          ),
        );
      if (!row?.blobKey) throw notFound();
      await append(tx, { type: "MEMBER", workspaceId: caller.workspaceId, membershipId: caller.membershipId }, {
        action: "export.downloaded",
        entityType: "export",
        entityId: row.id,
        changes: { entity: row.entity, rowCount: row.rowCount },
      });
      return row;
    });
    try {
      return { fileName: row.fileName, body: await this.blobs.getStream(row.blobKey as BlobKey) };
    } catch (error) {
      if (error instanceof BlobNotFound) throw notFound();
      throw error;
    }
  }

  /** Queues the writing of a stored export; asking twice queues it once. */
  async schedule(row: Pick<JobRow, "id" | "workspaceId">) {
    await this.queues.schedule({ name: EXPORT_JOB, jobId: `export-${row.id}`, runAt: new Date(), data: { workspaceId: row.workspaceId, exportId: row.id } });
  }

  /**
   * The worker's part: writes the file as the exporting member, then marks it READY and emits `export-ready`. A member
   * who left or lost `data.export` fails it with `EXPORTER_INACTIVE`; any other failure with `INTERRUPTED`. No unit of
   * work is held while the file is written.
   */
  async run({ workspaceId, exportId }: { workspaceId: string; exportId: string }): Promise<void> {
    const loaded = await this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx.select().from(exportJobs).where(and(eq(exportJobs.workspaceId, workspaceId), eq(exportJobs.id, exportId)));
      if (row?.status !== "RUNNING" || !row.blobKey) return null;
      const actor = await memberActor(tx, row, row.createdByMembershipId);
      return { row, actor: actor && can(actor, "data.export") ? actor : null, settings: await workspaceSettings(tx, workspaceId) };
    });
    if (!loaded) return;
    const { row, actor, settings } = loaded;
    if (!actor) return this.fail(row, "EXPORTER_INACTIVE");
    const key = row.blobKey as BlobKey;
    let rows = 0;
    try {
      const participant = this.participant(row.entity);
      // BR-TEN-038: each page is read as the member is now, so a role change or a lost permission applies mid-file.
      const refresh = () => this.exporter(row);
      const lines = this.lines(actor, participant, row, settings, null, () => (rows += 1), refresh);
      const written = await this.blobs.put(key, Readable.from(lines), { contentType: "text/csv", maxBytes: MAX_FILE_BYTES });
      await this.database.run({ workspaceId }, async (tx) => {
        const [done] = await tx
          .update(exportJobs)
          .set({
            status: "READY",
            rowCount: rows,
            byteSize: written.bytes,
            finishedAt: sql`statement_timestamp()`,
            expiresAt: sql`statement_timestamp() + make_interval(days => ${this.limits.retentionDays})`,
          })
          .where(and(eq(exportJobs.workspaceId, workspaceId), eq(exportJobs.id, exportId), eq(exportJobs.status, "RUNNING")))
          .returning({ id: exportJobs.id });
        if (!done) return;
        this.signals.publish(workspaceId, [row.createdByMembershipId], { topic: "export", ids: [row.id] });
        await outbox.add(tx, {
          ...exportReadyEvent,
          payload: { exportId: row.id, createdByMembershipId: row.createdByMembershipId, rowCount: rows },
          actorMembershipId: row.createdByMembershipId,
        });
      });
    } catch (error) {
      log.error("Export stopped.", { errorCode: failureCode(error) });
      await this.blobs.delete(key).catch(() => {});
      await this.fail(row, error instanceof ExporterGone ? "EXPORTER_INACTIVE" : "INTERRUPTED");
    }
  }

  /** The exporting member as they are now, or `ExporterGone` when they left or lost `data.export`. */
  private async exporter(row: JobRow): Promise<ExportActor> {
    const actor = await this.database.run({ workspaceId: row.workspaceId }, (tx) => memberActor(tx, row, row.createdByMembershipId));
    if (!actor || !can(actor, "data.export")) throw new ExporterGone();
    return actor;
  }

  /** Its job was cancelled before it ran: the member sees that no file will come. */
  private stop(tx: Transaction, { workspaceId, exportId }: { workspaceId: string; exportId: string }) {
    return this.markFailed(tx, workspaceId, exportId, "INTERRUPTED");
  }

  private async fail(row: JobRow, code: "EXPORTER_INACTIVE" | "INTERRUPTED") {
    await this.database.run({ workspaceId: row.workspaceId }, (tx) => this.markFailed(tx, row.workspaceId, row.id, code));
  }

  private async markFailed(tx: Transaction, workspaceId: string, exportId: string, code: "EXPORTER_INACTIVE" | "INTERRUPTED") {
    const [failed] = await tx
      .update(exportJobs)
      .set({ status: "FAILED", failureCode: code, blobKey: null, finishedAt: sql`statement_timestamp()` })
      .where(and(eq(exportJobs.workspaceId, workspaceId), eq(exportJobs.id, exportId), eq(exportJobs.status, "RUNNING")))
      .returning({ createdBy: exportJobs.createdByMembershipId });
    if (failed) this.signals.publish(workspaceId, [failed.createdBy], { topic: "export", ids: [exportId] });
  }

  private participant(entity: ExportEntity): ExportParticipant {
    const found = this.participants.list(ExportParticipants).find((entry) => entry.impl.entity === entity);
    if (!found) throw new Error(`No export participant for ${entity}.`);
    return found.impl;
  }

  /** The file's lines, page by page through the owner, each page in a short unit of work of its own. */
  private async *lines(
    actor: ExportActor,
    participant: ExportParticipant,
    row: JobRow,
    settings: { timezone: string; currency: string },
    first: Awaited<ReturnType<ExportParticipant["page"]>> | null,
    counted: () => void = () => {},
    refresh?: () => Promise<ExportActor>,
  ): AsyncGenerator<string> {
    const fields = await participant.fields(actor);
    const layout = exportLayout(row.columns, { fields, timeZone: settings.timezone, currency: settings.currency });
    yield layout.headerLine();
    let page = first ?? (await participant.page(actor, { ...row.query }, row.columns, null));
    for (;;) {
      const ids = layout.memberIds(page.rows);
      const names = new Map([...(await this.members.describeMembers(actor, ids))].map(([id, summary]) => [id, summary.name]));
      let chunk = "";
      for (const values of page.rows) {
        chunk += layout.line(values, names, page.references);
        counted();
      }
      if (chunk) yield chunk;
      if (!page.nextCursor) return;
      if (refresh) actor = await refresh();
      page = await participant.page(actor, { ...row.query }, row.columns, page.nextCursor);
    }
  }

  /**
   * The daily purge (BR-DAT-012): stored files past their expiry become EXPIRED, and jobs left RUNNING for a day
   * become FAILED; their files are deleted first, outside any unit of work. Not audited.
   */
  private async purgeFiles(limit: number): Promise<number> {
    const due = await this.database.run({ systemJob: "purge-expired" }, (tx) =>
      tx
        .select({ id: exportJobs.id, workspaceId: exportJobs.workspaceId, status: exportJobs.status, blobKey: exportJobs.blobKey })
        .from(exportJobs)
        .where(
          sql`(${exportJobs.status} = 'READY' and ${exportJobs.blobKey} is not null and ${exportJobs.expiresAt} < now())
            or (${exportJobs.status} = 'RUNNING' and ${exportJobs.createdAt} < now() - interval '1 day')`,
        )
        .limit(limit),
    );
    for (const job of due) if (job.blobKey) await this.blobs.delete(job.blobKey as BlobKey);
    if (due.length === 0) return 0;
    await this.database.run({ systemJob: "purge-expired" }, async (tx) => {
      for (const job of due) {
        await tx
          .update(exportJobs)
          .set(job.status === "READY" ? { status: "EXPIRED", blobKey: null } : { status: "FAILED", failureCode: "INTERRUPTED", blobKey: null, finishedAt: sql`now()` })
          .where(and(eq(exportJobs.workspaceId, job.workspaceId), eq(exportJobs.id, job.id), eq(exportJobs.status, job.status)));
      }
    });
    return due.length;
  }
}

/** The list query as stored and replayed: only what the owner's query takes, without paging. */
function listQuery(input: CreateExportInput): ExportQuery {
  return {
    ...(input.filter !== undefined ? { filter: input.filter } : {}),
    ...(input.q !== undefined ? { q: input.q } : {}),
    ...(input.archived !== undefined ? { archived: input.archived } : {}),
    ...(input.sort !== undefined ? { sort: input.sort } : {}),
    ...(input.viewId !== undefined ? { viewId: input.viewId } : {}),
    ...(input.report !== undefined ? { report: input.report } : {}),
  };
}

async function member(tx: Transaction, actor: ActorContext): Promise<ActorContext> {
  const caller = await resolveActor(tx, actor);
  if (caller.membershipId !== actor.membershipId) throw notFound();
  return caller;
}

function view(row: JobRow, now: Date = new Date()): ExportJobView {
  return {
    id: row.id,
    entity: row.entity,
    status: row.status,
    rowCount: row.rowCount,
    fileName: row.fileName,
    columns: row.columns,
    byteSize: row.byteSize,
    failureCode: row.failureCode,
    downloadable: row.status === "READY" && row.blobKey !== null && row.expiresAt !== null && row.expiresAt > now,
    createdAt: row.createdAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
  };
}
