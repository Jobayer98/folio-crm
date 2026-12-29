import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { sql } from "drizzle-orm";
import { createApp } from "../dist/app.js";
import { ReminderDelivery, reminderEmail } from "../dist/engagement/reminder-delivery.js";
import { formatDue } from "../dist/engagement/when.js";
import { Database, JobQueues, MailSender, renderSystemEmail } from "../dist/platform/public.js";
import { metrics } from "../dist/platform/metrics.js";
import { startWorker } from "../dist/worker.js";
import { client, reactivate, startStack, suspend } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  tasks: `${W}/tasks`, task: `${W}/tasks/{taskId}`, complete: `${W}/tasks/{taskId}/complete`, reopen: `${W}/tasks/{taskId}/reopen`,
  reminder: `${W}/tasks/{taskId}/reminders/{reminderId}`, reminders: `${W}/tasks/{taskId}/reminders`,
};
const HOUR = 3_600_000;
const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString();
async function until(what, check, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) assert.fail(`Never happened: ${what}`);
    await delay(50);
  }
}

test("a due time reads as it does in the app, in any zone and across a clock change", () => {
  assert.equal(formatDue(new Date("2026-12-09T21:00:00Z"), "America/New_York"), "Wed 9 Dec 2026, 4:00 PM EST");
  assert.equal(formatDue(new Date("2026-07-01T04:05:00Z"), "America/New_York"), "Wed 1 Jul 2026, 12:05 AM EDT");
  assert.equal(formatDue(new Date("2026-03-08T07:00:00Z"), "America/New_York"), "Sun 8 Mar 2026, 3:00 AM EDT");
  assert.equal(formatDue(new Date("2026-12-31T18:30:00Z"), "Asia/Dhaka"), "Fri 1 Jan 2027, 12:30 AM GMT+6");
  assert.equal(formatDue(new Date("2026-06-15T12:00:00Z"), "UTC"), "Mon 15 Jun 2026, 12:00 PM UTC");
});

// TC-ENG-005, through the API, the queue, the worker and a real mailbox. Reminders cannot be set less than a minute
// ahead, so most cases move the stored time back and run the waiting job; one reminder is left to its own clock.
test("TC-ENG-005 reminder delivery", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { admin, user, workspace, count, redisCommand, mail, cleanup } = await startStack(t, "folio_reminder_delivery_test", { mail: true });
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const options = { relayIntervalMs: HOUR, reconcileIntervalMs: HOUR, retryBaseMs: 50 };
  let worker = await startWorker(options);
  cleanup.push(() => worker?.close());

  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const ws = await workspace("Reminders Co", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [ownerId, repId] = ws.memberships;
  await admin.query("update workspaces set timezone = 'America/New_York' where id = $1", [ws.id]);
  const company = async (name, ownerMembershipId = repId) =>
    (await admin.query("insert into companies (workspace_id, name, owner_membership_id) values ($1, $2, $3) returning id", [ws.id, name, ownerMembershipId])).rows[0].id;
  const brightside = await company("Brightside Secret Bakery");

  const fill = (tpl, values) => tpl.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: ws.id, ...values })[key]);
  const send = async (method, tpl, values, body, as = rep) => {
    const res = await call(method, tpl, { path: fill(tpl, values), as, body });
    assert.ok(res.status < 300, JSON.stringify(res.body));
    return res.body.data;
  };
  let serial = 0;
  const create = (fields = {}, as = rep) => {
    serial += 1;
    return send("POST", T.tasks, {}, { title: `Task ${serial}`, dueAt: minutes(600), target: { type: "company", id: brightside }, reminders: [minutes(60)], ...fields }, as);
  };
  const stored = async (id) => (await admin.query("select * from reminders where id = $1", [id])).rows[0];
  const queue = () => worker.get(JobQueues).queue("jobs");
  const jobOf = (id, generation = 1) => queue().getJob(`reminder.${id}.${generation}`);
  /** Moves the reminder's time into the past; returns its ID. */
  const makeDue = async (task, ago = "1 second") => {
    const id = task.reminders.at(-1).id;
    await admin.query("update reminders set remind_at = now() - $2::interval where id = $1", [id, ago]);
    return id;
  };
  /** Makes the reminder due and lets its waiting job run now. */
  const fire = async (task, generation = 1) => {
    const id = await makeDue(task);
    await (await until("the job is queued", () => jobOf(id, generation))).promote();
    return id;
  };
  const status = (id, wanted) => until(`${wanted} for ${id}`, async () => (await stored(id)).status === wanted && stored(id));
  const mailFor = async (title, to = rep) => (await mail.messages(to.email)).filter((m) => m.Subject === `Reminder: ${title}`);
  const audits = async (id) => (await admin.query("select * from audit_logs where entity_id = $1 and action = 'reminder.cancelled'", [id])).rows;
  const workerMail = () => worker.get(MailSender);

  // Left alone until the end: its own delayed job must fire at its time.
  const clockAt = new Date(Date.now() + 63_000).toISOString();
  const onTheClock = await create({ title: "On the clock", reminders: [clockAt] });

  await t.test("AC-ENG-031, AC-ENG-036: the email has the title as text, the due time and a link, and nothing else", async () => {
    const title = "Call <script>alert(1)</script> & <b>Bo</b>";
    const task = await create({ title, dueAt: "2027-01-04T21:00:00.000Z", description: "Private description", priority: "HIGH" });
    const id = await fire(task);
    const row = await status(id, "SENT");
    assert.ok(row.sent_at);
    assert.equal(row.attempts, 1);
    const lag = (await metrics.getSingleMetric("folio_reminder_send_lag_seconds").get()).values.find((v) => v.metricName?.endsWith("_count"));
    assert.ok(lag.value >= 1, "its delay is measured");
    const [message, ...more] = await until("the email", async () => { const found = await mailFor(title); return found.length > 0 && found; });
    assert.equal(more.length, 0);
    assert.equal(message.Text.replaceAll("\r\n", "\n").trim(), [
      `Reminder: ${title}`, "", "Due Mon 4 Jan 2027, 4:00 PM EST", "",
      `Open your tasks: ${process.env.WEB_ORIGIN}/w/${ws.id}/tasks`, "",
      "You get this email because the task is assigned to you in Folio CRM.",
    ].join("\n"));
    assert.ok(message.HTML.includes("Reminder: Call &lt;script&gt;alert(1)&lt;/script&gt; &amp; &lt;b&gt;Bo&lt;/b&gt;"), message.HTML);
    assert.ok(!/<script|<b>/i.test(message.HTML), "the title is text in the HTML part");
    assert.deepEqual(message.To.map((to) => to.Address), [rep.email]);
    for (const secret of ["Brightside", "Private description", "Olga", "Reminders Co"]) assert.ok(!message.Text.includes(secret) && !message.HTML.includes(secret), secret);
    const shown = (await send("GET", T.task, { taskId: task.id })).reminders[0];
    assert.equal(shown.status, "SENT");
    assert.ok(shown.sentAt);
    assert.equal((await send("GET", T.task, { taskId: task.id })).version, task.version, "delivery is not an edit");
  });

  await t.test("AC-ENG-024, AC-ENG-025: rescheduled twice, one email; jobs for earlier generations do nothing", async () => {
    let task = await create({ title: "Moved twice" });
    const id = task.reminders[0].id;
    for (const at of [minutes(90), minutes(120)]) {
      task = await send("PATCH", T.reminder, { taskId: task.id, reminderId: id }, { expectedVersion: task.version, remindAt: at });
    }
    await until("three jobs", async () => (await jobOf(id, 1)) && (await jobOf(id, 2)) && jobOf(id, 3));
    await makeDue(task);
    for (const generation of [1, 2]) {
      await (await jobOf(id, generation)).promote();
      await until(`generation ${generation} ended`, async () => (await (await jobOf(id, generation)).getState()) === "completed");
    }
    assert.equal((await stored(id)).status, "SCHEDULED");
    assert.equal((await mailFor("Moved twice")).length, 0);
    await (await jobOf(id, 3)).promote();
    await status(id, "SENT");
    assert.equal((await mailFor("Moved twice")).length, 1);
    // The same job again finds it sent.
    await worker.get(ReminderDelivery).deliver({ reminderId: id, workspaceId: ws.id, generation: 3 });
    assert.equal((await mailFor("Moved twice")).length, 1);
  });

  await t.test("AC-ENG-026: a finished task sends nothing, and reopening does not bring the reminder back", async () => {
    const task = await create({ title: "Finished" });
    const id = task.reminders[0].id;
    const done = await send("POST", T.complete, { taskId: task.id }, { expectedVersion: task.version });
    await send("POST", T.reopen, { taskId: task.id }, { expectedVersion: done.version });
    await fire(task);
    await until("the job ended", async () => (await (await jobOf(id)).getState()) === "completed");
    const row = await stored(id);
    assert.deepEqual([row.status, row.cancel_reason, row.attempts], ["CANCELLED", "task_finished", 0]);
    assert.equal((await mailFor("Finished")).length, 0);
    // A task finished without its reminders (which no command does) is still caught before sending.
    const odd = await create({ title: "Finished oddly" });
    await admin.query("update tasks set status = 'CANCELLED', cancelled_at = now() where id = $1", [odd.id]);
    const oddId = await fire(odd);
    assert.equal((await status(oddId, "CANCELLED")).cancel_reason, "task_finished");
    assert.equal((await mailFor("Finished oddly")).length, 0);
  });

  await t.test("AC-ENG-027, AC-ENG-028: an inactive assignee, or one who lost sight of the record, gets nothing", async () => {
    const hidden = await company("Hidden later");
    const unseen = await create({ title: "Lost sight", target: { type: "company", id: hidden } });
    await admin.query("update companies set owner_membership_id = $2 where id = $1", [hidden, ownerId]);
    const unseenId = await fire(unseen);
    assert.equal((await status(unseenId, "CANCELLED")).cancel_reason, "target_not_visible");

    const inactive = await create({ title: "Gone away" });
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [repId]);
    try {
      const inactiveId = await fire(inactive);
      assert.equal((await status(inactiveId, "CANCELLED")).cancel_reason, "assignee_inactive");
      const [entry] = await audits(inactiveId);
      assert.deepEqual([entry.actor_type, entry.changes.reason], ["SYSTEM", "assignee_inactive"]);
    } finally {
      await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [repId]);
    }
    for (const title of ["Lost sight", "Gone away"]) assert.equal((await mailFor(title)).length, 0);
  });

  await t.test("AC-ENG-029: a failing mail provider is retried; five failures mark the reminder Failed", async () => {
    const port = process.env.MAILPIT_PORT;
    const times = [];
    const real = workerMail().send;
    workerMail().send = async function (message) { times.push(Date.now()); return real.call(this, message); };
    process.env.MAILPIT_PORT = "1";
    try {
      const task = await create({ title: "Never sent" });
      const id = await fire(task);
      const row = await status(id, "FAILED");
      assert.equal(row.attempts, 5);
      assert.equal(row.sent_at, null);
      assert.equal(times.length, 5);
      assert.ok(times[4] - times[3] >= 400, "the waits grow");
      assert.equal((await send("GET", T.task, { taskId: task.id })).reminders[0].status, "FAILED");
      await worker.get(ReminderDelivery).reconcile();
      await delay(200);
      assert.equal(times.length, 5, "a failed reminder is left alone");

      const later = await create({ title: "Sent in the end" });
      times.length = 0;
      const laterId = await fire(later);
      await until("two failures", () => times.length >= 2);
      process.env.MAILPIT_PORT = port;
      await status(laterId, "SENT");
      assert.equal((await mailFor("Sent in the end")).length, 1);
    } finally {
      process.env.MAILPIT_PORT = port;
      workerMail().send = real;
    }
    assert.equal((await mailFor("Never sent")).length, 0);
  });

  await t.test("attempts are counted in the database, so losing the job does not start them again", async () => {
    const task = await create({ title: "Four down" });
    await admin.query("update reminders set attempts = 4 where id = $1", [task.reminders[0].id]);
    const real = workerMail().send;
    let sends = 0;
    workerMail().send = async () => { sends += 1; throw new Error("down"); };
    try {
      const id = await fire(task);
      assert.equal((await status(id, "FAILED")).attempts, 5);
      await delay(400);
      assert.equal(sends, 1);
    } finally {
      workerMail().send = real;
    }
  });

  await t.test("a change made while the email is being sent stands", async () => {
    const task = await create({ title: "Moved while sending" });
    const real = workerMail().send;
    let release;
    let entered;
    const sending = new Promise((resolve) => { entered = resolve; });
    workerMail().send = async () => { entered(); await new Promise((resolve) => { release = resolve; }); return { providerMessageId: null }; };
    try {
      const id = await fire(task);
      await sending;
      // No lock is held during the send, so the member's change does not wait for the provider.
      const moved = await send("PATCH", T.reminder, { taskId: task.id, reminderId: id }, { expectedVersion: task.version, remindAt: minutes(200) });
      release();
      await until("the job ended", async () => (await (await jobOf(id)).getState()) === "completed");
      const row = await stored(id);
      assert.deepEqual([row.status, row.generation, row.attempts, row.sent_at], ["SCHEDULED", 2, 0, null]);
      assert.equal(moved.reminders[0].status, "SCHEDULED");
    } finally {
      workerMail().send = real;
    }
  });

  await t.test("a job that runs before its time waits; forged and malformed jobs do nothing", async () => {
    const task = await create({ title: "Too early" });
    const id = task.reminders[0].id;
    const deliver = (data) => worker.get(ReminderDelivery).deliver(data);
    await assert.rejects(deliver({ reminderId: id, workspaceId: ws.id, generation: 1 }), { code: "REMINDER_NOT_DUE" });
    const other = await workspace("Elsewhere", [{ user: owner, role: "OWNER" }]);
    await makeDue(task);
    await deliver({ reminderId: id, workspaceId: other.id, generation: 1 });
    await deliver({ reminderId: id, workspaceId: ws.id, generation: 2 });
    for (const bad of [null, {}, { reminderId: "x", workspaceId: ws.id, generation: 1 }, { reminderId: id, workspaceId: ws.id, generation: "1" }]) {
      await assert.rejects(deliver(bad), /Invalid reminder job/);
    }
    const row = await stored(id);
    assert.deepEqual([row.status, row.attempts], ["SCHEDULED", 0]);
    assert.equal((await mailFor("Too early")).length, 0);
  });

  await t.test("a workspace waiting for erasure sends nothing and keeps the reminder", async () => {
    const task = await create({ title: "Workspace closing" });
    const id = await makeDue(task);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days', erasure_requested_by = $2 where id = $1", [ws.id, ownerId]);
    const deliver = () => worker.get(ReminderDelivery).deliver({ reminderId: id, workspaceId: ws.id, generation: 1 });
    try {
      await deliver();
      assert.equal((await stored(id)).status, "SCHEDULED");
    } finally {
      await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null, erasure_requested_by = null where id = $1", [ws.id]);
    }
    await deliver();
    assert.equal((await stored(id)).status, "SENT");
  });

  await t.test("AC-OPS-030: a suspended workspace sends no reminder, and none late once it is open again", async () => {
    const [passed, ahead] = [await create({ title: "Passed meanwhile" }), await create({ title: "Still ahead" })];
    const id = await makeDue(passed);
    const deliver = (reminderId) => worker.get(ReminderDelivery).deliver({ reminderId, workspaceId: ws.id, generation: 1 });
    await suspend(admin, ws.id);
    try {
      await deliver(id);
      assert.equal((await stored(id)).status, "SCHEDULED", "it waits");
    } finally {
      await reactivate(admin, ws.id);
    }
    await deliver(id);
    assert.deepEqual([(await stored(id)).status, (await stored(id)).cancel_reason], ["CANCELLED", "workspace_suspended"]);
    assert.equal((await mailFor("Passed meanwhile")).length, 0);
    const later = ahead.reminders[0].id;
    await admin.query("update reminders set remind_at = clock_timestamp() where id = $1", [later]);
    await deliver(later);
    assert.equal((await stored(later)).status, "SENT", "one that came due after it is sent");
    await admin.query("update workspaces set reactivated_at = null where id = $1", [ws.id]);
  });

  await t.test("the reconciliation setting shows due Scheduled reminders only, and changes nothing", async () => {
    const database = worker.get(Database);
    const asJob = (query) => database.run({ systemJob: "due-reminders" }, async (tx) => (await tx.execute(query)).rows);
    const due = await makeDue(await create({ title: "Visible when due" }));
    const rows = await asJob(sql`select id, status, remind_at <= now() as due from reminders`);
    assert.ok(rows.some((r) => r.id === due));
    assert.ok(rows.every((r) => r.status === "SCHEDULED" && r.due));
    for (const table of ["tasks", "companies", "workspaces", "workspace_memberships", "audit_logs", "outbox_events"]) {
      assert.deepEqual(await asJob(sql`select 1 from ${sql.identifier(table)} limit 1`), [], table);
    }
    assert.deepEqual(await asJob(sql`update reminders set status = 'FAILED' returning id`), []);
    assert.deepEqual(await database.run({}, async (tx) => (await tx.execute(sql`select id from reminders`)).rows), []);
    await assert.rejects(database.run({ systemJob: "due-reminders", workspaceId: ws.id }, async () => {}), /without other context/);
    await admin.query("update reminders set status = 'CANCELLED', cancel_reason = 'member' where id = $1", [due]);
  });

  await t.test("AC-ENG-030: after ten minutes without a worker, each due reminder is sent once or cancelled", async () => {
    await worker.close();
    const kept = await create({ title: "Kept its job" });
    const lost = await create({ title: "Lost its job" });
    const finished = await create({ title: "Finished meanwhile" });
    const fresh = await create({ title: "Not due yet" });
    await send("POST", T.complete, { taskId: finished.id }, { expectedVersion: finished.version });
    const ids = [];
    worker = undefined;
    const api = app.get(JobQueues).queue("jobs");
    for (const task of [kept, lost]) ids.push(await makeDue(task, "10 minutes"));
    await (await api.getJob(`reminder.${ids[0]}.1`)).promote();
    await (await api.getJob(`reminder.${ids[1]}.1`)).remove();
    // Starting the worker reconciles at once; nothing else is asked for here.
    worker = await startWorker(options);
    for (const id of ids) await status(id, "SENT");
    await worker.get(ReminderDelivery).reconcile();
    await delay(300);
    for (const title of ["Kept its job", "Lost its job"]) assert.equal((await mailFor(title)).length, 1, title);
    assert.equal((await stored(finished.reminders[0].id)).status, "CANCELLED");
    assert.equal((await mailFor("Finished meanwhile")).length, 0);
    assert.equal((await stored(fresh.reminders[0].id)).status, "SCHEDULED");
    assert.equal(await count("select count(*) from reminders where status = 'SCHEDULED' and remind_at < now() - interval '2 minutes'"), 0, "none dropped");
  });

  await t.test("a reminder fires at its own time, not before", async () => {
    const id = onTheClock.reminders[0].id;
    const row = await until("the reminder is sent", async () => (await stored(id)).status === "SENT" && stored(id), 90_000);
    const late = row.sent_at.getTime() - new Date(clockAt).getTime();
    assert.ok(late >= 0 && late < 120_000, `sent ${late} ms after its time`);
    assert.equal((await mailFor("On the clock")).length, 1);
  });

  await t.test("all Redis data lost: overdue reminders are found again, and creating one never waits for Redis", async () => {
    const task = await create({ title: "After a flush" });
    const id = await makeDue(task, "3 minutes");
    await until("queued", () => jobOf(id));
    await redisCommand("FLUSHALL");
    await worker.get(ReminderDelivery).reconcile();
    await status(id, "SENT");
    assert.equal((await mailFor("After a flush")).length, 1);
    const original = app.get(JobQueues).schedule;
    app.get(JobQueues).schedule = async () => { await delay(1_500); throw new Error("redis away"); };
    try {
      const started = Date.now();
      await create({ title: "Redis away" });
      assert.ok(Date.now() - started < 1_000, "the response did not wait");
      await delay(1_600);
    } finally {
      app.get(JobQueues).schedule = original;
    }
  });
});

test("the message keeps to the title, the due time and the link", () => {
  // What an email can say is what it has variables for, whoever writes its text.
  assert.deepEqual(Object.keys(reminderEmail.variables).sort(), ["action.url", "task.due", "task.title"]);
  const message = renderSystemEmail(reminderEmail, { "task.title": "T", "task.due": "D", "action.url": "http://127.0.0.1:3000/w/w/tasks" });
  assert.deepEqual(Object.keys(message).sort(), ["html", "subject", "text"]);
  assert.equal(message.subject, "Reminder: T");
  assert.equal(message.text, "Reminder: T\n\nDue D\n\nOpen your tasks: http://127.0.0.1:3000/w/w/tasks\n\nYou get this email because the task is assigned to you in Folio CRM.");
});
