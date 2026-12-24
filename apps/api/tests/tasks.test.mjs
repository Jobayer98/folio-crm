import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  tasks: `${W}/tasks`,
  task: `${W}/tasks/{taskId}`,
  complete: `${W}/tasks/{taskId}/complete`,
  cancel: `${W}/tasks/{taskId}/cancel`,
  reopen: `${W}/tasks/{taskId}/reopen`,
  pipelines: `${W}/pipelines`,
  deals: `${W}/deals`,
  companies: `${W}/companies`,
  contacts: `${W}/contacts`,
  leads: `${W}/leads`,
};
const template = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
const hours = (n) => new Date(Date.now() + n * 3_600_000).toISOString();

// Integration against PostgreSQL and Redis; every response is validated against the bundled contract (TC-ENG-007 for
// the task operations). Covers TC-ENG-003: AC-ENG-014 to AC-ENG-021, the task part of AC-ENG-036 and AC-ENG-037, and
// the task operations of AC-ENG-038. AC-ENG-022 (grouping in the workspace time zone) is a browser test.
test("Tasks against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_tasks_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (tpl, values) => tpl.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const formerRep = await user("Fern Former");
  const ws = await workspace("Tasks Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" }, { user: otherRep, role: "REP" }, { user: formerRep, role: "REP", status: "DEACTIVATED" },
  ]);
  const [, adminId, managerId, repId, otherRepId, formerId] = ws.memberships;
  // Max manages a team holding Rae and Fern (deactivated), not Otto.
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false], [formerId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, membershipId, isManager]);
  }
  const stranger = await user("Sid Stranger");
  const elsewhere = await workspace("Elsewhere Ltd", [{ user: stranger, role: "OWNER" }]);

  const at = (tpl, ids = {}, workspaceId = ws.id) => path(tpl, { workspaceId, ...ids });
  let serial = 0;
  const unique = (prefix) => `${prefix} ${++serial}`;
  const made = async (pending, status = 201) => {
    const res = await pending;
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const company = (ownerMembershipId, workspaceId = ws.id, as = owner) =>
    made(call("POST", T.companies, { path: at(T.companies, {}, workspaceId), as, body: { name: unique("Company"), ownerMembershipId } }));
  const contact = (ownerMembershipId) =>
    made(call("POST", T.contacts, { path: at(T.contacts), as: owner, body: { lastName: unique("Person"), email: `${randomUUID()}@example.test`, ownerMembershipId } }));
  const lead = (ownerMembershipId) =>
    made(call("POST", T.leads, { path: at(T.leads), as: owner, body: { firstName: "Grace", lastName: unique("Lead"), email: `${randomUUID()}@example.test`, ownerMembershipId } }));
  const pipeline = await made(call("POST", T.pipelines, { path: at(T.pipelines), as: owner, body: { name: "Sales", stages: template } }));
  const deal = (ownerMembershipId) =>
    made(call("POST", T.deals, {
      path: at(T.deals),
      as: owner,
      body: { title: unique("Deal"), amount: "100", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ownerMembershipId },
    }));

  const create = (as, body, options = {}) => call("POST", T.tasks, { path: at(T.tasks, {}, options.workspaceId), as, body, ...options });
  const list = (as, query = "", workspaceId = ws.id) => call("GET", T.tasks, { path: `${at(T.tasks, {}, workspaceId)}${query}`, as });
  const get = (as, taskId, workspaceId = ws.id) => call("GET", T.task, { path: at(T.task, { taskId }, workspaceId), as });
  const update = (as, taskId, body, options = {}) => call("PATCH", T.task, { path: at(T.task, { taskId }, options.workspaceId), as, body, ...options });
  const move = (kind) => (as, taskId, expectedVersion, options = {}) =>
    call("POST", T[kind], { path: at(T[kind], { taskId }, options.workspaceId), as, body: { expectedVersion }, ...options });
  const complete = move("complete");
  const cancel = move("cancel");
  const reopen = move("reopen");
  const task = (as, target, overrides = {}) => made(create(as, { title: unique("Task"), dueAt: hours(24), target, ...overrides }));
  const row = async (id) => (await admin.query("select * from tasks where id = $1", [id])).rows[0];
  const audit = async (entityId) =>
    (await admin.query("select action, changes, actor_membership_id from audit_logs where entity_id = $1 order by occurred_at, id", [entityId])).rows;
  const expectInvalid = (res, field) => {
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error.code, "INVALID_INPUT");
    if (field) assert.ok(res.body.error.details?.[field], `${field}: ${JSON.stringify(res.body.error.details)}`);
  };
  const expectNotAllowed = (res) => {
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error.code, "ASSIGNEE_NOT_ALLOWED");
    assert.ok(res.body.error.details?.assigneeMembershipId, JSON.stringify(res.body.error.details));
  };
  const ids = (res) => res.body.data.map((item) => item.id);

  const repLead = await lead(repId);
  const repDeal = await deal(repId);
  const otherDeal = await deal(otherRepId);

  await t.test("AC-ENG-014 a Rep's task on their lead, assigned to themselves without a priority, is Pending, Normal, audited and on My Tasks", async () => {
    const dueAt = hours(30);
    const created = await made(create(rep, { title: "Call back about mailer sizes", description: "Both samples.\nBy Friday.", dueAt, target: { type: "lead", id: repLead.id } }));
    assert.deepEqual(
      [created.status, created.priority, created.assigneeMembershipId, created.assigneeName, created.createdByMembershipId, created.createdByName, created.version],
      ["PENDING", "NORMAL", repId, "Rae Rep", repId, "Rae Rep", 1],
    );
    assert.deepEqual([created.completedAt, created.cancelledAt, created.dueAt], [null, null, dueAt]);
    assert.deepEqual(created.target, { type: "lead", id: repLead.id });
    assert.match(created.targetName, /^Grace Lead/);
    const stored = await row(created.id);
    assert.deepEqual(
      [stored.lead_id, stored.contact_id, stored.company_id, stored.deal_id, stored.workspace_id, stored.status, stored.priority],
      [repLead.id, null, null, null, ws.id, "PENDING", "NORMAL"],
    );
    const entries = await audit(created.id);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].action, "task.created");
    assert.equal(entries[0].actor_membership_id, repId);
    assert.deepEqual(entries[0].changes.description, { changed: true });
    assert.deepEqual(
      [entries[0].changes.title, entries[0].changes.priority, entries[0].changes.assigneeMembershipId, entries[0].changes.target],
      ["Call back about mailer sizes", "NORMAL", repId, { type: "lead", id: repLead.id }],
    );
    assert.ok(!JSON.stringify(entries[0].changes).includes("Both samples"), "the description text is not audited");
    const mine = await list(rep, "?assignee=me&status=PENDING");
    assert.equal(mine.status, 200);
    assert.ok(ids(mine).includes(created.id));
    // Read back by ID, the same view.
    assert.deepEqual((await get(rep, created.id)).body.data, created);
  });

  await t.test("REQ-ENG-004 every target type and priority; past due times are accepted", async () => {
    const targets = [
      { type: "contact", id: (await contact(repId)).id, column: "contact_id" },
      { type: "company", id: (await company(repId)).id, column: "company_id" },
      { type: "deal", id: repDeal.id, column: "deal_id" },
    ];
    for (const [index, target] of targets.entries()) {
      const priority = ["LOW", "NORMAL", "HIGH"][index];
      const created = await task(rep, { type: target.type, id: target.id }, { priority, dueAt: hours(-2) });
      assert.equal(created.priority, priority);
      assert.ok(created.targetName, "the record's name");
      const stored = await row(created.id);
      assert.equal(stored[target.column], target.id);
      assert.equal(["lead_id", "contact_id", "company_id", "deal_id"].filter((c) => stored[c] !== null).length, 1);
      const panel = await list(rep, `?targetType=${target.type}&targetId=${target.id}`);
      assert.deepEqual(ids(panel), [created.id]);
    }
  });

  await t.test("targetName carries the longest record name: a 200-character first and last name (401 with the space)", async () => {
    const longest = await made(call("POST", T.contacts, {
      path: at(T.contacts),
      as: owner,
      body: { firstName: "F".repeat(200), lastName: "L".repeat(200), email: `${randomUUID()}@example.test`, ownerMembershipId: repId },
    }));
    // The response is validated against the contract, whose bound this length must meet.
    const created = await task(rep, { type: "contact", id: longest.id });
    assert.equal(created.targetName.length, 401);
  });

  await t.test("AC-ENG-015 and validation: dueAt, title, description, target and fields are checked; nothing is saved", async () => {
    const before = await count("select count(*) from tasks");
    const target = { type: "deal", id: repDeal.id };
    expectInvalid(await create(rep, { title: "No due time", target }), "dueAt");
    expectInvalid(await create(rep, { title: "Unreadable", dueAt: "tomorrow", target }), "dueAt");
    expectInvalid(await create(rep, { title: "No offset", dueAt: "2027-03-01T09:00:00", target }), "dueAt");
    expectInvalid(await create(rep, { dueAt: hours(1), target }), "title");
    expectInvalid(await create(rep, { title: "   ", dueAt: hours(1), target }), "title");
    expectInvalid(await create(rep, { title: "x".repeat(201), dueAt: hours(1), target }), "title");
    expectInvalid(await create(rep, { title: "Line\nbreak", dueAt: hours(1), target }), "title");
    expectInvalid(await create(rep, { title: "Long", description: "x".repeat(5001), dueAt: hours(1), target }), "description");
    expectInvalid(await create(rep, { title: "Bad priority", priority: "URGENT", dueAt: hours(1), target }), "priority");
    expectInvalid(await create(rep, { title: "Bad assignee", assigneeMembershipId: "nope", dueAt: hours(1), target }), "assigneeMembershipId");
    expectInvalid(await create(rep, { title: "No target", dueAt: hours(1) }), "target");
    expectInvalid(await create(rep, { title: "Two targets", dueAt: hours(1), target: { type: "deal", id: repDeal.id, leadId: repLead.id } }));
    expectInvalid(await create(rep, { title: "Bad type", dueAt: hours(1), target: { type: "task", id: repDeal.id } }));
    expectInvalid(await create(rep, { title: "Extra", dueAt: hours(1), target, status: "COMPLETED" }));
    // Exactly 200 code points (emoji count once) and 5,000 are accepted.
    const longest = await task(rep, target, { title: "😀".repeat(200), description: "y".repeat(5000) });
    assert.equal([...longest.title].length, 200);
    assert.equal(await count("select count(*) from tasks"), before + 1, "only the valid task was saved");
    // The database refuses a task with two targets or none, whoever writes it.
    for (const targets of [[repLead.id, repDeal.id], [null, null]]) {
      await assert.rejects(
        admin.query(
          "insert into tasks (workspace_id, title, due_at, lead_id, deal_id, assignee_membership_id) values ($1, 'Direct', now(), $2, $3, $4)",
          [ws.id, targets[0], targets[1], repId],
        ),
        (e) => e.constraint === "tasks_one_target",
      );
    }
    // A finishing time without its status is refused too.
    await assert.rejects(
      admin.query(
        "insert into tasks (workspace_id, title, due_at, deal_id, assignee_membership_id, completed_at) values ($1, 'Direct', now(), $2, $3, now())",
        [ws.id, repDeal.id, repId],
      ),
      (e) => e.constraint === "tasks_completed_at",
    );
  });

  await t.test("a hidden, missing or other workspace's target is 404 and nothing is saved", async () => {
    const before = await count("select count(*) from tasks");
    const foreignCompany = await company(null, elsewhere.id, stranger);
    for (const target of [
      { type: "deal", id: otherDeal.id },
      { type: "lead", id: randomUUID() },
      { type: "company", id: foreignCompany.id },
    ]) {
      const res = await create(rep, { title: "Hidden", dueAt: hours(1), target });
      assert.equal(res.status, 404, JSON.stringify(target));
      assert.equal(res.body.error.code, "NOT_FOUND");
    }
    assert.equal(await count("select count(*) from tasks"), before);
  });

  await t.test("AC-ENG-016 Reps assign only themselves; Managers only within scope; Owner and Admin anyone", async () => {
    const before = await count("select count(*) from tasks");
    expectNotAllowed(await create(rep, { title: "For Otto", dueAt: hours(1), assigneeMembershipId: otherRepId, target: { type: "deal", id: repDeal.id } }));
    // Otto is not in Max's teams, even on Otto's own deal, which Max cannot see either: the target answers first (404).
    const ottoDeal = await create(manager, { title: "For Otto", dueAt: hours(1), assigneeMembershipId: otherRepId, target: { type: "deal", id: otherDeal.id } });
    assert.equal(ottoDeal.status, 404);
    // On a record Max can see, Otto is outside his scope.
    const managerDeal = await deal(managerId);
    expectNotAllowed(await create(manager, { title: "For Otto", dueAt: hours(1), assigneeMembershipId: otherRepId, target: { type: "deal", id: managerDeal.id } }));
    expectNotAllowed(await create(manager, { title: "For Ada", dueAt: hours(1), assigneeMembershipId: adminId, target: { type: "deal", id: managerDeal.id } }));
    assert.equal(await count("select count(*) from tasks"), before, "nothing saved");
    // Within scope, on a record the assignee can see: allowed.
    const forRae = await task(manager, { type: "deal", id: repDeal.id }, { assigneeMembershipId: repId });
    assert.deepEqual([forRae.assigneeMembershipId, forRae.createdByMembershipId], [repId, managerId]);
    const forOtto = await task(owner, { type: "deal", id: otherDeal.id }, { assigneeMembershipId: otherRepId });
    assert.equal(forOtto.assigneeMembershipId, otherRepId);
    const forMax = await task(adminUser, { type: "deal", id: repDeal.id }, { assigneeMembershipId: managerId });
    assert.equal(forMax.assigneeMembershipId, managerId);
  });

  await t.test("AC-ENG-017 an assignee who cannot see the target, is Deactivated, unknown or foreign is 400 ASSIGNEE_NOT_ALLOWED", async () => {
    const before = await count("select count(*) from tasks");
    const target = { type: "deal", id: repDeal.id };
    // Otto cannot see Rae's deal.
    const hidden = await create(owner, { title: "Otto on Rae's deal", dueAt: hours(1), assigneeMembershipId: otherRepId, target });
    expectNotAllowed(hidden);
    assert.match(hidden.body.error.message, /can't see this record/);
    // Fern is in Max's team, but Deactivated.
    expectNotAllowed(await create(manager, { title: "For Fern", dueAt: hours(1), assigneeMembershipId: formerId, target }));
    expectNotAllowed(await create(owner, { title: "For Fern", dueAt: hours(1), assigneeMembershipId: formerId, target }));
    expectNotAllowed(await create(owner, { title: "Nobody", dueAt: hours(1), assigneeMembershipId: randomUUID(), target }));
    expectNotAllowed(await create(owner, { title: "Sid", dueAt: hours(1), assigneeMembershipId: elsewhere.memberships[0], target }));
    assert.equal(await count("select count(*) from tasks"), before, "nothing saved");
  });

  await t.test("BR-ENG-014 a task is visible to its assignee and to whoever sees its target; others get 404", async () => {
    const onRae = await task(rep, { type: "deal", id: repDeal.id });
    // Max sees Rae's records; Otto does not.
    assert.equal((await get(manager, onRae.id)).status, 200);
    assert.equal((await get(owner, onRae.id)).status, 200);
    for (const res of [
      await get(otherRep, onRae.id),
      await update(otherRep, onRae.id, { expectedVersion: 1, title: "Taken over" }),
      await complete(otherRep, onRae.id, 1),
      await cancel(otherRep, onRae.id, 1),
      await get(stranger, onRae.id, elsewhere.id),
      await get(rep, randomUUID()),
    ]) {
      assert.equal(res.status, 404, JSON.stringify(res.body));
    }
    assert.equal((await row(onRae.id)).version, 1, "nothing changed");
    // Lists: a hidden record is 404; Reps and Managers name themselves or a record; Owner and Admin list anything.
    assert.equal((await list(otherRep, `?targetType=deal&targetId=${repDeal.id}`)).status, 404);
    expectInvalid(await list(rep), "assignee");
    expectInvalid(await list(manager, `?assignee=${repId}`), "assignee");
    assert.ok(ids(await list(manager, `?targetType=deal&targetId=${repDeal.id}&assignee=${repId}`)).includes(onRae.id));
    assert.ok(ids(await list(owner, "?limit=100")).includes(onRae.id));
    assert.ok(ids(await list(adminUser, `?assignee=${repId}&limit=100`)).includes(onRae.id));
    assert.deepEqual(ids(await list(rep, `?assignee=${repId}&limit=100`)), ids(await list(rep, "?assignee=me&limit=100")), "your own ID means me");
    // A task never leaks into another workspace's list.
    assert.deepEqual(ids(await list(stranger, "", elsewhere.id)), []);
    // A Manager in scope edits and completes Rae's task; the assignee needs no edit rights of their own.
    const edited = await made(update(manager, onRae.id, { expectedVersion: 1, priority: "HIGH" }), 200);
    assert.equal(edited.priority, "HIGH");
    assert.equal((await made(complete(manager, onRae.id, 2), 200)).status, "COMPLETED");
  });

  await t.test("AC-ENG-018 a task stays on its assignee's My Tasks after they lose sight of its record", async () => {
    const theirLead = await lead(repId);
    const mine = await task(rep, { type: "lead", id: theirLead.id });
    // The lead moves to Otto; Rae no longer sees it.
    await admin.query("update leads set owner_membership_id = $1 where id = $2", [otherRepId, theirLead.id]);
    const page = await list(rep, "?assignee=me&limit=100");
    const shown = page.body.data.find((item) => item.id === mine.id);
    assert.ok(shown, "still listed");
    assert.equal(shown.targetName, null, "the record's name is not revealed");
    assert.equal((await get(rep, mine.id)).body.data.targetName, null);
    // Otto, who now sees the record, sees the task and its name.
    assert.ok((await get(otherRep, mine.id)).body.data.targetName);
    // The assignee still acts on it.
    const done = await made(complete(rep, mine.id, 1), 200);
    assert.equal(done.status, "COMPLETED");
    // The record itself stays hidden from Rae.
    assert.equal((await list(rep, `?targetType=lead&targetId=${theirLead.id}`)).status, 404);
  });

  await t.test("AC-ENG-019 and AC-ENG-020 complete, cancel and reopen; only allowed moves; reopening clears the times", async () => {
    const created = await task(rep, { type: "deal", id: repDeal.id });
    const completed = await made(complete(rep, created.id, 1), 200);
    assert.equal(completed.status, "COMPLETED");
    assert.ok(completed.completedAt);
    assert.equal(completed.cancelledAt, null);
    for (const res of [await complete(rep, created.id, 2), await cancel(rep, created.id, 2)]) {
      assert.equal(res.status, 409);
      assert.equal(res.body.error.code, "INVALID_TRANSITION");
    }
    const reopened = await made(reopen(rep, created.id, 2), 200);
    assert.deepEqual([reopened.status, reopened.completedAt, reopened.cancelledAt, reopened.version], ["PENDING", null, null, 3]);
    const stored = await row(created.id);
    assert.deepEqual([stored.status, stored.completed_at, stored.cancelled_at], ["PENDING", null, null]);
    // AC-ENG-020: reopening a Pending task.
    const again = await reopen(rep, created.id, 3);
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "INVALID_TRANSITION");
    const cancelled = await made(cancel(rep, created.id, 3), 200);
    assert.deepEqual([cancelled.status, cancelled.completedAt], ["CANCELLED", null]);
    assert.ok(cancelled.cancelledAt);
    assert.equal((await made(reopen(rep, created.id, 4), 200)).status, "PENDING");
    assert.deepEqual(
      (await audit(created.id)).map((e) => e.action),
      ["task.created", "task.completed", "task.reopened", "task.cancelled", "task.reopened"],
    );
    // BR-ENG-024: completing logs no activity.
    assert.equal(await count("select count(*) from activities where deal_id = $1", [repDeal.id]), 0);
  });

  await t.test("REQ-ENG-005 edits and reassignment: rules, audit entries, no-op and target fixed", async () => {
    const created = await task(rep, { type: "deal", id: repDeal.id }, { description: "Private words" });
    const edited = await made(update(rep, created.id, { expectedVersion: 1, title: "Renamed", dueAt: hours(48), description: "Other private words" }), 200);
    assert.deepEqual([edited.title, edited.version, edited.description], ["Renamed", 2, "Other private words"]);
    // A no-op returns the task without a new version or entry.
    const same = await made(update(rep, created.id, { expectedVersion: 2, title: "Renamed", priority: "NORMAL" }), 200);
    assert.equal(same.version, 2);
    // A Rep reassigns to nobody but themselves; a Manager within scope only.
    expectNotAllowed(await update(rep, created.id, { expectedVersion: 2, assigneeMembershipId: managerId }));
    expectNotAllowed(await update(manager, created.id, { expectedVersion: 2, assigneeMembershipId: otherRepId }));
    // Otto cannot see the deal.
    expectNotAllowed(await update(owner, created.id, { expectedVersion: 2, assigneeMembershipId: otherRepId }));
    const reassigned = await made(update(manager, created.id, { expectedVersion: 2, assigneeMembershipId: managerId, priority: "HIGH" }), 200);
    assert.deepEqual([reassigned.assigneeMembershipId, reassigned.assigneeName, reassigned.priority, reassigned.version], [managerId, "Max Manager", "HIGH", 3]);
    const entries = await audit(created.id);
    assert.deepEqual(entries.map((e) => e.action), ["task.created", "task.updated", "task.updated", "task.reassigned"]);
    assert.deepEqual(entries[1].changes.description, { changed: true });
    assert.deepEqual(entries[2].changes, { priority: { old: "NORMAL", new: "HIGH" } });
    assert.deepEqual(entries[3].changes, { assigneeMembershipId: { old: repId, new: managerId } });
    assert.deepEqual(entries.map((e) => e.actor_membership_id), [repId, repId, managerId, managerId]);
    assert.ok(!JSON.stringify(entries).includes("private words"));
    // The target and status cannot be changed here.
    expectInvalid(await update(owner, created.id, { expectedVersion: 3, target: { type: "lead", id: repLead.id } }));
    expectInvalid(await update(owner, created.id, { expectedVersion: 3, status: "COMPLETED" }));
    expectInvalid(await update(owner, created.id, { expectedVersion: 3 }));
    // No longer its assignee, Rae still sees the task through its deal.
    assert.equal((await get(rep, created.id)).status, 200);
  });

  await t.test("AC-ENG-021 two edits from the same version: one wins, the other gets 409; stale transitions too", async () => {
    const created = await task(rep, { type: "deal", id: repDeal.id });
    const results = await Promise.all([
      update(rep, created.id, { expectedVersion: 1, title: "First" }),
      update(manager, created.id, { expectedVersion: 1, title: "Second" }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [200, 409], JSON.stringify(results.map((r) => r.body)));
    assert.equal(results.find((r) => r.status === 409).body.error.code, "VERSION_CONFLICT");
    const stale = await complete(rep, created.id, 1);
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, "VERSION_CONFLICT");
    assert.equal((await row(created.id)).status, "PENDING");
    const raced = await Promise.all([complete(rep, created.id, 2), cancel(manager, created.id, 2)]);
    assert.deepEqual(raced.map((r) => r.status).sort(), [200, 409]);
  });

  await t.test("AC-ENG-036 markup in titles and descriptions is stored and returned as text", async () => {
    const title = `<img src=x onerror="alert(1)"> & <b>bold</b>`;
    const created = await task(rep, { type: "deal", id: repDeal.id }, { title, description: "<script>alert(1)</script>" });
    assert.equal(created.title, title);
    assert.equal((await get(rep, created.id)).body.data.description, "<script>alert(1)</script>");
  });

  await t.test("listTasks: filters, soonest due first, pages by cursor without repeats; bad queries are 400", async () => {
    const target = await deal(repId);
    const base = Date.now();
    const dueTimes = [5, 1, 3, 3, 2].map((n) => new Date(base + n * 3_600_000).toISOString());
    const created = [];
    for (const [index, dueAt] of dueTimes.entries()) {
      created.push(await task(rep, { type: "deal", id: target.id }, { dueAt, priority: index === 0 ? "HIGH" : "NORMAL" }));
    }
    await made(complete(rep, created[1].id, 1), 200);
    const seen = [];
    let cursor = null;
    let pages = 0;
    do {
      const res = await list(rep, `?targetType=deal&targetId=${target.id}&limit=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      assert.equal(res.status, 200);
      seen.push(...res.body.data);
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor);
    assert.equal(pages, 3);
    assert.deepEqual(seen.map((item) => item.id).sort(), created.map((item) => item.id).sort(), "each once");
    for (let i = 1; i < seen.length; i += 1) {
      const [a, b] = [seen[i - 1], seen[i]];
      assert.ok(a.dueAt < b.dueAt || (a.dueAt === b.dueAt && a.id < b.id), "soonest first, then by ID");
    }
    const filtered = (query) => list(rep, `?targetType=deal&targetId=${target.id}${query}`).then(ids);
    assert.deepEqual(await filtered("&status=COMPLETED"), [created[1].id]);
    assert.equal((await filtered("&status=PENDING")).length, 4);
    assert.deepEqual(await filtered("&priority=HIGH"), [created[0].id]);
    // dueFrom and dueTo are inclusive.
    assert.deepEqual((await filtered(`&dueFrom=${encodeURIComponent(created[2].dueAt)}&dueTo=${encodeURIComponent(created[2].dueAt)}`)).sort(), [created[2].id, created[3].id].sort());
    assert.deepEqual(await filtered(`&dueTo=${encodeURIComponent(created[4].dueAt)}&status=PENDING`), [created[4].id]);
    const first = await list(rep, `?targetType=deal&targetId=${target.id}&limit=2`);
    // A cursor belongs to its filters.
    expectInvalid(await list(rep, `?targetType=deal&targetId=${target.id}&status=PENDING&cursor=${encodeURIComponent(first.body.nextCursor)}`), "cursor");
    expectInvalid(await list(rep, `?assignee=me&cursor=tampered`), "cursor");
    expectInvalid(await list(rep, "?assignee=me&limit=0"), "limit");
    expectInvalid(await list(rep, "?assignee=me&limit=101"), "limit");
    expectInvalid(await list(rep, "?assignee=someone"), "assignee");
    expectInvalid(await list(rep, "?assignee=me&status=DONE"), "status");
    expectInvalid(await list(rep, "?assignee=me&priority=URGENT"), "priority");
    expectInvalid(await list(rep, "?assignee=me&dueFrom=yesterday"), "dueFrom");
    expectInvalid(await list(rep, `?assignee=me&dueFrom=${encodeURIComponent(hours(2))}&dueTo=${encodeURIComponent(hours(1))}`), "dueTo");
    expectInvalid(await list(rep, "?targetType=deal"), "targetId");
    expectInvalid(await list(rep, `?targetId=${target.id}`), "targetId");
    expectInvalid(await list(rep, "?assignee=me&unassigned=true"));
  });

  await t.test("AC-ENG-037 one audit entry per task action; a failed audit write rolls the change back", async () => {
    // A test-only trigger refuses the audit insert for one title, or for tasks listed in a table.
    await admin.query("create table refused_task_audit (entity_id uuid primary key)");
    await admin.query(`create function refuse_task_audit() returns trigger language plpgsql as $$
      begin
        if new.entity_type = 'task' and (new.changes->>'title' = 'Audit refused'
          or new.entity_id in (select entity_id from refused_task_audit)) then
          raise exception 'audit refused';
        end if;
        return new;
      end $$`);
    await admin.query("create trigger refuse_task_audit before insert on audit_logs for each row execute function refuse_task_audit()");
    try {
      const before = await count("select count(*) from tasks");
      const failed = await create(rep, { title: "Audit refused", dueAt: hours(1), target: { type: "deal", id: repDeal.id } });
      assert.ok(failed.status >= 500, `got ${failed.status}`);
      assert.equal(await count("select count(*) from tasks"), before, "the task rolled back");
      const target = await task(rep, { type: "deal", id: repDeal.id });
      await admin.query("insert into refused_task_audit values ($1)", [target.id]);
      assert.ok((await update(rep, target.id, { expectedVersion: 1, title: "Changed" })).status >= 500);
      assert.ok((await update(manager, target.id, { expectedVersion: 1, assigneeMembershipId: managerId })).status >= 500);
      assert.ok((await complete(rep, target.id, 1)).status >= 500);
      assert.ok((await cancel(rep, target.id, 1)).status >= 500);
      const stored = await row(target.id);
      assert.deepEqual([stored.title, stored.version, stored.status, stored.assignee_membership_id], [target.title, 1, "PENDING", repId]);
      assert.deepEqual((await audit(target.id)).map((e) => e.action), ["task.created"]);
    } finally {
      await admin.query("drop trigger refuse_task_audit on audit_logs");
      await admin.query("drop function refuse_task_audit()");
      await admin.query("drop table refused_task_audit");
    }
  });

  await t.test("AC-ENG-038 unsafe task operations need CSRF proof and the configured Origin; reads need a session", async () => {
    const mine = await task(rep, { type: "deal", id: repDeal.id });
    const before = await row(mine.id);
    const tasks = await count("select count(*) from tasks");
    for (const options of [{ headers: { "X-CSRF-Token": "" } }, { headers: { "X-CSRF-Token": "forged" } }, { headers: { Origin: "https://evil.example" } }]) {
      const results = [
        await create(rep, { title: "Forged", dueAt: hours(1), target: { type: "deal", id: repDeal.id } }, options),
        await update(rep, mine.id, { expectedVersion: 1, title: "Forged" }, options),
        await complete(rep, mine.id, 1, options),
        await cancel(rep, mine.id, 1, options),
        await reopen(rep, mine.id, 1, options),
      ];
      assert.deepEqual(results.map((r) => r.status), [403, 403, 403, 403, 403], JSON.stringify(options));
    }
    assert.equal(await count("select count(*) from tasks"), tasks);
    assert.deepEqual(await row(mine.id), before);
    assert.equal((await create(undefined, { title: "Anonymous", dueAt: hours(1), target: { type: "deal", id: repDeal.id } })).status, 401);
    assert.equal((await list(undefined, "?assignee=me")).status, 401);
    assert.equal((await get(undefined, mine.id)).status, 401);
  });

  await t.test("tasks are tenant-scoped by RLS and never deleted by the application role", async () => {
    const kept = await task(rep, { type: "deal", id: repDeal.id });
    await appRole.query("begin");
    try {
      // Without the workspace setting the policy shows nothing.
      assert.equal((await appRole.query("select count(*) from tasks")).rows[0].count, "0");
      await appRole.query("select set_config('app.workspace_id', $1, true)", [elsewhere.id]);
      assert.equal((await appRole.query("select count(*) from tasks where id = $1", [kept.id])).rows[0].count, "0");
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      await assert.rejects(appRole.query("delete from tasks where id = $1", [kept.id]), (e) => e.code === "42501");
    } finally {
      await appRole.query("rollback");
    }
    assert.equal(await count("select count(*) from tasks where id = $1", [kept.id]), 1);
  });

  await t.test("a member demoted mid-session acts with current rights", async () => {
    const managerDeal = await deal(managerId);
    // Max becomes a Rep: he can no longer assign Rae.
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [managerId]);
    try {
      expectNotAllowed(await create(manager, { title: "For Rae", dueAt: hours(1), assigneeMembershipId: repId, target: { type: "deal", id: managerDeal.id } }));
    } finally {
      await admin.query("update workspace_memberships set role = 'MANAGER' where id = $1", [managerId]);
    }
  });
});
