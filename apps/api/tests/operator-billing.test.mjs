import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { invoiceEmail, invoiceValues } from "../dist/billing/notice-mail.js";
import { Payments } from "../dist/billing/payments.js";
import { BillingProvider } from "../dist/billing/provider.js";
import { smallestRefund } from "../dist/billing/public.js";
import { ErasurePurgers, EventConsumer, Participants, renderSystemEmail } from "../dist/platform/public.js";
import { STRIPE_KEY, STRIPE_WEBHOOK_SECRET, fakeStripe } from "./fake-stripe.mjs";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo, writeCoupon } from "./plan-rows.mjs";

const REASON = "Charged twice by mistake";
const seconds = (date) => Math.floor(new Date(date).getTime() / 1000);
const ago = (minutes) => seconds(Date.now() - minutes * 60_000);
/** The middle of a month in UTC, so many months back. */
const monthsAgo = (months) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - months, months === 0 ? new Date().getUTCDate() : 15, 0, 0, 1));

test("the smallest refund is 0.50 in every currency", () => {
  assert.deepEqual(["USD", "EUR", "JPY", "KWD"].map(smallestRefund), [50, 50, 1, 500]);
});

// TC-OPS-012: invoices, payments, refunds and retries against a fake of Stripe that can be slow, silent or late.
test("TC-OPS-012 billing and transactions", async (t) => {
  const settings = { STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET, BILLING_ENABLED: "true" };
  Object.assign(process.env, settings);
  t.after(() => {
    for (const name of Object.keys(settings)) delete process.env[name];
  });
  const stack = await startConsole(t, "folio_operator_billing_test", {
    beforeApp: ({ admin }) => sellPlan(admin, { code: "team", name: "Team", price: 2000, currency: "USD", entitlements: { seats: 9 }, isDefault: true }),
  });
  const { app, admin, appRole, count, operator, entries, user, workspace, redisCommand } = stack;
  const stripe = fakeStripe();
  app.get(BillingProvider).http = stripe.http;
  const payments = app.get(Payments);
  const consumer = app.get(EventConsumer);
  const site = await app.getUrl();
  const biller = await operator("Billing Admin", "Bea Billing");
  const second = await operator("Billing Admin", "Ben Billing");
  const viewer = await operator("Read-only Admin");
  const support = await operator("Support Admin");
  const olga = await user("Olga Owner");

  const good = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code) => {
    assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));
    return res.body.error.details;
  };
  let calls = 0;
  const send = async (who, method, template, { path = template, body } = {}) => {
    calls += 1;
    if (calls % 20 === 0) await redisCommand("FLUSHALL");
    return who.call(method, `billing/${template}`, { path: `billing/${path}`, body });
  };
  const list = async (what, query = "", who = viewer) => (await send(who, "GET", what, { path: `${what}${query}` })).body;
  const invoice = async (id, who = viewer) => good(await send(who, "GET", "invoices/{invoiceId}", { path: `invoices/${id}` }));
  const act = (what, id, who = biller) => send(who, "POST", `invoices/{invoiceId}/${what}`, { path: `invoices/${id}/${what}` });
  const refund = (paymentId, amountMinor, { who = biller, requestId = randomUUID(), reason = REASON } = {}) =>
    send(who, "POST", "payments/{paymentId}/refund", { path: `payments/${paymentId}/refund`, body: { requestId, amountMinor, reason } });
  const revenue = async (query = "") => good(await send(viewer, "GET", "revenue", { path: `revenue${query}` }));
  const inCurrency = ({ currencies }, currency) => currencies.find((one) => one.currency === currency);

  let sequence = 0;
  /** A business that pays, with its customer at Stripe. */
  const company = async (name) => {
    const { id } = await workspace(name, [{ user: olga, role: "OWNER" }]);
    sequence += 1;
    const customer = `cus_own${sequence}`;
    stripe.customers.set(customer, { id: customer });
    await subscribeTo(admin, id, "team", "ACTIVE", { period: new Date(Date.now() + 86_400_000) });
    await admin.query("update subscriptions set provider_customer_id = $2 where workspace_id = $1", [id, customer]);
    return { id, customer };
  };
  const read = (id) => payments.readMoney(id);
  /** One paid invoice, copied. */
  const paid = async (name, total = 2000, fields = {}) => {
    const business = await company(name);
    const bill = stripe.invoice(business.customer, { status: "open", total, ...fields });
    const charge = stripe.collect(bill);
    await read(business.id);
    const [payment] = (await list("payments", `?businessId=${business.id}`)).data;
    return { ...business, bill, charge, payment };
  };
  /** One open invoice whose first payment failed, copied. */
  const unpaid = async (name, fields = {}) => {
    const business = await company(name);
    const bill = stripe.invoice(business.customer, { status: "open", total: 2000, created: ago(60), next_payment_attempt: ago(-600), ...fields });
    stripe.collect(bill, { failure: "insufficient_funds", created: ago(50) });
    await read(business.id);
    const [open] = (await list("failed-payments", `?businessId=${business.id}`)).data;
    return { ...business, bill, open };
  };
  const quiet = async (route, when, work) => {
    stripe.state.silent = (asked) => (route.test(asked) ? when : null);
    try {
      return await work();
    } finally {
      stripe.state.silent = null;
      // Failures open the circuit of the real client; the fake has none, but its counters are shared.
      await redisCommand("FLUSHALL");
    }
  };
  const asked = (route) => stripe.http.requests.filter(({ method, url }) => route.test(`${method} ${url.pathname}`)).length;
  const deliver = async ({ raw, headers }) => assert.equal((await fetch(`${site}/hooks/billing`, { method: "POST", headers, body: raw })).status, 200);
  /** What the worker does between two rounds. */
  const settle = async () => {
    const { rows } = await admin.query("select id, workspace_id from outbox_events o where type = 'platform.inbound-received' and workspace_id is not null and not exists (select 1 from processed_events p where p.event_id = o.id)");
    for (const row of rows) await consumer.consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
    await payments.applyNews();
    await payments.readMoneyDue();
  };

  await t.test("AC-OPS-056 invoices and payments appear once each, however often and in whatever order Stripe reports them", async () => {
    const { id, customer } = await company("Harbor Studio");
    await read(id);
    const first = stripe.invoice(customer, { status: "open", total: 4000, number: "HS-0001", created: ago(300), subtotal: 5000, total_discount_amounts: [{ amount: 1000, discount: { id: "di_x", object: "discount", end: null, source: { type: "coupon", coupon: "made-in-stripe" } } }] });
    stripe.collect(first, { failure: "expired_card", created: ago(290) });
    stripe.collect(first, { created: ago(200) });
    const other = stripe.invoice(customer, { status: "open", total: 700, number: "HS-0002", created: ago(100) });
    stripe.invoice(customer, { status: "draft", number: null, total: 1 });
    stripe.invoice(customer, { status: "void", total: 900, number: "HS-0003", created: ago(90) });
    // The later report comes first, and one of them twice.
    const [late, early] = [stripe.event("invoice.paid", customer), stripe.event("charge.failed", customer)];
    for (const event of [late, early, late]) await deliver(event);
    await settle();
    await deliver(early);
    await settle();
    await read(id);
    const { data, total } = await list("invoices", `?businessId=${id}&sort=number`);
    assert.deepEqual([total, data.map(({ number, status, totalMinor, dueMinor, currency }) => [number, status, totalMinor, dueMinor, currency])], [3, [["HS-0001", "PAID", 4000, 0, "USD"], ["HS-0002", "OPEN", 700, 700, "USD"], ["HS-0003", "VOID", 900, 0, "USD"]]]);
    const attempts = (await list("payments", `?businessId=${id}`)).data;
    assert.deepEqual(attempts.map(({ status, amountMinor, invoiceNumber, cardBrand, cardLast4, failureCode }) => [status, amountMinor, invoiceNumber, cardBrand, cardLast4, failureCode]), [
      ["SUCCEEDED", 4000, "HS-0001", "visa", "4242", null],
      ["FAILED", 4000, "HS-0001", "visa", "4242", "expired_card"],
    ]);
    const shown = await invoice(data[0].id);
    assert.deepEqual([shown.subtotalMinor, shown.discountMinor, shown.couponCode, shown.lines.length, shown.payments.length, shown.ownerEmail], [5000, 1000, null, 1, 2, olga.email], "a discount given at Stripe is no coupon of Folio's");
    // It changes at Stripe and the copy follows, on the same row.
    Object.assign(other, { status: "uncollectible" });
    await deliver(stripe.event("invoice.marked_uncollectible", customer));
    await settle();
    assert.equal((await list("invoices", `?businessId=${id}&status=UNCOLLECTIBLE`)).data[0].id, data[1].id);
    assert.equal(await count("select count(*) from billing_invoices where workspace_id = $1", [id]), 3);
    // What the lists say names nothing of Stripe's.
    assert.doesNotMatch(JSON.stringify([data, attempts, shown]), /\b(in|ch|cus|re|pi|di)_\w+/);
  });

  await t.test("AC-OPS-056 an answer that is older than the last one changes nothing, and a list of several pages is read whole", async () => {
    const { id, customer } = await company("Many Invoices");
    for (let i = 0; i < 130; i += 1) stripe.collect(stripe.invoice(customer, { status: "open", total: 100 + i, created: ago(1000 - i) }), { created: ago(1000 - i) });
    await read(id);
    assert.deepEqual([(await list("invoices", `?businessId=${id}`)).total, (await list("payments", `?businessId=${id}`)).total], [130, 130]);
    const bill = stripe.invoice(customer, { status: "open", total: 5000 });
    // The first reading gets its answers before the payment and is applied after the second one.
    const provider = app.get(BillingProvider);
    const money = provider.money.bind(provider);
    let release;
    let answered = false;
    const held = new Promise((done) => {
      release = done;
    });
    provider.money = async (...args) => {
      const found = await money(...args);
      answered = true;
      await held;
      return found;
    };
    const slow = read(id);
    while (!answered) await new Promise((done) => setTimeout(done, 20));
    provider.money = money;
    stripe.collect(bill);
    assert.equal(await read(id), true);
    release();
    assert.equal(await slow, false);
    delete provider.money;
    assert.equal((await list("invoices", `?businessId=${id}&status=OPEN`)).total, 0);
  });

  await t.test("a business whose reading fails holds up neither its own subscription nor the others", async () => {
    const [broken, fine] = [await company("Broken Reading"), await company("Fine Reading")];
    for (const { customer } of [broken, fine]) stripe.invoice(customer, { total: 100 });
    stripe.http.fail.push({ when: new RegExp(`/invoices\\?customer=${broken.customer}`), status: 400, json: { error: { code: "strange" } } });
    await payments.readMoneyDue();
    assert.deepEqual([(await list("invoices", `?businessId=${broken.id}`)).total, (await list("invoices", `?businessId=${fine.id}`)).total], [0, 1]);
    await payments.readMoneyDue();
    assert.equal((await list("invoices", `?businessId=${broken.id}`)).total, 1, "the next round asks again");
    const requests = stripe.http.requests.length;
    await payments.readMoneyDue();
    assert.equal(stripe.http.requests.length, requests, "nothing new, nothing asked");
  });

  await t.test("search, filters, sorting and paging of the lists, and the files", async () => {
    const one = await paid("Quartz Bakery", 1234);
    assert.equal((await list("invoices", "?search=quartz")).total, 1);
    assert.equal((await list("payments", `?search=${one.bill.number}`)).data[0].id, one.payment.id);
    const today = new Date().toISOString().slice(0, 10);
    assert.equal((await list("payments", `?businessId=${one.id}&from=${today}&to=${today}`)).total, 1);
    assert.equal((await list("payments", `?businessId=${one.id}&to=2020-01-01`)).total, 0);
    const amounts = (await list("payments", "?sort=-amount&limit=5")).data.map(({ amountMinor }) => amountMinor);
    assert.deepEqual(amounts, [...amounts].sort((a, b) => b - a));
    for (const query of ["?status=NOPE", "?sort=ch", "?from=2026-02-30", "?from=2026-02-02&to=2026-02-01", "?businessId=x", "?page=0", "?other=1", `?search=${"x".repeat(101)}`]) refused(await send(viewer, "GET", "payments", { path: `payments${query}` }), 400, "INVALID_INPUT");
    good(await refund(one.payment.id, 100, { reason: "=1+1 is not a formula" }));
    for (const [what, action, text] of [["payments", "payment.export", "12.34"], ["invoices", "invoice.export", "Quartz Bakery"], ["refunds", "refund.export", "'=1+1"], ["failed-payments", "payment.export-failed", "Last failure"]]) {
      const res = await send(viewer, "GET", `${what}/export`, { path: `${what}/export${what === "failed-payments" ? "" : `?businessId=${one.id}`}` });
      assert.equal(res.status, 200);
      assert.ok(res.text.includes(text), res.text);
      assert.equal((await entries("action = $1", [action])).length, 1, action);
    }
  });

  await t.test("who may see and who may move money", async () => {
    const { payment, bill, id } = await paid("Access Co");
    const [{ id: invoiceId }] = (await list("invoices", `?businessId=${id}`)).data;
    for (const what of ["revenue", "payments", "invoices", "failed-payments", "refunds", "payments/export", "invoices/export", "failed-payments/export", "refunds/export"]) refused(await send(support, "GET", what), 403, "OPERATOR_FORBIDDEN");
    for (const what of ["", "/file"]) refused(await send(support, "GET", `invoices/{invoiceId}${what}`, { path: `invoices/${invoiceId}${what}` }), 403, "OPERATOR_FORBIDDEN");
    for (const who of [support, viewer]) {
      refused(await refund(payment.id, 100, { who }), 403, "OPERATOR_FORBIDDEN");
      for (const what of ["retry", "email"]) refused(await act(what, invoiceId, who), 403, "OPERATOR_FORBIDDEN");
    }
    const nowhere = randomUUID();
    refused(await send(viewer, "GET", "invoices/{invoiceId}", { path: `invoices/${nowhere}` }), 404, "NOT_FOUND");
    refused(await refund(nowhere, 100), 404, "NOT_FOUND");
    for (const what of ["retry", "email"]) refused(await act(what, nowhere), 404, "NOT_FOUND");
    assert.equal(good(await send(viewer, "GET", "invoices/{invoiceId}/file", { path: `invoices/${invoiceId}/file` })).url, bill.invoice_pdf);
    await quiet(/^GET \/invoices\//, "before", async () => refused(await send(viewer, "GET", "invoices/{invoiceId}/file", { path: `invoices/${invoiceId}/file` }), 503, "PAYMENT_PROVIDER_UNAVAILABLE"));
    // The CRM's role sees the copies of its own workspace only, and nothing without one.
    for (const table of ["billing_invoices", "billing_payments", "billing_refunds", "billing_disputes"]) assert.equal((await appRole.query(`select 1 from ${table}`)).rowCount, 0);
  });

  await t.test("AC-OPS-057 a refund is at least 0.50, at most what is left, of a succeeded payment and with a reason", async () => {
    const { payment, charge, id } = await paid("Refund Co", 2000);
    assert.deepEqual([payment.status, payment.refundableMinor], ["SUCCEEDED", 2000]);
    assert.ok(refused(await refund(payment.id, 49), 400, "INVALID_INPUT").amountMinor);
    for (const [amount, reason, field] of [[0, REASON, "amountMinor"], [1.5, REASON, "amountMinor"], [100, "too short", "reason"], [100, "x".repeat(301), "reason"]]) assert.ok(refused(await refund(payment.id, amount, { reason }), 400, "INVALID_INPUT")[field]);
    refused(await refund(payment.id, 2001), 409, "REFUND_TOO_LARGE");
    assert.equal(asked(/POST .*\/refunds$/) > 0 && stripe.refunds.filter((one) => one.charge === charge.id).length, 0, "Stripe heard of none of them");
    const half = good(await refund(payment.id, 1975, { reason: "x".repeat(300) }));
    assert.deepEqual([half.state, half.amountMinor, half.requestedBy, half.businessName], ["SUCCEEDED", 1975, "Bea Billing", "Refund Co"]);
    const [after] = (await list("payments", `?businessId=${id}`)).data;
    assert.deepEqual([after.status, after.refundedMinor, after.refundableMinor], ["PARTIALLY_REFUNDED", 1975, 0], "the last 0.25 are less than a refund can be");
    refused(await refund(payment.id, 50), 409, "REFUND_TOO_LARGE");
    // The copy that Stripe reports is the same refund, not a second one.
    await read(id);
    assert.equal((await list("refunds", `?businessId=${id}`)).total, 1);
    assert.equal((await admin.query("select state from subscriptions where workspace_id = $1", [id])).rows[0].state, "ACTIVE", "the subscription stays as it is");
    const log = await entries("action = 'payment.refund' and business_id = $1", [id]);
    assert.deepEqual(log.map(({ result }) => result), ["FAILURE", "FAILURE", "SUCCESS", "FAILURE"], "below the limits, above them, done, above them");
    assert.deepEqual([log[2].reason.length, log[2].details.amountMinor, log[2].operator_name], [300, 1975, "Bea Billing"]);
    const declined = await unpaid("Failed Refund Co");
    const [failed] = (await list("payments", `?businessId=${declined.id}`)).data;
    assert.equal(failed.refundableMinor, 0);
    refused(await refund(failed.id, 100), 409, "PAYMENT_NOT_REFUNDABLE");
  });

  await t.test("AC-OPS-057 two refunds at once never pass the payment", async () => {
    const { payment, charge, id } = await paid("Race Co", 2000);
    const answers = await Promise.all([biller, second, biller, second].map((who) => refund(payment.id, 1500, { who })));
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409, 409, 409], JSON.stringify(answers.map(({ body }) => body)));
    for (const { code } of answers.filter(({ status }) => status === 409)) assert.match(code, /^REFUND_(TOO_LARGE|IN_PROGRESS)$/);
    assert.equal(charge.amount_refunded, 1500);
    // The same request twice at once is one refund.
    const requestId = randomUUID();
    const twice = await Promise.all([refund(payment.id, 500, { requestId }), refund(payment.id, 500, { requestId })]);
    assert.deepEqual(twice.map(({ status }) => status), [200, 200]);
    assert.equal(charge.amount_refunded, 2000);
    assert.equal((await list("payments", `?businessId=${id}`)).data[0].status, "REFUNDED");
    refused(await refund(payment.id, 400, { requestId }), 400, "INVALID_INPUT");
    // What somebody gave back at Stripe is not known here yet, and Stripe has the last word.
    const outside = await paid("Outside Co", 1000);
    stripe.giveBack(outside.charge, 600);
    refused(await refund(outside.payment.id, 500), 409, "REFUND_REFUSED");
    await payments.readMoneyDue();
    const rows = (await list("refunds", `?businessId=${outside.id}&sort=amount`)).data;
    assert.deepEqual(rows.map(({ state, amountMinor, reason, requestedBy }) => [state, amountMinor, reason, requestedBy]), [["FAILED", 500, REASON, "Bea Billing"], ["SUCCEEDED", 600, null, null]]);
    good(await refund(outside.payment.id, 400));
    assert.equal(outside.charge.amount_refunded, 1000);
  });

  await t.test("AC-OPS-058 without an answer a refund is unknown, is never sent twice, and becomes known", async () => {
    const { payment, charge, id } = await paid("Silent Co", 2000);
    const requestId = randomUUID();
    const state = async () => (await list("refunds", `?businessId=${id}`)).data.map((one) => one.state);
    await quiet(/^POST \/refunds$/, "after", async () => {
      assert.equal(good(await refund(payment.id, 700, { requestId })).state, "UNKNOWN");
      assert.equal(good(await refund(payment.id, 700, { requestId })).state, "UNKNOWN", "pressing again asks the same");
    });
    assert.deepEqual([charge.amount_refunded, await state()], [700, ["UNKNOWN"]]);
    const [open] = (await list("payments", `?businessId=${id}`)).data;
    assert.deepEqual([open.refundOpen, open.refundedMinor, open.refundableMinor, open.status], [true, 700, 1300, "SUCCEEDED"], "taken from what is left, and not called refunded yet");
    refused(await refund(payment.id, 700), 409, "REFUND_IN_PROGRESS");
    // The job finds it at Stripe, without any news.
    const sent = asked(/POST .*\/refunds$/);
    await payments.readMoneyDue();
    assert.deepEqual([charge.amount_refunded, await state(), asked(/POST .*\/refunds$/)], [700, ["SUCCEEDED"], sent]);
    assert.equal(good(await refund(payment.id, 700, { requestId })).state, "SUCCEEDED", "the same request again tells the result");
    assert.equal(charge.amount_refunded, 700);
    assert.equal((await entries("action = 'payment.refund' and business_id = $1 and result = 'SUCCESS'", [id])).length, 1);
  });

  await t.test("AC-OPS-058 a refund that never reached Stripe is given up after ten minutes and frees its amount", async () => {
    const { payment, charge, id } = await paid("Lost Co", 2000);
    const requestId = randomUUID();
    await quiet(/^POST \/refunds$/, "before", async () => assert.equal(good(await refund(payment.id, 2000, { requestId })).state, "UNKNOWN"));
    await payments.readMoneyDue();
    const state = async () => (await list("refunds", `?businessId=${id}`)).data[0];
    assert.equal((await state()).state, "UNKNOWN", "it may still be on its way");
    await admin.query("update billing_refunds set occurred_at = now() - interval '11 minutes' where id = $1", [requestId]);
    // Too old to be sent again: the key may be forgotten at Stripe by then.
    const sent = asked(/POST .*\/refunds$/);
    assert.equal(good(await refund(payment.id, 2000, { requestId })).state, "UNKNOWN");
    assert.equal(asked(/POST .*\/refunds$/), sent);
    await payments.readMoneyDue();
    assert.deepEqual([(await state()).state, (await state()).failureCode, charge.amount_refunded], ["FAILED", "NOT_SENT", 0]);
    assert.equal(good(await refund(payment.id, 2000)).state, "SUCCEEDED");
    assert.equal(charge.amount_refunded, 2000);
  });

  await t.test("a refund that Stripe turns away unread changed nothing and says so", async () => {
    const { payment, charge, id } = await paid("Turned Away Co", 2000);
    for (const [name, plan] of Object.entries({ "too many requests": { status: 429, json: {} }, "no right to refund": { status: 403, json: {} }, "circuit open": { code: "CIRCUIT_OPEN" } })) {
      stripe.http.fail.push({ when: /POST .*\/refunds$/, ...plan });
      const res = await refund(payment.id, 100);
      assert.deepEqual([res.status, res.code], [503, "PAYMENT_PROVIDER_UNAVAILABLE"], name);
    }
    stripe.http.fail.push({ when: /POST .*\/refunds$/, status: 500, json: {} });
    assert.equal(good(await refund(payment.id, 100)).state, "UNKNOWN", "after a failure of Stripe's nobody knows");
    assert.deepEqual([charge.amount_refunded, (await list("refunds", `?businessId=${id}&state=FAILED`)).total], [0, 3]);
  });

  await t.test("a refund that the bank returns later counts no more", async () => {
    const { payment, charge, id, customer } = await paid("Returned Co", 2000);
    good(await refund(payment.id, 2000));
    Object.assign(stripe.refunds.at(-1), { status: "failed", failure_reason: "expired_or_canceled_card" });
    charge.amount_refunded = 0;
    await admin.query("update billing_refunds set state = 'PENDING' where workspace_id = $1", [id]);
    await deliver(stripe.event("refund.failed", customer));
    await settle();
    const [row] = (await list("refunds", `?businessId=${id}`)).data;
    assert.deepEqual([row.state, row.failureCode], ["FAILED", "expired_or_canceled_card"]);
    assert.equal((await list("payments", `?businessId=${id}`)).data[0].refundableMinor, 2000);
  });

  /** What Stripe reports about a dispute, and what the worker makes of it. */
  const report = async (type, dispute) => {
    await deliver(stripe.disputeEvent(`charge.dispute.${type}`, dispute));
    await settle();
  };
  const dollarsNow = async () => {
    const { collectedMinor, refundedMinor, disputedMinor, months } = inCurrency(await revenue(), "USD");
    return { disputedMinor, net: collectedMinor - refundedMinor - disputedMinor, year: months.reduce((sum, { netMinor }) => sum + netMinor, 0) };
  };

  await t.test("AC-OPS-057, AC-OPS-060 a disputed payment is no revenue and gives nothing back until the dispute is won", async () => {
    const { id, charge, payment, bill } = await paid("Dispute Co", 2000);
    const shown = async () => (await list("payments", `?businessId=${id}`)).data[0];
    const before = await dollarsNow();
    const dispute = stripe.dispute(charge);
    assert.equal(JSON.parse(stripe.disputeEvent("charge.dispute.created", dispute).raw).data.object.customer, undefined, "the report names no customer");
    await report("created", dispute);
    const open = await shown();
    assert.deepEqual([open.status, open.refundableMinor, open.refundedMinor], ["DISPUTED", 0, 0]);
    const during = await dollarsNow();
    assert.deepEqual([during.disputedMinor - before.disputedMinor, before.net - during.net, before.year - during.year], [2000, 2000, 2000]);
    const sent = asked(/POST .*\/refunds$/);
    refused(await refund(payment.id, 100), 409, "PAYMENT_DISPUTED");
    assert.equal(asked(/POST .*\/refunds$/), sent, "Stripe is not asked");
    const { disputes: [copy, ...more], status } = await invoice(payment.invoiceId);
    assert.deepEqual([copy.state, copy.amountMinor, copy.currency, copy.reason, copy.paymentId, copy.respondBy, more.length, status], ["OPEN", 2000, "USD", "fraudulent", payment.id, new Date(dispute.evidence_details.due_by * 1000).toISOString(), 0, "PAID"]);
    assert.doesNotMatch(JSON.stringify([copy, open]), /\b(du|ch|in|cus)_\w+/);
    assert.equal((await list("payments", `?businessId=${id}&status=DISPUTED`)).total, 1);
    assert.equal((await list("payments", `?businessId=${id}&status=SUCCEEDED`)).total, 0);
    assert.equal((await admin.query("select state from subscriptions where workspace_id = $1", [id])).rows[0].state, "ACTIVE", "the subscription stays as it is");

    await report("updated", stripe.judge(dispute, "under_review"));
    const waiting = (await invoice(payment.invoiceId)).disputes;
    assert.deepEqual(waiting.map(({ id: same, state, respondBy }) => [same, state, respondBy]), [[copy.id, "OPEN", null]], "answered, so nothing is awaited");
    await report("closed", stripe.judge(dispute, "lost"));
    assert.deepEqual([(await shown()).status, (await shown()).refundableMinor, await dollarsNow()], ["DISPUTE_LOST", 0, during]);
    refused(await refund(payment.id, 100), 409, "PAYMENT_DISPUTED");
    // The bank changes its mind.
    await report("funds_reinstated", stripe.judge(dispute, "won"));
    assert.deepEqual([(await shown()).status, (await shown()).refundableMinor, await dollarsNow()], ["SUCCEEDED", 2000, before]);
    assert.equal(good(await refund(payment.id, 500)).state, "SUCCEEDED");
    assert.equal(bill.status, "paid");
  });

  await t.test("a question from the bank takes nothing, and every other end of a dispute is known", async () => {
    const { id, charge, payment } = await paid("Inquiry Co", 2000);
    const before = await dollarsNow();
    const dispute = stripe.dispute(charge, { status: "warning_needs_response", reason: "general" });
    await report("created", dispute);
    const now = async () => [(await list("payments", `?businessId=${id}`)).data[0].status, (await invoice(payment.invoiceId)).disputes[0].state, (await dollarsNow()).disputedMinor - before.disputedMinor];
    assert.deepEqual(await now(), ["SUCCEEDED", "INQUIRY", 0]);
    assert.ok((await invoice(payment.invoiceId)).disputes[0].respondBy, "an answer is awaited");
    good(await refund(payment.id, 100));
    for (const [status, ...expected] of [
      ["warning_under_review", "PARTIALLY_REFUNDED", "INQUIRY", 0],
      ["warning_closed", "PARTIALLY_REFUNDED", "CLOSED", 0],
      ["prevented", "PARTIALLY_REFUNDED", "CLOSED", 0],
      ["a_status_of_tomorrow", "DISPUTED", "OPEN", 2000],
      ["prevented", "DISPUTE_LOST", "LOST", 2000],
    ]) {
      await report("updated", stripe.judge(dispute, status));
      assert.deepEqual(await now(), expected, status);
    }
  });

  await t.test("several disputes of one payment count each for itself, and one that took money is enough", async () => {
    const { id, charge, payment } = await paid("Twice Co", 2000);
    const before = await dollarsNow();
    const [one, two] = [stripe.dispute(charge, { amount: 700 }), stripe.dispute(charge, { amount: 900 })];
    await report("created", one);
    const status = async () => [(await list("payments", `?businessId=${id}`)).data[0].status, (await dollarsNow()).disputedMinor - before.disputedMinor];
    assert.deepEqual(await status(), ["DISPUTED", 1600]);
    await report("closed", stripe.judge(one, "lost"));
    assert.deepEqual(await status(), ["DISPUTED", 1600], "one is still open");
    await report("closed", stripe.judge(two, "won"));
    assert.deepEqual(await status(), ["DISPUTE_LOST", 700]);
    refused(await refund(payment.id, 100), 409, "PAYMENT_DISPUTED");
    assert.equal((await invoice(payment.invoiceId)).disputes.length, 2);
  });

  await t.test("a dispute that is not known here yet is refused by Stripe, and its news may come before the payment's", async () => {
    const { payment, charge, id } = await paid("Early Co", 2000);
    stripe.dispute(charge);
    refused(await refund(payment.id, 100), 409, "PAYMENT_DISPUTED");
    assert.equal(charge.amount_refunded, 0);
    await payments.readMoneyDue();
    assert.equal((await list("payments", `?businessId=${id}`)).data[0].status, "DISPUTED", "the refusal has the money read again");

    const business = await company("Late News Co");
    const late = stripe.collect(stripe.invoice(business.customer, { status: "open", total: 2000 }));
    const event = stripe.disputeEvent("charge.dispute.created", stripe.dispute(late));
    await deliver(event);
    assert.deepEqual((await admin.query("select status, workspace_id from inbound_deliveries where external_id = $1", [event.eventId])).rows, [{ status: "REJECTED", workspace_id: null }]);
    await deliver(stripe.event("invoice.paid", business.customer));
    await settle();
    assert.equal((await list("payments", `?businessId=${business.id}`)).data[0].status, "DISPUTED");
  });

  await t.test("AC-OPS-059 only an open invoice can be collected, and the result appears", async () => {
    const { open, bill, id } = await unpaid("Retry Co");
    assert.deepEqual([open.failureCode, open.attempts, open.dueMinor, open.status], ["insufficient_funds", 1, 2000, "OPEN"]);
    assert.ok(open.nextAttemptAt);
    stripe.state.decline = "expired_card";
    assert.deepEqual(good(await act("retry", open.id)), { result: "DECLINED", failureCode: "expired_card" });
    stripe.state.decline = null;
    const declined = await invoice(open.id);
    assert.deepEqual([declined.status, declined.attempts, declined.failureCode, declined.retryAskedAt, declined.payments.length], ["OPEN", 2, "expired_card", null, 2]);
    assert.deepEqual(good(await act("retry", open.id)), { result: "PAID", failureCode: null });
    const now = await invoice(open.id);
    assert.deepEqual([now.status, now.dueMinor, now.payments.length, bill.status], ["PAID", 0, 3, "paid"]);
    assert.equal((await list("failed-payments", `?businessId=${id}`)).total, 0);
    refused(await act("retry", open.id), 409, "INVOICE_NOT_OPEN");
    assert.deepEqual((await entries("action = 'invoice.retry' and business_id = $1", [id])).map(({ result }) => result), ["SUCCESS", "FAILURE", "SUCCESS", "FAILURE"]);
    const { id: voidId, customer } = await company("Void Co");
    stripe.invoice(customer, { status: "void", total: 500 });
    await read(voidId);
    refused(await act("retry", (await list("invoices", `?businessId=${voidId}`)).data[0].id), 409, "INVOICE_NOT_OPEN");
    // Paid at Stripe a moment ago, open here still: Stripe refuses, and the page shows what is true.
    const late = await unpaid("Late News Co");
    stripe.collect(late.bill);
    refused(await act("retry", late.open.id), 409, "INVOICE_NOT_OPEN");
    assert.equal((await invoice(late.open.id)).status, "PAID");
    const bare = await unpaid("No Card Co");
    stripe.state.decline = "no_card";
    refused(await act("retry", bare.open.id), 409, "RETRY_REFUSED");
    stripe.state.decline = null;
  });

  await t.test("AC-OPS-058 without an answer a retry is unknown, and trying again never charges twice", async () => {
    const { open, bill, id } = await unpaid("Silent Retry Co");
    const charged = () => stripe.charges.filter((one) => one.payment_intent === bill.intent && one.status === "succeeded").length;
    await quiet(/\/pay$/, "after", async () => assert.equal(good(await act("retry", open.id)).result, "UNKNOWN"));
    assert.ok((await invoice(open.id)).retryAskedAt);
    assert.deepEqual([good(await act("retry", open.id)).result, charged()], ["PAID", 1], "asking again brings the answer to the first one");
    assert.equal((await invoice(open.id)).retryAskedAt, null);
    // Two at once.
    const both = await unpaid("Double Retry Co");
    const answers = await Promise.all([act("retry", both.open.id), act("retry", both.open.id, second)]);
    assert.ok(answers.every(({ status, body }) => (status === 200 && body.data.result === "PAID") || body.error?.code === "INVOICE_NOT_OPEN"), JSON.stringify(answers.map(({ body }) => body)));
    assert.equal(stripe.charges.filter((one) => one.payment_intent === both.bill.intent && one.status === "succeeded").length, 1);
    // Settled by the job alone.
    const job = await unpaid("Job Retry Co");
    await quiet(/\/pay$/, "after", async () => good(await act("retry", job.open.id)));
    await payments.readMoneyDue();
    assert.deepEqual([(await invoice(job.open.id)).status, (await invoice(job.open.id)).retryAskedAt], ["PAID", null]);
    // Never arrived: given up after ten minutes, and nothing was charged.
    const lost = await unpaid("Lost Retry Co");
    await quiet(/\/pay$/, "before", async () => good(await act("retry", lost.open.id)));
    await payments.readMoneyDue();
    assert.ok((await invoice(lost.open.id)).retryAskedAt);
    await admin.query("update billing_invoices set retry_asked_at = now() - interval '11 minutes' where id = $1", [lost.open.id]);
    await payments.readMoneyDue();
    const given = await invoice(lost.open.id);
    assert.deepEqual([given.retryAskedAt, given.status, given.payments.length], [null, "OPEN", 1]);
    assert.equal((await entries("action = 'invoice.retry' and business_id = $1", [id])).length, 1);
  });

  await t.test("each Owner gets a copy by email, with the figures and no address of the file", async () => {
    const { id, payment } = await paid("Email Co", 2050);
    const before = await count("select count(*) from outbox_events where type = 'billing.invoice-copy-due'");
    assert.deepEqual(good(await act("email", payment.invoiceId)), { sent: 1 });
    assert.equal(await count("select count(*) from outbox_events where type = 'billing.invoice-copy-due'"), before + 1);
    assert.equal((await entries("action = 'invoice.email' and business_id = $1", [id])).length, 1);
    const message = renderSystemEmail(invoiceEmail, invoiceValues({ workspace: "Email Co", number: "E-1", issued: "1 May 2026", total: "$20.50", due: "$20.50", status: "OPEN", url: "https://app.test/w/1/settings/billing" }));
    assert.equal(message.subject, "Invoice E-1 for your Folio CRM workspace");
    assert.match(message.text, /\$20\.50, issued on 1 May 2026\. \$20\.50 is still to be paid\./);
    assert.doesNotMatch(message.html, /stripe/i);
  });

  await t.test("AC-OPS-060 net revenue is payments less refunds by calendar month, and currencies stay apart", async () => {
    const dollars = async (query) => inCurrency(await revenue(query), "EUR") ?? { collectedMinor: 0, refundedMinor: 0, failed: 0, failedMinor: 0, outstanding: 0, outstandingMinor: 0, months: [] };
    assert.equal((await dollars()).months.length, 0, "no euros yet");
    const { id, customer } = await company("Euro Co");
    const [last, first] = [monthsAgo(1), monthsAgo(3)];
    const bill = (created, total, currency = "eur") => stripe.invoice(customer, { status: "open", total, currency, created: seconds(created) });
    const old = stripe.collect(bill(first, 10_000), { created: seconds(first) });
    stripe.giveBack(old, 2500, {}, seconds(last));
    stripe.collect(bill(last, 6000), { created: seconds(last) });
    // A dispute counts on the day it began, not on the day of its payment. One that was won took nothing.
    const objected = stripe.collect(bill(first, 3000), { created: seconds(first) });
    stripe.dispute(objected, { status: "lost", created: seconds(last) });
    stripe.dispute(stripe.collect(bill(first, 800), { created: seconds(first) }), { status: "won", created: seconds(last) });
    stripe.collect(bill(last, 9_000, "jpy"), { created: seconds(last) });
    const due = bill(monthsAgo(0), 700);
    stripe.collect(due, { failure: "expired_card", created: seconds(monthsAgo(0)) });
    // The last second of a month in UTC belongs to it.
    const edge = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1) - 1000);
    stripe.collect(bill(edge, 111), { created: seconds(edge) });
    await read(id);
    const all = await revenue();
    const euro = inCurrency(all, "EUR");
    const month = (date) => euro.months.find((one) => one.month === date.toISOString().slice(0, 7));
    assert.equal(euro.months.length, 12);
    assert.deepEqual(month(first), { month: first.toISOString().slice(0, 7), collectedMinor: 13_911, refundedMinor: 0, disputedMinor: 0, netMinor: 13_911 });
    assert.deepEqual(month(last), { month: last.toISOString().slice(0, 7), collectedMinor: 6000, refundedMinor: 2500, disputedMinor: 3000, netMinor: 500 }, "a refund counts when it is made, not when the payment was");
    assert.deepEqual([euro.outstanding, euro.outstandingMinor], [1, 700]);
    assert.equal(inCurrency(all, "JPY").months.find((one) => one.month === last.toISOString().slice(0, 7)).netMinor, 9000);
    const day = last.toISOString().slice(0, 10);
    const inDay = inCurrency(await revenue(`?from=${day}&to=${day}`), "EUR");
    assert.deepEqual([inDay.collectedMinor, inDay.refundedMinor, inDay.disputedMinor, inDay.failed], [6000, 2500, 3000, 0]);
    const today = new Date().toISOString().slice(0, 10);
    const failed = inCurrency(await revenue(`?from=${today}&to=${today}`), "EUR");
    assert.deepEqual([failed.failed, failed.failedMinor, failed.collectedMinor], [1, 700, 0]);
    refused(await send(viewer, "GET", "revenue", { path: "revenue?from=2999-01-01" }), 400, "INVALID_INPUT");

    // An erased business takes its records along and leaves its sums.
    const purger = app.get(Participants).find(ErasurePurgers, "billing.workspace");
    const removed = [];
    while (removed.at(-1) !== 0) removed.push(await purger.purge(drizzle(admin), id, 2));
    assert.equal(await count("select (select count(*) from billing_invoices where workspace_id = $1) + (select count(*) from billing_payments where workspace_id = $1) + (select count(*) from billing_refunds where workspace_id = $1) + (select count(*) from billing_disputes where workspace_id = $1) as count", [id]), 0);
    const after = inCurrency(await revenue(), "EUR");
    assert.deepEqual(after.months, euro.months);
    assert.equal(after.outstanding, 0);
    assert.equal(await read(id), false, "an answer that comes after it brings nothing back");
  });

  await t.test("the money saved by a coupon counts paid invoices, by currency", async () => {
    const couponId = await writeCoupon(admin, { code: "SAVE20", percent: 20, duration: "FOREVER", plans: ["team"] });
    const ofFolio = `folio_${couponId.replaceAll("-", "")}_SAVE20_P20_FOREVER`;
    const { id, customer } = await company("Saver Co");
    const with20 = (fields) => stripe.invoice(customer, { subtotal: 2000, total: 1600, discount: { amount: 400, coupon: ofFolio }, ...fields });
    const [paidOne] = [with20({}), with20({}), with20({ status: "open" }), with20({ currency: "eur" })];
    await read(id);
    const saved = async () => good(await viewer.call("GET", "coupons/{couponId}", { path: `coupons/${couponId}` })).saved;
    assert.deepEqual(await saved(), [{ currency: "EUR", amountMinor: 400 }, { currency: "USD", amountMinor: 800 }]);
    const shown = await invoice((await list("invoices", `?search=${paidOne.number}`)).data[0].id);
    assert.deepEqual([shown.couponCode, shown.couponMinor, shown.discountMinor], ["SAVE20", 400, 400]);
    // Stripe forgets a discount that is over; what is known stays.
    for (const one of stripe.invoices.filter((each) => each.customer === customer)) one.total_discount_amounts = [];
    await read(id);
    assert.equal((await saved()).length, 2);
  });

  await t.test("the search finds an invoice by its number, for those who may see it", async () => {
    const { bill } = await paid("Search Co");
    const find = async (who) => good(await who.call("GET", "search", { path: `search?search=${bill.number.slice(0, -1)}` })).invoices;
    assert.ok((await find(viewer)).some(({ number, businessName }) => number === bill.number && businessName === "Search Co"));
    assert.equal(await find(support), undefined);
  });
});
