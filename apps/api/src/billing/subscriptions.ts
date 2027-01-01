import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleInit } from "@nestjs/common";
import { readBillingSettings } from "@folio/config/env";
import { billingDisputes, billingEvents, billingInvoices, billingPayments, billingRedemptions, billingRefunds, subscriptionAddons, subscriptionEvents, subscriptions, usageMeters, type PlanInterval, type PlanModule, type SubscriptionEventDetails, type SubscriptionEventKind, type SubscriptionState } from "@folio/database/schema/billing";
import { and, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { append } from "../audit/public.js";
import { webOrigin } from "../auth/public.js";
import {
  Database,
  EntitlementProviders,
  Jobs,
  Participants,
  failureCode,
  log,
  moduleAvailability,
  settingsIn,
  type CountedEntitlement,
  type EntitlementKey,
  type EntitlementProvider,
  type MeteredEntitlement,
  type ModuleKey,
  type Transaction,
} from "../platform/public.js";
import { WorkspaceCreatedParticipants, activeWorkspaceIds, workspaceSettings } from "../tenancy/public.js";
import { addonsByPrice, addonsHeld, addonsOf, extraOf, raise } from "./addons.js";
import { couponExists, redeemCoupon } from "./coupons.js";
import { LOCK_NOTICE_DAYS, TRIAL_NOTICE_DAYS, tellOwners } from "./notices.js";
import { currentPlan, defaultPlan, lostModules, modulesHeld, offeredPlans, planByPrice, planOf, type Plan } from "./plans.js";
import { changesTo, meterPeriod, nextState, type ProviderStanding, type SubscriptionChange } from "./states.js";

export interface ProviderItem {
  priceId: string;
  quantity: number;
}
/** What the payment provider says a workspace has: which subscription, for which prices and how many of each. */
export type ProviderSubscription = {
  id: string;
  items: ReadonlyArray<ProviderItem & { id: string }>;
  /** What it changes to by itself, and when. `spent`: nothing is left to do, and the subscription goes on as it is. */
  schedule: { id: string; spent: boolean; next: { at: Date; items: readonly ProviderItem[] } | null } | null;
  /** The saved card or account that it is paid with, if it has one of its own. */
  paymentMethodId: string | null;
  /** The coupon it was bought with, whether or not its discount still runs. */
  couponId: string | null;
  /** The discount that applies now. */
  discount: { couponId: string; endsAt: Date | null } | null;
} & ProviderStanding;
export type Subscription = typeof subscriptions.$inferSelect;

/**
 * What staff call it: a locked one has expired, was canceled, or is unpaid while the provider still has it. One that is
 * about to end is still active.
 */
export type SubscriptionStatus = Exclude<SubscriptionState, "LOCKED" | "CANCELING"> | "EXPIRED" | "CANCELED" | "UNPAID";
export function statusOf({ state, endedAs }: Subscription, now: SubscriptionState): SubscriptionStatus {
  if (now === "CANCELING") return "ACTIVE";
  if (now !== "LOCKED") return now;
  if (state === "TRIALING" || endedAs === "EXPIRED") return "EXPIRED";
  return state === "CANCELING" || endedAs === "CANCELED" ? "CANCELED" : "UNPAID";
}

const ENTITY = "subscription";
const BATCH = 500;
/** After this long without a trace at the provider, a request surely was not carried out. */
const LOST_AFTER = sql.raw("interval '2 minutes'");
/** How long the longer run history of an earlier plan still applies (BR-BIL-011). */
const HISTORY_GRACE_DAYS = 30;
const now = sql`statement_timestamp()`;
const inDays = (days: number) => sql`statement_timestamp() + make_interval(days => ${days})`;

/** When the trial, the grace period or the last paid period ends, and with it the use; null while nothing ends. */
const locksAt = sql<Date | null>`case ${subscriptions.state}
  when 'TRIALING' then ${subscriptions.trialEndsAt} when 'PAST_DUE' then ${subscriptions.graceEndsAt} when 'CANCELING' then ${subscriptions.periodEndsAt}
end`.mapWith(subscriptions.trialEndsAt);
/** That moment has passed, whether or not the job has recorded it yet. */
const over = sql<boolean>`coalesce(${locksAt} <= statement_timestamp(), false)`;
const within = (moment: typeof locksAt | typeof subscriptions.trialEndsAt, days: number) =>
  sql`${moment} > statement_timestamp() and ${moment} <= ${inDays(days)}`;
/** Deadlines near enough to announce that Owners were not told about (BR-BIL-010). */
const trialNotice = sql<boolean>`coalesce(${subscriptions.state} = 'TRIALING' and ${within(subscriptions.trialEndsAt, TRIAL_NOTICE_DAYS)} and ${subscriptions.trialNoticedFor} is distinct from ${subscriptions.trialEndsAt}, false)`;
const lockNotice = sql<boolean>`coalesce(${within(locksAt, LOCK_NOTICE_DAYS)} and ${subscriptions.lockNoticedFor} is distinct from ${locksAt}, false)`;

/** Settings → Billing, where the payment provider's pages and the emails lead. */
export const billingPage = (workspaceId: string) => `${webOrigin()}/w/${workspaceId}/settings/billing`;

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
    if (!this.settings.enabled) return;
    this.participants.register(EntitlementProviders, { name: "billing.subscriptions", impl: this });
    this.participants.register(WorkspaceCreatedParticipants, { name: "billing.trial", impl: { created: (tx, workspaceId) => this.startTrial(tx, workspaceId) } });
    this.jobs.every({ name: "billing.time-over", everySeconds: 300, run: () => this.closeOverdue() });
    this.jobs.every({ name: "billing.notices", everySeconds: 900, run: () => this.announce() });
    this.jobs.every({ name: "billing.missing-trials", everySeconds: 900, run: () => this.startMissingTrials() });
  }

  /** Without a default plan no workspace could be created, so the process must not start. */
  async onApplicationBootstrap() {
    if (this.settings.enabled) await defaultPlan(this.database.db);
  }

  /**
   * A trial of full length on the default plan. A workspace that has a subscription keeps it, and every subscription
   * keeps the days of grace it started with.
   */
  async startTrial(tx: Transaction, workspaceId: string): Promise<void> {
    const plan = await defaultPlan(tx);
    const { values: usual, version } = await settingsIn(tx, "subscriptions");
    const [started] = await tx
      .insert(subscriptions)
      .values({
        workspaceId, planCode: plan.code, planVersionId: plan.versionId, interval: plan.interval, state: "TRIALING", seats: plan.entitlements.seats ?? 1,
        trialEndsAt: inDays(plan.trialDays ?? usual.trialDays),
        // Until staff choose a length, the server's setting goes on counting for subscriptions that run.
        graceDays: version > 0 ? usual.graceDays : null,
      })
      .onConflictDoNothing()
      .returning({ state: subscriptions.state });
    if (!started) return;
    await this.note(tx, workspaceId, "TRIAL_STARTED", { to: labelOf(plan) });
    await audit(tx, workspaceId, "billing.state-changed", { state: { old: null, new: started.state }, plan: plan.code });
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
  closeOverdue(): Promise<void> {
    return this.forEach(over, (tx, id) => this.change(tx, id, { type: "TIME_OVER" }));
  }

  /** Tells Owners about the deadlines that come near, each one once (BR-BIL-010). */
  announce(): Promise<void> {
    return this.forEach(sql`(${trialNotice} or ${lockNotice})`, async (tx, id) => {
      const mine = eq(subscriptions.workspaceId, id);
      const [due] = await tx.select({ trial: trialNotice, lock: lockNotice }).from(subscriptions).where(mine).for("update");
      if (!due || (!due.trial && !due.lock)) return;
      // Nobody can open a workspace that waits for erasure. If the request is withdrawn, a later round tells them.
      if ((await workspaceSettings(tx, id)).status !== "ACTIVE") return;
      // A trial found this late gets the more urgent notice only.
      await tellOwners(tx, id, due.lock ? "LOCK_SOON" : "TRIAL_ENDING");
      // Copied inside the database: a date that passes through here loses its microseconds and would never match.
      await tx
        .update(subscriptions)
        .set({ ...(due.trial ? { trialNoticedFor: sql`${subscriptions.trialEndsAt}` } : {}), ...(due.lock ? { lockNoticedFor: locksAt } : {}) })
        .where(mine);
    });
  }

  /** Does `work` for every subscription that `which` selects, each in its own workspace and unit of work. */
  private async forEach(which: SQL, work: (tx: Transaction, workspaceId: string) => Promise<unknown>): Promise<void> {
    let after: string | null = null;
    for (;;) {
      const page: Array<{ id: string }> = await this.database.run({ systemJob: "billing" }, (tx) =>
        tx
          .select({ id: subscriptions.workspaceId })
          .from(subscriptions)
          .where(and(which, after === null ? undefined : sql`${subscriptions.workspaceId} > ${after}::uuid`))
          .orderBy(asc(subscriptions.workspaceId))
          .limit(BATCH),
      );
      for (const { id } of page) await this.attempt(id, (tx) => work(tx, id));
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
   * the same news twice changes nothing; a further payment only moves the paid period. `tell`: the history has to say so.
   */
  async change(tx: Transaction, workspaceId: string, change: SubscriptionChange, tell = true): Promise<SubscriptionState> {
    const { subscription, isOver } = await this.lock(tx, workspaceId);
    if (change.type === "TIME_OVER" && !isOver) return subscription.state;
    // A period that is over locks at once, so only a payment gets past it even before the job has recorded it.
    const next = nextState(isOver && change.type !== "TIME_OVER" && change.type !== "ENDED" ? "LOCKED" : subscription.state, change.type);
    const paid = change.type === "PAID" ? { periodEndsAt: change.periodEndsAt } : {};
    if (next === null) {
      const moves = change.type === "PAID" || (change.type === "CANCELED" && subscription.state === "CANCELING" && !isOver);
      if (moves && change.periodEndsAt.getTime() !== subscription.periodEndsAt?.getTime()) await this.store(tx, subscription, { periodEndsAt: change.periodEndsAt });
      return subscription.state;
    }
    const graceDays = subscription.graceDays ?? this.settings.graceDays;
    await this.store(tx, subscription, {
      ...paid,
      state: next,
      trialEndsAt: subscription.trialEndsAt,
      graceEndsAt: next === "PAST_DUE" ? inDays(graceDays) : null,
      pausedAt: next === "PAUSED" ? now : null,
      ...endOf(subscription, change, next),
      ...(next === "LOCKED" ? nothingPlanned : {}),
      ...(change.type === "CANCELED" ? { periodEndsAt: change.periodEndsAt } : {}),
      // A short grace period is announced by the notice about the payment itself.
      ...(next === "PAST_DUE" && graceDays <= LOCK_NOTICE_DAYS ? { lockNoticedFor: inDays(graceDays) } : {}),
    });
    const said = tell ? eventOf(subscription, change) : null;
    if (said) await this.note(tx, workspaceId, said, change.type === "CANCELED" ? { at: change.periodEndsAt.toISOString() } : {});
    if (next === "PAST_DUE") await tellOwners(tx, workspaceId, "PAYMENT_FAILED");
    await audit(tx, workspaceId, change.type === "CANCELED" ? "billing.canceled" : "billing.state-changed", { state: { old: subscription.state, new: next } });
    return next;
  }

  /**
   * Brings the subscription to what the provider says (BR-BIL-007). `version` is the one read before the provider was
   * asked: if something else changed it meanwhile, the answer may be old, so nothing happens and false comes back.
   */
  async follow(tx: Transaction, workspaceId: string, found: ProviderSubscription, version: number): Promise<boolean> {
    const { subscription, isOver } = await this.lock(tx, workspaceId);
    if (subscription.version !== version) return false;
    if (found.standing !== "ENDED") {
      if (found.id !== subscription.providerSubscriptionId) await this.store(tx, subscription, { providerSubscriptionId: found.id });
      // One that runs keeps its version; a new one is for what is on offer.
      const same = found.id === subscription.providerSubscriptionId;
      const held = same ? subscription.planVersionId : null;
      const addons = await addonsByPrice(tx, found.items.map(({ priceId }) => priceId));
      const others = found.items.filter(({ priceId }) => !addons.has(priceId));
      let sold = false;
      for (const { priceId, quantity } of others) {
        const plan = await planByPrice(tx, priceId, held);
        if (!plan) continue;
        sold = true;
        // A new one says with its start which plan it is for.
        await this.take(tx, workspaceId, plan, Math.min(quantity, plan.entitlements.seats ?? 1), same);
        break;
      }
      if (!sold) log.error("The provider charges a price that no plan has; the workspace keeps its plan.", { workspaceId, errorCode: "UNKNOWN_PRICE" });
      else if (others.length > 1) log.error("The provider charges a price that is neither the plan's nor an add-on's.", { workspaceId, errorCode: "UNKNOWN_PRICE" });
    }
    await this.takeExtras(tx, workspaceId, found);
    await this.takePlanned(tx, workspaceId, found);
    for (const change of changesTo(isOver ? "LOCKED" : subscription.state, found)) await this.change(tx, workspaceId, change);
    if (found.standing === "ENDED") await this.closeUnpaid(tx, workspaceId, found.endedAt);
    return true;
  }

  /** An unpaid subscription has ended when the provider gives it up. Its grace period goes on. */
  private async closeUnpaid(tx: Transaction, workspaceId: string, endedAt: Date): Promise<void> {
    const { subscription } = await this.lock(tx, workspaceId);
    if (subscription.endedAs || (subscription.state !== "PAST_DUE" && subscription.state !== "LOCKED")) return;
    await this.store(tx, subscription, { endedAt, endedAs: "CANCELED" });
    await this.note(tx, workspaceId, "CANCELED");
  }

  /** The change that the provider makes at the next renewal, whoever planned it. One that ends has no renewal. */
  private async takePlanned(tx: Transaction, workspaceId: string, found: ProviderSubscription): Promise<void> {
    const next = (found.standing === "PAID" || found.standing === "UNPAID") && !found.cancelsAt ? found.schedule?.next : null;
    let planned: { plan: Plan; minor: number; at: Date } | null = null;
    for (const { priceId, quantity } of next?.items ?? []) {
      const plan = await planByPrice(tx, priceId, null);
      if (!plan || !next) continue;
      const addons = (await addonsOf(tx, [plan.versionId]))(plan.versionId, plan.interval);
      const extras = next.items.reduce((sum, item) => sum + (addons.find(({ providerPriceId }) => providerPriceId === item.priceId)?.priceMinor ?? 0) * item.quantity, 0);
      planned = { plan, minor: plan.priceMinor * quantity + extras, at: next.at };
      break;
    }
    const { subscription } = await this.lock(tx, workspaceId);
    const { plannedPlanVersionId, plannedInterval, plannedMinor, plannedAt } = subscription;
    if (!planned) {
      if (!plannedPlanVersionId) return;
      await this.store(tx, subscription, nothingPlanned);
      // One that was carried out is gone as well, and the change of the plan says so.
      if (plannedPlanVersionId !== subscription.planVersionId || plannedInterval !== subscription.interval) await this.note(tx, workspaceId, "CHANGE_REMOVED");
      return;
    }
    const { plan, minor, at } = planned;
    const same = plan.versionId === plannedPlanVersionId && plan.interval === plannedInterval;
    if (same && minor === plannedMinor && at.getTime() === plannedAt?.getTime()) return;
    await this.store(tx, subscription, { plannedPlanCode: plan.code, plannedPlanVersionId: plan.versionId, plannedInterval: plan.interval, plannedMinor: minor, plannedAt: at });
    if (!same) await this.note(tx, workspaceId, "CHANGE_PLANNED", { to: labelOf(plan), interval: plan.interval, at: at.toISOString() });
    // Told at once, so that Owners have the whole time until the renewal to export what they will no longer see.
    if (plan.versionId === plannedPlanVersionId) return;
    if (lostModules(await planHeld(tx, subscription), plan, await moduleAvailability(tx)).length > 0) await tellOwners(tx, workspaceId, "MODULES_LOST");
  }

  /**
   * Whether the request that waits for its result was carried out, by a reading of the subscription that began at
   * `startedAt`. One that left no trace for long enough has failed (BR-OPS-022).
   */
  async settle(tx: Transaction, workspaceId: string, found: ProviderSubscription | null, startedAt: string): Promise<void> {
    const [request] = await tx
      .select({ id: subscriptionEvents.id, kind: subscriptionEvents.kind, planVersionId: subscriptionEvents.planVersionId, providerRef: subscriptionEvents.providerRef, lost: sql<boolean>`${subscriptionEvents.occurredAt} < ${startedAt}::timestamptz - ${LOST_AFTER}` })
      .from(subscriptionEvents)
      .where(and(eq(subscriptionEvents.workspaceId, workspaceId), eq(subscriptionEvents.state, "SENDING")))
      .for("update");
    if (!request) return;
    const done = found !== null && carriedOut(request, found);
    if (!done && !request.lost) return;
    if (done && request.kind === "PLAN_CHANGED" && request.planVersionId) {
      // Two versions can have the same price, and then only the request knows which one was meant.
      const { subscription } = await this.lock(tx, workspaceId);
      const plan = await planOf(tx, request.planVersionId, subscription.interval);
      await this.take(tx, workspaceId, plan, Math.min(subscription.seats, plan.entitlements.seats ?? 1), false);
    }
    // At once, without what is left of the period or of the grace period.
    if (done && request.kind === "CANCELED") await this.change(tx, workspaceId, { type: "ENDED" }, false);
    await tx.update(subscriptionEvents).set(done ? { state: "DONE" } : { state: "FAILED", failureCode: "NOT_CARRIED_OUT" }).where(eq(subscriptionEvents.id, request.id));
  }

  /** Adds to the history what happened by itself or at the provider. What a waiting request asked for is there already. */
  private async note(tx: Transaction, workspaceId: string, kind: SubscriptionEventKind, details: SubscriptionEventDetails = {}): Promise<void> {
    const [asked] = await tx
      .select({ id: subscriptionEvents.id })
      .from(subscriptionEvents)
      .where(and(eq(subscriptionEvents.workspaceId, workspaceId), eq(subscriptionEvents.state, "SENDING"), eq(subscriptionEvents.kind, kind)));
    if (!asked) await tx.insert(subscriptionEvents).values({ workspaceId, kind, details });
  }

  /** A trial goes on for some days more, or again from now if it was over. Returns when it ends. */
  async extendTrial(tx: Transaction, workspaceId: string, days: number): Promise<Date> {
    const { subscription, isOver } = await this.lock(tx, workspaceId);
    await this.store(tx, subscription, {
      state: "TRIALING", endedAt: null, endedAs: null, trialEndsAt: sql`greatest(${subscriptions.trialEndsAt}, statement_timestamp()) + make_interval(days => ${days})`,
    });
    if (isOver || subscription.state !== "TRIALING") await audit(tx, workspaceId, "billing.state-changed", { state: { old: "LOCKED", new: "TRIALING" } });
    const { subscription: extended } = await this.lock(tx, workspaceId);
    if (!extended.trialEndsAt) throw new Error("A trial without an end.");
    return extended.trialEndsAt;
  }

  /** The subscription and its plan for a page to show; a workspace that has none yet starts its trial. */
  async current(tx: Transaction, workspaceId: string) {
    const { subscription, isOver } = await this.lock(tx, workspaceId);
    const used = await tx.select().from(usageMeters).where(and(eq(usageMeters.workspaceId, workspaceId), eq(usageMeters.period, meterPeriod(new Date()))));
    const state: SubscriptionState = isOver ? "LOCKED" : subscription.state;
    return { subscription, state, plan: await planHeld(tx, subscription), seats: await this.limitOf(tx, subscription, "seats"), used: new Map(used.map((meter) => [meter.key, meter.used])) };
  }

  /** The state now and when the use ends, without starting anything; null for a workspace that has no subscription. */
  async standing(tx: Transaction, workspaceId: string): Promise<{ state: SubscriptionState; locksAt: Date | null } | null> {
    const [row] = await tx.select({ state: subscriptions.state, locksAt, isOver: over }).from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId));
    return row ? { state: row.isOver ? "LOCKED" : row.state, locksAt: row.isOver ? null : row.locksAt } : null;
  }

  /** The change that comes by itself at the next renewal and what can't be used after it (BR-BIL-015); null without one. */
  async planned(tx: Transaction, workspaceId: string): Promise<{ plan: Plan; at: Date; lost: ModuleKey[] } | null> {
    const [subscription] = await tx.select().from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId));
    if (!subscription?.plannedPlanVersionId || !subscription.plannedInterval || !subscription.plannedAt) return null;
    const plan = await planOf(tx, subscription.plannedPlanVersionId, subscription.plannedInterval);
    return { plan, at: subscription.plannedAt, lost: lostModules(await planHeld(tx, subscription), plan, await moduleAvailability(tx)) };
  }

  offered(tx: Transaction): Promise<Plan[]> {
    return offeredPlans(tx);
  }

  /** Remembers who pays instead of `replacing`, unless another request was first. Returns the payer that counts. */
  async payer(tx: Transaction, workspaceId: string, customerId: string, replacing: string | null): Promise<string> {
    const { subscription } = await this.lock(tx, workspaceId);
    if (subscription.providerCustomerId && subscription.providerCustomerId !== replacing) return subscription.providerCustomerId;
    await this.store(tx, subscription, { providerCustomerId: customerId, providerSubscriptionId: null });
    return customerId;
  }

  /**
   * Another plan or number of seats. The plan that the workspace has stays at its version (BR-OPS-019); another one comes
   * in the version on offer.
   */
  async choose(tx: Transaction, workspaceId: string, choice: { planCode: string; interval?: PlanInterval; seats?: number }): Promise<void> {
    const { subscription } = await this.lock(tx, workspaceId);
    const same = choice.planCode === subscription.planCode;
    const plan = same ? await planOf(tx, subscription.planVersionId, choice.interval ?? subscription.interval) : await currentPlan(tx, choice.planCode, choice.interval);
    const most = plan.entitlements.seats ?? 1;
    const seats = choice.seats ?? most;
    if (!same && !plan.active) throw new Error(`Plan ${plan.code} is not offered.`);
    if (!Number.isSafeInteger(seats) || seats < 1 || seats > most) throw new Error(`Plan ${plan.code} has 1 to ${most} seats.`);
    await this.take(tx, workspaceId, plan, seats, false);
  }

  /**
   * Gives the workspace this version of a plan. What it has beyond the new limits stays and works (BR-BIL-011): limits are
   * read only when something is added. `tell`: the history has to say so, because nothing else does.
   */
  private async take(tx: Transaction, workspaceId: string, plan: Plan, seats: number, tell: boolean): Promise<void> {
    const { subscription } = await this.lock(tx, workspaceId);
    const { interval } = plan;
    if (tell && (plan.versionId !== subscription.planVersionId || interval !== subscription.interval)) {
      await this.note(tx, workspaceId, "PLAN_CHANGED", { from: labelOf(await planHeld(tx, subscription)), to: labelOf(plan), interval });
    }
    if (plan.versionId !== subscription.planVersionId) {
      const old = await planHeld(tx, subscription);
      const earlier = await earlierPlan(tx, subscription);
      const longest = earlier && historyOf(earlier) > historyOf(old) ? earlier : old;
      await this.store(tx, subscription, {
        planCode: plan.code, planVersionId: plan.versionId, interval, seats,
        previousPlanCode: longest.code, previousPlanVersionId: longest.versionId, planChangedAt: now,
      });
      await audit(tx, workspaceId, "billing.plan-changed", plan.code === old.code ? { planVersion: { old: old.number, new: plan.number } } : { plan: { old: old.code, new: plan.code } });
    } else if (seats !== subscription.seats || interval !== subscription.interval) {
      await this.store(tx, subscription, { seats, interval });
      if (interval !== subscription.interval) await audit(tx, workspaceId, "billing.plan-changed", { interval: { old: subscription.interval, new: interval } });
    }
    if (seats !== subscription.seats) await audit(tx, workspaceId, "billing.seats-changed", { seats: { old: subscription.seats, new: seats } });
  }

  /** Add-ons and discount as the provider has them. When the subscription ends, both end with it. */
  private async takeExtras(tx: Transaction, workspaceId: string, found: ProviderSubscription): Promise<void> {
    const ended = found.standing === "ENDED";
    const byPrice = await addonsByPrice(tx, ended ? [] : found.items.map(({ priceId }) => priceId));
    const wanted = new Map<string, { name: string; quantity: number }>();
    for (const { priceId, quantity } of ended ? [] : found.items) {
      const addon = byPrice.get(priceId);
      if (addon && quantity > 0) wanted.set(addon.id, { name: addon.name, quantity: (wanted.get(addon.id)?.quantity ?? 0) + quantity });
    }
    const { subscription } = await this.lock(tx, workspaceId);
    const held = await addonsHeld(tx, workspaceId, subscription.interval);
    if (held.length !== wanted.size || held.some(({ id, quantity }) => wanted.get(id)?.quantity !== quantity)) {
      await tx.delete(subscriptionAddons).where(eq(subscriptionAddons.workspaceId, workspaceId));
      if (wanted.size > 0) await tx.insert(subscriptionAddons).values([...wanted].map(([addonId, { quantity }]) => ({ workspaceId, addonId, quantity })));
      await this.store(tx, subscription, {});
      const named = (addons: Iterable<{ name: string; quantity: number }>) => [...addons].map(({ name, quantity }) => (quantity === 1 ? name : `${quantity} × ${name}`));
      await audit(tx, workspaceId, "billing.addons-changed", { addons: { old: named(held), new: named(wanted.values()) } });
    }
    if (found.couponId) {
      const code = await redeemCoupon(tx, workspaceId, found.couponId, subscription.planCode);
      if (code) await audit(tx, workspaceId, "billing.coupon-used", { coupon: code });
    }
    const running = !ended && found.discount && (await couponExists(tx, found.discount.couponId)) ? found.discount : null;
    const { subscription: latest } = await this.lock(tx, workspaceId);
    const next = { couponId: running?.couponId ?? null, discountEndsAt: running?.endsAt ?? null };
    if (next.couponId !== latest.couponId || next.discountEndsAt?.getTime() !== latest.discountEndsAt?.getTime()) await this.store(tx, latest, next);
  }

  async limit(tx: Transaction, workspaceId: string, key: EntitlementKey): Promise<number> {
    const [row] = await tx.select().from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId));
    return this.limitOf(tx, row, key);
  }

  async limitForUpdate(tx: Transaction, workspaceId: string, key: CountedEntitlement): Promise<number> {
    return this.limitOf(tx, (await this.lock(tx, workspaceId)).subscription, key);
  }

  private async limitOf(tx: Transaction, subscription: Subscription | undefined, key: EntitlementKey): Promise<number> {
    const plan = subscription ? await planHeld(tx, subscription) : await defaultPlan(tx);
    const included = plan.entitlements[key] ?? 0;
    const extra = subscription ? extraOf(await addonsHeld(tx, subscription.workspaceId, subscription.interval), key) : 0;
    const limit = raise(subscription && key === "seats" ? Math.min(included, subscription.seats) : included, extra);
    if (subscription && key === "automation_history_days") {
      const earlier = await earlierPlan(tx, subscription);
      return Math.max(limit, earlier ? historyOf(earlier) : 0);
    }
    return limit;
  }

  async modules(tx: Transaction, workspaceId: string): Promise<readonly PlanModule[]> {
    const { rows } = await tx.execute<{ modules: PlanModule[] | null }>(sql`select ${modulesHeld(sql`${workspaceId}::uuid`)} as modules`);
    return rows[0]?.modules ?? [];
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

  async isLocked(workspaceId: string, tx?: Transaction): Promise<boolean> {
    if (!tx) return this.database.run({ workspaceId }, (own) => this.isLocked(workspaceId, own));
    const [row] = await tx
      .select({ locked: sql<boolean>`${subscriptions.state} in ('LOCKED', 'PAUSED') or ${over}` })
      .from(subscriptions)
      .where(eq(subscriptions.workspaceId, workspaceId));
    return row?.locked ?? false;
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

  /** Deletes up to `limit` of the workspace's rows. */
  async erase(tx: Transaction, workspaceId: string, limit: number): Promise<number> {
    for (const table of [subscriptionEvents, billingDisputes, billingRefunds, billingPayments, billingInvoices, usageMeters, billingEvents, subscriptionAddons, billingRedemptions]) {
      const some = tx.select({ row: sql`ctid` }).from(table).where(eq(table.workspaceId, workspaceId)).limit(limit);
      const removed = (await tx.delete(table).where(sql`ctid in ${some}`)).rowCount ?? 0;
      if (removed > 0) return removed;
    }
    return (await tx.delete(subscriptions).where(eq(subscriptions.workspaceId, workspaceId))).rowCount ?? 0;
  }
}

const planHeld = (tx: Transaction, { planVersionId, interval }: Subscription) => planOf(tx, planVersionId, interval);

/** The plan before the last change, while its history still applies. */
async function earlierPlan(tx: Transaction, { previousPlanVersionId, planChangedAt, interval }: Subscription): Promise<Plan | null> {
  if (!previousPlanVersionId || !planChangedAt || planChangedAt.getTime() + HISTORY_GRACE_DAYS * 86_400_000 <= Date.now()) return null;
  return planOf(tx, previousPlanVersionId, interval);
}

/** As staff know it: the name and the version. */
export const labelOf = ({ name, number }: Pick<Plan, "name" | "number">) => `${name} v${number}`;

const nothingPlanned = { plannedPlanCode: null, plannedPlanVersionId: null, plannedInterval: null, plannedMinor: null, plannedAt: null };

/** When it ended and how, for the state it goes to. An unpaid one ends when the provider gives it up. */
function endOf({ state, trialEndsAt, periodEndsAt, endedAt, endedAs }: Subscription, change: SubscriptionChange, next: SubscriptionState) {
  if (next !== "LOCKED") return { endedAt: null, endedAs: null };
  if (change.type === "ENDED") return { endedAt: now, endedAs: "CANCELED" as const };
  if (state === "TRIALING") return { endedAt: trialEndsAt ?? now, endedAs: "EXPIRED" as const };
  return state === "CANCELING" ? { endedAt: periodEndsAt ?? now, endedAs: "CANCELED" as const } : { endedAt, endedAs };
}

/** What the history says about a change that gave `subscription` a new state. */
function eventOf({ state, endedAs }: Subscription, change: SubscriptionChange): SubscriptionEventKind | null {
  switch (change.type) {
    case "PAID":
      if (state === "PAUSED") return "RESUMED";
      return state === "PAST_DUE" || (state === "LOCKED" && !endedAs) ? "RECOVERED" : "STARTED";
    case "CANCELED":
      // It is over already, and the end follows.
      return change.periodEndsAt.getTime() > Date.now() ? "CANCEL_PLANNED" : null;
    case "CANCELLATION_UNDONE":
      return "CANCEL_REMOVED";
    case "TIME_OVER":
      return state === "TRIALING" ? "TRIAL_ENDED" : state === "PAST_DUE" ? "LOCKED" : "CANCELED";
    case "ENDED":
      return "CANCELED";
    default:
      return change.type;
  }
}

/** Whether the provider's subscription is as a request wanted it. */
function carriedOut({ kind, providerRef }: Pick<typeof subscriptionEvents.$inferSelect, "kind" | "providerRef">, found: ProviderSubscription): boolean {
  if (found.standing === "ENDED") return kind === "CANCELED" || kind === "CANCEL_PLANNED" || kind === "CHANGE_REMOVED";
  const cancelsAt = found.standing === "PAUSED" ? null : found.cancelsAt;
  switch (kind) {
    case "STARTED":
      return found.id !== providerRef;
    case "PLAN_CHANGED":
      return found.items.some(({ priceId }) => priceId === providerRef);
    case "CHANGE_PLANNED":
      return found.schedule?.next?.items.some(({ priceId }) => priceId === providerRef) ?? false;
    case "CHANGE_REMOVED":
      return !found.schedule?.next;
    case "PAUSED":
      return found.standing === "PAUSED";
    case "RESUMED":
      return found.standing !== "PAUSED";
    case "CANCEL_PLANNED":
      return cancelsAt !== null;
    case "CANCEL_REMOVED":
      return cancelsAt === null;
    default:
      return false;
  }
}

const historyOf = (plan: Plan) => plan.entitlements.automation_history_days ?? 0;

const audit = (tx: Transaction, workspaceId: string, action: string, changes: Record<string, unknown>) =>
  append(tx, { type: "SYSTEM", workspaceId }, { action, entityType: ENTITY, entityId: workspaceId, changes });
