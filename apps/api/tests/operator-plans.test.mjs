import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { PlanPrices } from "../dist/billing/plan-prices.js";
import { BillingProvider } from "../dist/billing/provider.js";
import { Subscriptions } from "../dist/billing/subscriptions.js";
import { Database } from "../dist/platform/public.js";
import { STRIPE_KEY, STRIPE_WEBHOOK_SECRET, fakeStripe } from "./fake-stripe.mjs";
import { startConsole } from "./operator-stack.mjs";
import { startStack } from "./stack.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const seedPlans = join(root, "packages/database/dist/seed-plans.js");
const UNLIMITED = Number.MAX_SAFE_INTEGER;
const P = "plans/{planCode}";
const REASON = "Replaced by the Scale plan.";

const growth = (more = {}) => ({
  name: "Growth", description: "For growing sales teams", note: "First real prices", monthlyMinor: 4900, yearlyMinor: 49000, trialDays: 14,
  modules: ["contacts", "leads", "deals", "activities"], entitlements: { seats: 50 }, ...more,
});

// TC-OPS-010: plans, their versions, and publishing with a fake of Stripe.
test("TC-OPS-010 plans, versions and publishing", async (t) => {
  const settings = { STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PORTAL_CONFIGURATION: "bpc_folio" };
  Object.assign(process.env, settings);
  t.after(() => {
    for (const name of Object.keys(settings)) delete process.env[name];
  });
  const { app, admin, appRole, count, operator, entries, user, workspace, liftLimits, exec } = await startConsole(t, "folio_operator_plans_test");
  const stripe = fakeStripe();
  const provider = app.get(BillingProvider);
  provider.http = stripe.http;
  const subscriptions = app.get(Subscriptions);
  const inside = (workspaceId, work) => app.get(Database).run({ workspaceId }, work);
  const seller = await operator("Billing Admin", "Bea Billing");
  const viewer = await operator("Read-only Admin");
  const support = await operator("Support Admin");
  const operations = await operator("Operations Admin");
  const file = () => exec(process.execPath, [seedPlans]);

  const send = async (who, method, part, code, body) => {
    await liftLimits();
    return who.call(method, `${P}${part}`, { path: `plans/${code}${part}`, body });
  };
  const good = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code) => {
    assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));
    return res.body.error.details;
  };
  const plan = async (code) => good(await send(viewer, "GET", "", code));
  const save = async (code, fields, version) => send(seller, "PUT", "/draft", code, { version: version ?? (await plan(code)).version, ...fields });
  const publish = async (code, confirmName, version) => send(seller, "POST", "/publish", code, { version: version ?? (await plan(code)).version, confirmName });
  const archive = async (code, body = {}) => send(seller, "POST", "/archive", code, { version: (await plan(code)).version, reason: REASON, ...body });
  const discard = async (code, version) => send(seller, "POST", "/discard-draft", code, { version: version ?? (await plan(code)).version });
  const create = async (fields) => {
    await liftLimits();
    return seller.call("POST", "plans", { body: fields });
  };
  const list = async (query = "", who = viewer) => {
    await liftLimits();
    return who.call("GET", "plans", { path: `plans${query}` });
  };
  const stored = async (code, number) => (await admin.query("select * from billing_plan_versions where plan_code = $1 and number = $2", [code, number])).rows[0];
  const logged = (action) => entries("action = $1", [action]);

  await t.test("before the first setup there is nothing to sell, and the console says so", async () => {
    assert.deepEqual(good(await viewer.call("GET", "plans-summary")), { onSale: 0, drafts: 0, subscriptions: 0, olderVersion: 0, payments: "TEST" });
    assert.equal(good(await viewer.call("GET", "plans-catalogue")).currency, null);
    refused(await create(growth()), 409, "NO_DEFAULT_PLAN");
    assert.equal((await list()).body.total, 0);
  });

  assert.match((await file()).stdout, /starter, growth, business \(samples\)/);
  const olga = await user("Olga Owner");
  const spaces = {};
  for (const name of ["Old Co", "Trial Co", "Over Co"]) spaces[name] = (await workspace(name, [{ user: olga, role: "OWNER" }])).id;
  const choose = (name, choice) => inside(spaces[name], (tx) => subscriptions.choose(tx, spaces[name], choice));
  const held = async (name) => (await admin.query("select s.plan_code, v.number, s.interval, s.seats from subscriptions s join billing_plan_versions v on v.id = s.plan_version_id where s.workspace_id = $1", [spaces[name]])).rows[0];
  await choose("Old Co", { planCode: "growth", seats: 7 });

  await t.test("the list shows each plan, sorts, filters and searches it", async () => {
    const { body } = await list("?sort=name");
    assert.deepEqual([body.total, body.more], [3, false]);
    assert.deepEqual(body.data.map((row) => [row.code, row.status, row.number, row.draftNumber, row.isDefault, row.sample, row.monthlyMinor, row.yearlyMinor, row.trialDays, row.subscribers]), [
      ["business", "ACTIVE", 1, null, false, true, 2900, null, 14, 0], ["growth", "ACTIVE", 1, null, true, true, 1500, null, 14, 1], ["starter", "ACTIVE", 1, null, false, true, 0, null, 14, 0],
    ]);
    const codes = async (query) => (await list(query)).body.data.map(({ code }) => code);
    assert.deepEqual(await codes("?sort=-subscribers&limit=1"), ["growth"]);
    assert.deepEqual(await codes("?search=GROW"), ["growth"]);
    assert.deepEqual(await codes("?search=%25"), [], "a wildcard is text");
    assert.deepEqual(await codes("?status=DRAFT,ARCHIVED"), []);
    for (const sort of ["name", "status", "version", "monthly", "yearly", "trial", "subscribers", "updated"]) for (const way of ["", "-"]) assert.equal((await codes(`?sort=${way}${sort}`)).length, 3, `${way}${sort}`);
    for (const query of ["?sort=price", "?status=GONE", "?limit=0", "?limit=101", "?x=1", `?search=${"x".repeat(101)}`]) refused(await list(query), 400, "INVALID_INPUT");
  });

  await t.test("every role does only what its permissions say", async () => {
    const body = { version: 1, confirmName: "x", reason: REASON };
    for (const who of [viewer, support]) {
      assert.equal((await list("", who)).status, 200);
      for (const [method, part, sent] of [["PUT", "/draft", { version: 1, ...growth() }], ["POST", "/publish", body], ["POST", "/archive", body], ["POST", "/discard-draft", { version: 1 }]]) refused(await send(who, method, part, "growth", sent), 403, "OPERATOR_FORBIDDEN");
      refused(await who.call("POST", "plans", { body: growth() }), 403, "OPERATOR_FORBIDDEN");
      refused(await who.call("POST", "plans-check", { body: {} }), 403, "OPERATOR_FORBIDDEN");
    }
    for (const path of ["plans", "plans/export", "plans-summary", "plans-catalogue", "plans-comparison"]) refused(await operations.call("GET", path), 403, "OPERATOR_FORBIDDEN");
    for (const part of ["", "/versions", "/subscribers"]) refused(await send(operations, "GET", part, "growth"), 403, "OPERATOR_FORBIDDEN");
    // Someone who may write a draft but not put it on offer.
    await admin.query("insert into operator_roles (name, description, permissions) values ('Plan writer', 'Writes drafts', $1)", [["plans.view", "plans.manage"]]);
    const writer = await operator("Plan writer");
    refused(await send(writer, "POST", "/publish", "growth", { version: 1, confirmName: "x" }), 403, "OPERATOR_FORBIDDEN");
    refused(await send(writer, "POST", "/archive", "growth", { version: 1, reason: REASON }), 403, "OPERATOR_FORBIDDEN");
    good(await writer.call("POST", "plans-check", { body: { monthlyMinor: 1, yearlyMinor: null, trialDays: 0, modules: [], entitlements: {} } }));
  });

  await t.test("a draft is refused without its required fields or with values that make no sense", async () => {
    const bad = async (fields, field) => {
      const details = refused(await create({ ...growth({ name: "Broken" }), ...fields }), 400, "INVALID_INPUT");
      assert.ok(Object.keys(details).some((key) => key === field || key.startsWith(`${field}.`)), `${field}: ${JSON.stringify(details)}`);
    };
    refused(await create({}), 400, "INVALID_INPUT");
    for (const [field, values] of Object.entries({
      name: ["", "   ", "x".repeat(41), undefined], description: ["", "x".repeat(161), undefined], note: ["", "x".repeat(121), undefined], monthlyMinor: [-1, 1.5, 100_000_000, "49", undefined], yearlyMinor: [-1, undefined],
      trialDays: [-1, 91, null, undefined], modules: [["nothing"], ["contacts", "contacts"], undefined],
      entitlements: [{ seats: 100_001 }, { seats: UNLIMITED }, { storage_bytes: UNLIMITED }, { automation_runs_hour: UNLIMITED }, { automation_history_days: 29 }, { automation_history_days: 3651 }, { api_keys: -1 }, { api_keys: 1_000_000_001 }, { api_keys: null }, { workspaces: 1 }, undefined],
    })) for (const value of values) await bad({ [field]: value }, field);
    refused(await create({ ...growth({ name: "Broken" }), currency: "EUR" }), 400, "INVALID_INPUT");
    assert.equal(await count("select count(*) from billing_plans"), 3);
  });

  await t.test("AC-OPS-045 the check names every error and warning", async () => {
    const check = async (fields) => {
      await liftLimits();
      const { name: _name, description: _description, note: _note, ...contents } = growth(fields);
      const { errors, warnings } = good(await seller.call("POST", "plans-check", { body: contents }));
      return [errors.map(({ field }) => field), warnings.map(({ field }) => field)];
    };
    assert.deepEqual(await check({}), [[], []]);
    assert.deepEqual(await check({ monthlyMinor: null, yearlyMinor: null }), [["prices"], []]);
    assert.deepEqual(await check({ modules: [] }), [["modules"], []]);
    assert.deepEqual(await check({ modules: ["leads"] }), [["modules.leads"], []], "Leads needs Contacts");
    assert.deepEqual(await check({ modules: ["contacts", "conversations", "whatsapp"] }), [["modules.whatsapp"], ["entitlements.whatsapp_conversations_month"]], "planned, and its limit is not set");
    assert.deepEqual(await check({ entitlements: {} }), [["entitlements.seats"], []]);
    assert.deepEqual(await check({ entitlements: { seats: 1, api_keys: 1 } }), [["entitlements.api_keys"], []], "a limit without its module");
    assert.deepEqual(await check({ modules: ["contacts", "api"] }), [[], ["entitlements.api_keys"]], "a module whose limit is 0");
    // Twelve and seven months are still fine; one cent beyond is not.
    for (const [yearlyMinor, warned] of [[58_800, false], [58_801, true], [34_300, false], [34_299, true]]) assert.deepEqual(await check({ yearlyMinor }), [[], warned ? ["prices"] : []], String(yearlyMinor));
  });

  await t.test("a new plan is a draft that nobody can choose, under a code of its own", async () => {
    const made = good(await create(growth({ name: "Scale Plus!", entitlements: { seats: 50, api_keys: 0 } })), 201);
    assert.deepEqual([made.code, made.name, made.status, made.number, made.draftNumber, made.currency, made.published, made.version, made.sample], ["scale-plus", "Scale Plus!", "DRAFT", 1, 1, "USD", undefined, 1, false]);
    assert.deepEqual(made.draft.contents.entitlements, { seats: 50 }, "0 and nothing are one thing");
    await assert.rejects(choose("Trial Co", { planCode: "scale-plus" }));
    assert.deepEqual(refused(await create(growth({ name: "scale PLUS!" })), 409, "NAME_TAKEN"), { name: "Another plan already uses this name." });
    refused(await create(growth({ name: "GROWTH (sample)" })), 409, "NAME_TAKEN");
    const second = good(await create(growth({ name: "Scale plus?" })), 201);
    assert.equal(second.code, "scale-plus-2");
    assert.equal(good(await create(growth({ name: "日本" })), 201).code, "plan");
    const reserved = good(await create(growth({ name: "Export" })), 201);
    assert.equal(reserved.code, "export-2", "an address of the console is no code");
    good(await discard("export-2"));
    // Two at once with one name: one is made.
    assert.deepEqual((await Promise.all([create(growth({ name: "Twin" })), create(growth({ name: "twin" }))])).map(({ status }) => status).sort(), [201, 409]);
    assert.deepEqual(good(await discard("scale-plus-2")), { planDeleted: true });
    refused(await send(viewer, "GET", "", "scale-plus-2"), 404, "NOT_FOUND");
    for (const code of ["plan", "twin"]) good(await discard(code));
    assert.equal(await count("select count(*) from billing_plans"), 4);
    assert.deepEqual((await logged("plan.create")).map(({ result, resource_id: id }) => [result, id]).filter(([, id]) => id === "scale-plus"), [["SUCCESS", "scale-plus"]]);
    assert.ok((await logged("plan.create")).some(({ result }) => result === "FAILURE"), "a refused one is recorded too");
  });

  await t.test("AC-OPS-047 two people edit one draft: the second save is refused, and nothing is lost", async () => {
    const { version } = await plan("scale-plus");
    const both = await Promise.all([save("scale-plus", growth({ name: "Scale", note: "One" }), version), save("scale-plus", growth({ name: "Scale", note: "Two" }), version)]);
    assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
    refused(both.find(({ status }) => status === 409), 409, "VERSION_CONFLICT");
    const now = await plan("scale-plus");
    assert.equal(now.draft.contents.note, both.find(({ status }) => status === 200).body.data.draft.contents.note);
    assert.deepEqual([now.name, now.version, now.draftNumber], ["Scale", version + 1, 1]);
    refused(await publish("scale-plus", "Scale", version), 409, "VERSION_CONFLICT");
    refused(await discard("scale-plus", version), 409, "VERSION_CONFLICT");
    refused(await save("scale-plus", growth({ name: "Starter (sample)" })), 409, "NAME_TAKEN");
    refused(await save("nothing", growth(), 1), 404, "NOT_FOUND");
    refused(await send(viewer, "GET", "", "NOT-A-CODE"), 404, "NOT_FOUND");
  });

  await t.test("AC-OPS-045 a draft with errors is saved but not published; with warnings it is", async () => {
    good(await save("scale-plus", growth({ name: "Scale", modules: ["leads", "whatsapp"], monthlyMinor: null, yearlyMinor: null, entitlements: { api_keys: 3 } })));
    assert.ok((await plan("scale-plus")).draft.issues.errors.length >= 5);
    const asked = stripe.http.requests.length;
    const details = refused(await publish("scale-plus", "Scale"), 409, "PLAN_NOT_PUBLISHABLE");
    assert.deepEqual(Object.keys(details).sort(), ["entitlements.api_keys", "entitlements.seats", "modules.leads", "modules.whatsapp", "prices"]);
    assert.equal(stripe.http.requests.length, asked, "Stripe is not asked for a price of it");
    good(await save("scale-plus", growth({ name: "Scale", yearlyMinor: 60_000 })));
    refused(await publish("scale-plus", "scale"), 400, "INVALID_INPUT");
    assert.equal((await plan("scale-plus")).draft.issues.warnings.length, 1);
    const done = good(await publish("scale-plus", "Scale"));
    assert.deepEqual([done.status, done.number, done.draft, done.published.publishedBy, done.published.trialDays], ["ACTIVE", 1, undefined, "Bea Billing", 14]);
    const { monthly_price_id: month, yearly_price_id: year, prices_live: live } = await stored("scale-plus", 1);
    assert.deepEqual([month, year].map((id) => { const { product, currency, unit_amount, interval } = stripe.prices.get(id); return [product, currency, unit_amount, interval]; }), [["folio_plan_scale-plus", "usd", 4900, "month"], ["folio_plan_scale-plus", "usd", 60_000, "year"]]);
    assert.deepEqual([live, stripe.products.get("folio_plan_scale-plus")], [false, "Scale"]);
    refused(await publish("scale-plus", "Scale"), 409, "NO_DRAFT");
    refused(await discard("scale-plus"), 409, "NO_DRAFT");
    assert.equal(await count("select count(*) from operator_audit_logs where after::text ~ 'price_' or details::text ~ 'price_0'"), 0, "the log names no ID of the provider");
  });

  await t.test("AC-OPS-046 a new version is for new subscribers; the others keep version, price and limits", async () => {
    await choose("Old Co", { planCode: "growth", seats: 7 });
    const before = await held("Old Co");
    good(await save("growth", growth({ name: "Growth", entitlements: { seats: 5 }, trialDays: 3 })));
    assert.equal((await plan("growth")).name, "Growth (sample)", "customers see the old name until it is published");
    assert.deepEqual((await plan("growth")).draft.changes.slice(0, 5).map(({ kind, from, to }) => [kind, from, to]), [["NAME", "Growth (sample)", "Growth"], ["DESCRIPTION", null, "For growing sales teams"], ["MONTHLY", "1500", "4900"], ["YEARLY", null, "49000"], ["TRIAL", "14", "3"]]);
    good(await publish("growth", "Growth"));
    assert.deepEqual(await held("Old Co"), before);
    await choose("Old Co", { planCode: "growth", seats: 8 });
    assert.deepEqual(await held("Old Co"), { ...before, seats: 8 }, "more seats of the same plan stay on the same version");
    await inside(spaces["Trial Co"], (tx) => subscriptions.startTrial(tx, spaces["Trial Co"]));
    assert.deepEqual([(await held("Trial Co")).number, (await held("Trial Co")).interval], [2, "MONTH"]);
    const { rows: [trial] } = await admin.query("select extract(epoch from trial_ends_at - now()) / 86400 as days from subscriptions where workspace_id = $1", [spaces["Trial Co"]]);
    assert.ok(trial.days > 2.9 && trial.days <= 3, "the trial the version says");
    assert.deepEqual(good(await viewer.call("GET", "plans-summary")), { onSale: 4, drafts: 0, subscriptions: 2, olderVersion: 1, payments: "TEST" });
    // Whoever leaves the plan and comes back gets what is on offer now.
    await choose("Over Co", { planCode: "scale-plus", interval: "YEAR", seats: 2 });
    assert.equal((await held("Over Co")).interval, "YEAR");
  });

  await t.test("AC-OPS-046 nothing changes a published version, whoever tries", async () => {
    for (const statement of [
      "update billing_plan_versions set monthly_minor = 1 where state <> 'DRAFT'", "update billing_plan_versions set entitlements = '{}' where state <> 'DRAFT'", "update billing_plan_versions set published_by = null where published_by is not null",
      "update billing_plan_versions set state = 'DRAFT', published_at = null where state = 'PUBLISHED'", "update billing_plan_versions set state = 'PUBLISHED' where state = 'SUPERSEDED'", "delete from billing_plan_versions where state = 'SUPERSEDED' and plan_code = 'starter' or state = 'PUBLISHED'",
    ]) await assert.rejects(admin.query(statement), { code: "23000" }, statement);
    await assert.rejects(appRole.query("update billing_plan_versions set state = 'SUPERSEDED'"), { code: "42501" });
  });

  await t.test("the history tells who published what and how many have it", async () => {
    const { body } = await send(viewer, "GET", "/versions", "growth");
    assert.deepEqual(body.data.map(({ number, state, publishedBy, note, subscribers }) => [number, state, publishedBy, note, subscribers]), [[2, "PUBLISHED", "Bea Billing", "First real prices", 1], [1, "SUPERSEDED", null, "From the plan file", 1]]);
    assert.ok(body.data[0].changes.some(({ kind, key, from, to }) => kind === "ENTITLEMENT" && key === "seats" && from === "10" && to === "5"));
    assert.ok(body.data[0].changes.some(({ kind, key, to }) => kind === "MODULE" && key === "api" && to === null));
    assert.deepEqual(body.data[1].changes, []);
    const people = async (query = "") => (await viewer.call("GET", `${P}/subscribers`, { path: `plans/growth/subscribers${query}` })).body;
    assert.deepEqual((await people()).data.map(({ name, number, state, interval, seats }) => [name, number, state, interval, seats]), [["Old Co", 1, "TRIALING", "MONTH", 8], ["Trial Co", 2, "TRIALING", "MONTH", 5]]);
    assert.deepEqual((await people("?number=2")).data.map(({ name }) => name), ["Trial Co"]);
    assert.deepEqual((await people("?search=old&state=TRIALING&sort=-number")).data.map(({ name }) => name), ["Old Co"]);
    assert.equal((await people("?state=ACTIVE")).total, 0);
    for (const query of ["?state=LOCKED", "?number=0", "?number=x"]) assert.equal((await people(query)).error?.code, "INVALID_INPUT", query);
    refused(await send(viewer, "GET", "/versions", "nothing"), 404, "NOT_FOUND");
    refused(await send(viewer, "GET", "/subscribers", "nothing"), 404, "NOT_FOUND");
  });

  await t.test("AC-OPS-048 when Stripe fails it stays a draft, and trying again makes no second price", async () => {
    good(await save("scale-plus", growth({ name: "Scale", note: "Dearer", monthlyMinor: 5900 })));
    const prices = stripe.prices.size;
    // The month's price is made, the year's is not; then the answer to the year's gets lost after it was made.
    stripe.http.fail.push({ when: /GET .*lookup.*year/, status: 500 });
    refused(await publish("scale-plus", "Scale"), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    assert.deepEqual([(await plan("scale-plus")).number, (await plan("scale-plus")).draftNumber, stripe.prices.size], [1, 2, prices + 1]);
    assert.equal((await stored("scale-plus", 2)).monthly_price_id, null);
    for (const failure of [{ status: 400, json: { error: { code: "parameter_invalid" } } }, { code: "TIMEOUT" }]) {
      stripe.http.fail.push({ when: /GET .*\/prices/, ...failure });
      refused(await publish("scale-plus", "Scale"), 503, "PAYMENT_PROVIDER_UNAVAILABLE");
    }
    good(await publish("scale-plus", "Scale"));
    assert.equal(stripe.prices.size, prices + 2, "one for each interval");
    assert.deepEqual((await logged("plan.publish")).slice(-4).map(({ result }) => result), ["FAILURE", "FAILURE", "FAILURE", "SUCCESS"]);
  });

  await t.test("AC-OPS-048 a draft that changes while Stripe works is not published, and two who publish at once publish once", async () => {
    good(await save("scale-plus", growth({ name: "Scale", note: "Race", monthlyMinor: 6100 })));
    const { version } = await plan("scale-plus");
    const real = stripe.http.request;
    let changed = false;
    stripe.http.request = async (...args) => {
      if (!changed) {
        changed = true;
        good(await save("scale-plus", growth({ name: "Scale", note: "Race", monthlyMinor: 6200 }), version));
      }
      return real(...args);
    };
    refused(await publish("scale-plus", "Scale", version), 409, "VERSION_CONFLICT");
    stripe.http.request = real;
    assert.equal((await plan("scale-plus")).number, 2);
    const both = await Promise.all([publish("scale-plus", "Scale", version + 1), publish("scale-plus", "Scale", version + 1)]);
    assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
    const { monthly_price_id: id } = await stored("scale-plus", 3);
    assert.equal(stripe.prices.get(id).unit_amount, 6200);
    assert.equal([...stripe.prices.values()].filter((price) => price.unit_amount === 6200).length, 1);
  });

  await t.test("AC-OPS-051 the comparison shows what is on offer, or what would be with the drafts", async () => {
    good(await save("scale-plus", growth({ name: "Scale XL", monthlyMinor: 9900 })));
    good(await create(growth({ name: "Never sold" })), 201);
    const names = async (query = "") => good(await viewer.call("GET", "plans-comparison", { path: `plans-comparison${query}` })).map(({ contents }) => contents.name);
    assert.deepEqual((await names()).sort(), ["Business (sample)", "Growth", "Scale", "Starter (sample)"]);
    assert.deepEqual((await names("?drafts=true")).sort(), ["Business (sample)", "Growth", "Never sold", "Scale XL", "Starter (sample)"]);
    refused(await viewer.call("GET", "plans-comparison", { path: "plans-comparison?drafts=1" }), 400, "INVALID_INPUT");
    good(await discard("never-sold"));
  });

  await t.test("AC-OPS-049 the default plan stays; another one goes off the offer and its subscribers continue", async () => {
    refused(await archive("growth"), 409, "DEFAULT_PLAN");
    for (const reason of ["", "Too short", "x".repeat(501), undefined]) refused(await archive("scale-plus", { reason }), 400, "INVALID_INPUT");
    const before = await held("Over Co");
    const gone = good(await archive("scale-plus"));
    assert.deepEqual([gone.status, gone.draft, gone.subscribers, gone.published.state], ["ARCHIVED", undefined, 1, "PUBLISHED"], "its draft goes too");
    assert.deepEqual(await held("Over Co"), before);
    await choose("Over Co", { planCode: "scale-plus", seats: 3 });
    assert.deepEqual(await held("Over Co"), { ...before, seats: 3 }, "and it can still change its seats");
    await assert.rejects(choose("Trial Co", { planCode: "scale-plus" }), "nobody new");
    refused(await archive("scale-plus"), 409, "PLAN_ARCHIVED");
    refused(await save("scale-plus", growth({ name: "Scale" })), 409, "PLAN_ARCHIVED");
    good(await create(growth({ name: "Only a draft" })), 201);
    refused(await archive("only-a-draft"), 409, "PLAN_NOT_PUBLISHED");
    good(await discard("only-a-draft"));
    const [entry] = (await logged("plan.archive")).filter(({ result }) => result === "SUCCESS");
    assert.deepEqual([entry.reason, entry.resource_label, entry.after], [REASON, "Scale", { status: "ARCHIVED" }]);
  });

  await t.test("prices that are missing, or are for the other mode, follow without a second publication", async () => {
    const saved = [provider.ready, provider.live];
    const pretend = (ready, live) => {
      Object.defineProperty(provider, "ready", { value: ready, configurable: true });
      Object.defineProperty(provider, "live", { value: live, configurable: true });
    };
    pretend(false, false);
    const asked = stripe.http.requests.length;
    good(await save("growth", growth({ name: "Growth", note: "Without keys", monthlyMinor: 5100, entitlements: { seats: 5 } })));
    good(await publish("growth", "Growth"));
    assert.deepEqual([stripe.http.requests.length, (await stored("growth", 3)).monthly_price_id, good(await viewer.call("GET", "plans-summary")).payments], [asked, null, "OFF"]);
    pretend(true, false);
    const prices = app.get(PlanPrices);
    stripe.http.fail.push({ when: /prices/, status: 503 });
    await prices.createMissing();
    assert.equal((await stored("growth", 3)).monthly_price_id, null, "the next round tries again");
    await prices.createMissing();
    const test = await stored("growth", 3);
    assert.deepEqual([stripe.prices.get(test.monthly_price_id).unit_amount, test.prices_live], [5100, false]);
    const made = stripe.prices.size;
    await prices.createMissing();
    assert.equal(stripe.prices.size, made, "nothing is missing any more");
    // Live keys: Stripe's live mode knows none of the prices.
    stripe.otherMode();
    pretend(true, true);
    await prices.createMissing();
    const live = await stored("growth", 3);
    assert.deepEqual([live.prices_live, stripe.prices.has(live.monthly_price_id)], [true, true]);
    assert.equal((await stored("starter", 1)).monthly_price_id, null, "a plan from the file has the prices the file names");
    pretend(...saved);
  });

  await t.test("the CSV holds the filtered plans, and the log says it was taken out", async () => {
    await liftLimits();
    const res = await viewer.call("GET", "plans/export", { path: "plans/export?status=ACTIVE&sort=-monthly" });
    const lines = res.text.replace("\uFEFF", "").trim().split("\r\n").map((line) => line.replaceAll('"', "").split(","));
    assert.deepEqual(lines[0].slice(0, 9), ["Plan", "Code", "Version", "Status", "Currency", "Price per month", "Price per year", "Trial days", "Subscribers"]);
    assert.deepEqual(lines[1].slice(0, 9), ["Growth", "growth", "3", "ACTIVE", "USD", "51.00", "490.00", "14", "2"]);
    assert.deepEqual((await logged("plan.export")).at(-1).details, { rows: 3, complete: true, filters: { status: ["ACTIVE"] } });
  });

  await t.test("the plan file is only for the first setup", async () => {
    const before = await count("select count(*) from billing_plan_versions");
    await assert.rejects(file(), (error) => /managed in the platform admin/.test(error.stderr));
    assert.equal(await count("select count(*) from billing_plan_versions"), before);
  });

  await t.test("a business past its trial counts no more, and one unlimited limit is no limit", async () => {
    await admin.query("update subscriptions set trial_ends_at = now() - interval '1 second' where workspace_id = $1", [spaces["Trial Co"]]);
    assert.equal((await plan("growth")).subscribers, 1);
    good(await save("growth", growth({ name: "Growth", modules: ["contacts", "api"], entitlements: { seats: 5, api_keys: UNLIMITED } })));
    good(await publish("growth", "Growth"));
    const { rows: [version] } = await admin.query("select (entitlements->>'api_keys') as keys from billing_plan_versions where plan_code = 'growth' and state = 'PUBLISHED'");
    assert.equal(Number(version.keys), UNLIMITED);
  });
});

// AC-OPS-050: the plans from before they had versions.
test("TC-OPS-010 AC-OPS-050 the migration makes each plan its first version and changes no subscription", async (t) => {
  const { admin, cleanup, exec } = await startStack(t, "folio_operator_plans_migration_test", { migrate: false });
  const folder = mkdtempSync(join(tmpdir(), "folio-migrations-"));
  cleanup.push(() => rmSync(folder, { recursive: true, force: true }));
  cpSync(join(root, "packages/database/migrations"), folder, { recursive: true });
  const journalPath = join(folder, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const cut = journal.entries.findIndex((entry) => entry.tag === "0090_plan_versions");
  assert.ok(cut > 0);
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, cut) }));
  const requireDb = createRequire(join(root, "packages/database/package.json"));
  const { drizzle } = requireDb("drizzle-orm/node-postgres");
  const { migrate } = requireDb("drizzle-orm/node-postgres/migrator");
  await migrate(drizzle(admin), { migrationsFolder: folder });

  await admin.query(`insert into billing_plans (code, name, interval, price_minor, currency, entitlements, sample, active, is_default, provider_price_id) values
    ('old', 'Old', 'MONTH', 900, 'EUR', '{"seats": 2}', false, false, false, null),
    ('team', 'Team', 'MONTH', 1900, 'EUR', '{"seats": 10, "api_keys": 3}', false, true, true, 'price_team'),
    ('team-year', 'Team', 'YEAR', 19000, 'EUR', '{"seats": 10}', true, true, false, 'price_year')`);
  const owner = randomUUID();
  await admin.query("insert into users (id, normalized_email, name, password_hash, verified_at) values ($1, 'm@example.test', 'M', '$argon2id$v=19$m=65536,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA', now())", [owner]);
  const spaces = [];
  for (const name of ["A", "B"]) spaces.push((await admin.query("insert into workspaces (name, currency, timezone, created_by_user_id) values ($1, 'EUR', 'UTC', $2) returning id", [name, owner])).rows[0].id);
  await admin.query("insert into subscriptions (workspace_id, plan_code, state, seats, period_ends_at) values ($1, 'team-year', 'ACTIVE', 4, now() + interval '9 days')", [spaces[0]]);
  await admin.query("insert into subscriptions (workspace_id, plan_code, state, seats, trial_ends_at, previous_plan_code, plan_changed_at) values ($1, 'old', 'TRIALING', 1, now() + interval '3 days', 'team', now())", [spaces[1]]);
  const kept = "select workspace_id, plan_code, state, seats, trial_ends_at, period_ends_at, previous_plan_code, plan_changed_at, version from subscriptions order by workspace_id";
  const columns = (await admin.query("select 1 from information_schema.columns where table_name = 'subscriptions' and column_name = 'version'")).rowCount ? kept : kept.replace(", version", "");
  const before = (await admin.query(columns)).rows;

  await exec(process.execPath, ["packages/database/dist/migrate.js"], { cwd: root });
  assert.deepEqual((await admin.query(columns)).rows, before);
  const { rows } = await admin.query("select plan_code, number, state, name, monthly_minor, yearly_minor, entitlements, sample, monthly_price_id, yearly_price_id, trial_days, cardinality(modules) as modules, published_by from billing_plan_versions order by plan_code");
  assert.deepEqual(rows.map((row) => Object.values(row)), [
    ["old", 1, "PUBLISHED", "Old", 900, null, { seats: 2 }, false, null, null, null, 13, null],
    ["team", 1, "PUBLISHED", "Team", 1900, null, { seats: 10, api_keys: 3 }, false, "price_team", null, null, 13, null],
    ["team-year", 1, "PUBLISHED", "Team", null, 19000, { seats: 10 }, true, null, "price_year", null, 13, null],
  ]);
  const held = await admin.query("select s.plan_code, v.plan_code as version_of, s.interval, p.plan_code as previous from subscriptions s join billing_plan_versions v on v.id = s.plan_version_id left join billing_plan_versions p on p.id = s.previous_plan_version_id order by s.plan_code");
  assert.deepEqual(held.rows, [{ plan_code: "old", version_of: "old", interval: "MONTH", previous: "team" }, { plan_code: "team-year", version_of: "team-year", interval: "YEAR", previous: null }]);
});
