import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Payments } from "../dist/billing/payments.js";
import { BillingProvider } from "../dist/billing/provider.js";
import { Database, Entitlements, ErasurePurgers, Participants } from "../dist/platform/public.js";
import { STRIPE_KEY, STRIPE_WEBHOOK_SECRET, fakeStripe } from "./fake-stripe.mjs";
import { startConsole } from "./operator-stack.mjs";
import { addAddons, sellPlan, subscribeTo, writeCoupon } from "./plan-rows.mjs";

const REASON = "Agreed with the owner by phone";
const DAY = 86_400_000;
const inDays = (days) => new Date(Date.now() + days * DAY);
const near = (value, expected, message) => assert.ok(Math.abs(new Date(value) - expected) < 60_000, `${message ?? "time"}: ${value} is not ${expected.toISOString()}`);

// TC-OPS-013: subscriptions and their actions against a fake of Stripe that can be slow, silent or refuse.
test("TC-OPS-013 subscriptions and their actions", async (t) => {
  const settings = { STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET, BILLING_ENABLED: "true" };
  Object.assign(process.env, settings);
  t.after(() => {
    for (const name of Object.keys(settings)) delete process.env[name];
  });
  const stack = await startConsole(t, "folio_operator_subscriptions_test", {
    beforeApp: async ({ admin }) => {
      await sellPlan(admin, { code: "solo", name: "Solo", price: 1000, yearly: 10_000, currency: "USD", entitlements: { seats: 1 }, modules: ["contacts"] });
      await sellPlan(admin, { code: "team", name: "Team", price: 2000, yearly: 20_000, currency: "USD", entitlements: { seats: 9, api_keys: 5 }, modules: ["contacts", "api"], isDefault: true });
      await sellPlan(admin, { code: "scale", name: "Scale", price: 5000, yearly: 50_000, currency: "USD", entitlements: { seats: 20, api_keys: 20 }, modules: ["contacts", "api", "automation"] });
      await sellPlan(admin, { code: "euro", name: "Euro", price: 9000, currency: "EUR", entitlements: { seats: 20 } });
      await sellPlan(admin, { code: "draftless", name: "No price", price: 100, currency: "USD", entitlements: { seats: 2 } });
      await admin.query("update billing_plan_versions set monthly_price_id = 'price_' || plan_code || '_month', yearly_price_id = case when yearly_minor is not null then 'price_' || plan_code || '_year' end where plan_code <> 'draftless'");
      await addAddons(admin, "team", [{ name: "Extra keys", entitlement: "api_keys", amount: 5, monthly: 300, yearly: 3000 }, { name: "Extra seat", entitlement: "seats", amount: 1, monthly: 400 }]);
      // The helper numbers its prices per plan, and these are the same add-on under another plan.
      await admin.query("alter table billing_addons disable trigger billing_addons_keep");
      await admin.query(`insert into billing_addons (plan_version_id, position, name, entitlement, amount, monthly_minor, yearly_minor, monthly_price_id, yearly_price_id)
        select id, 0, 'More keys', 'api_keys', 5, 250, 2500, 'price_keys_month', 'price_keys_year' from billing_plan_versions where plan_code = 'scale'`);
      await admin.query("alter table billing_addons enable trigger billing_addons_keep");
    },
  });
  const { app, admin, appRole, count, operator, entries, user, workspace, redisCommand } = stack;
  const stripe = fakeStripe();
  for (const [plan, month] of [["solo", 1000], ["team", 2000], ["scale", 5000], ["euro", 9000], ["keys", 250]]) {
    stripe.prices.set(`price_${plan}_month`, { id: `price_${plan}_month`, unit_amount: month, interval: "month" });
    stripe.prices.set(`price_${plan}_year`, { id: `price_${plan}_year`, unit_amount: month * 10, interval: "year" });
  }
  for (const [id, unit_amount, interval] of [["price_addon_month_0", 300, "month"], ["price_addon_year_0", 3000, "year"], ["price_addon_month_1", 400, "month"]]) stripe.prices.set(id, { id, unit_amount, interval });
  app.get(BillingProvider).http = stripe.http;
  const payments = app.get(Payments);
  const inside = (workspaceId, work) => app.get(Database).run({ workspaceId }, work);
  const entitlements = app.get(Entitlements);
  const manager = await operator("Billing Admin", "Bea Billing");
  const second = await operator("Billing Admin", "Ben Billing");
  const viewer = await operator("Read-only Admin");
  const olga = await user("Olga Owner");
  const ned = await user("Ned Member");

  const good = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code) => {
    assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));
    return res.body.error;
  };
  let calls = 0;
  const send = async (who, method, template, { path = template, body } = {}) => {
    calls += 1;
    if (calls % 20 === 0) await redisCommand("FLUSHALL");
    return who.call(method, template, { path, body });
  };
  const get = async (id, who = viewer) => good(await send(who, "GET", "subscriptions/{businessId}", { path: `subscriptions/${id}` }));
  const list = async (query = "") => (await send(viewer, "GET", "subscriptions", { path: `subscriptions${query}` })).body;
  const summary = async () => good(await send(viewer, "GET", "subscriptions-summary"));
  const act = (what, id, body = {}, who = manager) => send(who, "POST", `subscriptions/{businessId}/${what}`, { path: `subscriptions/${id}/${what}`, body: { requestId: randomUUID(), ...body } });
  const preview = (id, planCode, interval = "MONTH", who = manager) => send(who, "POST", "subscriptions/{businessId}/plan-preview", { path: `subscriptions/${id}/plan-preview`, body: { planCode, interval } });
  /** What the dialog does: a preview, and then the change that was shown. */
  const change = async (id, planCode, interval = "MONTH", more = {}) => {
    const { version, prorationAt } = good(await preview(id, planCode, interval));
    return act("plan", id, { planCode, interval, version, prorationAt, reason: REASON, ...more });
  };
  const cancel = (id, when, more = {}) => act("cancel", id, { when, category: "CUSTOMER_REQUEST", reason: REASON, ...more });

  /** Requests that change something at Stripe. */
  const writes = () => stripe.http.requests.filter(({ method, url }) => method !== "GET" && !url.pathname.endsWith("create_preview")).length;
  const untouched = async (work) => {
    const before = writes();
    const answer = await work();
    assert.equal(writes(), before, "something was sent to Stripe");
    return answer;
  };
  const quiet = async (route, when, work) => {
    stripe.state.silent = (asked) => (route.test(asked) ? when : null);
    try {
      return await work();
    } finally {
      stripe.state.silent = null;
      await redisCommand("FLUSHALL");
    }
  };
  let sequence = 0;
  const business = async (name, members = [{ user: olga, role: "OWNER" }]) => (await workspace(name, members)).id;
  /** A business that pays for a plan, with its subscription at Stripe, read once. */
  const paying = async (name, plan = "team", { seats = 1, yearly = false, addons = [], members, fields = {} } = {}) => {
    const id = await business(name, members);
    sequence += 1;
    const customer = `cus_own${sequence}`;
    stripe.customers.set(customer, { id: customer });
    const interval = yearly ? "year" : "month";
    const there = stripe.born(customer, [{ price: `price_${plan}_${interval}`, quantity: seats }, ...addons.map((price) => ({ price, quantity: 1 }))], fields);
    await subscribeTo(admin, id, plan, "ACTIVE", { seats, yearly, period: new Date(there.items.data[0].current_period_end * 1000) });
    await admin.query("update subscriptions set provider_customer_id = $2, provider_subscription_id = $3 where workspace_id = $1", [id, customer, there.id]);
    await payments.ask(id);
    return { id, customer, there };
  };
  const trial = async (name, { days = 5, state = "TRIALING", plan = "team" } = {}) => {
    const id = await business(name);
    await subscribeTo(admin, id, plan, state, { seats: 9, trial: inDays(days) });
    if (state === "LOCKED") await admin.query("update subscriptions set ended_at = trial_ends_at, ended_as = 'EXPIRED' where workspace_id = $1", [id]);
    return id;
  };
  const locked = (id) => entitlements.isLocked(id);
  const kinds = ({ events }) => events.map(({ kind, state }) => (state === "DONE" ? kind : `${kind}:${state}`));
  const invoicesOf = (customer) => stripe.invoices.filter((each) => each.customer === customer);

  await t.test("AC-OPS-061 an upgrade applies now, and Stripe adds what the preview said", async () => {
    const { id, there } = await paying("Upgrade Co");
    const shown = good(await preview(id, "scale"));
    assert.deepEqual([shown.timing, shown.currentMinor, shown.totalMinor, shown.chargedMinor, shown.seats, shown.payable], ["NOW", 2000, 5000, 5000, 1, true]);
    assert.ok(shown.prorationMinor > 2990 && shown.prorationMinor <= 3000, `${shown.prorationMinor}`);
    const after = good(await act("plan", id, { planCode: "scale", interval: "MONTH", version: shown.version, prorationAt: shown.prorationAt, reason: REASON }));
    assert.deepEqual([after.planCode, after.mrrMinor, after.status, after.pending], ["scale", 5000, "ACTIVE", null]);
    const added = stripe.pending.filter((line) => line.subscription === there.id).reduce((sum, { amount }) => sum + amount, 0);
    assert.equal(added, shown.prorationMinor);
    assert.deepEqual([after.renewal.amountMinor, after.renewal.differenceMinor], [5000, added]);
    assert.equal(there.items.data.length, 1, "the plan took the place of the old one");
    assert.deepEqual([after.events[0].kind, after.events[0].from, after.events[0].to, after.events[0].prorationMinor, after.events[0].by], ["PLAN_CHANGED", "Team v1", "Scale v1", added, "Bea Billing"]);
    const [entry] = await entries("business_id = $1", [id]);
    assert.deepEqual([entry.action, entry.result, entry.reason], ["subscription.change-plan", "SUCCESS", REASON]);
    assert.doesNotMatch(JSON.stringify([shown, after, entry]), /\b(in|ch|cus|sub|si|price|pm)_\w+/, "no ID of Stripe's");
    // The next invoice has the difference, and then it is not counted again.
    const next = stripe.renew(there);
    assert.equal(next.total, 5000 + added);
    // Stripe counts whole seconds, and here the period is over within one.
    next.created += 1;
    next.status_transitions.finalized_at = next.created;
    await payments.readMoney(id);
    assert.equal((await get(id)).renewal.differenceMinor, 0);
  });

  await t.test("AC-OPS-061 a downgrade waits for the renewal, can be removed, and is made at the renewal", async () => {
    const { id, there } = await paying("Downgrade Co", "scale");
    const shown = good(await preview(id, "team"));
    assert.deepEqual([shown.timing, shown.prorationMinor, shown.prorationAt], ["RENEWAL", null, null]);
    near(shown.at, new Date(there.items.data[0].current_period_end * 1000));
    let after = good(await change(id, "team"));
    assert.deepEqual([after.planCode, after.mrrMinor, after.planned.planCode, after.planned.amountMinor, after.renewal.amountMinor], ["scale", 5000, "team", 2000, 2000]);
    assert.ok(after.actions.includes("REMOVE_CHANGE"));
    assert.equal(stripe.pending.filter((line) => line.subscription === there.id).length, 0);
    after = good(await act("remove-planned-change", id));
    assert.deepEqual([after.planned, there.schedule, after.renewal.amountMinor, kinds(after).slice(0, 2)], [null, null, 5000, ["CHANGE_REMOVED", "CHANGE_PLANNED"]]);
    refused(await untouched(() => act("remove-planned-change", id)), 409, "SUBSCRIPTION_STATE");

    // Another choice takes the place of the first one.
    good(await change(id, "solo"));
    assert.equal(good(await preview(id, "team")).replacesPlanned, true);
    after = good(await change(id, "team"));
    assert.equal(after.planned.planCode, "team");
    assert.equal([...stripe.schedules.values()].filter((each) => each.subscription === there.id && each.status === "active").length, 1);
    stripe.renew(there);
    await payments.ask(id);
    after = await get(id);
    assert.deepEqual([after.planCode, after.planned, after.mrrMinor, after.events[0].kind, after.events[0].by], ["team", null, 2000, "PLAN_CHANGED", null]);
    assert.equal(kinds(after).filter((kind) => kind === "CHANGE_REMOVED").length <= 2, true, JSON.stringify(kinds(after)));
    // The schedule that has nothing left to do is taken off, so that the next change is possible.
    await payments.ask(id);
    assert.equal(there.schedule, null);
    assert.equal(good(await change(id, "scale")).planCode, "scale");
  });

  await t.test("another interval waits for the renewal, and a change made at Stripe is seen here", async () => {
    const { id, there } = await paying("Yearly Co");
    assert.equal(good(await preview(id, "team", "YEAR")).timing, "RENEWAL");
    let after = good(await change(id, "scale", "YEAR"));
    assert.deepEqual([after.planned.interval, after.planned.amountMinor, after.interval], ["YEAR", 50_000, "MONTH"]);
    stripe.schedules.get(there.schedule).status = "released";
    there.schedule = null;
    await payments.ask(id);
    after = await get(id);
    assert.deepEqual([after.planned, after.events[0].kind, after.events[0].by], [null, "CHANGE_REMOVED", null]);
    stripe.change(there, { price: "price_scale_month" });
    await payments.ask(id);
    after = await get(id);
    assert.deepEqual([after.planCode, after.events[0].kind, after.events[0].to], ["scale", "PLAN_CHANGED", "Scale v1"]);
  });

  await t.test("AC-OPS-062 a plan below current use names each limit and module, and nothing is deleted", async () => {
    const { id, there } = await paying("Busy Co", "team", { seats: 3, members: [{ user: olga, role: "OWNER" }, { user: ned, role: "REP" }] });
    const shown = good(await preview(id, "solo"));
    assert.deepEqual([shown.timing, shown.seats, shown.modulesLost], ["RENEWAL", 1, ["api"]]);
    assert.deepEqual(shown.exceeded.filter(({ key }) => key === "seats"), [{ key: "seats", used: 2, limit: 1 }]);
    good(await change(id, "solo"));
    stripe.renew(there);
    await payments.ask(id);
    const after = await get(id);
    assert.deepEqual([after.planCode, after.seats], ["solo", 1]);
    assert.equal(await count("select count(*) from workspace_memberships where workspace_id = $1 and status = 'ACTIVE'", [id]), 2);
    assert.equal(await locked(id), false);
  });

  await t.test("add-ons go along where the new plan has the same ones, and the others are named", async () => {
    const { id, there } = await paying("Add-on Co", "team", { addons: ["price_addon_month_0", "price_addon_month_1"] });
    assert.equal((await get(id)).mrrMinor, 2700);
    const shown = good(await preview(id, "scale"));
    assert.deepEqual([shown.addonsKept, shown.addonsLost, shown.currentMinor, shown.totalMinor], [["More keys"], ["Extra seat"], 2700, 5250]);
    const after = good(await change(id, "scale"));
    assert.deepEqual([after.addons.map(({ name }) => name), after.mrrMinor], [["More keys"], 5250]);
    assert.deepEqual(there.items.data.map(({ price }) => price.id).sort(), ["price_keys_month", "price_scale_month"]);
    // Back, at the renewal.
    const back = good(await change(id, "team"));
    assert.equal(back.planned.amountMinor, 2300);
    stripe.renew(there);
    await payments.ask(id);
    const then = await get(id);
    assert.deepEqual([then.planCode, then.addons.map(({ name }) => name), then.mrrMinor], ["team", ["Extra keys"], 2300]);
  });

  await t.test("a coupon that runs stays on a change and lowers the renewal", async () => {
    const coupon = await writeCoupon(admin, { code: "HALF", percent: 50, duration: "FOREVER", plans: ["team"] });
    const { id, there } = await paying("Coupon Co", "team", { fields: { discounts: [{ id: "di_half", object: "discount", end: null, source: { type: "coupon", coupon: `folio_${coupon.replaceAll("-", "")}_test` } }], metadata: { coupon_id: coupon } } });
    const before = await get(id);
    assert.equal(before.coupon?.code, "HALF", JSON.stringify(before));
    assert.deepEqual([before.renewal.amountMinor, before.renewal.discountMinor, before.mrrMinor], [2000, 1000, 1000]);
    const shown = good(await preview(id, "solo"));
    assert.deepEqual([shown.totalMinor, shown.chargedMinor], [1000, 500]);
    good(await change(id, "solo"));
    assert.deepEqual(stripe.schedules.get(there.schedule).phases.map(({ discounts }) => discounts.map(({ discount }) => discount)), [["di_half"], ["di_half"]], "it goes on in both parts");
  });

  await t.test("AC-OPS-063 a trial gets 3, 7 or 14 days once for each request, and an expired one opens again", async () => {
    const id = await trial("Trial Co", { days: 2 });
    const requestId = randomUUID();
    const [one, two] = await Promise.all([1, 2].map(() => act("trial", id, { requestId, days: 7, reason: REASON })));
    near(good(one).nextAt, inDays(9));
    near(good(two).nextAt, inDays(9), "the same request again");
    near(good(await act("trial", id, { days: 3, reason: REASON })).nextAt, inDays(12));
    for (const days of [0, 1, 8, "7", null]) assert.ok(refused(await act("trial", id, { days, reason: REASON }), 400, "INVALID_INPUT").details.days, `${days}`);

    const over = await trial("Expired Co", { days: -10, state: "LOCKED" });
    // One whose time is over, and the job has not come round yet.
    const late = await trial("Late Co", { days: -1 });
    for (const each of [over, late]) {
      assert.deepEqual([await locked(each), (await get(each)).status, (await get(each)).readOnly], [true, "EXPIRED", true]);
      const after = good(await act("trial", each, { days: 14, reason: REASON }));
      near(after.nextAt, inDays(14), "from now, not from when it ended");
      assert.deepEqual([after.status, after.readOnly, after.events[0].kind, after.events[0].days, after.events[0].reason, await locked(each)], ["TRIALING", false, "TRIAL_REOPENED", 14, REASON, false]);
    }
    const { id: paid } = await paying("No Trial Co");
    refused(await untouched(() => act("trial", paid, { days: 7, reason: REASON })), 409, "SUBSCRIPTION_STATE");
  });

  await t.test("a trial changes its plan at once and without money, and can be canceled", async () => {
    const id = await trial("Trial Plan Co");
    const shown = good(await untouched(() => preview(id, "scale")));
    assert.deepEqual([shown.timing, shown.prorationMinor, shown.seats], ["NOW", null, 20]);
    let after = good(await untouched(() => change(id, "scale", "YEAR")));
    assert.deepEqual([after.planCode, after.interval, after.status, after.seats, after.mrrMinor], ["scale", "YEAR", "TRIALING", 20, 0]);
    refused(await cancel(id, "PERIOD_END"), 409, "SUBSCRIPTION_STATE");
    after = good(await untouched(() => cancel(id, "NOW", { category: "OTHER_PRODUCT" })));
    assert.deepEqual([after.status, after.readOnly, after.events[0].category, after.actions], ["CANCELED", true, "OTHER_PRODUCT", ["CHANGE_PLAN"]]);
    refused(await act("trial", id, { days: 7, reason: REASON }), 409, "SUBSCRIPTION_STATE");
  });

  await t.test("AC-OPS-064 a paused subscription charges nothing and is read-only, and a new period starts when it resumes", async () => {
    const { id, there, customer } = await paying("Pause Co", "scale");
    good(await change(id, "team"));
    let after = good(await act("pause", id, { reason: REASON }));
    assert.deepEqual([after.status, after.readOnly, after.mrrMinor, after.renewal, after.nextKind, after.planned, after.actions], ["PAUSED", true, 0, null, "PAUSED", null, ["RESUME", "CHANGE_PLAN", "CANCEL_NOW"]]);
    assert.deepEqual([there.status, there.schedule, await locked(id), invoicesOf(customer).length], ["paused", null, true, 0]);
    refused(await untouched(() => act("pause", id, { reason: REASON })), 409, "SUBSCRIPTION_STATE");
    refused(await untouched(() => cancel(id, "PERIOD_END")), 409, "SUBSCRIPTION_STATE");
    // The plan can be changed meanwhile, without a difference.
    const shown = good(await preview(id, "team"));
    assert.deepEqual([shown.timing, shown.prorationMinor], ["NOW", null]);
    after = good(await change(id, "team"));
    assert.deepEqual([after.planCode, after.status, stripe.pending.filter((line) => line.subscription === there.id).length], ["team", "PAUSED", 0]);

    // Within the paid period nothing is collected, so a bad card does not matter yet.
    stripe.state.decline = "insufficient_funds";
    const collected = invoicesOf(customer).length;
    assert.equal(good(await act("resume", id, { reason: REASON })).status, "ACTIVE");
    assert.equal(invoicesOf(customer).length, collected);
    assert.equal(good(await act("pause", id, { reason: REASON })).status, "PAUSED");
    stripe.pending.length = 0;

    // After it, the new period has to be paid first.
    there.paid_until = Math.floor(Date.now() / 1000) - 86_400;
    refused(await act("resume", id, { reason: REASON }), 409, "PAYMENT_DECLINED");
    stripe.state.decline = null;
    await payments.readMoney(id);
    after = await get(id);
    assert.deepEqual([after.status, await locked(id), after.events[0].kind, after.events[0].state, after.unpaid?.amountMinor], ["PAUSED", true, "RESUMED", "FAILED", 2000]);
    after = good(await act("resume", id, { reason: REASON }));
    assert.deepEqual([after.status, after.readOnly, after.mrrMinor, await locked(id)], ["ACTIVE", false, 2000, false]);
    near(after.nextAt, inDays(30), "a new period from today");
    assert.deepEqual(kinds(after).filter((kind) => kind === "PAUSED" || kind === "RESUMED"), ["RESUMED", "PAUSED", "RESUMED", "PAUSED"]);
    refused(await untouched(() => act("resume", id, { reason: REASON })), 409, "SUBSCRIPTION_STATE");
  });

  await t.test("AC-OPS-065 a cancellation at the period's end leaves access and can be undone", async () => {
    const { id, there } = await paying("Ending Co");
    good(await change(id, "solo"));
    let after = good(await cancel(id, "PERIOD_END", { category: "NON_PAYMENT" }));
    assert.deepEqual([after.status, after.ending, after.readOnly, after.nextKind, after.planned, after.actions, await locked(id)], ["ACTIVE", true, false, "ENDS", null, ["KEEP", "CANCEL_NOW"], false]);
    assert.equal(there.cancel_at_period_end, true);
    assert.equal(after.events.find(({ kind }) => kind === "CANCEL_PLANNED").category, "NON_PAYMENT");
    for (const work of [() => cancel(id, "PERIOD_END"), () => act("pause", id, { reason: REASON }), () => preview(id, "scale")]) refused(await untouched(work), 409, "SUBSCRIPTION_STATE");
    after = good(await act("keep", id));
    assert.deepEqual([after.ending, there.cancel_at_period_end, after.events[0].kind], [false, false, "CANCEL_REMOVED"]);
    refused(await untouched(() => act("keep", id)), 409, "SUBSCRIPTION_STATE");
    // One that the customer set to a date in Stripe's portal is taken back as well.
    there.cancel_at = there.items.data[0].current_period_end;
    await payments.ask(id);
    assert.equal((await get(id)).ending, true);
    assert.equal(good(await act("keep", id)).ending, false);
    assert.equal(there.cancel_at, null);
  });

  await t.test("AC-OPS-065 an immediate cancellation makes the business read-only now, without a refund", async () => {
    const { id, there, customer } = await paying("Gone Now Co");
    stripe.collect(stripe.invoice(customer, { status: "open", total: 2000 }));
    good(await change(id, "solo"));
    const after = good(await cancel(id, "NOW"));
    assert.deepEqual([after.status, after.readOnly, after.mrrMinor, after.planned, after.actions, await locked(id)], ["CANCELED", true, 0, null, ["CHANGE_PLAN"], true]);
    near(after.nextAt, new Date());
    assert.deepEqual([there.status, stripe.refunds.length], ["canceled", 0]);
    assert.equal(kinds(after).filter((kind) => kind === "CANCELED").length, 1);
    refused(await untouched(() => cancel(id, "NOW")), 409, "SUBSCRIPTION_STATE");
  });

  await t.test("an ended subscription starts again with the saved card, and never without one", async () => {
    const { id, customer, there } = await paying("Back Co");
    good(await cancel(id, "NOW"));
    let shown = good(await preview(id, "scale"));
    assert.deepEqual([shown.timing, shown.payable, shown.totalMinor], ["START", true, 5000]);
    stripe.state.decline = "expired_card";
    refused(await change(id, "scale"), 409, "PAYMENT_DECLINED");
    stripe.state.decline = null;
    let after = await get(id);
    assert.deepEqual([after.status, after.events[0].state, after.events[0].failureCode], ["CANCELED", "FAILED", "expired_card"]);
    after = good(await change(id, "scale"));
    assert.deepEqual([after.status, after.planCode, after.readOnly, after.events[0].kind, await locked(id)], ["ACTIVE", "scale", false, "STARTED", false]);
    assert.deepEqual([invoicesOf(customer).map(({ status, total }) => [status, total]), there.status], [[["paid", 5000]], "canceled"]);
    assert.equal(kinds(after).filter((kind) => kind === "STARTED").length, 1);

    const { id: bare, there: old } = await paying("No Card Co");
    old.default_payment_method = null;
    good(await cancel(bare, "NOW"));
    shown = good(await preview(bare, "team"));
    assert.equal(shown.payable, false);
    refused(await untouched(() => change(bare, "team")), 409, "NO_PAYMENT_METHOD");
    const never = await trial("Never Paid Co", { days: -2, state: "LOCKED" });
    assert.equal(good(await preview(never, "team")).payable, false);
    refused(await untouched(() => change(never, "team")), 409, "NO_PAYMENT_METHOD");
    assert.equal((await get(never)).events[0].state, "FAILED");
  });

  await t.test("AC-OPS-066 what a state does not allow is 409, and Stripe hears nothing", async () => {
    const overdue = await paying("Overdue Co", "scale", { fields: { status: "past_due" } });
    let shown = await get(overdue.id);
    assert.deepEqual([shown.status, shown.nextKind, shown.readOnly, shown.actions], ["PAST_DUE", "READ_ONLY", false, ["CHANGE_PLAN", "CANCEL_NOW"]]);
    await admin.query("update subscriptions set state = 'LOCKED', grace_ends_at = null where workspace_id = $1", [overdue.id]);
    shown = await get(overdue.id);
    assert.deepEqual([shown.status, shown.readOnly, shown.mrrMinor, shown.nextKind], ["PAST_DUE", true, 0, null], "unpaid, and Stripe still has it");
    const canceled = await trial("Canceled Co");
    good(await cancel(canceled, "NOW"));
    const states = { active: (await paying("Active Co")).id, overdue: overdue.id, trial: await trial("Trying Co"), expired: await trial("Over Co", { days: -3, state: "LOCKED" }), canceled };
    const actions = {
      REMOVE_CHANGE: (id) => act("remove-planned-change", id), EXTEND_TRIAL: (id) => act("trial", id, { days: 3, reason: REASON }), PAUSE: (id) => act("pause", id, { reason: REASON }), RESUME: (id) => act("resume", id, { reason: REASON }),
      CANCEL_AT_END: (id) => cancel(id, "PERIOD_END"), CANCEL_NOW: (id) => cancel(id, "NOW"), KEEP: (id) => act("keep", id),
    };
    for (const [state, id] of Object.entries(states)) {
      const { actions: allowed, version } = { ...(await get(id)) };
      assert.equal(version, undefined);
      for (const [name, work] of Object.entries(actions)) {
        if (allowed.includes(name)) continue;
        const before = await count("select count(*) from subscription_events where workspace_id = $1", [id]);
        refused(await untouched(() => work(id)), 409, "SUBSCRIPTION_STATE");
        assert.equal(await count("select count(*) from subscription_events where workspace_id = $1", [id]), before, `${name} while ${state}`);
      }
    }
    const [failed] = await entries("business_id = $1 and action = 'subscription.pause'", [states.trial]);
    assert.equal(failed.result, "FAILURE", "the log has the attempt");
    // Nothing is sent for a business that is being erased.
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '1 day' where id = $1", [states.active]);
    assert.deepEqual((await get(states.active)).actions, []);
    refused(await untouched(() => act("pause", states.active, { reason: REASON })), 409, "SUBSCRIPTION_STATE");
  });

  await t.test("plans that cannot be taken, and a subscription that changed since the preview", async () => {
    const { id, there } = await paying("Choosy Co");
    refused(await preview(id, "team"), 409, "PLAN_UNCHANGED");
    for (const plan of ["euro", "draftless", "nothing"]) refused(await preview(id, plan), 409, "PLAN_NOT_AVAILABLE");
    refused(await preview(id, "euro", "YEAR"), 409, "PLAN_NOT_AVAILABLE");
    const { version, prorationAt } = good(await preview(id, "scale"));
    const body = { planCode: "scale", interval: "MONTH", reason: REASON };
    refused(await untouched(() => act("plan", id, { ...body, version: version + 1, prorationAt })), 409, "VERSION_CONFLICT");
    refused(await untouched(() => act("plan", id, { ...body, version, prorationAt: new Date(Date.now() - 2 * 3_600_000).toISOString() })), 409, "VERSION_CONFLICT");
    // It is another one at Stripe by now, and the page does not know it yet.
    stripe.change(there, { price: "price_scale_month" });
    refused(await untouched(() => act("plan", id, { ...body, planCode: "solo", version, prorationAt: null })), 409, "VERSION_CONFLICT");
    assert.equal((await get(id)).planCode, "scale", "and now it does");
  });

  await t.test("wrong input is 400 and names the field", async () => {
    const { id } = await paying("Input Co");
    const full = { planCode: "scale", interval: "MONTH", version: 1, prorationAt: null, reason: REASON };
    const cases = [
      ["pause", { reason: "too short" }, "reason"], ["pause", { reason: "x".repeat(501) }, "reason"], ["pause", {}, "reason"], ["pause", { reason: REASON, requestId: "1" }, "requestId"], ["resume", { reason: "   short   " }, "reason"],
      ["trial", { days: 7 }, "reason"], ["cancel", { when: "LATER", category: "OTHER", reason: REASON }, "when"], ["cancel", { when: "NOW", reason: REASON }, "category"], ["cancel", { when: "NOW", category: "OTHER" }, "reason"],
      ["plan", { ...full, interval: "WEEK" }, "interval"], ["plan", { ...full, planCode: "Not a code" }, "planCode"], ["plan", { ...full, version: 0 }, "version"], ["plan", { ...full, prorationAt: "yesterday" }, "prorationAt"], ["plan", { ...full, reason: "" }, "reason"],
      ["keep", { requestId: undefined }, "requestId"],
    ];
    await untouched(async () => {
      for (const [what, body, field] of cases) assert.ok(refused(await act(what, id, body), 400, "INVALID_INPUT").details[field], `${what} ${field}`);
      refused(await act("keep", id, { more: 1 }), 400, "INVALID_INPUT");
    });
    refused(await send(viewer, "GET", "subscriptions/{businessId}", { path: `subscriptions/${randomUUID()}` }), 404, "NOT_FOUND");
    refused(await act("pause", randomUUID(), { reason: REASON }), 404, "NOT_FOUND");
    for (const query of ["?status=LOCKED", "?sort=price", "?from=2026-02-30", "?from=2026-03-02&to=2026-03-01", "?page=0", "?more=1"]) assert.equal((await send(viewer, "GET", "subscriptions", { path: `subscriptions${query}` })).status, 400, query);
  });

  await t.test("only those who manage subscriptions can change one", async () => {
    const { id } = await paying("Rights Co");
    const support = await operator("Support Admin");
    await untouched(async () => {
      for (const who of [viewer, support]) {
        for (const [what, body] of [["pause", { reason: REASON }], ["resume", { reason: REASON }], ["trial", { days: 3, reason: REASON }], ["cancel", { when: "NOW", category: "OTHER", reason: REASON }], ["keep", {}], ["remove-planned-change", {}]]) refused(await act(what, id, body, who), 403, "OPERATOR_FORBIDDEN");
        refused(await preview(id, "scale", "MONTH", who), 403, "OPERATOR_FORBIDDEN");
      }
    });
    const stranger = await stack.browser();
    assert.equal((await stranger.call("GET", "subscriptions")).status, 401);
    // The tables themselves: no other business's history, and none that can be rewritten.
    assert.equal((await appRole.query("select * from subscription_events")).rowCount, 0);
    await inside(id, async (tx) => {
      await assert.rejects(tx.execute("delete from subscription_events"));
    });
    await inside(id, async (tx) => {
      await assert.rejects(tx.execute("update subscription_events set reason = 'Something else entirely'"));
    });
  });

  await t.test("two operators at once: one change is made, and the other is told", async () => {
    const { id, customer } = await paying("Race Co");
    const before = writes();
    const answers = await Promise.all([act("pause", id, { reason: REASON }), act("pause", id, { reason: REASON }, second), cancel(id, "NOW")]);
    assert.equal(answers.filter(({ status }) => status === 200).length >= 1, true);
    for (const { status, code } of answers) assert.ok(status === 200 || ["SUBSCRIPTION_BUSY", "SUBSCRIPTION_STATE", "VERSION_CONFLICT"].includes(code), `${status} ${code}`);
    assert.ok(writes() - before <= 2);
    const [there] = [...stripe.subscriptions.values()].filter((each) => each.customer === customer);
    assert.equal({ paused: "PAUSED", canceled: "CANCELED" }[there.status], (await get(id)).status);
    assert.equal(await count("select count(*) from subscription_events where workspace_id = $1 and state = 'SENDING'", [id]), 0);
  });

  await t.test("the same request again is carried out once, and its ID serves nothing else", async () => {
    const { id, customer } = await paying("Twice Co");
    good(await cancel(id, "NOW"));
    const { version, prorationAt } = good(await preview(id, "scale"));
    const body = { requestId: randomUUID(), planCode: "scale", interval: "MONTH", version, prorationAt, reason: REASON };
    const [one, two] = await Promise.all([act("plan", id, body), act("plan", id, body)]);
    assert.deepEqual([one.status, two.status], [200, 200]);
    good(await act("plan", id, body));
    assert.equal(invoicesOf(customer).length, 1, "charged once");
    assert.equal((await entries("business_id = $1 and action = 'subscription.change-plan' and result = 'SUCCESS'", [id])).length, 1);
    refused(await act("pause", id, { requestId: body.requestId, reason: REASON }), 400, "INVALID_INPUT");
    const { id: other } = await paying("Other Co");
    refused(await untouched(() => act("pause", other, { requestId: body.requestId, reason: REASON })), 400, "INVALID_INPUT");
  });

  await t.test("without an answer the result is unknown, is not sent again, and becomes known", async () => {
    const { id, customer } = await paying("Silent Co");
    const requestId = randomUUID();
    let after = good(await quiet(/POST .*\/pause/, "after", async () => {
      // Reading it back fails as well, so nothing is known.
      const { silent } = stripe.state;
      let paused = false;
      stripe.state.silent = (asked) => {
        if (/pause/.test(asked)) paused = true;
        return silent(asked) ?? (paused && asked === "GET /subscriptions" ? "before" : null);
      };
      return act("pause", id, { requestId, reason: REASON });
    }));
    assert.deepEqual([after.status, after.pending, after.actions, after.events[0].state], ["ACTIVE", "PAUSED", [], "SENDING"]);
    refused(await untouched(() => cancel(id, "NOW")), 409, "SUBSCRIPTION_BUSY");
    good(await untouched(() => act("pause", id, { requestId, reason: REASON })));
    await payments.settleRequests();
    after = await get(id);
    assert.deepEqual([after.status, after.pending, kinds(after).filter((kind) => kind.startsWith("PAUSED"))], ["PAUSED", null, ["PAUSED"]]);

    // A new subscription that was paid for, and the answer got lost.
    good(await cancel(id, "NOW"));
    const { version } = good(await preview(id, "scale"));
    after = good(await quiet(/^(POST|GET) \/subscriptions$/, null, async () => {
      let begun = false;
      stripe.state.silent = (asked) => {
        if (asked === "POST /subscriptions") {
          begun = true;
          return "after";
        }
        return begun && asked === "GET /subscriptions" ? "before" : null;
      };
      return act("plan", id, { planCode: "scale", interval: "MONTH", version, prorationAt: null, reason: REASON });
    }));
    assert.deepEqual([after.status, after.pending], ["CANCELED", "STARTED"]);
    await payments.settleRequests();
    after = await get(id);
    assert.deepEqual([after.status, after.planCode, after.pending, invoicesOf(customer).length], ["ACTIVE", "scale", null, 1]);
  });

  await t.test("a request that never reached Stripe is given up after two minutes", async () => {
    const { id } = await paying("Lost Co");
    let after = good(await quiet(/POST .*\/pause/, "before", () => act("pause", id, { reason: REASON })));
    assert.equal(after.pending, "PAUSED");
    await payments.settleRequests();
    assert.equal((await get(id)).pending, "PAUSED", "too early to say");
    await admin.query("update subscription_events set occurred_at = occurred_at - interval '3 minutes' where workspace_id = $1", [id]);
    await payments.settleRequests();
    after = await get(id);
    assert.deepEqual([after.status, after.pending, after.events.find(({ kind }) => kind === "PAUSED").failureCode], ["ACTIVE", null, "NOT_CARRIED_OUT"]);
    assert.equal(good(await act("pause", id, { reason: REASON })).status, "PAUSED");

    // The same for the first subscription ever, of which Stripe has nothing to show.
    const never = await trial("First Co", { days: -1, state: "LOCKED" });
    stripe.customers.set("cus_first", { id: "cus_first", method: "pm_first" });
    await admin.query("update subscriptions set provider_customer_id = 'cus_first' where workspace_id = $1", [never]);
    good(await quiet(/POST \/subscriptions$/, "before", () => change(never, "team")));
    assert.equal((await get(never)).pending, "STARTED");
    await admin.query("update subscription_events set occurred_at = occurred_at - interval '3 minutes' where workspace_id = $1", [never]);
    await payments.settleRequests();
    assert.equal((await get(never)).pending, null);
    assert.equal(good(await change(never, "team")).status, "ACTIVE");
  });

  await t.test("when Stripe can't be asked, nothing changed and the answer says so", async () => {
    const { id } = await paying("Offline Co");
    await quiet(/GET \/subscriptions/, "before", async () => {
      refused(await untouched(() => act("pause", id, { reason: REASON })), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
      refused(await preview(id, "scale"), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    });
    const after = await get(id);
    assert.deepEqual([after.status, after.pending, after.events[0].failureCode], ["ACTIVE", null, "NOT_SENT"]);
    assert.equal(good(await act("pause", id, { reason: REASON })).status, "PAUSED");
  });

  await t.test("the list, its filters and figures, and the file", async () => {
    const all = await list("?limit=100");
    const { active, trialing, pastDue, paused, canceled, expired, mrr, offers, plans } = await summary();
    assert.equal(active + trialing + pastDue + paused + canceled + expired, all.total);
    assert.deepEqual(mrr.filter(({ currency }) => currency === "USD").map(({ mrrMinor }) => mrrMinor), [all.data.reduce((sum, row) => sum + row.mrrMinor, 0)]);
    assert.ok(offers.some(({ code }) => code === "scale") && plans.length >= 3);
    assert.deepEqual(all.data.map(({ mrrMinor }) => mrrMinor), all.data.map(({ mrrMinor }) => mrrMinor).sort((a, b) => b - a), "the most first");
    for (const [status, expected] of [["ACTIVE", active], ["PAUSED", paused], ["CANCELED,EXPIRED", canceled + expired]]) {
      const found = await list(`?status=${status}&limit=100`);
      assert.equal(found.total, expected, status);
      assert.ok(found.data.every((row) => status.includes(row.status)));
    }
    assert.ok((await list("?plan=scale")).data.every(({ planCode }) => planCode === "scale"));
    assert.ok((await list("?interval=YEAR")).data.every(({ interval }) => interval === "YEAR"));
    assert.deepEqual((await list("?search=race")).data.map(({ businessName }) => businessName), ["Race Co"]);
    const day = inDays(9).toISOString().slice(0, 10);
    for (const { nextAt } of (await list(`?from=${day}&to=${day}`)).data) assert.equal(nextAt.slice(0, 10), day);
    for (const sort of ["business", "-plan", "interval", "status", "-next", "mrr"]) assert.equal((await list(`?sort=${sort}&limit=100`)).total, all.total, sort);
    const firsts = await Promise.all([1, 2].map(async (page) => (await list(`?limit=10&page=${page}&sort=business`)).data.map(({ businessId }) => businessId)));
    assert.equal(new Set(firsts.flat()).size, 20, "pages do not overlap");
    const file = await send(viewer, "GET", "subscriptions/export", { path: "subscriptions/export?status=PAUSED" });
    assert.equal(file.status, 200);
    assert.equal(file.text.trim().split("\r\n").length, paused + 1);
    assert.doesNotMatch(file.text + JSON.stringify(all), /\b(cus|sub|si|price|pm)_\w+/);
    assert.equal((await entries("action = 'subscription.export'")).length, 1);
  });

  await t.test("a business and its history go together", async () => {
    const { id } = await paying("Erased Co");
    good(await act("pause", id, { reason: REASON }));
    const purger = app.get(Participants).find(ErasurePurgers, "billing.workspace");
    while ((await purger.purge(drizzle(admin), id, 100)) !== 0);
    assert.equal(await count("select count(*) from subscription_events where workspace_id = $1", [id]), 0);
    assert.ok((await count("select count(*) from subscription_events")) > 0);
  });
});
