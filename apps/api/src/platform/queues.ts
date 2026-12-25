import { Injectable, type OnApplicationShutdown } from "@nestjs/common";
import { readRuntimeEnv } from "@folio/config/env";
import { Queue, type RedisOptions } from "bullmq";
import { StandaloneConnector } from "ioredis/built/connectors/index.js";
import type { EventJob } from "./consumer.js";
import { endsWithin } from "./ends-within.js";

export const EVENT_QUEUE = "events";
export const JOB_QUEUE = "jobs";
/** Jobs that work for minutes. They have few slots of their own, so short jobs such as reminders never wait for them. */
export const LONG_JOB_QUEUE = "long-jobs";
export type QueueName = typeof EVENT_QUEUE | typeof JOB_QUEUE | typeof LONG_JOB_QUEUE;
const CONNECT_LIMIT_MS = 2_500;
/** A Redis that answers says goodbye in milliseconds; past this the connection is cut instead. */
const CLOSE_LIMIT_MS = 1_000;
/** How long a cut connection waits for Redis to close its side before the socket is destroyed. */
const DISCONNECT_LIMIT_MS = 500;
/** Retries of a failed job: 5 s doubling up to 5 minutes, plus up to a fifth of jitter so retries spread out. */
export const ATTEMPTS = 5;
export const RETRY_BASE_MS = 5_000;
const RETRY_CAP_MS = 5 * 60_000;

export function retryDelay(attemptsMade: number, baseMs = RETRY_BASE_MS) {
  const delay = Math.min(RETRY_CAP_MS, baseMs * 2 ** Math.max(0, attemptsMade - 1));
  return Math.round(delay * (1 + Math.random() * 0.2));
}

/**
 * BullMQ blocks on some commands, so it gets connections of its own, never the shared command client. Once `stopped`
 * says so they no longer reconnect: a connection closed while it was reconnecting would go on for ever and keep the
 * process alive.
 */
export function queueConnection(role: "producer" | "worker", stopped: () => boolean): RedisOptions {
  const { host, port, password } = readRuntimeEnv(process.env).redis;
  const shared = {
    host,
    port,
    password,
    connectTimeout: 2000,
    disconnectTimeout: DISCONNECT_LIMIT_MS,
    retryStrategy: (times: number) => (stopped() ? null : Math.min(times * 200, 2000)),
  };
  return role === "worker"
    ? { ...shared, maxRetriesPerRequest: null }
    : // A producer fails fast while Redis is away: the outbox and reconciliation queue the work again later.
      { ...shared, maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: 2500 };
}

type Socket = Awaited<ReturnType<StandaloneConnector["connect"]>>;

/**
 * The connections of the queue consumers. BullMQ cuts a connection only once Redis has greeted it, so one made just
 * before Redis stopped answering would stay open for ever and keep the process alive. Their sockets are kept here to be
 * cut directly.
 */
export class ConsumerConnections {
  private readonly sockets = new Set<Socket>();
  private stopped = false;

  options(): RedisOptions {
    const keep = (socket: Socket) => this.keep(socket);
    class Connector extends StandaloneConnector {
      override async connect(...args: Parameters<StandaloneConnector["connect"]>) {
        return keep(await super.connect(...args));
      }
    }
    return { ...queueConnection("worker", () => this.stopped), Connector: Connector as RedisOptions["Connector"] };
  }

  /** From now on a connection that ends is not made again. */
  stop(): void {
    this.stopped = true;
  }

  /** Ends every connection, whatever state it is in. */
  cut(): void {
    this.stop();
    for (const socket of this.sockets) socket.destroy();
  }

  private keep(socket: Socket): Socket {
    // A try that had begun when the others were cut.
    if (this.stopped) return socket.destroy();
    this.sockets.add(socket);
    socket.once("close", () => this.sockets.delete(socket));
    return socket;
  }
}

/** One piece of scheduled work. `jobId` is stable, so asking twice for the same work queues it once. */
export interface ScheduledJob {
  name: string;
  jobId: string;
  runAt: Date;
  data: Record<string, string | number>;
  /** It may work for minutes: it goes to the queue of long jobs. */
  long?: boolean;
}

const queueOf = (job: ScheduledJob) => (job.long ? LONG_JOB_QUEUE : JOB_QUEUE);

const keep = {
  attempts: ATTEMPTS,
  backoff: { type: "custom" },
  // Completed jobs stay a day so a repeated job ID is ignored; processed markers take over after that.
  removeOnComplete: { age: 24 * 60 * 60 },
  // Failed jobs stay visible to operators.
  removeOnFail: false,
} as const;

/**
 * Closes the queue. A Redis that does not answer the goodbye would leave the connection open, and the process with
 * it, so after the limit the connection is cut.
 */
async function closeQueue(queue: Queue): Promise<void> {
  let closed = false;
  await endsWithin(queue.close().then(() => { closed = true; }), CLOSE_LIMIT_MS);
  if (!closed) await endsWithin(queue.disconnect(), CLOSE_LIMIT_MS);
}

/** Adds work to the queues. Every method throws when Redis is away; callers rely on reconciliation, not on retries here. */
@Injectable()
export class JobQueues implements OnApplicationShutdown {
  private readonly queues = new Map<string, Queue>();
  private stopped = false;

  queue(name: QueueName) {
    let queue = this.queues.get(name);
    if (!queue) {
      queue = new Queue(name, {
        connection: queueConnection("producer", () => this.stopped),
        defaultJobOptions: keep,
      });
      queue.on("error", () => {}); // Command failures surface to each caller.
      this.queues.set(name, queue);
    }
    return queue;
  }

  /**
   * The queue once it is connected. BullMQ waits for a first connection without limit, so the wait is bounded here; it
   * goes on in the background and a later call finds the connection made.
   */
  async connected(name: QueueName): Promise<Queue> {
    const queue = this.queue(name);
    let timer: NodeJS.Timeout | undefined;
    const tooLong = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error("The queue is not connected."), { code: "QUEUE_UNAVAILABLE" })), CONNECT_LIMIT_MS);
    });
    const ready = queue.waitUntilReady().catch((error: unknown) => {
      // A queue whose setup failed never recovers by itself: the next call starts a new one.
      if (this.queues.get(name) === queue) {
        this.queues.delete(name);
        void closeQueue(queue);
      }
      throw error;
    });
    try {
      await Promise.race([ready, tooLong]);
      return queue;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Queues a handler for an event; the same event and handler again are ignored while the job is known. */
  async addEvent(job: EventJob): Promise<void> {
    await (await this.connected(EVENT_QUEUE)).add(job.handler, job, { jobId: `${job.eventId}.${job.handler}` });
  }

  /**
   * Queues the job unless it is still waiting, delayed or running. A finished one is replaced: the caller knows from
   * the database that its work was not done. Returns whether it was queued.
   */
  async restoreEvent(job: EventJob): Promise<boolean> {
    const queue = await this.connected(EVENT_QUEUE);
    if (!(await this.clearFinished(queue, `${job.eventId}.${job.handler}`))) return false;
    await this.addEvent(job);
    return true;
  }

  async schedule(job: ScheduledJob): Promise<void> {
    await (await this.connected(queueOf(job))).add(job.name, job.data, { jobId: job.jobId, delay: Math.max(0, job.runAt.getTime() - Date.now()) });
  }

  /** `schedule`, but only when the job is not already waiting, delayed or running. */
  async restore(job: ScheduledJob): Promise<boolean> {
    if (!(await this.clearFinished(await this.connected(queueOf(job)), job.jobId))) return false;
    await this.schedule(job);
    return true;
  }

  /**
   * Registers work that repeats on a UTC cron expression; registering it again changes nothing. A run that came due
   * while no worker was there is kept and runs late: BullMQ would replace it with the next one.
   */
  async repeat(name: string, cron: string): Promise<void> {
    const queue = await this.connected(JOB_QUEUE);
    const known = await queue.getJobScheduler(name);
    if (known?.next && known.next <= Date.now() && known.pattern === cron) {
      const state = await (await queue.getJob(`repeat:${name}:${known.next}`))?.getState();
      if (state === "delayed" || state === "waiting" || state === "active") return;
    }
    await queue.upsertJobScheduler(name, { pattern: cron, tz: "UTC" }, { name, data: {} });
  }

  /** Jobs that are due and not started, and how long the oldest has waited. Delayed jobs are not late. */
  async backlog(name: QueueName): Promise<{ waiting: number; oldestSeconds: number }> {
    const queue = await this.connected(name);
    const [waiting, [oldest]] = await Promise.all([queue.getWaitingCount(), queue.getWaiting(0, 0)]);
    const since = oldest ? oldest.timestamp + (oldest.delay ?? 0) : undefined;
    return { waiting, oldestSeconds: since ? Math.max(0, (Date.now() - since) / 1000) : 0 };
  }

  /** False while the job still has a run ahead of it. */
  private async clearFinished(queue: Queue, jobId: string): Promise<boolean> {
    const existing = await queue.getJob(jobId);
    if (!existing) return true;
    const state = await existing.getState();
    if (state !== "completed" && state !== "failed" && state !== "unknown") return false;
    await existing.remove();
    return true;
  }

  async onApplicationShutdown() {
    this.stopped = true;
    await Promise.all([...this.queues.values()].map(closeQueue));
  }
}
