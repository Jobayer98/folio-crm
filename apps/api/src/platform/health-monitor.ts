import { Inject, Injectable, type BeforeApplicationShutdown } from "@nestjs/common";
import { healthSamples, healthTraffic, inboundDeliveries, incidentUpdates, incidents, type HealthComponent, type HealthState, type IncidentStatus } from "@folio/database/schema/platform";
import { and, desc, eq, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { Database, type Transaction } from "./database.js";
import { endsWithin } from "./ends-within.js";
import { failureCode } from "./failure.js";
import { queueNames } from "./job-board.js";
import { log } from "./log.js";
import { MailSender } from "./mail.js";
import { OperatorDatabase } from "./operator-database.js";
import { JobQueues } from "./queues.js";
import { RedisConnection } from "./redis.js";
import { SafeHttp, SafeHttpError } from "./safe-http.js";
import { giveBackTraffic, takeTraffic } from "./traffic.js";

export const CHECK_EVERY_MS = 5 * 60_000;
/** A sign of life of a process, and how long the last one counts. */
const TICK_MS = 30_000;
const SEEN_SECONDS = 90;
/** At a deployment everything starts at the same time, and what is still starting is not down. */
const FIRST_CHECK_MS = 60_000;
/** An answer slower than this is a component in trouble. */
const SLOW_MS = 2_000;
const LATE_JOB_SECONDS = 300;
const STOP_LIMIT_MS = 2_000;
/** Rounds kept while the database is away: a day of them. */
const MAX_KEPT = 288;

type Process = "api" | "worker";
export interface Sample {
  component: HealthComponent;
  state: HealthState;
  durationMs: number | null;
  errorCode: string | null;
}
interface Round {
  checkedAt: Date;
  slot: Date | null;
  samples: Sample[];
}

const titles: Record<HealthComponent, string> = {
  api: "The API is not answering",
  web: "The web app is not answering",
  postgres: "PostgreSQL is not answering",
  redis: "Redis is not answering",
  workers: "No worker is running",
  email: "The email provider is not answering",
  webhooks: "Webhook processing is failing",
};
const seenKey = (process: Process) => `health:seen:${process}`;

/**
 * Measures the platform's components (BR-OPS-038). Every process does the same round; the first to store a slot wins,
 * so a round is missing only when all of them are gone. What cannot be measured from here gives no sample, never a good
 * one. Does nothing where the console is not set up.
 */
@Injectable()
export class HealthMonitor implements BeforeApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private stopped = false;
  private lastSlot = 0;
  private readonly kept: Round[] = [];

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(OperatorDatabase) private readonly records: OperatorDatabase,
    @Inject(RedisConnection) private readonly redis: RedisConnection,
    @Inject(JobQueues) private readonly queues: JobQueues,
    @Inject(MailSender) private readonly mail: MailSender,
    @Inject(SafeHttp) private readonly http: SafeHttp,
  ) {}

  /** Starts the rounds of this process. `ready` says whether it can do its work, which is what its sign of life means. */
  start(process: Process, ready: () => Promise<boolean>) {
    if (!this.records.configured) return;
    const begun = Date.now();
    let lastTraffic = begun;
    const tick = async () => {
      if (await ready().catch(() => false)) await this.seen(process);
      if (Date.now() - begun < FIRST_CHECK_MS) return;
      const slot = Math.floor(Date.now() / CHECK_EVERY_MS) * CHECK_EVERY_MS;
      if (slot !== this.lastSlot) {
        this.lastSlot = slot;
        await this.round(process, new Date(slot));
      }
      if (process === "api" && Date.now() - lastTraffic >= 60_000) {
        lastTraffic = Date.now();
        await this.storeTraffic();
      }
    };
    const next = () => {
      if (this.stopped) return;
      this.running = tick()
        .catch((error: unknown) => log.warn("Health could not be measured.", { errorCode: failureCode(error) }))
        .finally(() => {
          if (!this.stopped) this.timer = setTimeout(next, TICK_MS).unref();
        });
    };
    next();
  }

  /** Records that a process of this kind is alive and working. */
  async seen(process: Process): Promise<void> {
    await this.redis.client.set(seenKey(process), new Date().toISOString(), "EX", SEEN_SECONDS).catch(() => {});
  }

  /** Checks everything this process can and stores it; what cannot be stored now is stored after the next round. */
  async round(process: Process, slot: Date | null, checkedAt = new Date()): Promise<Sample[]> {
    const samples = await this.measure(process);
    this.kept.push({ checkedAt, slot, samples });
    if (this.kept.length > MAX_KEPT) this.kept.shift();
    while (this.kept[0]) {
      await this.store(this.kept[0]);
      this.kept.shift();
    }
    return samples;
  }

  async measure(process: Process): Promise<Sample[]> {
    const found = await Promise.all([
      this.alive("api", "api"),
      this.web(),
      timed("postgres", () => this.database.ping()),
      timed("redis", () => this.redis.client.ping()),
      this.workers(),
      // Only the worker knows the provider's login.
      process === "worker" ? timed("email", () => this.mail.verify()) : null,
      this.webhooks(),
    ]);
    return found.filter((sample) => sample !== null);
  }

  async storeTraffic(measuredAt = new Date()): Promise<void> {
    const traffic = takeTraffic();
    if (!traffic) return;
    try {
      await this.records.run((tx) => tx.insert(healthTraffic).values({ measuredAt, ...traffic }));
    } catch (error) {
      giveBackTraffic(traffic);
      throw error;
    }
  }

  private async alive(component: HealthComponent, process: Process): Promise<Sample | null> {
    try {
      const seen = await this.redis.client.get(seenKey(process));
      return seen ? sample(component, "OPERATIONAL") : sample(component, "DOWN", "NO_SIGN_OF_LIFE");
    } catch {
      return null; // Without Redis nobody can tell.
    }
  }

  private async workers(): Promise<Sample | null> {
    const alive = await this.alive("workers", "worker");
    if (alive?.state !== "OPERATIONAL") return alive;
    try {
      const waits = await Promise.all(queueNames.map((queue) => this.queues.backlog(queue)));
      return waits.some(({ oldestSeconds }) => oldestSeconds > LATE_JOB_SECONDS) ? sample("workers", "DEGRADED", "JOBS_LATE") : alive;
    } catch {
      return null;
    }
  }

  /**
   * The web app at the address people use. The safe client reaches public addresses over HTTPS only, so on a private
   * or local one it stays unmeasured.
   */
  private async web(): Promise<Sample | null> {
    const origin = process.env.WEB_ORIGIN;
    if (!origin || !URL.canParse(origin)) return null;
    const started = Date.now();
    try {
      const { status } = await this.http.request({ provider: "folio-web", allowedHosts: [new URL(origin).hostname], timeoutMs: 10_000 }, { method: "GET", url: `${origin}/` });
      return status >= 500 ? sample("web", "DOWN", `HTTP_${status}`, Date.now() - started) : answered("web", Date.now() - started);
    } catch (error) {
      const down = error instanceof SafeHttpError && ["TIMEOUT", "UPSTREAM_ERROR", "CIRCUIT_OPEN"].includes(error.code);
      return down ? sample("web", "DOWN", error.code, Date.now() - started) : null;
    }
  }

  /** What happened to the deliveries of the last hour, and whether older ones still wait. */
  private async webhooks(): Promise<Sample | null> {
    try {
      const [row] = await this.records.run((tx) =>
        tx
          .select({
            finished: sql<number>`count(*) filter (where ${inboundDeliveries.processedAt} > now() - interval '1 hour')::int`,
            failed: sql<number>`count(*) filter (where ${inboundDeliveries.status} = 'FAILED' and ${inboundDeliveries.processedAt} > now() - interval '1 hour')::int`,
            late: sql<number>`count(*) filter (where ${inboundDeliveries.status} = 'RECEIVED' and ${inboundDeliveries.receivedAt} < now() - interval '15 minutes')::int`,
          })
          .from(inboundDeliveries)
          .where(sql`${inboundDeliveries.receivedAt} > now() - interval '1 day'`),
      );
      if (!row) return null;
      if (row.failed >= 5 && row.failed * 2 >= row.finished) return sample("webhooks", "DOWN", "DELIVERIES_FAIL");
      if (row.failed * 10 > row.finished) return sample("webhooks", "DEGRADED", "DELIVERIES_FAIL");
      return row.late > 0 ? sample("webhooks", "DEGRADED", "DELIVERIES_LATE") : sample("webhooks", "OPERATIONAL");
    } catch {
      return null;
    }
  }

  private async store({ checkedAt, slot, samples }: Round) {
    if (samples.length === 0) return;
    await this.records.run(async (tx) => {
      // Two processes storing one after the other see each other's samples, so an incident opens once.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended('health-incidents', 0))`);
      for (const one of samples) {
        const stored = await tx.insert(healthSamples).values({ ...one, checkedAt, slot }).onConflictDoNothing().returning({ id: healthSamples.id });
        // A check somebody asked for is shown, and does not count towards an incident: pressing twice proves nothing.
        if (slot && stored.length > 0) await follow(tx, one, checkedAt);
      }
    });
  }

  async beforeApplicationShutdown() {
    this.stopped = true;
    clearTimeout(this.timer);
    // A check waits up to ten seconds for an answer from outside. The process does not wait for that to stop.
    if (this.running) await endsWithin(this.running, STOP_LIMIT_MS);
  }
}

const sample = (component: HealthComponent, state: HealthState, errorCode: string | null = null, durationMs: number | null = null): Sample => ({ component, state, durationMs, errorCode });
const answered = (component: HealthComponent, durationMs: number) => (durationMs > SLOW_MS ? sample(component, "DEGRADED", "SLOW", durationMs) : sample(component, "OPERATIONAL", null, durationMs));

async function timed(component: HealthComponent, check: () => Promise<unknown>): Promise<Sample> {
  const started = Date.now();
  try {
    await check();
    return answered(component, Date.now() - started);
  } catch (error) {
    return sample(component, "DOWN", failureCode(error), Date.now() - started);
  }
}

/** Two failed checks in a row open an incident, the first good one after it is watched, and the second closes it. */
async function follow(tx: Transaction, { component, state }: Sample, at: Date) {
  const [open] = await tx.select().from(incidents).where(and(eq(incidents.component, component), isNull(incidents.resolvedAt)));
  const move = async (id: string, status: IncidentStatus, message: string) => {
    await tx.update(incidents).set({ status, resolvedAt: status === "RESOLVED" ? at : null }).where(eq(incidents.id, id));
    await tx.insert(incidentUpdates).values({ incidentId: id, status, message, createdAt: at });
  };
  if (state !== "DOWN") {
    if (open?.status === "MONITORING") await move(open.id, "RESOLVED", "Two checks in a row were good.");
    else if (open) await move(open.id, "MONITORING", "The last check was good. Watching the next one.");
    return;
  }
  if (open) {
    if (open.status === "MONITORING") await move(open.id, "INVESTIGATING", "The check failed again.");
    return;
  }
  const [before] = await tx
    .select({ state: healthSamples.state, checkedAt: healthSamples.checkedAt })
    .from(healthSamples)
    .where(and(eq(healthSamples.component, component), isNotNull(healthSamples.slot), lt(healthSamples.checkedAt, at)))
    .orderBy(desc(healthSamples.checkedAt))
    .limit(1);
  if (before?.state !== "DOWN" || at.getTime() - before.checkedAt.getTime() > 3 * CHECK_EVERY_MS) return;
  const [created] = await tx.insert(incidents).values({ component, title: titles[component], status: "INVESTIGATING", startedAt: before.checkedAt }).returning({ id: incidents.id });
  if (created) await tx.insert(incidentUpdates).values({ incidentId: created.id, status: "INVESTIGATING", message: "Two checks in a row failed.", createdAt: at });
}
