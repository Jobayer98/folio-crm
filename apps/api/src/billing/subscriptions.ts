import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleInit } from "@nestjs/common";
import { readBillingSettings } from "@folio/config/env";
import { billingPlans, subscriptions, usageMeters, type SubscriptionState } from "@folio/database/schema/billing";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { append } from "../audit/public.js";
import {
  Database,
  EntitlementProviders,
  ErasurePurgers,
  Jobs,
  Participants,
  failureCode,
  log,
  type CountedEntitlement,
  type EntitlementKey,
  type EntitlementProvider,
  type MeteredEntitlement,
  type Transaction,
} from "../platform/public.js";
import { WorkspaceCreatedParticipants, activeWorkspaceIds } from "../tenancy/public.js";
import { meterPeriod, nextState, type SubscriptionChange } from "./states.js";

type Plan = typeof billingPlans.$inferSelect;
type Subscription = typeof subscriptions.$inferSelect;

const ENTITY = "subscription";
const BATCH = 500;
/** How long the longer run history of an earlier plan still applies (BR-BIL-011). */
const HISTORY_GRACE_DAYS = 30;
const now = sql`statement_timestamp()`;
const inDays = (days: number) => sql`statement_timestamp() + make_interval(days => ${days})`;

/** The trial, the grace period or the last paid period has ended, whether or not the job has recorded it yet. */
const over = sql<boolean>`coalesce(case ${subscriptions.state}
  when 'TRIALING' then ${subscriptions.trialEndsAt} when 'PAST_DUE' then ${subscriptions.graceEndsAt} when 'CANCELING' then ${subscriptions.periodEndsAt}
end <= statement_timestamp(), false)`;

/**
 * Each workspace's subscription (BR-BIL-003), and what it allows. While billing is switched off it says nothing, so
 * nothing is limited and nothing is locked.
 */
@Injectable()
export class Subscriptions implements EntitlementProvider, OnModuleInit, OnApplicationBootstrap {
  private readonly settings = readBillingSettings(process.env);

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(Participants) private readonly participants: Participants,
  ) {}

  onModuleInit() {
    // An erasure removes what was stored while billing was on, also after it is off.
    this.participants.register(ErasurePurgers, {
      name: "billing.workspace",
      impl: { name: "billing.workspace", purge: (tx, workspaceId, limit) => this.erase(tx, workspaceId, limit) },
    });
    if (!this.settings.enabled) return;
    this.participants.register(EntitlementProviders, { name: "billing.subscriptions", impl: this });
    this.participants.register(WorkspaceCreatedParticipants, { name: "billing.trial", impl: { created: (tx, workspaceId) => this.startTrial(tx, workspaceId) } });
    this.jobs.every({ name: "billing.time-over", everySeconds: 300, run: () => this.closeOverdue() });
    this.jobs.every({ name: "billing.missing-trials", everySeconds: 900, run: () => this.startMissingTrials() });
  }

  /** Without a default plan no workspace could be created, so the process must not start. */
  async onApplicationBootstrap() {
    if (this.settings.enabled) await this.defaultPlan(this.database.db);
  }

  /** A trial of full length on the default plan. A workspace that has a subscription keeps it. */
  async startTrial(tx: Transaction, workspaceId: string): Promise<void> {
    const plan = await this.defaultPlan(tx);
    const [started] = await tx
      .insert(subscriptions)
      .values({ workspaceId, planCode: plan.code, state: "TRIALING", seats: plan.entitlements.seats ?? 1, trialEndsAt: inDays(this.settings.trialDays) })
      .onConflictDoNothing()
      .returning({ state: subscriptions.state });
    if (started) await audit(tx, workspaceId, "billing.state-changed", { state: { old: null, new: started.state }, plan: plan.code });
  }

  /** BR-BIL-012: workspaces from before billing get their trial. One that fails is taken up again by the next round. */
  async startMissingTrials(): Promise<void> {
    let after: string | null = null;
    for (;;) {
      const page: string[] = await this.database.run({ systemJob: "billing" }, (tx) => activeWorkspaceIds(tx, after, BATCH));
      const last = page.at(-1);
      if (last === undefined) return;
      const known = await this.database.run({ systemJob: "billing" }, (tx) =>
        tx.select({ id: subscriptions.workspaceId }).from(subscriptions).where(inArray(subscriptions.workspaceId, page)),
      );
      const have = new Set(known.map(({ id }) => id));
      for (const workspaceId of page) {
        if (!have.has(workspaceId)) await this.attempt(workspaceId, (tx) => this.startTrial(tx, workspaceId));
      }
      after = last;
    }
  }

  /** Records the trials, grace periods and canceled periods that are over. The lock itself does not wait for it. */
  async closeOverdue(): Promise<void> {
    let after: string | null = null;
    for (;;) {
      const page: Array<{ id: string }> = await this.database.run({ systemJob: "billing" }, (tx) =>
        tx
          .select({ id: subscriptions.workspaceId })
          .from(subscriptions)
          .where(and(over, after === null ? undefined : sql`${subscriptions.workspaceId} > ${after}::uuid`))
          .orderBy(asc(subscriptions.workspaceId))
          .limit(BATCH),
      );
      for (const { id } of page) await this.attempt(id, (tx) => this.change(tx, id, { type: "TIME_OVER" }));
      const last = page.at(-1);
      if (page.length < BATCH || !last) return;
      after = last.id;
    }
  }

  private async attempt(workspaceId: string, work: (tx: Transaction) => Promise<unknown>) {
    try {
      await this.database.run({ workspaceId }, work);
    } catch (error) {
      log.error("A subscription could not be brought up to date.", { workspaceId, errorCode: failureCode(error) });
    }
  }

  /**
   * Applies what happened (BR-BIL-003) and audits a new state. A change that does not apply to the state is ignored, so
   * the same news twice changes nothing; a further payment only moves the paid period.
   */
  async change(tx: Transaction, workspaceId: string, change: SubscriptionChange): Promise<SubscriptionState> {
    const { subscription, isOver } = await this.lock(tx, workspaceId);
    if (change.type === "TIME_OVER" && !isOver) return subscription.state;
    // A period that is over locks at once, so only a payment gets past it even before the job has recorded it.
    const next = nextState(isOver && change.type !== "TIME_OVER" ? "LOCKED" : subscription.state, change.type);
    const paid = change.type === "PAID" ? { periodEndsAt: change.periodEndsAt } : {};
    if (next === null) {
      if (change.type === "PAID") await this.store(tx, subscription, paid);
      return subscription.state;
    }
    await this.store(tx, subscription, {
      ...paid,
      state: next,
      trialEndsAt: subscription.trialEndsAt,
      graceEndsAt: next === "PAST_DUE" ? inDays(this.settings.graceDays) : null,
      ...(change.type === "CANCELED" ? { periodEndsAt: change.periodEndsAt } : {}),
    });
    await audit(tx, workspaceId, change.type === "CANCELED" ? "billing.canceled" : "billing.state-changed", { state: { old: subscription.state, new: next } });
    return next;
  }

  /**
   * Another plan or number of seats. What the workspace has beyond the new limits stays and works (BR-BIL-011): limits
   * are read only when something is added.
   */
  async choose(tx: Transaction, workspaceId: string, choice: { planCode: string; seats?: number }): Promise<void> {
    const { subscription } = await this.lock(tx, workspaceId);
    const old = await this.plan(tx, subscription.planCode);
    const plan = await this.plan(tx, choice.planCode);
    const most = plan.entitlements.seats ?? 1;
    const seats = choice.seats ?? most;
    if (!plan.active && plan.code !== old.code) throw new Error(`Plan ${plan.code} is not offered.`);
    if (!Number.isSafeInteger(seats) || seats < 1 || seats > most) throw new Error(`Plan ${plan.code} has 1 to ${most} seats.`);
    if (plan.code !== old.code) {
      const earlier = await this.earlierPlan(tx, subscription);
      const longest = earlier && historyOf(earlier) > historyOf(old) ? earlier : old;
      await this.store(tx, subscription, { planCode: plan.code, seats, previousPlanCode: longest.code, planChangedAt: now });
      await audit(tx, workspaceId, "billing.plan-changed", { plan: { old: old.code, new: plan.code } });
    } else if (seats !== subscription.seats) await this.store(tx, subscription, { seats });
    if (seats !== subscription.seats) await audit(tx, workspaceId, "billing.seats-changed", { seats: { old: subscription.seats, new: seats } });
  }

  async limit(tx: Transaction, workspaceId: string, key: EntitlementKey): Promise<number> {
    const [row] = await tx.select().from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId));
    return this.limitOf(tx, row, key);
  }

  async limitForUpdate(tx: Transaction, workspaceId: string, key: CountedEntitlement): Promise<number> {
    return this.limitOf(tx, (await this.lock(tx, workspaceId)).subscription, key);
  }

  private async limitOf(tx: Transaction, subscription: Subscription | undefined, key: EntitlementKey): Promise<number> {
    const plan = subscription ? await this.plan(tx, subscription.planCode) : await this.defaultPlan(tx);
    const limit = plan.entitlements[key] ?? 0;
    if (subscription && key === "seats") return Math.min(limit, subscription.seats);
    if (subscription && key === "automation_history_days") {
      const earlier = await this.earlierPlan(tx, subscription);
      return Math.max(limit, earlier ? historyOf(earlier) : 0);
    }
    return limit;
  }

  async reserve(tx: Transaction, workspaceId: string, key: MeteredEntitlement, quantity: number): Promise<{ limit: number; used: number } | null> {
    const limit = await this.limit(tx, workspaceId, key);
    const period = meterPeriod(new Date());
    const chosen = and(eq(usageMeters.workspaceId, workspaceId), eq(usageMeters.key, key), eq(usageMeters.period, period));
    if (quantity <= limit) {
      // The upsert locks the month's row, so whoever comes second is measured against what the first one took.
      const [kept] = await tx
        .insert(usageMeters)
        .values({ workspaceId, key, period, used: quantity })
        .onConflictDoUpdate({
          target: [usageMeters.workspaceId, usageMeters.key, usageMeters.period],
          set: { used: sql`${usageMeters.used} + ${quantity}` },
          setWhere: sql`${usageMeters.used} + ${quantity} <= ${limit}`,
        })
        .returning({ used: usageMeters.used });
      if (kept) return null;
    }
    const [row] = await tx.select({ used: usageMeters.used }).from(usageMeters).where(chosen);
    return { limit, used: row?.used ?? 0 };
  }

  async isLocked(workspaceId: string): Promise<boolean> {
    return this.database.run({ workspaceId }, async (tx) => {
      const [row] = await tx
        .select({ locked: sql<boolean>`${subscriptions.state} = 'LOCKED' or ${over}` })
        .from(subscriptions)
        .where(eq(subscriptions.workspaceId, workspaceId));
      return row?.locked ?? false;
    });
  }

  /** The subscription, locked; a workspace that has none yet starts its trial here. */
  private async lock(tx: Transaction, workspaceId: string): Promise<{ subscription: Subscription; isOver: boolean }> {
    const read = () => tx.select({ subscription: subscriptions, isOver: over }).from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId)).for("update");
    let [row] = await read();
    if (!row) {
      await this.startTrial(tx, workspaceId);
      [row] = await read();
    }
    if (!row) throw new Error("A workspace without a subscription.");
    return row;
  }

  private store(tx: Transaction, subscription: Subscription, change: Parameters<ReturnType<typeof tx.update<typeof subscriptions>>["set"]>[0]) {
    return tx
      .update(subscriptions)
      .set({ ...change, updatedAt: now, version: subscription.version + 1 })
      .where(eq(subscriptions.workspaceId, subscription.workspaceId));
  }

  private async plan(tx: Transaction, code: string): Promise<Plan> {
    const [plan] = await tx.select().from(billingPlans).where(eq(billingPlans.code, code));
    if (!plan) throw new Error(`Unknown plan: ${code}.`);
    return plan;
  }

  private async defaultPlan(tx: Pick<Transaction, "select">): Promise<Plan> {
    const [plan] = await tx.select().from(billingPlans).where(eq(billingPlans.isDefault, true));
    if (!plan) throw new Error("Billing is on without a default plan. Run `pnpm billing:plans` first.");
    return plan;
  }

  /** The plan before the last change, while its history still applies. */
  private async earlierPlan(tx: Transaction, { previousPlanCode, planChangedAt }: Subscription): Promise<Plan | null> {
    if (!previousPlanCode || !planChangedAt || planChangedAt.getTime() + HISTORY_GRACE_DAYS * 86_400_000 <= Date.now()) return null;
    return this.plan(tx, previousPlanCode);
  }

  private async erase(tx: Transaction, workspaceId: string, limit: number): Promise<number> {
    const some = tx.select({ row: sql`ctid` }).from(usageMeters).where(eq(usageMeters.workspaceId, workspaceId)).limit(limit);
    const meters = (await tx.delete(usageMeters).where(sql`ctid in ${some}`)).rowCount ?? 0;
    if (meters > 0) return meters;
    return (await tx.delete(subscriptions).where(eq(subscriptions.workspaceId, workspaceId))).rowCount ?? 0;
  }
}

const historyOf = (plan: Plan) => plan.entitlements.automation_history_days ?? 0;

const audit = (tx: Transaction, workspaceId: string, action: string, changes: Record<string, unknown>) =>
  append(tx, { type: "SYSTEM", workspaceId }, { action, entityType: ENTITY, entityId: workspaceId, changes });
