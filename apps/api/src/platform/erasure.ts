import { Inject, Injectable, type BeforeApplicationShutdown, type OnApplicationShutdown, type OnModuleInit } from "@nestjs/common";
import { createDatabase } from "@folio/database";
import { readBlobDir, readErasureLedgerFile } from "@folio/config/env";
import { erasureLedger as ledger, eventHandlerFailures, featureFlagTargets, idempotencyKeys, inboundDeliveries, outboxEvents, processedEvents } from "@folio/database/schema/platform";
import { and, eq, isNull, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { BlobStore } from "./blobs.js";
import type { Transaction } from "./database.js";
import { appendErasureRecord, type ErasureRecord } from "./erasure-ledger-file.js";
import { failureCode } from "./failure.js";
import { Jobs } from "./jobs.js";
import { log } from "./log.js";
import { erasureFailures } from "./metrics.js";
import { Participants, defineKind } from "./participants.js";
import { observers } from "./queries.js";
import { ATTEMPTS, JobQueues } from "./queues.js";

/**
 * A module's part of a workspace's erasure (Platform §10). The runner calls `prepare` once, outside any transaction,
 * for work at other systems that must not stop the erasure when it fails; then `purge` repeatedly, in the order
 * `after` gives, each call in the runner's transaction, until it returns 0.
 */
export interface ErasurePurger {
  /** `<context>.<what>`, for the runner's ledger and log. */
  name: string;
  /** Purgers whose rows reference this one's, which must be gone first. */
  after?: readonly string[];
  /** Runs after every purger that does not say so: the workspace itself, which all other rows belong to. */
  last?: boolean;
  prepare?(workspaceId: string): Promise<void>;
  /** Deletes at most `limit` of the workspace's rows, those deleted by a cascade included, and returns how many. */
  purge(tx: Transaction, workspaceId: string, limit: number): Promise<number>;
}

/** The participant kind the erasure runner reads; modules register at start-up. */
export const ErasurePurgers = defineKind<ErasurePurger>("erasure-purger", { owner: "platform" });

/** What the runner needs from the owner of workspaces. Every call runs in the runner's transaction, as its role. */
export interface ErasureTarget {
  /** Workspaces whose requested erasure is due. */
  due(tx: Transaction): Promise<string[]>;
  /**
   * Locks the workspace, so that a cancellation is either seen here or refused afterwards. Returns when it was
   * created and when its erasure was requested, or undefined when that is not requested or not due.
   */
  lock(tx: Transaction, workspaceId: string): Promise<{ registeredAt: Date; requestedAt: Date } | undefined>;
  /** Marks the erasure as started; cancelling is refused from here. Returns the account to tell at the end. */
  begin(tx: Transaction, workspaceId: string): Promise<string | null>;
  /** Marks a workspace that came back with a restored backup as being erased, whatever its state. Returns when it was created. */
  beginAgain(tx: Transaction, workspaceId: string): Promise<Date | null>;
  exists(tx: Transaction, workspaceId: string): Promise<boolean>;
  /** The workspace is gone: tells the account that asked. */
  completed(tx: Transaction, requestedByUserId: string): Promise<void>;
}
export const ErasureTargets = defineKind<ErasureTarget>("erasure-target", { owner: "platform" });

const JOB = "platform.erase-workspace";
const BATCH = 1_000;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** The steps around the purgers' own. */
const PREPARE = "prepare";
const FILES = "files";
const VERIFY = "verify";

/** Deletes up to `limit` of the workspace's rows, table by table in the order given, and returns how many. */
export async function deleteWorkspaceRows(tx: Transaction, tables: readonly PgTable[], workspaceId: string, limit: number): Promise<number> {
  let removed = 0;
  for (const table of tables) {
    if (removed >= limit) break;
    // Row addresses, so a table keyed by several columns batches the same way as the others.
    const deleted = await tx.execute(
      sql`delete from ${table} where ctid = any(array(select ctid from ${table} where workspace_id = ${workspaceId} limit ${limit - removed}))`,
    );
    removed += deleted.rowCount ?? 0;
  }
  return removed;
}

const failed = (code: string) => Object.assign(new Error(code), { code });

/**
 * The runner's own connection, as `folio_erasure`: the only role that may delete a workspace's rows, and only those of
 * the workspace named in the transaction while its ledger entry is open.
 */
@Injectable()
export class ErasureDatabase implements OnApplicationShutdown {
  private connection?: ReturnType<typeof createDatabase>;

  run<T>(workspaceId: string | null, work: (tx: Transaction) => Promise<T>): Promise<T> {
    this.connection ??= createDatabase(process.env, "erasure", observers);
    return this.connection.db.transaction(async (tx) => {
      if (workspaceId) await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
      return work(tx);
    });
  }

  async onApplicationShutdown() {
    await this.connection?.close();
  }
}

/**
 * Erases workspaces for good: every module's rows in batches, then the stored files, then a check that nothing is
 * left. The ledger says where a run is, so one that stopped goes on there. Each step can be repeated.
 */
@Injectable()
export class WorkspaceErasure implements OnModuleInit, BeforeApplicationShutdown {
  private readonly hasFiles = readBlobDir(process.env) !== null;
  private stopping = false;

  constructor(
    @Inject(ErasureDatabase) private readonly database: ErasureDatabase,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(BlobStore) private readonly blobs: BlobStore,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(JobQueues) private readonly queues: JobQueues,
  ) {}

  onModuleInit() {
    this.jobs.handle({ name: JOB, run: (data) => this.erase((data as { workspaceId: string }).workspaceId) });
    this.jobs.every({ name: "platform.erasures-due", everySeconds: 3600, run: () => this.queueDue() });
    const tables = [eventHandlerFailures, processedEvents, outboxEvents, idempotencyKeys, inboundDeliveries, featureFlagTargets];
    this.participants.register(ErasurePurgers, {
      name: "platform.workspace",
      impl: { name: "platform.workspace", purge: (tx, workspaceId, limit) => deleteWorkspaceRows(tx, tables, workspaceId, limit) },
    });
  }

  beforeApplicationShutdown() {
    this.stopping = true;
  }

  /** Queues the run for its time. If this is lost, or the time changed, `queueDue` finds the workspace. */
  schedule(workspaceId: string, runAt: Date): Promise<void> {
    return this.queues.schedule({ name: JOB, jobId: `erasure-${workspaceId}`, runAt, data: { workspaceId } });
  }

  /** Queues every erasure that is due or was left unfinished and has no job. */
  async queueDue(): Promise<void> {
    const due = await this.database.run(null, async (tx) => [
      ...(await this.target.due(tx)),
      ...(await tx.select({ id: ledger.workspaceId }).from(ledger).where(isNull(ledger.completedAt))).map((row) => row.id),
    ]);
    for (const id of new Set(due)) {
      await this.queues.restore({ name: JOB, jobId: `erasure-${id}`, runAt: new Date(), data: { workspaceId: id } });
    }
  }

  /**
   * Runs the workspace's erasure to its end, or goes on with one that stopped. Does nothing when the request was
   * cancelled or is not due. Throws when a step fails; the workspace stays inaccessible and the run can be repeated.
   */
  async erase(workspaceId: string): Promise<void> {
    if (!uuid.test(workspaceId)) throw failed("INVALID_WORKSPACE");
    const started = await this.start(workspaceId);
    if (!started) return;
    try {
      await this.steps(workspaceId, started.step);
      await this.complete(workspaceId);
    } catch (error) {
      await this.failed(workspaceId, started.attempts, error);
      throw error;
    }
    log.info("Workspace erased.", { workspaceId });
  }

  /**
   * Erases a workspace that a restored backup brought back, from the file that outlived the backup. Nobody is told
   * again. Must run before the restored database takes requests.
   */
  async reapply(record: ErasureRecord): Promise<void> {
    const { workspaceId } = record;
    const [requestedAt, startedAt, completedAt] = [new Date(record.requestedAt), new Date(record.startedAt), new Date(record.completedAt)];
    await this.database.run(workspaceId, async (tx) => {
      const open = { requestedByUserId: null, requestedAt, startedAt, completedAt: null, currentStep: null, lastErrorCode: null };
      await tx.insert(ledger).values({ workspaceId, ...open }).onConflictDoUpdate({ target: ledger.workspaceId, set: open });
      // Shut out its members first, as the request did.
      const registeredAt = await this.target.beginAgain(tx, workspaceId);
      // Without the workspace, what an earlier run noted stays.
      if (registeredAt) await tx.update(ledger).set({ registeredAt }).where(eq(ledger.workspaceId, workspaceId));
    });
    await this.steps(workspaceId, null);
    await this.database.run(null, (tx) => tx.update(ledger).set({ completedAt, currentStep: null }).where(eq(ledger.workspaceId, workspaceId)));
  }

  private get target(): ErasureTarget {
    const [target] = this.participants.list(ErasureTargets);
    if (!target) throw new Error("No module owns the workspaces to erase.");
    return target.impl;
  }

  private start(workspaceId: string) {
    return this.database.run(workspaceId, async (tx) => {
      const request = await this.target.lock(tx, workspaceId);
      const [open] = await tx
        .update(ledger)
        .set({ attempts: sql`${ledger.attempts} + 1` })
        .where(and(eq(ledger.workspaceId, workspaceId), isNull(ledger.completedAt)))
        .returning({ step: ledger.currentStep, attempts: ledger.attempts });
      // The workspace itself may be gone already; what came after it was not finished.
      if (open) return open;
      if (!request) return undefined;
      const entry = { registeredAt: request.registeredAt, requestedAt: request.requestedAt, startedAt: sql`now()`, completedAt: null, currentStep: null, attempts: 1, lastErrorCode: null };
      await tx.insert(ledger).values({ workspaceId, ...entry }).onConflictDoUpdate({ target: ledger.workspaceId, set: entry });
      // Only now: the ledger's entry is what lets this role read the workspace's members.
      const requestedByUserId = await this.target.begin(tx, workspaceId);
      await tx.update(ledger).set({ requestedByUserId }).where(eq(ledger.workspaceId, workspaceId));
      return { step: null, attempts: 1 };
    });
  }

  private async steps(workspaceId: string, from: string | null) {
    const all = this.participants.list(ErasurePurgers).map(({ impl }) => impl);
    const purgers = [...all.filter((purger) => !purger.last), ...all.filter((purger) => purger.last)];
    const steps: Array<{ name: string; run: () => Promise<void> }> = [
      { name: PREPARE, run: () => this.prepare(workspaceId, purgers) },
      ...purgers.map((purger) => ({ name: purger.name, run: () => this.purge(workspaceId, purger) })),
      { name: FILES, run: () => this.files(workspaceId) },
      { name: VERIFY, run: () => this.verify(workspaceId) },
    ];
    // An unknown name, of an older version, starts again from the beginning.
    for (const step of steps.slice(Math.max(0, steps.findIndex(({ name }) => name === from)))) {
      await this.mark(workspaceId, step.name);
      await step.run();
    }
  }

  private mark(workspaceId: string, step: string | null) {
    return this.database.run(null, (tx) => tx.update(ledger).set({ currentStep: step }).where(eq(ledger.workspaceId, workspaceId)));
  }

  private async prepare(workspaceId: string, purgers: readonly ErasurePurger[]) {
    for (const purger of purgers) {
      await purger.prepare?.(workspaceId).catch((error: unknown) =>
        log.error("Work outside the database failed during an erasure, which goes on.", { workspaceId, handler: purger.name, errorCode: failureCode(error) }),
      );
    }
  }

  private async purge(workspaceId: string, purger: ErasurePurger) {
    let count = 0;
    for (let deleted = -1; deleted !== 0; count += deleted) {
      if (this.stopping) throw failed("STOPPING");
      deleted = await this.database.run(workspaceId, (tx) => purger.purge(tx, workspaceId, BATCH));
    }
    if (count > 0) log.info("Workspace rows erased.", { workspaceId, handler: purger.name, count });
  }

  private async files(workspaceId: string) {
    if (this.hasFiles) await this.blobs.deletePrefix(workspaceId.toLowerCase());
  }

  /**
   * Looks in every table that has a workspace, whoever owns it, so a table without a purger cannot be overlooked. Work
   * that was still running may have added rows behind the purge; the next run then starts from the beginning.
   */
  private async verify(workspaceId: string) {
    const left = await this.database.run(workspaceId, async (tx) => {
      const tables = await tx.execute<{ name: string }>(
        sql`select c.relname as name from pg_class c join pg_attribute a on a.attrelid = c.oid
          where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p') and a.attname = 'workspace_id' and not a.attisdropped
            and c.relname <> 'erasure_ledger' order by 1`,
      );
      const found = [];
      for (const { name } of tables.rows) {
        const { rows } = await tx.execute(sql`select 1 from ${sql.identifier(name)} where workspace_id = ${workspaceId} limit 1`);
        if (rows.length > 0) found.push(name);
      }
      if (await this.target.exists(tx, workspaceId)) found.push("workspaces");
      return found;
    });
    if (this.hasFiles && (await this.blobs.countPrefix(workspaceId.toLowerCase())) > 0) left.push("files");
    if (left.length === 0) return;
    await this.mark(workspaceId, null);
    log.warn("An erasure left something behind and starts again.", { workspaceId, handler: left.join("/") });
    throw failed("ROWS_REMAIN");
  }

  /** Records the end in the file first, then in the ledger: a stop between the two repeats only this. */
  private async complete(workspaceId: string) {
    await this.database.run(null, async (tx) => {
      const [entry] = await tx
        .select({ requestedAt: ledger.requestedAt, startedAt: ledger.startedAt, completedAt: ledger.completedAt, requestedBy: ledger.requestedByUserId, now: sql<string>`now()::text` })
        .from(ledger)
        .where(eq(ledger.workspaceId, workspaceId))
        .for("update");
      if (!entry || entry.completedAt) return;
      const completedAt = new Date(entry.now);
      // Read here and not at start-up: the API holds this class too, but not the setting. The worker's start checks it.
      const file = readErasureLedgerFile(process.env);
      if (file) {
        await appendErasureRecord(file, {
          workspaceId: workspaceId.toLowerCase(),
          requestedAt: entry.requestedAt.toISOString(),
          startedAt: entry.startedAt.toISOString(),
          completedAt: completedAt.toISOString(),
        });
      } else log.warn("An erasure is recorded in the database only: ERASURE_LEDGER_FILE is not set.", { workspaceId });
      await tx.update(ledger).set({ completedAt, currentStep: null, lastErrorCode: null }).where(eq(ledger.workspaceId, workspaceId));
      if (entry.requestedBy) await this.target.completed(tx, entry.requestedBy);
    });
  }

  private async failed(workspaceId: string, attempts: number, error: unknown) {
    const errorCode = failureCode(error);
    // A stop for a release is not a failure and uses up no attempt.
    const stopped = errorCode === "STOPPING";
    await this.database
      .run(null, (tx) =>
        tx
          .update(ledger)
          .set(stopped ? { attempts: sql`greatest(${ledger.attempts} - 1, 0)` } : { lastErrorCode: errorCode })
          .where(eq(ledger.workspaceId, workspaceId)),
      )
      .catch(() => {}); // The database is away: the first error says so.
    if (stopped || attempts < ATTEMPTS) return;
    log.error("A workspace's erasure keeps failing. It is tried again every hour.", { workspaceId, attempt: attempts, errorCode });
    erasureFailures.inc();
  }
}
