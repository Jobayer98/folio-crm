import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createApp } from "../dist/app.js";
import { BATCH, ImportRunner } from "../dist/data-transfer/process.js";
import { Purges, RunLater } from "../dist/platform/public.js";
import { client, reactivate, startStack, suspend } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  imports: `${W}/imports`,
  job: `${W}/imports/{jobId}`,
  mapping: `${W}/imports/{jobId}/mapping`,
  validate: `${W}/imports/{jobId}/validate`,
  commit: `${W}/imports/{jobId}/commit`,
  rows: `${W}/imports/{jobId}/rows`,
  issues: `${W}/imports/{jobId}/issues.csv`,
  fields: `${W}/custom-fields`,
  leads: `${W}/leads`,
};

// TC-DAT-003 AC-DAT-005 to AC-DAT-011 and TC-DAT-005: the dry run and the commit through the owners' participants:
// ready rows, duplicates in Folio and in the file, owner and company rules, batches, resuming after a failure,
// concurrent runs, a deactivated importer, the issues file, the purge of staged cells and the sweep of validated jobs.
test("TC-DAT-003 import dry run and commit", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_data_transfer_commit_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const runner = app.get(ImportRunner);
  const owner = await user("Olga Owner", "olga@example.test");
  const manager = await user("Max Manager", "max@example.test");
  const manager2 = await user("Mia Manager", "mia@example.test");
  const rep = await user("Rae Rep", "rae@example.test");
  const outsider = await user("Otis Rep", "otis@example.test");
  const former = await user("Fern Former", "fern@example.test");
  const ws = await workspace("Import Co", [
    { user: owner, role: "OWNER" },
    { user: manager, role: "MANAGER" },
    { user: manager2, role: "MANAGER" },
    { user: rep, role: "REP" },
    { user: outsider, role: "REP" },
    { user: former, role: "REP", status: "DEACTIVATED" },
  ]);
  const [ownerId, managerId, , repId, outsiderId] = ws.memberships;
  const { rows: [north] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, north.id, membershipId, isManager]);
  }

  const at = (template, ids = {}) => template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent({ workspaceId: ws.id, ...ids }[key]));
  const upload = async (as, entity, csv, name = "import.csv") => {
    const body = new FormData();
    body.set("entity", entity);
    body.set("file", new Blob([csv], { type: "text/csv" }), name);
    const res = await call("POST", T.imports, { path: at(T.imports), as, body, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const get = async (job, as = owner) => (await call("GET", T.job, { path: at(T.job, { jobId: job.id }), as })).body.data;
  const map = async (job, as, extra = {}) => {
    const res = await call("PUT", T.mapping, { path: at(T.mapping, { jobId: job.id }), as, body: { expectedVersion: job.version, columns: job.suggestedMapping.columns, ...extra } });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data;
  };
  const step = (kind, job, as) => call("POST", T[kind], { path: at(T[kind], { jobId: job.id }), as, body: { expectedVersion: job.version } });
  const runOnce = (job) => runner.run({ workspaceId: ws.id, jobId: job.id });
  /** As the queue does: a run that steps aside comes back later. */
  const run = async (job) => {
    for (;;) {
      try {
        return await runOnce(job);
      } catch (error) {
        if (!(error instanceof RunLater)) throw error;
        await delay(50);
      }
    }
  };
  const validated = async (job, as) => {
    const res = await step("validate", job, as);
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.equal(res.body.data.status, "VALIDATING");
    await run(job);
    const done = await get(job, as);
    assert.equal(done.status, "VALIDATED");
    return done;
  };
  const committed = async (job, as) => {
    const res = await step("commit", job, as);
    assert.equal(res.status, 202, JSON.stringify(res.body));
    await run(job);
    return get(job, as);
  };
  const rowsOf = async (job, as = owner, query = "") => (await call("GET", T.rows, { path: `${at(T.rows, { jobId: job.id })}${query}`, as })).body;
  const count = async (sql, params = []) => Number((await admin.query(sql, params)).rows[0].count);

  // Existing records: a lead of the outsider (out of the manager's sight), a contact, companies.
  await admin.query("insert into leads (workspace_id, last_name, email, owner_membership_id) values ($1, 'Known', 'known@example.com', $2)", [ws.id, outsiderId]);
  const { rows: [taken] } = await admin.query(
    "insert into contacts (workspace_id, last_name, email, owner_membership_id) values ($1, 'Taken', 'taken@example.com', $2) returning id",
    [ws.id, ownerId],
  );
  const { rows: [engines] } = await admin.query(
    "insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Analytical Engines', $2) returning id",
    [ws.id, ownerId],
  );
  await admin.query("insert into companies (workspace_id, name, domain, owner_membership_id) values ($1, 'Acme', 'acme.test', $2)", [ws.id, ownerId]);
  for (const [key, label, type] of [["tier", "Tier", "TEXT"], ["vip", "VIP", "BOOLEAN"]]) {
    const res = await call("POST", T.fields, { path: at(T.fields), as: owner, body: { entity: "LEAD", key, label, type, required: false }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }

  const leadsCsv = [
    "First name,Last name,Email,Phone,Source,Owner,Tier,VIP",
    "Ada,Lovelace,ada@example.com,,Referral,,Gold,yes",
    "Alan,Turing,alan@example.com,+44 20 7946 0000,WEBSITE,rae@example.test,,no",
    "Nameless,,nameless@example.com,,,,,",
    "Bad,Email,not-an-email,,,,,",
    "Known,Again,KNOWN@example.com,,,,,",
    "Ada,Twice,ada@example.com,,,,,",
    "Fern,Owned,fern-owned@example.com,,,fern@example.test,,",
    "Nobody,Owned,nobody-owned@example.com,,,ghost@example.test,,",
    "Grace,Hopper,,+1 212 555 0100,Made up source,,,",
    "=HYPERLINK(1),Formula,f@example.com,,,,,maybe",
  ].join("\n");
  let leadJob;

  await t.test("AC-DAT-005 a dry run gives every row a verdict and creates nothing", async () => {
    const leadsBefore = await count("select count(*) from leads where workspace_id = $1", [ws.id]);
    const auditsBefore = await count("select count(*) from audit_logs where workspace_id = $1 and action = 'lead.created'", [ws.id]);
    const outboxBefore = await count("select count(*) from outbox_events where workspace_id = $1", [ws.id]);
    leadJob = await map(await upload(owner, "LEAD", leadsCsv, "leads.csv"), owner);
    leadJob = await validated(leadJob, owner);
    assert.deepEqual(
      { ready: leadJob.readyCount, duplicates: leadJob.duplicateCount, errors: leadJob.errorCount, version: leadJob.version },
      { ready: 2, duplicates: 2, errors: 6, version: 4 },
    );
    const { data } = await rowsOf(leadJob);
    const brief = data.map((row) => [row.rowNo, row.verdict, row.errorCode, row.errorField]);
    assert.deepEqual(brief, [
      [1, "READY", null, null],
      [2, "READY", null, null],
      [3, "ERROR", "INVALID_INPUT", "lastName"],
      [4, "ERROR", "INVALID_INPUT", "email"],
      [5, "DUPLICATE", "DUPLICATE", "email"],
      [6, "DUPLICATE", "DUPLICATE_IN_FILE", "email"],
      [7, "ERROR", "OWNER_NOT_ALLOWED", "owner"],
      [8, "ERROR", "OWNER_NOT_ALLOWED", "owner"],
      [9, "ERROR", "INVALID_INPUT", "source"],
      [10, "ERROR", "INVALID_INPUT", "custom.vip"],
    ]);
    assert.equal(data[5].reason, "Email: Same as row 1 of the file.");
    assert.ok(data[4].duplicateOfId, "the Owner sees the existing lead");
    assert.match(data[7].reason, /ghost@example\.test is not an active member/);
    assert.equal(await count("select count(*) from leads where workspace_id = $1", [ws.id]), leadsBefore);
    assert.equal(await count("select count(*) from audit_logs where workspace_id = $1 and action = 'lead.created'", [ws.id]), auditsBefore);
    assert.equal(await count("select count(*) from outbox_events where workspace_id = $1", [ws.id]), outboxBefore);
  });

  await t.test("listImportRows: filters, paging, cursor bound to the filter, other members see nothing", async () => {
    const errors = await rowsOf(leadJob, owner, "?verdict=ERROR&limit=4");
    assert.deepEqual(errors.data.map((row) => row.rowNo), [3, 4, 7, 8]);
    const next = await rowsOf(leadJob, owner, `?verdict=ERROR&limit=4&cursor=${errors.nextCursor}`);
    assert.deepEqual(next.data.map((row) => row.rowNo), [9, 10]);
    assert.equal(next.nextCursor, null);
    assert.equal((await call("GET", T.rows, { path: `${at(T.rows, { jobId: leadJob.id })}?verdict=READY&cursor=${errors.nextCursor}`, as: owner })).status, 400);
    assert.equal((await call("GET", T.rows, { path: at(T.rows, { jobId: leadJob.id }), as: manager2 })).status, 404);
    assert.equal((await call("GET", T.rows, { path: `${at(T.rows, { jobId: leadJob.id })}?verdict=MAYBE`, as: owner })).status, 400);
  });

  await t.test("AC-DAT-011 the issues file lists every row not created, cells neutralized", async () => {
    const res = await fetch(`${await app.getUrl()}${at(T.issues, { jobId: leadJob.id })}`, { headers: { Cookie: owner.cookie } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /^text\/csv/);
    assert.match(res.headers.get("content-disposition"), /attachment; filename="leads-issues\.csv"/);
    // Decoded keeping the byte-order mark, which a plain text() would strip.
    const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await res.arrayBuffer());
    assert.ok(text.startsWith("\uFEFFRow,First name,Last name,Email,Phone,Source,Owner,Tier,VIP,Reason\r\n"), text.slice(0, 120));
    const lines = text.trim().split("\r\n");
    assert.equal(lines.length, 9, text);
    assert.ok(lines.includes("10,'=HYPERLINK(1),Formula,f@example.com,,,,,maybe,VIP: Choose yes or no."), text);
    assert.ok(lines.includes("5,Known,Again,KNOWN@example.com,,,,,,Already in Folio (same email)."), text);
  });

  await t.test("AC-DAT-008 a commit creates the ready rows as the importer, owned per BR-DAT-005, audited with the job", async () => {
    assert.equal((await step("commit", leadJob, manager2)).status, 404);
    const done = await committed(leadJob, owner);
    assert.deepEqual(
      { status: done.status, created: done.createdCount, duplicates: done.duplicateCount, errors: done.errorCount },
      { status: "COMPLETED", created: 2, duplicates: 2, errors: 6 },
    );
    assert.ok(done.finishedAt);
    const created = (await admin.query("select last_name, owner_membership_id, source, custom_values, import_job_id from leads where import_job_id = $1 order by last_name", [leadJob.id])).rows;
    assert.deepEqual(created.map((row) => [row.last_name, row.owner_membership_id, row.source]), [["Lovelace", ownerId, "REFERRAL"], ["Turing", repId, "WEBSITE"]]);
    assert.equal(Object.keys(created[0].custom_values).length, 2);
    const audits = (await admin.query("select changes from audit_logs where action = 'lead.created' and changes->>'importJobId' = $1", [leadJob.id])).rows;
    assert.equal(audits.length, 2);
    const actors = (await admin.query("select distinct actor_membership_id from audit_logs where action = 'lead.created' and changes->>'importJobId' = $1", [leadJob.id])).rows;
    assert.deepEqual(actors, [{ actor_membership_id: ownerId }]);
    const committedAudit = (await admin.query("select changes from audit_logs where entity_id = $1 and action = 'import.committed'", [leadJob.id])).rows;
    assert.deepEqual(committedAudit[0].changes, { entity: "LEAD", createdCount: 2, duplicateCount: 2, errorCount: 6 });
    // AC-DAT-007: the existing lead is unchanged.
    const known = (await admin.query("select first_name, last_name from leads where email = 'known@example.com'")).rows;
    assert.deepEqual(known, [{ first_name: null, last_name: "Known" }]);
    const { data } = await rowsOf(leadJob);
    assert.deepEqual(data.map((row) => row.result), ["CREATED", "CREATED", "ERROR", "ERROR", "SKIPPED", "SKIPPED", "ERROR", "ERROR", "ERROR", "ERROR"]);
    assert.ok(data[0].targetId);
    assert.equal((await step("commit", done, owner)).status, 409);
  });

  await t.test("AC-DAT-006 a Manager's rows default to themself; owners outside their teams are refused", async () => {
    const csv = ["Last name,Email,Owner", "Mine,mine@example.com,", "Team,team@example.com,rae@example.test", "Outside,outside@example.com,otis@example.test"].join("\n");
    let job = await map(await upload(manager, "LEAD", csv), manager);
    job = await validated(job, manager);
    const { data } = await rowsOf(job, manager);
    assert.deepEqual(data.map((row) => [row.verdict, row.errorCode]), [["READY", null], ["READY", null], ["ERROR", "OWNER_NOT_ALLOWED"]]);
    // A duplicate the Manager cannot see is reported without its ID.
    const hidden = await map(await upload(manager, "LEAD", "Last name,Email\nAgain,known@example.com\n"), manager);
    const checked = await validated(hidden, manager);
    const [row] = (await rowsOf(checked, manager)).data;
    assert.deepEqual([row.verdict, row.duplicateOfId], ["DUPLICATE", null]);
    const done = await committed(job, manager);
    assert.equal(done.createdCount, 2);
    const owners = (await admin.query("select last_name, owner_membership_id from leads where import_job_id = $1 order by last_name", [job.id])).rows;
    assert.deepEqual(owners, [{ last_name: "Mine", owner_membership_id: managerId }, { last_name: "Team", owner_membership_id: repId }]);
  });

  await t.test("AC-DAT-009 resuming creates the remaining rows exactly once, and concurrent runs never twice", async () => {
    const csv = ["Last name,Email", ...Array.from({ length: 450 }, (_, i) => `Row${i},row${i}@example.com`)].join("\n");
    let job = await map(await upload(owner, "LEAD", csv), owner);
    job = await validated(job, owner);
    assert.equal(job.readyCount, 450);
    const res = await step("commit", job, owner);
    assert.equal(res.status, 202);
    // Two workers on the same job at once: batches of a workspace run one at a time and rows with a result are done.
    await Promise.all([run(job), run(job)]);
    const done = await get(job);
    assert.deepEqual([done.status, done.createdCount], ["COMPLETED", 450]);
    assert.equal(await count("select count(*) from leads where import_job_id = $1", [job.id]), 450);
    // An interrupted commit: one batch done, then FAILED. Committing again resumes after it.
    let next = await map(await upload(owner, "LEAD", csv.replaceAll("@example.com", "@example.org")), owner);
    next = await validated(next, owner);
    await step("commit", next, owner);
    const firstBatch = (await admin.query("select row_no from import_rows where job_id = $1 order by row_no limit 200", [next.id])).rows.map((row) => row.row_no);
    assert.equal(firstBatch.length, 200);
    // Simulate the crash after the first unit of work: run the real batch, then stop the job as FAILED.
    const original = runner.batch.bind(runner);
    let batches = 0;
    runner.batch = async (...args) => {
      batches += 1;
      if (batches > 1) throw Object.assign(new Error("connection lost"), { code: "ECONNRESET" });
      return original(...args);
    };
    await run(next);
    runner.batch = original;
    let failed = await get(next);
    assert.deepEqual([failed.status, failed.failureCode, failed.createdCount], ["FAILED", "INTERRUPTED", 200]);
    assert.equal((await admin.query("select changes from audit_logs where entity_id = $1 and action = 'import.failed'", [next.id])).rows[0].changes.failureCode, "INTERRUPTED");
    failed = await committed(failed, owner);
    assert.deepEqual([failed.status, failed.createdCount], ["COMPLETED", 450]);
    assert.equal(await count("select count(*) from leads where import_job_id = $1", [next.id]), 450);
  });

  await t.test("BR-DAT-003 an import steps aside while another one of its workspace works, and waits once it has begun; any other lock not granted stops it", async () => {
    const one = async (name) => {
      const job = await validated(await map(await upload(owner, "LEAD", `Last name,Email\n${name},${name.toLowerCase()}@example.com\n`), owner), owner);
      assert.equal((await step("commit", job, owner)).status, 202);
      return job;
    };
    // The other import is played by a connection that holds the workspace's lock.
    const waiting = await one("Patient");
    const hold = () => admin.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`data-transfer:${ws.id}`]);
    await admin.query("begin");
    await hold();
    try {
      const started = Date.now();
      await assert.rejects(runOnce(waiting), RunLater);
      assert.ok(Date.now() - started < 2_000, "it does not wait with a slot and a connection");
      const { status, createdCount } = await get(waiting);
      assert.deepEqual([status, createdCount], ["COMMITTING", 0], "it waits, neither failed nor ahead of its turn");
    } finally {
      await admin.query("rollback");
    }
    await run(waiting);
    const done = await get(waiting);
    assert.deepEqual([done.status, done.createdCount], ["COMPLETED", 1]);
    assert.equal(await count("select count(*) from leads where import_job_id = $1", [waiting.id]), 1);
    assert.equal(await count("select count(*) from audit_logs where entity_id = $1 and action = 'import.failed'", [waiting.id]), 0);

    // Between two of its batches another import gets the lock, for longer than one wait (5 s): it goes on, not over.
    const long = await validated(await map(await upload(owner, "LEAD", `Last name,Email\n${Array.from({ length: BATCH + 1 }, (_, n) => `Long,long${n}@example.com`).join("\n")}\n`), owner), owner);
    assert.equal((await step("commit", long, owner)).status, 202);
    const running = run(long);
    while ((await count("select count(*) from leads where import_job_id = $1", [long.id])) < BATCH) await delay(1);
    await admin.query("begin");
    await hold();
    try {
      await delay(6_500);
      assert.equal((await get(long)).status, "COMMITTING");
    } finally {
      await admin.query("rollback");
    }
    await running;
    const whole = await get(long);
    assert.deepEqual([whole.status, whole.createdCount], ["COMPLETED", BATCH + 1]);

    const blocked = await one("Blocked");
    await admin.query("begin");
    await admin.query("lock table leads in share mode");
    try {
      await run(blocked);
    } finally {
      await admin.query("rollback");
    }
    const failed = await get(blocked);
    assert.deepEqual([failed.status, failed.failureCode, failed.createdCount], ["FAILED", "INTERRUPTED", 0]);
    assert.equal((await committed(failed, owner)).createdCount, 1);
  });

  await t.test("AC-DAT-010 a row refused at commit is an error and the batch goes on; a deactivated importer fails the job", async () => {
    let job = await map(await upload(owner, "LEAD", "Last name,Email,Owner\nKept,kept@example.com,\nLost,lost@example.com,rae@example.test\n"), owner);
    job = await validated(job, owner);
    assert.equal(job.readyCount, 2);
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [repId]);
    try {
      const done = await committed(job, owner);
      assert.deepEqual([done.status, done.createdCount, done.errorCount], ["COMPLETED", 1, 1]);
      const [, lost] = (await rowsOf(job)).data;
      assert.deepEqual([lost.result, lost.errorCode, lost.errorField], ["ERROR", "OWNER_NOT_ALLOWED", "owner"]);
    } finally {
      await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [repId]);
    }
    let managed = await map(await upload(manager, "LEAD", "Last name,Email\nLate,late@example.com\n"), manager);
    managed = await validated(managed, manager);
    await step("commit", managed, manager);
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [managerId]);
    try {
      await run(managed);
      const failed = await get(managed, owner);
      assert.deepEqual([failed.status, failed.failureCode, failed.createdCount], ["FAILED", "IMPORTER_INACTIVE", 0]);
    } finally {
      await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [managerId]);
    }
  });

  await t.test("an import needs the right to create its records, at every step and batch", async () => {
    const { rows: [role] } = await admin.query("insert into custom_roles (workspace_id, name, created_by_membership_id) values ($1, 'Importer', $2) returning id", [ws.id, ownerId]);
    const grant = (permission, scope) => admin.query("insert into custom_role_grants (workspace_id, role_id, permission, scope) values ($1, $2, $3, $4)", [ws.id, role.id, permission, scope]);
    const become = (custom) => admin.query("update workspace_memberships set role = $2, custom_role_id = $3 where id = $1", [managerId, custom ? "CUSTOM" : "MANAGER", custom ? role.id : null]);
    await grant("data.import", null);
    await grant("leads.read", "ALL");
    const csv = "Last name,Email\nRights,rights@example.com\n";
    const refused = (res) => assert.deepEqual([res.status, res.body.error?.code], [403, "FORBIDDEN"], JSON.stringify(res.body));
    const forbidden = async () => {
      const body = new FormData();
      body.set("entity", "LEAD");
      body.set("file", new Blob([csv], { type: "text/csv" }), "rights.csv");
      refused(await call("POST", T.imports, { path: at(T.imports), as: manager, body, headers: { "Idempotency-Key": randomUUID() } }));
    };
    const mapped = await map(await upload(manager, "LEAD", csv), manager);
    const ready = await validated(await map(await upload(manager, "LEAD", csv), manager), manager);
    const running = await validated(await map(await upload(manager, "LEAD", csv), manager), manager);
    const checking = await map(await upload(manager, "LEAD", csv), manager);
    assert.equal((await step("commit", running, manager)).status, 202);
    assert.equal((await step("validate", checking, manager)).status, 202);
    await become(true);
    try {
      await forbidden();
      refused(await call("PUT", T.mapping, { path: at(T.mapping, { jobId: mapped.id }), as: manager, body: { expectedVersion: mapped.version, columns: mapped.suggestedMapping.columns } }));
      refused(await step("validate", mapped, manager));
      refused(await step("commit", ready, manager));
      await run(running);
      const failed = await get(running);
      assert.deepEqual([failed.status, failed.failureCode, failed.createdCount], ["FAILED", "IMPORTER_INACTIVE", 0]);
      await run(checking);
      assert.equal((await get(checking)).status, "CANCELLED");
      assert.equal(await count("select count(*) from leads where email = 'rights@example.com'"), 0);
      await grant("leads.create", null);
      assert.equal((await committed(ready, manager)).createdCount, 1, "with the right to create leads it goes on");
      // The other half: creating leads without importing.
      await admin.query("delete from custom_role_grants where role_id = $1 and permission = 'data.import'", [role.id]);
      refused(await step("validate", mapped, manager));
    } finally {
      await become(false);
    }
  });

  await t.test("AC-OPS-030: a suspended workspace imports nothing; the import then goes on, once", async () => {
    const job = await validated(await map(await upload(owner, "LEAD", "Last name,Email\nPaused,paused@example.com\n"), owner), owner);
    assert.equal((await step("commit", job, owner)).status, 202);
    const made = () => count("select count(*) from leads where email = 'paused@example.com'");
    await suspend(admin, ws.id);
    await run(job);
    assert.equal(await made(), 0);
    await reactivate(admin, ws.id);
    await run(job);
    await run(job);
    assert.deepEqual([(await get(job)).status, await made()], ["COMPLETED", 1]);
  });

  await t.test("a workspace that waits for its erasure imports nothing until that is called off", async () => {
    const job = await validated(await map(await upload(owner, "LEAD", "Last name,Email\nHeld,held@example.com\n"), owner), owner);
    assert.equal((await step("commit", job, owner)).status, 202);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days' where id = $1", [ws.id]);
    await run(job);
    assert.equal(await count("select count(*) from leads where email = 'held@example.com'"), 0);
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null where id = $1", [ws.id]);
    await run(job);
    assert.equal((await get(job)).status, "COMPLETED");
  });

  await t.test("BR-DAT-006 and BR-DAT-007 contacts link companies by name, create missing ones on request, skip known emails", async () => {
    const csv = [
      "First,Last,Email,Company",
      "Ada,Byron,ada.byron@example.com,  analytical engines ",
      "Bea,Unknown,bea@example.com,Nowhere Ltd",
      "Cy,Taken,TAKEN@example.com,",
      "Di,Twice,ada.byron@example.com,",
    ].join("\n");
    let job = await map(await upload(owner, "CONTACT", csv), owner);
    job = await validated(job, owner);
    const { data } = await rowsOf(job);
    assert.deepEqual(data.map((row) => [row.verdict, row.errorCode, row.warnings]), [
      ["READY", null, []],
      ["READY", null, ["COMPANY_NOT_FOUND"]],
      ["DUPLICATE", "DUPLICATE", []],
      ["DUPLICATE", "DUPLICATE_IN_FILE", []],
    ]);
    assert.equal(data[2].duplicateOfId, taken.id);
    const done = await committed(job, owner);
    assert.equal(done.createdCount, 2);
    const linked = (await admin.query("select last_name, company_id from contacts where import_job_id = $1 order by last_name", [job.id])).rows;
    assert.deepEqual(linked, [{ last_name: "Byron", company_id: engines.id }, { last_name: "Unknown", company_id: null }]);
    let creating = await map(await upload(owner, "CONTACT", "Last,Phone,Company\nNew,+1 212 555 0199,Fresh Co\nOther,+1 212 555 0198,fresh co\n"), owner, { createMissingCompanies: true });
    creating = await validated(creating, owner);
    assert.equal(creating.readyCount, 2);
    assert.equal(await count("select count(*) from companies where name = 'Fresh Co'"), 0, "the dry run creates no company");
    await committed(creating, owner);
    const fresh = (await admin.query("select id, import_job_id from companies where lower(name) = 'fresh co'")).rows;
    assert.equal(fresh.length, 1, "the second row links the company the first created");
    assert.equal(fresh[0].import_job_id, creating.id);
    assert.equal(await count("select count(*) from contacts where company_id = $1", [fresh[0].id]), 2);
  });

  await t.test("BR-DAT-007 companies with a known domain are duplicates", async () => {
    let job = await map(await upload(owner, "COMPANY", "Name,Domain,Lifecycle stage\nAcme Again,ACME.test,\nBrand New,brandnew.test,Customer\n"), owner);
    job = await validated(job, owner);
    const { data } = await rowsOf(job);
    assert.deepEqual(data.map((row) => [row.verdict, row.errorField]), [["DUPLICATE", "domain"], ["READY", null]]);
    await committed(job, owner);
    assert.deepEqual((await admin.query("select lifecycle_stage from companies where import_job_id = $1", [job.id])).rows, [{ lifecycle_stage: "CUSTOMER" }]);
  });

  await t.test("transitions and permissions of validate and commit", async () => {
    const job = await upload(owner, "LEAD", "Last name,Email\nX,x@example.com\n");
    assert.equal((await step("validate", job, owner)).body.error.code, "INVALID_TRANSITION");
    const mapped = await map(job, owner);
    assert.equal((await step("validate", mapped, manager2)).status, 404);
    assert.equal((await step("commit", mapped, owner)).body.error.code, "INVALID_TRANSITION");
    assert.equal((await step("validate", { ...mapped, version: 1 }, owner)).status, 409);
    const errorsOnly = await validated(await map(await upload(owner, "LEAD", "Last name,Email\n,bad\n"), owner), owner);
    const nothing = await step("commit", errorsOnly, owner);
    assert.deepEqual([nothing.status, nothing.body.error.code], [409, "NOTHING_TO_IMPORT"]);
  });

  await t.test("TC-DAT-005 seven days after a job ends its cells are purged and the issues file is gone; old validated jobs are cancelled", async () => {
    const stale = await validated(await map(await upload(owner, "LEAD", "Last name,Email\nStale,stale@example.com\n"), owner), owner);
    await admin.query("update import_jobs set updated_at = now() - interval '8 days' where id = $1", [stale.id]);
    await admin.query("update import_jobs set finished_at = now() - interval '8 days' where id = $1", [leadJob.id]);
    await app.get(Purges).run();
    const swept = await get(stale);
    assert.equal(swept.status, "CANCELLED");
    const purged = await get(leadJob);
    assert.ok(purged.cellsPurgedAt);
    assert.deepEqual(purged.sampleRows, []);
    assert.equal(await count("select count(*) from import_rows where job_id = $1 and (cells is not null or error_message is not null)", [leadJob.id]), 0);
    assert.equal(await count("select count(*) from import_rows where job_id = $1 and target_id is not null", [leadJob.id]), 2, "record IDs stay");
    const res = await call("GET", T.issues, { path: at(T.issues, { jobId: leadJob.id }), as: owner });
    assert.deepEqual([res.status, res.body.error.code], [410, "CELLS_PURGED"]);
    // Jobs that ended recently keep their cells.
    assert.equal(await count("select count(*) from import_rows r join import_jobs j on j.id = r.job_id where j.workspace_id = $1 and j.id <> $2 and j.cells_purged_at is null and r.cells is not null", [ws.id, leadJob.id]) > 0, true);
  });

  await t.test("recovery queues a job that stopped moving", async () => {
    const job = await validated(await map(await upload(owner, "LEAD", "Last name,Email\nStuck,stuck@example.com\n"), owner), owner);
    await step("commit", job, owner);
    await admin.query("update import_jobs set updated_at = now() - interval '11 minutes' where id = $1", [job.id]);
    await runner.recover();
    await run(job);
    assert.equal((await get(job)).status, "COMPLETED");
  });
});
