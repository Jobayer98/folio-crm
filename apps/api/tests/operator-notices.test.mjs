import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Notices, summaryWeek } from "../dist/operator-console/notices.js";
import { Jobs, JobQueues, OutboxRelay, Purges } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";

const HOUR = 3_600_000;

test("a week's summary is due on Monday at 07:00 UTC", () => {
  const week = (time) => summaryWeek(new Date(time));
  assert.equal(week("2026-12-21T06:59:59.999Z"), "2026-12-07");
  assert.equal(week("2026-12-21T07:00:00.000Z"), "2026-12-14");
  assert.equal(week("2026-12-27T23:59:59.999Z"), "2026-12-14");
  assert.equal(week("2027-01-04T07:00:00.000Z"), "2026-12-28");
});

// TC-OPS-009: what administrators are told, each once, with a real worker and mail server.
test("TC-OPS-009 notices to administrators", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { admin, app, count, mail, operator, user, workspace, cleanup, redisContainer } = await startConsole(t, "folio_operator_notices_test", { mail: true });
  const worker = await startWorker({ relayIntervalMs: HOUR, reconcileIntervalMs: HOUR, retryBaseMs: 30 });
  cleanup.push(() => worker.close());
  const notices = worker.get(Notices);
  const relay = worker.get(OutboxRelay);

  const mina = await operator("Super Admin", "Mina Hart");
  const support = await operator("Support Admin");
  const billing = await operator("Billing Admin");
  const { rows: [writer] } = await admin.query("insert into operator_roles (name, description, permissions) values ('Writer', 'Emails only', '{content.view}') returning id");
  const other = await operator("Read-only Admin");
  await admin.query("update operators set role_id = $1 where id = $2", [writer.id, other.id]);
  const left = await operator("Super Admin", "Lee Left");
  await admin.query("update operators set status = 'SUSPENDED' where id = $1", [left.id]);

  const read = async (who) => {
    const res = await who.call("GET", "notifications");
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data;
  };
  const told = async (kind, subject) => (await admin.query("select operator_id from operator_notifications where kind = $1 and ($2::text is null or subject like $2) order by operator_id", [kind, subject ?? null])).rows.map((row) => row.operator_id);
  const only = (...who) => who.map(({ id }) => id).sort();
  const mark = (who, body) => who.call("POST", "notifications/read", { body });
  const until = async (what, check, ms = 20_000) => {
    const end = Date.now() + ms;
    for (;;) {
      const value = await check();
      if (value) return value;
      if (Date.now() > end) assert.fail(`Never happened: ${what}`);
      await delay(50);
    }
  };
  const olga = await user("Olga Owner");
  const north = await workspace("Northwind Studio", [{ user: olga, role: "OWNER" }]);
  const ancient = await workspace("Ancient", [{ user: olga, role: "OWNER" }]);
  await admin.query("update workspaces set created_at = now() - interval '4 days' where id = $1", [ancient.id]);

  await t.test("AC-OPS-044 a new business is told once to each who may see businesses, however many workers look", async () => {
    await Promise.all([notices.round(), app.get(Notices).round(), notices.round()]);
    await notices.round();
    assert.deepEqual(await told("NEW_BUSINESS"), only(mina, support, billing), "one each, and none for the old business");
    const { items } = await read(support);
    const item = items.find(({ kind }) => kind === "NEW_BUSINESS");
    assert.deepEqual([item.label, item.target, item.readAt], ["Northwind Studio", north.id, null]);
    assert.deepEqual(await read(other), { unread: 0, items: [] }, "a role without the permission");
    assert.equal((await left.call("GET", "notifications")).status, 401);
  });

  await t.test("AC-OPS-044 a failed payment is told to those who see billing, and the next failure again", async () => {
    await sellPlan(admin, { code: "basic", name: "Basic", price: 1900 });
    await subscribeTo(admin, north.id, "basic", "PAST_DUE", { grace: new Date(Date.now() + 3 * 86_400_000) });
    await notices.round();
    await notices.round();
    assert.deepEqual(await told("PAYMENT_FAILED"), only(mina, billing));
    await admin.query("update subscriptions set state = 'ACTIVE', grace_ends_at = null");
    await notices.round();
    await admin.query("update subscriptions set state = 'PAST_DUE', grace_ends_at = now() + interval '9 days'");
    await notices.round();
    assert.equal((await told("PAYMENT_FAILED")).length, 4);
  });

  await t.test("AC-OPS-044 an incident is told once, and by email to those who want it", async () => {
    const wants = async (who, incidents) => assert.equal((await who.call("PUT", "me/preferences", { body: { incidents, disputes: true, accessDecisions: true, weeklySummary: false } })).status, 200);
    await wants(support, false);
    const { rows: [incident] } = await admin.query("insert into incidents (component, title, status, started_at) values ('redis', 'Redis is not answering', 'INVESTIGATING', now()) returning id");
    await admin.query("insert into incidents (component, title, status, started_at, resolved_at) values ('web', 'Long ago', 'RESOLVED', now() - interval '5 days', now() - interval '4 days')");
    await Promise.all([notices.round(), notices.round()]);
    assert.deepEqual(await told("INCIDENT"), only(mina, support));
    const item = (await read(support)).items[0];
    assert.deepEqual([item.kind, item.label, item.target], ["INCIDENT", "Redis is not answering", incident.id]);
    await relay.relayOnce();
    const [message] = await until("the email", async () => { const found = await mail.messages(mina.email); return found.length && found; });
    assert.equal(message.Subject, "Incident: Redis is not answering");
    assert.ok(message.Text.includes(`/health?incident=${incident.id}`), message.Text);
    await notices.round();
    await relay.relayOnce();
    await until("the event is done", async () => (await count("select count(*) from processed_events where handler = 'operator.notice-email'")) === 1);
    assert.deepEqual([(await mail.messages(mina.email)).length, (await mail.messages(support.email)).length, (await mail.messages(billing.email)).length], [1, 0, 0]);
  });

  await t.test("an email that is no longer wanted by the role is not sent", async () => {
    await admin.query("insert into incidents (component, title, status, started_at) values ('web', 'The web app is not answering', 'INVESTIGATING', now())");
    await admin.query("update operators set preferences = preferences || '{\"incidents\": true}' where id = $1", [support.id]);
    await notices.round();
    const { rows: [role] } = await admin.query("select role_id from operators where id = $1", [support.id]);
    await admin.query("update operators set role_id = $1 where id = $2", [writer.id, support.id]);
    await relay.relayOnce();
    await until("both events are done", async () => (await count("select count(*) from processed_events where handler = 'operator.notice-email'")) === 3);
    assert.equal((await mail.messages(support.email)).length, 0);
    assert.deepEqual(await read(support), { unread: 0, items: [] }, "what the role lost is hidden with it");
    await admin.query("update operators set role_id = $1 where id = $2", [role.role_id, support.id]);
  });

  await t.test("AC-OPS-044 dead jobs are told once a day for each kind, and other sources are told while the queues are away", async () => {
    for (const process of [app, worker]) for (const name of ["test.dead", "test.other"]) process.get(Jobs).handle({ name, run: async () => { throw new Error("No"); } });
    const queues = app.get(JobQueues);
    for (const [name, jobs] of [["test.dead", 5], ["test.other", 1]]) for (let n = 0; n < jobs; n += 1) await queues.queue("jobs").add(name, {}, { attempts: 1, jobId: `${name}-${n}` });
    await until("six dead jobs", async () => (await queues.queue("jobs").getJobCountByTypes("failed")) >= 6);
    await notices.round();
    await notices.round();
    assert.deepEqual(await told("DEAD_JOB", "jobs test.dead %"), only(mina, support));
    assert.deepEqual(await told("DEAD_JOB", "jobs test.other %"), only(mina, support));
    const item = (await read(mina)).items.find(({ kind, label }) => kind === "DEAD_JOB" && label === "test.dead");
    assert.equal(item.target, null);
  });

  const suspension = async (id, action, more) => {
    const version = (await mina.call("GET", "businesses/{businessId}", { path: `businesses/${id}` })).body.data.version;
    const res = await mina.call("POST", `businesses/{businessId}/${action}`, { path: `businesses/${id}/${action}`, body: { version, reason: "Sent mail to a bought list.", ...more } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  };
  await t.test("a suspension and a reactivation are told, also though the business stands still", async () => {
    await suspension(north.id, "suspend", { category: "OTHER", confirmName: "Northwind Studio" });
    await relay.relayOnce();
    await until("the suspension", async () => (await told("BUSINESS_SUSPENDED")).length === 3);
    await suspension(north.id, "reactivate");
    await relay.relayOnce();
    await until("the reactivation", async () => (await told("BUSINESS_REACTIVATED")).length === 3);
    const { rows } = await admin.query("select type, workspace_id, payload from outbox_events where type like 'tenancy.workspace-%' order by occurred_at");
    assert.deepEqual(rows.map(({ type }) => type), ["tenancy.workspace-suspended", "tenancy.workspace-reactivated"]);
    for (const row of rows) assert.deepEqual([row.workspace_id, row.payload], [north.id, { workspaceId: north.id }], "neither the reason nor the category leaves the console");
    // A refused suspension tells nobody.
    const refused = await mina.call("POST", "businesses/{businessId}/suspend", { path: `businesses/${north.id}/suspend`, body: { version: 999, category: "OTHER", reason: "Sent mail to a bought list.", confirmName: "Northwind Studio" } });
    assert.equal(refused.status, 409);
    assert.equal(await count("select count(*) from outbox_events where type = 'tenancy.workspace-suspended'"), 1);
  });

  await t.test("the weekly summary comes once a week, by email only to those who chose it", async () => {
    assert.deepEqual(await told("WEEKLY_SUMMARY"), only(mina, support, billing));
    assert.equal((await mina.call("PUT", "me/preferences", { body: { incidents: true, disputes: true, accessDecisions: true, weeklySummary: true } })).status, 200);
    const next = new Date(Date.now() + 7 * 24 * HOUR);
    await notices.round(next);
    await notices.round(next);
    assert.equal((await told("WEEKLY_SUMMARY")).length, 6);
    await relay.relayOnce();
    const message = await until("the summary", async () => (await mail.messages(mina.email)).find(({ Subject }) => Subject.startsWith("Folio in the week from")));
    assert.match(message.Text, /Businesses: \d+/);
    assert.match(message.Text, /\/overview\?date=custom&from=\d{4}-\d\d-\d\d&to=\d{4}-\d\d-\d\d/);
    assert.equal((await mail.messages(billing.email)).length, 0);
  });

  await t.test("AC-OPS-044 a dispute is told while an answer is awaited, and again when a question becomes a dispute", async () => {
    const ben = await operator("Billing Admin", "Ben Quiet");
    assert.equal((await ben.call("PUT", "me/preferences", { body: { incidents: true, disputes: false, accessDecisions: true, weeklySummary: false } })).status, 200);
    const { rows: [invoice] } = await admin.query("insert into billing_invoices (workspace_id, provider_invoice_id, status, currency, subtotal_minor, discount_minor, total_minor, due_minor, lines, attempts, issued_at) values ($1, 'in_disputed', 'PAID', 'USD', 2000, 0, 2000, 0, '[]', 1, now()) returning id", [north.id]);
    const { rows: [payment] } = await admin.query("insert into billing_payments (workspace_id, provider_charge_id, invoice_id, status, currency, amount_minor, occurred_at) values ($1, 'ch_disputed', $2, 'SUCCEEDED', 'USD', 2000, now()) returning id", [north.id, invoice.id]);
    // The dispute of 5 days ago is older than other news may be, and still needs an answer.
    const dispute = async (name, state, respondBy) => (await admin.query("insert into billing_disputes (workspace_id, payment_id, provider_dispute_id, state, currency, amount_minor, reason, respond_by, opened_at) values ($1, $2, $3, $4, 'USD', 1950, 'fraudulent', $5, now() - interval '5 days') returning id", [north.id, payment.id, name, state, respondBy])).rows[0].id;
    const due = new Date("2099-03-07T02:05:00Z");
    const asked = await dispute("du_asked", "INQUIRY", due);
    for (const [name, state, respondBy] of [["du_answered", "OPEN", null], ["du_late", "OPEN", new Date(Date.now() - HOUR)], ["du_lost", "LOST", due], ["du_won", "WON", due], ["du_closed", "CLOSED", due]]) await dispute(name, state, respondBy);
    await Promise.all([notices.round(), app.get(Notices).round()]);
    await notices.round();
    assert.deepEqual(await told("DISPUTE"), only(mina, billing, ben), "the one that waits, once each, and not to support");
    const item = (await read(billing)).items.find(({ kind }) => kind === "DISPUTE");
    assert.deepEqual([item.label, item.target], ["Northwind Studio", invoice.id]);
    assert.equal((await read(support)).items.filter(({ kind }) => kind === "DISPUTE").length, 0);
    await relay.relayOnce();
    const letters = async (who) => (await mail.messages(who.email)).filter(({ Subject }) => Subject.includes("answer by"));
    const [question] = await until("the email about the question", async () => { const found = await letters(billing); return found.length && found; });
    assert.equal(question.Subject, "A bank asks about a payment: answer by 7 March 2099");
    assert.match(question.Text, /it can become a dispute/);

    await admin.query("update billing_disputes set state = 'OPEN' where id = $1", [asked]);
    await notices.round();
    await notices.round();
    assert.equal((await told("DISPUTE")).length, 6);
    await relay.relayOnce();
    const letter = await until("the email about the dispute", async () => (await letters(billing)).find(({ Subject }) => Subject === "Disputed payment: answer by 7 March 2099"));
    assert.match(letter.Text, /\$19\.50/);
    assert.match(letter.Text, /by 7 March 2099, 02:05 UTC\. Without an answer the money is lost\./);
    assert.ok(letter.Text.includes(`/billing/invoices/${invoice.id}`), letter.Text);
    assert.doesNotMatch(letter.Text, /Northwind|du_|ch_/);

    // Answered between the notice and its email: nothing is asked of anybody any more.
    const quick = await dispute("du_quick", "OPEN", due);
    await notices.round();
    await admin.query("update billing_disputes set respond_by = null where id = $1", [quick]);
    const emails = "select count(*) from outbox_events o where type = 'operator-console.notice-email-due' and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = 'operator.notice-email')";
    assert.equal(await count(emails), 2, "one for each who wants them");
    await relay.relayOnce();
    await until("the emails are done", async () => (await count(emails)) === 0);
    assert.deepEqual([(await letters(billing)).length, (await letters(mina)).length, (await letters(ben)).length], [2, 2, 0]);
    // Whoever chose before this kind existed gets it.
    await admin.query("update operators set preferences = '{\"incidents\": false}' where id = $1", [ben.id]);
    assert.equal((await ben.call("GET", "me")).body.data.preferences.disputes, true);
    await admin.query("update operators set status = 'SUSPENDED' where id = $1", [ben.id]);
  });

  await t.test("AC-OPS-044 two days before the last day a dispute that waits is told once more, unless it was answered or is news itself", async () => {
    await admin.query("update billing_disputes set state = 'CLOSED', respond_by = null");
    const { rows: [payment] } = await admin.query("insert into billing_payments (workspace_id, provider_charge_id, status, currency, amount_minor, occurred_at) values ($1, 'ch_due', 'SUCCEEDED', 'USD', 1200, now()) returning id", [north.id]);
    const { rows: [{ id }] } = await admin.query("insert into billing_disputes (workspace_id, payment_id, provider_dispute_id, state, currency, amount_minor, respond_by, opened_at) values ($1, $2, 'du_due', 'OPEN', 'USD', 1200, now() + interval '49 hours', now()) returning id", [north.id, payment.id]);
    const last = (hours) => admin.query("update billing_disputes set respond_by = now() + make_interval(hours => $2) where id = $1", [id, hours]);
    const reminded = () => told("DISPUTE_DUE", `${id} %`);
    await notices.round();
    assert.deepEqual([await told("DISPUTE", `${id} %`), await reminded()], [only(mina, billing), []], "an hour too early");
    await last(47);
    await notices.round();
    assert.deepEqual(await reminded(), [], "the first notice came within the two days");
    await admin.query("update operator_notifications set created_at = now() - interval '5 days' where kind = 'DISPUTE'");
    await last(null);
    await notices.round();
    await last(-1);
    await notices.round();
    assert.deepEqual(await reminded(), [], "answered, or too late");
    await last(47);
    await Promise.all([notices.round(), app.get(Notices).round()]);
    await notices.round();
    assert.deepEqual(await reminded(), only(mina, billing));
    const { items } = await read(billing);
    assert.deepEqual([items[0].kind, items[0].label, items[0].target], ["DISPUTE_DUE", "Northwind Studio", null], "a payment without an invoice");
    await relay.relayOnce();
    const letter = await until("the reminder", async () => (await mail.messages(billing.email)).find(({ Subject }) => Subject.startsWith("Reminder: Disputed payment: answer by ")));
    assert.match(letter.Text, /\$12\.00/);
    assert.ok(letter.Text.includes("/billing?status=DISPUTED"), letter.Text);
  });

  await t.test("AC-OPS-044 reading one lowers the count, reading all clears it, and what arrives meanwhile stays unread", async () => {
    const before = await read(mina);
    assert.equal(before.unread, before.items.filter(({ readAt }) => readAt === null).length);
    assert.deepEqual(before.items.map(({ createdAt }) => createdAt), before.items.map(({ createdAt }) => createdAt).sort().reverse(), "newest first");
    const [newest] = before.items;
    // Somebody else's notice stays as it is, and the answer does not say that it exists.
    assert.equal((await mark(support, { id: newest.id })).status, 204);
    assert.equal((await mark(support, { id: randomUUID() })).status, 204);
    assert.equal((await read(mina)).unread, before.unread);
    assert.equal((await mark(mina, { id: newest.id })).status, 204);
    assert.equal((await mark(mina, { id: newest.id })).status, 204);
    assert.equal((await read(mina)).unread, before.unread - 1);

    await delay(5);
    const late = await workspace("Late Co", [{ user: olga, role: "OWNER" }]);
    await notices.round();
    const others = (await read(support)).unread;
    assert.equal((await mark(mina, { until: newest.createdAt })).status, 204);
    const after = await read(mina);
    assert.deepEqual([after.unread, after.items[0].target, after.items[0].readAt], [1, late.id, null]);
    assert.equal((await mark(mina, { until: after.items[0].createdAt })).status, 204);
    assert.equal((await read(mina)).unread, 0);
    assert.equal((await read(support)).unread, others, "each operator reads their own");
    for (const body of [{}, { id: newest.id, until: newest.createdAt }, { id: "x" }, { until: "yesterday" }, { until: null }, [], { id: newest.id, all: true }]) {
      const res = await mark(mina, body);
      assert.deepEqual([res.status, res.code], [400, "INVALID_INPUT"], JSON.stringify(body));
    }
  });

  await t.test("somebody who joins later is not told of what was told before", async () => {
    const late = await operator("Super Admin", "Noor New");
    await notices.round();
    assert.deepEqual(await read(late), { unread: 0, items: [] });
  });

  await t.test("a notice names no erased business, and goes after 90 days", async () => {
    await admin.query("insert into operator_notifications (operator_id, kind, subject, business_id) values ($1, 'BUSINESS_SUSPENDED', 'gone', $2)", [mina.id, randomUUID()]);
    const [item] = (await read(mina)).items;
    assert.deepEqual([item.kind, item.label], ["BUSINESS_SUSPENDED", null]);
    await admin.query("update operator_notifications set created_at = now() - interval '91 days' where subject = 'gone'");
    const all = await count("select count(*) from operator_notifications");
    await worker.get(Purges).run();
    assert.equal(await count("select count(*) from operator_notifications"), all - 1);
  });

  await t.test("without Redis the state says so, and everything else is still told", async () => {
    await redisContainer.stop();
    await workspace("During the outage", [{ user: olga, role: "OWNER" }]);
    await notices.round();
    assert.equal((await count("select count(*) from operator_notifications n join workspaces w on w.id = n.business_id where w.name = 'During the outage' and n.kind = 'NEW_BUSINESS'")), 4);
  });
});
