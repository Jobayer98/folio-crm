/**
 * The money flows against a real Stripe account in test mode: `pnpm billing:stripe-check`. Not part of the test suite,
 * because it needs an account and the network. It takes STRIPE_SECRET_KEY from the environment or from .env, refuses a
 * live key, uses a disposable database and removes what it made at Stripe. With `--rehearse` it runs against the
 * stand-in of the test suite, which only shows that this script itself works.
 */
import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { Payments } from "../dist/billing/payments.js";
import { BillingProvider } from "../dist/billing/provider.js";
import { EventConsumer } from "../dist/platform/public.js";
import { fakeStripe, STRIPE_KEY } from "./fake-stripe.mjs";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";

const rehearse = process.argv.includes("--rehearse");
const file = fileURLToPath(new URL("../../../.env", import.meta.url));
const saved = existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : {};
const key = rehearse ? STRIPE_KEY : (process.env.STRIPE_SECRET_KEY ?? saved.STRIPE_SECRET_KEY ?? "");
if (!/^[sr]k_test_\w{8,}$/.test(key)) {
  console.error(/_live_/.test(key) ? "This is a live key. The check runs in Stripe's test mode only." : "Put STRIPE_SECRET_KEY=sk_test_… of a Stripe test account into .env first.");
  process.exit(1);
}
const WEBHOOK_SECRET = `whsec_${randomBytes(16).toString("hex")}`;
const REASON = "Check of the Stripe account";
const HOUR = 3600;
const PRICES = { solo: [1000, 10_000], team: [2000, 20_000], scale: [5000, 50_000] };
const run = randomBytes(3).toString("hex");
const code = (plan) => `check-${run}-${plan}`;
const now = () => Math.floor(Date.now() / 1000);

/** What the check does past Folio: as the customer, as Stripe's dashboard, and as time. */
function realAccount() {
  const since = now() - 5;
  const seen = new Set();
  const customers = new Set();
  const clocks = new Set();
  const call = async (method, path, fields = {}) => {
    const form = new URLSearchParams(fields).toString();
    const res = await fetch(`https://api.stripe.com/v1${path}${method === "GET" && form ? `?${form}` : ""}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, "Stripe-Version": "2026-12-16.endive", ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
      ...(method === "POST" ? { body: form } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${body.error?.code ?? ""} ${body.error?.message ?? ""}`);
    return body;
  };
  const advance = async (clock, to) => {
    await call("POST", `/test_helpers/test_clocks/${clock}/advance`, { frozen_time: String(to) });
    for (let tries = 0; tries < 60; tries += 1) {
      const { status } = await call("GET", `/test_helpers/test_clocks/${clock}`);
      if (status === "ready") return;
      assert.notEqual(status, "internal_failure", "Stripe's test clock failed");
      await sleep(2000);
    }
    assert.fail("Stripe's test clock was not ready within 2 minutes");
  };
  const periodEnd = async (subscription) => (await call("GET", `/subscriptions/${subscription}`)).items.data[0].current_period_end;
  const card = async (customer, name) => (await call("POST", `/payment_methods/${name}/attach`, { customer })).id;
  return {
    customers,
    goodCard: async (customer, subscription) => {
      const id = await card(customer, "pm_card_visa");
      await call("POST", `/customers/${customer}`, { "invoice_settings[default_payment_method]": id });
      if (subscription) await call("POST", `/subscriptions/${subscription}`, { default_payment_method: id });
      return id;
    },
    badCard: async (customer, subscription) => {
      const id = await card(customer, "pm_card_chargeCustomerFail");
      await call("POST", `/customers/${customer}`, { "invoice_settings[default_payment_method]": id });
      if (subscription) await call("POST", `/subscriptions/${subscription}`, { default_payment_method: id });
    },
    /** Its first payment succeeds and is disputed at once. */
    disputedCard: (customer) => card(customer, "pm_card_createDispute"),
    dispute: async () => undefined,
    /** Stripe's test evidence decides how the dispute ends. */
    async endDispute(charge, end) {
      const { data: [{ id }] } = await call("GET", "/disputes", { charge });
      await call("POST", `/disputes/${id}`, { "evidence[uncategorized_text]": end === "won" ? "winning_evidence" : "losing_evidence", submit: "true" });
    },
    subscription: (id) => call("GET", `/subscriptions/${id}`),
    endOnDate: (id, date) => call("POST", `/subscriptions/${id}`, { cancel_at: String(date) }),
    waitingDifferences: async (customer) => (await call("GET", "/invoiceitems", { customer, pending: "true", limit: "100" })).data.reduce((sum, { amount }) => sum + amount, 0),
    /** Real events, signed with this run's secret, since Stripe cannot reach a server on this computer. */
    async events(about, wanted) {
      for (let tries = 0; tries < 30; tries += 1) {
        const { data } = await call("GET", "/events", { "created[gte]": String(since), limit: "100" });
        const news = data.filter(({ id, data: { object } }) => !seen.has(id) && [object.customer, object.id, object.charge].includes(about));
        if (news.some(({ type }) => type === wanted)) {
          for (const { id } of news) seen.add(id);
          return news.reverse().map((event) => ({ type: event.type, raw: JSON.stringify(event) }));
        }
        await sleep(1000);
      }
      assert.fail(`Stripe reported no ${wanted} within 30 seconds`);
    },
    async customerWithClock(workspaceId) {
      const clock = (await call("POST", "/test_helpers/test_clocks", { frozen_time: String(now()), name: `Folio check ${run}` })).id;
      clocks.add(clock);
      const { id } = await call("POST", "/customers", { test_clock: clock, "metadata[workspace_id]": workspaceId });
      return { customer: id, clock };
    },
    /** To the next period, and on until its invoice is collected. The account's settings say when: an hour later, or up to three days. */
    async nextPeriod({ clock, customer, subscription }) {
      await advance(clock, (await periodEnd(subscription)) + 2 * HOUR);
      const { data: [draft] } = await call("GET", "/invoices", { customer, status: "draft", limit: "1" });
      if (draft) await advance(clock, draft.automatically_finalizes_at + HOUR);
    },
    paidUntil: periodEnd,
    /** A pause outlasts the paid period. While paused, Stripe names the pause itself as the end, so the end is noted before. */
    paidPeriodOver: async ({ clock, paidUntil }) => advance(clock, paidUntil + 24 * HOUR),
    async cleanUp(priceIds, coupons) {
      const left = [];
      const attempt = (work, name) => work.catch(() => left.push(name));
      // A clock takes its customers with it.
      for (const id of clocks) await attempt(call("DELETE", `/test_helpers/test_clocks/${id}`), id);
      for (const id of customers) {
        const { deleted } = await call("GET", `/customers/${id}`).catch(() => ({ deleted: true }));
        if (!deleted) await attempt(call("DELETE", `/customers/${id}`), id);
      }
      for (const id of coupons) await attempt(call("DELETE", `/coupons/${id}`), id);
      // A product with prices cannot be deleted, only archived.
      for (const id of priceIds) await attempt(call("POST", `/prices/${id}`, { active: "false" }), id);
      for (const plan of Object.keys(PRICES)) await attempt(call("POST", `/products/folio_plan_${code(plan)}`, { active: "false" }), code(plan));
      return left;
    },
    coupons: async () => (await call("GET", "/coupons", { limit: "100" })).data.filter(({ name }) => name === `CHECK-${run}`).map(({ id }) => id),
  };
}

function standIn(stripe) {
  const of = (id) => stripe.subscriptions.get(id);
  return {
    customers: new Set(),
    goodCard: async (customer) => {
      stripe.state.decline = null;
      stripe.customers.get(customer).method = "pm_visa";
      return "pm_visa";
    },
    badCard: async () => {
      stripe.state.decline = "generic_decline";
    },
    disputedCard: async (customer) => {
      stripe.customers.get(customer).method = "pm_visa";
      return "pm_visa";
    },
    dispute: async (charge) => void stripe.dispute(stripe.charges.find(({ id }) => id === charge)),
    endDispute: async (charge, end) => void stripe.judge(stripe.disputes.find((each) => each.charge === charge), end),
    subscription: async (id) => of(id),
    endOnDate: async (id, date) => {
      of(id).cancel_at = date;
    },
    waitingDifferences: async (customer) => stripe.pending.filter(({ subscription }) => of(subscription).customer === customer).reduce((sum, { amount }) => sum + amount, 0),
    events: async (about, wanted) => [{ type: wanted, raw: (wanted.startsWith("charge.dispute.") ? stripe.disputeEvent(wanted, stripe.disputes.find(({ charge }) => charge === about)) : stripe.event(wanted, about)).raw }],
    customerWithClock: async (workspaceId) => {
      const id = `cus_clock${stripe.customers.size}`;
      stripe.customers.set(id, { id, workspaceId });
      return { customer: id };
    },
    async nextPeriod({ subscription }) {
      const there = of(subscription);
      if (!stripe.state.decline) return void stripe.renew(there);
      const invoice = stripe.invoice(there.customer, { status: "open", total: stripe.prices.get(there.items.data[0].price.id).unit_amount });
      stripe.collect(invoice, { failure: stripe.state.decline });
      there.status = "past_due";
    },
    async paidPeriodOver({ subscription }) {
      of(subscription).paid_until = now() - 24 * HOUR;
    },
    paidUntil: async () => null,
    cleanUp: async () => [],
    coupons: async () => [],
  };
}

test(`Stripe ${rehearse ? "stand-in (a rehearsal, no proof about Stripe)" : "test account"}`, async (t) => {
  const settings = { STRIPE_SECRET_KEY: key, STRIPE_WEBHOOK_SECRET: WEBHOOK_SECRET, BILLING_ENABLED: "true", ...(!rehearse && saved.STRIPE_PORTAL_CONFIGURATION ? { STRIPE_PORTAL_CONFIGURATION: saved.STRIPE_PORTAL_CONFIGURATION } : {}) };
  Object.assign(process.env, settings);
  const stack = await startConsole(t, "folio_stripe_account_check", {
    beforeApp: async ({ admin }) => {
      for (const [plan, [price, yearly]] of Object.entries(PRICES)) await sellPlan(admin, { code: code(plan), name: `Folio check ${plan}`, price, yearly, currency: "USD", entitlements: { seats: 9 }, modules: ["contacts"], isDefault: plan === "team" });
    },
  });
  const { app, admin, operator, user, workspace, redisCommand } = stack;
  const provider = app.get(BillingProvider);
  const payments = app.get(Payments);
  const consumer = app.get(EventConsumer);
  const site = await app.getUrl();
  const fake = rehearse ? fakeStripe() : null;
  if (fake) provider.http = fake.http;
  const there = fake ? standIn(fake) : realAccount();
  const prices = {};
  t.after(async () => {
    for (const name of Object.keys(settings)) delete process.env[name];
    const left = await there.cleanUp(Object.values(prices).flat(), await there.coupons().catch(() => []));
    if (left.length > 0) console.log(`Left at Stripe, to remove by hand: ${left.join(", ")}`);
  });
  const biller = await operator("Billing Admin", "Bea Billing");
  const olga = await user("Olga Owner");

  const send = async (method, template, path = template, body = undefined) => {
    // The limits per operator and per provider are tested elsewhere.
    await redisCommand("FLUSHALL");
    return biller.call(method, template, { path, body });
  };
  const good = ({ status, body }) => {
    assert.equal(status, 200, JSON.stringify(body));
    return body.data;
  };
  const read = async (id) => good(await send("GET", "subscriptions/{businessId}", `subscriptions/${id}`));
  const act = (what, id, body = {}) => send("POST", `subscriptions/{businessId}/${what}`, `subscriptions/${id}/${what}`, { requestId: randomUUID(), ...body });
  const preview = async (id, plan, interval = "MONTH") => good(await send("POST", "subscriptions/{businessId}/plan-preview", `subscriptions/${id}/plan-preview`, { planCode: code(plan), interval }));
  const change = async (id, plan, interval = "MONTH") => {
    const { version, prorationAt } = await preview(id, plan, interval);
    return act("plan", id, { planCode: code(plan), interval, version, prorationAt, reason: REASON });
  };
  const list = async (what, id) => (await send("GET", `billing/${what}`, `billing/${what}?businessId=${id}`)).body.data;
  const retry = (invoiceId) => send("POST", "billing/invoices/{invoiceId}/retry", `billing/invoices/${invoiceId}/retry`);
  const refund = (paymentId, amountMinor) => send("POST", "billing/payments/{paymentId}/refund", `billing/payments/${paymentId}/refund`, { requestId: randomUUID(), amountMinor, reason: REASON });

  /** A business that pays for a plan with a saved card, as after a checkout. */
  const paying = async (name, plan, { clock = false, card = there.goodCard } = {}) => {
    const { id } = await workspace(name, [{ user: olga, role: "OWNER" }]);
    await subscribeTo(admin, id, code("team"), "TRIALING", { seats: 9, trial: new Date(Date.now() + 5 * 86_400_000) });
    const { customer, clock: ticking } = clock ? await there.customerWithClock(id) : { customer: await provider.createCustomer(id, null) };
    there.customers.add(customer);
    await admin.query("update subscriptions set provider_customer_id = $2 where workspace_id = $1", [id, customer]);
    const paymentMethodId = await card(customer);
    await provider.start(id, { customerId: customer, items: [{ priceId: prices[plan][0], quantity: 1 }], paymentMethodId }, randomUUID());
    await payments.ask(id);
    const { subscription } = (await admin.query("select provider_subscription_id as subscription from subscriptions where workspace_id = $1", [id])).rows[0];
    assert.ok(subscription, "Folio does not see the subscription");
    return { id, customer, subscription, clock: ticking, paidUntil: await there.paidUntil(subscription) };
  };

  /** Stripe's reports about a customer or a payment arrive, up to the wanted one, and the worker's part is done. */
  const receive = async (id, about, wanted) => {
    const waiting = async () => (await admin.query("select id from outbox_events o where type = 'platform.inbound-received' and workspace_id = $1 and not exists (select 1 from processed_events p where p.event_id = o.id)", [id])).rows;
    for (const { raw } of await there.events(about, wanted)) {
      const time = now();
      const v1 = createHmac("sha256", WEBHOOK_SECRET).update(`${time}.${raw}`).digest("hex");
      const res = await fetch(`${site}/hooks/billing`, { method: "POST", headers: { "Content-Type": "application/json", "Stripe-Signature": `t=${time},v1=${v1}` }, body: raw });
      assert.equal(res.status, 200, await res.text());
    }
    const rows = await waiting();
    assert.ok(rows.length > 0, "the webhook left nothing to do");
    for (const row of rows) await consumer.consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: id });
    await payments.applyNews();
    await payments.readMoneyDue();
  };

  // Without prices nothing else can work, so a failure here ends the check.
  for (const [plan, [month, year]] of Object.entries(PRICES)) {
    const { rows: [version] } = await admin.query("select id from billing_plan_versions where plan_code = $1", [code(plan)]);
    const ask = (interval, amountMinor) => provider.price({ itemId: version.id, productId: `folio_plan_${code(plan)}`, productName: `Folio check ${plan}`, interval, amountMinor, currency: "USD" });
    prices[plan] = [await ask("MONTH", month), await ask("YEAR", year)];
    assert.equal(await ask("MONTH", month), prices[plan][0], "asking again must not make a second price");
    await admin.query("update billing_plan_versions set monthly_price_id = $2, yearly_price_id = $3 where id = $1", [version.id, ...prices[plan]]);
  }

  await t.test("the checkout page opens with a coupon, and an open one can be closed", async () => {
    const { id } = await workspace("Checkout Co", [{ user: olga, role: "OWNER" }]);
    const customer = await provider.createCustomer(id, null);
    there.customers.add(customer);
    assert.equal(await provider.createCustomer(id, null), customer, "a repeat must not make a second customer");
    const terms = { id: randomUUID(), code: `CHECK-${run}`, percent: 20, amountMinor: null, currency: null, duration: "MONTHS", months: 3 };
    const url = await provider.startCheckout({ workspaceId: id, customerId: customer, priceId: prices.team[0], seats: 2, addonPriceIds: [], coupon: { terms, minutes: 60 }, doneUrl: "https://folio.example/done", backUrl: "https://folio.example/back" });
    assert.equal(new URL(url).hostname, "checkout.stripe.com");
    await provider.closeCheckouts(id, customer);
    await provider.closeCheckouts(id, customer);
    assert.equal(await provider.subscription(id, customer), null);
  });

  await t.test("the customer portal opens (its settings must be saved once in Stripe's dashboard)", async () => {
    const { id, customer } = await paying("Portal Co", "team");
    assert.equal(new URL(await provider.openPortal(id, customer, "https://folio.example/back")).protocol, "https:");
  });

  await t.test("a payment arrives by webhook, with its invoice and PDF, and can be refunded", async () => {
    const { id, customer } = await paying("Refund Co", "team");
    await receive(id, customer, "invoice.paid");
    assert.equal((await read(id)).status, "ACTIVE");
    const [invoice] = await list("invoices", id);
    assert.deepEqual([invoice.status, invoice.totalMinor, invoice.dueMinor, invoice.currency], ["PAID", 2000, 0, "USD"]);
    const { invoice_id: at } = (await admin.query("select provider_invoice_id as invoice_id from billing_invoices where id = $1", [invoice.id])).rows[0];
    assert.match((await provider.invoiceFile(id, at)) ?? "", /^https:/);
    const [payment] = await list("payments", id);
    assert.deepEqual([payment.status, payment.amountMinor, payment.refundableMinor], ["SUCCEEDED", 2000, 2000]);
    assert.equal(good(await refund(payment.id, 50)).state, "SUCCEEDED", "the smallest refund Folio offers");
    assert.equal(good(await refund(payment.id, 1950)).state, "SUCCEEDED");
    await payments.readMoney(id);
    assert.equal((await list("refunds", id)).length, 2, "Stripe's copies are the same two refunds");
    assert.equal((await list("payments", id))[0].status, "REFUNDED");
  });

  await t.test("a disputed payment is reported, is no revenue and gives nothing back, until the dispute is won", async () => {
    for (const end of ["won", "lost"]) {
      const { id } = await paying(`Dispute ${end} Co`, "team", { card: there.disputedCard });
      await payments.readMoney(id);
      const { rows: [{ charge }] } = await admin.query("select provider_charge_id as charge from billing_payments where workspace_id = $1", [id]);
      await there.dispute(charge);
      await receive(id, charge, "charge.dispute.created");
      const [payment] = await list("payments", id);
      assert.deepEqual([payment.status, payment.refundableMinor], ["DISPUTED", 0]);
      // As if the copy did not know of it: Stripe itself refuses.
      await admin.query("delete from billing_disputes where workspace_id = $1", [id]);
      const refusal = await refund(payment.id, 100);
      assert.deepEqual([refusal.status, refusal.code], [409, "PAYMENT_DISPUTED"]);
      await there.endDispute(charge, end);
      await receive(id, charge, "charge.dispute.closed");
      const [after] = await list("payments", id);
      assert.deepEqual([after.status, after.refundableMinor], end === "won" ? ["SUCCEEDED", 2000] : ["DISPUTE_LOST", 0]);
      if (end === "won") assert.equal(good(await refund(payment.id, 100)).state, "SUCCEEDED", "refunds work again");
    }
  });

  await t.test("an upgrade costs what the preview said", async () => {
    const { id, customer } = await paying("Upgrade Co", "team");
    const shown = await preview(id, "scale");
    assert.ok(shown.timing === "NOW" && shown.prorationMinor > 2900 && shown.prorationMinor <= 3000, `${shown.prorationMinor}`);
    const after = good(await act("plan", id, { planCode: code("scale"), interval: "MONTH", version: shown.version, prorationAt: shown.prorationAt, reason: REASON }));
    assert.equal(after.planCode, code("scale"));
    assert.equal(await there.waitingDifferences(customer), shown.prorationMinor);
  });

  await t.test("a smaller plan and another interval are planned for the renewal and can be taken back", async () => {
    const { id, subscription } = await paying("Planned Co", "scale");
    for (const [plan, interval, amount] of [["team", "MONTH", 2000], ["scale", "YEAR", 50_000]]) {
      const { planCode, planned } = good(await change(id, plan, interval));
      assert.deepEqual([planCode, planned.planCode, planned.interval, planned.amountMinor], [code("scale"), code(plan), interval, amount]);
    }
    assert.equal(good(await act("remove-planned-change", id)).planned, null);
    assert.equal((await there.subscription(subscription)).schedule, null);
  });

  await t.test("a pause stops charging, a declined card does not end it, and a good one does", async () => {
    const business = await paying("Pause Co", "team", { clock: true });
    const { id, customer, subscription } = business;
    const paused = good(await act("pause", id, { reason: REASON }));
    assert.deepEqual([paused.status, paused.readOnly, (await there.subscription(subscription)).status], ["PAUSED", true, "paused"]);
    await there.paidPeriodOver(business);
    await there.badCard(customer, subscription);
    const declined = await act("resume", id, { reason: REASON });
    assert.deepEqual([declined.status, declined.code], [409, "PAYMENT_DECLINED"]);
    assert.equal((await read(id)).status, "PAUSED");
    await there.goodCard(customer, subscription);
    const back = good(await act("resume", id, { reason: REASON }));
    assert.deepEqual([back.status, back.readOnly], ["ACTIVE", false]);
  });

  await t.test("paying the invoice of a declined resume ends the pause", async () => {
    const business = await paying("Invoice Co", "team", { clock: true });
    const { id, customer, subscription } = business;
    good(await act("pause", id, { reason: REASON }));
    await there.paidPeriodOver(business);
    await there.badCard(customer, subscription);
    assert.equal((await act("resume", id, { reason: REASON })).code, "PAYMENT_DECLINED");
    await payments.readMoney(id);
    const [open] = await list("failed-payments", id);
    assert.ok(open, "the invoice of the resume is not listed");
    await there.goodCard(customer, subscription);
    assert.equal(good(await retry(open.id)).result, "PAID");
    if (fake) fake.subscriptions.get(subscription).status = "active";
    await payments.ask(id);
    assert.equal((await read(id)).status, "ACTIVE");
  });

  await t.test("a pause within the paid period ends without a payment, and only the added days are charged later", async () => {
    const { id, customer } = await paying("Short Pause Co", "team");
    good(await act("pause", id, { reason: REASON }));
    assert.equal(good(await act("resume", id, { reason: REASON })).status, "ACTIVE");
    const added = await there.waitingDifferences(customer);
    assert.ok(added >= 0 && added < 100, `${added}`);
    await payments.readMoney(id);
    assert.equal((await list("payments", id)).filter(({ status }) => status === "SUCCEEDED").length, 1, "nothing was collected for the resume");
  });

  await t.test("a cancellation waits, is taken back in both of Stripe's forms, or is immediate; then a new start with the saved card", async () => {
    const { id, subscription } = await paying("Ending Co", "team");
    assert.equal(good(await act("cancel", id, { when: "PERIOD_END", category: "CUSTOMER_REQUEST", reason: REASON })).ending, true);
    assert.equal(good(await act("keep", id)).ending, false);
    await there.endOnDate(subscription, (await there.subscription(subscription)).items.data[0].current_period_end);
    await payments.ask(id);
    assert.equal((await read(id)).ending, true, "an end that was set as a date");
    assert.equal(good(await act("keep", id)).ending, false);
    const gone = good(await act("cancel", id, { when: "NOW", category: "CUSTOMER_REQUEST", reason: REASON }));
    assert.deepEqual([gone.status, gone.readOnly], ["CANCELED", true]);
    const again = good(await change(id, "scale"));
    assert.deepEqual([again.status, again.planCode], ["ACTIVE", code("scale")]);
  });

  await t.test("a planned change is made at the renewal; a renewal that fails is overdue until a retry is paid", async () => {
    const business = await paying("Renewal Co", "team", { clock: true });
    const { id, customer, subscription } = business;
    good(await change(id, "solo"));
    await there.nextPeriod(business);
    await payments.ask(id);
    const renewed = await read(id);
    assert.deepEqual([renewed.planCode, renewed.planned, renewed.status], [code("solo"), null, "ACTIVE"]);
    await there.badCard(customer, subscription);
    await there.nextPeriod(business);
    await payments.ask(id);
    assert.equal((await read(id)).status, "PAST_DUE");
    await payments.readMoney(id);
    const [open] = await list("failed-payments", id);
    assert.ok(open, "the failed payment is not listed");
    assert.equal(good(await retry(open.id)).result, "DECLINED");
    await there.goodCard(customer, subscription);
    assert.equal(good(await retry(open.id)).result, "PAID");
    if (fake) fake.subscriptions.get(subscription).status = "active";
    await payments.ask(id);
    assert.equal((await read(id)).status, "ACTIVE");
    await payments.readMoney(id);
    assert.ok((await list("payments", id)).some(({ status }) => status === "FAILED"), "a failed attempt is a payment of its own");
  });

  await t.test("a deleted customer is gone, and deleting it again is no error", async () => {
    const { id, customer } = await paying("Erased Co", "team");
    await provider.forgetCustomer(id, customer);
    await provider.forgetCustomer(id, customer);
    assert.equal(await provider.knowsCustomer(id, customer), false);
    await payments.ask(id);
    assert.equal((await read(id)).readOnly, true);
  });
});
