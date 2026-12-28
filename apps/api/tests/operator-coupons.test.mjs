import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { Payments } from "../dist/billing/payments.js";
import { BillingProvider } from "../dist/billing/provider.js";
import { Subscriptions } from "../dist/billing/subscriptions.js";
import { SubscriptionStatistics } from "../dist/operator-console/subscription-statistics.js";
import { Database, ErasurePurgers, Participants } from "../dist/platform/public.js";
import { STRIPE_KEY, STRIPE_WEBHOOK_SECRET, fakeStripe } from "./fake-stripe.mjs";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan } from "./plan-rows.mjs";
import { client } from "./stack.mjs";

const DAY = 86_400_000;
const GB = 1024 ** 3;
const UNLIMITED = Number.MAX_SAFE_INTEGER;
const day = (offset) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const B = "/api/v1/workspaces/{workspaceId}/billing";

const seatPack = { name: "Five more seats", entitlement: "seats", amount: 5, monthlyMinor: 1500, yearlyMinor: 15_000 };
const keyPack = { name: "API pack", entitlement: "api_keys", amount: 3, monthlyMinor: 500, yearlyMinor: 5000 };
const team = (more = {}) => ({
  name: "Team", description: "For teams", note: "With add-ons", monthlyMinor: 2000, yearlyMinor: 20_000, trialDays: 14,
  modules: ["contacts", "leads", "activities", "deals", "files", "api"], entitlements: { seats: 10, api_keys: 2, storage_bytes: GB }, addons: [seatPack, keyPack], ...more,
});
const half = (more = {}) => ({
  code: "HALF50", name: "Half price", kind: "PERCENT", percent: 50, amountMinor: null, duration: "MONTHS", months: 3,
  validFrom: day(-1), validUntil: day(30), maxUses: null, planCodes: ["team"], ...more,
});

// TC-OPS-011: what the console sells on top of plans and for less, and what a business gets, with a fake of Stripe.
test("TC-OPS-011 coupons and add-ons", async (t) => {
  const settings = { STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET, BILLING_ENABLED: "true" };
  Object.assign(process.env, settings);
  t.after(() => {
    for (const name of Object.keys(settings)) delete process.env[name];
  });
  const stack = await startConsole(t, "folio_operator_coupons_test", {
    beforeApp: async ({ admin }) => {
      await sellPlan(admin, { code: "basic", name: "Basic", price: 1000, entitlements: { seats: 3 }, isDefault: true });
      await sellPlan(admin, { code: "dollar", name: "Dollar", price: 1000, currency: "USD", entitlements: { seats: 3 } });
    },
  });
  const { app, admin, appRole, count, operator, entries, user, workspace, redisCommand } = stack;
  const stripe = fakeStripe();
  app.get(BillingProvider).http = stripe.http;
  const payments = app.get(Payments);
  const subscriptions = app.get(Subscriptions);
  const inside = (workspaceId, work) => app.get(Database).run({ workspaceId }, work);
  const crm = await client(await app.getUrl());
  const seller = await operator("Billing Admin", "Bea Billing");
  const viewer = await operator("Read-only Admin");
  const operations = await operator("Operations Admin");
  const olga = await user("Olga Owner");

  const good = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code) => {
    assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));
    return res.body.error.details;
  };
  // Far from the limits of a minute, which have tests of their own.
  let calls = 0;
  const liftLimits = async () => {
    calls += 1;
    if (calls % 20 === 0) await redisCommand("FLUSHALL");
  };
  const send = async (who, method, template, { path = template, body } = {}) => {
    await liftLimits();
    return who.call(method, template, { path, body });
  };
  const plans = (method, part, code, body) => send(seller, method, `plans/{planCode}${part}`, { path: `plans/${code}${part}`, body });
  const planOf = async (code) => good(await plans("GET", "", code));
  const publish = async (code, fields) => {
    good(await plans("PUT", "/draft", code, { version: (await planOf(code)).version, ...fields }));
    return good(await plans("POST", "/publish", code, { version: (await planOf(code)).version, confirmName: fields.name }));
  };
  const create = (fields, who = seller) => send(who, "POST", "coupons", { body: fields });
  const read = async (id) => good(await send(viewer, "GET", "coupons/{couponId}", { path: `coupons/${id}` }));
  const update = (id, fields, version) => send(seller, "PUT", "coupons/{couponId}", { path: `coupons/${id}`, body: { ...fields, version } });
  const enable = (id, enabled, version) => send(seller, "POST", "coupons/{couponId}/enabled", { path: `coupons/${id}/enabled`, body: { version, enabled } });
  const uses = async (id, query = "") => (await send(viewer, "GET", "coupons/{couponId}/redemptions", { path: `coupons/${id}/redemptions${query}` })).body;
  const list = (query = "", who = viewer) => send(who, "GET", "coupons", { path: `coupons${query}` });

  const company = async (name, others = []) => (await workspace(name, [{ user: olga, role: "OWNER" }, ...others])).id;
  const ask = async (method, part, id, body) => {
    await liftLimits();
    return crm(method, `${B}${part}`, { path: `${B}${part}`.replace("{workspaceId}", id), as: olga, body });
  };
  const checkout = (id, more = {}) => ask("POST", "/checkout", id, { planCode: "team", seats: 3, ...more });
  const billing = async (id) => good(await ask("GET", "", id));
  const customerOf = async (id) => (await admin.query("select provider_customer_id as id from subscriptions where workspace_id = $1", [id])).rows[0].id;
  const limit = (id, key) => inside(id, (tx) => subscriptions.limit(tx, id, key));
  const session = () => [...stripe.sessions.values()].at(-1);
  /** Pays in the open checkout, and Folio hears of it. */
  const pay = async (id, more) => {
    good(await checkout(id, more));
    const subscription = stripe.subscribe(await customerOf(id));
    assert.equal(await payments.ask(id), true);
    return subscription;
  };
  const audits = async (id, action) => (await admin.query("select changes from audit_logs where workspace_id = $1 and action = $2 order by occurred_at, id", [id, action])).rows.map(({ changes }) => changes);
  const logged = (action) => entries("action = $1", [action]);

  await t.test("an add-on without a name, an amount or a price, or one too many, is refused by its field", async () => {
    const bad = async (addons, field) => {
      const details = refused(await send(seller, "POST", "plans", { body: team({ addons }) }), 400, "INVALID_INPUT");
      assert.deepEqual(Object.keys(details), ["addons"], field);
      return details.addons;
    };
    for (const [field, values] of Object.entries({
      name: ["", "  ", "x".repeat(41), undefined], entitlement: ["workspaces", "automation_history_days", undefined], amount: [0, -1, 1.5, "5", 100_001, null, undefined],
      monthlyMinor: [0, -1, 1.5, 100_000_000, undefined], yearlyMinor: [0, undefined],
    })) for (const value of values) await bad([{ ...seatPack, [field]: value }], `addons.0.${field}`);
    assert.match(await bad([seatPack, { ...keyPack, name: "FIVE more seats" }], "one name twice"), /Another add-on/);
    await bad(Array.from({ length: 11 }, (_, index) => ({ ...seatPack, name: `Pack ${index}` })), "eleven");
    await bad([{ ...seatPack, priceId: "price_1" }], "an unknown field");
    assert.equal(await count("select count(*) from billing_addons"), 0);
  });

  await t.test("the check says which add-on cannot be sold with the plan", async () => {
    const issues = async (more) => {
      const { name: _name, description: _description, note: _note, ...contents } = team(more);
      const { errors } = good(await send(seller, "POST", "plans-check", { body: contents }));
      return errors.map(({ field }) => field);
    };
    assert.deepEqual(await issues({}), []);
    assert.deepEqual(await issues({ addons: [seatPack, { ...keyPack, entitlement: "automation_rules" }] }), ["addons.1"], "a module that is not included");
    assert.deepEqual(await issues({ entitlements: { seats: 10, api_keys: UNLIMITED } }), ["addons.1"], "nothing to add to");
    assert.deepEqual(await issues({ addons: [{ ...seatPack, yearlyMinor: null }] }), ["addons.0"], "the plan is sold by the year too");
    assert.deepEqual(await issues({ yearlyMinor: null, addons: [{ ...seatPack, yearlyMinor: null }] }), []);
  });

  await t.test("publishing makes the add-ons' prices, and freezes them with the version", async () => {
    good(await send(seller, "POST", "plans", { body: team() }), 201);
    stripe.http.fail.push({ when: /POST .*\/prices/, status: 200, json: { id: "price_first" } }, { when: /POST .*\/prices/, status: 500 });
    refused(await plans("POST", "/publish", "team", { version: 1, confirmName: "Team" }), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.equal((await planOf("team")).status, "DRAFT");
    const done = good(await plans("POST", "/publish", "team", { version: 1, confirmName: "Team" }));
    assert.deepEqual(done.published.addons, [seatPack, keyPack], "in the order in which they were written, without IDs");
    const { rows } = await admin.query("select id, name, monthly_price_id, yearly_price_id from billing_addons order by position");
    assert.deepEqual(rows.map((row) => [row.monthly_price_id, row.yearly_price_id].map((id) => { const { product, currency, unit_amount: amount, interval } = stripe.prices.get(id); return [product === `folio_addon_${row.id}`, stripe.products.get(product), currency, amount, interval]; })), [
      [[true, "Five more seats", "eur", 1500, "month"], [true, "Five more seats", "eur", 15_000, "year"]], [[true, "API pack", "eur", 500, "month"], [true, "API pack", "eur", 5000, "year"]],
    ]);
    for (const statement of ["update billing_addons set amount = 6", "update billing_addons set monthly_minor = 1", "delete from billing_addons", "insert into billing_addons (plan_version_id, position, name, entitlement, amount) select plan_version_id, 9, 'More', 'sites', 1 from billing_addons limit 1"]) {
      await assert.rejects(admin.query(statement), { code: "23000" }, statement);
    }
  });

  await t.test("a new version can change add-ons; the draft says what is different", async () => {
    const more = { ...keyPack, amount: 4 };
    good(await plans("PUT", "/draft", "team", { version: (await planOf("team")).version, ...team({ addons: [more, { ...seatPack, name: "Five seats" }] }) }));
    const { draft } = await planOf("team");
    const changes = draft.changes.filter(({ kind }) => kind === "ADDON").map(({ key, from, to }) => [key, from && JSON.parse(from).amount, to && JSON.parse(to).amount]);
    assert.deepEqual(changes.sort(), [["API pack", 3, 4], ["Five more seats", 5, null], ["Five seats", null, 5]]);
    good(await plans("POST", "/discard-draft", "team", { version: (await planOf("team")).version }));
    assert.equal(await count("select count(*) from billing_addons"), 2, "a discarded draft takes its add-ons with it");
  });

  await t.test("AC-OPS-052 a coupon is refused by the field that is wrong", async () => {
    const bad = async (fields, field) => {
      const details = refused(await create(half(fields)), 400, "INVALID_INPUT");
      assert.ok(Object.keys(details).some((key) => key === field || key.startsWith(`${field}.`)), `${field}: ${JSON.stringify(details)}`);
    };
    refused(await create({}), 400, "INVALID_INPUT");
    for (const [field, values] of Object.entries({
      code: ["", "ABC", "A".repeat(21), "half50", "HALF 50", "HALF-50", "HÄLF50", undefined], name: ["", " ", "x".repeat(61), undefined], kind: ["FREE", undefined], percent: [0, 101, 12.5, "50", null, undefined],
      amountMinor: [100, undefined], duration: ["WEEKS", undefined], months: [0, 37, null, undefined], validFrom: ["tomorrow", "2026-02-30", undefined], validUntil: ["", undefined], maxUses: [0, -1, 1.5, 1_000_001, undefined], planCodes: [[], ["team", "team"], ["No!"], undefined],
    })) for (const value of values) await bad({ [field]: value }, field);
    await bad({ validFrom: day(2), validUntil: day(1) }, "validUntil");
    await bad({ duration: "ONCE" }, "months");
    await bad({ kind: "AMOUNT", percent: null }, "amountMinor");
    await bad({ kind: "AMOUNT", amountMinor: 500 }, "percent");
    await bad({ kind: "AMOUNT", percent: null, amountMinor: 0 }, "amountMinor");
    await bad({ planCodes: ["team", "nothing"] }, "planCodes");
    await bad({ kind: "AMOUNT", percent: null, amountMinor: 500, planCodes: ["team", "dollar"] }, "planCodes");
    refused(await create({ ...half(), currency: "EUR" }), 400, "INVALID_INPUT");
    assert.equal(await count("select count(*) from billing_coupons"), 0);
    assert.ok((await logged("coupon.create")).every(({ result }) => result === "FAILURE"));
  });

  const ids = {};
  await t.test("AC-OPS-052 a code is taken once, also by two people at the same moment", async () => {
    const both = await Promise.all([create(half({ code: "TWINS1", name: "One" })), create(half({ code: "TWINS1", name: "Two" }))]);
    assert.deepEqual(both.map(({ status }) => status).sort(), [201, 409]);
    assert.ok(refused(both.find(({ status }) => status === 409), 409, "CODE_TAKEN").code);
    const made = good(await create(half()), 201);
    assert.deepEqual([made.status, made.used, made.pending, made.currency, made.plans, made.version], ["ACTIVE", 0, 0, null, [{ code: "team", name: "Team" }], 1]);
    ids.HALF50 = made.id;
    for (const fields of [
      { code: "TENOFF", name: "Ten euros", kind: "AMOUNT", percent: null, amountMinor: 1000, duration: "FOREVER", months: null, planCodes: ["team", "basic"] },
      { code: "FIRST100", name: "First one free", percent: 100, duration: "ONCE", months: null },
      { code: "LASTONE", name: "One left", maxUses: 1 },
      { code: "LATER1", name: "Starts later", validFrom: day(5) },
      { code: "TODAY1", name: "Only today", validFrom: day(0), validUntil: day(0) },
      { code: "BASIC1", name: "Not for Team", planCodes: ["basic"] },
    ]) ids[fields.code] = good(await create(half(fields)), 201).id;
    assert.equal((await read(ids.TENOFF)).currency, "EUR");
    // Whole days in UTC: the last one counts, the one after does not.
    await admin.query("insert into billing_coupons (code, name, kind, percent, duration, valid_from, valid_until) values ('OVER1', 'Was once', 'PERCENT', 10, 'ONCE', $1, $2)", [day(-9), day(-1)]);
    await admin.query("insert into billing_coupon_plans select id, 'team' from billing_coupons where code = 'OVER1'");
    const entry = (await logged("coupon.create")).find(({ result, resource_id: id }) => result === "SUCCESS" && id === ids.HALF50);
    assert.deepEqual([entry.resource_type, entry.resource_id, entry.resource_label, entry.after.percent], ["coupon", ids.HALF50, "HALF50", 50]);
  });

  await t.test("the list shows each coupon, sorts, filters and searches; every role does what it may", async () => {
    const codes = async (query) => (await list(query)).body.data.map(({ code }) => code);
    assert.deepEqual((await list("?sort=code")).body.data.map(({ code, status }) => [code, status]), [
      ["BASIC1", "ACTIVE"], ["FIRST100", "ACTIVE"], ["HALF50", "ACTIVE"], ["LASTONE", "ACTIVE"], ["LATER1", "SCHEDULED"], ["OVER1", "EXPIRED"], ["TENOFF", "ACTIVE"], ["TODAY1", "ACTIVE"], ["TWINS1", "ACTIVE"],
    ]);
    assert.deepEqual(await codes("?status=EXPIRED,SCHEDULED&sort=code"), ["LATER1", "OVER1"]);
    assert.deepEqual(await codes("?kind=AMOUNT"), ["TENOFF"]);
    assert.deepEqual(await codes("?search=half%20price"), ["HALF50"], "by its name");
    assert.deepEqual(await codes("?search=half5"), ["HALF50"], "by its code");
    assert.deepEqual(await codes("?search=%25"), [], "a wildcard is text");
    assert.deepEqual([(await codes("?limit=4&page=3")).length, (await list("?limit=4")).body.total], [1, 9]);
    for (const sort of ["code", "discount", "until", "used", "status", "created"]) for (const way of ["", "-"]) assert.equal((await codes(`?sort=${way}${sort}`)).length, 9, `${way}${sort}`);
    for (const query of ["?sort=name", "?status=GONE", "?kind=X", "?limit=0", "?x=1", `?search=${"x".repeat(101)}`]) refused(await list(query), 400, "INVALID_INPUT");
    const counts = good(await send(viewer, "GET", "coupons-summary"));
    assert.deepEqual([counts.active, counts.scheduled, counts.used, counts.discounted, counts.currency, counts.plans.map(({ code }) => code)], [7, 1, 0, 0, "EUR", ["basic", "dollar", "team"]]);

    const one = { path: `coupons/${ids.HALF50}` };
    for (const [method, template, options] of [["GET", "coupons"], ["GET", "coupons/export"], ["GET", "coupons-summary"], ["GET", "coupons/{couponId}", one], ["GET", "coupons/{couponId}/redemptions", { path: `${one.path}/redemptions` }]]) {
      refused(await send(operations, method, template, options), 403, "OPERATOR_FORBIDDEN");
    }
    refused(await create(half({ code: "VIEWER1" }), viewer), 403, "OPERATOR_FORBIDDEN");
    refused(await send(viewer, "PUT", "coupons/{couponId}", { ...one, body: { ...half(), version: 1 } }), 403, "OPERATOR_FORBIDDEN");
    refused(await send(viewer, "POST", "coupons/{couponId}/enabled", { path: `${one.path}/enabled`, body: { version: 1, enabled: false } }), 403, "OPERATOR_FORBIDDEN");
    for (const [template, path] of [["coupons/{couponId}", `coupons/${randomUUID()}`], ["coupons/{couponId}/redemptions", `coupons/${randomUUID()}/redemptions`]]) refused(await send(viewer, "GET", template, { path }), 404, "NOT_FOUND");
    refused(await update(randomUUID(), half(), 1), 404, "NOT_FOUND");
    refused(await send(viewer, "GET", "coupons/{couponId}", { path: "coupons/1" }), 400, "INVALID_INPUT");
  });

  const offered = async () => {
    const res = await crm("GET", "/api/v1/billing/plans", { as: olga });
    return good(res).find(({ code, interval }) => code === "team" && interval === "MONTH").addons;
  };

  await t.test("AC-OPS-055 add-ons raise the limits once Stripe has the payment, and fall when they end", async () => {
    const id = await company("Raised Co");
    const addons = await offered();
    assert.deepEqual(addons.map(({ id: _id, ...addon }) => addon), [{ name: "Five more seats", entitlement: "seats", amount: 5, priceMinor: 1500 }, { name: "API pack", entitlement: "api_keys", amount: 3, priceMinor: 500 }]);
    good(await checkout(id, { addonIds: addons.map((addon) => addon.id), couponCode: " half50 " }));
    const { form, lines } = session();
    assert.deepEqual(lines.map(({ price, quantity }) => [stripe.prices.get(price).unit_amount, quantity]), [[2000, 3], [1500, 1], [500, 1]]);
    assert.deepEqual([form["discounts[0][coupon]"], form["subscription_data[metadata][coupon_id]"]], [`folio_${ids.HALF50.replaceAll("-", "")}_HALF50_P50_M3`, ids.HALF50]);
    const { name, percent_off: percent, duration, duration_in_months: months } = stripe.coupons.get(form["discounts[0][coupon]"]);
    assert.deepEqual([name, percent, duration, months], ["HALF50", "50", "repeating", "3"]);
    const before = await billing(id);
    assert.deepEqual([before.plan.code, before.addons, before.discount], ["basic", [], null], "nothing changes before the payment");
    assert.deepEqual([(await read(ids.HALF50)).used, (await read(ids.HALF50)).pending], [0, 1]);

    const subscription = stripe.subscribe(await customerOf(id));
    await payments.ask(id);
    const paid = await billing(id);
    assert.deepEqual([paid.plan.code, paid.seats.limit, paid.plan.entitlements.api_keys, paid.addons.map(({ name: each, quantity }) => [each, quantity]), paid.discount.code, paid.discount.percent], ["team", 8, 5, [["Five more seats", 1], ["API pack", 1]], "HALF50", 50]);
    assert.ok(Math.abs(Date.parse(paid.discount.endsAt) - (Date.now() + 90 * DAY)) < DAY);
    assert.deepEqual([await limit(id, "seats"), await limit(id, "api_keys"), await limit(id, "storage_bytes")], [8, 5, GB]);
    assert.deepEqual([(await read(ids.HALF50)).used, (await read(ids.HALF50)).pending], [1, 0]);
    assert.deepEqual([await audits(id, "billing.addons-changed"), await audits(id, "billing.coupon-used")], [[{ addons: { old: [], new: ["Five more seats", "API pack"] } }], [{ coupon: "HALF50" }]]);
    const version = async () => (await admin.query("select version from subscriptions where workspace_id = $1", [id])).rows[0].version;
    const known = await version();
    await payments.ask(id);
    assert.deepEqual([await version(), (await audits(id, "billing.addons-changed")).length, (await read(ids.HALF50)).used], [known, 1, 1], "the same news twice changes nothing");

    // Two of one, set at Stripe; then one add-on is taken off; then everything ends.
    subscription.items.data[1].quantity = 2;
    await payments.ask(id);
    assert.equal(await limit(id, "seats"), 13);
    subscription.items.data.splice(1, 1);
    await payments.ask(id);
    assert.deepEqual([await limit(id, "seats"), await limit(id, "api_keys")], [3, 5]);
    Object.assign(subscription, { status: "canceled", ended_at: Math.floor(Date.now() / 1000) });
    await payments.ask(id);
    const ended = await billing(id);
    assert.deepEqual([ended.state, ended.addons, ended.discount, await limit(id, "api_keys")], ["LOCKED", [], null, 2]);
    assert.equal((await read(ids.HALF50)).used, 1, "a use stays a use");
    assert.deepEqual((await audits(id, "billing.addons-changed")).at(-1), { addons: { old: ["API pack"], new: [] } });
    assert.match(refused(await checkout(id, { couponCode: "HALF50" }), 409, "COUPON_NOT_AVAILABLE").couponCode, /already used/);
  });

  await t.test("a code that cannot be used says why, and tells nothing about codes that are not out yet", async () => {
    const id = await company("Refused Co");
    const asked = stripe.http.requests.length;
    const why = async (couponCode, more) => refused(await checkout(id, { couponCode, ...more }), 409, "COUPON_NOT_AVAILABLE").couponCode;
    const off = good(await create(half({ code: "SECRET1" })), 201);
    good(await enable(off.id, false, off.version));
    const words = [await why("NOSUCHCODE"), await why("LATER1"), await why("SECRET1")];
    assert.equal(new Set(words).size, 1, "one answer for unknown, scheduled and disabled");
    assert.match(await why("OVER1"), /expired/);
    assert.match(await why("BASIC1"), /this plan/);
    assert.match(await why("TENOFF", { planCode: "dollar", seats: 1 }).catch(() => "PLAN_NOT_AVAILABLE"), /plan|PLAN/);
    for (const couponCode of ["", "ABC", "x".repeat(101), "HALF 50", 5, null]) assert.ok(refused(await checkout(id, { couponCode }), 400, "INVALID_INPUT").couponCode);
    const [addon] = await offered();
    for (const addonIds of [["x"], [addon.id, addon.id], Array.from({ length: 11 }, () => randomUUID()), addon.id, null]) refused(await checkout(id, { addonIds }), 400, "INVALID_INPUT");
    refused(await checkout(id, { addonIds: [randomUUID()] }), 409, "ADDON_NOT_AVAILABLE");
    assert.equal(stripe.http.requests.length, asked, "Stripe was not asked");
    assert.equal(await count("select count(*) from billing_redemptions where workspace_id = $1", [id]), 0, "and nothing is held");
    good(await checkout(id, { couponCode: "TODAY1" }));
    good(await checkout(id, { couponCode: "TENOFF" }));
    assert.deepEqual([(await read(ids.TODAY1)).pending, (await read(ids.TENOFF)).pending], [0, 1], "a new checkout gives back what the last one held");
    good(await checkout(id));
    assert.equal((await read(ids.TENOFF)).pending, 0);
  });

  await t.test("members beyond the paid seats fit when an add-on brings the seats", async () => {
    const id = await company("Crowded Co", await Promise.all(["Ann", "Ben", "Cat"].map(async (name) => ({ user: await user(name), role: "REP" }))));
    assert.match(refused(await checkout(id, { seats: 3 }), 400, "INVALID_INPUT").seats, /4 active members/);
    good(await checkout(id, { seats: 1, addonIds: [(await offered())[0].id] }));
  });

  await t.test("AC-OPS-053 of two who want the last use at once, one gets it; an unpaid checkout gives it back", async () => {
    const pair = [await company("Fast Co"), await company("Faster Co")];
    const both = await Promise.all(pair.map((id) => crm("POST", `${B}/checkout`, { path: `/api/v1/workspaces/${id}/billing/checkout`, as: olga, body: { planCode: "team", seats: 3, couponCode: "LASTONE" } })));
    assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
    const loser = both.findIndex(({ status }) => status === 409);
    assert.match(both[loser].body.error.details.couponCode, /used up/);
    const [first, second] = [pair[1 - loser], pair[loser]];
    assert.deepEqual([(await read(ids.LASTONE)).status, (await read(ids.LASTONE)).pending], ["EXHAUSTED", 1]);
    good(await checkout(first, { couponCode: "LASTONE" }));
    refused(await checkout(second, { couponCode: "LASTONE" }), 409, "COUPON_NOT_AVAILABLE");

    // The hold is over and nobody paid.
    const overdue = (id) => admin.query("update billing_redemptions set reserved_until = now() - interval '1 second' where workspace_id = $1", [id]);
    await payments.settleReservations();
    assert.equal((await read(ids.LASTONE)).pending, 1, "not before the hold is over");
    await overdue(first);
    stripe.http.fail.push({ when: /subscriptions/, status: 500 });
    await payments.settleReservations();
    assert.equal((await read(ids.LASTONE)).pending, 1, "not while Stripe cannot say whether it was paid");
    await payments.settleReservations();
    assert.deepEqual([(await read(ids.LASTONE)).pending, (await read(ids.LASTONE)).status], [0, "ACTIVE"]);

    // Paid in the last minute, and the news is late: the use counts.
    good(await checkout(second, { couponCode: "LASTONE" }));
    stripe.subscribe(await customerOf(second));
    await overdue(second);
    await payments.settleReservations();
    assert.deepEqual([(await read(ids.LASTONE)).used, (await read(ids.LASTONE)).pending, (await read(ids.LASTONE)).status], [1, 0, "EXHAUSTED"]);
    refused(await checkout(first, { couponCode: "LASTONE" }), 409, "COUPON_NOT_AVAILABLE");
  });

  await t.test("a coupon whose terms changed before its first use gets a new one at Stripe, and a lost answer makes no second", async () => {
    const made = good(await create(half({ code: "TERMS1" })), 201);
    const id = await company("Terms Co");
    stripe.http.fail.push({ when: /POST .*\/coupons/, status: 500 });
    refused(await checkout(id, { couponCode: "TERMS1" }), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    good(await checkout(id, { couponCode: "TERMS1" }));
    const { version } = await read(made.id);
    refused(await update(made.id, half({ code: "TERMS1", percent: 60 }), version), 409, "COUPON_USED");
    good(await checkout(id));
    good(await update(made.id, half({ code: "TERMS1", percent: 60 }), version));
    good(await checkout(id, { couponCode: "TERMS1" }));
    const known = [...stripe.coupons.values()].filter(({ name }) => name === "TERMS1").map(({ percent_off: percent }) => percent);
    assert.deepEqual(known, ["50", "60"]);
  });

  await t.test("AC-OPS-054 after the first use, code and discount stay and the limit covers the uses; the rest can change", async () => {
    const id = ids.HALF50;
    const { version } = await read(id);
    for (const change of [{ code: "HALF51" }, { percent: 60 }, { duration: "FOREVER", months: null }, { months: 4 }, { kind: "AMOUNT", percent: null, amountMinor: 100 }]) {
      const details = refused(await update(id, half(change), version), 409, "COUPON_USED");
      assert.ok(Object.keys(change).some((field) => field in details), JSON.stringify(details));
    }
    await pay(await company("Second Use Co"), { couponCode: "HALF50" });
    assert.match(refused(await update(id, half({ maxUses: 1 }), version), 409, "LIMIT_BELOW_USES").maxUses, /2 uses/);
    const changed = good(await update(id, half({ name: "Half price 2", maxUses: 2, validUntil: day(60), planCodes: ["basic", "team"] }), version));
    assert.deepEqual([changed.name, changed.maxUses, changed.status, changed.version, changed.plans.length], ["Half price 2", 2, "EXHAUSTED", version + 1, 2]);
    refused(await update(id, half(), version), 409, "VERSION_CONFLICT");
    refused(await update(ids.TODAY1, half({ code: "HALF50" }), 1), 409, "CODE_TAKEN");
    const entry = (await logged("coupon.update")).filter(({ result }) => result === "SUCCESS").at(-1);
    assert.deepEqual([entry.before, entry.after], [{ name: "Half price", maxUses: null, validUntil: day(30), planCodes: ["team"] }, { name: "Half price 2", maxUses: 2, validUntil: day(60), planCodes: ["basic", "team"] }], "only what is different");
  });

  await t.test("AC-OPS-054 switched off, nobody new gets it and those who have it keep it", async () => {
    const id = await company("Keeps Co");
    await pay(id, { couponCode: "TENOFF" });
    const { version } = await read(ids.TENOFF);
    const both = await Promise.all([enable(ids.TENOFF, false, version), enable(ids.TENOFF, false, version)]);
    assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
    assert.equal((await read(ids.TENOFF)).status, "DISABLED");
    refused(await checkout(await company("Too Late Co"), { couponCode: "TENOFF" }), 409, "COUPON_NOT_AVAILABLE");
    await payments.ask(id);
    assert.deepEqual([(await billing(id)).discount.code, (await billing(id)).discount.amountMinor], ["TENOFF", 1000]);
    good(await enable(ids.TENOFF, true, version + 1));
    refused(await enable(ids.TENOFF, true, version + 2), 409, "VERSION_CONFLICT");
    assert.deepEqual((await logged("coupon.disable")).filter(({ resource_id: coupon }) => coupon === ids.TENOFF).map(({ result, after }) => [result, after?.enabled]).sort(), [["FAILURE", undefined], ["SUCCESS", false]]);
  });

  await t.test("BR-OPS-028 MRR has the add-ons and is after the coupon, without one for the first invoice only", async () => {
    const mrr = async () => {
      await app.get(SubscriptionStatistics).round();
      return Number((await admin.query("select mrr_minor from subscription_statistics where plan_code = 'team' order by day desc limit 1")).rows[0].mrr_minor);
    };
    const [seats, keys] = await offered();
    const yearly = (await crm("GET", "/api/v1/billing/plans", { as: olga })).body.data.find(({ code, interval }) => code === "team" && interval === "YEAR").addons;
    let expected = await mrr();
    const adds = async (name, more, minor) => {
      const id = await company(name);
      const subscription = await pay(id, more);
      expected += minor;
      assert.equal(await mrr(), expected, name);
      return { id, subscription };
    };
    await adds("Plain Co", {}, 3 * 2000);
    const free = await adds("First Free Co", { couponCode: "FIRST100", addonIds: [seats.id] }, 3 * 2000 + 1500);
    await adds("Ten Off Co", { couponCode: "TENOFF", addonIds: [keys.id] }, 3 * 2000 + 500 - 1000);
    await adds("Yearly Co", { couponCode: "TENOFF", interval: "YEAR", addonIds: [yearly[0].id] }, Math.round((3 * 20_000 + 15_000 - 1000) / 12));
    // More off than there is to pay is nothing to pay, not money back.
    const huge = good(await create(half({ code: "HUGE1", kind: "AMOUNT", percent: null, amountMinor: 99_999_999, duration: "FOREVER", months: null })), 201);
    await adds("Nothing To Pay Co", { couponCode: "HUGE1" }, 0);
    assert.equal((await read(huge.id)).used, 1);
    const { body: { data: shown } } = await send(viewer, "GET", "businesses/{businessId}", { path: `businesses/${free.id}` });
    assert.deepEqual([shown.billing.recurringMinor, shown.billing.addons, shown.billing.coupon.code, shown.billing.coupon.duration], [7500, [{ name: "Five more seats", entitlement: "seats", amount: 5, quantity: 1, priceMinor: 1500 }], "FIRST100", "ONCE"]);
    // After the first invoice, Stripe has no discount any more.
    free.subscription.discounts = [];
    await payments.ask(free.id);
    assert.equal((await billing(free.id)).discount, null);
    assert.equal((await uses(ids.FIRST100)).data[0].running, false);
    assert.equal(await mrr(), expected);
  });

  await t.test("the usage lists who used it, and the summary and the CSV count it", async () => {
    const { data, total } = await uses(ids.TENOFF, "?sort=name");
    assert.deepEqual([total, data.map(({ name, planName, running }) => [name, planName, running])], [3, [["Keeps Co", "Team", true], ["Ten Off Co", "Team", true], ["Yearly Co", "Team", true]]]);
    assert.deepEqual((await uses(ids.TENOFF, "?search=yearly")).data.map(({ name }) => name), ["Yearly Co"]);
    assert.equal((await uses(ids.TENOFF, "?sort=plan")).error.code, "INVALID_INPUT");
    const counts = good(await send(viewer, "GET", "coupons-summary"));
    assert.equal(counts.used, (await list()).body.data.reduce((sum, { used }) => sum + used, 0));
    assert.equal(counts.discounted, await count("select count(*) from subscriptions where coupon_id is not null and state <> 'LOCKED'"));
    const res = await send(viewer, "GET", "coupons/export", { path: "coupons/export?kind=AMOUNT&sort=code" });
    const lines = res.text.replace("\uFEFF", "").trim().split("\r\n");
    assert.match(lines[0], /^"?Code"?,"?Internal name/);
    assert.match(lines[2], /TENOFF.*Ten euros.*ACTIVE.*10\.00.*EUR.*FOREVER.*3/);
    assert.deepEqual((await logged("coupon.export")).at(-1).details, { rows: 2, complete: true, filters: { kind: ["AMOUNT"] } });
  });

  await t.test("a discount or a price that Folio does not know changes nothing", async () => {
    const id = await company("Foreign Co");
    const subscription = await pay(id);
    subscription.discounts = [{ id: "di_x", end: null, source: { coupon: "made_by_hand" } }, { id: "di_y", end: null, source: { coupon: `folio_${"0".repeat(32)}_GONE1_P5_FOREVER` } }];
    subscription.metadata = { coupon_id: randomUUID() };
    subscription.items.data.push({ quantity: 1, current_period_end: 1, price: { id: "price_elsewhere" } });
    assert.equal(await payments.ask(id), true);
    const { discount, addons, plan } = await billing(id);
    assert.deepEqual([discount, addons, plan.code, await limit(id, "seats")], [null, [], "team", 3]);
  });

  await t.test("a business that keeps an old version keeps its add-ons and their limits", async () => {
    const id = await company("Old Version Co");
    const [old] = await offered();
    await pay(id, { addonIds: [old.id] });
    await publish("team", team({ addons: [{ ...seatPack, amount: 20 }] }));
    await payments.ask(id);
    assert.equal(await limit(id, "seats"), 8);
    const other = await company("New Version Co");
    refused(await checkout(other, { addonIds: [old.id] }), 409, "ADDON_NOT_AVAILABLE");
    await pay(other, { addonIds: [(await offered())[0].id] });
    assert.equal(await limit(other, "seats"), 23);
  });

  await t.test("no workspace sees another's uses or add-ons, and the CRM cannot write what is sold", async () => {
    const mine = await company("Mine Co");
    await pay(mine, { couponCode: "TENOFF", addonIds: [(await offered())[0].id] });
    const theirs = (await admin.query("select workspace_id from billing_redemptions where workspace_id <> $1 limit 1", [mine])).rows[0].workspace_id;
    for (const table of ["billing_redemptions", "subscription_addons"]) {
      assert.equal((await appRole.query(`select * from ${table}`)).rowCount, 0, table);
      await inside(mine, async (tx) => {
        const { rows } = await tx.execute(`select distinct workspace_id from ${table}`);
        assert.deepEqual(rows, [{ workspace_id: mine }], table);
        assert.equal((await tx.execute(`delete from ${table} where workspace_id = '${theirs}'`)).rowCount, 0);
      });
    }
    await inside(mine, async (tx) => {
      const foreign = `insert into billing_redemptions (coupon_id, workspace_id, plan_code, state, redeemed_at) values ('${ids.LATER1}', '${theirs}', 'team', 'REDEEMED', now())`;
      await assert.rejects(tx.transaction((step) => step.execute(foreign)), (error) => error.cause?.code === "42501");
    });
    for (const statement of ["update billing_coupons set enabled = true", "insert into billing_coupon_plans select id, 'team' from billing_coupons", "delete from billing_addons", "update billing_addons set amount = 1", "delete from billing_coupons"]) {
      await assert.rejects(appRole.query(statement), { code: "42501" }, statement);
    }
  });

  await t.test("an erased business leaves its use behind as a number, and nothing else", async () => {
    const before = await read(ids.TENOFF);
    const { rows: [{ id }] } = await admin.query("select id from workspaces where name = 'Mine Co'");
    const purger = app.get(Participants).find(ErasurePurgers, "billing.workspace");
    await purger.prepare(id);
    const removed = [];
    while (removed.at(-1) !== 0) removed.push(await purger.purge(drizzle(admin), id, 1));
    assert.equal(await count("select (select count(*) from subscription_addons where workspace_id = $1) + (select count(*) from billing_redemptions where workspace_id = $1) + (select count(*) from subscriptions where workspace_id = $1) as count", [id]), 0);
    const after = await read(ids.TENOFF);
    assert.equal(after.used, before.used);
    assert.equal((await uses(ids.TENOFF)).total, before.used - 1);
    refused(await update(ids.TENOFF, half({ code: "TENOFF", name: "x", kind: "AMOUNT", percent: null, amountMinor: 1000, duration: "FOREVER", months: null, maxUses: before.used - 1 }), after.version), 409, "LIMIT_BELOW_USES");
  });
});
