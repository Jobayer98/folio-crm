import { Inject, Injectable, type BeforeApplicationShutdown } from "@nestjs/common";
import { Database } from "./database.js";
import { dropGauge, gauge } from "./metrics.js";
import { EVENT_QUEUE, JOB_QUEUE, JobQueues, LONG_JOB_QUEUE } from "./queues.js";
import { RedisConnection } from "./redis.js";
import { OutboxRelay, RelayDatabase } from "./relay.js";

/**
 * Gauges that describe one thing from two sides take both values from one reading. Two readings a moment apart could
 * report no waiting events and an old one in the same scrape.
 */
function sharedRead<T>(read: () => Promise<T>): () => Promise<T> {
  let running: Promise<T> | undefined;
  return () => {
    running ??= read().finally(() => {
      running = undefined;
    });
    return running;
  };
}

/** The values read when the metrics are scraped. Each process registers its own once it has started. */
@Injectable()
export class ServiceGauges implements BeforeApplicationShutdown {
  private readonly names: string[] = [];

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(RelayDatabase) private readonly relayDatabase: RelayDatabase,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
    @Inject(OutboxRelay) private readonly relay: OutboxRelay,
    @Inject(JobQueues) private readonly queues: JobQueues,
  ) {}

  api() {
    this.shared(this.apiReady);
  }

  /** Whether the API can serve: what it depends on answers. */
  readonly apiReady = async () => {
    await Promise.all([this.database.ping(), this.redis.client.ping()]);
    return true;
  };

  worker(ready: () => Promise<boolean>) {
    this.shared(ready);
    const outbox = sharedRead(() => this.relay.backlog());
    this.gauge("folio_outbox_pending", "Events committed and not queued yet", [], async (g) => g.set((await outbox()).pending));
    this.gauge("folio_outbox_oldest_pending_seconds", "Age of the oldest event not queued yet", [], async (g) => g.set((await outbox()).oldestSeconds));
    const queues = ([EVENT_QUEUE, JOB_QUEUE, LONG_JOB_QUEUE] as const).map((queue) => ({ queue, read: sharedRead(() => this.queues.backlog(queue)) }));
    this.gauge("folio_queue_waiting", "Due jobs no worker has started", ["queue"], async (g) => {
      for (const { queue, read } of queues) g.set({ queue }, (await read()).waiting);
    });
    this.gauge("folio_queue_oldest_waiting_seconds", "How long the oldest due job has waited", ["queue"], async (g) => {
      for (const { queue, read } of queues) g.set({ queue }, (await read()).oldestSeconds);
    });
  }

  /** A scrape after this would reach for closed connections and open them again. */
  beforeApplicationShutdown() {
    for (const name of this.names.splice(0)) dropGauge(name);
  }

  private gauge: typeof gauge = (name, ...rest) => {
    this.names.push(name);
    gauge(name, ...rest);
  };

  private shared(ready: () => Promise<boolean>) {
    this.gauge("folio_ready", "1 while the process and what it depends on answer", [], async (g) => g.set((await ready().catch(() => false)) ? 1 : 0));
    this.gauge("folio_db_pool_connections", "PostgreSQL connections, and requests waiting for one", ["pool", "state"], (g) => {
      for (const [pool, counts] of [["app", this.database.connections()], ["relay", this.relayDatabase.connections()]] as const) {
        for (const [state, count] of Object.entries(counts ?? {})) g.set({ pool, state }, count);
      }
    });
  }
}
