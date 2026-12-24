import assert from "node:assert/strict";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { Reassignments } from "../dist/tenancy/reassignments.js";
import { ErasurePurgers, Participants } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  list: `${W}/reassignments`,
  preview: `${W}/reassignments/preview`,
  job: `${W}/reassignments/{jobId}`,
  cancel: `${W}/reassignments/{jobId}/cancel`,
  resume: `${W}/reassignments/{jobId}/resume`,
  pipelines: `${W}/pipelines`,
};
const template = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
const all = ["LEAD", "CONTACT", "COMPANY", "DEAL", "TASK"];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// TC-TEN-011 AC-TEN-058 to AC-TEN-062: bulk reassignment: eligibility, the move through each owner's rules with audit,
// one job per source, batches that resume without moving a record twice, cancel, rows changed meanwhile, tenancy.
test("TC-TEN-011 bulk reassignment", async (t) => {
  const { admin, adminSession, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_tenancy_reassign_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const reassignments = app.get(Reassignments);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const leaver = await user("Lea Leaver");
  const stranger = await user("Sam Stranger");
  const target = await user("Tia Target");
  const big = await user("Bo Bigbook");
  const busy = await user("Cy Cancelled");
  const raced = await user("Ray Raced");
  const outsider = await user("Otis Out");
  const ws = await workspace("Reassign Co", [
    { user: owner, role: "OWNER" },
    { user: adminUser, role: "ADMIN" },
    { user: manager, role: "MANAGER" },
    { user: leaver, role: "REP" },
    { user: stranger, role: "REP" },
    { user: target, role: "REP" },
    { user: big, role: "REP" },
    { user: busy, role: "REP" },
    { user: raced, role: "REP" },
  ]);
  const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [ownerId, adminId, managerId, leaverId, strangerId, targetId, bigId, busyId, racedId] = ws.memberships;
  const { rows: [north] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [leaverId, false], [targetId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, north.id, membershipId, isManager]);
  }

  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
  const preview = (as, body) => call("POST", T.preview, { path: path(T.preview), as, body });
  const create = (as, body) => call("POST", T.list, { path: path(T.list), as, body });
  const get = (as, jobId) => call("GET", T.job, { path: path(T.job, { jobId }), as });
  const leads = (ownerMembershipId, n, status = "NEW") =>
    admin.query(
      `insert into leads (workspace_id, first_name, last_name, owner_membership_id, status, disqualification_reason)
       select $1, 'Lead', lpad(n::text, 4, '0'), $2, $4::text, case when $4::text = 'DISQUALIFIED' then 'OTHER' end from generate_series(1, $3) n returning id`,
      [ws.id, ownerMembershipId, n, status],
    );
  const ownedBy = (table, membershipId, column = "owner_membership_id") => count(`select count(*) from ${table} where ${column} = $1`, [membershipId]);
  const audited = (action, jobId) => count("select count(*) from audit_logs where action = $1 and changes->>'reassignmentJobId' = $2", [action, jobId]);

  // The leaver's book: open and final leads, contacts, a company, an open and a closed deal, tasks.
  const openLeads = (await leads(leaverId, 3)).rows;
  await leads(leaverId, 1, "DISQUALIFIED");
  await admin.query("insert into leads (workspace_id, first_name, owner_membership_id, archived_at) values ($1, 'Archived', $2, now())", [ws.id, leaverId]);
  await admin.query("insert into contacts (workspace_id, first_name, last_name, owner_membership_id) values ($1, 'Cara', 'One', $2), ($1, 'Cole', 'Two', $2)", [ws.id, leaverId]);
  await admin.query("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Leaver Ltd', $2)", [ws.id, leaverId]);
  const created = await call("POST", T.pipelines, { path: path(T.pipelines), as: owner, body: { name: "Sales", stages: template } });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const pipeline = created.body.data;
  const stageOf = (name) => pipeline.stages.find((s) => s.name === name).id;
  await admin.query(
    `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order) values ($1, $2, $3, 'Open deal', 100, $4, 1024)`,
    [ws.id, pipeline.id, stageOf("New"), leaverId],
  );
  await admin.query(
    `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order, closed_at, closing_amount)
     values ($1, $2, $3, 'Won deal', 200, $4, 1024, now(), 200)`,
    [ws.id, pipeline.id, stageOf("Won"), leaverId],
  );
  const { rows: [strangerLead] } = await leads(strangerId, 1);
  const task = (leadId, assignee, done = false) =>
    admin.query(
      `insert into tasks (workspace_id, title, due_at, lead_id, assignee_membership_id, status, completed_at)
       values ($1, 'Call back', now() + interval '1 day', $2, $3, $4::text, case when $4::text = 'COMPLETED' then now() end) returning id`,
      [ws.id, leadId, assignee, done ? "COMPLETED" : "PENDING"],
    );
  const { rows: [visibleTask] } = await task(openLeads[0].id, leaverId);
  const { rows: [hiddenTask] } = await task(strangerLead.id, leaverId);
  await task(openLeads[1].id, leaverId, true);
  const { rows: [reminder] } = await admin.query("insert into reminders (workspace_id, task_id, remind_at) values ($1, $2, now() + interval '1 hour') returning id", [ws.id, visibleTask.id]);
  await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [leaverId]);

  const book = { sourceMembershipId: leaverId, targetMembershipId: targetId, entities: all, openOnly: true };

  await t.test("AC-TEN-058: ineligible targets are 400 TARGET_NOT_ALLOWED; a Manager outside their teams is 403", async () => {
    for (const [as, body, status, code] of [
      [adminUser, { ...book, targetMembershipId: leaverId }, 400, "TARGET_NOT_ALLOWED"],
      [adminUser, { ...book, sourceMembershipId: targetId, targetMembershipId: leaverId }, 400, "TARGET_NOT_ALLOWED"],
      [adminUser, { ...book, targetMembershipId: elsewhere.memberships[0] }, 400, "TARGET_NOT_ALLOWED"],
      [manager, { ...book, targetMembershipId: strangerId }, 400, "TARGET_NOT_ALLOWED"],
      [manager, { ...book, sourceMembershipId: strangerId }, 403, "FORBIDDEN"],
      [target, book, 403, "FORBIDDEN"],
      [adminUser, { ...book, sourceMembershipId: elsewhere.memberships[0] }, 404, "NOT_FOUND"],
      [adminUser, { ...book, entities: [] }, 400, "INVALID_INPUT"],
      [adminUser, { ...book, entities: ["LEAD", "LEAD"] }, 400, "INVALID_INPUT"],
      [adminUser, { ...book, entities: ["INVOICE"] }, 400, "INVALID_INPUT"],
      [adminUser, { ...book, extra: true }, 400, "INVALID_INPUT"],
      [outsider, book, 404, "NOT_FOUND"],
    ]) {
      const res = await create(as, body);
      assert.equal(res.status, status, JSON.stringify(body));
      assert.equal(res.body.error.code, code, JSON.stringify(res.body));
    }
    const late = await call("POST", T.list, { path: path(T.list), body: book });
    assert.equal(late.status, 401);
    assert.equal(await count("select count(*) from reassignment_jobs"), 0, "nothing was started");
  });

  let job;
  await t.test("AC-TEN-059: an Admin moves a deactivated member's book; preview, audit and reminders", async () => {
    const counted = await preview(adminUser, { sourceMembershipId: leaverId, openOnly: true });
    assert.equal(counted.status, 200, JSON.stringify(counted.body));
    assert.deepEqual(counted.body.data.counts, [
      { entity: "LEAD", count: 3 },
      { entity: "CONTACT", count: 2 },
      { entity: "COMPANY", count: 1 },
      { entity: "DEAL", count: 1 },
      { entity: "TASK", count: 2 },
    ]);
    const withClosed = await preview(adminUser, { sourceMembershipId: leaverId });
    assert.equal(withClosed.body.data.counts.find((c) => c.entity === "DEAL").count, 2, "closed deals count without openOnly");
    const scoped = await preview(manager, { sourceMembershipId: leaverId, openOnly: true });
    assert.equal(scoped.status, 200, "a Manager previews a member of their team");

    const res = await create(adminUser, book);
    assert.equal(res.status, 202, JSON.stringify(res.body));
    job = res.body.data;
    assert.equal(job.status, "QUEUED");
    assert.equal(job.source.name, "Lea Leaver");
    assert.deepEqual(job.counts.map((c) => [c.entity, c.preview, c.moved, c.done]), [
      ["LEAD", 3, 0, false],
      ["CONTACT", 2, 0, false],
      ["COMPANY", 1, 0, false],
      ["DEAL", 1, 0, false],
      ["TASK", 2, 0, false],
    ]);
    assert.equal(await count("select count(*) from audit_logs where action = 'reassignment.started' and entity_id = $1", [job.id]), 1);

    await reassignments.run({ workspaceId: ws.id, jobId: job.id });
    const done = (await get(adminUser, job.id)).body.data;
    assert.equal(done.status, "COMPLETED");
    assert.ok(done.finishedAt);
    assert.deepEqual(done.counts.map((c) => [c.entity, c.moved, c.skipped, c.done]), [
      ["LEAD", 3, 0, true],
      ["CONTACT", 2, 0, true],
      ["COMPANY", 1, 0, true],
      ["DEAL", 1, 0, true],
      ["TASK", 1, 1, true],
    ]);
    for (const c of done.counts) assert.equal(c.moved + c.skipped, c.preview, `${c.entity}: the preview matched`);

    assert.equal(await ownedBy("leads", targetId), 3);
    assert.equal(await count("select count(*) from leads where owner_membership_id = $1 and (status = 'DISQUALIFIED' or archived_at is not null)", [leaverId]), 2, "final and archived leads stay");
    assert.equal(await ownedBy("contacts", targetId), 2);
    assert.equal(await ownedBy("companies", targetId), 1);
    assert.equal(await count("select count(*) from deals where owner_membership_id = $1 and closed_at is not null", [leaverId]), 1, "the closed deal stays");
    assert.equal(await ownedBy("deals", targetId), 1);
    assert.equal((await admin.query("select assignee_membership_id from tasks where id = $1", [visibleTask.id])).rows[0].assignee_membership_id, targetId);
    assert.equal((await admin.query("select assignee_membership_id from tasks where id = $1", [hiddenTask.id])).rows[0].assignee_membership_id, leaverId, "a task on a record the target cannot see stays");
    assert.equal(await count("select count(*) from tasks where assignee_membership_id = $1 and status = 'COMPLETED'", [leaverId]), 1, "a completed task stays");
    assert.deepEqual((await admin.query("select status, cancel_reason from reminders where id = $1", [reminder.id])).rows[0], { status: "CANCELLED", cancel_reason: "reassigned" });

    for (const [action, n] of [["lead.reassigned", 3], ["contact.reassigned", 2], ["company.reassigned", 1], ["deal.reassigned", 1], ["task.reassigned", 1]]) {
      assert.equal(await audited(action, job.id), n, `${action} per record, with the job ID`);
    }
    const { rows: [entry] } = await admin.query("select actor_membership_id, changes from audit_logs where action = 'lead.reassigned' and entity_id = $1", [openLeads[0].id]);
    assert.equal(entry.actor_membership_id, adminId);
    assert.deepEqual(entry.changes.ownerMembershipId, { old: leaverId, new: targetId });
    assert.equal(await count("select count(*) from audit_logs where action = 'reassignment.completed' and entity_id = $1", [job.id]), 1);

    const again = await call("POST", T.cancel, { path: path(T.cancel, { jobId: job.id }), as: adminUser, body: { expectedVersion: done.version } });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "INVALID_TRANSITION");
    const resumed = await call("POST", T.resume, { path: path(T.resume, { jobId: job.id }), as: adminUser, body: { expectedVersion: done.version } });
    assert.equal(resumed.status, 409);
  });

  await t.test("AC-TEN-060: one job per source member", async () => {
    await leads(busyId, 450);
    const first = await create(owner, { sourceMembershipId: busyId, targetMembershipId: targetId, entities: ["LEAD"], openOnly: false });
    assert.equal(first.status, 202);
    const second = await create(adminUser, { sourceMembershipId: busyId, targetMembershipId: ownerId, entities: ["TASK"], openOnly: false });
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, "JOB_RUNNING");
    // Two at once: the unique index lets one through.
    await leads(racedId, 2);
    const both = await Promise.all([0, 1].map(() => create(owner, { sourceMembershipId: racedId, targetMembershipId: targetId, entities: ["LEAD"], openOnly: false })));
    assert.deepEqual(both.map((r) => r.status).sort(), [202, 409]);
    const racing = both.find((r) => r.status === 202).body.data;
    await reassignments.run({ workspaceId: ws.id, jobId: racing.id });
  });

  await t.test("AC-TEN-061: a cancelled job stops after the batch in progress, with its counts", async () => {
    const running = (await call("GET", T.list, { path: path(T.list), as: owner })).body.data.find((j) => j.source.membershipId === busyId);
    // Holding a lead of the second batch makes that batch wait while it holds the job.
    const { rows: ids } = await admin.query("select id from leads where owner_membership_id = $1 order by id", [busyId]);
    const holder = await adminSession();
    await holder.query("begin");
    let runs;
    let cancelling;
    try {
      await holder.query("select id from leads where id = $1 for update", [ids[250].id]);
      runs = reassignments.run({ workspaceId: ws.id, jobId: running.id });
      await waitForLockWait(admin, 1);
      cancelling = call("POST", T.cancel, { path: path(T.cancel, { jobId: running.id }), as: owner, body: { expectedVersion: running.version } });
      await waitForLockWait(admin, 2);
    } finally {
      await holder.query("rollback");
    }
    const cancelled = await cancelling;
    await runs;
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body.data.status, "CANCELLED");
    assert.equal(cancelled.body.data.counts[0].moved, 400, "two batches of 200, then it stopped");
    assert.equal(await ownedBy("leads", busyId), 50);
    assert.equal(await count("select count(*) from audit_logs where action = 'reassignment.cancelled' and entity_id = $1", [running.id]), 1);

    const stale = await call("POST", T.cancel, { path: path(T.cancel, { jobId: running.id }), as: owner, body: { expectedVersion: running.version } });
    assert.equal(stale.status, 409);
    const next = await create(owner, { sourceMembershipId: busyId, targetMembershipId: targetId, entities: ["LEAD"], openOnly: false });
    assert.equal(next.status, 202, "a cancelled job no longer blocks the source");
    const wrong = await call("POST", T.cancel, { path: path(T.cancel, { jobId: next.body.data.id }), as: owner, body: { expectedVersion: next.body.data.version + 1 } });
    assert.equal(wrong.status, 409);
    assert.equal(wrong.body.error.code, "VERSION_CONFLICT");
    await reassignments.run({ workspaceId: ws.id, jobId: next.body.data.id });
    assert.equal(await ownedBy("leads", busyId), 0);
  });

  await t.test("AC-TEN-061: a job that fails mid-way resumes where it stopped and moves nothing twice", async () => {
    const book = (await leads(bigId, 450)).rows.map((r) => r.id).sort();
    const res = await create(owner, { sourceMembershipId: bigId, targetMembershipId: targetId, entities: ["LEAD"], openOnly: false });
    const jobId = res.body.data.id;
    // A fault on one lead of the second batch stands for a crash in it.
    await admin.query(`create function reassign_fault() returns trigger language plpgsql as $$
      begin if old.id = '${book[300]}' then raise exception 'simulated crash'; end if; return new; end $$`);
    await admin.query("create trigger reassign_fault before update on leads for each row execute function reassign_fault()");
    try {
      await reassignments.run({ workspaceId: ws.id, jobId });
    } finally {
      await admin.query("drop trigger reassign_fault on leads");
      await admin.query("drop function reassign_fault()");
    }
    const failed = (await get(owner, jobId)).body.data;
    assert.equal(failed.status, "FAILED");
    assert.equal(failed.failureCode, "INTERRUPTED");
    assert.equal(failed.counts[0].moved, 200, "the first batch committed with its cursor");
    assert.equal(await ownedBy("leads", bigId), 250);

    const wrong = await call("POST", T.resume, { path: path(T.resume, { jobId }), as: owner, body: { expectedVersion: failed.version - 1 } });
    assert.equal(wrong.status, 409);
    const resumed = await call("POST", T.resume, { path: path(T.resume, { jobId }), as: owner, body: { expectedVersion: failed.version } });
    assert.equal(resumed.status, 202, JSON.stringify(resumed.body));
    assert.equal(resumed.body.data.status, "QUEUED");
    await reassignments.run({ workspaceId: ws.id, jobId });
    await reassignments.run({ workspaceId: ws.id, jobId }); // a duplicate delivery does nothing
    const done = (await get(owner, jobId)).body.data;
    assert.equal(done.status, "COMPLETED");
    assert.equal(done.counts[0].moved, 450);
    assert.equal(await ownedBy("leads", bigId), 0);
    assert.equal(await audited("lead.reassigned", jobId), 450, "one audit entry per lead: none moved twice");
    assert.equal(await count("select count(*) from (select entity_id from audit_logs where action = 'lead.reassigned' and changes->>'reassignmentJobId' = $1 group by entity_id having count(*) > 1) d", [jobId]), 0);
  });

  await t.test("AC-TEN-062: a record changed by someone else during the job is skipped, not overwritten", async () => {
    const ids = (await leads(racedId, 3)).rows.map((r) => r.id).sort();
    const res = await create(owner, { sourceMembershipId: racedId, targetMembershipId: targetId, entities: ["LEAD"], openOnly: false });
    const holder = await adminSession();
    await holder.query("begin");
    let runs;
    try {
      await holder.query("update leads set owner_membership_id = $1, version = version + 1 where id = $2", [ownerId, ids[1]]);
      runs = reassignments.run({ workspaceId: ws.id, jobId: res.body.data.id });
      await waitForLockWait(admin, 1);
    } finally {
      await holder.query("commit");
    }
    await runs;
    const done = (await get(owner, res.body.data.id)).body.data;
    assert.equal(done.status, "COMPLETED");
    assert.deepEqual([done.counts[0].moved, done.counts[0].skipped], [2, 1]);
    assert.equal((await admin.query("select owner_membership_id from leads where id = $1", [ids[1]])).rows[0].owner_membership_id, ownerId, "the other change stands");
  });

  await t.test("a target or actor who leaves fails the job; resume re-checks the target", async () => {
    await leads(strangerId, 2);
    const res = await create(manager, { sourceMembershipId: leaverId, targetMembershipId: targetId, entities: ["TASK"], openOnly: false });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [managerId]);
    await reassignments.run({ workspaceId: ws.id, jobId: res.body.data.id });
    assert.equal((await get(owner, res.body.data.id)).body.data.failureCode, "ACTOR_INACTIVE");
    await admin.query("update workspace_memberships set role = 'MANAGER' where id = $1", [managerId]);

    const moving = await create(owner, { sourceMembershipId: strangerId, targetMembershipId: racedId, entities: ["LEAD"], openOnly: false });
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [racedId]);
    await reassignments.run({ workspaceId: ws.id, jobId: moving.body.data.id });
    const failed = (await get(owner, moving.body.data.id)).body.data;
    assert.equal(failed.failureCode, "TARGET_INACTIVE");
    assert.equal(await count("select count(*) from audit_logs where action = 'reassignment.failed' and entity_id = $1", [failed.id]), 1);
    const resumed = await call("POST", T.resume, { path: path(T.resume, { jobId: failed.id }), as: owner, body: { expectedVersion: failed.version } });
    assert.equal(resumed.status, 400);
    assert.equal(resumed.body.error.code, "TARGET_NOT_ALLOWED");
  });

  await t.test("jobs are listed for Owners and Admins; a Manager sees their own", async () => {
    const everything = await call("GET", T.list, { path: path(T.list), as: adminUser });
    assert.equal(everything.status, 200);
    assert.ok(everything.body.data.length >= 6);
    const page = await call("GET", T.list, { path: `${path(T.list)}?limit=2`, as: owner });
    assert.equal(page.body.data.length, 2);
    const rest = await call("GET", T.list, { path: `${path(T.list)}?limit=100&cursor=${encodeURIComponent(page.body.nextCursor)}`, as: owner });
    assert.equal(rest.body.data.length + 2, everything.body.data.length);
    assert.ok(!rest.body.data.some((j) => page.body.data.some((p) => p.id === j.id)));
    const mine = await call("GET", T.list, { path: path(T.list), as: manager });
    assert.ok(mine.body.data.length >= 1);
    assert.ok(mine.body.data.every((j) => j.createdBy.membershipId === managerId));
    assert.equal((await get(manager, job.id)).status, 404, "a Manager cannot read an Admin's job");
    assert.equal((await call("GET", T.list, { path: path(T.list), as: target })).status, 403, "a Rep cannot");
    assert.equal((await call("GET", T.list, { path: `${path(T.list)}?limit=0`, as: owner })).status, 400);
    assert.equal((await call("GET", T.list, { path: `${path(T.list)}?cursor=forged`, as: owner })).status, 400);
  });

  await t.test("tenancy: RLS, no DELETE, and recovery of a stalled job", async () => {
    assert.equal(Number((await appRole.query("select count(*) from reassignment_jobs")).rows[0].count), 0, "nothing without tenant context");
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [elsewhere.id]);
      assert.equal(Number((await appRole.query("select count(*) from reassignment_jobs")).rows[0].count), 0);
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      assert.ok(Number((await appRole.query("select count(*) from reassignment_jobs")).rows[0].count) > 0);
      await assert.rejects(appRole.query("delete from reassignment_jobs"), (error) => error.code === "42501");
    } finally {
      await appRole.query("rollback");
    }

    await leads(strangerId, 1);
    const stalled = await create(owner, { sourceMembershipId: strangerId, targetMembershipId: targetId, entities: ["LEAD"], openOnly: false });
    await admin.query("update reassignment_jobs set updated_at = now() - interval '11 minutes' where id = $1", [stalled.body.data.id]);
    const queued = [];
    const schedule = reassignments.schedule;
    reassignments.schedule = async (row, attempt) => {
      queued.push([row.id, attempt]);
    };
    try {
      await reassignments.recover();
    } finally {
      reassignments.schedule = schedule;
    }
    assert.deepEqual(queued.map(([id]) => id), [stalled.body.data.id], "only the stalled job is queued again");
    assert.match(queued[0][1], /^-r\d+$/);
  });

  await t.test("erasure removes the workspace's jobs and no other workspace's", async () => {
    const purger = app.get(Participants).find(ErasurePurgers, "tenancy.reassignments");
    const db = drizzle(admin);
    let removed = 0;
    do {
      removed = await db.transaction((tx) => purger.purge(tx, elsewhere.id, 3));
    } while (removed > 0);
    assert.ok((await count("select count(*) from reassignment_jobs where workspace_id = $1", [ws.id])) > 3, "another workspace's erasure leaves these");
    do {
      removed = await db.transaction((tx) => purger.purge(tx, ws.id, 3));
      assert.ok(removed <= 3, "at most the limit per call");
    } while (removed > 0);
    assert.equal(await count("select count(*) from reassignment_jobs where workspace_id = $1", [ws.id]), 0);
  });
});

/** Waits until `n` sessions wait on a lock. The pool's lock timeout is five seconds, so the caller must release soon after. */
async function waitForLockWait(admin, n) {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    // pg_stat_activity hides other roles' wait state from this role; pg_locks does not.
    const { rows: [row] } = await admin.query("select count(distinct pid)::int as n from pg_locks where not granted");
    if (row.n >= n) return;
    await sleep(25);
  }
  throw new Error(`Fewer than ${n} sessions waited on a lock.`);
}
