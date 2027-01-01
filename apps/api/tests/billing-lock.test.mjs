import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FormTokens } from "../dist/acquisition/form-tokens.js";
import { RuleDispatcher } from "../dist/automation/dispatcher.js";
import { RunExecutor } from "../dist/automation/executor.js";
import { RuleSchedules } from "../dist/automation/schedules.js";
import { Sending } from "../dist/communication/sending.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { ImportRunner } from "../dist/data-transfer/process.js";
import { EventConsumer } from "../dist/platform/public.js";
import { W, ok, startBilling } from "./billing-stack.mjs";
import { origin } from "./stack.mjs";

const bundle = JSON.parse(readFileSync(new URL("../../../docs/openapi/generated/openapi.json", import.meta.url), "utf8"));
const R = `${W}/automation-rules`;
const LEAD = ["leads.read", "leads.update", "tasks.create", "activities.log"];

// TC-BIL-003, second half (AC-BIL-010, AC-BIL-017): what a locked workspace still does, and what waits.
test("TC-BIL-003 a locked workspace reads, exports and waits", async (t) => {
  const { app, base, admin, user, workspace, count, fake, lock, pay, call } = await startBilling(t, "folio_billing_lock_test");
  const owner = await user("Olga Owner");
  const leaver = await user("Lee Leaver");
  const { id } = await workspace("Paused Co", [{ user: owner, role: "OWNER" }, { user: leaver, role: "REP" }]);
  const as = owner;
  const post = (template, body, options = {}) => call("POST", template, { id, as, body, ...options });
  const lockNow = () => admin.query("update subscriptions set state = 'LOCKED' where workspace_id = $1", [id]);
  const consumer = app.get(EventConsumer);
  const received = async () => {
    const { rows } = await admin.query("select id, workspace_id from outbox_events o where type = 'platform.inbound-received' and not exists (select 1 from processed_events p where p.event_id = o.id)");
    for (const row of rows) await consumer.consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
  };

  // One of everything that takes something in.
  const form = ok(await post(`${W}/capture-forms`, { displayName: "Quote", leadSource: "WEBSITE" }, { key: true }), 201);
  const field = (key, extra = {}) => ({ key, label: key, required: false, ...extra });
  const fields = [field("lastName", { required: true }), field("email"), field("phone")];
  const saved = ok(await post(`${W}/capture-forms/{sourceId}/versions`, { expectedVersion: form.version, title: "Quote", fields, consent: null, successMessage: "Thanks.", redirectUrl: null, allowedOrigins: [] }, { ids: { sourceId: form.id } }), 201);
  ok(await post(`${W}/capture-sources/{sourceId}/activate`, { expectedVersion: saved.version }, { ids: { sourceId: form.id } }));
  const live = ok(await call("GET", `${W}/capture-forms/{sourceId}`, { id, as, ids: { sourceId: form.id } }));
  const formUrl = `${base}/public/forms/${live.publicUrl.split("/f/")[1]}`;
  const submit = () =>
    fetch(`${formUrl}/submissions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ token: app.get(FormTokens).issue(form.id, live.formVersion, Date.now() - 10_000), answers: { lastName: "Visitor", email: "visitor@example.test" } }),
    });
  const hook = ok(await post(`${W}/integrations/connections/webhook`, { displayName: "Hook" }, { key: true }), 201);
  const hookUrl = hook.connection.intakePath;
  const deliver = () => {
    const [body, timestamp] = [JSON.stringify({ name: randomUUID() }), String(Math.floor(Date.now() / 1000))];
    const signature = `v1=${createHmac("sha256", hook.signingSecret).update(`${timestamp}.${body}`).digest("hex")}`;
    return fetch(`${base}${hookUrl}`, { method: "POST", headers: { "Content-Type": "application/json", "Folio-Timestamp": timestamp, "Folio-Signature": signature }, body });
  };
  const { secret } = ok(await post(`${W}/api-keys`, { name: "Key", ceiling: ["leads.read", "leads.create"], visibility: "WORKSPACE", expiresInDays: 30 }, { key: true }), 201);
  const byKey = (method, body) =>
    fetch(`${base}/public/api/v1/leads`, { method, headers: { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", "Idempotency-Key": randomUUID() }, ...(body ? { body: JSON.stringify(body) } : {}) });
  assert.ok((await submit()).ok, "the form takes answers");
  assert.ok((await deliver()).ok, "the webhook takes deliveries");
  assert.equal((await byKey("POST", { lastName: "Key", email: "key@example.test" })).status, 201);
  await received();
  const lead = (await admin.query("select id from leads where email = 'key@example.test'")).rows[0].id;
  // What an export or a sign-in may write is left out.
  const apart = "'subscriptions', 'audit_logs', 'auth_sessions', 'api_keys', 'export_jobs', 'idempotency_keys', 'outbox_events'";
  const tables = (await admin.query(`select tablename from pg_tables where schemaname = 'public' and tablename not in (${apart})`)).rows.map((row) => row.tablename);
  const contents = async () => Object.fromEntries(await Promise.all(tables.map(async (name) => [name, await count(`select count(*) from "${name}"`)])));

  await t.test("AC-BIL-010 reads and exports work, every write is refused, and nothing is deleted", async () => {
    // The system pick lists get their options when they are first read, so that is done before counting.
    ok(await call("GET", `${W}/option-sets`, { id, as }));
    const condition = { op: "and", children: [{ field: "email", operator: "eq", value: "key@example.test" }] };
    const segment = ok(await post(`${W}/segments`, { name: "Keys", entity: "LEAD", filter: condition }), 201);
    await lock(id);
    const before = await contents();
    // The commands that only read, export, take access away or erase. Any other must be refused, also one that is added later.
    const open = [
      "approveSupportAccess", "countSegment", "createCheckout", "createExport", "createPortalSession", "createSupportRequest", "deleteWebhook", "denySupportAccess", "disconnectChannelAccount", "disconnectConnection", "dryRunAutomationRule", "endSupportAccess", "previewCompanyMerge", "previewContactMerge", "previewReassignment", "queryCompanies", "queryContacts", "queryDeals",
      "queryLeads", "renderTemplate", "replyToSupportRequest", "requestErasure", "revokeApiKey", "revokeInvitation", "revokeRecordShare", "searchRecords", "solveSupportRequest", "testCaptureMapping",
      "testRouting", "testScoringModel", "updateMembership",
    ];
    const allowed = [];
    let checked = 0;
    for (const [template, item] of Object.entries(bundle.paths)) {
      if (!template.startsWith(W)) continue;
      for (const [method, operation] of Object.entries(item)) {
        if (!["post", "put", "patch", "delete"].includes(method)) continue;
        // Cancelling an erasure goes another way, because a workspace awaiting erasure is hidden from everything else.
        if (operation.operationId === "cancelErasure") continue;
        const body = operation.requestBody?.content?.["multipart/form-data"] ? new FormData() : {};
        const res = await call(method.toUpperCase(), template, { id, as, body, contract: false });
        checked += 1;
        if (res.status !== 402) {
          allowed.push(operation.operationId);
          continue;
        }
        assert.equal(res.body.error.code, "WORKSPACE_LOCKED", operation.operationId);
        assert.ok(operation.responses["402"], `${operation.operationId} documents 402`);
      }
    }
    assert.ok(checked > 140, `${checked} commands`);
    assert.deepEqual(allowed.sort(), open);

    const found = ok(await post(`${W}/leads/query`, { filter: { op: "and", children: [{ field: "email", operator: "eq", value: "key@example.test" }] } }));
    assert.equal(found.length, 1);
    assert.equal(ok(await call("GET", `${W}/leads/{leadId}`, { id, as, ids: { leadId: lead } })).id, lead);
    assert.deepEqual(ok(await call("GET", `${W}/segments`, { id, as })), [segment]);
    assert.deepEqual(ok(await call("GET", `${W}/segments/counts`, { id, as })), [{ segmentId: segment.id, count: 1 }]);
    assert.deepEqual(ok(await post(`${W}/segments/count`, { entity: "LEAD", filter: condition })), { count: 1 });
    const exported = await post(`${W}/exports`, { entity: "LEAD", columns: ["lastName", "email"] }, { key: true, contract: false });
    assert.deepEqual([exported.status, exported.headers.get("content-type")?.split(";")[0]], [200, "text/csv"]);
    assert.equal((await byKey("GET")).status, 200);
    const written = await byKey("POST", { lastName: "Late", email: "late@example.test" });
    assert.deepEqual([written.status, (await written.json()).error.code], [402, "WORKSPACE_LOCKED"]);
    // Strangers get the answer of an address that is not there.
    for (const res of [await submit(), await deliver(), await fetch(formUrl)]) assert.deepEqual([res.status, (await res.json()).error.code], [404, "NOT_FOUND"]);
    assert.deepEqual(await contents(), before);

    // Who may not do it at all is told that first.
    const rep = await user("Rae Rep");
    await admin.query("insert into workspace_memberships (workspace_id, user_id, role) values ($1, $2, 'REP')", [id, rep.id]);
    assert.equal((await call("POST", `${W}/teams`, { id, as: rep, body: { name: "North" } })).status, 403);
    // Another workspace is not affected.
    const free = await workspace("Free Co", [{ user: owner, role: "OWNER" }]);
    ok(await call("POST", `${W}/teams`, { id: free.id, as, body: { name: "North" } }), 201);
  });

  await t.test("a locked workspace can still take access away, but not give it", async () => {
    await pay(id);
    const extra = ok(await post(`${W}/api-keys`, { name: "Leaked", ceiling: ["leads.read"], visibility: "WORKSPACE", expiresInDays: 30 }, { key: true }), 201);
    const invited = ok(await post(`${W}/invitations`, { email: "maybe@example.test", role: "REP" }), 201);
    const spare = ok(await post(`${W}/integrations/connections/webhook`, { displayName: "Spare" }, { key: true }), 201);
    await lockNow();
    const listed = async () => ok(await call("GET", `${W}/memberships`, { id, as })).find((one) => one.name === "Lee Leaver");
    const member = await listed();
    const change = (body) => call("PATCH", `${W}/memberships/{membershipId}`, { id, as, ids: { membershipId: member.membershipId }, body: { expectedVersion: member.version, ...body } });
    const promoted = await change({ role: "ADMIN" });
    assert.deepEqual([promoted.status, promoted.body.error.code], [402, "WORKSPACE_LOCKED"]);
    assert.equal(ok(await change({ status: "DEACTIVATED" })).status, "DEACTIVATED");
    assert.equal((await call("GET", `${W}/leads`, { id, as: leaver, contract: false })).status, 404, "the member is out at once");
    assert.ok(ok(await post(`${W}/api-keys/{apiKeyId}/revoke`, undefined, { ids: { apiKeyId: extra.key.id } })).revokedAt);
    assert.equal((await fetch(`${base}/public/api/v1/leads`, { headers: { Authorization: `Bearer ${extra.secret}` } })).status, 401);
    ok(await post(`${W}/integrations/connections/{connectionId}/disconnect`, { expectedVersion: spare.connection.version }, { ids: { connectionId: spare.connection.id } }));
    assert.equal((await call("DELETE", `${W}/invitations/{invitationId}`, { id, as, ids: { invitationId: invited.invitationId } })).status, 204);
  });

  await t.test("an Owner can take back the erasure of a locked workspace", async () => {
    const gone = await workspace("Leaving Co", [{ user: owner, role: "OWNER" }]);
    await lock(gone.id);
    // The request itself is among the commands above that a lock does not stop.
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days' where id = $1", [gone.id]);
    assert.ok((await call("DELETE", `${W}/erasure`, { id: gone.id, as })).status < 300);
  });

  await pay(id);
  assert.ok((await submit()).ok, "paid: the form takes answers again");

  await t.test("AC-BIL-017 automation stops before its next step and goes on after payment", async () => {
    const [executor, dispatcher, schedules] = [app.get(RunExecutor), app.get(RuleDispatcher), app.get(RuleSchedules)];
    const steps = [];
    for (const name of ["One", "Two"]) steps.push({ action: "add-tag", tagId: ok(await post(`${W}/tags`, { name, color: "GREEN" }), 201).id });
    const rule = async (trigger) => {
      const made = ok(await post(R, { name: "Rule", trigger, condition: null, steps, ceiling: LEAD }), 201);
      return ok(await post(`${R}/{ruleId}/activate`, { expectedVersion: made.version }, { ids: { ruleId: made.id } }));
    };
    const onCreate = await rule({ kind: "lead.created" });
    const made = ok(await post(`${W}/leads`, { lastName: "Auto", email: "auto@example.test" }), 201);
    const { rows: [event] } = await admin.query("select id from outbox_events where type = 'leads.lead-created' and payload->>'leadId' = $1", [made.id]);
    await consumer.consume({ eventId: event.id, handler: "automation.lead-created", workspaceId: id });
    const run = async () => (await admin.query("select id, status, attempts, (select count(*)::int from automation_run_steps s where s.run_id = r.id) as steps from automation_runs r where rule_id = $1", [onCreate.id])).rows[0];
    const { id: runId } = await run();
    // The workspace locks between the two steps.
    const step = executor.step;
    executor.step = async (...args) => {
      executor.step = step;
      return step.apply(executor, args);
    };
    const next = executor.next;
    executor.next = async (...args) => {
      const more = await next.apply(executor, args);
      executor.next = next;
      await lockNow();
      return more;
    };
    await executor.execute(id, runId);
    assert.deepEqual(await run(), { id: runId, status: "RUNNING", attempts: 0, steps: 1 });
    for (let i = 0; i < 7; i++) await executor.execute(id, runId);
    assert.deepEqual(await run(), { id: runId, status: "RUNNING", attempts: 0, steps: 1 }, "waiting uses up no attempts");
    await admin.query("update automation_runs set created_at = now() - interval '5 minutes' where id = $1", [runId]);
    const queued = [];
    const queue = dispatcher.queue;
    dispatcher.queue = async (_, one) => queued.push(one);
    await dispatcher.recover();
    assert.deepEqual(queued, []);

    // A schedule that was due on each of three days.
    await pay(id);
    const clock = await rule({ kind: "daily", record: "LEAD", time: "00:00" });
    await lockNow();
    await admin.query("update automation_schedule_marks set next_at = date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' - interval '2 days' where rule_id = $1", [clock.id]);
    const clocked = (status = "%") => count("select count(*) from automation_runs where rule_id = $1 and status like $2", [clock.id, status]);
    await schedules.round();
    assert.equal(await clocked(), 0);

    await pay(id);
    await dispatcher.recover();
    dispatcher.queue = queue;
    assert.deepEqual(queued, [runId]);
    await executor.execute(id, runId);
    const done = await run();
    assert.deepEqual([done.status, done.steps], ["SUCCEEDED", 2]);
    assert.equal(await count("select count(*) from automation_run_steps where run_id = $1 and status = 'SUCCEEDED'", [runId]), 2);
    await schedules.round();
    const leads = await count("select count(*) from leads where workspace_id = $1 and archived_at is null", [id]);
    assert.equal(await clocked(), leads, "one day of the three, once for each lead");
    assert.equal(await clocked("SUCCEEDED"), leads);
    await schedules.round();
    assert.equal(await clocked(), leads);

    // Runs that were added but not done when the lock came.
    await admin.query("update automation_runs set status = 'QUEUED', started_at = null, finished_at = null, attempts = 0 where rule_id = $1", [clock.id]);
    await lockNow();
    const began = Date.now();
    await schedules.round();
    assert.ok(Date.now() - began < 20_000, "locked runs do not keep the round busy");
    assert.equal(await clocked("QUEUED"), leads);
    await pay(id);
    await schedules.round();
    assert.equal(await clocked("QUEUED"), 0);
  });

  await t.test("AC-BIL-017 a mailbox is not read and an email not sent until payment, then each once", async () => {
    const [sync, sender] = [app.get(MailboxSync), app.get(Sending)];
    const started = ok(await post(`${W}/channel-accounts/connect`, { provider: "fakemail", kind: "PERSONAL" }));
    const state = new URL(started.authorizationUrl).searchParams.get("state");
    await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams({ state, code: "olga" })}`, { redirect: "manual", headers: { Cookie: owner.cookie } });
    const [account] = ok(await call("GET", `${W}/channel-accounts`, { id, as }));
    for (let n = 0; n < 5; n++) fake.box(account.address).push(fake.mail({ from: { address: "key@example.test", name: "Key" }, to: [{ address: account.address }], subject: `Mail ${n}` }));
    const intake = () => count("select count(*) from inbound_deliveries where target_id = $1", [account.id]);
    const read = () => sync.sync({ workspaceId: id, accountId: account.id });
    await lockNow();
    await read();
    assert.equal(fake.inbound.calls.length, 0);
    // Locked after the first page of two.
    await pay(id);
    const changes = fake.inbound.changes;
    fake.inbound.changes = async (...args) => {
      const page = await changes(...args);
      await lockNow();
      return page;
    };
    await read();
    assert.equal(await intake(), 2);
    fake.inbound.changes = changes;
    await read();
    assert.equal(await intake(), 2);
    await pay(id);
    await read();
    assert.equal(await intake(), 5);

    const { message } = ok(await post(`${W}/conversations`, { fromAccountId: account.id, to: ["key@example.test"], subject: "Hello", body: "Hi" }, { key: true }), 202);
    const status = async () => (await admin.query("select status from messages where id = $1", [message.id])).rows[0].status;
    const send = () => sender.send({ workspaceId: id, messageId: message.id });
    await lockNow();
    await send();
    assert.equal(await status(), "QUEUED");
    await admin.query("update messages set created_at = now() - interval '5 minutes' where id = $1", [message.id]);
    const asked = [];
    const request = sender.request;
    sender.request = async (one) => asked.push(one.messageId);
    await sender.sweep();
    assert.deepEqual(asked, []);
    await pay(id);
    await sender.sweep();
    sender.request = request;
    assert.deepEqual(asked, [message.id]);
    await send();
    await send();
    assert.equal(await status(), "SENT");
    assert.equal(fake.outbound.calls.length, 1);
  });

  await t.test("AC-BIL-017 an import stops between batches and goes on after payment, with no row done twice", async () => {
    const runner = app.get(ImportRunner);
    const rows = Array.from({ length: 450 }, (_, n) => `Import ${n},import-${n}@example.test`);
    const body = new FormData();
    body.set("entity", "LEAD");
    body.set("file", new Blob([`Last name,Email\n${rows.join("\n")}\n`], { type: "text/csv" }), "leads.csv");
    let job = ok(await post(`${W}/imports`, body, { key: true }), 201);
    const ids = { jobId: job.id };
    const step = (name) => post(`${W}/imports/{jobId}/${name}`, { expectedVersion: job.version }, { ids });
    const get = async () => ok(await call("GET", `${W}/imports/{jobId}`, { id, as, ids }));
    const run = () => runner.run({ workspaceId: id, jobId: job.id });
    job = ok(await call("PUT", `${W}/imports/{jobId}/mapping`, { id, as, ids, body: { expectedVersion: job.version, columns: job.suggestedMapping.columns } }));
    ok(await step("validate"), 202);
    await lockNow();
    await run();
    assert.equal((await get()).status, "VALIDATING");
    await pay(id);
    await run();
    job = await get();
    assert.equal(job.status, "VALIDATED");
    ok(await step("commit"), 202);
    // Locked after the first batch.
    const batch = runner.batch;
    let batches = 0;
    runner.batch = async (...args) => {
      const outcome = await batch.apply(runner, args);
      batches += 1;
      if (batches === 1) await lockNow();
      return outcome;
    };
    await run();
    const imported = () => count("select count(*) from leads where workspace_id = $1 and email like 'import-%'", [id]);
    assert.deepEqual([(await get()).status, await imported()], ["COMMITTING", 200]);
    await run();
    assert.equal(await imported(), 200);
    runner.batch = batch;
    await pay(id);
    await run();
    assert.deepEqual([(await get()).status, await imported()], ["COMPLETED", 450]);
    assert.equal(await count("select count(distinct email) from leads where workspace_id = $1 and email like 'import-%'", [id]), 450);
  });
});
