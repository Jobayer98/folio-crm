import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { healthComponents, healthSamples, healthTraffic, inboundDeliveries, incidentUpdates, incidents, type HealthComponent, type HealthState } from "@folio/database/schema/platform";
import { type SQL, type SQLWrapper, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Transaction } from "./database.js";
import { CHECK_EVERY_MS } from "./health-monitor.js";
import { OperatorDatabase } from "./operator-database.js";
import { Purges } from "./purges.js";
import { percentile } from "./traffic.js";

const DAY_MS = 86_400_000;
const STRIP_DAYS = 90;
/** Past two rounds and a little, the last measurement says nothing about now. */
const CURRENT_MS = 2 * CHECK_EVERY_MS + 60_000;
const ranges = { "24h": { steps: 24, stepMs: 3_600_000 }, "7d": { steps: 28, stepMs: 6 * 3_600_000 }, "30d": { steps: 30, stepMs: DAY_MS } } as const;
export type HealthRange = keyof typeof ranges;
const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100_000) / 1_000 : null);
const iso = (date: Date | null) => date?.toISOString() ?? null;

/** Reads what was measured. A time without measurements stays empty and is never filled with a good value. */
@Injectable()
export class HealthRecords implements OnModuleInit {
  constructor(
    @Inject(OperatorDatabase) private readonly database: OperatorDatabase,
    @Inject(Purges) private readonly purges: Purges,
  ) {}

  onModuleInit() {
    this.purges.register({ name: "platform.health-samples", purgeExpired: (limit) => this.expire(healthSamples, healthSamples.checkedAt, STRIP_DAYS + 1, limit) });
    this.purges.register({ name: "platform.health-traffic", purgeExpired: (limit) => this.expire(healthTraffic, healthTraffic.measuredAt, 35, limit) });
  }

  /** Each component as it was last measured. */
  async states(tx: Transaction, now: Date) {
    const latest = await tx
      .selectDistinctOn([healthSamples.component])
      .from(healthSamples)
      .where(sql`${healthSamples.checkedAt} > ${new Date(now.getTime() - DAY_MS)}`)
      .orderBy(healthSamples.component, desc(healthSamples.checkedAt));
    return healthComponents.map((id) => {
      const last = latest.find((row) => row.component === id);
      const current = last && now.getTime() - last.checkedAt.getTime() <= CURRENT_MS ? last : undefined;
      return { id, state: current?.state ?? ("UNKNOWN" as const), checkedAt: iso(last?.checkedAt ?? null), durationMs: current?.durationMs ?? null, errorCode: current?.errorCode ?? null };
    });
  }

  /** Each component now and over 90 days, in percent of its checks. A slow answer still counts as available. */
  async components(tx: Transaction, now: Date) {
    const today = Math.floor(now.getTime() / DAY_MS) * DAY_MS;
    const from = new Date(today - (STRIP_DAYS - 1) * DAY_MS);
    const states = await this.states(tx, now);
    const { rows } = await tx.execute<{ component: HealthComponent; day: string; checks: number; down: number; degraded: number }>(sql`
      select component, to_char(checked_at at time zone 'UTC', 'YYYY-MM-DD') as day, count(*)::int as checks,
        count(*) filter (where state = 'DOWN')::int as down, count(*) filter (where state = 'DEGRADED')::int as degraded
      from ${healthSamples} where slot is not null and checked_at >= ${from.toISOString()}::timestamptz group by 1, 2`);
    return states.map((component) => {
      const { id } = component;
      const mine = new Map(rows.filter((row) => row.component === id).map((row) => [row.day, row]));
      const days = Array.from({ length: STRIP_DAYS }, (_, index) => {
        const day = new Date(from.getTime() + index * DAY_MS).toISOString().slice(0, 10);
        const row = mine.get(day);
        const state: HealthState | null = !row ? null : row.down > 0 ? "DOWN" : row.degraded > 0 ? "DEGRADED" : "OPERATIONAL";
        return { day, state, availability: row ? share(row.checks - row.down, row.checks) : null };
      });
      const total = [...mine.values()].reduce((sum, row) => ({ checks: sum.checks + row.checks, down: sum.down + row.down }), { checks: 0, down: 0 });
      return {
        ...component,
        availability: share(total.checks - total.down, total.checks),
        days,
      };
    });
  }

  /** Requests, errors and durations of a range in even steps, and of the range as a whole. */
  async traffic(tx: Transaction, range: HealthRange, now: Date) {
    const { steps, stepMs } = ranges[range];
    const first = Math.floor(now.getTime() / stepMs) * stepMs - (steps - 1) * stepMs;
    const sums = sql.join(Array.from({ length: 11 }, (_, index) => sql.raw(`coalesce(sum(durations[${index + 1}]), 0)::int`)), sql`, `);
    const { rows } = await tx.execute<{ step: number; requests: number; errors: number; durations: number[] }>(sql`
      select floor((extract(epoch from measured_at) * 1000 - ${first}) / ${stepMs})::int as step,
        sum(requests)::int as requests, sum(errors)::int as errors, array[${sums}] as durations
      from ${healthTraffic} where measured_at >= ${new Date(first).toISOString()}::timestamptz group by 1`);
    const facts = (row: { requests: number; errors: number; durations: number[] } | undefined) => ({
      requests: row?.requests ?? 0,
      p50: row ? percentile(row.durations, 0.5) : null,
      p95: row ? percentile(row.durations, 0.95) : null,
      errorRate: row ? share(row.errors, row.requests) : null,
    });
    const series = Array.from({ length: steps }, (_, step) => ({ at: new Date(first + step * stepMs).toISOString(), ...facts(rows.find((row) => row.step === step)) }));
    const whole = rows.reduce<{ requests: number; errors: number; durations: number[] } | undefined>(
      (sum, row) => (sum ? { requests: sum.requests + row.requests, errors: sum.errors + row.errors, durations: sum.durations.map((count, index) => count + (row.durations[index] ?? 0)) } : row),
      undefined,
    );
    return { series, ...facts(whole) };
  }

  /** Deliveries that ended in a range, and the share of them that were processed. */
  async deliveries(tx: Transaction, range: HealthRange, now: Date) {
    const { steps, stepMs } = ranges[range];
    const [row] = await tx
      .select({ finished: sql<number>`count(*)::int`, processed: sql<number>`count(*) filter (where ${inboundDeliveries.status} = 'PROCESSED')::int` })
      .from(inboundDeliveries)
      .where(sql`${inboundDeliveries.processedAt} > ${new Date(now.getTime() - steps * stepMs)}`);
    return { finished: row?.finished ?? 0, success: share(row?.processed ?? 0, row?.finished ?? 0) };
  }

  async incidents(tx: Transaction, { status, offset, limit }: { status?: "open" | "resolved" | undefined; offset: number; limit: number }) {
    const where: SQL | undefined = status === "open" ? isNull(incidents.resolvedAt) : status === "resolved" ? isNotNull(incidents.resolvedAt) : undefined;
    const rows = await tx.select().from(incidents).where(where).orderBy(desc(incidents.startedAt), desc(incidents.id)).limit(limit).offset(offset);
    return { rows: rows.map(incidentView), total: await tx.$count(incidents, where) };
  }

  /** The titles of these incidents, by ID. */
  async titles(tx: Transaction, ids: readonly string[]): Promise<Map<string, string>> {
    if (ids.length === 0) return new Map();
    const rows = await tx.select({ id: incidents.id, title: incidents.title }).from(incidents).where(inArray(incidents.id, [...ids]));
    return new Map(rows.map(({ id, title }) => [id, title]));
  }

  async incident(tx: Transaction, id: string) {
    const [row] = await tx.select().from(incidents).where(eq(incidents.id, id));
    if (!row) return undefined;
    const updates = await tx.select().from(incidentUpdates).where(eq(incidentUpdates.incidentId, id)).orderBy(asc(incidentUpdates.createdAt), asc(incidentUpdates.id));
    return { ...incidentView(row), updates: updates.map((update) => ({ status: update.status, message: update.message, createdAt: update.createdAt.toISOString() })) };
  }

  private async expire(table: typeof healthSamples | typeof healthTraffic, at: SQLWrapper, days: number, limit: number): Promise<number> {
    if (!this.database.configured) return 0;
    return this.database.run(async (tx) => {
      const old = tx.select({ id: table.id }).from(table).where(sql`${at} < now() - make_interval(days => ${days})`).limit(limit);
      return (await tx.delete(table).where(inArray(table.id, old))).rowCount ?? 0;
    });
  }
}

const incidentView = (row: typeof incidents.$inferSelect) => ({
  id: row.id,
  title: row.title,
  component: row.component,
  status: row.status,
  startedAt: row.startedAt.toISOString(),
  resolvedAt: iso(row.resolvedAt),
});
