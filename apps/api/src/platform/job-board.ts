import { HttpException, Inject, Injectable } from "@nestjs/common";
import type { Job } from "bullmq";
import { EventConsumer, clearFailure, contextOf, type EventJob } from "./consumer.js";
import { Database, type Transaction } from "./database.js";
import { apiError, notFound, unavailable } from "./errors.js";
import { EventHandlers } from "./events.js";
import { failureCode } from "./failure.js";
import { Jobs } from "./jobs.js";
import { log } from "./log.js";
import { outlineOf } from "./outline.js";
import { ATTEMPTS, EVENT_QUEUE, JOB_QUEUE, JobQueues, LONG_JOB_QUEUE, type QueueName } from "./queues.js";
import { RedisConnection } from "./redis.js";

export const queueNames = [EVENT_QUEUE, JOB_QUEUE, LONG_JOB_QUEUE] as const;
const liveStatuses = ["pending", "running", "delayed", "failed", "dead", "completed"] as const;
export type LiveJobStatus = (typeof liveStatuses)[number];
export interface JobRef {
  queue: QueueName;
  jobId: string;
}
/** A job as staff see it. Its data stays inside, apart from the outline. */
export interface JobView extends JobRef {
  name: string;
  status: LiveJobStatus;
  workspaceId: string | null;
  attempts: number;
  maxAttempts: number;
  errorCode: string | null;
  createdAt: Date;
  /** When a delayed job is due. */
  runAt: Date | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  canRetry: boolean;
  canCancel: boolean;
}

/** Newest jobs read per queue and state: they are filtered and sorted in memory. */
const READ_LIMIT = 1_000;
const CLAIM_MS = 30_000;
const groups = { pending: ["waiting", "prioritized"], running: ["active"], delayed: ["delayed"], failed: ["failed"], completed: ["completed"] } as const;
type Group = keyof typeof groups;
const groupOf: Record<string, Group> = { waiting: "pending", prioritized: "pending", active: "running", delayed: "delayed", failed: "failed", completed: "completed" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const changed = () => apiError(409, "INVALID_TRANSITION", "This job has moved on. Reload to see where it is.");
const running = () => apiError(409, "JOB_RUNNING", "This job is running. It can be neither retried nor cancelled.");
/** A run that a schedule adds; the schedule adds the next one as well. */
const isScheduled = (id: string) => id.startsWith("repeat:");

/** What is in the queues now, and the two changes staff may make to it (BR-OPS-036). */
@Injectable()
export class JobBoard {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(EventConsumer) private readonly consumer: EventConsumer,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
  ) {}

  /** The newest jobs of these queues and states; `more` when a state holds others that were not read. */
  async read(queues: readonly QueueName[] = queueNames, statuses: readonly LiveJobStatus[] = liveStatuses): Promise<{ jobs: JobView[]; more: boolean }> {
    const wanted = [...new Set(statuses.map((status) => (status === "dead" ? "failed" : status)))];
    let more = false;
    const parts = await this.reach(() =>
      Promise.all(
        queues.flatMap((queue) =>
          wanted.map(async (group) => {
            const types = [...groups[group]];
            const source = await this.queues.connected(queue);
            const [found, count] = await Promise.all([source.getJobs(types, 0, READ_LIMIT - 1), source.getJobCountByTypes(...types)]);
            if (count > READ_LIMIT) more = true;
            // One that ended between the two reads of its queue comes back empty.
            return found.filter((job) => job?.id).map((job) => this.view(queue, group, job));
          }),
        ),
      ),
    );
    return { jobs: parts.flat().filter((job) => statuses.includes(job.status)), more };
  }

  /** Jobs per queue and state. Of the failed ones, those not read count as dead. */
  async counts(): Promise<Array<{ queue: QueueName } & Record<LiveJobStatus, number>>> {
    return this.reach(() =>
      Promise.all(
        queueNames.map(async (queue) => {
          const source = await this.queues.connected(queue);
          const [counts, failures] = await Promise.all([source.getJobCounts(), source.getJobs(["failed"], 0, READ_LIMIT - 1)]);
          const of = (group: Group) => groups[group].reduce((sum, type) => sum + (counts[type] ?? 0), 0);
          const early = failures.filter((job) => job && !isDead(job)).length;
          return { queue, pending: of("pending"), running: of("running"), delayed: of("delayed"), failed: early, dead: Math.max(0, of("failed") - early), completed: of("completed") };
        }),
      ),
    );
  }

  async find(ref: JobRef): Promise<(JobView & { fields: ReturnType<typeof outlineOf> }) | undefined> {
    const found = await this.reach(() => this.current(ref));
    return found && { ...this.view(ref.queue, found.group, found.job), fields: outlineOf(found.job.data) };
  }

  /** The names of the handlers and jobs that send an email. */
  mailNames(): Set<string> {
    return new Set([
      ...this.handlers.all().filter((handler) => "prepare" in handler).map(({ name }) => name),
      ...[...this.jobs.handlers.values()].filter((handler) => handler.sendsMail).map(({ name }) => name),
    ]);
  }

  /**
   * Runs a failed job again, or a delayed one now, with the data it has. Of two people who press at once one gets 409,
   * and work that was done before is skipped by its handler. `record` writes the log entry.
   */
  retry(ref: JobRef, record: (tx: Transaction, job: JobView) => Promise<void>): Promise<void> {
    return this.alone(ref, async () => {
      const { job, group } = (await this.reach(() => this.current(ref))) ?? missing();
      const view = this.view(ref.queue, group, job);
      if (group === "running") throw running();
      if (!view.canRetry) throw changed();
      if (ref.queue === EVENT_QUEUE && group === "failed" && (await this.reopen(job.data as EventJob, (tx) => record(tx, view)))) {
        // Without a failure on record reconciliation queues the event too, should the queue be away now.
        await this.queues.restoreEvent(job.data as EventJob).catch((error: unknown) => log.warn("A retried event could not be queued; reconciliation will queue it.", { errorCode: failureCode(error) }));
        return;
      }
      await this.reach(async () => {
        const moved = group === "failed" ? job.retry("failed", { resetAttemptsMade: true }) : job.promote();
        await moved.catch((error: unknown) => {
          throw isAway(error) ? error : changed();
        });
      });
      await this.database.run({}, (tx) => record(tx, view));
    });
  }

  /**
   * Takes a waiting job out of its queue for good. What the job was for is ended in the owner's records too, so that no
   * recovery brings it back. If that cannot be recorded, the job returns to its queue.
   */
  cancel(ref: JobRef, record: (tx: Transaction, job: JobView) => Promise<void>): Promise<void> {
    return this.alone(ref, async () => {
      const { job, group } = (await this.reach(() => this.current(ref))) ?? missing();
      const view = this.view(ref.queue, group, job);
      if (group === "running") throw running();
      if (group !== "pending" && group !== "delayed") throw changed();
      if (!view.canCancel) throw apiError(409, "INVALID_TRANSITION", "This kind of job cannot be cancelled. Its module would start it again.");
      await this.reach(() =>
        job.remove().catch((error: unknown) => {
          throw isAway(error) ? error : running();
        }),
      );
      try {
        const alongside = (tx: Transaction) => record(tx, view);
        if (ref.queue === EVENT_QUEUE) {
          if (!(await this.consumer.abandon(job.data as EventJob, alongside))) throw changed();
        } else {
          await this.database.run({ workspaceId: view.workspaceId as string }, async (tx) => {
            await this.jobs.handlers.get(job.name)?.cancel?.(tx, job.data);
            await alongside(tx);
          });
        }
      } catch (error) {
        await this.putBack(ref, job, view);
        throw error;
      }
    });
  }

  private async reopen(data: EventJob, alongside: (tx: Transaction) => Promise<void>): Promise<boolean> {
    return this.database.run(contextOf(data), async (tx) => {
      if (!(await clearFailure(tx, data.eventId, data.handler))) return false;
      await alongside(tx);
      return true;
    });
  }

  private async putBack({ queue, jobId }: JobRef, job: Job, view: JobView) {
    try {
      await (await this.queues.connected(queue)).add(job.name, job.data, { jobId, delay: Math.max(0, (view.runAt?.getTime() ?? 0) - Date.now()) });
    } catch (error) {
      log.error("A job that could not be cancelled did not return to its queue; recovery will queue it.", { jobId, handler: job.name, errorCode: failureCode(error) });
    }
  }

  private async current({ queue, jobId }: JobRef): Promise<{ job: Job; group: Group } | undefined> {
    const job = await (await this.queues.connected(queue)).getJob(jobId);
    const group = job && groupOf[await job.getState()];
    return job && group ? { job, group } : undefined;
  }

  /** One change to a job at a time, over every process. */
  private async alone(ref: JobRef, change: () => Promise<void>): Promise<void> {
    const key = `job-board:${ref.queue}:${ref.jobId}`;
    if ((await this.reach(() => this.redis.client.set(key, "1", "PX", CLAIM_MS, "NX"))) !== "OK") throw changed();
    try {
      await change();
    } finally {
      await this.redis.client.del(key).catch(() => {});
    }
  }

  /** A Redis that is away reads as unavailable, like the database. */
  private async reach<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      throw error instanceof HttpException ? error : unavailable(error);
    }
  }

  private view(queue: QueueName, group: Group, job: Job): JobView {
    const id = String(job.id);
    const data = (job.data ?? {}) as { workspaceId?: unknown };
    const workspaceId = typeof data.workspaceId === "string" && uuid.test(data.workspaceId) ? data.workspaceId : null;
    const status = group === "failed" && isDead(job) ? "dead" : group;
    const waits = group === "pending" || group === "delayed";
    const date = (value: number | undefined) => (value ? new Date(value) : null);
    const owner = this.jobs.handlers.get(job.name);
    return {
      queue,
      jobId: id,
      name: job.name,
      status,
      workspaceId,
      attempts: job.attemptsMade + (group === "running" ? 1 : 0),
      maxAttempts: job.opts.attempts ?? ATTEMPTS,
      errorCode: job.failedReason ? (/^[A-Za-z0-9_]{1,64}$/.test(job.failedReason) ? job.failedReason : "UNKNOWN") : null,
      createdAt: new Date(job.timestamp),
      runAt: group === "delayed" ? new Date(job.timestamp + (job.delay ?? 0)) : null,
      startedAt: date(job.processedOn),
      finishedAt: date(job.finishedOn),
      canRetry: group === "failed" || (group === "delayed" && !isScheduled(id)),
      canCancel: waits && !isScheduled(id) && (queue === EVENT_QUEUE ? this.handlers.named(job.name) !== undefined : owner?.cancel !== undefined && workspaceId !== null),
    };
  }
}

const isDead = (job: Job) => job.attemptsMade >= (job.opts.attempts ?? ATTEMPTS);
const missing = (): never => {
  throw notFound();
};
/** A refusal by the queue's own rules carries no code of the connection. */
const isAway = (error: unknown) => /connection|timed out|ECONN|closed|writeable|max retries/i.test(error instanceof Error ? `${error.name} ${error.message}` : "");
