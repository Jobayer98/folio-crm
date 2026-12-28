import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { Payments } from "../dist/billing/payments.js";
import { BillingProvider } from "../dist/billing/provider.js";
import { ErasurePurgers, EventConsumer, Jobs, Participants } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { DAY, W, ok, startBilling } from "./billing-stack.mjs";
import { subscribeTo } from "./plan-rows.mjs";
import { STRIPE_KEY, STRIPE_WEBHOOK_SECRET, fakeStripe } from "./fake-stripe.mjs";
import { client, origin } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const B = `${W}/billing`;
const seconds = (days) => Math.floor((Date.now() + days * DAY) / 1000);
const failed = (res, status, code) => assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));

// TC-BIL-002 and TC-BIL-004: what goes to the payment provider and what comes back, with a fake of Stripe's API.
test("TC-BIL-002, TC-BIL-004 paying through the provider", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "folio-plans-"));
  const file = JSON.parse(readFileSync(new URL("../../../packages/database/billing-plans.sample.json", import.meta.url), "utf8"));
  for (const plan of file.plans) if (plan.code !== "business") plan.providerPriceId = `price_${plan.code}`;
  writeFileSync(join(folder, "plans.json"), JSON.stringify(file));
  const settings = { STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PORTAL_CONFIGURATION: "bpc_folio", BILLING_PLANS_FILE: join(folder, "plans.json") };
  Object.assign(process.env, settings);
  t.after(() => {
    for (const name of Object.keys(settings)) delete process.env[name];
    rmSync(folder, { recursive: true, force: true });
  });
  const { app, base, admin, appRole, user, workspace, count, subscriptions, inside, of, lock, call, audits } = await startBilling(t, "folio_billing_provider_test");
  const stripe = fakeStripe();
  app.get(BillingProvider).http = stripe.http;
  const payments = app.get(Payments);
  const consumer = app.get(EventConsumer);
  const owner = await user("Olga Owner");
  const checkout = (id, body = { planCode: "growth", seats: 4 }, as = owner) => call("POST", `${B}/checkout`, { id, as, body });
  const portal = (id, as = owner) => call("POST", `${B}/portal`, { id, as, body: {} });
  const company = (name, others = []) => workspace(name, [{ user: owner, role: "OWNER" }, ...others]).then(({ id }) => id);
  const deliver = async ({ raw, headers }) => {
    const res = await fetch(`${base}/hooks/billing`, { method: "POST", headers, body: raw });
    return { status: res.status, body: await res.json().catch(() => null), headers: res.headers };
  };
  /** What the worker does between two rounds. */
  const settle = async () => {
    const { rows } = await admin.query("select id, workspace_id from outbox_events o where type = 'platform.inbound-received' and workspace_id is not null and not exists (select 1 from processed_events p where p.event_id = o.id)");
    for (const row of rows) await consumer.consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
    await payments.applyNews();
  };
  const report = async (type, customer, options) => {
    const res = await deliver(stripe.event(type, customer, options));
    assert.equal(res.status, 200, JSON.stringify(res.body));
    await settle();
  };
  const customerOf = async (id) => (await of(id)).provider_customer_id;
  /** A workspace that has paid for `seats` of a plan. */
  const paying = async (name, body) => {
    const id = await company(name);
    ok(await checkout(id, body));
    const customer = await customerOf(id);
    const subscription = stripe.subscribe(customer);
    await report("customer.subscription.created", customer);
    assert.equal((await of(id)).state, "ACTIVE");
    return { id, customer, subscription };
  };

  await t.test("AC-BIL-012 an Owner pays, an Admin only looks, and nobody else sees billing", async () => {
    const [adm, manager, rep, stranger] = await Promise.all(["Ada Admin", "Mia Manager", "Rob Rep", "Sam Stranger"].map((name) => user(name)));
    const id = await company("Roles Co", [{ user: adm, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }]);
    const requests = [["GET", B], ["GET", `${B}/invoices`], ["POST", `${B}/checkout`, { planCode: "growth", seats: 4 }], ["POST", `${B}/portal`, {}]];
    const statuses = async (as) => {
      const found = [];
      for (const [method, path, body] of requests) found.push((await call(method, path, { id, as, body })).status);
      return found;
    };
    assert.deepEqual(await statuses(adm), [200, 200, 403, 403]);
    assert.deepEqual(await statuses(manager), [403, 403, 403, 403]);
    assert.deepEqual(await statuses(rep), [403, 403, 403, 403]);
    assert.deepEqual(await statuses(stranger), [404, 404, 404, 404]);
    assert.deepEqual(await statuses(undefined), [401, 401, 401, 401]);
    assert.equal(stripe.http.requests.length, 0, "nothing was asked for them");
    assert.deepEqual(await statuses(owner), [200, 200, 200, 409], "no portal before the first payment");
  });

  await t.test("a page can show the plan, the state, the seats and the plans on offer", async () => {
    const id = await company("Page Co", [{ user: await user("Second"), role: "REP" }, { user: await user("Gone"), role: "REP", status: "DEACTIVATED" }]);
    const billing = ok(await call("GET", B, { id, as: owner }));
    assert.deepEqual([billing.state, billing.plan.code, billing.seats, billing.meters, billing.hasPaymentAccount], ["TRIALING", "growth", { used: 2, limit: 10 }, [], false]);
    assert.ok(Date.parse(billing.trialEndsAt) > Date.now() + 13 * DAY);
    const plans = ok(await call("GET", "/api/v1/billing/plans", { as: owner }));
    assert.deepEqual(plans.map((plan) => [plan.code, plan.available, plan.sample]).sort(), [["business", false, true], ["growth", true, true], ["starter", true, true]]);
    assert.equal((await call("GET", "/api/v1/billing/plans", {})).status, 401);
    await admin.query("update subscriptions set trial_ends_at = now() - interval '1 second' where workspace_id = $1", [id]);
    assert.equal(ok(await call("GET", B, { id, as: owner })).state, "LOCKED", "before the job has recorded it");
  });

  await t.test("AC-BIL-003 checkout gives Stripe's page, and Folio keeps two IDs and no card", async () => {
    const id = await company("Checkout Co");
    const before = await of(id);
    const { url } = ok(await checkout(id));
    assert.match(url, /^https:\/\/checkout\.stripe\.com\//);
    const { form } = [...stripe.sessions.values()].at(-1);
    assert.deepEqual(form, {
      mode: "subscription",
      customer: await customerOf(id),
      client_reference_id: id,
      "line_items[0][price]": "price_growth",
      "line_items[0][quantity]": "4",
      "subscription_data[metadata][workspace_id]": id,
      success_url: `${origin}/w/${id}/settings/billing?checkout=done`,
      cancel_url: `${origin}/w/${id}/settings/billing`,
    });
    const after = await of(id);
    assert.deepEqual([after.state, after.seats, after.plan_code], ["TRIALING", before?.seats ?? 10, "growth"], "nothing changes before the payment");
    const { rows } = await admin.query("select column_name from information_schema.columns where table_name in ('subscriptions', 'billing_events')");
    assert.deepEqual(rows.filter(({ column_name: name }) => /card|last4|iban|email|address|name/.test(name)), []);
  });

  await t.test("a checkout for something that cannot be bought is refused", async () => {
    const id = await company("Refused Co");
    const asked = stripe.http.requests.length;
    for (const body of [{}, { planCode: "growth" }, { seats: 1 }, { planCode: "growth", seats: 0 }, { planCode: "growth", seats: 1.5 }, { planCode: "growth", seats: "3" }, { planCode: "Growth!", seats: 1 }, { planCode: "growth", seats: 100_001 }, { planCode: "growth", seats: 1, price: 0 }]) {
      failed(await checkout(id, body), 400, "INVALID_INPUT");
    }
    const tooMany = await checkout(id, { planCode: "growth", seats: 11 });
    failed(tooMany, 400, "INVALID_INPUT");
    assert.match(tooMany.body.error.details.seats, /at most 10/);
    failed(await checkout(id, { planCode: "business", seats: 1 }), 409, "PLAN_NOT_AVAILABLE");
    failed(await checkout(id, { planCode: "nothing", seats: 1 }), 409, "PLAN_NOT_AVAILABLE");
    failed(await call("POST", `${B}/portal`, { id, as: owner, body: { x: 1 } }), 400, "INVALID_INPUT");
    assert.equal(stripe.http.requests.length, asked, "Stripe was not asked");
    ok(await checkout(id, { planCode: "growth", seats: 10 }));
  });

  await t.test("a checkout for fewer seats than there are active members is refused", async () => {
    const id = await company("Crowded Co", [{ user: await user("Rae Rep"), role: "REP" }, { user: await user("Fern Former"), role: "REP", status: "DEACTIVATED" }]);
    const asked = stripe.http.requests.length;
    const tooFew = await checkout(id, { planCode: "growth", seats: 1 });
    failed(tooFew, 400, "INVALID_INPUT");
    assert.match(tooFew.body.error.details.seats, /2 active members/);
    assert.equal(stripe.http.requests.length, asked, "Stripe was not asked");
    ok(await checkout(id, { planCode: "growth", seats: 2 }));
  });

  await t.test("a second checkout closes the first, and two at once make one customer", async () => {
    const id = await company("Twice Co");
    const both = await Promise.all([checkout(id), checkout(id)]);
    for (const res of both) ok(res);
    assert.equal([...stripe.customers.values()].filter((each) => each.workspaceId === id).length, 1);
    ok(await checkout(id, { planCode: "starter", seats: 2 }));
    const customer = await customerOf(id);
    const open = [...stripe.sessions.values()].filter((each) => each.customer === customer && each.status === "open");
    assert.deepEqual(open.map((each) => each.form["line_items[0][price]"]), ["price_starter"]);
  });

  await t.test("AC-BIL-004 a payment changes the state once, however often it is reported", async () => {
    const id = await company("Paid Co");
    ok(await checkout(id));
    const customer = await customerOf(id);
    stripe.subscribe(customer);
    const event = stripe.event("checkout.session.completed", customer);
    assert.deepEqual((await deliver(event)).body, { received: true });
    assert.equal((await of(id)).state, "TRIALING", "applied by the worker, not by the request");
    await settle();
    // Each report has the invoices read again, which is noted beside the subscription.
    const stored = async () => {
      const { money_due_at: _due, ...row } = (await admin.query("select * from subscriptions where workspace_id = $1", [id])).rows[0];
      return row;
    };
    const paid = await stored();
    assert.deepEqual([paid.state, paid.plan_code, paid.seats], ["ACTIVE", "growth", 4]);
    assert.ok(paid.period_ends_at.getTime() > Date.now() + 29 * DAY);
    const entries = await audits(id);
    for (let i = 0; i < 2; i += 1) assert.equal((await deliver(event)).status, 200);
    await settle();
    await report("invoice.paid", customer);
    assert.deepEqual(await stored(), paid, "not even the version moves");
    assert.deepEqual(await audits(id), entries);
    assert.equal(await count("select count(*) from billing_events where workspace_id = $1 and applied_at is not null", [id]), 2);
    assert.equal(ok(await call("GET", B, { id, as: owner })).hasPaymentAccount, true);
  });

  await t.test("AC-BIL-005 a report that proves nothing is 400 and leaves no trace", async () => {
    const id = await company("Forged Co");
    ok(await checkout(id));
    const customer = await customerOf(id);
    stripe.subscribe(customer);
    const state = () => admin.query("select (select count(*) from inbound_deliveries) as deliveries, (select count(*) from billing_events) as events").then(({ rows }) => rows[0]);
    const before = await state();
    const good = stripe.event("customer.subscription.created", customer);
    const signature = good.headers["Stripe-Signature"];
    const now = Math.floor(Date.now() / 1000);
    const forged = {
      unsigned: { raw: good.raw, headers: { "Content-Type": "application/json" } },
      empty: { raw: good.raw, headers: { ...good.headers, "Stripe-Signature": "" } },
      "another secret": stripe.event("customer.subscription.created", customer, { secret: "whsec_other000" }),
      "another body": { raw: good.raw.replace(customer, "cus_999999"), headers: good.headers },
      "an old one": stripe.event("customer.subscription.created", customer, { time: now - 360 }),
      "one from the future": stripe.event("customer.subscription.created", customer, { time: now + 360 }),
      "a new time on an old signature": { raw: good.raw, headers: { ...good.headers, "Stripe-Signature": signature.replace(/t=\d+/, `t=${now + 1}`) } },
      "only the test scheme": { raw: good.raw, headers: { ...good.headers, "Stripe-Signature": signature.replace("v1=", "v0=") } },
      "a short signature": { raw: good.raw, headers: { ...good.headers, "Stripe-Signature": `t=${now},v1=abc` } },
      "no JSON": stripe.event("x", customer, { body: "not json" }),
      "no event": stripe.event("x", customer, { body: "[]" }),
    };
    for (const [name, request] of Object.entries(forged)) {
      const res = await deliver(request);
      assert.deepEqual([res.status, res.body.error.code], [400, "INVALID_SIGNATURE"], name);
      assert.ok(res.body.error.requestId, name);
    }
    // Refused by its announced size, before a byte of it is read.
    const tooLarge = await new Promise((resolve, reject) => {
      const req = httpRequest(`${base}/hooks/billing`, { method: "POST", headers: { "Content-Length": String(1024 * 1024 + 1) } }, (res) => {
        resolve(res.statusCode);
        req.destroy();
      });
      req.on("error", reject);
      req.flushHeaders();
    });
    assert.equal(tooLarge, 413);
    await settle();
    assert.deepEqual(await state(), before);
    assert.equal((await of(id)).state, "TRIALING");
    // While a secret is replaced, Stripe signs with both.
    const double = stripe.event("customer.subscription.created", customer, { extra: [`v1=${"0".repeat(64)}`, `v0=${"1".repeat(64)}`] });
    assert.equal((await deliver(double)).status, 200);
    await settle();
    assert.equal((await of(id)).state, "ACTIVE");
  });

  await t.test("AC-BIL-006 late reports end in what Stripe says now", async () => {
    const { id, customer, subscription } = await paying("Order Co");
    // Cancelled and undone; the news of the undoing comes first.
    const canceled = stripe.event("customer.subscription.updated", customer);
    const undone = stripe.event("customer.subscription.updated", customer);
    await deliver(undone);
    await settle();
    await deliver(canceled);
    await settle();
    assert.equal((await of(id)).state, "ACTIVE");
    // A failed payment is reported after the payment that followed it.
    await report("invoice.paid", customer);
    await report("invoice.payment_failed", customer);
    assert.equal((await of(id)).state, "ACTIVE");
    // "Created" arrives after the subscription was changed and ended.
    stripe.change(subscription, { status: "canceled", ended_at: seconds(0) });
    await report("customer.subscription.created", customer);
    await settle();
    assert.equal(ok(await call("GET", B, { id, as: owner })).state, "LOCKED");
  });

  await t.test("AC-BIL-006 an answer that something overtook is not applied, and asked for again", async () => {
    const { id, customer, subscription } = await paying("Overtaken Co");
    stripe.change(subscription, { cancel_at_period_end: true });
    await deliver(stripe.event("customer.subscription.updated", customer));
    const provider = app.get(BillingProvider);
    const real = stripe.http.request;
    stripe.http.request = async (...args) => {
      const answer = await real(...args);
      stripe.http.request = real;
      // Undone meanwhile, and another worker has already applied that.
      stripe.change(subscription, { cancel_at_period_end: false });
      await inside(id, (tx) => subscriptions.choose(tx, id, { planCode: "growth", seats: 5 }));
      stripe.change(subscription, { quantity: 5 });
      return answer;
    };
    assert.equal(provider.http, stripe.http);
    await settle();
    assert.equal((await of(id)).state, "ACTIVE", "the old answer said it was canceled");
    assert.equal(await count("select count(*) from billing_events where workspace_id = $1 and applied_at is null", [id]), 1);
    await settle();
    assert.equal(await count("select count(*) from billing_events where workspace_id = $1 and applied_at is null", [id]), 0);
    assert.deepEqual([(await of(id)).state, (await of(id)).seats], ["ACTIVE", 5]);
  });

  await t.test("AC-BIL-011 a cancellation lasts until the period's end, then the workspace is locked", async () => {
    for (const how of ["at the period's end", "on a date"]) {
      const { id, customer, subscription } = await paying(`Cancel ${how.length}`);
      const end = subscription.items.data[0].current_period_end;
      const cancel = how === "on a date" ? { cancel_at: end } : { cancel_at_period_end: true };
      const undo = how === "on a date" ? { cancel_at: null } : { cancel_at_period_end: false };
      stripe.change(subscription, cancel);
      await report("customer.subscription.updated", customer);
      assert.deepEqual([(await of(id)).state, (await of(id)).period_ends_at.getTime()], ["CANCELING", end * 1000], how);
      stripe.change(subscription, undo);
      await report("customer.subscription.updated", customer);
      assert.equal((await of(id)).state, "ACTIVE", how);
      stripe.change(subscription, cancel);
      await report("customer.subscription.updated", customer);
      assert.equal((await call("POST", `${W}/leads`, { id, as: owner, key: true, body: { lastName: "Until the end", email: `l${how.length}@example.test` } })).status, 201, "works until then");
      await admin.query("update subscriptions set period_ends_at = now() - interval '1 second' where workspace_id = $1", [id]);
      failed(await call("POST", `${W}/leads`, { id, as: owner, key: true, body: { lastName: "After", email: "after@example.test" } }), 402, "WORKSPACE_LOCKED");
      stripe.change(subscription, { status: "canceled", ended_at: seconds(0) });
      await report("customer.subscription.deleted", customer);
      await subscriptions.closeOverdue();
      assert.equal((await of(id)).state, "LOCKED", how);
      const actions = (await audits(id)).map(({ action }) => action);
      assert.equal(actions.filter((action) => action === "billing.canceled").length, 2, how);
      // Whoever comes back buys a new subscription for the same customer.
      ok(await checkout(id, { planCode: "starter", seats: 1 }));
      assert.equal(await customerOf(id), customer);
      stripe.subscribe(customer);
      await report("checkout.session.completed", customer);
      assert.deepEqual([(await of(id)).state, (await of(id)).plan_code], ["ACTIVE", "starter"], how);
    }
  });

  await t.test("a failed payment starts the grace period, and a later one ends it", async () => {
    const { id, customer, subscription } = await paying("Late Co");
    stripe.change(subscription, { status: "past_due" });
    await report("invoice.payment_failed", customer);
    const late = await of(id);
    assert.deepEqual([late.state, Math.round(late.grace_days)], ["PAST_DUE", 14]);
    await report("invoice.payment_failed", customer);
    assert.deepEqual((await of(id)).grace_ends_at, late.grace_ends_at, "a second failure does not extend it");
    stripe.change(subscription, { status: "active", current_period_end: seconds(60) });
    await report("invoice.paid", customer);
    const paid = await of(id);
    assert.deepEqual([paid.state, paid.grace_ends_at, paid.period_ends_at.getTime()], ["ACTIVE", null, subscription.items.data[0].current_period_end * 1000]);
    // Stripe goes on trying after the grace period; only a payment unlocks.
    stripe.change(subscription, { status: "unpaid" });
    await report("customer.subscription.updated", customer);
    await admin.query("update subscriptions set grace_ends_at = now() - interval '1 second' where workspace_id = $1", [id]);
    await report("invoice.payment_failed", customer);
    assert.equal(ok(await call("GET", B, { id, as: owner })).state, "LOCKED");
    assert.match(ok(await portal(id)).url, /^https:\/\/billing\.stripe\.com\//, "the portal opens while locked");
    stripe.change(subscription, { status: "active" });
    await report("invoice.paid", customer);
    assert.equal((await of(id)).state, "ACTIVE");
  });

  await t.test("a locked workspace can pay, and is open again", async () => {
    const id = await company("Locked Co");
    await lock(id);
    ok(await checkout(id));
    const customer = await customerOf(id);
    stripe.subscribe(customer);
    await report("checkout.session.completed", customer);
    assert.equal((await of(id)).state, "ACTIVE");
  });

  await t.test("plan and seats follow the portal", async () => {
    const { id, customer, subscription } = await paying("Portal Co");
    stripe.change(subscription, { quantity: 7 });
    await report("customer.subscription.updated", customer);
    assert.equal((await of(id)).seats, 7);
    stripe.change(subscription, { price: "price_starter" });
    await report("customer.subscription.updated", customer);
    assert.deepEqual([(await of(id)).plan_code, (await of(id)).seats, (await of(id)).previous_plan_code], ["starter", 3, "growth"], "never more seats than the plan has");
    const known = await of(id);
    stripe.change(subscription, { price: "price_from_elsewhere", quantity: 2 });
    await report("customer.subscription.updated", customer);
    assert.deepEqual([(await of(id)).plan_code, (await of(id)).seats, (await of(id)).state], [known.plan_code, known.seats, "ACTIVE"], "a price no plan has changes no plan");
    assert.equal(await count("select count(*) from billing_events where applied_at is null"), 0, "and is not asked about for ever");
    // The plan is not offered any more; whoever has its price keeps getting it.
    stripe.change(subscription, { price: "price_growth", quantity: 6 });
    await admin.query("update billing_plans set active = false, is_default = false where code = 'growth'");
    try {
      await report("customer.subscription.updated", customer);
      assert.deepEqual([(await of(id)).plan_code, (await of(id)).seats], ["growth", 6]);
      failed(await checkout(await companyWithTrial("Unoffered Co")), 409, "PLAN_NOT_AVAILABLE");
    } finally {
      await admin.query("update billing_plans set active = true, is_default = true where code = 'growth'");
    }
  });

  await t.test("nobody buys a second subscription", async () => {
    const { id, customer } = await paying("Second Co");
    failed(await checkout(id), 409, "SUBSCRIPTION_EXISTS");
    const fresh = await company("Unreported Co");
    ok(await checkout(fresh));
    stripe.subscribe(await customerOf(fresh));
    // Paid, but the report has not come: asking again finds it.
    failed(await checkout(fresh), 409, "SUBSCRIPTION_EXISTS");
    assert.equal((await of(fresh)).state, "ACTIVE");
    assert.equal([...stripe.sessions.values()].filter((each) => each.customer === customer && each.status === "open").length, 0);
    assert.match(ok(await portal(id)).url, new RegExp(customer));
    assert.deepEqual(Object.fromEntries(new URLSearchParams(stripe.http.requests.at(-1).body)), { customer, return_url: `${origin}/w/${id}/settings/billing`, configuration: "bpc_folio" });
  });

  await t.test("invoices come from Stripe, newest first, without drafts", async () => {
    const { id, customer } = await paying("Invoice Co");
    assert.deepEqual(ok(await call("GET", `${B}/invoices`, { id, as: owner })), []);
    stripe.invoice(customer, { created: 1_700_000_000, total: 1200, currency: "eur", number: "A-1" });
    stripe.invoice(customer, { created: 1_800_000_000, total: -50, status: "void", number: "A-3", invoice_pdf: null });
    stripe.invoice(customer, { created: 1_750_000_000, status: "open", number: "A-2" });
    stripe.invoice(customer, { status: "draft", number: null });
    const invoices = ok(await call("GET", `${B}/invoices`, { id, as: owner }));
    assert.deepEqual(invoices.map((each) => [each.number, each.status, each.totalMinor, each.currency]), [["A-3", "VOID", -50, "USD"], ["A-2", "OPEN", 0, "USD"], ["A-1", "PAID", 1200, "EUR"]]);
    assert.deepEqual([invoices[0].pdfUrl, invoices[2].issuedAt], [null, "2023-11-14T22:13:20.000Z"]);
    for (let i = 0; i < 30; i += 1) stripe.invoice(customer);
    assert.equal(ok(await call("GET", `${B}/invoices`, { id, as: owner })).length, 24);
    stripe.http.fail.push({ when: /GET .*\/invoices/, status: 200, json: { data: [{ number: "X", created: 1, total: 1, currency: "usd", status: "paid", invoice_pdf: "javascript:alert(1)" }] } });
    failed(await call("GET", `${B}/invoices`, { id, as: owner }), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
  });

  await t.test("while Stripe is down, people are told and news waits", async () => {
    const { id, customer, subscription } = await paying("Down Co");
    const other = await company("Down Too Co");
    for (const answer of [{ code: "TIMEOUT" }, { code: "THROTTLED" }, { status: 500 }, { status: 429 }, { status: 401 }, { status: 400, json: { error: { code: "parameter_invalid" } } }]) {
      stripe.http.fail.push({ when: /customers/, ...answer });
      const res = await checkout(other);
      failed(res, 503, "PAYMENT_PROVIDER_UNAVAILABLE");
      assert.ok(!JSON.stringify(res.body).includes("sk_test"));
    }
    assert.equal(await customerOf(other), null);
    ok(await checkout(other));
    stripe.change(subscription, { quantity: 9 });
    stripe.http.fail.push({ when: /subscriptions/, status: 503 });
    await report("customer.subscription.updated", customer);
    assert.equal((await of(id)).seats, 4);
    await settle();
    assert.equal((await of(id)).seats, 9);
  });

  await t.test("a refusal for one workspace does not hold up the others", async () => {
    const pair = [await paying("First Of Two"), await paying("Second Of Two")].sort((a, b) => (a.id < b.id ? -1 : 1));
    for (const { customer, subscription } of pair) {
      stripe.change(subscription, { quantity: 8 });
      await deliver(stripe.event("customer.subscription.updated", customer));
    }
    stripe.http.fail.push({ when: new RegExp(`subscriptions.*${pair[0].customer}`), status: 400, json: { error: { code: "parameter_invalid" } } });
    await settle();
    assert.deepEqual([(await of(pair[0].id)).seats, (await of(pair[1].id)).seats], [4, 8]);
    await settle();
    assert.equal((await of(pair[0].id)).seats, 8);
  });

  await t.test("a lost report is found by the hourly check", async () => {
    const paid = await paying("Lost Payment Co");
    const gone = await paying("Lost End Co");
    const late = await paying("Lost Recovery Co");
    stripe.change(late.subscription, { status: "past_due" });
    await report("invoice.payment_failed", late.customer);
    stripe.change(paid.subscription, { current_period_end: seconds(30) });
    stripe.change(gone.subscription, { status: "canceled", ended_at: seconds(-1) });
    stripe.change(late.subscription, { status: "active" });
    await admin.query("update subscriptions set period_ends_at = now() - interval '2 hours' where workspace_id = any($1)", [[paid.id, gone.id]]);
    await payments.checkOverdue();
    const states = await Promise.all([paid, gone, late].map(({ id }) => of(id)));
    assert.deepEqual(states.map((each) => each.state), ["ACTIVE", "LOCKED", "ACTIVE"]);
    assert.ok(states[0].period_ends_at.getTime() > Date.now());
  });

  await t.test("a customer deleted at Stripe by hand has no subscription any more", async () => {
    const { id, customer } = await paying("Deleted Co");
    stripe.customers.get(customer).deleted = true;
    const body = JSON.stringify({ id: "evt_deleted", type: "customer.deleted", data: { object: { id: customer, object: "customer" } } });
    assert.equal((await deliver(stripe.event("", "", { body }))).status, 200);
    await settle();
    assert.equal(ok(await call("GET", B, { id, as: owner })).state, "LOCKED");
    // Paying again makes one new customer, also from two windows at once.
    for (const res of await Promise.all([checkout(id), checkout(id)])) ok(res);
    const again = await customerOf(id);
    assert.notEqual(again, customer);
    assert.equal([...stripe.customers.values()].filter((each) => each.workspaceId === id && !each.deleted).length, 1);
    stripe.subscribe(again);
    await report("checkout.session.completed", again);
    assert.equal((await of(id)).state, "ACTIVE");
    // An ID from Stripe's other mode is unknown there.
    await admin.query("update subscriptions set provider_customer_id = 'cus_othermode' where workspace_id = $1", [id]);
    ok(await checkout(id));
    assert.ok(stripe.customers.has(await customerOf(id)));
  });

  await t.test("reports about others are taken and change nothing, and no names are kept", async () => {
    const before = await count("select count(*) from inbound_deliveries");
    assert.equal((await deliver(stripe.event("product.created", undefined))).status, 200);
    assert.equal((await deliver(stripe.event("charge.dispute.created", "cus_000001"))).status, 200);
    assert.equal(await count("select count(*) from inbound_deliveries"), before, "not about a subscription or its money");
    const foreign = stripe.event("invoice.paid", "cus_somebodyelse");
    assert.equal((await deliver(foreign)).status, 200);
    const { rows } = await admin.query("select status, error_code, workspace_id from inbound_deliveries where external_id = $1", [foreign.eventId]);
    assert.deepEqual(rows, [{ status: "REJECTED", error_code: "CUSTOMER_NOT_FOUND", workspace_id: null }]);
    const { rows: kept } = await admin.query("select distinct convert_from(payload, 'UTF8') as body from inbound_deliveries where source = 'hook.billing'");
    for (const { body } of kept) assert.deepEqual(Object.keys(JSON.parse(body)), ["type"]);
    assert.equal((await fetch(`${base}/hooks/billing`)).status, 404, "nothing to read there");
  });

  await t.test("no workspace sees another's events", async () => {
    const [{ id: mine }, { id: theirs }] = [await paying("Mine Co"), await paying("Theirs Co")];
    assert.equal((await appRole.query("select * from billing_events")).rowCount, 0);
    await inside(mine, async (tx) => {
      const { rows } = await tx.execute("select distinct workspace_id from billing_events");
      assert.deepEqual(rows, [{ workspace_id: mine }]);
      await assert.rejects(tx.transaction((step) => step.execute(`insert into billing_events (provider_event_id, workspace_id, type) values ('evt_x', '${theirs}', 'invoice.paid')`)));
    });
  });

  await t.test("erasing a workspace ends its subscription at Stripe first, and goes on if that fails", async () => {
    const purger = app.get(Participants).find(ErasurePurgers, "billing.workspace");
    const { id, customer, subscription } = await paying("Erased Co");
    stripe.http.fail.push({ when: /DELETE/, status: 500 });
    await purger.prepare(id);
    assert.equal(subscription.status, "active");
    await purger.prepare(id);
    assert.equal(subscription.status, "canceled");
    assert.equal(stripe.customers.get(customer).deleted, true);
    await purger.prepare(id);
    const removed = [];
    while (removed.at(-1) !== 0) removed.push(await purger.purge(drizzle(admin), id, 1));
    assert.equal(await count("select (select count(*) from subscriptions where workspace_id = $1) + (select count(*) from billing_events where workspace_id = $1) as count", [id]), 0);
    const asked = stripe.http.requests.length;
    await purger.prepare(await company("Never Paid Co"));
    assert.equal(stripe.http.requests.length, asked, "nobody to remove");
    assert.equal((await deliver(stripe.event("customer.subscription.deleted", customer))).status, 200, "the last report finds no workspace");
  });

  await t.test("the worker asks Stripe by itself", async () => {
    process.env.WORKER_HEALTH_PORT = "0";
    const worker = await startWorker({ relayIntervalMs: 3_600_000, reconcileIntervalMs: 3_600_000 });
    try {
      const { tasks } = worker.get(Jobs);
      assert.deepEqual([tasks.get("billing.provider-news")?.everySeconds, tasks.get("billing.provider-check")?.everySeconds], [15, 3600]);
    } finally {
      await worker.close();
    }
  });

  await t.test("a server without billing, or without Stripe's keys, says so", async () => {
    const id = await company("Off Co");
    const event = stripe.event("invoice.paid", "cus_000001");
    const elsewhere = async (change, check) => {
      const saved = { ...process.env };
      change(process.env);
      const other = await createApp();
      try {
        await other.listen(await freePort(), "127.0.0.1");
        const url = await other.getUrl();
        const http = await client(url);
        const send = (method, template, body) => http(method, template, { path: template.replace("{workspaceId}", id), as: owner, body });
        await check(send);
        assert.equal((await fetch(`${url}/hooks/billing`, { method: "POST", headers: event.headers, body: event.raw })).status, 404);
      } finally {
        await other.close();
        Object.assign(process.env, saved);
      }
    };
    await elsewhere(
      (env) => { env.BILLING_ENABLED = "false"; },
      async (send) => {
        for (const [method, path, body] of [["GET", B], ["GET", `${B}/invoices`], ["GET", "/api/v1/billing/plans"], ["POST", `${B}/checkout`, { planCode: "growth", seats: 1 }], ["POST", `${B}/portal`, {}]]) failed(await send(method, path, body), 409, "BILLING_OFF");
      },
    );
    await elsewhere(
      (env) => { for (const name of Object.keys(settings)) delete env[name]; },
      async (send) => {
        assert.deepEqual(ok(await send("GET", "/api/v1/billing/plans")).map((plan) => plan.available), [false, false, false]);
        assert.equal(ok(await send("GET", B)).state, "TRIALING");
        failed(await send("POST", `${B}/checkout`, { planCode: "growth", seats: 1 }), 409, "PLAN_NOT_AVAILABLE");
      },
    );
  });

  async function companyWithTrial(name) {
    const id = await company(name);
    await subscribeTo(admin, id, "starter", "TRIALING", { trial: new Date(Date.now() + DAY) });
    return id;
  }
});

test("BR-BIL-001, BR-BIL-013 billing does not start without keys in production, or with a live key and samples", async (t) => {
  const start = (provider, plans) =>
    new Payments({ db: { select: () => ({ from: () => ({ innerJoin: () => ({ where: () => ({ orderBy: async () => plans }) }) }) }) } }, null, null, null, null, provider).onApplicationBootstrap();
  const saved = process.env.NODE_ENV;
  t.after(() => {
    process.env.NODE_ENV = saved;
    delete process.env.BILLING_ENABLED;
  });
  process.env.BILLING_ENABLED = "true";
  process.env.NODE_ENV = "production";
  await assert.rejects(start({ ready: false, live: false }, []), /STRIPE_SECRET_KEY/);
  await assert.rejects(start({ ready: true, live: true }, [{ code: "growth" }]), /samples/);
  await start({ ready: true, live: true }, []);
  await start({ ready: true, live: false }, [{ code: "growth" }]);
  process.env.NODE_ENV = "development";
  await start({ ready: false, live: false }, []);
  process.env.BILLING_ENABLED = "false";
  process.env.NODE_ENV = "production";
  await start({ ready: false, live: false }, []);
});
