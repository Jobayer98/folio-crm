import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { rangeOf } from "../dist/operator-console/periods.js";
import { SubscriptionStatistics } from "../dist/operator-console/subscription-statistics.js";
import { HealthMonitor } from "../dist/platform/public.js";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";

const DAY = 86_400_000;
const dayOf = (time) => new Date(time).toISOString().slice(0, 10);

test("the days of the overview are whole, in UTC, and compared with as many before them", () => {
  const now = new Date("2026-03-01T00:00:00.000Z");
  const read = (query) => {
    const { from, to, days, before, current } = rangeOf(query, now);
    return [from, to, days, dayOf(before), current];
  };
  assert.deepEqual(read({}), ["2026-01-31", "2026-03-01", 30, "2026-01-01", true]);
  assert.deepEqual(read({ from: "2026-02-01", to: "2026-02-28" }), ["2026-02-01", "2026-02-28", 28, "2026-01-04", false]);
  assert.deepEqual(read({ from: "2024-02-29", to: "2024-02-29" }), ["2024-02-29", "2024-02-29", 1, "2024-02-28", false]);
  assert.deepEqual(read({ from: "2026-03-01", to: "2099-01-01" }), ["2026-03-01", "2026-03-01", 1, "2026-02-28", true], "an end to come is today");
  assert.deepEqual(read({ to: "2026-02-10" }), ["2026-01-12", "2026-02-10", 30, "2025-12-13", false]);
  assert.throws(() => rangeOf({ from: "2026-03-02" }, now), (error) => error.getStatus() === 400);
});

// TC-OPS-009: every figure is worked out here a second time, from the list the test wrote into the database.
test("TC-OPS-009 the overview against known data", async (t) => {
  const { app, admin, browser, operator, entries, user, workspace, liftLimits } = await startConsole(t, "folio_operator_overview_test");
  const superAdmin = await operator("Super Admin", "Mina Hart");
  const support = await operator("Support Admin");
  const billing = await operator("Billing Admin");
  const operations = await operator("Operations Admin");
  const viewer = await operator("Read-only Admin");

  const now = Date.now();
  const midnight = Date.parse(dayOf(now));
  const monthStart = (back) => Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth() - back, 1);
  const olga = await user("Olga Owner", "olga@northwind.test");
  await admin.query("update users set created_at = now() - interval '800 days', last_active_at = now() where id = $1", [olga.id]);
  const idle = await user("Ida Idle", "ida@northwind.test");
  await admin.query("update users set created_at = now() - interval '800 days', last_active_at = now() - interval '45 days' where id = $1", [idle.id]);
  await user("Nia Never", "nia@fabrikam.test");

  // Registered at the edges of days, ranges and months; some are gone since.
  const lives = [
    { name: "Today", registered: now - 1000 },
    { name: "Midnight", registered: midnight },
    { name: "Before midnight", registered: midnight - 1 },
    { name: "First of 30 days", registered: midnight - 29 * DAY },
    { name: "Just before 30 days", registered: midnight - 29 * DAY - 1 },
    { name: "Month begins", registered: monthStart(1) },
    { name: "Month ends", registered: monthStart(1) - 1 },
    { name: "Eleven months", registered: monthStart(11) },
    { name: "Before the chart", registered: monthStart(11) - 1 },
    { name: "Old", registered: midnight - 700 * DAY },
    { registered: midnight - 500 * DAY, erased: midnight - 10 * DAY },
    { registered: midnight - 5 * DAY, erased: midnight - 2 * DAY },
    { registered: midnight - 600 * DAY, erased: monthStart(2) },
    { registered: midnight - 600 * DAY, erased: monthStart(2) - 1 },
  ];
  const spaces = {};
  for (const life of lives) {
    const registered = new Date(life.registered);
    if (life.erased) await admin.query("insert into erasure_ledger (workspace_id, registered_at, requested_at, started_at, completed_at) values ($1, $2, $2, $3, $3)", [randomUUID(), registered, new Date(life.erased)]);
    else {
      spaces[life.name] = await workspace(life.name, [{ user: olga, role: "OWNER" }]);
      await admin.query("update workspaces set created_at = $2 where id = $1", [spaces[life.name].id, registered]);
    }
  }
  // An erasure that has begun but not ended: the business is still there, and is counted once.
  await admin.query("insert into erasure_ledger (workspace_id, registered_at, requested_at, started_at) values ($1, now(), now(), now())", [spaces.Old.id]);

  const get = async (query = "", who = superAdmin) => {
    const res = await who.call("GET", "overview", { path: `overview${query}` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data;
  };
  const within = (time, [start, end]) => time !== undefined && time >= start && time < end;
  const there = (time) => lives.filter(({ registered, erased }) => registered < time && (erased === undefined || erased >= time)).length;
  const ranges = [
    ["", 30], [`?from=${dayOf(midnight - 6 * DAY)}`, 7], [`?from=${dayOf(midnight - 89 * DAY)}`, 90], [`?from=${dayOf(midnight - 364 * DAY)}&to=${dayOf(midnight)}`, 365],
    [`?from=${dayOf(midnight - 1)}&to=${dayOf(midnight - 1)}`, 1, midnight], [`?from=${dayOf(monthStart(2))}&to=${dayOf(monthStart(1) - 1)}`, (monthStart(1) - monthStart(2)) / DAY, monthStart(1)],
  ].map(([query, days, end = midnight + DAY]) => ({ query, days, now: [end - days * DAY, end], before: [end - 2 * days * DAY, end - days * DAY] }));

  await t.test("AC-OPS-042 businesses, registrations and their change, for each range", async () => {
    for (const range of ranges) {
      const { businesses, range: days } = await get(range.query);
      const { total, registered } = businesses;
      assert.equal(days.days, range.days, range.query);
      assert.deepEqual([days.from, days.to, days.comparedFrom, days.comparedTo], [dayOf(range.now[0]), dayOf(range.now[1] - 1), dayOf(range.before[0]), dayOf(range.before[1] - 1)]);
      assert.deepEqual(total, { value: there(range.now[1]), before: there(range.now[0]) }, `total ${range.query}`);
      const count = (span) => lives.filter((life) => within(life.registered, span)).length;
      assert.deepEqual(registered, { value: count(range.now), before: count(range.before) }, `registered ${range.query}`);
    }
  });

  await t.test("AC-OPS-042 businesses gained and lost fall into the month in which they came and went, in UTC", async () => {
    const { months } = (await get()).businesses;
    assert.equal(months.length, 12);
    for (const [index, month] of months.entries()) {
      const span = [monthStart(11 - index), monthStart(10 - index)];
      assert.deepEqual(month, { month: dayOf(span[0]).slice(0, 7), gained: lives.filter(({ registered }) => within(registered, span)).length, lost: lives.filter(({ erased }) => within(erased, span)).length });
    }
  });

  await t.test("AC-OPS-042 active businesses come from the daily counts, and what nobody counted is not zero", async () => {
    assert.deepEqual((await get()).businesses.active, { value: 0, before: null });
    const noted = async (name, day, activity) =>
      admin.query("insert into workspace_statistics (workspace_id, day, members, contacts, companies, leads, deals, storage_bytes, automation_rules, api_keys, last_activity_at) values ($1, $2, 1, 0, 0, 0, 0, 0, 0, 0, $3)", [spaces[name].id, dayOf(day), activity && new Date(activity)]);
    await noted("Old", midnight - 70 * DAY, midnight - 71 * DAY);
    await noted("Old", midnight - 40 * DAY, midnight - 41 * DAY);
    await noted("Old", midnight, midnight - 41 * DAY);
    await noted("Month ends", midnight, midnight - 29 * DAY);
    await noted("Today", midnight, midnight - 29 * DAY - 1);
    await noted("Midnight", midnight, null);
    assert.deepEqual((await get()).businesses.active, { value: 1, before: 2 });
    assert.deepEqual((await get(`?from=${dayOf(midnight - 89 * DAY)}`)).businesses.active, { value: 3, before: null }, "the time before was not counted");
    assert.deepEqual((await get(`?from=${dayOf(midnight - 41 * DAY)}&to=${dayOf(midnight - 41 * DAY)}`)).businesses.active, { value: 1, before: 0 });
    assert.equal((await get(`?from=${dayOf(midnight - 200 * DAY)}&to=${dayOf(midnight - 190 * DAY)}`)).businesses.active.value, null);
  });

  const plans = { basic: ["Basic", "MONTH", 1900, "EUR"], yearly: ["Yearly", "YEAR", 10000, "EUR"], dollar: ["Dollar", "MONTH", 2500, "USD"], unused: ["Unused", "MONTH", 100, "GBP"] };
  const subscribe = (name, plan, state, seats, { trial = null, period = null, grace = null } = {}) =>
    subscribeTo(admin, spaces[name].id, plan, state, { seats, trial, period, grace });
  const later = (days) => new Date(now + days * DAY);

  await t.test("without a subscription there is no currency, and no made-up amount", async () => {
    const { subscriptions, revenue } = await get();
    assert.deepEqual(revenue, { currencies: [], plans: [] });
    assert.deepEqual([subscriptions.active, subscriptions.plans], [{ value: null, before: null }, []], "without plans nothing was measured");
  });

  await t.test("AC-OPS-042 subscriptions and MRR: seats, yearly prices by twelve, what is over left out, currencies apart", async () => {
    for (const [code, [name, interval, price, currency]] of Object.entries(plans)) await sellPlan(admin, { code, name, interval, price, currency });
    await subscribe("Today", "basic", "ACTIVE", 3);
    await subscribe("Midnight", "yearly", "ACTIVE", 7);
    await subscribe("Before midnight", "yearly", "PAST_DUE", 1, { grace: later(3) });
    await subscribe("First of 30 days", "dollar", "CANCELING", 2, { period: later(4) });
    await subscribe("Just before 30 days", "dollar", "PAST_DUE", 1, { grace: later(-1) });
    await subscribe("Month begins", "basic", "TRIALING", 5, { trial: later(2.9) });
    await subscribe("Month ends", "basic", "TRIALING", 5, { trial: later(3.1) });
    await subscribe("Eleven months", "basic", "TRIALING", 5, { trial: later(-1) });
    await subscribe("Before the chart", "basic", "LOCKED", 5);
    // Open invoices of past-due subscriptions are what is unpaid; paid ones and those of others are not.
    for (const [name, number, status, due] of [["Before midnight", 1, "OPEN", 7000], ["Before midnight", 2, "OPEN", 500], ["Before midnight", 3, "PAID", 0], ["Today", 4, "OPEN", 900]]) {
      await admin.query("insert into billing_invoices (workspace_id, provider_invoice_id, status, currency, subtotal_minor, discount_minor, total_minor, due_minor, lines, attempts, issued_at) values ($1, 'in_' || $2::int, $3, 'EUR', 10000, 0, 10000, $4, '[]', 1, now())", [spaces[name].id, number, status, due]);
    }
    const { subscriptions, revenue, attention } = await get();
    assert.deepEqual([subscriptions.active, subscriptions.trialing, subscriptions.pastDue].map(({ value }) => value), [3, 2, 1]);
    assert.deepEqual(subscriptions.plans.map(({ code, active, trialing, pastDue, trialsEnding }) => [code, active, trialing, pastDue, trialsEnding]), [["basic", 1, 2, 0, 1], ["dollar", 1, 0, 0, 0], ["yearly", 1, 0, 1, 0]]);
    // 3 × 19.00 and 8 × 100.00 / 12 in euro; 2 × 25.00 in dollars.
    assert.deepEqual(revenue.currencies.map(({ currency, mrr, pastDueMinor }) => [currency, mrr.value, pastDueMinor]), [["EUR", 5700 + 6667, 7500], ["USD", 5000, 0]]);
    assert.deepEqual(revenue.plans, [{ code: "basic", currency: "EUR", mrrMinor: 5700 }, { code: "dollar", currency: "USD", mrrMinor: 5000 }, { code: "yearly", currency: "EUR", mrrMinor: 6667 }]);
    assert.deepEqual([attention.pastDue, attention.trialsEnding], [1, 1]);
  });

  await t.test("AC-OPS-042 the worker notes each day, and the past is told from its notes", async () => {
    const notes = app.get(SubscriptionStatistics);
    await Promise.all([notes.round(), notes.round()]);
    const { rows } = await admin.query("select plan_code, day::text, trialing, active, past_due, mrr_minor from subscription_statistics order by plan_code");
    assert.deepEqual(rows.map((row) => [row.plan_code, row.day, row.trialing, row.active, row.past_due, Number(row.mrr_minor)]), [
      ["basic", dayOf(now), 2, 1, 0, 5700], ["dollar", dayOf(now), 0, 1, 0, 5000], ["unused", dayOf(now), 0, 0, 0, 0], ["yearly", dayOf(now), 0, 1, 1, 6667],
    ]);
    // The last note of a day counts, and a plan that lost its subscribers drops to zero.
    await admin.query("update subscriptions set state = 'LOCKED' where plan_code = 'dollar'");
    await notes.round();
    assert.equal(Number((await admin.query("select mrr_minor from subscription_statistics where plan_code = 'dollar'")).rows[0].mrr_minor), 0);
    await admin.query("update subscriptions set state = 'CANCELING' where workspace_id = $1", [spaces["First of 30 days"].id]);

    const note = (time, plan, currency, active, mrr) => admin.query("insert into subscription_statistics (day, plan_code, currency, trialing, active, past_due, mrr_minor) values ($1, $2, $3, 4, $4, 0, $5) on conflict (day, plan_code) do update set mrr_minor = excluded.mrr_minor", [dayOf(time), plan, currency, active, mrr]);
    await note(midnight - 30 * DAY, "basic", "EUR", 2, 3800);
    await note(midnight - 30 * DAY, "yearly", "EUR", 1, 833);
    await note(monthStart(3) - 1, "basic", "EUR", 1, 1900);
    await note(monthStart(3) - 1 - 5 * DAY, "basic", "EUR", 9, 9999);
    const { subscriptions, revenue } = await get();
    assert.deepEqual(subscriptions.active, { value: 3, before: 3 });
    assert.deepEqual(subscriptions.trialing, { value: 2, before: 8 });
    const [euro, dollar] = revenue.currencies;
    assert.deepEqual([euro.mrr, dollar.mrr], [{ value: 12367, before: 4633 }, { value: 5000, before: 0 }]);
    const month = (time) => euro.months.find((row) => row.month === dayOf(time).slice(0, 7)).mrrMinor;
    assert.equal(euro.months.length, 12);
    assert.equal(month(now), 12367, "this month is as of now");
    assert.equal(month(monthStart(3) - 1), 1900, "a month is its last note");
    assert.equal(month(monthStart(11)), null, "a month without a note is not zero");
    const past = await get(`?from=${dayOf(midnight - 35 * DAY)}&to=${dayOf(midnight - 30 * DAY)}`);
    assert.deepEqual([past.subscriptions.active.value, past.revenue.currencies[0].mrr.value, past.subscriptions.active.before], [3, 4633, null]);
  });

  await t.test("AC-OPS-042 users: everyone there is, and those active in a range that reaches today", async () => {
    assert.deepEqual((await get()).users, { total: 3, active: 1 });
    assert.deepEqual((await get(`?from=${dayOf(midnight - 89 * DAY)}`)).users, { total: 3, active: 2 });
    assert.deepEqual((await get(`?from=${dayOf(midnight - 60 * DAY)}&to=${dayOf(midnight - 40 * DAY)}`)).users, { total: 2, active: null }, "only the last activity is kept");
  });

  await t.test("AC-OPS-042 what needs attention, the state of the service and the latest lists", async () => {
    let data = await get();
    assert.deepEqual([data.health.status, data.attention.incidents, data.attention.deadJobs], ["UNKNOWN", [], 0], "nothing measured is not healthy");
    await app.get(HealthMonitor).round("api", new Date(Math.floor(now / 300_000) * 300_000));
    await admin.query("insert into incidents (component, title, status, started_at, resolved_at) values ('email', 'The email provider is not answering', 'INVESTIGATING', now(), null), ('web', 'Over', 'RESOLVED', now(), now())");
    data = await get();
    assert.deepEqual(data.attention.incidents.map(({ title, status }) => [title, status]), [["The email provider is not answering", "INVESTIGATING"]]);
    assert.equal(data.health.components.find(({ id }) => id === "postgres").state, "OPERATIONAL");
    assert.deepEqual(data.latestBusinesses.map(({ name }) => name).slice(0, 3), ["Today", "Midnight", "Before midnight"]);
    assert.equal(data.latestBusinesses.length, 6);
    await superAdmin.call("PUT", "me/preferences", { body: { incidents: true, disputes: true, accessDecisions: true, weeklySummary: false } });
    const { latestActions } = await get();
    assert.deepEqual([latestActions[0].operatorName, latestActions[0].action, latestActions[0].result], ["Mina Hart", "operator.set-preferences", "SUCCESS"]);
    assert.ok(latestActions.length <= 6 && latestActions.every(({ action }) => !["session.start", "session.end"].includes(action)));
  });

  await t.test("AC-OPS-043 a part that a role does not include is not in the answer", async () => {
    const all = ["attention", "businesses", "generatedAt", "health", "latestActions", "latestBusinesses", "range", "revenue", "subscriptions", "users"];
    const expected = [
      [superAdmin, []], [viewer, []], [support, ["revenue"]], [billing, ["health"]], [operations, ["revenue", "subscriptions"]],
    ];
    for (const [who, missing] of expected) assert.deepEqual(Object.keys(await get("", who)).sort(), all.filter((key) => !missing.includes(key)), who.name);
    const text = JSON.stringify(await get("", support));
    assert.doesNotMatch(text, /mrr|minor|EUR|USD|12367|5700/i);
    assert.deepEqual(Object.keys((await get("", billing)).attention).sort(), ["accessRequests", "pastDue", "trialsEnding", "unassignedTickets"]);
    assert.deepEqual(Object.keys((await get("", operations)).attention).sort(), ["deadJobs", "incidents"]);
    // A role with nothing of it still gets an answer.
    const { rows: [role] } = await admin.query("insert into operator_roles (name, description, permissions) values ('Writer', 'Emails only', '{content.view}') returning id");
    await admin.query("update operators set role_id = $1 where id = $2", [role.id, operations.id]);
    assert.deepEqual(Object.keys(await get("", operations)).sort(), ["attention", "generatedAt", "range"]);
    const denied = await operations.call("GET", "platform-status");
    assert.deepEqual([denied.status, denied.code], [403, "OPERATOR_FORBIDDEN"]);
    assert.deepEqual((await operations.call("GET", "search", { path: "search?search=olga" })).body.data, {});
  });

  await t.test("the CSV has the figures of the role, amounts per currency, and is logged", async () => {
    const read = async (who) => (await who.call("GET", "overview/export")).text.replace("\uFEFF", "").trim().split("\r\n");
    const lines = await read(viewer);
    assert.equal(lines[0], `Figure,${dayOf(midnight - 29 * DAY)} to ${dayOf(now)},${dayOf(midnight - 59 * DAY)} to ${dayOf(midnight - 30 * DAY)}`);
    assert.ok(lines.includes("MRR (EUR),123.67,46.33") && lines.includes("MRR (USD),50,0"), lines.join("\n"));
    assert.ok(!(await read(support)).some((line) => line.startsWith("MRR")));
    const [entry] = await entries("action = 'overview.export' and operator_id = $1", [viewer.id]);
    assert.deepEqual([entry.result, entry.details.rows, entry.details.to], ["SUCCESS", lines.length - 1, dayOf(now)]);
  });

  await t.test("impossible days are refused by name, and a stranger gets nothing", async () => {
    for (const query of ["?from=2026-02-30", "?from=2026-02-02&to=2026-02-01", "?from=2999-01-01", "?from=0001-01-01", "?to=1999-12-31", "?range=30", "?from=2026-01-01&from=2026-01-02"]) {
      for (const path of ["overview", "overview/export"]) {
        const res = await viewer.call("GET", path, { path: `${path}${query}` });
        assert.deepEqual([res.status, res.code], [400, "INVALID_INPUT"], query);
      }
    }
    const stranger = await browser();
    for (const path of ["overview", "overview/export", "platform-status", "search", "notifications"]) assert.equal((await stranger.call("GET", path)).status, 401, path);
  });

  await t.test("AC-OPS-013 the search finds businesses and users, as far as the role sees them", async () => {
    await admin.query("update workspaces set name = '100% Olga' where id = $1", [spaces.Old.id]);
    const find = async (text, who = viewer) => (await who.call("GET", "search", { path: `search?search=${encodeURIComponent(text)}` })).body;
    const both = (await find("OLGA")).data;
    assert.deepEqual(both.users, [{ id: olga.id, name: "Olga Owner", email: "olga@northwind.test", status: "ACTIVE" }]);
    assert.equal(both.businesses.length, 5, "the first five, all owned by olga@");
    assert.deepEqual((await find("0%")).data.businesses.map(({ name }) => name), ["100% Olga"], "a wildcard is text");
    assert.deepEqual((await find(olga.id)).data, { businesses: [], users: both.users, plans: [], invoices: [], tickets: [] });
    assert.deepEqual((await find("DOLL")).data, { businesses: [], users: [], plans: [{ code: "dollar", name: "Dollar", status: "ACTIVE" }], invoices: [], tickets: [] });
    assert.equal((await find("DOLL", operations)).data.plans, undefined, "a role that does not see plans");
    assert.equal((await find("DOLL", support)).data.invoices, undefined, "a role that does not see invoices");
    assert.deepEqual((await find("nobody at all")).data, { businesses: [], users: [], plans: [], invoices: [], tickets: [] });
    for (const text of ["", " ", "o", " o ", "x".repeat(101)]) assert.equal((await find(text)).error?.code, "INVALID_INPUT", JSON.stringify(text));
    assert.equal((await viewer.call("GET", "search")).status, 400);
  });

  await t.test("the state above every page says what is open", async () => {
    const { data } = (await support.call("GET", "platform-status")).body;
    assert.deepEqual([data.openIncidents, data.deadJobs], [1, 0]);
    assert.ok(["UNKNOWN", "DOWN", "DEGRADED"].includes(data.status), "the worker does not run here");
    assert.ok(data.checkedAt);
  });

  await t.test("a page that refreshes by itself does not keep a forgotten session open", async () => {
    const seen = async () => (await admin.query("select last_seen_at from operator_sessions where operator_id = $1 and revoked_at is null", [viewer.id])).rows[0].last_seen_at.getTime();
    const wind = (minutes) => admin.query("update operator_sessions set last_seen_at = now() - make_interval(mins => $2) where operator_id = $1", [viewer.id, minutes]);
    await wind(20);
    const before = await seen();
    assert.equal((await viewer.call("GET", "notifications", { headers: { "X-Folio-Unattended": "1" } })).status, 200);
    assert.equal(await seen(), before);
    // A change is somebody's doing, whatever it says.
    assert.equal((await viewer.call("POST", "notifications/read", { body: { until: new Date().toISOString() }, headers: { "X-Folio-Unattended": "1" } })).status, 204);
    assert.ok((await seen()) > before);
    await wind(31);
    const over = await viewer.call("GET", "notifications", { headers: { "X-Folio-Unattended": "1" } });
    assert.deepEqual([over.status, over.code], [401, "SESSION_EXPIRED"]);
    await liftLimits();
  });
});
