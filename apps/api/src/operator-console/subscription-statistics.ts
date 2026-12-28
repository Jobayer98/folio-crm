import { operatorPlans as plans, operatorSubscriptions as subscriptions, subscriptionStatistics as statistics } from "@folio/database/schema/operator-console";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { type SQL, eq, ne, sql } from "drizzle-orm";
import { Jobs, OperatorDatabase, type Transaction } from "../platform/public.js";

const EVERY_SECONDS = 600;
const TRIAL_ENDING_DAYS = 3;

export interface PlanFigures {
  code: string;
  name: string;
  currency: string;
  trialing: number;
  /** Paid for, with those that end at the end of their period. */
  active: number;
  pastDue: number;
  trialsEnding: number;
  mrrMinor: number;
  pastDueMinor: number;
}

/**
 * Every plan with its subscriptions as they are now. MRR follows BR-OPS-028: what is paid for or past due, a year's price
 * divided by 12, at the price of the version each business has, with its add-ons and less its coupon. A coupon for the first
 * invoice only does not change what comes in every month, so it is left out. A plan that was never published has none.
 */
export function planFigures(tx: Transaction): Promise<PlanFigures[]> {
  const state = subscriptions.state;
  const count = (condition: SQL) => sql<number>`count(${subscriptions.businessId}) filter (where ${condition})::int`;
  const monthly = (condition: SQL) =>
    sql<number>`coalesce(round(sum(${subscriptions.recurringMinor}::numeric / case ${subscriptions.interval} when 'YEAR' then 12 else 1 end) filter (where ${condition})), 0)::double precision`;
  return tx
    .select({
      code: plans.code,
      name: plans.name,
      currency: plans.currency,
      trialing: count(sql`${state} = 'TRIALING'`),
      active: count(sql`${state} in ('ACTIVE', 'CANCELING')`),
      pastDue: count(sql`${state} = 'PAST_DUE'`),
      trialsEnding: count(sql`${state} = 'TRIALING' and ${subscriptions.trialEndsAt} <= statement_timestamp() + make_interval(days => ${TRIAL_ENDING_DAYS})`),
      mrrMinor: monthly(sql`${state} in ('ACTIVE', 'CANCELING', 'PAST_DUE')`),
      pastDueMinor: monthly(sql`${state} = 'PAST_DUE'`),
    })
    .from(plans)
    .leftJoin(subscriptions, eq(subscriptions.planCode, plans.code))
    .where(ne(plans.status, "DRAFT"))
    .groupBy(plans.code, plans.name, plans.currency)
    .orderBy(plans.name, plans.code);
}

/** Notes the figures of each plan every ten minutes; the last note of a day is how that day ended. */
@Injectable()
export class SubscriptionStatistics implements OnModuleInit {
  constructor(
    @Inject(OperatorDatabase) private readonly console: OperatorDatabase,
    @Inject(Jobs) private readonly jobs: Jobs,
  ) {}

  onModuleInit() {
    this.jobs.every({ name: "operator-console.subscription-statistics", everySeconds: EVERY_SECONDS, run: () => this.round() });
  }

  async round(): Promise<void> {
    if (!this.console.configured) return;
    await this.console.run(async (tx) => {
      const found = await planFigures(tx);
      if (found.length === 0) return;
      // A plan without subscriptions is noted too: a zero is known, a missing row is not.
      await tx
        .insert(statistics)
        .values(found.map(({ code, currency, trialing, active, pastDue, mrrMinor }) => ({ day: sql`(statement_timestamp() at time zone 'UTC')::date`, planCode: code, currency, trialing, active, pastDue, mrrMinor })))
        .onConflictDoUpdate({
          target: [statistics.day, statistics.planCode],
          set: { currency: sql`excluded.currency`, trialing: sql`excluded.trialing`, active: sql`excluded.active`, pastDue: sql`excluded.past_due`, mrrMinor: sql`excluded.mrr_minor`, countedAt: sql`statement_timestamp()` },
        });
    });
  }
}
