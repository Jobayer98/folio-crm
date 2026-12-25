import type { OperatorHealthRange, OperatorIncidentsPage } from "@folio/contracts/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { HealthMonitor, HealthRecords, JobBoard, OperatorDatabase, notFound } from "../platform/public.js";
import type { Source } from "./http.js";
import { pageOf } from "./list.js";
import { writeLog, type LogActor } from "./log.js";

/** System health for staff: from measurements only, and unknown where there are none (BR-OPS-038). */
@Injectable()
export class SystemHealth {
  constructor(
    @Inject(HealthRecords) private readonly records: HealthRecords,
    @Inject(HealthMonitor) private readonly monitor: HealthMonitor,
    @Inject(JobBoard) private readonly board: JobBoard,
    @Inject(OperatorDatabase) private readonly database: OperatorDatabase,
  ) {}

  async overview(range: OperatorHealthRange) {
    const now = new Date();
    const [stored, queues] = await Promise.all([
      this.database.run(async (tx) => ({
        components: await this.records.components(tx, now),
        traffic: await this.records.traffic(tx, range, now),
        deliveries: await this.records.deliveries(tx, range, now),
        open: await this.records.incidents(tx, { status: "open", offset: 0, limit: 10 }),
      })),
      this.queues(),
    ]);
    const { components, traffic, deliveries, open } = stored;
    return {
      data: {
        range,
        ...verdict(components),
        components,
        metrics: {
          availability: components.find(({ id }) => id === "api")?.availability ?? null,
          requests: traffic.requests,
          latencyP50: traffic.p50,
          latencyP95: traffic.p95,
          errorRate: traffic.errorRate,
          deliveries: deliveries.finished,
          deliverySuccess: deliveries.success,
          ...queues,
        },
        series: traffic.series,
        openIncidents: open.rows,
      },
    };
  }

  /** What the bar above every page shows. */
  async status() {
    const [stored, deadJobs] = await Promise.all([
      this.database.run(async (tx) => ({ components: await this.records.states(tx, new Date()), open: await this.records.incidents(tx, { status: "open", offset: 0, limit: 1 }) })),
      this.deadJobs(),
    ]);
    return { data: { ...verdict(stored.components), openIncidents: stored.open.total, deadJobs } };
  }

  /** Null while Redis is away. */
  async deadJobs(): Promise<number | null> {
    return this.board.counts().then(
      (counts) => counts.reduce((sum, queue) => sum + queue.dead, 0),
      () => null,
    );
  }

  async incidents({ status, ...page }: OperatorIncidentsPage) {
    const { offset, limit } = pageOf(page);
    const { rows, total } = await this.database.run((tx) => this.records.incidents(tx, { status, offset, limit }));
    return { data: rows, total, more: false };
  }

  async incident(id: string) {
    const incident = await this.database.run((tx) => this.records.incident(tx, id));
    if (!incident) throw notFound();
    return { data: incident };
  }

  /** Checks now what this process can check; the email provider is checked by the workers alone. */
  async check(actor: LogActor, source: Source): Promise<void> {
    const samples = await this.monitor.round("api", null);
    await this.database.run((tx) => writeLog(tx, "SUCCESS", { actor, source, action: "health.check", details: Object.fromEntries(samples.map(({ component, state }) => [component, state])) }));
  }

  /** Null for each value while Redis is away: the rest of the page still says something. */
  private async queues() {
    try {
      const [counts, finished] = await Promise.all([this.board.counts(), this.board.read(["events", "jobs"], ["completed", "failed", "dead"])]);
      const mail = this.board.mailNames();
      const emails = finished.jobs.filter((job) => mail.has(job.name));
      const sent = emails.filter((job) => job.status === "completed").length;
      return {
        waitingJobs: counts.reduce((sum, queue) => sum + queue.pending + queue.delayed + queue.running, 0),
        deadJobs: counts.reduce((sum, queue) => sum + queue.dead, 0),
        emails: emails.length,
        emailSuccess: emails.length ? Math.round((sent / emails.length) * 100_000) / 1_000 : null,
      };
    } catch {
      return { waitingJobs: null, deadJobs: null, emails: null, emailSuccess: null };
    }
  }
}

/** The platform is as well as its worst component; what is not measured is never called healthy. */
export function verdict(components: ReadonlyArray<{ state: "OPERATIONAL" | "DEGRADED" | "DOWN" | "UNKNOWN"; checkedAt: string | null }>) {
  const status = (["DOWN", "DEGRADED", "UNKNOWN"] as const).find((state) => components.some((component) => component.state === state)) ?? ("OPERATIONAL" as const);
  return { status, checkedAt: components.reduce<string | null>((last, { checkedAt }) => (checkedAt && (!last || checkedAt > last) ? checkedAt : last), null) };
}
