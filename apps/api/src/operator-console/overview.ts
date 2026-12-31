import type { OperatorOverviewRange, OperatorPermission } from "@folio/contracts/operator-console";
import {
  operatorAuditLogs as logs, operatorBusinessLives as lives, operatorInvoices as invoices, operatorSubscriptions as subscriptions, operatorUsers as users, subscriptionStatistics as history, workspaceStatistics as daily,
} from "@folio/database/schema/operator-console";
import { Inject, Injectable } from "@nestjs/common";
import { type SQL, and, eq, notInArray, sql } from "drizzle-orm";
import { HealthRecords, OperatorDatabase, notFound, toCsv, type Transaction } from "../platform/public.js";
import { BillingRecords } from "./billing.js";
import { Businesses } from "./businesses.js";
import { SystemHealth, verdict } from "./health.js";
import type { Source } from "./http.js";
import { writeLog, type LogActor } from "./log.js";
import type { OperatorOverview } from "./overview-types.js";
import { DAY_MS, type Range, dayOf, major, monthsUntil, rangeOf } from "./periods.js";
import { Plans } from "./plans.js";
import type { OperatorContext } from "./sign-in.js";
import { planFigures } from "./subscription-statistics.js";
import { SupportAccessRequests } from "./support-access.js";
import { Tickets } from "./tickets.js";
import { Users } from "./users.js";

const LATEST = 6;
const FOUND = 5;

const at = (time: number) => sql`${new Date(time).toISOString()}::timestamptz`;

/**
 * The whole platform on one page. Each part is there only for those who may see its area: what a role does not include is
 * not in the answer at all. A figure that nobody measured is null, never zero.
 */
@Injectable()
export class Overview {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(HealthRecords) private readonly records: HealthRecords,
    @Inject(SystemHealth) private readonly health: SystemHealth,
    @Inject(Businesses) private readonly businesses: Businesses,
    @Inject(Users) private readonly users: Users,
    @Inject(Plans) private readonly plans: Plans,
    @Inject(BillingRecords) private readonly billing: BillingRecords,
    @Inject(Tickets) private readonly tickets: Tickets,
    @Inject(SupportAccessRequests) private readonly access: SupportAccessRequests,
  ) {}

  async get(query: OperatorOverviewRange, { permissions }: Pick<OperatorContext, "permissions">): Promise<{ data: OperatorOverview }> {
    const now = new Date();
    const range = rangeOf(query, now);
    const figures = await this.figures(range, permissions, now);
    const data: OperatorOverview = { ...figures, attention: {} };
    if (permissions.has("businesses.view")) data.latestBusinesses = (await this.businesses.list({ sort: "-registered", page: 1, limit: LATEST })).data;
    if (figures.subscriptions) {
      data.attention.pastDue = figures.subscriptions.plans.reduce((sum, plan) => sum + plan.pastDue, 0);
      data.attention.trialsEnding = figures.subscriptions.plans.reduce((sum, plan) => sum + plan.trialsEnding, 0);
    }
    if (permissions.has("operations.view")) {
      const [stored, deadJobs] = await Promise.all([
        this.console.run(async (tx) => ({ components: await this.records.components(tx, now), open: await this.records.incidents(tx, { status: "open", offset: 0, limit: 10 }) })),
        this.health.deadJobs(),
      ]);
      data.health = { ...verdict(stored.components), components: stored.components.map(({ id, state, availability }) => ({ id, state, availability })) };
      data.attention.incidents = stored.open.rows;
      data.attention.deadJobs = deadJobs;
    }
    if (permissions.has("support.view")) {
      data.attention.unassignedTickets = await this.tickets.waiting();
      data.attention.accessRequests = await this.access.waiting();
    }
    if (permissions.has("audit.view")) data.latestActions = await this.console.run(latestActions);
    return { data };
  }

  /** The figures alone, from the database: also what the weekly summary says. */
  async figures(range: Range, permissions: ReadonlySet<OperatorPermission>, now = new Date()): Promise<Omit<OperatorOverview, "attention">> {
    return this.console.run(async (tx) => {
      const { from, to, days } = range;
      const found: Omit<OperatorOverview, "attention"> = { generatedAt: now.toISOString(), range: { from, to, days, comparedFrom: dayOf(range.before), comparedTo: dayOf(range.start - DAY_MS) } };
      if (permissions.has("businesses.view")) found.businesses = await businessFigures(tx, range, now);
      const billing = permissions.has("billing.view");
      if (billing || permissions.has("subscriptions.view")) {
        const paid = await subscriptionFigures(tx, range, now);
        if (permissions.has("subscriptions.view")) found.subscriptions = paid.subscriptions;
        if (billing) found.revenue = paid.revenue;
      }
      if (permissions.has("users.view")) found.users = await userFigures(tx, range);
      return found;
    });
  }

  /** The figures as CSV, and the record that they were taken out, in one step after they were read. */
  async export(query: OperatorOverviewRange, actor: OperatorContext & LogActor, source: Source) {
    const range = rangeOf(query);
    const { businesses, subscriptions, revenue, users: people } = await this.figures(range, actor.permissions);
    const row = (name: string, { value, before }: { value: number | null; before: number | null }) => [name, value === null ? "" : String(value), before === null ? "" : String(before)];
    const rows = [
      ...(businesses ? [row("Total businesses", businesses.total), row("Active businesses", businesses.active), row("New registrations", businesses.registered)] : []),
      ...(subscriptions ? [row("Active subscriptions", subscriptions.active), row("Trials", subscriptions.trialing), row("Past-due subscriptions", subscriptions.pastDue)] : []),
      ...(revenue?.currencies ?? []).map(({ currency, mrr }) => row(`MRR (${currency})`, { value: major(mrr.value, currency), before: major(mrr.before, currency) })),
      ...(people ? [row("Total users", { value: people.total, before: null }), row("Active users", { value: people.active, before: null })] : []),
    ];
    await this.console.run((tx) => writeLog(tx, "SUCCESS", { actor, source, action: "overview.export", details: { rows: rows.length, from: range.from, to: range.to } }));
    return { csv: toCsv([["Figure", `${range.from} to ${range.to}`, `${dayOf(range.before)} to ${dayOf(range.start - DAY_MS)}`], ...rows]), rows: rows.length, complete: true };
  }

  /** The first matches among what the operator may see. */
  async search(search: string, { permissions }: Pick<OperatorContext, "permissions">) {
    const page = { search, page: 1, limit: FOUND };
    return {
      data: {
        ...(permissions.has("businesses.view") && {
          businesses: (await this.businesses.list({ ...page, sort: "name" })).data.map(({ id, name, status, owner }) => ({ id, name, status, ownerEmail: owner?.email ?? null })),
        }),
        ...(permissions.has("users.view") && { users: (await this.users.list({ ...page, sort: "name" })).data.map(({ id, name, email, status }) => ({ id, name, email, status })) }),
        ...(permissions.has("plans.view") && { plans: (await this.plans.list({ ...page, sort: "name" })).data.map(({ code, name, status }) => ({ code, name, status })) }),
        ...(permissions.has("billing.view") && { invoices: await this.billing.find(search, FOUND) }),
        ...(permissions.has("support.view") && {
          tickets: (await this.tickets.list({ ...page, sort: "-updated" })).data.map(({ id, number, subject, status, business }) => ({ id, number, subject, status, businessName: business.name })),
        }),
      },
    };
  }
}

async function businessFigures(tx: Transaction, range: Range, now: Date): Promise<NonNullable<OperatorOverview["businesses"]>> {
  const [start, end, before] = [at(range.start), at(range.end), at(range.before)];
  const count = (condition: SQL) => sql<number>`count(*) filter (where ${condition})::int`;
  const existing = (then: SQL) => sql`${lives.registeredAt} < ${then} and (${lives.erasedAt} is null or ${lives.erasedAt} >= ${then})`;
  const activeIn = (since: SQL, until: SQL) =>
    sql`exists (select 1 from ${daily} where ${daily.workspaceId} = ${lives.id} and ${daily.lastActivityAt} >= ${since} and ${daily.lastActivityAt} < ${until})`;
  const [found] = await tx
    .select({
      total: count(existing(end)),
      totalBefore: count(existing(start)),
      registered: count(sql`${lives.registeredAt} >= ${start} and ${lives.registeredAt} < ${end}`),
      registeredBefore: count(sql`${lives.registeredAt} >= ${before} and ${lives.registeredAt} < ${start}`),
      active: count(activeIn(start, end)),
      activeBefore: count(activeIn(before, start)),
    })
    .from(lives);
  const [first] = await tx.select({ day: sql<string | null>`min(${daily.day})::text` }).from(daily);
  if (!found) throw notFound();
  // Each day notes the latest activity until then. Before the first day nobody looked.
  const measured = (since: number) => first?.day != null && first.day <= dayOf(since);
  const months = monthsUntil(now);
  const perMonth = async (moment: typeof lives.registeredAt | typeof lives.erasedAt) => {
    const month = sql<string>`to_char(${moment} at time zone 'UTC', 'YYYY-MM')`;
    const rows = await tx.select({ month, count: sql<number>`count(*)::int` }).from(lives).where(sql`${moment} >= ${at(months[0] as number)}`).groupBy(sql`1`);
    return new Map(rows.map((row) => [row.month, row.count]));
  };
  const [gained, lost] = [await perMonth(lives.registeredAt), await perMonth(lives.erasedAt)];
  return {
    total: { value: found.total, before: found.totalBefore },
    active: { value: range.current || measured(range.start) ? found.active : null, before: measured(range.before) ? found.activeBefore : null },
    registered: { value: found.registered, before: found.registeredBefore },
    months: months.map(dayOf).map((day) => ({ month: day.slice(0, 7), gained: gained.get(day.slice(0, 7)) ?? 0, lost: lost.get(day.slice(0, 7)) ?? 0 })),
  };
}

/** Now from the subscriptions themselves, any other day from the note of how that day ended. */
async function subscriptionFigures(tx: Transaction, range: Range, now: Date) {
  const plans = await planFigures(tx);
  // What the open invoices of past-due subscriptions still ask for.
  const unpaid = await tx
    .select({ currency: invoices.currency, minor: sql<number>`sum(${invoices.dueMinor})::double precision` })
    .from(invoices)
    .innerJoin(subscriptions, eq(subscriptions.businessId, invoices.businessId))
    .where(and(eq(invoices.status, "OPEN"), eq(subscriptions.state, "PAST_DUE")))
    .groupBy(invoices.currency);
  const months = monthsUntil(now).map(dayOf);
  const startDay = dayOf(range.start - DAY_MS);
  const rows = await tx
    .select({ day: history.day, currency: history.currency, trialing: history.trialing, active: history.active, pastDue: history.pastDue, mrrMinor: history.mrrMinor })
    .from(history)
    .where(
      sql`${history.day} in (${startDay}, ${range.to}) or ${history.day} in (
        select max(day) from subscription_statistics where day >= ${months[0]} and day < ${months.at(-1)} group by to_char(day, 'YYYY-MM'))`,
    );
  const on = (day: string) => rows.filter((row) => row.day === day);
  const nowOr = (day: string) => (day === dayOf(now) ? plans : on(day));
  const [atEnd, atStart] = [nowOr(range.to), nowOr(startDay)];
  const endOfMonth = months.map((first) => {
    if (first === months.at(-1)) return plans;
    const days = rows.map(({ day }) => day).filter((day) => day.slice(0, 7) === first.slice(0, 7)).sort();
    return on(days.at(-1) ?? "");
  });
  type Figure = "trialing" | "active" | "pastDue" | "mrrMinor";
  const sum = (from: ReadonlyArray<Record<Figure, number> & { currency: string }>, figure: Figure, currency?: string) =>
    from.length === 0 ? null : from.reduce((total, row) => (currency === undefined || row.currency === currency ? total + row[figure] : total), 0);
  const compared = (figure: Figure, currency?: string) => ({ value: sum(atEnd, figure, currency), before: sum(atStart, figure, currency) });
  // A currency counts once something was paid in it.
  const currencies = [...new Set([...plans, ...rows].filter(({ mrrMinor }) => mrrMinor > 0).map(({ currency }) => currency))].sort();
  return {
    subscriptions: {
      active: compared("active"),
      trialing: compared("trialing"),
      pastDue: compared("pastDue"),
      plans: plans.filter((plan) => plan.trialing + plan.active + plan.pastDue > 0).map(({ code, name, active, trialing, pastDue, trialsEnding }) => ({ code, name, active, trialing, pastDue, trialsEnding })),
    },
    revenue: {
      currencies: currencies.map((currency) => ({
        currency,
        mrr: compared("mrrMinor", currency),
        pastDueMinor: unpaid.find((one) => one.currency === currency)?.minor ?? 0,
        months: months.map((first, index) => ({ month: first.slice(0, 7), mrrMinor: sum(endOfMonth[index] ?? [], "mrrMinor", currency) })),
      })),
      plans: plans.filter(({ mrrMinor }) => mrrMinor > 0).map(({ code, currency, mrrMinor }) => ({ code, currency, mrrMinor })),
    },
  };
}

/** Only a user's last activity is kept, so nobody can say who was active in a time that ended before today. */
async function userFigures(tx: Transaction, range: Range): Promise<NonNullable<OperatorOverview["users"]>> {
  const [found] = await tx
    .select({
      total: sql<number>`count(*) filter (where ${users.createdAt} < ${at(range.end)})::int`,
      active: sql<number>`count(*) filter (where ${users.lastActiveAt} >= ${at(range.start)})::int`,
    })
    .from(users);
  if (!found) throw notFound();
  return { total: found.total, active: range.current ? found.active : null };
}

/** What administrators did last. Signing in and out would fill the list and says nothing. */
async function latestActions(tx: Transaction) {
  const rows = await tx
    .select({ id: logs.id, occurredAt: logs.occurredAt, operatorName: logs.operatorName, action: logs.action, result: logs.result, subject: logs.resourceLabel })
    .from(logs)
    .where(notInArray(logs.action, ["session.start", "session.end"]))
    .orderBy(sql`${logs.occurredAt} desc nulls last`, sql`${logs.id} desc nulls last`)
    .limit(LATEST);
  return rows.map((row) => ({ ...row, occurredAt: row.occurredAt.toISOString() }));
}
