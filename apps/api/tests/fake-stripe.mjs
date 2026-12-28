import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { SafeHttpError } from "../dist/platform/public.js";
import { fakeHttp } from "./mailbox-contract.mjs";

export const STRIPE_KEY = "sk_test_folio0000";
export const STRIPE_WEBHOOK_SECRET = "whsec_folio0000";
const DAY = 86_400;
const now = () => Math.floor(Date.now() / 1000);

/**
 * Stripe's part of the API that Folio uses, in memory and in the shape of version 2026-12-16.endive. `subscribe`,
 * `change` and `invoice` are what customers do on Stripe's own pages; `event` makes a signed webhook request.
 */
export function fakeStripe() {
  let sequence = 0;
  const id = (prefix) => {
    sequence += 1;
    return `${prefix}_${String(sequence).padStart(6, "0")}`;
  };
  const customers = new Map();
  const sessions = new Map();
  const subscriptions = new Map();
  const invoices = [];
  const charges = [];
  const refunds = [];
  const products = new Map();
  const prices = new Map();
  const coupons = new Map();
  const byKey = new Map();
  const refused = (status, code) => ({ status, json: { error: { type: "invalid_request_error", code } } });
  const missing = refused(404, "resource_missing");
  const newestFirst = (a, b) => b.created - a.created || (a.id < b.id ? 1 : -1);
  /** One page of a list, newest first, as Stripe pages. */
  const paged = (rows, { limit = "10", starting_after: after }) => {
    const sorted = [...rows].sort(newestFirst);
    const from = after ? sorted.findIndex((row) => row.id === after) + 1 : 0;
    return { json: { object: "list", data: sorted.slice(from, from + Number(limit)), has_more: sorted.length > from + Number(limit) } };
  };
  /** The first answer to a key is the answer to every repeat, whatever happened since. */
  const once = (key, form, work) => {
    assert.ok(key, "a request for money without an idempotency key");
    if (!answers.has(key)) answers.set(key, { form: JSON.stringify(form), answer: work() });
    const { form: first, answer } = answers.get(key);
    return first === JSON.stringify(form) ? answer : refused(400, "idempotency_key_in_use");
  };
  const answers = new Map();
  const state = { decline: null, silent: null };
  const collect = (invoice, { failure = null, created = now(), amount = invoice.amount_remaining, card = { brand: "visa", last4: "4242" } } = {}) => {
    const charge = {
      id: id("ch"), object: "charge", customer: invoice.customer, created, currency: invoice.currency, amount, amount_refunded: 0, payment_intent: invoice.intent, status: failure ? "failed" : "succeeded",
      failure_code: failure ? "card_declined" : null, outcome: { reason: failure }, payment_method_details: { type: "card", card },
    };
    charges.push(charge);
    invoice.attempt_count = Math.max(1, invoice.attempt_count);
    if (!failure) Object.assign(invoice, { status: "paid", amount_paid: amount, amount_remaining: 0, next_payment_attempt: null, status_transitions: { ...invoice.status_transitions, paid_at: created } });
    return charge;
  };
  const giveBack = (charge, amount, metadata = {}, created = now()) => {
    const refund = { id: id("re"), object: "refund", charge: charge.id, customer: charge.customer, amount, currency: charge.currency, created, status: "succeeded", failure_reason: null, metadata };
    charge.amount_refunded += amount;
    refunds.push(refund);
    return refund;
  };

  const http = fakeHttp(({ method, url, headers, body }) => {
    assert.equal(headers.Authorization, `Bearer ${STRIPE_KEY}`);
    assert.equal(headers["Stripe-Version"], "2026-12-16.endive");
    const form = Object.fromEntries(new URLSearchParams(body));
    const query = Object.fromEntries(url.searchParams);
    // As Stripe does: every price of the lines must be there and be billed for one interval.
    const lines = Object.keys(form).filter((name) => /^line_items\[\d+\]\[price\]$/.test(name)).map((name) => ({ price: form[name], quantity: Number(form[name.replace("[price]", "[quantity]")]) }));
    const route = `${method} ${url.pathname.replace("/v1", "")}`;
    const known = (customer) => customers.has(customer) && !customers.get(customer).deleted;
    if (route === "POST /customers") {
      const key = headers["Idempotency-Key"];
      if (!byKey.has(key)) {
        const customer = { id: id("cus"), workspaceId: form["metadata[workspace_id]"] };
        customers.set(customer.id, customer);
        byKey.set(key, customer.id);
      }
      return { json: { id: byKey.get(key), object: "customer" } };
    }
    const read = /^GET \/customers\/(\w+)$/.exec(route)?.[1];
    if (read) return customers.has(read) ? { json: { id: read, object: "customer", ...(known(read) ? {} : { deleted: true }) } } : missing;
    const removed = /^DELETE \/customers\/(\w+)$/.exec(route)?.[1];
    if (removed) {
      if (!known(removed)) return missing;
      customers.get(removed).deleted = true;
      for (const subscription of subscriptions.values()) if (subscription.customer === removed) Object.assign(subscription, { status: "canceled", ended_at: now() });
      return { json: { id: removed, object: "customer", deleted: true } };
    }
    if (route === "GET /subscriptions") {
      if (!known(query.customer)) return missing;
      const data = [...subscriptions.values()].filter((each) => each.customer === query.customer && (query.status === "all" || each.status !== "canceled"));
      // Without `expand`, a discount is only its ID.
      const shown = structuredClone(data).map((each) => (query["expand[]"] === "data.discounts" ? each : { ...each, discounts: each.discounts.map((discount) => discount.id) }));
      return { json: { object: "list", data: shown } };
    }
    if (route === "POST /coupons") {
      assert.ok(form.id.length <= 200 && form.name.length <= 40 && /^[\w-]+$/.test(form.id), form.id);
      assert.equal(Boolean(form.percent_off) !== Boolean(form.amount_off && form.currency), true);
      assert.equal(form.duration === "repeating", form.duration_in_months !== undefined);
      if (coupons.has(form.id)) return refused(400, "resource_already_exists");
      coupons.set(form.id, form);
      return { json: { id: form.id, object: "coupon" } };
    }
    const coupon = /^GET \/coupons\/([\w-]+)$/.exec(route)?.[1];
    if (coupon) return coupons.has(coupon) ? { json: { id: coupon, object: "coupon" } } : missing;
    if (route === "GET /checkout/sessions") return { json: { object: "list", data: [...sessions.values()].filter((each) => each.customer === query.customer && each.status === query.status) } };
    if (route === "POST /checkout/sessions") {
      if (!known(form.customer)) return refused(400, "resource_missing");
      const intervals = new Set(lines.map(({ price }) => prices.get(price)?.interval ?? "month"));
      if (intervals.size !== 1) return refused(400, "checkout_mixed_intervals");
      if (form["discounts[0][coupon]"] && !coupons.has(form["discounts[0][coupon]"])) return refused(400, "resource_missing");
      if (form.expires_at) assert.ok(Number(form.expires_at) >= now() + 30 * 60 && Number(form.expires_at) <= now() + DAY, "between 30 minutes and a day");
      const session = { id: id("cs_test"), lines, customer: form.customer, status: "open", form };
      sessions.set(session.id, session);
      return { json: { id: session.id, url: `https://checkout.stripe.com/c/pay/${session.id}` } };
    }
    const expired = /^POST \/checkout\/sessions\/(\w+)\/expire$/.exec(route)?.[1];
    if (expired) {
      if (sessions.get(expired)?.status !== "open") return refused(400, "invalid_state");
      sessions.get(expired).status = "expired";
      return { json: sessions.get(expired) };
    }
    if (route === "POST /billing_portal/sessions") return known(form.customer) ? { json: { id: id("bps"), url: `https://billing.stripe.com/p/session/${form.customer}`, form } } : refused(400, "resource_missing");
    if (route === "GET /invoices") {
      if (!known(query.customer)) return missing;
      const expanded = Object.entries(query).filter(([name]) => name.startsWith("expand")).map(([, value]) => value);
      const answer = paged(invoices.filter((each) => each.customer === query.customer), query);
      answer.json.data = structuredClone(answer.json.data).map(({ payments, intent: _intent, ...each }) => ({
        ...each,
        ...(expanded.includes("data.payments") ? { payments } : {}),
        total_discount_amounts: each.total_discount_amounts.map((one) => (expanded.includes("data.total_discount_amounts.discount") ? one : { ...one, discount: one.discount.id })),
      }));
      return answer;
    }
    const invoice = /^GET \/invoices\/(\w+)$/.exec(route)?.[1];
    if (invoice) return invoices.some((each) => each.id === invoice) ? { json: invoices.find((each) => each.id === invoice) } : missing;
    const payable = /^POST \/invoices\/(\w+)\/pay$/.exec(route)?.[1];
    if (payable) {
      return once(headers["Idempotency-Key"], { payable }, () => {
        const due = invoices.find((each) => each.id === payable);
        if (due?.status !== "open") return refused(400, undefined);
        if (state.decline === "no_card") return refused(400, "missing_payment_method");
        collect(due, { failure: state.decline });
        return state.decline ? { status: 402, json: { error: { type: "card_error", code: "card_declined", decline_code: state.decline } } } : { json: structuredClone(due) };
      });
    }
    if (route === "GET /charges") return known(query.customer) ? paged(charges.filter((each) => each.customer === query.customer), query) : missing;
    if (route === "GET /refunds") return paged(refunds.filter((each) => each.charge === query.charge), query);
    if (route === "POST /refunds") {
      return once(headers["Idempotency-Key"], form, () => {
        const charge = charges.find((each) => each.id === form.charge);
        const left = charge.amount - charge.amount_refunded;
        if (left === 0) return refused(400, "charge_already_refunded");
        if (Number(form.amount) > left) return refused(400, undefined);
        return { json: structuredClone(giveBack(charge, Number(form.amount), { folio_refund_id: form["metadata[folio_refund_id]"] })) };
      });
    }
    if (route === "GET /prices") return { json: { object: "list", data: [...prices.values()].filter((each) => each.lookup_key === query["lookup_keys[0]"] && String(each.active) === query.active) } };
    if (route === "POST /prices") {
      if (!products.has(form.product)) return refused(400, "resource_missing");
      const key = headers["Idempotency-Key"];
      if (byKey.has(key)) return { json: prices.get(byKey.get(key)) };
      if ([...prices.values()].some((each) => each.lookup_key === form.lookup_key)) return refused(400, "resource_already_exists");
      const price = { id: id("price"), object: "price", active: true, product: form.product, currency: form.currency, unit_amount: Number(form.unit_amount), interval: form["recurring[interval]"], lookup_key: form.lookup_key, folioId: form["metadata[folio_id]"] };
      prices.set(price.id, price);
      byKey.set(key, price.id);
      return { json: price };
    }
    if (route === "POST /products") {
      if (products.has(form.id)) return refused(400, "resource_already_exists");
      products.set(form.id, form.name);
      return { json: { id: form.id, object: "product" } };
    }
    const product = /^POST \/products\/([\w-]+)$/.exec(route)?.[1];
    if (product) {
      if (!products.has(product)) return missing;
      products.set(product, form.name);
      return { json: { id: product, object: "product" } };
    }
    throw new Error(`Folio asked Stripe something new: ${route}`);
  });

  // A request that gets no answer: `before` it arrived, or `after` it was carried out.
  const request = http.request;
  http.request = async (endpoint, input) => {
    const when = state.silent?.(`${input.method} ${new URL(input.url).pathname.replace("/v1", "")}`);
    if (when === "before") throw new SafeHttpError("TIMEOUT");
    const answer = await request(endpoint, input);
    if (when === "after") throw new SafeHttpError("TIMEOUT");
    return answer;
  };

  const change = (subscription, fields) => {
    const { quantity, price, current_period_end: end, ...rest } = fields;
    const item = subscription.items.data[0];
    Object.assign(subscription, rest);
    if (quantity !== undefined) item.quantity = quantity;
    if (price !== undefined) item.price = { id: price };
    if (end !== undefined) item.current_period_end = end;
    return subscription;
  };
  return {
    http,
    customers,
    sessions,
    products,
    prices,
    coupons,
    subscriptions,
    change,
    invoices,
    charges,
    refunds,
    /** `decline`: why the bank refuses a card. `silent`: which requests get no answer. */
    state,
    collect,
    giveBack,
    /** Stripe's other mode knows nothing of this one: no price, no product, no earlier request. */
    otherMode() {
      for (const known of [products, prices, coupons, byKey]) known.clear();
    },
    /** The customer pays in the open checkout. */
    subscribe(customer, fields = {}) {
      const session = [...sessions.values()].find((each) => each.customer === customer && each.status === "open");
      if (session) session.status = "complete";
      const end = now() + 30 * DAY;
      const terms = coupons.get(session?.form["discounts[0][coupon]"]);
      const until = { once: end, repeating: now() + Number(terms?.duration_in_months) * 30 * DAY, forever: null }[terms?.duration];
      const subscription = {
        id: id("sub"),
        object: "subscription",
        customer,
        status: "active",
        created: now() + sequence,
        cancel_at: null,
        cancel_at_period_end: false,
        ended_at: null,
        items: { data: (session?.lines ?? [{ price: "price_growth", quantity: 1 }]).map(({ price, quantity }) => ({ quantity, current_period_end: end, price: { id: price } })) },
        discounts: terms ? [{ id: id("di"), object: "discount", end: until, source: { type: "coupon", coupon: terms.id } }] : [],
        metadata: Object.fromEntries(Object.entries(session?.form ?? {}).filter(([name]) => name.startsWith("subscription_data[metadata]")).map(([name, value]) => [name.slice(28, -1), value])),
      };
      subscriptions.set(subscription.id, subscription);
      return change(subscription, fields);
    },
    invoice(customer, fields = {}) {
      const intent = id("pi");
      const { total = 0, status = "paid", created = now(), subtotal = total, discount = null } = fields;
      const invoice = {
        id: id("in"), object: "invoice", customer, number: id("FOLIO"), created, total, subtotal, currency: "usd", status, invoice_pdf: `https://pay.stripe.com/invoice/${sequence}/pdf`, intent,
        amount_paid: status === "paid" ? total : 0, amount_remaining: status === "paid" ? 0 : total, attempt_count: 0, next_payment_attempt: null, due_date: null,
        status_transitions: { finalized_at: created, paid_at: status === "paid" ? created : null, voided_at: null, marked_uncollectible_at: null },
        total_discount_amounts: discount ? [{ amount: discount.amount, discount: { id: id("di"), object: "discount", end: null, source: { type: "coupon", coupon: discount.coupon } } }] : [],
        lines: { object: "list", has_more: false, data: [{ description: "1 × Folio", quantity: 1, amount: subtotal, subtotal, period: { start: created, end: created + 30 * DAY } }] },
        payments: { object: "list", data: [{ payment: { type: "payment_intent", payment_intent: intent } }] },
        ...Object.fromEntries(Object.entries(fields).filter(([name]) => name !== "discount")),
      };
      invoices.push(invoice);
      return invoice;
    },
    /** A webhook request: the body with the names Stripe would send, and its signature. */
    event(type, customer, { eventId = id("evt"), secret = STRIPE_WEBHOOK_SECRET, time = now(), body, extra = [] } = {}) {
      const raw = body ?? JSON.stringify({ id: eventId, object: "event", type, data: { object: { object: type.split(".")[0], customer, customer_email: "payer@example.test", customer_name: "Paula Payer" } } });
      const v1 = createHmac("sha256", secret).update(`${time}.${raw}`).digest("hex");
      return { eventId, raw, headers: { "Content-Type": "application/json; charset=utf-8", "Stripe-Signature": [`t=${time}`, ...extra, `v1=${v1}`].join(",") } };
    },
  };
}
