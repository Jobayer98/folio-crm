import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { Entitlements, ErasurePurgers, EventConsumer, Jobs, Participants, PurgeParticipants } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { DAY, W, ok, refused, seedPlans, startBilling } from "./billing-stack.mjs";
import { rewriteLimits } from "./plan-rows.mjs";

const R = `${W}/automation-rules`;
const LEAD = ["leads.read", "leads.update", "tasks.create", "activities.log"];

// TC-BIL-001 and TC-BIL-003, first half: trials, states, seats, meters, and the limits on rules, runs, history and keys.
test("TC-BIL-001, TC-BIL-003 subscriptions and what a plan allows", async (t) => {
  const early = async () => {
    const app = await createApp();
    await assert.rejects(app.init(), /without a default plan/, "no default plan, no start");
    await app.close();
  };
  const { app, admin, appRole, user, workspace, count, subscriptions, inside, of, change, pay, choose, lock, call, audits, exec } = await startBilling(t, "folio_billing_test", { beforePlans: early });
  const entitlements = app.get(Entitlements);
  const owner = await user("Olga Owner");
  const create = async (as) => ok(await call("POST", "/api/v1/workspaces", { as, key: true, body: { name: "New Co", currency: "EUR", timezone: "UTC" } }), 201).id;
  const invite = (id, email, as = owner) => call("POST", `${W}/invitations`, { id, as, body: { email, role: "REP" } });
  /** An open invitation whose link the test knows. */
  const link = async (id, person) => {
    const token = randomBytes(32).toString("base64url");
    const { invitationId } = ok(await invite(id, person.email), 201);
    await admin.query("update invitations set token_hash = $2 where id = $1", [invitationId, createHash("sha256").update(token).digest("hex")]);
    return token;
  };
  const accept = (as, token) => call("POST", "/api/v1/invitations/accept", { as, body: { token } });
  const newRule = async (id) =>
    ok(await call("POST", R, { id, as: owner, body: { name: "Rule", trigger: { kind: "lead.created" }, condition: null, steps: [{ action: "notify", recipients: { type: "owner" }, message: "Hi" }], ceiling: LEAD } }), 201);
  const actOn = (id, action, rule) => call("POST", `${R}/{ruleId}/${action}`, { id, ids: { ruleId: rule.id }, as: owner, body: { expectedVersion: rule.version } });

  await t.test("writing the plans again changes nothing", async () => {
    const plans = async () => (await admin.query("select p.code, v.id, v.number, v.entitlements, p.is_default, v.sample, p.active from billing_plans p join billing_plan_versions v on v.plan_code = p.code order by p.code, v.number")).rows;
    const before = await plans();
    assert.deepEqual(before.map((plan) => [plan.code, plan.is_default, plan.sample, plan.active]), [["business", false, true, true], ["growth", true, true, true], ["starter", false, true, true]]);
    assert.match((await exec(process.execPath, [seedPlans])).stdout, /starter, growth, business \(samples\)/);
    assert.deepEqual(await plans(), before);
  });

  await t.test("AC-BIL-001 a new workspace is on trial of the default plan; when it ends unpaid, it locks at once", async () => {
    const id = await create(owner);
    const started = await of(id);
    assert.deepEqual([started.state, started.plan_code, started.seats], ["TRIALING", "growth", 10]);
    assert.ok(started.trial_days > 13.9 && started.trial_days <= 14);
    assert.deepEqual(await audits(id), [{ action: "billing.state-changed", changes: { state: { old: null, new: "TRIALING" }, plan: "growth" } }]);
    const rename = () => call("PATCH", W, { id, as: owner, body: { expectedVersion: 1, name: "Renamed" } });
    // Over, but not recorded yet: the lock does not wait for the job, and only a payment gets past it.
    await admin.query("update subscriptions set trial_ends_at = now() - interval '1 second' where workspace_id = $1", [id]);
    refused(await rename(), "WORKSPACE_LOCKED");
    assert.equal(await change(id, { type: "CANCELED", periodEndsAt: new Date() }), "TRIALING");
    await Promise.all([subscriptions.closeOverdue(), subscriptions.closeOverdue()]);
    assert.equal((await of(id)).state, "LOCKED");
    refused(await rename(), "WORKSPACE_LOCKED");
    assert.equal((await audits(id)).length, 2, "locked once");
    assert.equal(await pay(id), "ACTIVE");
    ok(await rename());
  });

  await t.test("AC-BIL-009 a failed payment starts the grace period; paying ends it, and its end locks", async () => {
    const id = await create(owner);
    assert.equal(await change(id, { type: "PAYMENT_FAILED" }), "TRIALING", "a trial has nothing to pay");
    await pay(id);
    assert.equal(await change(id, { type: "PAYMENT_FAILED" }), "PAST_DUE");
    const first = await of(id);
    assert.ok(first.grace_days > 13.9 && first.grace_days <= 14);
    await change(id, { type: "PAYMENT_FAILED" });
    assert.deepEqual((await of(id)).grace_ends_at, first.grace_ends_at, "a second failure does not extend it");
    assert.equal(await entitlements.isLocked(id), false, "works on during the grace period");
    assert.equal(await pay(id), "ACTIVE");
    assert.equal((await of(id)).grace_ends_at, null);
    await change(id, { type: "PAYMENT_FAILED" });
    await admin.query("update subscriptions set grace_ends_at = now() where workspace_id = $1", [id]);
    assert.equal(await entitlements.isLocked(id), true);
    await subscriptions.closeOverdue();
    assert.equal((await of(id)).state, "LOCKED");
    assert.deepEqual((await audits(id)).slice(1).map((row) => row.changes.state.new), ["ACTIVE", "PAST_DUE", "ACTIVE", "PAST_DUE", "LOCKED"]);
    // A cancellation runs to the end of the period, and can be undone until then.
    await pay(id);
    assert.equal(await change(id, { type: "CANCELED", periodEndsAt: new Date(Date.now() + 5 * DAY) }), "CANCELING");
    assert.equal(await entitlements.isLocked(id), false);
    assert.equal(await change(id, { type: "CANCELLATION_UNDONE" }), "ACTIVE");
    await change(id, { type: "CANCELED", periodEndsAt: new Date(Date.now() - 1000) });
    assert.equal(await change(id, { type: "CANCELLATION_UNDONE" }), "CANCELING", "too late once the period is over");
    assert.equal(await entitlements.isLocked(id), true);
    assert.equal((await audits(id)).filter((row) => row.action === "billing.canceled").length, 2);
  });

  await t.test("AC-BIL-018 workspaces from before billing get one full trial, however often the step runs", async () => {
    const old = await workspace("Old Co", [{ user: owner, role: "OWNER" }]);
    const leaving = await workspace("Leaving Co", [{ user: owner, role: "OWNER" }]);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days' where id = $1", [leaving.id]);
    assert.equal(await of(old.id), undefined);
    assert.equal(await entitlements.isLocked(old.id), false);
    await Promise.all([subscriptions.startMissingTrials(), subscriptions.startMissingTrials()]);
    const started = await of(old.id);
    assert.equal(started.state, "TRIALING");
    assert.ok(started.trial_days > 13.9);
    await subscriptions.startMissingTrials();
    assert.deepEqual((await of(old.id)).trial_ends_at, started.trial_ends_at);
    assert.equal((await audits(old.id)).length, 1);
    assert.equal(await of(leaving.id), undefined);
  });

  await t.test("AC-BIL-007 no seat, no invitation; a member who leaves frees one", async () => {
    const rep = await user("Rae Rep");
    const ws = await workspace("Full Co", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
    await choose(ws.id, "starter", 2);
    refused(await invite(ws.id, "third@example.test"), "SEAT_LIMIT", { key: "seats", limit: "2", used: "2" });
    assert.equal(await count("select count(*) from invitations where workspace_id = $1", [ws.id]), 0);
    ok(await call("PATCH", `${W}/memberships/{membershipId}`, { id: ws.id, ids: { membershipId: ws.memberships[1] }, as: owner, body: { expectedVersion: 1, status: "DEACTIVATED" } }));
    ok(await invite(ws.id, "third@example.test"), 201);
  });

  await t.test("AC-BIL-015 the last seat goes to one of two people, and a member does not come back without one", async () => {
    const [ann, ben, cat] = [await user("Ann New"), await user("Ben New"), await user("Cat Left")];
    const ws = await workspace("Last Seat Co", [{ user: owner, role: "OWNER" }, { user: cat, role: "REP", status: "DEACTIVATED" }]);
    await choose(ws.id, "starter", 2);
    const tokens = [await link(ws.id, ann), await link(ws.id, ben), await link(ws.id, cat)];
    const results = await Promise.all([accept(ann, tokens[0]), accept(ben, tokens[1])]);
    assert.deepEqual(results.map((res) => res.status).sort(), [200, 402]);
    refused(results.find((res) => res.status === 402), "SEAT_LIMIT");
    refused(await accept(cat, tokens[2]), "SEAT_LIMIT");
    assert.equal(await count("select count(*) from workspace_memberships where workspace_id = $1 and status = 'ACTIVE'", [ws.id]), 2);
    await choose(ws.id, "starter", 3);
    ok(await accept(cat, tokens[2]));
    // Someone without an account: refused, and no account is left behind.
    const token = randomBytes(32).toString("base64url");
    await admin.query("insert into invitations (workspace_id, email, role, invited_by, expires_at, token_hash) values ($1, 'new@example.test', 'REP', $2, now() + interval '1 day', $3)", [ws.id, ws.memberships[0], createHash("sha256").update(token).digest("hex")]);
    const join = () => call("POST", "/api/v1/invitations/join", { body: { token, name: "Nia New", password: "correct horse battery" } });
    refused(await join(), "SEAT_LIMIT");
    await choose(ws.id, "growth");
    await lock(ws.id);
    refused(await join(), "WORKSPACE_LOCKED");
    assert.equal(await count("select count(*) from users where normalized_email = 'new@example.test'"), 0);
  });

  await t.test("AC-BIL-008 two uses that together pass the month's limit: one succeeds", async () => {
    const ws = await workspace("Meter Co", [{ user: owner, role: "OWNER" }]);
    await subscriptions.startMissingTrials();
    const consume = (quantity, key = "ai_credits_month") => inside(ws.id, (tx) => entitlements.consume(tx, ws.id, key, quantity));
    const code = (promise) => promise.then(() => "ok", (error) => error.getResponse().error.code);
    assert.equal(await code(consume(1)), "PLAN_LIMIT", "a plan that does not name it does not include it");
    await rewriteLimits(admin, "growth", { ai_credits_month: 100 });
    const used = async () => (await admin.query("select used, period from usage_meters where workspace_id = $1", [ws.id])).rows;
    assert.deepEqual((await Promise.all([code(consume(60)), code(consume(60))])).sort(), ["PLAN_LIMIT", "ok"]);
    assert.deepEqual(await used(), [{ used: "60", period: new Date().toISOString().slice(0, 7) }]);
    const over = await consume(41).catch((error) => error.getResponse().error);
    assert.deepEqual(over.details, { key: "ai_credits_month", limit: "100", used: "60" });
    await assert.rejects(inside(ws.id, async (tx) => {
      await entitlements.consume(tx, ws.id, "ai_credits_month", 40);
      throw new Error("The email was not sent.");
    }));
    assert.equal((await used())[0].used, "60", "work that is rolled back gives its use back");
    await consume(40);
    assert.equal(await code(consume(1)), "PLAN_LIMIT", "exactly full");
    // Last month's use does not count.
    await admin.query("update usage_meters set period = '2020-01' where workspace_id = $1", [ws.id]);
    await consume(100);
    for (const bad of [0, -1, 1.5]) await assert.rejects(consume(bad));
    await rewriteLimits(admin, "growth", { ai_credits_month: null });
  });

  await t.test("AC-BIL-016 a smaller plan keeps what there is and refuses more", async () => {
    const members = [{ user: owner, role: "OWNER" }];
    for (const name of ["Ann", "Bob", "Cy"]) members.push({ user: await user(name), role: "REP" });
    const { id } = await workspace("Shrinking Co", members);
    await choose(id, "business");
    const rules = [];
    for (let i = 0; i < 6; i++) rules.push(ok(await actOn(id, "activate", await newRule(id))));
    const key = () => call("POST", `${W}/api-keys`, { id, as: owner, key: true, body: { name: "Key", ceiling: ["leads.read"], visibility: "WORKSPACE", expiresInDays: 30 } });
    const keys = [];
    for (let i = 0; i < 3; i++) keys.push(ok(await key(), 201).key);

    await choose(id, "starter");
    assert.deepEqual((await audits(id)).slice(-2).map((row) => [row.action, row.changes]), [
      ["billing.plan-changed", { plan: { old: "business", new: "starter" } }],
      ["billing.seats-changed", { seats: { old: 50, new: 3 } }],
    ]);
    assert.equal(await count("select count(*) from workspace_memberships where workspace_id = $1 and status = 'ACTIVE'", [id]), 4);
    assert.equal(await count("select count(*) from automation_rules where workspace_id = $1 and status = 'ACTIVE'", [id]), 6);
    refused(await invite(id, "more@example.test"), "SEAT_LIMIT", { key: "seats", limit: "3", used: "4" });
    refused(await key(), "PLAN_LIMIT", { key: "api_keys", limit: "2", used: "3" });
    const draft = await newRule(id);
    refused(await actOn(id, "activate", draft), "PLAN_LIMIT", { key: "automation_rules", limit: "5", used: "6" });
    // Below the limit again, one more fits, and only one of two at once.
    ok(await actOn(id, "pause", rules[0]));
    ok(await actOn(id, "pause", rules[1]));
    const second = await newRule(id);
    assert.deepEqual((await Promise.all([actOn(id, "activate", draft), actOn(id, "activate", second)])).map((res) => res.status).sort(), [200, 402]);
    for (const one of keys.slice(0, 2)) assert.ok((await call("POST", `${W}/api-keys/{apiKeyId}/revoke`, { id, ids: { apiKeyId: one.id }, as: owner })).status < 300);
    ok(await key(), 201);

    // History: runs of 29, 40 and 400 days ago, and the shorter time 30 days after the change.
    for (const days of [29, 40, 400]) {
      await admin.query("insert into automation_runs (workspace_id, rule_id, rule_version, trigger_kind, event_id, entity, record_id, status, depth, created_at, finished_at) values ($1, $2, 1, 'lead.created', gen_random_uuid(), 'LEAD', gen_random_uuid(), 'SKIPPED', 0, now() - make_interval(days => $3), now() - make_interval(days => $3))", [id, rules[0].id, days]);
    }
    const purge = app.get(Participants).find(PurgeParticipants, "automation.runs");
    const runs = () => count("select count(*) from automation_runs where workspace_id = $1", [id]);
    assert.equal(await purge.purgeExpired(100), 1, "only past the old plan's 365 days");
    await choose(id, "growth");
    await choose(id, "starter");
    assert.equal(await purge.purgeExpired(100), 0, "changing again does not shorten it either");
    assert.equal(await runs(), 2);
    await admin.query("update subscriptions set plan_changed_at = now() - interval '30 days' where workspace_id = $1", [id]);
    assert.equal(await purge.purgeExpired(100), 1);
    assert.equal(await runs(), 1);
  });

  await t.test("the plan's runs in an hour replace the setting, and a change of plan applies to the next run", async () => {
    const { id } = await workspace("Busy Co", [{ user: owner, role: "OWNER" }]);
    await choose(id, "starter");
    const rule = ok(await actOn(id, "activate", await newRule(id)));
    await admin.query("insert into automation_runs (workspace_id, rule_id, rule_version, trigger_kind, event_id, entity, record_id, status, depth, finished_at) select $1, $2, 1, 'lead.created', gen_random_uuid(), 'LEAD', gen_random_uuid(), 'SKIPPED', 0, now() from generate_series(1, 199)", [id, rule.id]);
    const consumer = app.get(EventConsumer);
    const next = async () => {
      const lead = ok(await call("POST", `${W}/leads`, { id, as: owner, body: { lastName: "Lead", email: `${randomUUID()}@example.test` } }), 201);
      const { rows: [event] } = await admin.query("select id from outbox_events where type = 'leads.lead-created' and workspace_id = $1 and payload->>'leadId' = $2", [id, lead.id]);
      await consumer.consume({ eventId: event.id, handler: "automation.lead-created", workspaceId: id });
      return (await admin.query("select status, refusal_code from automation_runs where record_id = $1", [lead.id])).rows[0];
    };
    assert.equal((await next()).status, "QUEUED", "the 200th");
    assert.deepEqual(await next(), { status: "REFUSED", refusal_code: "BUDGET_EXCEEDED" });
    await choose(id, "growth");
    assert.equal((await next()).status, "QUEUED");
  });

  await t.test("the application reads plans but can't change them, and sees no other workspace's subscription", async () => {
    await assert.rejects(appRole.query("update billing_plans set active = false"), { code: "42501" });
    await assert.rejects(appRole.query("insert into billing_plans (code, name, interval, price_minor, currency, entitlements, sample) values ('x', 'x', 'MONTH', 0, 'EUR', '{}', true)"), { code: "42501" });
    for (const statement of ["update billing_plan_versions set sample = false", "delete from billing_plan_versions", "insert into billing_plan_versions (plan_code, number, state, name, modules, entitlements) values ('growth', 9, 'DRAFT', 'x', '{}', '{}')"]) {
      await assert.rejects(appRole.query(statement), { code: "42501" });
    }
    assert.equal((await appRole.query("select * from billing_plans")).rowCount, 3);
    assert.equal((await appRole.query("select * from subscriptions")).rowCount, 0);
    assert.equal((await appRole.query("select * from usage_meters")).rowCount, 0);
    const [mine] = [await create(owner), await create(await user("Ray Rival"))];
    await inside(mine, async (tx) => assert.deepEqual((await tx.execute("select workspace_id from subscriptions")).rows, [{ workspace_id: mine }]));
  });

  await t.test("erasure removes the subscription and the meters", async () => {
    const { id } = await workspace("Gone Co", [{ user: owner, role: "OWNER" }]);
    await choose(id, "starter");
    await admin.query("insert into usage_meters (workspace_id, key, period, used) select $1, 'ai_credits_month', '2020-0' || n, 1 from generate_series(1, 3) n", [id]);
    const purger = app.get(Participants).find(ErasurePurgers, "billing.workspace");
    const removed = [];
    while (removed.at(-1) !== 0) removed.push(await purger.purge(drizzle(admin), id, 2));
    assert.deepEqual(removed, [1, 2, 1, 1, 0], "its history, its meters and itself");
    assert.ok((await count("select count(*) from subscriptions")) > 0, "nobody else's");
  });

  await t.test("the worker enforces the same subscriptions and runs the billing jobs", async () => {
    process.env.WORKER_HEALTH_PORT = "0";
    const worker = await startWorker({ relayIntervalMs: 3_600_000, reconcileIntervalMs: 3_600_000 });
    try {
      const tasks = [...worker.get(Jobs).tasks.keys()];
      for (const name of ["billing.time-over", "billing.missing-trials"]) assert.ok(tasks.includes(name), name);
      const { id } = await workspace("Worker Co", [{ user: owner, role: "OWNER" }]);
      await lock(id);
      assert.equal(await worker.get(Entitlements).isLocked(id), true);
    } finally {
      await worker.close();
    }
  });

  await t.test("a plan that left the file is not offered, and stays with whoever has it", async () => {
    const { id } = await workspace("Keeper Co", [{ user: owner, role: "OWNER" }]);
    await choose(id, "business");
    await admin.query("update billing_plans set active = false where code = 'business'");
    await choose(id, "business", 20);
    assert.equal((await of(id)).seats, 20);
    const other = await workspace("Late Co", [{ user: owner, role: "OWNER" }]);
    await assert.rejects(choose(other.id, "business"));
    await assert.rejects(choose(other.id, "starter", 4), "more seats than the plan has");
    await assert.rejects(choose(other.id, "nothing"));
  });
});
