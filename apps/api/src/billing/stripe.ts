import { createHmac, timingSafeEqual } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { readStripeSettings } from "@folio/config/env";
import { SafeHttp, SafeHttpError, type ProviderEndpoint } from "../platform/public.js";
import type { CouponTerms } from "./coupons.js";
import {
  BillingProvider,
  BillingProviderRefused,
  BillingProviderUnavailable,
  type CheckoutRequest,
  type PriceRequest,
  type ProviderInvoice,
  type ProviderNews,
} from "./provider.js";
import type { ProviderSubscription } from "./subscriptions.js";

const API = "https://api.stripe.com/v1";
/** Answers have the shape of this version, whatever the account's default is. */
const VERSION = "2026-12-16.endive";
const endpoint: ProviderEndpoint = { provider: "stripe", allowedHosts: ["api.stripe.com"], ratePerMinute: 120, maxResponseBytes: 4 * 1024 * 1024 };
/** Requests about plans belong to no workspace. */
const PLANS = "plans";
/** Signed requests older or newer than this are refused. */
const SIGNATURE_WINDOW_SECONDS = 300;
/** Reports after which a subscription may be different. */
const RELEVANT = new Set([
  "checkout.session.completed",
  "customer.deleted",
  "customer.subscription.created",
  "customer.subscription.deleted",
  "customer.subscription.paused",
  "customer.subscription.resumed",
  "customer.subscription.updated",
  "invoice.paid",
  "invoice.payment_failed",
]);
/** Everything but a first payment that never came and a subscription that ended. */
const RUNNING = new Set(["active", "trialing", "past_due", "unpaid", "paused"]);
const invoiceStates: Record<string, ProviderInvoice["status"] | undefined> = { open: "OPEN", paid: "PAID", uncollectible: "UNCOLLECTIBLE", void: "VOID" };

interface List<T> {
  data: T[];
}
interface StripeDiscount {
  end: number | null;
  source?: { coupon?: string | { id: string } | null };
}
interface StripeSubscription {
  id: string;
  status: string;
  created: number;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  ended_at: number | null;
  items: List<{ quantity?: number; current_period_end: number; price: { id: string } }>;
  discounts?: Array<string | StripeDiscount>;
  metadata?: Record<string, string>;
}
interface StripeInvoice {
  number: string | null;
  created: number;
  total: number;
  currency: string;
  status: string | null;
  invoice_pdf?: string | null;
}

const at = (seconds: number) => new Date(seconds * 1000);
const newestFirst = (a: { created: number }, b: { created: number }) => b.created - a.created;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const missing = (error: unknown) => error instanceof BillingProviderRefused && (error.code === "resource_missing" || error.status === 404);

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
    const coupon = discount.source?.coupon;
    const hex = /^folio_([0-9a-f]{32})_/.exec((typeof coupon === "string" ? coupon : coupon?.id) ?? "")?.[1];
    if (hex) return { couponId: uuidOf(hex), endsAt: discount.end === null ? null : at(discount.end) };
  }
  return null;
}
const isUuid = (text: string | undefined): text is string => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(text ?? "");

/** Another request made it since. */
function ignoreExisting(failure: unknown) {
  if (!(failure instanceof BillingProviderRefused && failure.code === "resource_already_exists")) throw failure;
}

/** A page to send someone to: https only, whatever the answer says. */
function page(url: unknown): string {
  if (typeof url !== "string" || !URL.canParse(url) || new URL(url).protocol !== "https:") throw new BillingProviderUnavailable("The answer has no page.");
  return url;
}

/** Stripe Billing with its hosted checkout and portal, over the safe HTTP client. */
@Injectable()
export class Stripe extends BillingProvider {
  private readonly settings = readStripeSettings(process.env);

  constructor(@Inject(SafeHttp) private readonly http: SafeHttp) {
    super();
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
      list = await this.call(workspaceId, "GET", "/subscriptions", { customer: customerId, status: "all", limit: "100", "expand[]": "data.discounts" });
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
      items: found.items.data.map(({ price, quantity }) => ({ priceId: price.id, quantity: quantity ?? 1 })),
      discount,
      couponId: isUuid(redeemed) ? redeemed : (discount?.couponId ?? null),
    };
    if (found.status === "canceled") return { ...base, standing: "ENDED", endedAt: found.ended_at === null ? new Date() : at(found.ended_at) };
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
    return { id: event.id, type: event.type, customerId: RELEVANT.has(event.type) && typeof customer === "string" ? customer : null };
  }

  /** One request. The fields of a GET go to the query, those of a POST to the form body. */
  private async call<T>(workspaceId: string, method: "GET" | "POST" | "DELETE", path: string, fields: Record<string, string> = {}, idempotencyKey?: string): Promise<T> {
    if (!this.settings) throw new BillingProviderUnavailable("The server has no provider keys.");
    const form = new URLSearchParams(fields).toString();
    let answer: { status: number; body: Buffer };
    try {
      answer = await this.http.request(endpoint, {
        connectionId: workspaceId,
        method,
        url: `${API}${path}${method === "GET" && form ? `?${form}` : ""}`,
        headers: {
          Authorization: `Bearer ${this.settings.secretKey}`,
          "Stripe-Version": VERSION,
          ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
          ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        },
        ...(method === "POST" ? { body: form } : {}),
      });
    } catch (error) {
      if (error instanceof SafeHttpError) throw new BillingProviderUnavailable(error.code);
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
    if ([401, 403, 409, 429].includes(answer.status) || answer.status >= 500) throw new BillingProviderUnavailable(`Stripe answered ${answer.status}.`);
    const code = isObject(body) && isObject(body.error) && typeof body.error.code === "string" ? body.error.code : "refused";
    throw new BillingProviderRefused(answer.status, code);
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
