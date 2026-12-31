import { Inject, Injectable, type OnApplicationBootstrap, type OnModuleInit } from "@nestjs/common";
import { readBillingSettings, readInboundPayloadDays } from "@folio/config/env";
import type { CreateCheckoutInput } from "@folio/contracts/billing";
import { billingEvents, billingPayments, billingRedemptions, subscriptionEvents, subscriptions } from "@folio/database/schema/billing";
import { and, asc, eq, gt, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import {
  Database,
  ErasurePurgers,
  InboundLedger,
  InboundSources,
  Jobs,
  Participants,
  apiError,
  failureCode,
  log,
  moduleAvailability,
  moduleName,
  notFound,
  type Availabilities,
  type InboundDelivery,
  type ModuleKey,
  type Transaction,
} from "../platform/public.js";
import { activeMemberCount, can, resolveActor, type ActorContext, type Permission } from "../tenancy/public.js";
import { type Addon, addonsHeld, addonsOf, withAddons } from "./addons.js";
import { CHECKOUT_MINUTES, releaseOverdue, releaseReservations, reserveCoupon, runningDiscount, usableCoupon } from "./coupons.js";
import { beginReading, keepMoney, moneyIsDue, readingDue } from "./money.js";
import { BillingProvider, BillingProviderRefused, BillingProviderUnavailable, type ProviderNews } from "./provider.js";
import { hasSamplesOnOffer, openModules, type Plan } from "./plans.js";
import { Subscriptions, billingPage, type ProviderSubscription } from "./subscriptions.js";
import type { BillingAddon, BillingInvoiceListResponse, BillingModule, BillingPlan, BillingPlanListResponse, BillingRedirectResponse, BillingResponse } from "./types.js";

export const BILLING_WEBHOOK_SOURCE = "hook.billing";
/** How many invoices a page shows; the provider's portal has the rest. */
const INVOICES = 24;
const BATCH = 100;
const meterKeys = ["campaign_emails_month", "whatsapp_conversations_month", "ai_credits_month"] as const;

const off = () => apiError(409, "BILLING_OFF", "This server does not use billing.");
const forbidden = () => apiError(403, "FORBIDDEN", "You do not have permission to do this.");
const notAvailable = () => apiError(409, "PLAN_NOT_AVAILABLE", "This plan can't be bought right now. Choose another plan.");
const unreachable = () => apiError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "The payment provider can't be reached. Try again in a minute.");

/** Turns the provider's failures into the API's; anything else passes. */
async function asked<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof BillingProviderRefused) log.error("The payment provider refused a request.", { errorCode: error.code });
    if (error instanceof BillingProviderRefused || error instanceof BillingProviderUnavailable) throw unreachable();
    throw error;
  }
}

/**
 * Everything between a workspace and the payment provider: the way to its pages, its reports, and what they change.
 * A report only says that something changed. The provider is then asked what is true now (BR-BIL-007).
 */
@Injectable()
export class Payments implements OnModuleInit, OnApplicationBootstrap {
  private readonly enabled = readBillingSettings(process.env).enabled;

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Jobs) private readonly jobs: Jobs,
    @Inject(Participants) private readonly participants: Participants,
    @Inject(InboundLedger) private readonly ledger: InboundLedger,
    @Inject(Subscriptions) private readonly subscriptions: Subscriptions,
    @Inject(BillingProvider) private readonly provider: BillingProvider,
  ) {}

  onModuleInit() {
    // An erasure removes what was stored while billing was on, also after it is off.
    this.participants.register(ErasurePurgers, {
      name: "billing.workspace",
      impl: {
        name: "billing.workspace",
        prepare: (workspaceId) => this.stopCharging(workspaceId),
        purge: (tx, workspaceId, limit) => this.subscriptions.erase(tx, workspaceId, limit),
      },
    });
    this.participants.register(InboundSources, {
      name: BILLING_WEBHOOK_SOURCE,
      impl: { source: BILLING_WEBHOOK_SOURCE, retentionDays: readInboundPayloadDays(process.env), process: (tx, delivery) => this.note(tx, delivery) },
    });
    if (!this.enabled || !this.provider.ready) return;
    this.jobs.every({ name: "billing.provider-news", everySeconds: 15, run: () => this.applyNews() });
    this.jobs.every({ name: "billing.subscription-requests", everySeconds: 15, run: () => this.settleRequests() });
    this.jobs.every({ name: "billing.provider-money", everySeconds: 15, run: () => this.readMoneyDue() });
    this.jobs.every({ name: "billing.provider-check", everySeconds: 3600, run: () => this.checkOverdue() });
    this.jobs.every({ name: "billing.coupon-reservations", everySeconds: 900, run: () => this.settleReservations() });
  }

  /** Nobody may be locked out without a way to pay, and nobody charged for a sample. */
  async onApplicationBootstrap() {
    if (!this.enabled) return;
    if (!this.provider.ready && process.env.NODE_ENV === "production") {
      throw new Error("Billing is on without the payment provider's keys: set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.");
    }
    if (!this.provider.live) return;
    if (await hasSamplesOnOffer(this.database.db)) {
      throw new Error("The payment provider's key is live, but the plans on offer are samples. Publish real versions in the platform admin, or set BILLING_PLANS_FILE and run `pnpm billing:plans`.");
    }
  }

  async overview(actor: ActorContext): Promise<BillingResponse> {
    this.assertOn();
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      await this.authorize(tx, actor, "billing.read");
      const { subscription, state, plan, seats, used } = await this.subscriptions.current(tx, actor.workspaceId);
      const held = await addonsHeld(tx, actor.workspaceId, subscription.interval);
      const entitlements = withAddons(plan.entitlements, held);
      const planned = await this.subscriptions.planned(tx, actor.workspaceId);
      return {
        data: {
          // On the workspace's own page the limits are what it has, add-ons included.
          plan: { ...this.shown(plan, [], await moduleAvailability(tx)), entitlements },
          plannedChange: planned && { planName: planned.plan.name, interval: planned.plan.interval, at: planned.at.toISOString(), lostModules: planned.lost.map(shownModule) },
          addons: held.map(({ id, name, entitlement, amount, quantity, priceMinor }) => ({ id, name, entitlement, amount, quantity, priceMinor: priceMinor ?? 0 })),
          discount: await runningDiscount(tx, actor.workspaceId),
          state,
          seats: { used: await activeMemberCount(tx, actor.workspaceId), limit: seats },
          meters: meterKeys.map((key) => ({ key, used: used.get(key) ?? 0, limit: entitlements[key] ?? 0 })).filter((meter) => meter.used > 0 || meter.limit > 0),
          trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null,
          periodEndsAt: subscription.periodEndsAt?.toISOString() ?? null,
          graceEndsAt: subscription.graceEndsAt?.toISOString() ?? null,
          hasPaymentAccount: this.provider.ready && subscription.providerSubscriptionId !== null,
        },
      };
    });
  }

  async plans(): Promise<BillingPlanListResponse> {
    this.assertOn();
    return this.database.run({}, async (tx) => {
      const plans = await this.subscriptions.offered(tx);
      const addons = await addonsOf(tx, plans.map(({ versionId }) => versionId));
      const available = await moduleAvailability(tx);
      return { data: plans.map((plan) => this.shown(plan, addons(plan.versionId, plan.interval), available)) };
    });
  }

  /** Where the Owner pays for a plan. Nothing changes here until the provider reports the payment. */
  async checkout(actor: ActorContext, input: CreateCheckoutInput): Promise<BillingRedirectResponse> {
    this.assertOn();
    const { workspaceId } = actor;
    const { plan, priceId, addonPriceIds, known } = await this.database.run({ workspaceId }, async (tx) => {
      await this.authorize(tx, actor, "billing.manage");
      // By the month comes first where both are sold.
      const plan = (await this.subscriptions.offered(tx)).find(({ code, interval }) => code === input.planCode && interval === (input.interval ?? interval));
      if (!plan?.providerPriceId || !this.sells(plan)) throw notAvailable();
      const most = plan.entitlements.seats ?? 1;
      if (input.seats > most) throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { seats: `This plan has at most ${most} seats.` });
      const wanted = new Set(input.addonIds);
      const addons = (await addonsOf(tx, [plan.versionId]))(plan.versionId, plan.interval).filter(({ id }) => wanted.has(id));
      if (addons.length !== wanted.size || !addons.every(sellable)) throw apiError(409, "ADDON_NOT_AVAILABLE", "An add-on can't be bought with this plan right now. Choose again.");
      const extra = addons.reduce((sum, { entitlement, amount }) => (entitlement === "seats" ? sum + amount : sum), 0);
      const members = await activeMemberCount(tx, workspaceId);
      if (input.seats + extra < members) {
        throw apiError(400, "INVALID_INPUT", "Check the details and try again.", { seats: `This workspace has ${members} active members. Choose at least ${members - extra} seats.` });
      }
      // Said before anything is asked of the provider. The use itself is only held once the way is clear.
      const [starting] = await tx.select({ id: subscriptionEvents.id }).from(subscriptionEvents).where(and(eq(subscriptionEvents.state, "SENDING"), eq(subscriptionEvents.kind, "STARTED")));
      if (starting) throw apiError(409, "SUBSCRIPTION_EXISTS", "A subscription is being started for this workspace. Look again in a minute.");
      if (input.couponCode) await usableCoupon(tx, workspaceId, input.couponCode, plan);
      return { plan, priceId: plan.providerPriceId, addonPriceIds: addons.flatMap(({ providerPriceId }) => providerPriceId ?? []), known: (await this.subscriptions.current(tx, workspaceId)).subscription.providerCustomerId };
    });
    const customerId = known && (await asked(this.provider.knowsCustomer(workspaceId, known))) ? known : await this.newPayer(actor, known);
    await asked(this.provider.closeCheckouts(workspaceId, customerId));
    // Asked after the open checkouts are closed, so that whatever was paid until then is found and not sold twice.
    const existing = await asked(this.provider.subscription(workspaceId, customerId));
    if (existing && existing.standing !== "ENDED") {
      await asked(this.ask(workspaceId));
      throw apiError(409, "SUBSCRIPTION_EXISTS", "This workspace already has a subscription. Change it under Manage payment.");
    }
    const backUrl = billingPage(workspaceId);
    const terms = await this.database.run({ workspaceId }, async (tx) => {
      await releaseReservations(tx, workspaceId);
      return input.couponCode ? reserveCoupon(tx, workspaceId, input.couponCode, plan) : null;
    });
    const coupon = terms && { terms, minutes: CHECKOUT_MINUTES };
    const url = await asked(this.provider.startCheckout({ workspaceId, customerId, priceId, seats: input.seats, addonPriceIds, coupon, doneUrl: `${backUrl}?checkout=done`, backUrl }));
    return { data: { url } };
  }

  async portal(actor: ActorContext): Promise<BillingRedirectResponse> {
    this.assertOn();
    const { providerCustomerId, providerSubscriptionId } = await this.stored(actor, "billing.manage");
    if (!providerCustomerId || !providerSubscriptionId) throw apiError(409, "NO_SUBSCRIPTION", "Choose a plan first.");
    return { data: { url: await asked(this.provider.openPortal(actor.workspaceId, providerCustomerId, billingPage(actor.workspaceId))) } };
  }

  async invoices(actor: ActorContext): Promise<BillingInvoiceListResponse> {
    this.assertOn();
    const { providerCustomerId } = await this.stored(actor, "billing.read");
    const invoices = providerCustomerId ? await asked(this.provider.invoices(actor.workspaceId, providerCustomerId, INVOICES)) : [];
    return { data: invoices.map((invoice) => ({ ...invoice, issuedAt: invoice.issuedAt.toISOString() })) };
  }

  /** 404 where no provider reports, as for any unknown address. */
  assertReceives() {
    if (!this.enabled || !this.provider.ready) throw notFound();
  }

  /** The news in a webhook request, or null when nothing proves who sent it. */
  read(raw: Buffer, signature: string | undefined): ProviderNews | null {
    return this.provider.read(raw, signature);
  }

  /** Stores the news before the provider hears back: which event and for whom, not the names and addresses in it. */
  async receive(news: ProviderNews): Promise<void> {
    const { customerId, paymentId } = news;
    if (!customerId && !paymentId) return;
    // A payment that is not copied yet is found by the reading after its own news, which asks about disputes too.
    const [payer] = await this.database.run({ systemJob: "billing" }, (tx) =>
      customerId
        ? tx.select({ workspaceId: subscriptions.workspaceId }).from(subscriptions).where(eq(subscriptions.providerCustomerId, customerId))
        : tx.select({ workspaceId: billingPayments.workspaceId }).from(billingPayments).where(eq(billingPayments.providerChargeId, String(paymentId))),
    );
    const stored = await this.ledger.receive({
      workspaceId: payer?.workspaceId ?? null,
      source: BILLING_WEBHOOK_SOURCE,
      targetId: null,
      externalId: news.id,
      body: Buffer.from(JSON.stringify({ type: news.type })),
    });
    // Another server on the same account, or a workspace that was erased.
    if (!payer && stored.deliveryId) await this.ledger.rejectUnresolved(stored.deliveryId, "CUSTOMER_NOT_FOUND");
  }

  /** From the ledger to the workspace's list of news, where the next round finds it. */
  private async note(tx: Transaction, delivery: InboundDelivery) {
    const { type = "unknown" } = JSON.parse(delivery.payload?.toString("utf8") ?? "{}") as { type?: string };
    await tx.insert(billingEvents).values({ providerEventId: delivery.externalId, workspaceId: delivery.workspaceId, type }).onConflictDoNothing();
    return undefined;
  }

  /** Asks the provider about every workspace with news. What cannot be answered now is asked again by the next round. */
  async applyNews(): Promise<void> {
    await this.askAbout((tx, after) =>
      tx
        .selectDistinct({ id: billingEvents.workspaceId })
        .from(billingEvents)
        .where(and(isNull(billingEvents.appliedAt), after === null ? undefined : gt(billingEvents.workspaceId, after)))
        .orderBy(asc(billingEvents.workspaceId))
        .limit(BATCH),
    );
  }

  /** Subscriptions whose last news may be lost: a period that ended without a word, or a payment that is overdue. An unpaid one may have been given up. */
  async checkOverdue(): Promise<void> {
    const silent = and(eq(subscriptions.state, "ACTIVE"), sql`${subscriptions.periodEndsAt} < statement_timestamp() - interval '1 hour'`);
    const unpaid = and(eq(subscriptions.state, "LOCKED"), isNull(subscriptions.endedAt), isNotNull(subscriptions.providerSubscriptionId));
    await this.askAbout((tx, after) =>
      tx
        .select({ id: subscriptions.workspaceId })
        .from(subscriptions)
        .where(and(isNotNull(subscriptions.providerCustomerId), or(silent, eq(subscriptions.state, "PAST_DUE"), unpaid), after === null ? undefined : gt(subscriptions.workspaceId, after)))
        .orderBy(asc(subscriptions.workspaceId))
        .limit(BATCH),
    );
  }

  /** Requests of operators whose result is not known yet. */
  async settleRequests(): Promise<void> {
    await this.askAbout((tx, after) =>
      tx
        .select({ id: subscriptionEvents.workspaceId })
        .from(subscriptionEvents)
        .where(and(eq(subscriptionEvents.state, "SENDING"), after === null ? undefined : gt(subscriptionEvents.workspaceId, after)))
        .orderBy(asc(subscriptionEvents.workspaceId))
        .limit(BATCH),
    );
  }

  /** Uses of coupons that checkouts hold and that nobody paid for. The provider is asked first, because its news may be late. */
  async settleReservations(): Promise<void> {
    await this.askAbout((tx, after) =>
      tx
        .selectDistinct({ id: billingRedemptions.workspaceId })
        .from(billingRedemptions)
        .where(and(eq(billingRedemptions.state, "RESERVED"), sql`${billingRedemptions.reservedUntil} < statement_timestamp()`, after === null ? undefined : gt(billingRedemptions.workspaceId, after)))
        .orderBy(asc(billingRedemptions.workspaceId))
        .limit(BATCH),
    );
  }

  /**
   * Reads invoices, payments and refunds again where something was heard, and once a day everywhere. Apart from the
   * subscriptions, because what a workspace may do must not wait for it.
   */
  async readMoneyDue(): Promise<void> {
    await this.askAbout(
      (tx, after) =>
        tx
          .select({ id: subscriptions.workspaceId })
          .from(subscriptions)
          .where(and(isNotNull(subscriptions.providerCustomerId), readingDue, after === null ? undefined : gt(subscriptions.workspaceId, after)))
          .orderBy(asc(subscriptions.workspaceId))
          .limit(BATCH),
      (id) => this.readMoney(id),
    );
  }

  /** Copies what the provider has about the workspace's money now. Returns whether the answer was used. */
  async readMoney(workspaceId: string): Promise<boolean> {
    const reading = await this.database.run({ workspaceId }, (tx) => beginReading(tx, workspaceId));
    if (!reading) return false;
    const found = await this.provider.money(workspaceId, reading.customerId, reading.payments);
    return this.database.run({ workspaceId }, (tx) => keepMoney(tx, workspaceId, found, reading));
  }

  private async askAbout(find: (tx: Transaction, after: string | null) => PromiseLike<Array<{ id: string }>>, ask: (id: string) => Promise<unknown> = (id) => this.ask(id)): Promise<void> {
    let after: string | null = null;
    for (;;) {
      const from = after;
      const page: Array<{ id: string }> = await this.database.run({ systemJob: "billing" }, async (tx) => find(tx, from));
      for (const { id } of page) {
        try {
          await ask(id);
        } catch (error) {
          log.error("A workspace could not be read from the payment provider.", {
            workspaceId: id,
            errorCode: error instanceof BillingProviderRefused ? error.code : error instanceof BillingProviderUnavailable ? "PROVIDER_UNAVAILABLE" : failureCode(error),
          });
          // A provider that does not answer will not answer for the others either.
          if (error instanceof BillingProviderUnavailable) return;
        }
      }
      const last = page.at(-1);
      if (page.length < BATCH || !last) return;
      after = last.id;
    }
  }

  /** Asks the provider for the workspace's subscription and applies the answer, unless something changed meanwhile. */
  async ask(workspaceId: string): Promise<boolean> {
    const { subscription, news, startedAt, waiting } = await this.database.run({ workspaceId }, async (tx) => ({
      subscription: (await this.subscriptions.current(tx, workspaceId)).subscription,
      news: await tx.select({ id: billingEvents.providerEventId }).from(billingEvents).where(isNull(billingEvents.appliedAt)),
      startedAt: await readingStart(tx),
      waiting: (await tx.select({ id: subscriptionEvents.id }).from(subscriptionEvents).where(eq(subscriptionEvents.state, "SENDING"))).length > 0,
    }));
    const { providerCustomerId, providerSubscriptionId, version } = subscription;
    let found: ProviderSubscription | null = null;
    if (providerCustomerId) {
      found = await this.provider.subscription(workspaceId, providerCustomerId);
      // Known here and unknown there, as after a deletion by hand: it has ended.
      if (!found && providerSubscriptionId) found = { id: providerSubscriptionId, items: [], schedule: null, paymentMethodId: null, couponId: null, discount: null, standing: "ENDED", endedAt: new Date() };
    }
    // A schedule with nothing more to do only stands in the way of the next change. One in the making is left alone.
    if (found?.schedule?.spent && !waiting) {
      try {
        await this.provider.releaseSchedule(workspaceId, found.schedule.id);
      } catch (error) {
        log.warn("A schedule with nothing to do could not be released at the payment provider.", { workspaceId, errorCode: failureCode(error) });
      }
    }
    return this.database.run({ workspaceId }, async (tx) => {
      if (found && !(await this.subscriptions.follow(tx, workspaceId, found, version))) return false;
      if (providerCustomerId) await this.subscriptions.settle(tx, workspaceId, found, startedAt);
      await releaseOverdue(tx, workspaceId);
      // Only the news from before the question: later news may be about something the answer did not know.
      const ids = news.map(({ id }) => id);
      if (ids.length > 0) {
        await tx.update(billingEvents).set({ appliedAt: sql`statement_timestamp()` }).where(inArray(billingEvents.providerEventId, ids));
        await moneyIsDue(tx, workspaceId);
      }
      return true;
    });
  }

  /** The workspace is about to be erased, and nobody will be left to cancel. */
  private async stopCharging(workspaceId: string): Promise<void> {
    const [row] = await this.database.run({ workspaceId }, (tx) =>
      tx.select({ customerId: subscriptions.providerCustomerId }).from(subscriptions).where(eq(subscriptions.workspaceId, workspaceId)),
    );
    if (!row?.customerId) return;
    try {
      await this.provider.forgetCustomer(workspaceId, row.customerId);
    } catch (error) {
      log.error(`An erased workspace may still be charged. Delete customer ${row.customerId} at the payment provider.`, { workspaceId, errorCode: failureCode(error) });
    }
  }

  private async newPayer(actor: ActorContext, replacing: string | null): Promise<string> {
    const { workspaceId } = actor;
    const customerId = await asked(this.provider.createCustomer(workspaceId, replacing));
    return this.database.run({ workspaceId }, async (tx) => {
      await this.authorize(tx, actor, "billing.manage");
      return this.subscriptions.payer(tx, workspaceId, customerId, replacing);
    });
  }

  private stored(actor: ActorContext, permission: Permission) {
    return this.database.run({ workspaceId: actor.workspaceId }, async (tx) => {
      await this.authorize(tx, actor, permission);
      return (await this.subscriptions.current(tx, actor.workspaceId)).subscription;
    });
  }

  /** Re-reads the caller inside the unit of work: a role taken away since the request began stops it. */
  private async authorize(tx: Transaction, actor: ActorContext, permission: Permission) {
    const caller = await resolveActor(tx, actor);
    if (caller.membershipId !== actor.membershipId) throw notFound();
    if (!can(caller, permission)) throw forbidden();
  }

  assertOn() {
    if (!this.enabled) throw off();
  }

  /** BR-BIL-001: a sample can be bought in the provider's test mode only. */
  sells(plan: Plan) {
    // Prices of the provider's test mode do not exist in its live mode, nor the other way round.
    const priced = plan.providerPriceId !== null && (plan.pricesLive ?? this.provider.live) === this.provider.live;
    return this.provider.ready && plan.active && priced && !(plan.sample && this.provider.live);
  }

  private shown(plan: Plan, addons: readonly Addon[], modules: Availabilities): BillingPlan {
    const { code, name, description, interval, priceMinor, currency, isDefault, sample, entitlements } = plan;
    return { code, name, description, interval, priceMinor, currency, isDefault, sample, available: this.sells(plan), modules: openModules(plan.modules, modules).map(shownModule), entitlements, addons: this.sells(plan) ? addons.filter(sellable).map(shownAddon) : [] };
  }
}

const readingStart = async (tx: Transaction) => (await tx.execute<{ at: string }>(sql`select clock_timestamp()::text as at`)).rows[0]?.at ?? new Date().toISOString();

/** Its price for the plan's interval exists at the provider. */
export const sellable = ({ priceMinor, providerPriceId }: Addon) => priceMinor !== null && providerPriceId !== null;
const shownModule = (key: ModuleKey): BillingModule => ({ key, name: moduleName(key) });
const shownAddon = ({ id, name, entitlement, amount, priceMinor }: Addon): BillingAddon => ({ id, name, entitlement, amount, priceMinor: priceMinor ?? 0 });
