import { HttpException, Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { importJobs, importRows, type ImportMapping } from "@folio/database/schema/data-transfer";
import { and, asc, eq, gt, isNull, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import {
  Database,
  Entitlements,
  ImportParticipants,
  JobQueues,
  Jobs,
  Participants,
  Purges,
  RunLater,
  failureCode,
  log,
  outbox,
  type ImportActor,
  type ImportParticipant,
  type ImportPlacement,
  type Transaction,
  Signals,
  WorkRefused,
} from "../platform/public.js";
import { MemberDirectory, can, isAdministrator, memberActor, type ActorContext } from "../tenancy/public.js";
import { moduleOf } from "./exports.js";

export const IMPORT_JOB = "data-transfer.import";
export const importFinishedEvent = { type: "data-transfer.import-finished", version: 1 } as const;
/** Rows per unit of work (BR-DAT-009). */
export const BATCH = 200;
const RECOVERY = "data-transfer.import-recovery";

type JobRow = typeof importJobs.$inferSelect;

const creates = { COMPANY: "companies.create", CONTACT: "contacts.create", LEAD: "leads.create" } as const;

/** What an import needs of its member, now and at every batch: importing, creating such records, and what its mapping asks for. */
export function mayImport(actor: ActorContext, job: Pick<JobRow, "entity" | "mapping">): boolean {
  return can(actor, "data.import") && can(actor, creates[job.entity]) && (!job.mapping?.createMissingCompanies || isAdministrator(actor));
}
type StagedRow = { rowNo: number; cells: string[] | null };
type Verdict = {
  verdict: "READY" | "DUPLICATE" | "ERROR";
  errorCode: string | null;
  errorField: string | null;
  errorMessage: string | null;
  warnings: string[];
  duplicateOfId: string | null;
};

class DryRun extends Error {
  constructor(readonly placement: ImportPlacement) {
    super("dry run");
  }
}

/** Another import of the workspace has the import lock. Nothing was read or written. */
class NotYetItsTurn extends WorkRefused {}
/** How long an import that has not begun leaves its slot to others before it asks again. */
const TURN_SECONDS = 5;

/** PostgreSQL's code for a lock not granted within the connection's `lock_timeout`. */
const LOCK_TIMEOUT = "55P03";

/** The owner's refusal of a row as a code, a field and a sentence (fields as the mapping names them). */
export function refusal(error: unknown): { code: string; field: string | null; message: string } | null {
  if (!(error instanceof HttpException)) return null;
  const body = error.getResponse() as { error?: { code?: string; message?: string; details?: Record<string, string> } };
  const [key, detail] = Object.entries(body.error?.details ?? {})[0] ?? [];
  const field = key === undefined ? null : key.startsWith("customFields.") ? `custom.${key.slice(13)}` : key === "emailOrPhone" ? "email" : key;
  const message = Array.from(detail ?? body.error?.message ?? "This row could not be imported.").slice(0, 500).join("");
  const code = body.error?.code ?? "INVALID_INPUT";
  // The owner's assignment rules refuse an inactive member or one outside the importer's scope (BR-DAT-005).
  if (code === "INACTIVE_MEMBER" || (code === "FORBIDDEN" && field === null)) return { code: "OWNER_NOT_ALLOWED", field: "owner", message };
  return { code, field, message };
}

const clip = (text: string) => Array.from(text).slice(0, 500).join("");

/**
 * Runs imports in the worker (BR-DAT-003, BR-DAT-008, BR-DAT-009). A dry run places every row through its owner in a
 * savepoint that is always rolled back; a commit places each `READY` row for real and writes its result in the same
 * unit of work, so a restart resumes exactly. Batches of one workspace never run at the same time.
 */
@Injectable()
export class ImportRunner implements OnModuleInit {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(MemberDirectory) private readonly members: MemberDirectory,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(Purges) private readonly purges: Purges,
    @Inject(Signals) private readonly signals: Signals,
    @Inject(Entitlements) private readonly entitlements: Entitlements,
  ) {}

  /** Tells the importer's open pages that the job changed (BR-PLT-015: a hint; the page refetches the job). */
  private changed(job: JobRow) {
    this.signals.publish(job.workspaceId, [job.createdByMembershipId], { topic: "import", ids: [job.id] });
  }

  onModuleInit() {
    this.jobs.handle({ name: IMPORT_JOB, run: (data) => this.run(data as { workspaceId: string; jobId: string }), cancel: (tx, data) => this.stop(tx, data as { workspaceId: string; jobId: string }) });
    this.jobs.every({ name: RECOVERY, everySeconds: 300, run: () => this.recover() });
    this.purges.register({ name: "data-transfer.validated-jobs", purgeExpired: (limit) => this.sweepValidated(limit) });
    this.purges.register({ name: "data-transfer.staged-cells", after: ["data-transfer.validated-jobs"], purgeExpired: (limit) => this.purgeCells(limit) });
  }

  /** Queues the job's next step; asking twice for the same step queues it once. */
  async schedule(job: Pick<JobRow, "id" | "workspaceId" | "status" | "version">) {
    await this.queues.schedule({
      name: IMPORT_JOB,
      jobId: `import-${job.id}-${job.status}-${job.version}`,
      runAt: new Date(),
      data: { workspaceId: job.workspaceId, jobId: job.id },
      long: true,
    });
  }

  /**
   * The queued work: whatever step the job is in. A job in any other state is left alone. Throws `RunLater` while another
   * import of the workspace works, so that a waiting one holds neither a slot nor a connection.
   */
  async run({ workspaceId, jobId }: { workspaceId: string; jobId: string }): Promise<void> {
    const job = await this.load(workspaceId, jobId);
    if (job?.status === "VALIDATING") await this.validate(job);
    else if (job?.status === "COMMITTING") {
      try {
        await this.commit(job);
      } catch (error) {
        if (error instanceof RunLater) throw error;
        // BR-DAT-002: an infrastructure failure stops the commit as FAILED; committing again resumes it.
        log.error("Import commit stopped.", { errorCode: failureCode(error) });
        await this.fail(job, "INTERRUPTED");
      }
    }
  }

  /** Its job was cancelled before it ran. A check of the file ends; a commit stops and can be continued by its importer. */
  private async stop(tx: Transaction, { workspaceId, jobId }: { workspaceId: string; jobId: string }) {
    const [job] = await tx.select().from(importJobs).where(and(eq(importJobs.workspaceId, workspaceId), eq(importJobs.id, jobId)));
    // Both run in this transaction: a unit of work inside one joins it.
    if (job?.status === "VALIDATING") await this.cancelForInactive(job);
    else if (job?.status === "COMMITTING") await this.fail(job, "INTERRUPTED");
  }

  private load(workspaceId: string, jobId: string) {
    return this.database.run({ workspaceId }, async (tx) => (await tx.select().from(importJobs).where(and(eq(importJobs.workspaceId, workspaceId), eq(importJobs.id, jobId))))[0]);
  }

  private participant(job: JobRow): ImportParticipant {
    const found = this.participants.list(ImportParticipants).find((entry) => entry.impl.entity === job.entity);
    if (!found) throw new Error(`No import participant for ${job.entity}.`);
    return found.impl;
  }

  /** The Owner column's members, read once per run: lowercase email to membership. */
  private async owners(job: JobRow): Promise<Map<string, string>> {
    const column = job.mapping?.columns.find((entry) => entry.field === "owner");
    if (!column) return new Map();
    const emails = await this.database.run({ workspaceId: job.workspaceId }, async (tx) => {
      const rows = await tx
        .select({ email: sql<string | null>`${importRows.cells} ->> ${column.index}::int` })
        .from(importRows)
        .where(and(eq(importRows.workspaceId, job.workspaceId), eq(importRows.jobId, job.id)));
      return rows.flatMap((row) => (row.email?.trim() ? [row.email] : []));
    });
    return this.members.activeMembersByEmail(job, emails);
  }

  /**
   * One unit of work of a run: the workspace's import lock, the job still in `status` at `version`, and the importer
   * still an active member who may import it. Not `done` when the batch must not run, also because the workspace is held.
   * While another import works, a run that has not begun throws `RunLater`. One that has begun waits, in a new transaction
   * each time the connection's limit ends one: starting over would lose its work.
   */
  private async batch<T>(
    job: JobRow,
    begun: boolean,
    work: (tx: Transaction, actor: ImportActor) => Promise<T>,
  ): Promise<{ kind: "done"; value: T } | { kind: "stale" } | { kind: "inactive" }> {
    for (;;) {
      try {
        return await this.batchInTurn(job, begun, work);
      } catch (error) {
        if (!(error instanceof NotYetItsTurn)) throw error;
        if (!begun) throw new RunLater(TURN_SECONDS);
      }
    }
  }

  private async batchInTurn<T>(
    job: JobRow,
    begun: boolean,
    work: (tx: Transaction, actor: ImportActor) => Promise<T>,
  ): Promise<{ kind: "done"; value: T } | { kind: "stale" } | { kind: "inactive" }> {
    return this.database.run({ workspaceId: job.workspaceId }, async (tx) => {
      // BR-DAT-003: one batch per workspace at a time, whatever the job.
      // Only this wait may run out without harm; a lock not granted later in the batch is a failure like any other.
      const turn = sql`hashtextextended(${`data-transfer:${job.workspaceId}`}, 0)`;
      const busy = () => new NotYetItsTurn("Another import of this workspace is working.");
      if (begun) {
        await tx.execute(sql`select pg_advisory_xact_lock(${turn})`).catch((error: unknown) => {
          throw failureCode(error) === LOCK_TIMEOUT ? busy() : error;
        });
      } else {
        const { rows } = await tx.execute<{ free: boolean }>(sql`select pg_try_advisory_xact_lock(${turn}) as free`);
        if (!rows[0]?.free) throw busy();
      }
      const [current] = await tx
        .select({ status: importJobs.status, version: importJobs.version })
        .from(importJobs)
        .where(and(eq(importJobs.workspaceId, job.workspaceId), eq(importJobs.id, job.id)))
        .for("update");
      if (!current || current.status !== job.status || current.version !== job.version) return { kind: "stale" as const };
      // Importing and the records it makes can belong to different modules; without either one the job waits (BR-OPS-029).
      const held = (module: "imports" | (typeof moduleOf)[JobRow["entity"]]) => this.entitlements.isHeld(job.workspaceId, tx, module);
      if ((await held("imports")) || (await held(moduleOf[job.entity]))) {
        // The job waits where it is; the recovery takes it up again, and this keeps it from crowding out the others.
        await tx.update(importJobs).set({ updatedAt: sql`statement_timestamp()` }).where(and(eq(importJobs.workspaceId, job.workspaceId), eq(importJobs.id, job.id)));
        return { kind: "stale" as const };
      }
      const actor = await memberActor(tx, job, job.createdByMembershipId);
      if (!actor || !mayImport(actor, job)) return { kind: "inactive" as const };
      const value = await work(tx, actor);
      await tx.update(importJobs).set({ updatedAt: sql`statement_timestamp()` }).where(and(eq(importJobs.workspaceId, job.workspaceId), eq(importJobs.id, job.id)));
      return { kind: "done" as const, value };
    });
  }

  /** Cells to a row of field values, and the row's owner (BR-DAT-005), or why the owner is refused. */
  private read(job: JobRow, mapping: ImportMapping, cells: string[], owners: Map<string, string>): { values: Record<string, string>; owner?: string; refused?: string } {
    const values: Record<string, string> = {};
    for (const { index, field } of mapping.columns) if (field && field !== "owner") values[field] = cells[index] ?? "";
    const ownerColumn = mapping.columns.find((entry) => entry.field === "owner");
    const named = ownerColumn ? (cells[ownerColumn.index] ?? "").trim() : "";
    const fallback = mapping.defaultOwnerMembershipId ?? job.createdByMembershipId;
    if (!named) return { values, owner: fallback };
    const owner = owners.get(named.toLowerCase());
    return owner ? { values, owner } : { values, refused: clip(`${named} is not an active member of this workspace.`) };
  }

  /** BR-DAT-008: a verdict for every row, nothing created. Starts over on a restart, which changes nothing. */
  async validate(job: JobRow): Promise<void> {
    const mapping = job.mapping;
    if (!mapping) return;
    const participant = this.participant(job);
    const owners = await this.owners(job);
    const seen = new Map<string, number>();
    let after = 0;
    for (;;) {
      const outcome = await this.batch(job, after > 0, async (tx, actor) => {
        const rows: StagedRow[] = await tx
          .select({ rowNo: importRows.rowNo, cells: importRows.cells })
          .from(importRows)
          .where(and(eq(importRows.workspaceId, job.workspaceId), eq(importRows.jobId, job.id), gt(importRows.rowNo, after)))
          .orderBy(asc(importRows.rowNo))
          .limit(BATCH);
        const shared = new Map<string, unknown>();
        for (const row of rows) {
          const verdict = await this.check(tx, actor, job, mapping, participant, row, owners, seen, shared);
          await tx
            .update(importRows)
            .set({ ...verdict, result: null, targetId: null })
            .where(and(eq(importRows.workspaceId, job.workspaceId), eq(importRows.jobId, job.id), eq(importRows.rowNo, row.rowNo)));
        }
        return rows.at(-1)?.rowNo;
      });
      if (outcome.kind === "stale") return;
      if (outcome.kind === "inactive") return this.cancelForInactive(job);
      if (outcome.value === undefined) break;
      after = outcome.value;
    }
    await this.database.run({ workspaceId: job.workspaceId }, async (tx) => {
      const counts = await countVerdicts(tx, job);
      await tx
        .update(importJobs)
        .set({ status: "VALIDATED", ...counts, version: job.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(importJobs.workspaceId, job.workspaceId), eq(importJobs.id, job.id), eq(importJobs.status, "VALIDATING"), eq(importJobs.version, job.version)));
      this.changed(job);
    });
  }

  private async check(
    tx: Transaction,
    actor: ImportActor,
    job: JobRow,
    mapping: ImportMapping,
    participant: ImportParticipant,
    row: StagedRow,
    owners: Map<string, string>,
    seen: Map<string, number>,
    shared: Map<string, unknown>,
  ): Promise<Verdict> {
    const blank = { errorCode: null, errorField: null, errorMessage: null, warnings: [] as string[], duplicateOfId: null };
    if (!row.cells) return { ...blank, verdict: "ERROR", errorCode: "CELLS_PURGED", errorMessage: "This row's cells were deleted." };
    const read = this.read(job, mapping, row.cells, owners);
    const owner = read.owner;
    if (!owner) return { ...blank, verdict: "ERROR", errorCode: "OWNER_NOT_ALLOWED", errorField: "owner", errorMessage: read.refused ?? null };
    let placement: ImportPlacement;
    try {
      await tx.transaction(async (sp) => {
        throw new DryRun(
          await participant.place(sp, actor, {
            values: read.values,
            ownerMembershipId: owner,
            createMissingCompanies: mapping.createMissingCompanies,
            importJobId: job.id,
            batch: shared,
          }),
        );
      });
      throw new Error("A dry run must roll back.");
    } catch (error) {
      if (!(error instanceof DryRun)) {
        const refused = refusal(error);
        if (!refused) throw error;
        return { ...blank, verdict: "ERROR", errorCode: refused.code, errorField: refused.field, errorMessage: refused.message };
      }
      placement = error.placement;
    }
    if (placement.kind === "DUPLICATE") {
      return { ...blank, verdict: "DUPLICATE", errorCode: "DUPLICATE", errorField: placement.field, warnings: placement.warnings, duplicateOfId: placement.duplicateOfId };
    }
    // BR-DAT-007: a row with the key of an earlier row of the file is a duplicate of that row.
    const earlier = placement.keys.map((key) => [key, seen.get(key)] as const).find(([, rowNo]) => rowNo !== undefined);
    if (earlier) {
      const [key, rowNo] = earlier;
      return {
        ...blank,
        verdict: "DUPLICATE",
        errorCode: "DUPLICATE_IN_FILE",
        errorField: key.slice(0, key.indexOf(":")),
        errorMessage: `Same as row ${rowNo} of the file.`,
        warnings: placement.warnings,
      };
    }
    for (const key of placement.keys) seen.set(key, row.rowNo);
    return { ...blank, verdict: "READY", warnings: placement.warnings };
  }

  /**
   * BR-DAT-009: each `READY` row placed for real, as the importer, with its result in the same unit of work; a row with
   * a result is never placed again. Then the rows not created get their result and the job is `COMPLETED`.
   */
  async commit(job: JobRow): Promise<void> {
    const mapping = job.mapping;
    if (!mapping) return;
    const participant = this.participant(job);
    const owners = await this.owners(job);
    let begun = false;
    for (;;) {
      const outcome = await this.batch(job, begun, async (tx, actor) => {
        const rows: StagedRow[] = await tx
          .select({ rowNo: importRows.rowNo, cells: importRows.cells })
          .from(importRows)
          .where(and(eq(importRows.workspaceId, job.workspaceId), eq(importRows.jobId, job.id), eq(importRows.verdict, "READY"), isNull(importRows.result)))
          .orderBy(asc(importRows.rowNo))
          .limit(BATCH);
        const shared = new Map<string, unknown>();
        for (const row of rows) {
          const where = and(eq(importRows.workspaceId, job.workspaceId), eq(importRows.jobId, job.id), eq(importRows.rowNo, row.rowNo));
          const read: { values: Record<string, string>; owner?: string; refused?: string } = row.cells
            ? this.read(job, mapping, row.cells, owners)
            : { values: {}, refused: "This row's cells were deleted." };
          const owner = read.owner;
          if (!owner) {
            await tx.update(importRows).set({ result: "ERROR", errorCode: "OWNER_NOT_ALLOWED", errorField: "owner", errorMessage: read.refused ?? null }).where(where);
            continue;
          }
          try {
            const placement = await tx.transaction((sp) =>
              participant.place(sp, actor, {
                values: read.values,
                ownerMembershipId: owner,
                createMissingCompanies: mapping.createMissingCompanies,
                importJobId: job.id,
                batch: shared,
              }),
            );
            if (placement.kind === "CREATED") {
              await tx.update(importRows).set({ result: "CREATED", targetId: placement.id, warnings: placement.warnings }).where(where);
            } else {
              await tx
                .update(importRows)
                .set({ result: "SKIPPED", errorCode: "DUPLICATE", errorField: placement.field, duplicateOfId: placement.duplicateOfId, warnings: placement.warnings })
                .where(where);
            }
          } catch (error) {
            // BR-DAT-008: a row valid at the dry run that its owner now refuses is an error; the batch goes on.
            const refused = refusal(error);
            if (!refused) throw error;
            await tx.update(importRows).set({ result: "ERROR", errorCode: refused.code, errorField: refused.field, errorMessage: refused.message }).where(where);
          }
        }
        return rows.length;
      });
      if (outcome.kind === "stale") return;
      if (outcome.kind === "inactive") return this.fail(job, "IMPORTER_INACTIVE");
      if (outcome.value === 0) break;
      begun = true;
    }
    await this.database.run({ workspaceId: job.workspaceId }, async (tx) => {
      const scope = and(eq(importRows.workspaceId, job.workspaceId), eq(importRows.jobId, job.id), isNull(importRows.result));
      await tx.update(importRows).set({ result: "SKIPPED" }).where(and(scope, eq(importRows.verdict, "DUPLICATE")));
      await tx.update(importRows).set({ result: "ERROR" }).where(and(scope, eq(importRows.verdict, "ERROR")));
      const counts = await countResults(tx, job);
      const [done] = await tx
        .update(importJobs)
        .set({ status: "COMPLETED", ...counts, version: job.version + 1, updatedAt: sql`statement_timestamp()`, finishedAt: sql`statement_timestamp()` })
        .where(and(eq(importJobs.workspaceId, job.workspaceId), eq(importJobs.id, job.id), eq(importJobs.status, "COMMITTING"), eq(importJobs.version, job.version)))
        .returning({ id: importJobs.id });
      if (done) {
        this.changed(job);
        await append(tx, { type: "MEMBER", workspaceId: job.workspaceId, membershipId: job.createdByMembershipId }, {
          action: "import.committed",
          entityType: "import",
          entityId: job.id,
          changes: { entity: job.entity, ...counts },
        });
        await outbox.add(tx, {
          ...importFinishedEvent,
          payload: {
            importJobId: job.id,
            entity: job.entity,
            createdByMembershipId: job.createdByMembershipId,
            createdCount: counts.createdCount,
            duplicateCount: counts.duplicateCount,
            errorCount: counts.errorCount,
          },
          actorMembershipId: job.createdByMembershipId,
        });
      }
    });
  }

  /** BR-DAT-009: the importer left or the infrastructure failed; the job stops as `FAILED` and may be resumed. */
  private async fail(job: JobRow, code: "IMPORTER_INACTIVE" | "INTERRUPTED") {
    await this.database.run({ workspaceId: job.workspaceId }, async (tx) => {
      const counts = await countResults(tx, job);
      const [failed] = await tx
        .update(importJobs)
        .set({ status: "FAILED", failureCode: code, createdCount: counts.createdCount, version: job.version + 1, updatedAt: sql`statement_timestamp()` })
        .where(and(eq(importJobs.workspaceId, job.workspaceId), eq(importJobs.id, job.id), eq(importJobs.status, "COMMITTING"), eq(importJobs.version, job.version)))
        .returning({ id: importJobs.id });
      if (failed) {
        this.changed(job);
        await append(tx, { type: "MEMBER", workspaceId: job.workspaceId, membershipId: job.createdByMembershipId }, {
          action: "import.failed",
          entityType: "import",
          entityId: job.id,
          changes: { entity: job.entity, failureCode: code, createdCount: counts.createdCount },
        });
      }
    });
  }

  /** A dry run whose importer left cannot finish; it is cancelled. */
  private async cancelForInactive(job: JobRow) {
    await this.database.run({ workspaceId: job.workspaceId }, async (tx) => {
      await tx
        .update(importJobs)
        .set({ status: "CANCELLED", version: job.version + 1, updatedAt: sql`statement_timestamp()`, finishedAt: sql`statement_timestamp()` })
        .where(and(eq(importJobs.workspaceId, job.workspaceId), eq(importJobs.id, job.id), eq(importJobs.status, "VALIDATING"), eq(importJobs.version, job.version)));
      this.changed(job);
    });
  }

  /** Every 5 minutes: a job validating or committing that has not moved for 10 minutes is queued again. */
  async recover(): Promise<void> {
    const stuck = await this.database.run({ systemJob: "import-recovery" }, (tx) =>
      tx.select({ id: importJobs.id, workspaceId: importJobs.workspaceId, status: importJobs.status, version: importJobs.version }).from(importJobs).limit(100),
    );
    for (const job of stuck) {
      await this.queues.restore({
        name: IMPORT_JOB,
        jobId: `import-${job.id}-${job.status}-${job.version}`,
        runAt: new Date(),
        data: { workspaceId: job.workspaceId, jobId: job.id },
        long: true,
      });
    }
  }

  /** BR-DAT-002: a validated job not committed within 7 days is cancelled. */
  private sweepValidated(limit: number) {
    return this.database.run({ systemJob: "purge-expired" }, async (tx) => {
      // The purge's own policy shows only validated jobs left for 7 days.
      const swept = await tx.execute(
        sql`update ${importJobs} set status = 'CANCELLED', version = version + 1, finished_at = statement_timestamp()
            where id in (select id from ${importJobs} where status = 'VALIDATED' limit ${limit})`,
      );
      return swept.rowCount ?? 0;
    });
  }

  /** BR-DAT-010: 7 days after a job ends its staged cells and messages go; counts, codes and record IDs stay. */
  private purgeCells(limit: number) {
    return this.database.run({ systemJob: "purge-expired" }, async (tx) => {
      // The purge's own policy shows only rows of jobs that ended 7 days ago and still hold cells.
      const cleared = await tx.execute(
        sql`update ${importRows} set cells = null, error_message = null
            where ctid = any(array(select ctid from ${importRows} where cells is not null limit ${limit}))`,
      );
      const count = cleared.rowCount ?? 0;
      if (count < limit) {
        // Jobs with no staged cells left are marked purged, which also takes them out of this purge's sight.
        await tx.execute(
          sql`update ${importJobs} j set cells_purged_at = statement_timestamp()
              where j.status in ('COMPLETED', 'CANCELLED') and j.cells_purged_at is null
                and not exists (select 1 from ${importRows} r where r.workspace_id = j.workspace_id and r.job_id = j.id and r.cells is not null)`,
        );
      }
      return count;
    });
  }
}

async function countVerdicts(tx: Transaction, job: Pick<JobRow, "workspaceId" | "id">) {
  const [counts] = await tx
    .select({
      readyCount: sql<number>`count(*) filter (where ${importRows.verdict} = 'READY')::int`,
      duplicateCount: sql<number>`count(*) filter (where ${importRows.verdict} = 'DUPLICATE')::int`,
      errorCount: sql<number>`count(*) filter (where ${importRows.verdict} = 'ERROR')::int`,
    })
    .from(importRows)
    .where(and(eq(importRows.workspaceId, job.workspaceId), eq(importRows.jobId, job.id)));
  return counts ?? { readyCount: 0, duplicateCount: 0, errorCount: 0 };
}

async function countResults(tx: Transaction, job: Pick<JobRow, "workspaceId" | "id">) {
  const [counts] = await tx
    .select({
      createdCount: sql<number>`count(*) filter (where ${importRows.result} = 'CREATED')::int`,
      duplicateCount: sql<number>`count(*) filter (where ${importRows.result} = 'SKIPPED')::int`,
      errorCount: sql<number>`count(*) filter (where ${importRows.result} = 'ERROR')::int`,
    })
    .from(importRows)
    .where(and(eq(importRows.workspaceId, job.workspaceId), eq(importRows.jobId, job.id)));
  return counts ?? { createdCount: 0, duplicateCount: 0, errorCount: 0 };
}
