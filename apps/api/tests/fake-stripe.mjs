import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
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
  const products = new Map();
  const prices = new Map();
  const coupons = new Map();
  const byKey = new Map();
  const refused = (status, code) => ({ status, json: { error: { type: "invalid_request_error", code } } });
  const missing = refused(404, "resource_missing");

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
    if (route === "GET /invoices") return known(query.customer) ? { json: { object: "list", data: invoices.filter((each) => each.customer === query.customer) } } : missing;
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
      invoices.push({ customer, number: id("FOLIO"), created: now(), total: 0, currency: "usd", status: "paid", invoice_pdf: `https://pay.stripe.com/invoice/${sequence}/pdf`, ...fields });
    },
    /** A webhook request: the body with the names Stripe would send, and its signature. */
    event(type, customer, { eventId = id("evt"), secret = STRIPE_WEBHOOK_SECRET, time = now(), body, extra = [] } = {}) {
      const raw = body ?? JSON.stringify({ id: eventId, object: "event", type, data: { object: { object: type.split(".")[0], customer, customer_email: "payer@example.test", customer_name: "Paula Payer" } } });
      const v1 = createHmac("sha256", secret).update(`${time}.${raw}`).digest("hex");
      return { eventId, raw, headers: { "Content-Type": "application/json; charset=utf-8", "Stripe-Signature": [`t=${time}`, ...extra, `v1=${v1}`].join(",") } };
    },
  };
}
