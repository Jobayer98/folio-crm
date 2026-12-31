import { createHmac, timingSafeEqual } from "node:crypto";
import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import { readStripeSettings } from "@folio/config/env";
import { type DisputeState, billingPlanVersions as versions } from "@folio/database/schema/billing";
import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { Database, ProviderSettings, ProviderTestFailed, SafeHttp, SafeHttpError, type ProviderEndpoint } from "../platform/public.js";
import type { CouponTerms } from "./coupons.js";
import {
  BillingProvider,
  BillingProviderRefused,
  BillingProviderUnavailable,
  type CheckoutRequest,
  type ItemsChange,
  type PayResult,
  type PriceRequest,
  type ProviderInvoice,
  type ProviderDisputeCopy,
  type ProviderInvoiceCopy,
  type ProviderMoney,
  type ProviderNews,
  type ProviderPaymentCopy,
  type ProviderRefundCopy,
  type StartRequest,
} from "./provider.js";
import type { ProviderItem, ProviderSubscription } from "./subscriptions.js";

const API = "https://api.stripe.com/v1";
/** Answers have the shape of this version, whatever the account's default is. */
const VERSION = "2026-12-16.endive";
const endpoint: ProviderEndpoint = { provider: "stripe", allowedHosts: ["api.stripe.com"], ratePerMinute: 120, maxResponseBytes: 4 * 1024 * 1024 };
/** Requests about plans belong to no workspace. */
const PLANS = "plans";
/** Signed requests older or newer than this are refused. */
const SIGNATURE_WINDOW_SECONDS = 300;
/** Lists are read page by page up to this many pages, which no customer's invoices come near. */
const MOST_PAGES = 50;
const PAGE = 100;
/** Refusals of our own client, before anything is sent. */
const NOT_SENT = new Set(["HOST_NOT_ALLOWED", "ADDRESS_DENIED", "CIRCUIT_OPEN", "THROTTLED"]);
/** Reports after which a subscription, an invoice, a payment or a refund may be different. */
const RELEVANT = new Set([
  "charge.failed",
  "charge.pending",
  "charge.refunded",
  "charge.succeeded",
  "charge.updated",
  "checkout.session.completed",
  "customer.deleted",
  "customer.subscription.created",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.updated",
  "invoice.finalized",
  "invoice.marked_uncollectible",
  "invoice.paid",
  "invoice.payment_failed",
  "invoice.updated",
  "invoice.voided",
  "refund.created",
  "refund.failed",
  "refund.updated",
]);
/** Reports about a dispute name the payment and no customer. */
const ABOUT_DISPUTES = new Set(["charge.dispute.closed", "charge.dispute.created", "charge.dispute.funds_reinstated", "charge.dispute.funds_withdrawn", "charge.dispute.updated"]);
/** Refusals that are the card's or the bank's, whatever their status. */
const DECLINED = new Set(["card_declined", "expired_card", "authentication_required", "invoice_payment_intent_requires_action"]);
/** Everything but a first payment that never came and a subscription that ended. */
const RUNNING = new Set(["active", "trialing", "past_due", "unpaid", "paused"]);
const paymentStates: Record<string, ProviderPaymentCopy["status"] | undefined> = { succeeded: "SUCCEEDED", pending: "PENDING", failed: "FAILED" };
const refundStates: Record<string, ProviderRefundCopy["state"] | undefined> = { succeeded: "SUCCEEDED", pending: "PENDING", requires_action: "PENDING", failed: "FAILED", canceled: "CANCELED" };
const invoiceStates: Record<string, ProviderInvoice["status"] | undefined> = { open: "OPEN", paid: "PAID", uncollectible: "UNCOLLECTIBLE", void: "VOID" };

interface List<T> {
  data: T[];
  has_more?: boolean;
}
interface StripeDiscount {
  end: number | null;
  source?: { coupon?: string | { id: string } | null };
}
interface StripePhase {
  start_date: number;
  end_date: number;
  items: Array<{ price: string | { id: string }; quantity?: number }>;
  discounts?: Array<{ coupon?: string | { id: string } | null; discount?: string | { id: string } | null }>;
}
interface StripeSchedule {
  id: string;
  end_behavior: string;
  current_phase?: { start_date: number; end_date: number } | null;
  phases: StripePhase[];
}
interface StripeSubscription {
  id: string;
  status: string;
  created: number;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  ended_at: number | null;
  items: List<{ id: string; quantity?: number; current_period_end: number; price: { id: string } }>;
  discounts?: Array<string | StripeDiscount>;
  default_payment_method?: string | { id: string } | null;
  schedule?: string | StripeSchedule | null;
  metadata?: Record<string, string>;
}
interface StripeInvoice {
  id: string;
  number: string | null;
  created: number;
  total: number;
  currency: string;
  status: string | null;
  invoice_pdf?: string | null;
}
interface StripeInvoiceInFull extends StripeInvoice {
  subtotal: number;
  amount_remaining: number;
  attempt_count: number;
  next_payment_attempt: number | null;
  due_date: number | null;
  status_transitions: { finalized_at: number | null; paid_at: number | null };
  total_discount_amounts?: Array<{ amount: number; discount: string | StripeDiscount }> | null;
  lines: List<{ description: string | null; quantity: number | null; amount: number; subtotal?: number | null; period?: { start: number; end: number } | null }>;
  payments?: List<{ payment?: { payment_intent?: string | { id: string } | null } }>;
}
interface StripeCharge {
  id: string;
  status: string;
  created: number;
  amount: number;
  amount_refunded: number;
  /** Also after the dispute was won. */
  disputed: boolean;
  currency: string;
  payment_intent: string | null;
  failure_code: string | null;
  outcome?: { reason?: string | null } | null;
  payment_method_details?: { type?: string; card?: { brand?: string | null; last4?: string | null } | null } | null;
}
interface StripeDispute {
  id: string;
  status: string;
  created: number;
  amount: number;
  currency: string;
  reason: string | null;
  evidence_details?: { due_by: number | null } | null;
  balance_transactions?: Array<{ amount: number }>;
}
interface StripeRefund {
  id: string;
  status: string | null;
  created: number;
  amount: number;
  charge: string | null;
  failure_reason?: string | null;
  metadata?: Record<string, string> | null;
}

const at = (seconds: number) => new Date(seconds * 1000);
const newestFirst = (a: { created: number }, b: { created: number }) => b.created - a.created;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const missing = (error: unknown) => error instanceof BillingProviderRefused && (error.code === "resource_missing" || error.status === 404);

const idOf = (value: string | { id: string } | null | undefined) => (typeof value === "string" ? value : (value?.id ?? null));

const itemsOf = ({ items }: StripePhase): ProviderItem[] => items.map(({ price, quantity }) => ({ priceId: idOf(price) ?? "", quantity: quantity ?? 1 }));
/** The first part of the schedule that has not begun yet, by Stripe's account of which part is running. */
function plannedOf(schedule: StripeSubscription["schedule"]): ProviderSubscription["schedule"] {
  if (!schedule || typeof schedule === "string") return null;
  const begins = schedule.current_phase?.end_date ?? Date.now() / 1000;
  const next = schedule.phases.find(({ start_date: start }) => start >= begins);
  return { id: schedule.id, spent: !next && schedule.end_behavior === "release", next: next ? { at: at(next.start_date), items: itemsOf(next) } : null };
}

/** The items of a request, each new one in the place of an old one, so that the difference is counted between the two. */
function replaced(prefix: string, { from, to }: Pick<ItemsChange, "from" | "to">): Record<string, string> {
  const left = [...from];
  const take = (index: number) => (index < 0 ? undefined : left.splice(index, 1)[0]);
  const kept = to.map((wanted) => take(left.findIndex(({ priceId }) => priceId === wanted.priceId)));
  const fields: Record<string, string> = {};
  let count = 0;
  const add = (item: Record<string, string>) => {
    for (const [name, value] of Object.entries(item)) fields[`${prefix}[${count}][${name}]`] = value;
    count += 1;
  };
  to.forEach(({ priceId, quantity }, index) => {
    const old = kept[index] ?? take(left.length > 0 ? 0 : -1);
    add({ ...(old && { id: old.id }), price: priceId, quantity: String(quantity) });
  });
  for (const { id } of left) add({ id, deleted: "true" });
  return fields;
}
/** The same for a list that has only new items. */
const listed = (prefix: string, items: readonly ProviderItem[]) =>
  Object.fromEntries(items.flatMap(({ priceId, quantity }, index) => [[`${prefix}[${index}][price]`, priceId], [`${prefix}[${index}][quantity]`, String(quantity)]]));

/** A coupon's name at Stripe tells which one it is and what it gives, so nothing about it has to be stored here. */
function couponName({ id, code, percent, amountMinor, currency, duration, months }: CouponTerms): string {
  const value = percent === null ? `${amountMinor}${currency}` : `P${percent}`;
  return `folio_${id.replaceAll("-", "")}_${code}_${value}_${duration === "MONTHS" ? `M${months}` : duration}`;
}
const uuidOf = (hex: string) => hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
/** The discount from one of Folio's coupons that applies now. One that someone gave in Stripe's dashboard is not known here. */
function discountOf(discounts: StripeSubscription["discounts"] = []): { couponId: string; endsAt: Date | null } | null {
  for (const discount of discounts) {
    if (typeof discount === "string") continue;
    const couponId = couponOf(discount);
    if (couponId) return { couponId, endsAt: discount.end === null ? null : at(discount.end) };
  }
  return null;
}
function couponOf(discount: string | StripeDiscount): string | null {
  const coupon = typeof discount === "string" ? null : discount.source?.coupon;
  const hex = /^folio_([0-9a-f]{32})_/.exec((typeof coupon === "string" ? coupon : coupon?.id) ?? "")?.[1];
  return hex ? uuidOf(hex) : null;
}
const isUuid = (text: string | undefined): text is string => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(text ?? "");

const time = (seconds: number | null | undefined) => (seconds === null || seconds === undefined ? null : at(seconds));
/** A word of the provider's, short enough to keep. */
const word = (text: string | null | undefined, most = 100) => text?.slice(0, most) || null;

function invoiceCopy(invoice: StripeInvoiceInFull): ProviderInvoiceCopy | null {
  const status = invoiceStates[invoice.status ?? ""];
  if (!status) return null;
  const discounts = invoice.total_discount_amounts ?? [];
  const ours = discounts.flatMap(({ amount, discount }) => {
    const id = couponOf(discount);
    return id ? [{ id, amountMinor: amount }] : [];
  });
  return {
    id: invoice.id,
    number: word(invoice.number),
    status,
    currency: invoice.currency.toUpperCase(),
    subtotalMinor: invoice.subtotal,
    discountMinor: discounts.reduce((sum, { amount }) => sum + amount, 0),
    totalMinor: invoice.total,
    // Nobody is asked for what is left of an invoice that is void.
    dueMinor: status === "VOID" ? 0 : Math.max(0, invoice.amount_remaining),
    coupon: ours[0] ?? null,
    lines: invoice.lines.data.map(({ description, quantity, amount, subtotal, period }) => ({
      description: word(description, 500) ?? "", quantity, amountMinor: subtotal ?? amount, from: time(period?.start)?.toISOString() ?? null, to: time(period?.end)?.toISOString() ?? null,
    })),
    moreLines: invoice.lines.has_more === true,
    attempts: invoice.attempt_count,
    nextAttemptAt: status === "OPEN" ? time(invoice.next_payment_attempt) : null,
    issuedAt: at(invoice.status_transitions.finalized_at ?? invoice.created),
    dueAt: time(invoice.due_date),
    paidAt: time(invoice.status_transitions.paid_at),
  };
}

function paymentCopy(charge: StripeCharge, invoiceId: string | null): ProviderPaymentCopy | null {
  const status = paymentStates[charge.status];
  if (!status) return null;
  const details = charge.payment_method_details;
  const last4 = details?.card?.last4;
  return {
    id: charge.id,
    invoiceId,
    status,
    currency: charge.currency.toUpperCase(),
    amountMinor: charge.amount,
    method: word(details?.type, 40),
    cardBrand: word(details?.card?.brand, 40),
    cardLast4: last4 && /^\d{4}$/.test(last4) ? last4 : null,
    // The bank's reason says more than "card_declined".
    failureCode: status === "FAILED" ? (word(charge.outcome?.reason) ?? word(charge.failure_code)) : null,
    occurredAt: at(charge.created),
  };
}

function refundCopy(refund: StripeRefund, paymentId: string): ProviderRefundCopy {
  const requestId = refund.metadata?.folio_refund_id;
  return {
    id: refund.id,
    paymentId,
    requestId: isUuid(requestId) ? requestId : null,
    state: refundStates[refund.status ?? ""] ?? "PENDING",
    amountMinor: refund.amount,
    failureCode: word(refund.failure_reason),
    occurredAt: at(refund.created),
  };
}

function disputeCopy({ id, status, created, amount, currency, reason, evidence_details: evidence, balance_transactions: moves }: StripeDispute, paymentId: string): ProviderDisputeCopy {
  return {
    id,
    paymentId,
    state: disputeState(status, (moves ?? []).reduce((sum, move) => sum + move.amount, 0) < 0),
    currency: currency.toUpperCase(),
    amountMinor: amount,
    reason: word(reason),
    respondBy: status.endsWith("needs_response") ? time(evidence?.due_by) : null,
    openedAt: at(created),
  };
}
/** A state that is not known here counts as open, so that its money is not called revenue. */
function disputeState(status: string, taken: boolean): DisputeState {
  if (status === "won") return "WON";
  if (status === "lost") return "LOST";
  if (status === "warning_closed") return "CLOSED";
  if (status === "prevented") return taken ? "LOST" : "CLOSED";
  return status.startsWith("warning_") ? "INQUIRY" : "OPEN";
}

/** Another request made it since. */
function ignoreExisting(failure: unknown) {
  if (!(failure instanceof BillingProviderRefused && failure.code === "resource_already_exists")) throw failure;
}

/** A page to send someone to: https only, whatever the answer says. */
function page(url: unknown): string {
  if (typeof url !== "string" || !URL.canParse(url) || new URL(url).protocol !== "https:") throw new BillingProviderUnavailable("The answer has no page.");
  return url;
}

const KEY = /^[sr]k_(test|live)_[A-Za-z0-9_]{8,}$/;
const liveKey = (key: string) => KEY.exec(key)?.[1] === "live";

/** Stripe Billing with its hosted checkout and portal, over the safe HTTP client. */
@Injectable()
export class Stripe extends BillingProvider implements OnModuleInit {
  private readonly settings = readStripeSettings(process.env);

  constructor(
    @Inject(SafeHttp) private readonly http: SafeHttp,
    @Inject(Database) private readonly database: Database,
    @Inject(ProviderSettings) private readonly providers: ProviderSettings,
  ) {
    super();
  }

  onModuleInit() {
    this.providers.register({
      code: "stripe",
      name: "Stripe",
      category: "PAYMENTS",
      clientIdVar: null,
      secretVar: "STRIPE_SECRET_KEY",
      // The signing secret and the mode come from the server, so a key alone does not start billing.
      editable: this.settings ? "SECRET" : "NONE",
      switchable: false,
      connections: false,
      scopes: [],
      callbackPath: null,
      webhook: { path: "/hooks/billing", source: "hook.billing", events: [...RELEVANT], secretVar: "STRIPE_WEBHOOK_SECRET" },
      test: ({ secret }) => this.check(secret),
    });
  }

  /** The key in use. A stored key of the other mode is never used: it was meant for another server setting. */
  private async key(): Promise<string> {
    if (!this.settings) throw new BillingProviderUnavailable("The server has no provider keys.", true);
    const key = (await this.providers.app("stripe"))?.secret ?? this.settings.secretKey;
    if (liveKey(key) !== this.settings.live) throw new BillingProviderUnavailable("The stored key is of another mode than the server's.", true);
    return key;
  }

  /** Reads one of Folio's own prices with the key: another account does not have it. Without one, any list will do. */
  private async check(secret: string): Promise<void> {
    if (!KEY.test(secret)) throw new ProviderTestFailed("NOT_A_KEY");
    if (liveKey(secret) !== this.live) throw new ProviderTestFailed("KEY_MODE_DIFFERENT");
    const [known] = await this.database.run({}, (tx) =>
      tx
        .select({ id: sql<string>`coalesce(${versions.monthlyPriceId}, ${versions.yearlyPriceId})` })
        .from(versions)
        // Prices of the other mode exist only there.
        .where(and(or(isNotNull(versions.monthlyPriceId), isNotNull(versions.yearlyPriceId)), or(isNull(versions.pricesLive), eq(versions.pricesLive, this.live))))
        .orderBy(desc(versions.createdAt))
        .limit(1),
    );
    const { status } = await this.http
      .request(endpoint, {
        connectionId: PLANS,
        method: "GET",
        url: `${API}/prices${known?.id ? `/${encodeURIComponent(known.id)}` : "?limit=1"}`,
        headers: { Authorization: `Bearer ${secret}`, "Stripe-Version": VERSION },
      })
      .catch((error: unknown) => {
        throw error instanceof SafeHttpError ? new ProviderTestFailed("UNREACHABLE") : error;
      });
    if (status === 200) return;
    throw new ProviderTestFailed(status === 401 ? "CREDENTIALS_REFUSED" : status === 403 ? "NOT_PERMITTED" : status === 404 ? "ACCOUNT_DIFFERENT" : "UNEXPECTED_ANSWER");
  }

  get ready() {
    return this.settings !== null;
  }

  get live() {
    return this.settings?.live ?? false;
  }

  async createCustomer(workspaceId: string, replacing: string | null): Promise<string> {
    // With the key, two requests at once or a repeat after a lost answer end with one customer.
    const { id } = await this.call<{ id: string }>(workspaceId, "POST", "/customers", { "metadata[workspace_id]": workspaceId }, `folio-customer-${workspaceId}-${replacing ?? "first"}`);
    return id;
  }

  async knowsCustomer(workspaceId: string, customerId: string): Promise<boolean> {
    try {
      const customer = await this.call<{ deleted?: boolean }>(workspaceId, "GET", `/customers/${encodeURIComponent(customerId)}`);
      return customer.deleted !== true;
    } catch (error) {
      if (missing(error)) return false;
      throw error;
    }
  }

  async subscription(workspaceId: string, customerId: string): Promise<ProviderSubscription | null> {
    let list: List<StripeSubscription>;
    try {
      list = await this.call(workspaceId, "GET", "/subscriptions", { customer: customerId, status: "all", limit: "100", "expand[0]": "data.discounts", "expand[1]": "data.schedule" });
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
    const newest = [...list.data].sort(newestFirst);
    const found = newest.find(({ status }) => RUNNING.has(status)) ?? newest.find(({ status }) => status === "canceled");
    const item = found?.items.data[0];
    if (!found || !item) return null;
    const discount = discountOf(found.discounts);
    // A discount on the first invoice only is gone from the subscription as soon as that is written; the note stays.
    const redeemed = found.metadata?.coupon_id;
    const base = {
      id: found.id,
      items: found.items.data.map(({ id, price, quantity }) => ({ id, priceId: price.id, quantity: quantity ?? 1 })),
      schedule: plannedOf(found.schedule),
      paymentMethodId: idOf(found.default_payment_method),
      discount,
      couponId: isUuid(redeemed) ? redeemed : (discount?.couponId ?? null),
    };
    if (found.status === "canceled") return { ...base, standing: "ENDED", endedAt: found.ended_at === null ? new Date() : at(found.ended_at) };
    if (found.status === "paused") return { ...base, standing: "PAUSED" };
    const periodEndsAt = at(item.current_period_end);
    // A cancellation can come as a date or as "at the period's end".
    const cancelsAt = found.cancel_at !== null ? at(found.cancel_at) : found.cancel_at_period_end ? periodEndsAt : null;
    return { ...base, standing: found.status === "active" || found.status === "trialing" ? "PAID" : "UNPAID", periodEndsAt, cancelsAt };
  }

  async closeCheckouts(workspaceId: string, customerId: string): Promise<void> {
    const open = await this.call<List<{ id: string }>>(workspaceId, "GET", "/checkout/sessions", { customer: customerId, status: "open", limit: "100" });
    for (const { id } of open.data) {
      try {
        await this.call(workspaceId, "POST", `/checkout/sessions/${encodeURIComponent(id)}/expire`);
      } catch (error) {
        // It was paid or ran out since the list was read.
        if (!(error instanceof BillingProviderRefused)) throw error;
      }
    }
  }

  async startCheckout(request: CheckoutRequest): Promise<string> {
    const { coupon } = request;
    const couponId = coupon && (await this.coupon(request.workspaceId, coupon.terms));
    const session = await this.call<{ url?: string }>(request.workspaceId, "POST", "/checkout/sessions", {
      mode: "subscription",
      customer: request.customerId,
      client_reference_id: request.workspaceId,
      "line_items[0][price]": request.priceId,
      "line_items[0][quantity]": String(request.seats),
      ...Object.fromEntries(request.addonPriceIds.flatMap((priceId, index) => [[`line_items[${index + 1}][price]`, priceId], [`line_items[${index + 1}][quantity]`, "1"]])),
      ...(coupon && couponId
        ? {
            "discounts[0][coupon]": couponId,
            "subscription_data[metadata][coupon_id]": coupon.terms.id,
            expires_at: String(Math.floor(Date.now() / 1000) + coupon.minutes * 60),
          }
        : {}),
      "subscription_data[metadata][workspace_id]": request.workspaceId,
      success_url: request.doneUrl,
      cancel_url: request.backUrl,
    });
    return page(session.url);
  }

  /** The coupon at Stripe. It is made at its first use, and another one takes its place if the terms were changed before that. */
  private async coupon(workspaceId: string, terms: CouponTerms): Promise<string> {
    const id = couponName(terms);
    try {
      await this.call(workspaceId, "GET", `/coupons/${id}`);
      return id;
    } catch (error) {
      if (!missing(error)) throw error;
    }
    const { code, percent, amountMinor, currency, duration, months } = terms;
    await this.call(workspaceId, "POST", "/coupons", {
      id,
      name: code,
      ...(percent === null ? { amount_off: String(amountMinor), currency: String(currency).toLowerCase() } : { percent_off: String(percent) }),
      ...(duration === "MONTHS" ? { duration: "repeating", duration_in_months: String(months) } : { duration: duration.toLowerCase() }),
    }).catch(ignoreExisting);
    return id;
  }

  async openPortal(workspaceId: string, customerId: string, backUrl: string): Promise<string> {
    const configuration = this.settings?.portalConfiguration;
    const session = await this.call<{ url?: string }>(workspaceId, "POST", "/billing_portal/sessions", {
      customer: customerId,
      return_url: backUrl,
      ...(configuration ? { configuration } : {}),
    });
    return page(session.url);
  }

  async price({ itemId, productId, productName, interval, amountMinor, currency }: PriceRequest): Promise<string> {
    const key = `folio-${itemId}-${interval}-${amountMinor}-${currency}`.toLowerCase();
    // An idempotency key is forgotten after a day; the lookup key stays with the price.
    const { data } = await this.call<List<{ id: string }>>(PLANS, "GET", "/prices", { "lookup_keys[0]": key, active: "true", limit: "1" });
    if (data[0]) return data[0].id;
    const product = await this.product(productId, productName);
    const { id } = await this.call<{ id: string }>(
      PLANS, "POST", "/prices",
      { product, currency: currency.toLowerCase(), unit_amount: String(amountMinor), "recurring[interval]": interval.toLowerCase(), lookup_key: key, "metadata[folio_id]": itemId },
      key,
    );
    return id;
  }

  private async product(id: string, name: string): Promise<string> {
    try {
      await this.call(PLANS, "POST", `/products/${id}`, { name });
    } catch (error) {
      if (!missing(error)) throw error;
      await this.call(PLANS, "POST", "/products", { id, name }).catch(ignoreExisting);
    }
    return id;
  }

  async invoices(workspaceId: string, customerId: string, limit: number): Promise<ProviderInvoice[]> {
    let list: List<StripeInvoice>;
    try {
      list = await this.call(workspaceId, "GET", "/invoices", { customer: customerId, limit: "100" });
    } catch (error) {
      if (missing(error)) return [];
      throw error;
    }
    const invoices: ProviderInvoice[] = [];
    for (const { number, created, total, currency, status, invoice_pdf: pdf } of [...list.data].sort(newestFirst)) {
      const known = invoiceStates[status ?? ""];
      if (known) invoices.push({ number, issuedAt: at(created), totalMinor: total, currency: currency.toUpperCase(), status: known, pdfUrl: pdf ? page(pdf) : null });
    }
    return invoices.slice(0, limit);
  }

  async money(workspaceId: string, customerId: string, payments: readonly string[]): Promise<ProviderMoney> {
    const invoices = await this.all<StripeInvoiceInFull>(workspaceId, "/invoices", { customer: customerId, "expand[0]": "data.payments", "expand[1]": "data.total_discount_amounts.discount" });
    const charges = await this.all<StripeCharge>(workspaceId, "/charges", { customer: customerId });
    // A charge does not name its invoice. Both name the payment intent.
    const invoiceOf = new Map<string, string>();
    for (const { id, payments: paid } of invoices) {
      for (const { payment } of paid?.data ?? []) {
        const intent = payment?.payment_intent;
        if (intent) invoiceOf.set(typeof intent === "string" ? intent : intent.id, id);
      }
    }
    // Refunds cannot be listed by customer. A refund that failed is taken off the charge again, so what was asked about is read too.
    const refunded = new Set([...payments, ...charges.filter(({ amount_refunded: refunded }) => refunded > 0).map(({ id }) => id)]);
    const refunds: ProviderRefundCopy[] = [];
    for (const charge of refunded) {
      for (const refund of await this.all<StripeRefund>(workspaceId, "/refunds", { charge })) refunds.push(refundCopy(refund, charge));
    }
    const disputes: ProviderDisputeCopy[] = [];
    for (const { id: charge } of charges.filter(({ disputed }) => disputed)) {
      for (const dispute of await this.all<StripeDispute>(workspaceId, "/disputes", { charge })) disputes.push(disputeCopy(dispute, charge));
    }
    return {
      invoices: invoices.flatMap((invoice) => invoiceCopy(invoice) ?? []),
      payments: charges.flatMap((charge) => paymentCopy(charge, (charge.payment_intent && invoiceOf.get(charge.payment_intent)) || null) ?? []),
      refunds,
      disputes,
    };
  }

  async refund(workspaceId: string, { id, paymentId, amountMinor }: { id: string; paymentId: string; amountMinor: number }): Promise<ProviderRefundCopy> {
    const refund = await this.call<StripeRefund>(workspaceId, "POST", "/refunds", { charge: paymentId, amount: String(amountMinor), "metadata[folio_refund_id]": id }, `folio-refund-${id}`);
    return refundCopy(refund, paymentId);
  }

  async pay(workspaceId: string, invoiceId: string, requestId: string): Promise<PayResult> {
    try {
      const { status } = await this.call<StripeInvoice>(workspaceId, "POST", `/invoices/${encodeURIComponent(invoiceId)}/pay`, {}, `folio-pay-${requestId}`);
      return { result: status === "paid" ? "PAID" : "OPEN" };
    } catch (error) {
      if (error instanceof BillingProviderRefused && (error.status === 402 || DECLINED.has(error.code))) return { result: "DECLINED", failureCode: (error.declineCode ?? error.code).slice(0, 100) };
      throw error;
    }
  }

  async invoiceFile(workspaceId: string, invoiceId: string): Promise<string | null> {
    try {
      const { invoice_pdf: file } = await this.call<StripeInvoice>(workspaceId, "GET", `/invoices/${encodeURIComponent(invoiceId)}`);
      return file ? page(file) : null;
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  }

  async previewChange(workspaceId: string, change: ItemsChange, from: Date): Promise<number | null> {
    const since = Math.floor(from.getTime() / 1000);
    const { lines } = await this.call<{ lines: List<{ amount: number; period?: { start: number }; parent?: { subscription_item_details?: { proration?: boolean } | null; invoice_item_details?: { proration?: boolean } | null } | null }> }>(
      workspaceId, "POST", "/invoices/create_preview",
      { subscription: change.subscriptionId, ...replaced("subscription_details[items]", change), "subscription_details[proration_behavior]": "create_prorations", "subscription_details[proration_date]": String(since) },
    );
    if (lines.has_more) return null;
    // Differences of earlier changes wait for the same invoice. Those of this one begin with it.
    return lines.data
      .filter(({ parent, period }) => (parent?.subscription_item_details?.proration || parent?.invoice_item_details?.proration) && period?.start === since)
      .reduce((sum, { amount }) => sum + amount, 0);
  }

  async changeItems(workspaceId: string, change: ItemsChange, from: Date | null, requestId: string): Promise<void> {
    await this.call(
      workspaceId, "POST", `/subscriptions/${encodeURIComponent(change.subscriptionId)}`,
      { ...replaced("items", change), ...(from ? { proration_behavior: "create_prorations", proration_date: String(Math.floor(from.getTime() / 1000)) } : { proration_behavior: "none" }) },
      `folio-items-${requestId}`,
    );
  }

  async planChange(workspaceId: string, { subscriptionId, to }: ItemsChange, interval: "MONTH" | "YEAR", requestId: string): Promise<void> {
    // Stripe takes the running period from the subscription in one request and what follows it only in a second one.
    const { id, phases } = await this.call<StripeSchedule>(workspaceId, "POST", "/subscription_schedules", { from_subscription: subscriptionId }, `folio-schedule-${requestId}`);
    const running = phases[0];
    if (!running) throw new BillingProviderUnavailable("The schedule has no period.");
    // A discount goes on unless it is left out.
    const discounts = (phase: number) =>
      Object.fromEntries(
        (running.discounts ?? []).flatMap(({ discount, coupon }, index) => {
          const [kind, value] = discount ? ["discount", idOf(discount)] : ["coupon", idOf(coupon)];
          return value ? [[`phases[${phase}][discounts][${index}][${kind}]`, value]] : [];
        }),
      );
    await this.call(
      workspaceId, "POST", `/subscription_schedules/${encodeURIComponent(id)}`,
      {
        end_behavior: "release",
        proration_behavior: "none",
        "phases[0][start_date]": String(running.start_date),
        "phases[0][end_date]": String(running.end_date),
        "phases[0][proration_behavior]": "none",
        ...listed("phases[0][items]", itemsOf(running)),
        ...discounts(0),
        "phases[1][duration][interval]": interval.toLowerCase(),
        "phases[1][duration][interval_count]": "1",
        "phases[1][proration_behavior]": "none",
        ...listed("phases[1][items]", to),
        ...discounts(1),
      },
      `folio-phases-${requestId}`,
    );
  }

  async releaseSchedule(workspaceId: string, scheduleId: string): Promise<void> {
    await this.call(workspaceId, "POST", `/subscription_schedules/${encodeURIComponent(scheduleId)}/release`, {}, `folio-release-${scheduleId}`);
  }

  async pause(workspaceId: string, subscriptionId: string, requestId: string): Promise<void> {
    await this.call(
      workspaceId, "POST", `/subscriptions/${encodeURIComponent(subscriptionId)}/pause`,
      { type: "subscription", "bill_for[unused_time_from][type]": "none", "bill_for[outstanding_usage_through][type]": "none", invoicing_behavior: "pending_invoice_item" },
      `folio-pause-${requestId}`,
    );
  }

  async resume(workspaceId: string, subscriptionId: string, requestId: string): Promise<boolean> {
    const { status } = await this.call<StripeSubscription>(
      workspaceId, "POST", `/subscriptions/${encodeURIComponent(subscriptionId)}/resume`,
      { "billing_cycle_anchor[type]": "now", payment_behavior: "resume_on_payment_success" },
      `folio-resume-${requestId}`,
    );
    return status !== "paused";
  }

  async cancel(workspaceId: string, subscriptionId: string, when: "NOW" | "PERIOD_END", requestId: string): Promise<void> {
    const path = `/subscriptions/${encodeURIComponent(subscriptionId)}`;
    if (when === "PERIOD_END") {
      await this.call(workspaceId, "POST", path, { cancel_at_period_end: "true" }, `folio-cancel-${requestId}`);
      return;
    }
    try {
      await this.call(workspaceId, "DELETE", path);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }

  async keep(workspaceId: string, subscriptionId: string, requestId: string): Promise<void> {
    const path = `/subscriptions/${encodeURIComponent(subscriptionId)}`;
    // Stripe's portal sets a date, and a date is taken back by itself.
    const { cancel_at_period_end: atPeriodEnd } = await this.call<StripeSubscription>(workspaceId, "GET", path);
    await this.call(workspaceId, "POST", path, atPeriodEnd ? { cancel_at_period_end: "false" } : { cancel_at: "" }, `folio-keep-${requestId}`);
  }

  async paymentMethod(workspaceId: string, customerId: string): Promise<string | null> {
    try {
      const customer = await this.call<{ invoice_settings?: { default_payment_method?: string | { id: string } | null } }>(workspaceId, "GET", `/customers/${encodeURIComponent(customerId)}`);
      return idOf(customer.invoice_settings?.default_payment_method);
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  }

  async start(workspaceId: string, { customerId, items, paymentMethodId }: StartRequest, requestId: string): Promise<void> {
    await this.call(
      workspaceId, "POST", "/subscriptions",
      { customer: customerId, ...listed("items", items), default_payment_method: paymentMethodId, payment_behavior: "error_if_incomplete", off_session: "true", "metadata[workspace_id]": workspaceId },
      `folio-start-${requestId}`,
    );
  }

  /** Every page of a list, or nothing: a list that is cut off would look complete. */
  private async all<T extends { id: string }>(workspaceId: string, path: string, fields: Record<string, string>): Promise<T[]> {
    const found: T[] = [];
    for (let read = 0; read < MOST_PAGES; read += 1) {
      const last = found.at(-1);
      let list: List<T>;
      try {
        list = await this.call(workspaceId, "GET", path, { ...fields, limit: String(PAGE), ...(last && { starting_after: last.id }) });
      } catch (error) {
        if (missing(error)) return found;
        throw error;
      }
      found.push(...list.data);
      if (!list.has_more || list.data.length === 0) return found;
    }
    throw new BillingProviderRefused(200, "list_too_long");
  }

  async forgetCustomer(workspaceId: string, customerId: string): Promise<void> {
    try {
      await this.call(workspaceId, "DELETE", `/customers/${encodeURIComponent(customerId)}`);
    } catch (error) {
      if (!missing(error)) throw error;
    }
  }

  read(raw: Buffer, signature: string | undefined): ProviderNews | null {
    if (!this.settings || !signature || !signed(this.settings.webhookSecret, signature, raw)) return null;
    let event: unknown;
    try {
      event = JSON.parse(raw.toString("utf8"));
    } catch {
      return null;
    }
    if (!isObject(event) || typeof event.id !== "string" || !/^[\x21-\x7e]{1,200}$/.test(event.id) || typeof event.type !== "string") return null;
    const object = isObject(event.data) && isObject(event.data.object) ? event.data.object : {};
    const customer = event.type === "customer.deleted" ? object.id : object.customer;
    return {
      id: event.id,
      type: event.type,
      customerId: RELEVANT.has(event.type) && typeof customer === "string" ? customer : null,
      paymentId: ABOUT_DISPUTES.has(event.type) && typeof object.charge === "string" ? object.charge : null,
    };
  }

  /** One request. The fields of a GET go to the query, those of a POST to the form body. */
  private async call<T>(workspaceId: string, method: "GET" | "POST" | "DELETE", path: string, fields: Record<string, string> = {}, idempotencyKey?: string): Promise<T> {
    const key = await this.key();
    const form = new URLSearchParams(fields).toString();
    let answer: { status: number; body: Buffer };
    try {
      answer = await this.http.request(endpoint, {
        connectionId: workspaceId,
        method,
        url: `${API}${path}${method === "GET" && form ? `?${form}` : ""}`,
        headers: {
          Authorization: `Bearer ${key}`,
          "Stripe-Version": VERSION,
          ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
          ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        },
        ...(method === "POST" ? { body: form } : {}),
      });
    } catch (error) {
      if (error instanceof SafeHttpError) throw new BillingProviderUnavailable(error.code, NOT_SENT.has(error.code));
      throw error;
    }
    let body: unknown;
    try {
      body = JSON.parse(answer.body.toString("utf8"));
    } catch {
      throw new BillingProviderUnavailable(`Stripe answered ${answer.status} without JSON.`);
    }
    if (answer.status >= 200 && answer.status < 300) return body as T;
    // Wrong keys, too many requests and Stripe's own failures concern every workspace, not this request.
    if ([401, 403, 409, 429].includes(answer.status) || answer.status >= 500) {
      // After 409 or 5xx the request may have been carried out all the same.
      throw new BillingProviderUnavailable(`Stripe answered ${answer.status}.`, [401, 403, 429].includes(answer.status));
    }
    const failure = isObject(body) && isObject(body.error) ? body.error : {};
    const text = (value: unknown) => (typeof value === "string" ? value : null);
    throw new BillingProviderRefused(answer.status, text(failure.code) ?? "refused", text(failure.decline_code));
  }
}

/** `t=<seconds>,v1=<hex>` over `<t>.<raw body>`. While a secret is being replaced there is one `v1` per secret. */
function signed(secret: string, header: string, raw: Buffer): boolean {
  const parts = header.split(",").map((part) => part.trim().split("=", 2));
  const time = parts.find(([name]) => name === "t")?.[1] ?? "";
  if (!/^\d{1,12}$/.test(time) || Math.abs(Date.now() / 1000 - Number(time)) > SIGNATURE_WINDOW_SECONDS) return false;
  const expected = createHmac("sha256", secret).update(`${time}.`).update(raw).digest();
  return parts.some(([name, value = ""]) => name === "v1" && /^[0-9a-f]{64}$/.test(value) && timingSafeEqual(expected, Buffer.from(value, "hex")));
}
