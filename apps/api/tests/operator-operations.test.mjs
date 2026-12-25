import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { sql } from "drizzle-orm";
import { Database, EventHandlers, HANDED_OFF, InboundLedger, InboundSources, JobQueues, Jobs, OperatorDatabase, OutboxRelay, Participants, outbox } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { startConsole } from "./operator-stack.mjs";
import { client } from "./stack.mjs";

const HOUR = 3_600_000;
const SECRET = "jane.doe@example.com";

async function until(what, check, ms = 20_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) assert.fail(`Never happened: ${what}`);
    await delay(50);
  }
}

// TC-OPS-008, background jobs and webhook logs: a real worker in this process, whose relay runs when a test says so.
test("TC-OPS-008 background jobs and webhook deliveries", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { app, admin, count, redisContainer, operator, entries, user, workspace, cleanup } = await startConsole(t, "folio_operator_operations_test");
  const worker = await startWorker({ relayIntervalMs: HOUR, reconcileIntervalMs: HOUR, retryBaseMs: 30 });
  cleanup.push(() => worker.close());
  const viewer = await operator("Read-only Admin");
  const mina = await operator("Operations Admin", "Mina Hart");
  const omar = await operator("Operations Admin", "Omar Diaz");
  const billing = await operator("Billing Admin");
  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const other = await workspace("Fabrikam", [{ user: owner, role: "OWNER" }]);
  const [ownerId, repId] = ws.memberships;

  const queues = app.get(JobQueues);
  const relay = worker.get(OutboxRelay);
  const database = worker.get(Database);
  const JOB = "jobs/{queue}/{jobId}";
  const at = (queue, id, action = "") => ({ path: `jobs/${queue}/${encodeURIComponent(id)}${action && `/${action}`}` });
  const read = (queue, id, who = viewer) => who.call("GET", JOB, at(queue, id));
  const retry = (queue, id, who = mina) => who.call("POST", `${JOB}/retry`, at(queue, id, "retry"));
  const cancel = (queue, id, reason = "Queued by mistake", who = mina) => who.call("POST", `${JOB}/cancel`, { ...at(queue, id, "cancel"), body: { reason } });
  const list = async (query = "", who = viewer) => {
    const res = await who.call("GET", "jobs", { path: `jobs${query}` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  };
  const refused = (res, status, code) => assert.deepEqual([res.status, res.code], [status, code], JSON.stringify(res.body));
  const state = async (queue, id) => (await queues.queue(queue).getJob(id))?.getState();
  const paused = async (queue, work) => {
    await queues.queue(queue).pause();
    try {
      return await work();
    } finally {
      await queues.queue(queue).resume();
    }
  };
  /** Both processes know the handlers, as in production. */
  const both = (Kind, register) => {
    for (const process of [app, worker]) register(process.get(Kind));
  };
  const teams = (name) => count("select count(*) from teams where name = $1", [name]);
  const produce = async (type, payload = {}, on = ws) => {
    const id = await database.run({ workspaceId: on.id }, (tx) => outbox.add(tx, { type, version: 1, payload, actorMembershipId: null }));
    await relay.relayOnce();
    return id;
  };

  let broken = true;
  const ran = [];
  both(EventHandlers, (handlers) => {
    handlers.register({
      name: "test.fragile", type: "test.fragile", version: 1,
      async handle(tx, event) {
        await tx.execute(sql`insert into teams (workspace_id, name) values (${event.workspaceId}::uuid, ${event.id})`);
        if (broken) throw new Error(`No mailbox for ${SECRET}`);
      },
    });
    handlers.register({ name: "test.sibling", type: "test.fragile", version: 1, handle: async (_tx, event) => { ran.push(event.id); } });
    handlers.register({
      name: "test.waits", type: "test.waits", version: 1,
      handle: async (_tx, event) => { ran.push(event.id); },
      onGiveUp: async (tx, event) => { await tx.execute(sql`insert into teams (workspace_id, name) values (${event.workspaceId}::uuid, ${`gave up ${event.id}`})`); },
    });
  });
  let release;
  both(Jobs, (jobs) => {
    jobs.handle({ name: "test.job", run: async (data) => { if (broken) throw new Error(`Refused by ${SECRET}`); ran.push(data.label); }, cancel: async () => {} });
    jobs.handle({ name: "test.slow", run: () => new Promise((resolve) => { release = resolve; }), cancel: async () => {} });
    jobs.handle({ name: "test.stubborn", run: async () => {}, cancel: async () => { throw new Error("The owner's records are away"); } });
  });

  await t.test("reading needs operations.view, changing needs operations.manage, and a refusal is logged", async () => {
    for (const [method, template, path, body] of [
      ["GET", "jobs"], ["GET", "jobs-summary"], ["GET", JOB, "jobs/jobs/x"], ["GET", "webhook-deliveries"], ["GET", "webhook-deliveries-summary"], ["GET", "webhook-deliveries/export"],
      ["GET", "webhook-deliveries/{deliveryId}", `webhook-deliveries/${randomUUID()}`],
    ]) refused(await billing.call(method, template, { path: path ?? template, body }), 403, "OPERATOR_FORBIDDEN");
    refused(await retry("jobs", "x", viewer), 403, "OPERATOR_FORBIDDEN");
    refused(await cancel("jobs", "x", "Because I can", viewer), 403, "OPERATOR_FORBIDDEN");
    refused(await viewer.call("POST", "webhook-deliveries/{deliveryId}/replay", { path: `webhook-deliveries/${randomUUID()}/replay` }), 403, "OPERATOR_FORBIDDEN");
  });

  await t.test("a job's address is checked, and one that is not there is 404", async () => {
    for (const path of ["jobs/other/x", `jobs/jobs/${"x".repeat(201)}`, "jobs/jobs/a%20b", "jobs/jobs/a%2Fb"]) assert.ok([400, 404].includes((await viewer.call("GET", JOB, { path })).status), path);
    refused(await read("jobs", "missing"), 404, "NOT_FOUND");
    refused(await retry("jobs", "missing"), 404, "NOT_FOUND");
    refused(await cancel("jobs", "missing"), 404, "NOT_FOUND");
    refused(await read("events", randomUUID()), 404, "NOT_FOUND");
  });

  await t.test("AC-OPS-038: a failed event is retried once by two at once, and what was done is not done again", async () => {
    const id = await produce("test.fragile");
    const job = `${id}.test.fragile`;
    await until("the event gave up", async () => (await state("events", job)) === "failed");
    await until("the other handler ran", () => ran.includes(id));
    const shown = (await read("events", job)).body.data;
    assert.deepEqual([shown.status, shown.name, shown.attempts, shown.maxAttempts, shown.errorCode, shown.business], ["dead", "test.fragile", 5, 5, "UNAVAILABLE", { id: ws.id, name: "Northwind Studio" }]);
    assert.deepEqual([shown.canRetry, shown.canCancel], [true, false]);
    assert.equal(await count("select count(*) from event_handler_failures where event_id = $1", [id]), 1);
    assert.equal(await teams(id), 0, "a failed attempt leaves nothing");

    broken = false;
    const answers = await Promise.all([retry("events", job), retry("events", job, omar)]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [204, 409]);
    await until("the retried event is done", async () => (await state("events", job)) === "completed");
    assert.equal(await teams(id), 1);
    assert.equal(ran.filter((one) => one === id).length, 1, "the handler that succeeded before did not run again");
    assert.equal(await count("select count(*) from event_handler_failures where event_id = $1", [id]), 0);
    refused(await retry("events", job), 409, "INVALID_TRANSITION");
    const logged = await entries("action = 'job.retry' and resource_id = $1 and result = 'SUCCESS'", [`events/${job}`]);
    assert.equal(logged.length, 1);
    assert.deepEqual([logged[0].business_id, logged[0].before.status, logged[0].after.status], [ws.id, "dead", "pending"]);
    const after = (await read("events", job)).body.data;
    assert.deepEqual(after.changes.map(({ action, reason }) => [action, reason]), [["retry", null]]);
  });

  await t.test("AC-OPS-038: retrying an event whose work was done after all changes nothing", async () => {
    broken = true;
    const id = await produce("test.fragile");
    const job = `${id}.test.fragile`;
    await until("the event gave up", async () => (await state("events", job)) === "failed");
    broken = false;
    // Its marker says that another run finished it.
    await admin.query("insert into processed_events (event_id, handler) values ($1, 'test.fragile')", [id]);
    assert.equal((await retry("events", job)).status, 204);
    await until("the retried event is done", async () => (await state("events", job)) === "completed");
    assert.equal(await teams(id), 0);
  });

  await t.test("a failed job is retried, and a delayed one runs now", async () => {
    broken = true;
    await queues.schedule({ name: "test.job", jobId: "retry-me", runAt: new Date(), data: { workspaceId: ws.id, label: "retry-me" } });
    await until("the job gave up", async () => (await read("jobs", "retry-me")).body.data?.status === "dead");
    broken = false;
    assert.equal((await retry("jobs", "retry-me")).status, 204);
    await until("the job ran", () => ran.includes("retry-me"));
    await queues.schedule({ name: "test.job", jobId: "later", runAt: new Date(Date.now() + HOUR), data: { workspaceId: ws.id, label: "later" } });
    const waiting = (await read("jobs", "later")).body.data;
    assert.deepEqual([waiting.status, waiting.canRetry, waiting.canCancel], ["delayed", true, true]);
    assert.ok(Math.abs(new Date(waiting.runAt).getTime() - Date.now() - HOUR) < 60_000);
    const answers = await Promise.all([retry("jobs", "later"), retry("jobs", "later", omar)]);
    assert.ok(answers.some(({ status }) => status === 204) && answers.every(({ status }) => [204, 409].includes(status)));
    await until("the delayed job ran", () => ran.includes("later"));
    await delay(200);
    assert.equal(ran.filter((label) => label === "later").length, 1);
    await paused("jobs", async () => {
      await queues.schedule({ name: "test.job", jobId: "pending", runAt: new Date(), data: { workspaceId: ws.id, label: "pending" } });
      refused(await retry("jobs", "pending"), 409, "INVALID_TRANSITION");
    });
  });

  await t.test("AC-OPS-039: cancelling needs a reason, and the job never runs", async () => {
    const id = await paused("events", async () => {
      const id = await produce("test.waits");
      const job = `${id}.test.waits`;
      for (const body of [undefined, {}, { reason: "" }, { reason: "         x" }, { reason: "x".repeat(501) }, { reason: "Queued by mistake", force: true }]) {
        assert.equal((await mina.call("POST", `${JOB}/cancel`, { ...at("events", job, "cancel"), body })).status, 400, JSON.stringify(body));
      }
      assert.equal(await state("events", job), "waiting");
      const answers = await Promise.all([cancel("events", job), cancel("events", job, "Also by mistake", omar)]);
      assert.equal(answers.filter(({ status }) => status === 204).length, 1);
      assert.ok(answers.every(({ status }) => [204, 404, 409].includes(status)));
      return id;
    });
    const job = `${id}.test.waits`;
    assert.equal(await count("select count(*) from processed_events where event_id = $1 and handler = 'test.waits'", [id]), 1, "nothing queues it again");
    assert.equal(await teams(`gave up ${id}`), 1, "its owner was told");
    await relay.reconcile(0);
    await delay(300);
    assert.ok(!ran.includes(id));
    const gone = (await read("events", job)).body.data;
    assert.deepEqual([gone.status, gone.name, gone.fields, gone.canRetry, gone.canCancel, gone.business.name], ["cancelled", "test.waits", null, false, false, "Northwind Studio"]);
    assert.equal(gone.changes[0].action, "cancel");
    assert.match(gone.changes[0].reason, /mistake/);
    assert.deepEqual((await list("?status=cancelled")).data.map((one) => one.id), [job]);
    refused(await cancel("events", job), 404, "NOT_FOUND");
  });

  await t.test("AC-OPS-039: a running job cannot be cancelled or retried, nor a finished one cancelled", async () => {
    await queues.schedule({ name: "test.slow", jobId: "slow", runAt: new Date(), data: { workspaceId: ws.id } });
    await until("the job runs", () => release);
    assert.equal((await read("jobs", "slow")).body.data.status, "running");
    refused(await cancel("jobs", "slow"), 409, "JOB_RUNNING");
    refused(await retry("jobs", "slow"), 409, "JOB_RUNNING");
    release();
    await until("the job is done", async () => (await state("jobs", "slow")) === "completed");
    refused(await cancel("jobs", "slow"), 409, "INVALID_TRANSITION");
    refused(await retry("jobs", "slow"), 409, "INVALID_TRANSITION");
    assert.equal(await count("select count(*) from operator_audit_logs where resource_id = 'jobs/slow' and result = 'SUCCESS'"), 0);
  });

  await t.test("a job whose cancellation cannot be recorded returns to its queue", async () => {
    await queues.schedule({ name: "test.stubborn", jobId: "stubborn", runAt: new Date(Date.now() + HOUR), data: { workspaceId: ws.id } });
    assert.equal((await cancel("jobs", "stubborn")).status, 503);
    const back = await queues.queue("jobs").getJob("stubborn");
    assert.equal(await back.getState(), "delayed");
    assert.ok(Math.abs(back.delay - HOUR) < 60_000, "at its own time");
    assert.equal(await count("select count(*) from operator_audit_logs where resource_id = 'jobs/stubborn' and result = 'SUCCESS'"), 0);
    await back.remove();
  });

  await t.test("each owner ends the record of a cancelled job", async () => {
    const one = async (text, params) => (await admin.query(`${text} returning id`, params)).rows[0].id;
    const exportId = await one("insert into export_jobs (workspace_id, entity, query, columns, status, row_count, file_name, created_by_membership_id) values ($1, 'LEAD', '{}', '[\"email\"]', 'RUNNING', 3, 'leads.csv', $2)", [ws.id, ownerId]);
    const importOf = (status) => one("insert into import_jobs (workspace_id, entity, file_name, status, headers, row_count, created_by_membership_id) values ($1, 'LEAD', 'leads.csv', $2, '[\"Email\"]', 3, $3)", [ws.id, status, ownerId]);
    const [checking, committing] = [await importOf("VALIDATING"), await importOf("COMMITTING")];
    const move = await one("insert into reassignment_jobs (workspace_id, source_membership_id, target_membership_id, entities, open_only, preview_counts, created_by_membership_id) values ($1, $2, $3, '{LEAD}', true, '{}', $3)", [ws.id, repId, ownerId]);
    const taskOf = async (on, member) => {
      const lead = await one("insert into leads (workspace_id, last_name, email, owner_membership_id) values ($1, 'Doe', 'lead@example.com', $2)", [on.id, member]);
      return one("insert into tasks (workspace_id, title, lead_id, assignee_membership_id, created_by_membership_id, due_at) values ($1, 'Call back', $2, $3, $3, now() + interval '2 days')", [on.id, lead, member]);
    };
    const task = await taskOf(ws, repId);
    const reminder = await one("insert into reminders (workspace_id, task_id, remind_at) values ($1, $2, now() + interval '1 day')", [ws.id, task]);
    const later = new Date(Date.now() + HOUR);
    for (const [name, jobId, data, table, id, status, failure] of [
      ["data-transfer.export", "export", { exportId }, "export_jobs", exportId, "FAILED", "INTERRUPTED"],
      ["data-transfer.import", "check", { jobId: checking }, "import_jobs", checking, "CANCELLED", null],
      ["data-transfer.import", "commit", { jobId: committing }, "import_jobs", committing, "FAILED", "INTERRUPTED"],
      ["tenancy.reassign", "move", { jobId: move }, "reassignment_jobs", move, "FAILED", "INTERRUPTED"],
      ["engagement.reminder-delivery", "reminder", { reminderId: reminder, generation: 1 }, "reminders", reminder, "FAILED"],
    ]) {
      await queues.schedule({ name, jobId, runAt: later, data: { workspaceId: ws.id, ...data }, long: table === "export_jobs" });
      const queue = table === "export_jobs" ? "long-jobs" : "jobs";
      const res = await cancel(queue, jobId);
      assert.equal(res.status, 204, `${name}: ${res.text}`);
      const { rows: [row] } = await admin.query(`select * from ${table} where id = $1`, [id]);
      assert.equal(row.status, status, name);
      if (failure !== undefined) assert.equal(row.failure_code, failure, name);
      assert.equal(await state(queue, jobId), undefined);
    }
    // A reminder that was planned anew since keeps its new time.
    const moved = await one("insert into reminders (workspace_id, task_id, remind_at, generation, status) values ($1, $2, now() + interval '1 day', 2, 'SCHEDULED')", [other.id, await taskOf(other, other.memberships[0])]);
    await queues.schedule({ name: "engagement.reminder-delivery", jobId: "stale", runAt: later, data: { workspaceId: other.id, reminderId: moved, generation: 1 } });
    assert.equal((await cancel("jobs", "stale")).status, 204);
    assert.equal(await count("select count(*) from reminders where id = $1 and status = 'SCHEDULED'", [moved]), 1);
  });

  await t.test("schedules and work without an end of its own cannot be cancelled", async () => {
    const scheduled = await until("the worker's schedules", async () => (await list("?search=repeat:&status=delayed")).data[0]);
    assert.deepEqual([scheduled.canRetry, scheduled.canCancel], [false, false]);
    refused(await cancel(scheduled.queue, scheduled.id), 409, "INVALID_TRANSITION");
    refused(await retry(scheduled.queue, scheduled.id), 409, "INVALID_TRANSITION");
    assert.equal(await state(scheduled.queue, scheduled.id), "delayed");
    for (const name of ["platform.erase-workspace", "customers.merge", "unknown.job"]) {
      await queues.schedule({ name, jobId: `keep.${name}`, runAt: new Date(Date.now() + HOUR), data: { workspaceId: ws.id } });
      assert.equal((await read("jobs", `keep.${name}`)).body.data.canCancel, false);
      refused(await cancel("jobs", `keep.${name}`), 409, "INVALID_TRANSITION");
      assert.equal(await state("jobs", `keep.${name}`), "delayed");
      await (await queues.queue("jobs").getJob(`keep.${name}`)).remove();
    }
  });

  await t.test("AC-OPS-041: a job shows the names of its fields, not what is in them", async () => {
    const recordId = randomUUID();
    await queues.queue("jobs").add("test.job", { workspaceId: ws.id, recordId, accountId: SECRET, email: SECRET, handler: `mail ${SECRET}`, note: { text: SECRET, [SECRET]: 1 }, [`to ${SECRET}`]: true }, { jobId: "private", delay: HOUR });
    const res = await read("jobs", "private");
    assert.ok(!res.text.includes("jane"), res.text);
    const fields = Object.fromEntries(res.body.data.fields.map(({ name, ...field }) => [name, field]));
    assert.deepEqual(fields.workspaceId, { type: "text", size: 36, value: ws.id });
    assert.deepEqual(fields.recordId, { type: "text", size: 36, value: recordId });
    for (const name of ["accountId", "email", "handler", "note.text"]) assert.equal(fields[name].value, null, name);
    assert.deepEqual(fields.email, { type: "text", size: SECRET.length, value: null });
    const all = await list("?limit=100");
    assert.ok(!JSON.stringify(all).includes("jane"));
    await (await queues.queue("jobs").getJob("private")).remove();
  });

  await t.test("the list filters, searches, sorts and pages, and the counts agree", async () => {
    const due = new Date(Date.now() + HOUR);
    for (let n = 0; n < 12; n += 1) await queues.schedule({ name: "test.job", jobId: `listed-${String(n).padStart(2, "0")}`, runAt: due, data: { workspaceId: n % 2 ? other.id : ws.id } });
    const found = await list("?search=LISTED-&limit=5");
    assert.deepEqual([found.data.length, found.total, found.more], [5, 12, false]);
    const pages = [];
    for (const page of [1, 2, 3]) pages.push(...(await list(`?search=listed-&limit=5&page=${page}&sort=created`)).data.map(({ id }) => id));
    assert.equal(new Set(pages).size, 12);
    assert.equal(pages[0], "listed-00");
    assert.deepEqual((await list("?search=listed-&page=9")).data, []);
    const named = await list("?search=fabrikam&status=delayed&limit=100");
    assert.ok(named.total >= 6 && named.data.every((job) => job.business?.name === "Fabrikam" && job.status === "delayed"));
    assert.equal((await list(`?search=${other.id}&status=delayed`)).total, named.total);
    assert.ok((await list("?queue=long-jobs,events&limit=100")).data.every(({ queue }) => queue !== "jobs"));
    const names = (await list("?sort=name&limit=100")).data.map(({ name }) => name);
    assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, "en")));
    assert.equal((await list("?search=nothing-like-this")).total, 0);
    for (const query of ["?status=stuck", "?queue=mail", "?sort=business", "?page=0", "?limit=1000", "?workspaceId=x"]) assert.equal((await viewer.call("GET", "jobs", { path: `jobs${query}` })).status, 400, query);
    const { queues: counts } = (await viewer.call("GET", "jobs-summary")).body.data;
    assert.deepEqual(counts.map(({ queue }) => queue), ["events", "jobs", "long-jobs"]);
    assert.equal(counts[1].delayed, (await list("?queue=jobs&status=delayed&limit=100")).total);
    assert.equal(counts[1].dead + counts[1].failed, (await list("?queue=jobs&status=dead,failed")).total);
  });

  // Webhooks. A source of this test's own, next to the real custom webhook.
  let outcome;
  const applied = [];
  // The registry is closed after start-up, so this one joins the list it made.
  both(Participants, (participants) => participants.list(InboundSources).push({ name: "test.hook", impl: {
    source: "test.hook", retentionDays: 7,
    async process(tx, delivery) {
      if (outcome === "throw") throw new Error(SECRET);
      if (outcome === "wait") return HANDED_OFF;
      const { rowCount } = await tx.execute(sql`insert into teams (workspace_id, name) select ${delivery.workspaceId}::uuid, ${delivery.externalId} where not exists (select 1 from teams where name = ${delivery.externalId})`);
      applied.push([delivery.externalId, rowCount]);
    },
  } }));
  const ledger = app.get(InboundLedger);
  const receive = async (externalId, { on = ws, body = JSON.stringify({ name: "Jane Doe", email: SECRET, source: "jane-doe", handler: "jane", leadId: randomUUID(), [SECRET]: 1 }) } = {}) => {
    const { deliveryId } = await ledger.receive({ workspaceId: on?.id ?? null, source: "test.hook", targetId: null, externalId, body: Buffer.from(body) });
    await relay.relayOnce();
    return deliveryId;
  };
  const delivery = (id, who = viewer) => who.call("GET", "webhook-deliveries/{deliveryId}", { path: `webhook-deliveries/${id}` });
  const replay = (id, who = mina) => who.call("POST", "webhook-deliveries/{deliveryId}/replay", { path: `webhook-deliveries/${id}/replay` });
  const settled = (id, status) => until(`${id} is ${status}`, async () => (await delivery(id)).body.data.status === status);
  const deliveries = async (query = "", who = viewer) => {
    const res = await who.call("GET", "webhook-deliveries", { path: `webhook-deliveries${query}` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  };

  await t.test("AC-OPS-040: a failed delivery is replayed as a new one that names the first", async () => {
    outcome = "throw";
    const id = await receive("first");
    await settled(id, "FAILED");
    outcome = undefined;
    const res = await replay(id);
    assert.equal(res.status, 201);
    const again = res.body.data;
    assert.deepEqual([again.replayOf, again.status, again.source, again.business.id], [id, "RECEIVED", "test.hook", ws.id]);
    assert.notEqual(again.id, id);
    refused(await replay(id), 409, "DELIVERY_NOT_REPLAYABLE");
    refused(await replay(again.id), 409, "DELIVERY_NOT_REPLAYABLE");
    await relay.relayOnce();
    await settled(again.id, "PROCESSED");
    assert.equal((await delivery(id)).body.data.status, "FAILED", "the first keeps its history");
    assert.deepEqual(applied, [["first", 1]]);
    const { rows } = await admin.query("select external_id, payload_expires_at from inbound_deliveries where id = any($1)", [[id, again.id]]);
    assert.deepEqual([rows[0].external_id, rows[0].payload_expires_at], [rows[1].external_id, rows[1].payload_expires_at], "not kept longer than the first");
    const [logged] = await entries("action = 'delivery.replay' and resource_id = $1 and result = 'SUCCESS'", [id]);
    assert.deepEqual([logged.business_id, logged.details.replay], [ws.id, again.id]);

    // Replaying what was applied goes through the module's own check and applies nothing twice.
    const answers = await Promise.all([replay(again.id), replay(id, omar)]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [201, 409]);
    const third = answers.find(({ status }) => status === 201).body.data;
    assert.equal(third.replayOf, id, "a replay of a replay names the first");
    await relay.relayOnce();
    await settled(third.id, "PROCESSED");
    assert.deepEqual(applied, [["first", 1], ["first", 0]]);
    assert.equal(await teams("first"), 1);
    const chain = (await deliveries(`?search=${id}`)).data;
    assert.equal(chain.length, 3);
  });

  await t.test("a delivery without a body, a business or an end is not replayed", async () => {
    outcome = undefined;
    const expired = await receive("expired");
    await settled(expired, "PROCESSED");
    await admin.query("update inbound_deliveries set payload = null where id = $1", [expired]);
    refused(await replay(expired), 409, "CONTENT_EXPIRED");
    const shown = (await delivery(expired)).body.data;
    assert.deepEqual([shown.content, shown.contentExpiresAt], [null, null]);

    outcome = "wait";
    const waiting = await receive("waiting");
    refused(await replay(waiting), 409, "DELIVERY_NOT_REPLAYABLE");
    outcome = undefined;

    const { deliveryId: nobody } = await ledger.receive({ workspaceId: null, source: "test.hook", targetId: null, externalId: "nobody", body: Buffer.from("{}") }).then(() => admin.query("select id as \"deliveryId\" from inbound_deliveries where external_id = 'nobody'")).then(({ rows }) => rows[0]);
    refused(await replay(nobody), 409, "DELIVERY_NOT_REPLAYABLE");
    assert.equal((await delivery(nobody)).body.data.business, null);
    refused(await replay(randomUUID()), 404, "NOT_FOUND");
    assert.equal((await viewer.call("GET", "webhook-deliveries/{deliveryId}", { path: "webhook-deliveries/nonsense" })).status, 400);
  });

  await t.test("AC-OPS-041: a delivery shows the fields it had, never a value from outside", async () => {
    const id = await receive("shown");
    await settled(id, "PROCESSED");
    const res = await delivery(id);
    assert.ok(!/jane|shown/i.test(res.text), res.text);
    assert.ok(res.body.data.content.bytes > 0);
    assert.ok(res.body.data.content.fields.every(({ value }) => value === null));
    assert.deepEqual(res.body.data.content.fields.map(({ name }) => name), ["name", "email", "source", "handler", "leadId", "(unnamed field)"]);
    const form = await receive("form", { body: `email=${SECRET}` });
    assert.deepEqual((await delivery(form)).body.data.content.fields, []);
    // Even the console's own database role cannot read what is not shown.
    await assert.rejects(app.get(OperatorDatabase).run((tx) => tx.execute(sql`select payload from inbound_deliveries`)));
    await assert.rejects(app.get(OperatorDatabase).run((tx) => tx.execute(sql`select external_id from inbound_deliveries`)));
  });

  await t.test("deliveries are filtered, searched, paged and exported", async () => {
    outcome = "throw";
    const failed = await receive("=cmd()", { on: other });
    await settled(failed, "FAILED");
    outcome = undefined;
    const every = await deliveries("?limit=100");
    assert.equal(every.total, await count("select count(*) from inbound_deliveries"));
    assert.deepEqual((await deliveries("?status=FAILED&search=fabri")).data.map(({ id }) => id), [failed]);
    assert.equal((await deliveries("?source=test.hook,hook.custom")).total, every.total);
    assert.equal((await deliveries("?source=hook.custom")).total, 0);
    assert.equal((await deliveries("?search=100%25")).total, 0, "a percent sign is a character");
    const oldest = (await deliveries("?sort=received&limit=2&page=2")).data;
    assert.deepEqual(oldest.map(({ id }) => id), every.data.map(({ id }) => id).reverse().slice(2, 4));
    const today = new Date().toISOString().slice(0, 10);
    assert.equal((await deliveries(`?from=${today}&to=${today}`)).total, every.total);
    assert.equal((await deliveries("?to=2020-01-01")).total, 0);
    for (const query of ["?from=2026-02-02&to=2026-02-01", "?status=LOST", "?source=A%20B", "?sort=status"]) assert.equal((await viewer.call("GET", "webhook-deliveries", { path: `webhook-deliveries${query}` })).status, 400, query);
    const csv = await viewer.call("GET", "webhook-deliveries/export", { path: "webhook-deliveries/export?search=fabrikam" });
    assert.equal(csv.status, 200);
    const lines = csv.text.replace(/^\uFEFF/, "").trim().split("\r\n");
    assert.equal(lines.length, 2);
    assert.ok(lines[1].includes(failed) && lines[1].includes("Fabrikam") && !csv.text.includes("cmd"));
    const [logged] = await entries("action = 'delivery.export'");
    assert.deepEqual([logged.details.rows, logged.details.filters.search], [1, "fabrikam"]);
    const summary = (await viewer.call("GET", "webhook-deliveries-summary")).body.data;
    assert.equal(Object.values(summary.statuses).reduce((sum, n) => sum + n, 0), every.total);
    assert.ok(summary.sources.includes("test.hook") && summary.sources.length > 1);
  });

  await t.test("AC-OPS-040: replaying a real webhook adds no second lead", async () => {
    const base = await app.getUrl();
    const call = await client(base);
    const root = "/api/v1/workspaces/{workspaceId}";
    const send = async (template, body, sourceId, status = 201) => {
      const res = await call("POST", `${root}/${template}`, { path: `${root}/${template}`.replace("{workspaceId}", ws.id).replace("{sourceId}", sourceId), as: owner, body, headers: { "Idempotency-Key": randomUUID() } });
      assert.equal(res.status, status, JSON.stringify(res.body));
      return res.body.data;
    };
    const hook = await send("integrations/connections/webhook", { displayName: "Website form" });
    const source = await send("capture-sources", { connectionId: hook.connection.id, displayName: "Enquiries", leadSource: "WEBSITE", defaultOwnerMembershipId: repId });
    await send("capture-sources/{sourceId}/mappings", { expectedVersion: 1, rules: [{ from: "name", to: "fullName" }, { from: "email", to: "email" }] }, source.id);
    await send("capture-sources/{sourceId}/activate", { expectedVersion: 2 }, source.id, 200);
    const body = JSON.stringify({ name: "Jordan Ellis", email: "jordan@example.com" });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = `v1=${createHmac("sha256", Buffer.from(hook.signingSecret, "utf8")).update(`${timestamp}.${body}`).digest("hex")}`;
    assert.equal((await fetch(`${base}${hook.connection.intakePath}`, { method: "POST", headers: { "Content-Type": "application/json", "Folio-Timestamp": timestamp, "Folio-Signature": signature }, body })).status, 200);
    const leads = () => count("select count(*) from leads where email = 'jordan@example.com'");
    const finish = (id) => until("the delivery is processed", async () => {
      await relay.relayOnce();
      return (await delivery(id)).body.data.status === "PROCESSED";
    });
    const id = (await deliveries("?source=hook.custom-webhook")).data[0].id;
    await finish(id);
    assert.equal(await leads(), 1);
    const again = (await replay(id)).body.data.id;
    await finish(again);
    assert.equal(await leads(), 1);
    assert.equal(await count("select count(*) from lead_submissions where workspace_id = $1", [ws.id]), 1);
  });

  await t.test("with the queues away the pages say so, and the webhook log still answers", async () => {
    await redisContainer.stop({ remove: false });
    const answers = await Promise.all([viewer.call("GET", "jobs"), viewer.call("GET", "jobs-summary")]);
    for (const res of answers) assert.equal(res.status, 503, res.text);
    assert.notEqual((await read("jobs", "listed-00")).status, 404, "unknown is not gone");
  });
});
