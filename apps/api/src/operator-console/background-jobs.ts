import { operatorAuditLogs as logs } from "@folio/database/schema/operator-console";
import { operatorListLimit, operatorQueues, type OperatorJobRef, type OperatorJobStatus, type OperatorJobsPage } from "@folio/contracts/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, inArray } from "drizzle-orm";
import { JobBoard, OperatorDatabase, notFound, type JobView, type LiveJobStatus, type Transaction } from "../platform/public.js";
import { workspaceNames } from "../tenancy/public.js";
import type { Source } from "./http.js";
import { pageOf } from "./list.js";
import { OperatorLog, writeLog, type LogActor, type LogEntry } from "./log.js";

type Listed = Omit<JobView, "status"> & { status: OperatorJobStatus };
/** Cancelled jobs are gone from the queue: what is known of them is in the log. */
const READ_CANCELLED = 1_000;
const count = (value: unknown) => (typeof value === "number" ? value : 0);

function cancelled(row: typeof logs.$inferSelect): Listed[] {
  const details = (row.details ?? {}) as { queue?: unknown; attempts?: unknown; maxAttempts?: unknown; createdAt?: unknown };
  const queue = operatorQueues.find((name) => name === details.queue);
  if (!queue || !row.resourceId) return [];
  return [
    {
      queue,
      jobId: row.resourceId.slice(queue.length + 1),
      name: row.resourceLabel ?? "",
      status: "cancelled",
      workspaceId: row.businessId,
      attempts: count(details.attempts),
      maxAttempts: count(details.maxAttempts),
      errorCode: null,
      createdAt: typeof details.createdAt === "string" ? new Date(details.createdAt) : row.occurredAt,
      runAt: null,
      startedAt: null,
      finishedAt: row.occurredAt,
      canRetry: false,
      canCancel: false,
    },
  ];
}

const keyOf = ({ queue, jobId }: OperatorJobRef) => `${queue}/${jobId}`;
const business = (names: Map<string, string>, id: string | null) => (id ? { id, name: names.get(id) ?? null } : null);
const summary = (job: Listed, names: Map<string, string>) => ({
  queue: job.queue,
  id: job.jobId,
  name: job.name,
  status: job.status,
  business: business(names, job.workspaceId),
  attempts: job.attempts,
  maxAttempts: job.maxAttempts,
  errorCode: job.errorCode,
  createdAt: job.createdAt.toISOString(),
  canRetry: job.canRetry,
  canCancel: job.canCancel,
});
const sorts: Record<string, (a: Listed, b: Listed) => number> = {
  created: (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  name: (a, b) => a.name.localeCompare(b.name, "en"),
  attempts: (a, b) => a.attempts - b.attempts,
};

/** Background jobs for staff: what is queued, what failed, and the two changes they may make (BR-OPS-036). */
@Injectable()
export class BackgroundJobs {
  constructor(
    @Inject(JobBoard) private readonly board: JobBoard,
    @Inject(OperatorDatabase) private readonly database: OperatorDatabase,
    @Inject(OperatorLog) private readonly log: OperatorLog,
  ) {}

  /** A page of the jobs in the queues now, and of those that were cancelled. */
  async list({ search, status, queue, sort, ...page }: OperatorJobsPage) {
    const live = status?.filter((one): one is LiveJobStatus => one !== "cancelled");
    const found = live?.length === 0 ? { jobs: [], more: false } : await this.board.read(queue, live);
    const { gone, names } = await this.database.run(async (tx) => {
      const gone = !status || status.includes("cancelled") ? await this.cancelled(tx) : [];
      return { gone, names: await workspaceNames(tx, [...found.jobs, ...gone].map((job) => job.workspaceId)) };
    });
    const present = new Set(found.jobs.map(keyOf));
    const text = search?.toLowerCase();
    const matching = [...found.jobs, ...gone.filter((job) => (!queue || queue.includes(job.queue)) && !present.has(keyOf(job)))].filter(
      (job) => !text || [job.jobId, job.name, job.workspaceId, job.workspaceId && names.get(job.workspaceId)].some((value) => value?.toLowerCase().includes(text)),
    );
    const by = sorts[sort.replace("-", "")] as (a: Listed, b: Listed) => number;
    const way = sort.startsWith("-") ? -1 : 1;
    matching.sort((a, b) => way * by(a, b) || (a.jobId < b.jobId ? way * -1 : way));
    const { offset, limit } = pageOf(page);
    return {
      data: matching.slice(offset, offset + limit).map((job) => summary(job, names)),
      total: Math.min(matching.length, operatorListLimit),
      more: found.more || matching.length > operatorListLimit,
    };
  }

  async counts() {
    return { data: { queues: await this.board.counts() } };
  }

  /** One job with the names of its fields and what staff did to it. 404 once it left the queue, unless they cancelled it. */
  async get(ref: OperatorJobRef) {
    const live = await this.board.find(ref);
    return this.database.run(async (tx) => {
      const rows = await tx
        .select()
        .from(logs)
        .where(and(eq(logs.resourceType, "job"), eq(logs.resourceId, keyOf(ref)), eq(logs.result, "SUCCESS"), inArray(logs.action, ["job.retry", "job.cancel"])))
        .orderBy(desc(logs.occurredAt))
        .limit(20);
      const job: Listed | undefined = live ?? rows.filter((row) => row.action === "job.cancel").flatMap(cancelled)[0];
      if (!job) throw notFound();
      const iso = (date: Date | null) => date?.toISOString() ?? null;
      return {
        data: {
          ...summary(job, await workspaceNames(tx, [job.workspaceId])),
          runAt: iso(job.runAt),
          startedAt: iso(job.startedAt),
          finishedAt: iso(job.finishedAt),
          fields: live?.fields ?? null,
          changes: rows.map((row) => ({ action: row.action === "job.cancel" ? ("cancel" as const) : ("retry" as const), at: row.occurredAt.toISOString(), by: row.operatorName, reason: row.reason })),
        },
      };
    });
  }

  async retry(ref: OperatorJobRef, actor: LogActor, source: Source): Promise<void> {
    const entry = this.entry(ref, "job.retry", actor, source);
    await this.log.attempt(entry, () => this.board.retry(ref, (tx, job) => writeLog(tx, "SUCCESS", { ...entry, ...facts(job), after: { status: "pending" } })));
  }

  async cancel(ref: OperatorJobRef, reason: string, actor: LogActor, source: Source): Promise<void> {
    const entry = { ...this.entry(ref, "job.cancel", actor, source), reason };
    await this.log.attempt(entry, () => this.board.cancel(ref, (tx, job) => writeLog(tx, "SUCCESS", { ...entry, ...facts(job), after: { status: "cancelled" } })));
  }

  private entry(ref: OperatorJobRef, action: "job.retry" | "job.cancel", actor: LogActor, source: Source): LogEntry {
    return { actor, source, action, resource: { type: "job", id: keyOf(ref), label: ref.jobId } };
  }

  private async cancelled(tx: Transaction): Promise<Listed[]> {
    const rows = await tx.select().from(logs).where(and(eq(logs.action, "job.cancel"), eq(logs.result, "SUCCESS"))).orderBy(desc(logs.occurredAt)).limit(READ_CANCELLED);
    // The same job can be queued and cancelled again; the last time counts.
    return [...new Map(rows.flatMap(cancelled).reverse().map((job) => [keyOf(job), job])).values()];
  }
}

const facts = (job: JobView) => ({
  resource: { type: "job" as const, id: keyOf(job), label: job.name },
  ...(job.workspaceId && { businessId: job.workspaceId }),
  before: { status: job.status },
  details: { queue: job.queue, attempts: job.attempts, maxAttempts: job.maxAttempts, createdAt: job.createdAt.toISOString() },
});
