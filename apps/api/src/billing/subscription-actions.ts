import { Inject, Injectable } from "@nestjs/common";
import { billingPlanVersions as versions, subscriptionEvents as events, type CancelCategory, type PlanInterval, type PlanModule, type SubscriptionEventDetails, type SubscriptionEventKind } from "@folio/database/schema/billing";
import { and, eq } from "drizzle-orm";
import { Database, apiError, failureCode, log, notFound, type Transaction } from "../platform/public.js";
import { workspaceSettings } from "../tenancy/public.js";
import { type HeldAddon, addonsHeld, addonsOf, withAddons } from "./addons.js";
import { discounted, runningDiscount } from "./coupons.js";
import { moneyIsDue } from "./money.js";
import { Payments, sellable } from "./payments.js";
import { type Plan, offeredPlans } from "./plans.js";
import { BillingProvider, BillingProviderRefused, BillingProviderUnavailable, type ItemsChange } from "./provider.js";
import { type ProviderItem, type ProviderSubscription, type Subscription, type SubscriptionStatus, Subscriptions, labelOf, statusOf } from "./subscriptions.js";

/** Who asks for what. The same `requestId` is the same request, however often it is sent. */
export interface ActionRequest {
  workspaceId: string;
  requestId: string;
  operatorId: string;
}
export interface PlanChoice {
  planCode: string;
  interval: PlanInterval;
}
/** Written in the same transaction as the request. */
type Note = (tx: Transaction, facts: { before?: Record<string, unknown>; after?: Record<string, unknown>; details?: Record<string, unknown> }) => Promise<void>;

/** What a change of the plan does (BR-OPS-023). Amounts are in the smallest unit of the plan's currency. */
export interface PlanChangePreview {
  /** At once, at the next renewal, or with a new subscription that is paid at once. */
  timing: "NOW" | "RENEWAL" | "START";
  at: Date | null;
  plan: Pick<Plan, "code" | "name" | "number" | "interval" | "currency">;
  seats: number;
  /** One interval with add-ons: now, then, and then less the coupon that runs. */
  currentMinor: number;
  totalMinor: number;
  chargedMinor: number;
  /** What it adds to the next invoice, counted from `prorationAt`. Null: nothing, or not known before. */
  prorationMinor: number | null;
  prorationAt: Date | null;
  /** Everything that the plan and the add-ons that stay allow. */
  entitlements: Plan["entitlements"];
  modulesLost: PlanModule[];
  addonsKept: string[];
  addonsLost: string[];
  /** Another change waits for the renewal, and this one takes its place. */
  replacesPlanned: boolean;
  /** False when a new subscription cannot be paid, because no card or account is saved. */
  payable: boolean;
  /** Of the subscription that this was worked out for. */
  version: number;
}

/** A preview is used for this long. Later the difference may be another one. */
const PREVIEW_MS = 60 * 60 * 1000;

const unreachable = () => apiError(503, "PAYMENT_PROVIDER_UNAVAILABLE", "Stripe can't be reached, and nothing was changed. Try again in a minute.");
const changed = () => apiError(409, "VERSION_CONFLICT", "This subscription changed since you looked at it. Check it and try again.");
const wrongState = (message: string) => apiError(409, "SUBSCRIPTION_STATE", message);
const notOnSale = () => apiError(409, "PLAN_NOT_AVAILABLE", "This plan can't be sold for this interval right now. Choose another one.");
const declined = (message: string) => apiError(409, "PAYMENT_DECLINED", message);

/** The provider has it: there is something to change, pause or cancel. */
const RUNNING: readonly SubscriptionStatus[] = ["ACTIVE", "PAST_DUE", "UNPAID", "PAUSED"];
const ENDED: readonly SubscriptionStatus[] = ["EXPIRED", "CANCELED"];

/** Everything about the subscription that a decision needs. */
interface Situation {
  subscription: Subscription;
  status: SubscriptionStatus;
  plan: Plan;
  held: HeldAddon[];
}
interface Target {
  plan: Plan;
  seats: number;
  addons: Array<{ from: HeldAddon; to: { name: string; priceMinor: number; providerPriceId: string | null; quantity: number } | null }>;
  currentMinor: number;
  totalMinor: number;
  timing: PlanChangePreview["timing"];
}
interface Wanted {
  kind: SubscriptionEventKind;
  details?: SubscriptionEventDetails;
  planVersionId?: string;
  providerRef?: string | null;
  category?: CancelCategory;
  reason?: string;
}

const nameOf = ({ name, quantity }: { name: string; quantity: number }) => (quantity === 1 ? name : `${quantity} × ${name}`);

/** What a subscription is made of at the provider, the plan first. */
function itemsOf({ plan, seats, addons }: Pick<Target, "plan" | "seats" | "addons">): ProviderItem[] {
  if (!plan.providerPriceId) throw notOnSale();
  return [{ priceId: plan.providerPriceId, quantity: seats }, ...addons.flatMap(({ to }) => (to?.providerPriceId ? [{ priceId: to.providerPriceId, quantity: to.quantity }] : []))];
}
const itemsNow = (found: ProviderSubscription, plan: Plan): ProviderSubscription["items"] => [...found.items].sort((a, b) => Number(b.priceId === plan.providerPriceId) - Number(a.priceId === plan.providerPriceId));

/**
 * What an operator can do with a subscription (BR-OPS-022 to BR-OPS-024). A trial is Folio's own and changes at once.
 * Anything else is written down before the provider hears of it, sent once, and done when the provider's subscription is as
 * the request wanted it: seen at once, or by a later reading when no answer came.
 */
@Injectable()
export class SubscriptionActions {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(Subscriptions) private readonly subscriptions: Subscriptions,
    @Inject(Payments) private readonly payments: Payments,
    @Inject(BillingProvider) private readonly provider: BillingProvider,
  ) {}

  /** `from`: when the difference is counted from, to get the same one as before. */
  async preview(workspaceId: string, choice: PlanChoice, from = new Date()): Promise<PlanChangePreview> {
    this.payments.assertOn();
    const { situation, target, discount } = await this.database.run({ workspaceId }, async (tx) => {
      const situation = await this.situation(tx, workspaceId);
      return { situation, target: await this.target(tx, situation, choice), discount: await runningDiscount(tx, workspaceId) };
    });
    const { subscription, plan: held, status } = situation;
    const { plan, seats, addons, currentMinor, totalMinor, timing } = target;
    let at = timing === "RENEWAL" ? subscription.periodEndsAt : null;
    let prorationMinor: number | null = null;
    let prorationAt: Date | null = null;
    let payable = true;
    if (timing === "START") payable = (await this.asked(this.savedMethod(workspaceId, subscription))) !== null;
    else if (status !== "TRIALING") {
      const found = await this.asked(this.running(workspaceId, situation));
      if (found.standing === "PAID" || found.standing === "UNPAID") {
        if (timing === "RENEWAL") at = found.periodEndsAt;
        else {
          prorationAt = new Date(Math.floor(from.getTime() / 1000) * 1000);
          prorationMinor = await this.asked(this.provider.previewChange(workspaceId, { subscriptionId: found.id, from: itemsNow(found, held), to: itemsOf(target) }, prorationAt));
        }
      }
    }
    const renews = at ?? subscription.periodEndsAt;
    // A new subscription begins without the coupon of the one before.
    const applies = discount && timing !== "START" && (!discount.endsAt || !renews || new Date(discount.endsAt) > renews) ? discount : null;
    return {
      timing, at, plan, seats, currentMinor, totalMinor, chargedMinor: discounted(totalMinor, applies), prorationMinor, prorationAt,
      entitlements: this.allowed(target), modulesLost: await this.lost(held, plan),
      addonsKept: addons.flatMap(({ to }) => (to ? nameOf(to) : [])), addonsLost: addons.flatMap(({ from, to }) => (to ? [] : nameOf(from))),
      replacesPlanned: subscription.plannedPlanVersionId !== null, payable, version: subscription.version,
    };
  }

  /** An upgrade applies now, a downgrade and another interval at the next renewal, and an ended one starts again (BR-OPS-023). */
  async changePlan(request: ActionRequest, choice: PlanChoice & { version: number; prorationAt: Date | null; reason: string }, note: Note): Promise<void> {
    const { workspaceId, requestId } = request;
    const { reason } = choice;
    if (choice.prorationAt && Math.abs(Date.now() - choice.prorationAt.getTime()) > PREVIEW_MS) throw changed();
    const kinds = ["STARTED", "PLAN_CHANGED", "CHANGE_PLANNED"] as const;
    if (await this.isKnown(request, kinds)) return;
    // The history keeps what the change adds to the next invoice, as the provider counts it and not as the caller says.
    const { prorationMinor } = choice.prorationAt ? await this.preview(workspaceId, choice, choice.prorationAt) : { prorationMinor: null };
    let target: Target | undefined;
    const begun = await this.begin(request, kinds, note, async (tx, situation) => {
      const { subscription, status, plan: held } = situation;
      if (subscription.version !== choice.version) throw changed();
      target = await this.target(tx, situation, choice);
      const { plan, seats, timing } = target;
      const facts = { before: { plan: labelOf(held), interval: held.interval }, after: { plan: labelOf(plan), interval: plan.interval } };
      const details = { from: labelOf(held), to: labelOf(plan), interval: plan.interval };
      if (status === "TRIALING") {
        await this.subscriptions.choose(tx, workspaceId, { planCode: plan.code, interval: plan.interval, seats });
        return { facts, wanted: { kind: "PLAN_CHANGED", reason, details }, local: true };
      }
      const money = timing === "NOW" && prorationMinor !== null ? { prorationMinor, currency: plan.currency } : {};
      const providerRef = timing === "START" ? subscription.providerSubscriptionId : plan.providerPriceId;
      const kind = timing === "START" ? "STARTED" : timing === "NOW" ? "PLAN_CHANGED" : "CHANGE_PLANNED";
      return { facts: { ...facts, details: { timing, ...money } }, wanted: { kind, reason, planVersionId: plan.versionId, providerRef, details: { ...details, ...money, ...(timing === "RENEWAL" && subscription.periodEndsAt ? { at: subscription.periodEndsAt.toISOString() } : {}) } } };
    });
    if (!begun || !target) return;
    const wanted = target;
    const { subscription } = begun;
    if (wanted.timing === "START") return this.start(request, subscription, itemsOf(wanted));
    await this.send(request, begun, async (found, write) => {
      const change: ItemsChange = { subscriptionId: found.id, from: itemsNow(found, begun.plan), to: itemsOf(wanted) };
      if (found.schedule) await write(this.provider.releaseSchedule(workspaceId, found.schedule.id));
      if (wanted.timing === "RENEWAL") await write(this.provider.planChange(workspaceId, change, wanted.plan.interval, requestId));
      // While it is paused no period runs, so there is no difference to count.
      else await write(this.provider.changeItems(workspaceId, change, found.standing === "PAUSED" ? null : (choice.prorationAt ?? new Date()), requestId));
    });
  }

  async removePlannedChange(request: ActionRequest, note: Note): Promise<void> {
    const begun = await this.begin(request, ["CHANGE_REMOVED"], note, async (_tx, { subscription }) => {
      if (!subscription.plannedPlanVersionId) throw wrongState("No change of the plan is planned.");
      return { wanted: { kind: "CHANGE_REMOVED" } };
    });
    if (!begun) return;
    await this.send(request, begun, async (found, write) => {
      if (found.schedule) await write(this.provider.releaseSchedule(request.workspaceId, found.schedule.id));
    });
  }

  /** Some days more for a trial that runs, or from now for one that expired (BR-OPS-024). */
  async extendTrial(request: ActionRequest, { days, reason }: { days: number; reason: string }, note: Note): Promise<void> {
    await this.begin(request, ["TRIAL_EXTENDED", "TRIAL_REOPENED"], note, async (tx, { subscription, status }) => {
      if (status !== "TRIALING" && status !== "EXPIRED") throw wrongState("Only a trial that runs or has expired can be extended.");
      const until = (await this.subscriptions.extendTrial(tx, request.workspaceId, days)).toISOString();
      return {
        local: true,
        facts: { before: { trialEndsAt: subscription.trialEndsAt?.toISOString() ?? null }, after: { trialEndsAt: until }, details: { days } },
        wanted: { kind: status === "TRIALING" ? "TRIAL_EXTENDED" : "TRIAL_REOPENED", reason, details: { days, at: until } },
      };
    });
  }

  async pause(request: ActionRequest, { reason }: { reason: string }, note: Note): Promise<void> {
    const begun = await this.begin(request, ["PAUSED"], note, async (_tx, { subscription, status }) => {
      if (status !== "ACTIVE" || subscription.state === "CANCELING") throw wrongState("Only an active subscription that renews can be paused.");
      return { wanted: { kind: "PAUSED", reason } };
    });
    if (!begun) return;
    await this.send(request, begun, async (found, write) => {
      if (found.schedule) await write(this.provider.releaseSchedule(request.workspaceId, found.schedule.id));
      if (found.standing !== "PAUSED") await write(this.provider.pause(request.workspaceId, found.id, request.requestId));
    });
  }

  async resume(request: ActionRequest, { reason }: { reason: string }, note: Note): Promise<void> {
    const begun = await this.begin(request, ["RESUMED"], note, async (_tx, { status }) => {
      if (status !== "PAUSED") throw wrongState("Only a paused subscription can be resumed.");
      return { wanted: { kind: "RESUMED", reason } };
    });
    if (!begun) return;
    await this.send(request, begun, async (found, write) => {
      if (found.standing !== "PAUSED") return;
      if (!(await write(this.provider.resume(request.workspaceId, found.id, request.requestId)))) {
        throw new Declined("The payment did not go through, so the subscription stays paused. Its invoice is under Billing, where you can try again.");
      }
    });
  }

  /** At the end of a paid period, or now without a refund. Where no paid period runs, only now. */
  async cancel(request: ActionRequest, { when, category, reason }: { when: "NOW" | "PERIOD_END"; category: CancelCategory; reason: string }, note: Note): Promise<void> {
    const { workspaceId } = request;
    const now = when === "NOW";
    const begun = await this.begin(request, ["CANCELED", "CANCEL_PLANNED"], note, async (tx, { subscription, status }) => {
      const facts = { details: { when, category } };
      if (status === "TRIALING" && now) {
        await this.subscriptions.change(tx, workspaceId, { type: "ENDED" }, false);
        return { facts, local: true, wanted: { kind: "CANCELED", category, reason } };
      }
      if (status === "TRIALING") throw wrongState("A trial ends by itself, and nothing is charged. Cancel it now, or let it end.");
      if (!RUNNING.includes(status)) throw wrongState("This subscription has ended already.");
      if (!now && subscription.state === "CANCELING") throw wrongState("This subscription ends at the end of the period already.");
      if (!now && status !== "ACTIVE") throw wrongState("There is no paid period to wait for. Cancel it now.");
      return { facts, wanted: { kind: now ? "CANCELED" : "CANCEL_PLANNED", category, reason, details: !now && subscription.periodEndsAt ? { at: subscription.periodEndsAt.toISOString() } : {} } };
    });
    if (!begun) return;
    await this.send(request, begun, async (found, write) => {
      if (found.standing === "ENDED") return;
      if (found.schedule) await write(this.provider.releaseSchedule(workspaceId, found.schedule.id));
      await write(this.provider.cancel(workspaceId, found.id, when, request.requestId));
    });
  }

  async keep(request: ActionRequest, note: Note): Promise<void> {
    const begun = await this.begin(request, ["CANCEL_REMOVED"], note, async (_tx, { subscription, status }) => {
      if (status !== "ACTIVE" || subscription.state !== "CANCELING") throw wrongState("No cancellation is planned.");
      return { wanted: { kind: "CANCEL_REMOVED" } };
    });
    if (!begun) return;
    await this.send(request, begun, async (found, write) => {
      if (found.standing === "ENDED") throw new Declined("The subscription has ended meanwhile. Start a new one.", "SUBSCRIPTION_STATE");
      if (found.standing !== "PAUSED" && found.cancelsAt) await write(this.provider.keep(request.workspaceId, found.id, request.requestId));
    });
  }

  /** A new subscription for the saved payment method, once nothing else can be paid any more. */
  private async start(request: ActionRequest, subscription: Subscription, items: ProviderItem[]): Promise<void> {
    const { workspaceId, requestId } = request;
    const customerId = subscription.providerCustomerId;
    await this.attempt(request, async (write) => {
      if (!customerId) throw noMethod();
      await this.provider.closeCheckouts(workspaceId, customerId);
      const found = await this.provider.subscription(workspaceId, customerId);
      if (found && found.standing !== "ENDED") throw new Declined("This business has a running subscription at Stripe already. Look again in a minute.", "SUBSCRIPTION_EXISTS");
      const paymentMethodId = found?.paymentMethodId ?? (await this.provider.paymentMethod(workspaceId, customerId));
      if (!paymentMethodId) throw noMethod();
      await write(this.provider.start(workspaceId, { customerId, items, paymentMethodId }, requestId));
    });
  }

  /** Carries a request out on the subscription as the provider has it now. */
  private send(request: ActionRequest, situation: Situation, work: (found: ProviderSubscription, write: <T>(step: Promise<T>) => Promise<T>) => Promise<void>): Promise<void> {
    return this.attempt(request, async (write) => work(await this.running(request.workspaceId, situation), write));
  }

  /**
   * Does the work of a request that is written down. A refusal, or an answer that nothing was sent, settles it as failed; no
   * answer leaves it waiting. What was carried out is settled by reading the subscription again.
   */
  private async attempt({ workspaceId, requestId }: ActionRequest, work: (write: <T>(step: Promise<T>) => Promise<T>) => Promise<void>): Promise<void> {
    // Until the first step that changes something, no answer means that nothing happened.
    let sent = false;
    let done = 0;
    const write = async <T>(step: Promise<T>): Promise<T> => {
      sent = true;
      const answer = await step;
      done += 1;
      return answer;
    };
    try {
      await work(write);
    } catch (error) {
      if (error instanceof BillingProviderUnavailable && sent && !error.untouched) return;
      const code = error instanceof BillingProviderRefused ? (error.declineCode ?? error.code) : error instanceof BillingProviderUnavailable ? "NOT_SENT" : error instanceof Declined ? error.code : failureCode(error);
      await this.database.run({ workspaceId }, (tx) =>
        tx.update(events).set({ state: "FAILED", failureCode: code.slice(0, 100) }).where(and(eq(events.id, requestId), eq(events.workspaceId, workspaceId), eq(events.state, "SENDING"))),
      );
      await this.read(workspaceId);
      if (error instanceof Declined) throw error.answer();
      // The first step of two went through: a planned change is gone, and what should follow it did not happen.
      const also = done > 0 ? " The change that was planned before is removed." : "";
      if (error instanceof BillingProviderUnavailable) throw done > 0 ? apiError(503, "PAYMENT_PROVIDER_UNAVAILABLE", `Stripe can't be reached, and this was not done.${also} Try again in a minute.`) : unreachable();
      if (error instanceof BillingProviderRefused) {
        if (error.status === 402) throw declined("The saved payment method was refused, and nothing was started. The Owner has to pay under Settings, Billing.");
        throw apiError(409, "SUBSCRIPTION_CHANGE_REFUSED", `Stripe refused this change, and it was not made.${also}`, { code: error.code });
      }
      throw error;
    }
    await this.read(workspaceId);
  }

  /** Reads the subscription now. When this fails, the job does it later. */
  private async read(workspaceId: string): Promise<void> {
    try {
      await this.payments.ask(workspaceId);
      await this.database.run({ workspaceId }, (tx) => moneyIsDue(tx, workspaceId));
    } catch (error) {
      log.warn("The subscription will be read from the payment provider later.", { workspaceId, errorCode: failureCode(error) });
    }
  }

  /**
   * Checks and writes a request down under the subscription's lock, or carries a local one out. Returns null when there is
   * nothing to send: it was local, or it was sent before.
   */
  private async begin(
    { workspaceId, requestId, operatorId }: ActionRequest,
    kinds: readonly SubscriptionEventKind[],
    note: Note,
    decide: (tx: Transaction, situation: Situation) => Promise<{ wanted: Wanted; facts?: Parameters<Note>[1]; local?: boolean }>,
  ): Promise<Situation | null> {
    this.payments.assertOn();
    return this.database.run({ workspaceId }, async (tx) => {
      const situation = await this.situation(tx, workspaceId);
      const [same] = await tx.select({ kind: events.kind }).from(events).where(and(eq(events.workspaceId, workspaceId), eq(events.id, requestId)));
      if (same) {
        if (!kinds.includes(same.kind)) throw reused();
        return null;
      }
      const [waiting] = await tx.select({ id: events.id }).from(events).where(and(eq(events.workspaceId, workspaceId), eq(events.state, "SENDING")));
      if (waiting) throw apiError(409, "SUBSCRIPTION_BUSY", "The result of an earlier change is not known yet. Wait until it is.");
      if ((await workspaceSettings(tx, workspaceId)).status !== "ACTIVE") throw wrongState("This business is about to be erased.");
      const { wanted, facts = {}, local = false } = await decide(tx, situation);
      const [written] = await tx
        .insert(events)
        .values({ ...wanted, id: requestId, workspaceId, state: local ? "DONE" : "SENDING", requestedBy: operatorId })
        .onConflictDoNothing({ target: events.id })
        .returning({ id: events.id });
      if (!written) throw reused();
      await note(tx, facts);
      return local ? null : situation;
    });
  }

  /** Whether this request was made before, so that repeating it asks for nothing new. */
  private async isKnown({ workspaceId, requestId }: ActionRequest, kinds: readonly SubscriptionEventKind[]): Promise<boolean> {
    const [same] = await this.database.run({ workspaceId }, (tx) => tx.select({ kind: events.kind }).from(events).where(and(eq(events.workspaceId, workspaceId), eq(events.id, requestId))));
    return same !== undefined && kinds.includes(same.kind);
  }

  private async situation(tx: Transaction, workspaceId: string): Promise<Situation> {
    // Asked first: reading the subscription of a workspace without one would start a trial.
    if (!(await this.subscriptions.standing(tx, workspaceId))) throw notFound();
    const { subscription, state, plan } = await this.subscriptions.current(tx, workspaceId);
    return { subscription, status: statusOf(subscription, state), plan, held: await addonsHeld(tx, workspaceId, subscription.interval) };
  }

  /** What the subscription becomes, and when. Add-ons go along where the new version sells the same ones. */
  private async target(tx: Transaction, { subscription, status, plan: held, held: addons }: Situation, { planCode, interval }: PlanChoice): Promise<Target> {
    if (subscription.state === "CANCELING" && status === "ACTIVE") throw wrongState("This subscription ends at the end of the period. Keep it first, then change the plan.");
    const trial = status === "TRIALING";
    const ended = ENDED.includes(status);
    const plan = (await offeredPlans(tx)).find((each) => each.code === planCode && each.interval === interval);
    if (!plan || !(trial || this.payments.sells(plan))) throw notOnSale();
    if (!ended && plan.versionId === held.versionId && interval === held.interval) throw apiError(409, "PLAN_UNCHANGED", "This is the current plan. Choose another plan or interval.");
    if (!ended && !trial && plan.currency !== held.currency) throw apiError(409, "PLAN_NOT_AVAILABLE", "This plan is sold in another currency. A running subscription can't change its currency.");
    const most = plan.entitlements.seats ?? 1;
    const seats = trial ? most : Math.min(subscription.seats, most);
    const sold = (await addonsOf(tx, [plan.versionId]))(plan.versionId, interval).filter(sellable);
    const moved = addons.map((from) => {
      const alike = sold.filter(({ entitlement, amount }) => entitlement === from.entitlement && amount === from.amount);
      const to = alike.find(({ name }) => name === from.name) ?? alike[0];
      if (to) sold.splice(sold.indexOf(to), 1);
      return { from, to: to ? { ...to, priceMinor: to.priceMinor ?? 0, quantity: from.quantity } : null };
    });
    const currentMinor = held.priceMinor * subscription.seats + addons.reduce((sum, { priceMinor, quantity }) => sum + (priceMinor ?? 0) * quantity, 0);
    const totalMinor = plan.priceMinor * seats + moved.reduce((sum, { to }) => sum + (to ? to.priceMinor * to.quantity : 0), 0);
    // Another interval begins with a new period, which the provider would charge at once. So it waits for the renewal.
    const timing = ended ? "START" : trial || status === "PAUSED" || (interval === held.interval && totalMinor >= currentMinor) ? "NOW" : "RENEWAL";
    return { plan, seats, addons: moved, currentMinor, totalMinor, timing };
  }

  private allowed({ plan, seats, addons }: Target): Plan["entitlements"] {
    const kept = addons.flatMap(({ from, to }) => (to ? [from] : []));
    return withAddons({ ...plan.entitlements, seats: Math.min(plan.entitlements.seats ?? 1, seats) }, kept);
  }

  private async lost(from: Plan, to: Plan): Promise<PlanModule[]> {
    const modulesOf = async (id: string) => (await this.database.run({}, (tx) => tx.select({ modules: versions.modules }).from(versions).where(eq(versions.id, id))))[0]?.modules ?? [];
    const kept = new Set(await modulesOf(to.versionId));
    return (await modulesOf(from.versionId)).filter((module) => !kept.has(module));
  }

  /** The subscription as the provider has it. If it is no longer the one that was looked at, it is read again and 409 says so. */
  private async running(workspaceId: string, { subscription, plan }: Situation): Promise<ProviderSubscription> {
    const { providerCustomerId, providerSubscriptionId } = subscription;
    const found = providerCustomerId ? await this.provider.subscription(workspaceId, providerCustomerId) : null;
    const same = found && found.id === providerSubscriptionId && (found.standing === "ENDED" || !plan.providerPriceId || found.items.some(({ priceId }) => priceId === plan.providerPriceId));
    if (same) return found;
    throw new Declined("This subscription is no longer as Folio knew it. It was read from Stripe again: check it and try again.", "VERSION_CONFLICT");
  }

  private async savedMethod(workspaceId: string, { providerCustomerId }: Subscription): Promise<string | null> {
    if (!providerCustomerId) return null;
    const found = await this.provider.subscription(workspaceId, providerCustomerId);
    return found?.paymentMethodId ?? (await this.provider.paymentMethod(workspaceId, providerCustomerId));
  }

  /** For questions only: they change nothing, so any failure of the provider reads the same. */
  private async asked<T>(work: Promise<T>): Promise<T> {
    try {
      return await work;
    } catch (error) {
      if (error instanceof Declined) throw error.answer();
      if (error instanceof BillingProviderRefused) throw apiError(409, "SUBSCRIPTION_CHANGE_REFUSED", "Stripe can't make this change.", { code: error.code });
      if (error instanceof BillingProviderUnavailable) throw unreachable();
      throw error;
    }
  }
}

const reused = () => apiError(400, "INVALID_INPUT", "Check the details and try again.", { requestId: "Another request has this ID." });
const noMethod = () => new Declined("No card is saved for this business. Its Owner can choose a plan under Settings, Billing.", "NO_PAYMENT_METHOD");

/** The request was not carried out, for a reason that the provider's state gives and not its error. */
class Declined extends Error {
  constructor(
    message: string,
    readonly code = "PAYMENT_DECLINED",
  ) {
    super(message);
  }
  answer() {
    return apiError(409, this.code, this.message);
  }
}
