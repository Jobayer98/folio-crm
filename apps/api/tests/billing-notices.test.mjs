import assert from "node:assert/strict";
import { test } from "node:test";
import { Database, EventConsumer } from "../dist/platform/public.js";
import { Subscriptions } from "../dist/billing/subscriptions.js";
import { DAY, W, ok, startBilling } from "./billing-stack.mjs";
import { origin } from "./stack.mjs";

const longDay = (at, timeZone = "UTC") => new Intl.DateTimeFormat("en-GB", { timeZone, day: "numeric", month: "long", year: "numeric" }).format(at);

// TC-BIL-004: what Owners are told, when, and how often (AC-BIL-014), and what every member may know (AC-BIL-012).
test("TC-BIL-004 billing notices", async (t) => {
  const { app, admin, user, workspace, subscriptions, inside, of, change, pay, lock, call, mail } = await startBilling(t, "folio_billing_notices_test", { mail: true });
  const consumer = app.get(EventConsumer);
  let sequence = 0;
  /** A workspace on its trial with an Owner of its own, so that each inbox belongs to one case. */
  const company = async (name, others = []) => {
    sequence += 1;
    const owner = await user(`Owner ${sequence}`);
    const { id } = await workspace(name, [{ user: owner, role: "OWNER" }, ...others]);
    await inside(id, (tx) => subscriptions.startTrial(tx, id));
    return { id, owner };
  };
  const endsIn = (id, column, interval) => admin.query(`update subscriptions set ${column} = now() + $2::interval where workspace_id = $1`, [id, interval]);
  const events = async (id) => (await admin.query("select id, payload from outbox_events where workspace_id = $1 and type = 'billing.notice-due' order by occurred_at, id", [id])).rows;
  const notices = async (id) => (await events(id)).map(({ payload }) => payload.notice);
  /** What the worker does with the events of a workspace that it has not processed. */
  const deliver = async (id) => {
    for (const event of await events(id)) await consumer.consume({ eventId: event.id, handler: "billing.notice-email", workspaceId: id });
  };
  const inbox = async (who) => (await mail.messages(who.email)).reverse();

  await t.test("AC-BIL-014 the end of a trial is announced 7 days before, once", async () => {
    const { id, owner } = await company("Trial & <Sons>");
    await subscriptions.announce();
    assert.deepEqual(await notices(id), [], "14 days are left");
    await endsIn(id, "trial_ends_at", "7 days 1 minute");
    await subscriptions.announce();
    assert.deepEqual(await notices(id), [], "a minute too early");
    await endsIn(id, "trial_ends_at", "6 days 23 hours 59 minutes");
    const { version } = await of(id);
    await Promise.all([subscriptions.announce(), subscriptions.announce()]);
    await subscriptions.announce();
    assert.deepEqual(await notices(id), ["TRIAL_ENDING"]);
    assert.equal((await of(id)).version, version, "an answer of the provider that is on its way still counts");
    await deliver(id);
    await deliver(id);
    const [message, ...more] = await inbox(owner);
    assert.equal(more.length, 0);
    const day = longDay((await of(id)).trial_ends_at);
    assert.equal(message.Subject, `Your Folio CRM trial ends on ${day}`);
    assert.match(message.Text, /The trial of the workspace "Trial & <Sons>" ends on/);
    assert.match(message.HTML, /Trial &amp; &lt;Sons&gt;/);
    assert.ok(message.Text.includes(`Choose a plan: ${origin}/w/${id}/settings/billing`));
  });

  await t.test("AC-BIL-014 a lock is announced 3 days before, once, whatever leads to it", async () => {
    const trial = await company("Trial Co");
    await endsIn(trial.id, "trial_ends_at", "5 days");
    await subscriptions.announce();
    await endsIn(trial.id, "trial_ends_at", "3 days 1 minute");
    await admin.query("update subscriptions set trial_noticed_for = trial_ends_at where workspace_id = $1", [trial.id]);
    await subscriptions.announce();
    assert.deepEqual(await notices(trial.id), ["TRIAL_ENDING"]);
    await admin.query("update subscriptions set trial_ends_at = now() + interval '2 days', trial_noticed_for = null where workspace_id = $1", [trial.id]);
    await subscriptions.announce();
    await subscriptions.announce();
    assert.deepEqual(await notices(trial.id), ["TRIAL_ENDING", "LOCK_SOON"], "one notice, not both, for a trial found late");

    const canceled = await company("Canceled Co");
    await pay(canceled.id);
    await change(canceled.id, { type: "CANCELED", periodEndsAt: new Date(Date.now() + 10 * DAY) });
    await subscriptions.announce();
    assert.deepEqual(await notices(canceled.id), []);
    await endsIn(canceled.id, "period_ends_at", "2 days");
    await subscriptions.announce();
    assert.deepEqual(await notices(canceled.id), ["LOCK_SOON"]);
    await deliver(canceled.id);
    const [message] = await inbox(canceled.owner);
    assert.equal(message.Subject, `Your Folio CRM workspace becomes read-only on ${longDay((await of(canceled.id)).period_ends_at)}`);
    assert.match(message.Text, /subscription was canceled/);
  });

  await t.test("AC-BIL-014 a failed payment is announced at once, and the lock again 3 days before", async () => {
    const { id, owner } = await company("Failed Co");
    await pay(id);
    await change(id, { type: "PAYMENT_FAILED" });
    await change(id, { type: "PAYMENT_FAILED" });
    await subscriptions.announce();
    assert.deepEqual(await notices(id), ["PAYMENT_FAILED"], "the provider's next attempts say nothing new");
    await deliver(id);
    await endsIn(id, "grace_ends_at", "3 days");
    await subscriptions.announce();
    await subscriptions.announce();
    await deliver(id);
    const found = await inbox(owner);
    assert.deepEqual(found.map((each) => each.Subject.replace(/ on .*/, "")), ["A payment for your Folio CRM workspace failed", "Your Folio CRM workspace becomes read-only"]);
    assert.match(found[1].Text, /payment is still missing/);
    // A later month that fails is news again.
    await pay(id);
    await change(id, { type: "PAYMENT_FAILED" });
    assert.deepEqual(await notices(id), ["PAYMENT_FAILED", "LOCK_SOON", "PAYMENT_FAILED"]);
  });

  await t.test("a grace period of 3 days or less is one email, not two", async () => {
    process.env.BILLING_GRACE_DAYS = "3";
    const short = new Subscriptions(app.get(Database), null, null);
    delete process.env.BILLING_GRACE_DAYS;
    const { id } = await company("Short Co");
    await pay(id);
    await inside(id, (tx) => short.change(tx, id, { type: "PAYMENT_FAILED" }));
    await subscriptions.announce();
    assert.deepEqual(await notices(id), ["PAYMENT_FAILED"]);
  });

  await t.test("nobody is told about a paid, a locked or an erased workspace", async () => {
    const paid = await company("Paid Co");
    await endsIn(paid.id, "trial_ends_at", "6 days");
    await subscriptions.announce();
    await pay(paid.id);
    await subscriptions.announce();
    assert.deepEqual(await notices(paid.id), ["TRIAL_ENDING"]);
    await deliver(paid.id);
    assert.deepEqual(await inbox(paid.owner), [], "paid between the notice and its email");

    const locked = await company("Locked Co");
    await lock(locked.id);
    await subscriptions.announce();
    assert.deepEqual(await notices(locked.id), []);

    const leaving = await company("Leaving Co");
    await endsIn(leaving.id, "trial_ends_at", "6 days");
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '7 days', erasure_requested_by = (select id from workspace_memberships where workspace_id = $1) where id = $1", [leaving.id]);
    await subscriptions.announce();
    assert.deepEqual(await notices(leaving.id), []);
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null, erasure_requested_by = null where id = $1", [leaving.id]);
    await subscriptions.announce();
    assert.deepEqual(await notices(leaving.id), ["TRIAL_ENDING"], "told after the request was withdrawn");
  });

  await t.test("every active Owner gets it, and nobody else", async () => {
    const [second, gone, adm, rep] = await Promise.all(["Second Owner", "Gone Owner", "Ada Admin", "Rob Rep"].map((name) => user(name)));
    const { id, owner } = await company("Owners Co", [{ user: second, role: "OWNER" }, { user: gone, role: "OWNER" }, { user: adm, role: "ADMIN" }, { user: rep, role: "REP" }]);
    await endsIn(id, "trial_ends_at", "6 days");
    await subscriptions.announce();
    assert.equal((await notices(id)).length, 3);
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where workspace_id = $1 and user_id = $2", [id, gone.id]);
    await deliver(id);
    const counts = [];
    for (const who of [owner, second, gone, adm, rep]) counts.push((await inbox(who)).length);
    assert.deepEqual(counts, [1, 1, 0, 0, 0]);
  });

  await t.test("AC-BIL-012 every member learns that the workspace is read-only, and only that", async () => {
    const rep = await user("Rita Rep");
    const { id } = await company("Members Co", [{ user: rep, role: "REP" }]);
    const me = async () => ok(await call("GET", `${W}/me`, { id, as: rep }));
    const before = await me();
    assert.deepEqual([before.billingEnabled, before.readOnly], [true, false]);
    await lock(id);
    assert.deepEqual([(await me()).readOnly, (await call("GET", `${W}/billing`, { id, as: rep })).status], [true, 403]);
    await pay(id);
    assert.equal((await me()).readOnly, false);
  });
});
