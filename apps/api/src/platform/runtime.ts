import { createServer, type Server } from "node:http";
import { Inject, Injectable, type BeforeApplicationShutdown } from "@nestjs/common";
import { readWorkerHealth } from "@folio/config/env";
import { DelayedError, UnrecoverableError, Worker, type Job } from "bullmq";
import { EventConsumer, EventNotFound, type EventJob } from "./consumer.js";
import { Database } from "./database.js";
import { EventHandlers, sendsMail } from "./events.js";
import { endsWithin } from "./ends-within.js";
import { failureCode } from "./failure.js";
import { ServiceGauges } from "./gauges.js";
import { HealthMonitor } from "./health-monitor.js";
import { Jobs, RunLater } from "./jobs.js";
import { log } from "./log.js";
import { answerMetrics, handlerFailures, mailFailures } from "./metrics.js";
import { ATTEMPTS, ConsumerConnections, EVENT_QUEUE, JOB_QUEUE, JobQueues, LONG_JOB_QUEUE, RETRY_BASE_MS, retryDelay } from "./queues.js";
import { RedisConnection } from "./redis.js";
import { OutboxRelay, RelayDatabase } from "./relay.js";
import { runAs } from "./request-context.js";
import { inSpan } from "./tracing.js";

/** Timings, for tests; production uses the defaults. */
export interface RuntimeOptions {
  relayIntervalMs?: number;
  retryBaseMs?: number;
  reconcileIntervalMs?: number;
  /** How long after publication an event without a result is queued again. */
  reconcileAfterSeconds?: number;
  /** How long a stop waits for running work. */
  stopLimitMs?: number;
  /** How long a running job stays claimed without a sign of life from its worker (BullMQ's 30 s by default). */
  lockDurationMs?: number;
  /** How often unclaimed running jobs of a dead worker are looked for (BullMQ's 30 s by default). */
  stalledIntervalMs?: number;
}

const RELAY_INTERVAL_MS = 1_000;
const RECONCILE_INTERVAL_MS = 5 * 60_000;
const HEARTBEAT_LIMIT_MS = 30_000;
const CONCURRENCY = 5;
/** Fewer than the connections of the pool, so long jobs always leave some for events and short jobs. */
const LONG_CONCURRENCY = 2;
/** Shorter than the time the platform gives a stopping container, so the process ends by itself. */
const STOP_LIMIT_MS = 15_000;

/**
 * The background process: the relay loop, the queue consumers, the owners' periodic tasks and a health endpoint. It
 * starts only when told to, so the API can hold the same modules without doing any of this.
 */
@Injectable()
export class WorkerRuntime implements BeforeApplicationShutdown {
  private readonly workers: Worker[] = [];
  private readonly connections = new ConsumerConnections();
  private readonly loops: Array<Promise<void>> = [];
  private readonly wake = new AbortController();
  private health: Server | undefined;
  private lastRelay = 0;
  private stopLimitMs = STOP_LIMIT_MS;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(RelayDatabase) private readonly relayDatabase: RelayDatabase,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
    @Inject(OutboxRelay) private readonly relay: OutboxRelay,
    @Inject(EventConsumer) private readonly consumer: EventConsumer,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(EventHandlers) private readonly handlers: EventHandlers,
    @Inject(ServiceGauges) private readonly gauges: ServiceGauges,
    @Inject(HealthMonitor) private readonly monitor: HealthMonitor,
  ) {}

  async start(options: RuntimeOptions = {}) {
    const retryBaseMs = options.retryBaseMs ?? RETRY_BASE_MS;
    this.stopLimitMs = options.stopLimitMs ?? STOP_LIMIT_MS;
    const worker = (name: string, run: (job: Job, token?: string) => Promise<void>, concurrency = CONCURRENCY) => {
      const instance = new Worker(name, run, {
        connection: this.connections.options(),
        concurrency,
        ...(options.lockDurationMs === undefined ? {} : { lockDuration: options.lockDurationMs }),
        ...(options.stalledIntervalMs === undefined ? {} : { stalledInterval: options.stalledIntervalMs }),
        settings: { backoffStrategy: (attemptsMade: number) => retryDelay(attemptsMade, retryBaseMs) },
      });
      instance.on("error", () => {}); // Connection trouble: the client reconnects, and readiness reports it.
      this.workers.push(instance);
    };
    worker(EVENT_QUEUE, (job) => runAs(job.name, null, () => inSpan(`event ${job.name}`, { "folio.event_id": String((job.data as EventJob).eventId) }, () => this.runEvent(job))));
    const jobs = (job: Job, token?: string) => runAs(job.name, null, () => inSpan(`job ${job.name}`, {}, () => this.runJob(job, token)));
    worker(JOB_QUEUE, jobs);
    worker(LONG_JOB_QUEUE, jobs, LONG_CONCURRENCY);
    this.gauges.worker(() => this.ready());
    this.monitor.start("worker", () => this.ready());
    // A counter that appears with its first failure shows no increase, so every one starts at zero.
    for (const handler of this.handlers.all()) {
      handlerFailures.inc({ handler: handler.name }, 0);
      if (sendsMail(handler)) mailFailures.inc({ purpose: handler.name }, 0);
    }

    const reconcileEvery = options.reconcileIntervalMs ?? RECONCILE_INTERVAL_MS;
    this.loop(options.relayIntervalMs ?? RELAY_INTERVAL_MS, async () => {
      // A full batch means more are waiting.
      while (!this.wake.signal.aborted && (await this.relay.relayOnce()) >= 100);
      this.lastRelay = Date.now();
    }, "Outbox relay failed.");
    this.loop(reconcileEvery, async () => {
      // Registered again every round, so schedules come back after Redis loses its data.
      for (const job of this.jobs.crons.values()) await this.queues.repeat(job.name, job.cron);
      const added = await this.relay.reconcile(options.reconcileAfterSeconds);
      if (added > 0) log.warn("Events queued again by reconciliation.", { count: added });
    }, "Reconciliation failed.");
    for (const task of this.jobs.tasks.values()) {
      this.loop(task.everySeconds * 1000, () => runAs(task.name, null, () => task.run()), "Periodic task failed.", task.name);
    }
    await this.listen();
  }

  private async runEvent(job: Job) {
    const data = job.data as EventJob;
    const about = { eventId: data.eventId, handler: data.handler, workspaceId: data.workspaceId ?? undefined, attempt: job.attemptsMade + 1 };
    const started = Date.now();
    try {
      await this.consumer.consume(data);
      log.info("Event handled.", { ...about, durationMs: Date.now() - started });
    } catch (error) {
      const errorCode = failureCode(error);
      if (error instanceof EventNotFound) {
        log.error("Event job refused: it matches no event.", { ...about, errorCode: "EVENT_NOT_FOUND" });
        throw new UnrecoverableError("EVENT_NOT_FOUND");
      }
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? ATTEMPTS)) {
        log.error("Event handler gave up.", { ...about, errorCode });
        handlerFailures.inc({ handler: data.handler });
        // If this write fails too, reconciliation finds neither a marker nor a failure and queues the event again.
        await this.consumer.recordFailure(data, job.attemptsMade + 1, error);
      } else {
        log.warn("Event handler failed; it will be retried.", { ...about, errorCode });
      }
      // Only the code: the queue keeps a failed job's message, and errors can carry data.
      throw new Error(errorCode);
    }
  }

  private async runJob(job: Job, token?: string) {
    const handler = this.jobs.handlers.get(job.name);
    const cron = this.jobs.crons.get(job.name);
    const about = { jobId: job.id, handler: job.name, attempt: job.attemptsMade + 1 };
    if (!handler && !cron) throw new UnrecoverableError("UNKNOWN_JOB");
    const started = Date.now();
    try {
      if (cron) await cron.run();
      else await handler?.run(job.data);
      log.info("Job finished.", { ...about, durationMs: Date.now() - started });
    } catch (error) {
      if (error instanceof RunLater) {
        await job.moveToDelayed(Date.now() + error.seconds * 1000, token);
        throw new DelayedError();
      }
      const errorCode = failureCode(error);
      log.warn("Job failed.", { ...about, errorCode });
      throw new Error(errorCode);
    }
  }

  /** Runs `step`, waits, and repeats until shutdown. A failure is reported and the next round tries again. */
  private loop(intervalMs: number, step: () => Promise<void>, failure: string, handler?: string) {
    const { signal } = this.wake;
    const run = async () => {
      while (!signal.aborted) {
        try {
          await step();
        } catch (error) {
          log.error(failure, { handler, errorCode: failureCode(error) });
        }
        await new Promise<void>((resolve) => {
          if (signal.aborted) return resolve();
          const timer = setTimeout(done, intervalMs);
          function done() {
            clearTimeout(timer);
            signal.removeEventListener("abort", done);
            resolve();
          }
          signal.addEventListener("abort", done);
        });
      }
    };
    this.loops.push(run());
  }

  /** Ready: the relay completed a round in the last 30 seconds, and PostgreSQL and Redis answer. */
  async ready(): Promise<boolean> {
    if (Date.now() - this.lastRelay > HEARTBEAT_LIMIT_MS) return false;
    try {
      await Promise.all([this.database.ping(), this.relayDatabase.ping(), this.redis.client.ping()]);
      return true;
    } catch {
      return false;
    }
  }

  private async listen() {
    const { host, port } = readWorkerHealth(process.env);
    const server = createServer(async (req, res) => {
      if (req.url === "/metrics") {
        await answerMetrics(req.method === "GET", res);
        return;
      }
      const live = req.url === "/health/live";
      const known = req.method === "GET" && (live || req.url === "/health/ready");
      const ok = known && (live || (await this.ready()));
      res.writeHead(ok ? 200 : known ? 503 : 404, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify({ data: { status: ok ? "ok" : "unavailable" } }));
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(port, host, resolve);
    });
    this.health = server;
  }

  /** The health endpoint's address, for tests that let the system pick a port. */
  healthPort(): number | undefined {
    const address = this.health?.address();
    return address && typeof address === "object" ? address.port : undefined;
  }

  /**
   * Runs before the pools close: stops taking work and lets running jobs finish, within a limit. A queue consumer waits
   * for Redis without end, so one that Redis no longer answers is cut off; its job runs again elsewhere.
   */
  async beforeApplicationShutdown() {
    this.wake.abort();
    const stopped = Promise.all([...this.loops, ...this.workers.map((worker) => worker.close())]);
    const ended = await endsWithin(stopped, this.stopLimitMs);
    this.connections.stop();
    if (!ended) {
      log.warn("Stopped before all work had finished.");
      this.connections.cut();
      await endsWithin(Promise.all(this.workers.map((worker) => worker.disconnect())), 2_000);
    }
    await new Promise<void>((resolve) => (this.health ? this.health.close(() => resolve()) : resolve()));
  }
}
