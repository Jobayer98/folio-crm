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
  reminders: `${W}/tasks/{taskId}/reminders`,
  reminder: `${W}/tasks/{taskId}/reminders/{reminderId}`,
};
const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString();

// TC-ENG-004, against PostgreSQL and Redis with every response validated against the bundled contract. Covers
// AC-ENG-023, the scheduling part of AC-ENG-026, the reminder part of AC-ENG-019 and AC-ENG-037, and the reminder
// operations of AC-ENG-038.
test("TC-ENG-004 reminders on tasks", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_reminders_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (tpl, values) => tpl.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const ws = await workspace("Reminders Co", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }, { user: otherRep, role: "REP" }]);
  const [ownerId, repId] = ws.memberships;
  const stranger = await user("Sid Stranger");
  const elsewhere = await workspace("Elsewhere Ltd", [{ user: stranger, role: "OWNER" }]);
  const { rows: [company] } = await admin.query(
    "insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Brightside', $2) returning id",
    [ws.id, repId],
  );
  const target = { type: "company", id: company.id };

  const ok = async (pending, status = 200) => {
    const res = await pending;
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const at = (tpl, ids, workspaceId = ws.id) => path(tpl, { workspaceId, ...ids });
  const create = (as, body) => call("POST", T.tasks, { path: at(T.tasks, {}), as, body: { title: "Call back", dueAt: minutes(600), target, ...body } });
  const get = (as, taskId) => call("GET", T.task, { path: at(T.task, { taskId }), as });
  const move = (kind, as, taskId, expectedVersion) => call("POST", T[kind], { path: at(T[kind], { taskId }), as, body: { expectedVersion } });
  const add = (as, taskId, body, options = {}) =>
    call("POST", T.reminders, { path: at(T.reminders, { taskId }, options.workspaceId), as, body, ...options });
  const reschedule = (as, taskId, reminderId, body, options = {}) =>
    call("PATCH", T.reminder, { path: at(T.reminder, { taskId, reminderId }, options.workspaceId), as, body, ...options });
  const remove = (as, taskId, reminderId, query, options = {}) =>
    call("DELETE", T.reminder, { path: `${at(T.reminder, { taskId, reminderId }, options.workspaceId)}${query}`, as, ...options });
  const stored = async (taskId) => (await admin.query("select * from reminders where task_id = $1 order by remind_at, id", [taskId])).rows;
  const audit = async (entityId) => (await admin.query("select action, changes from audit_logs where entity_id = $1 order by occurred_at, id", [entityId])).rows;
  const expectCode = (res, status, code, field) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.body.error.code, code);
    if (field) assert.ok(res.body.error.details?.[field], JSON.stringify(res.body.error));
  };
  const states = (task) => task.reminders.map((r) => [r.status, r.cancelReason]);

  await t.test("createTask saves its reminders with it, soonest first, each audited", async () => {
    const times = [minutes(120), minutes(60)];
    const task = await ok(create(rep, { reminders: times }), 201);
    assert.deepEqual(task.reminders.map((r) => r.remindAt), [times[1], times[0]]);
    assert.deepEqual(states(task), [["SCHEDULED", null], ["SCHEDULED", null]]);
    const rows = await stored(task.id);
    assert.deepEqual(rows.map((r) => [r.generation, r.attempts, r.workspace_id]), [[1, 0, ws.id], [1, 0, ws.id]]);
    const [entry, ...more] = await audit(task.reminders[0].id);
    assert.equal(more.length, 0);
    assert.deepEqual([entry.action, entry.changes], ["reminder.scheduled", { taskId: task.id, remindAt: times[1] }]);
    assert.deepEqual((await ok(get(rep, task.id))).reminders, task.reminders);
    const listed = await call("GET", T.tasks, { path: `${at(T.tasks, {})}?assignee=me`, as: rep });
    assert.deepEqual(listed.body.data.find((item) => item.id === task.id).reminders, task.reminders);
    assert.deepEqual((await ok(create(rep, {}), 201)).reminders, []);
    assert.deepEqual((await ok(create(rep, { reminders: [] }), 201)).reminders, []);
  });

  await t.test("createTask with a bad reminder saves neither the task nor any reminder", async () => {
    const before = [await count("select count(*) from tasks"), await count("select count(*) from reminders")];
    for (const reminders of [
      [minutes(60), minutes(0.5)],
      [minutes(-5)],
      [minutes(60 * 24 * 396)],
      Array.from({ length: 6 }, (_, i) => minutes(60 + i)),
      ["tomorrow"],
      ["2027-03-01T09:00:00"],
      "2027-03-01T09:00:00Z",
      [null],
    ]) {
      expectCode(await create(rep, { reminders }), 400, "INVALID_INPUT", "reminders");
    }
    assert.deepEqual([await count("select count(*) from tasks"), await count("select count(*) from reminders")], before);
  });

  await t.test("AC-ENG-023 five at most; not within a minute, not beyond a year", async () => {
    const task = await ok(create(rep, { reminders: [1, 2, 3, 4].map((h) => minutes(h * 60)) }), 201);
    for (const remindAt of [minutes(0.5), minutes(-60), minutes(60 * 24 * 396)]) {
      expectCode(await add(rep, task.id, { expectedVersion: 1, remindAt }), 400, "INVALID_INPUT", "remindAt");
    }
    // Just inside both limits.
    const year = new Date();
    year.setUTCFullYear(year.getUTCFullYear() + 1);
    const far = await ok(add(rep, task.id, { expectedVersion: 1, remindAt: new Date(year.getTime() - 60_000).toISOString() }), 201);
    assert.equal(far.version, 2);
    assert.equal(far.reminders.length, 5);
    expectCode(await add(rep, task.id, { expectedVersion: 2, remindAt: minutes(300) }), 409, "LIMIT_REACHED");
    assert.equal((await stored(task.id)).length, 5);
    // Cancelling one makes room; the nearest allowed time is accepted.
    const fewer = await ok(remove(rep, task.id, far.reminders[0].id, "?expectedVersion=2"));
    assert.equal(fewer.version, 3);
    const near = await ok(add(rep, task.id, { expectedVersion: 3, remindAt: minutes(1.2) }), 201);
    assert.equal(near.reminders.filter((r) => r.status === "SCHEDULED").length, 5);
    assert.equal(near.reminders.length, 6, "the cancelled one is still shown");
  });

  await t.test("two additions at once from the same version: one is saved, so five can never become six", async () => {
    const task = await ok(create(rep, { reminders: [1, 2, 3, 4].map((h) => minutes(h * 60)) }), 201);
    const results = await Promise.all([301, 302, 303].map((n) => add(n === 302 ? owner : rep, task.id, { expectedVersion: 1, remindAt: minutes(n) })));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
    assert.equal((await stored(task.id)).length, 5);
  });

  await t.test("rescheduling raises the generation, keeps one reminder and is audited; the same time changes nothing", async () => {
    const task = await ok(create(rep, { reminders: [minutes(60)] }), 201);
    const [first] = task.reminders;
    const later = minutes(90);
    const moved = await ok(reschedule(rep, task.id, first.id, { expectedVersion: 1, remindAt: later }));
    assert.deepEqual([moved.version, moved.reminders.length, moved.reminders[0].id, moved.reminders[0].remindAt], [2, 1, first.id, later]);
    const same = await ok(reschedule(rep, task.id, first.id, { expectedVersion: 2, remindAt: later }));
    assert.equal(same.version, 2);
    assert.equal((await ok(reschedule(owner, task.id, first.id, { expectedVersion: 2, remindAt: minutes(95) }))).version, 3);
    assert.equal((await stored(task.id))[0].generation, 3);
    const entries = await audit(first.id);
    assert.deepEqual(entries.map((e) => e.action), ["reminder.scheduled", "reminder.rescheduled", "reminder.rescheduled"]);
    assert.deepEqual(entries[1].changes, { taskId: task.id, remindAt: { old: first.remindAt, new: later } });
    expectCode(await reschedule(rep, task.id, first.id, { expectedVersion: 3, remindAt: minutes(0.2) }), 400, "INVALID_INPUT", "remindAt");
    expectCode(await reschedule(rep, task.id, first.id, { expectedVersion: 2, remindAt: minutes(100) }), 409, "VERSION_CONFLICT");
    assert.equal((await stored(task.id))[0].generation, 3, "a refusal changes nothing");
  });

  await t.test("completing, cancelling or reassigning the task cancels its Scheduled reminders with a reason; reopening restores none", async () => {
    for (const kind of ["complete", "cancel"]) {
      const task = await ok(create(rep, { reminders: [minutes(60), minutes(120)] }), 201);
      // One was already sent: it keeps its state.
      await admin.query("update reminders set status = 'SENT', sent_at = now() where id = $1", [task.reminders[0].id]);
      const finished = await ok(move(kind, rep, task.id, 1));
      assert.deepEqual(states(finished), [["SENT", null], ["CANCELLED", "task_finished"]]);
      assert.equal(finished.version, 2, "one change, one version");
      assert.deepEqual((await audit(task.reminders[1].id)).map((e) => [e.action, e.changes.reason]), [["reminder.scheduled", undefined], ["reminder.cancelled", "task_finished"]]);
      expectCode(await add(rep, task.id, { expectedVersion: 2, remindAt: minutes(60) }), 409, "TASK_NOT_PENDING");
      // AC-ENG-019: reopened without its reminders; a new one can be added.
      const reopened = await ok(move("reopen", rep, task.id, 2));
      assert.deepEqual(states(reopened), [["SENT", null], ["CANCELLED", "task_finished"]]);
      assert.equal((await ok(add(rep, task.id, { expectedVersion: 3, remindAt: minutes(60) }), 201)).reminders.filter((r) => r.status === "SCHEDULED").length, 1);
    }
    const task = await ok(create(owner, { assigneeMembershipId: repId, reminders: [minutes(60)] }), 201);
    const update = (body) => call("PATCH", T.task, { path: at(T.task, { taskId: task.id }), as: owner, body });
    // Other edits, the due time included, leave reminders alone.
    assert.deepEqual(states(await ok(update({ expectedVersion: 1, dueAt: minutes(900), title: "Renamed" }))), [["SCHEDULED", null]]);
    assert.deepEqual(states(await ok(update({ expectedVersion: 2, assigneeMembershipId: ownerId }))), [["CANCELLED", "reassigned"]]);
    assert.equal((await stored(task.id))[0].generation, 1);
  });

  await t.test("a sent or cancelled reminder cannot be moved or cancelled; another task's is 404", async () => {
    const task = await ok(create(rep, { reminders: [minutes(60), minutes(120)] }), 201);
    const other = await ok(create(rep, { reminders: [minutes(60)] }), 201);
    const [sent, open] = task.reminders;
    await admin.query("update reminders set status = 'SENT', sent_at = now() where id = $1", [sent.id]);
    expectCode(await reschedule(rep, task.id, sent.id, { expectedVersion: 1, remindAt: minutes(80) }), 409, "INVALID_TRANSITION");
    expectCode(await remove(rep, task.id, sent.id, "?expectedVersion=1"), 409, "INVALID_TRANSITION");
    const after = await ok(remove(rep, task.id, open.id, "?expectedVersion=1"));
    assert.deepEqual(states(after), [["SENT", null], ["CANCELLED", "member"]]);
    expectCode(await remove(rep, task.id, open.id, "?expectedVersion=2"), 409, "INVALID_TRANSITION");
    for (const id of [other.reminders[0].id, randomUUID()]) {
      expectCode(await reschedule(rep, task.id, id, { expectedVersion: 2, remindAt: minutes(80) }), 404, "NOT_FOUND");
      expectCode(await remove(rep, task.id, id, "?expectedVersion=2"), 404, "NOT_FOUND");
    }
    assert.equal((await stored(other.id))[0].status, "SCHEDULED");
  });

  await t.test("BR-ENG-014 wrong callers get 404 or 401 and change nothing", async () => {
    const task = await ok(create(rep, { reminders: [minutes(60)] }), 201);
    const [reminder] = task.reminders;
    const before = await stored(task.id);
    for (const [as, workspaceId] of [[otherRep, ws.id], [stranger, elsewhere.id], [stranger, ws.id]]) {
      const options = { workspaceId };
      assert.equal((await add(as, task.id, { expectedVersion: 1, remindAt: minutes(70) }, options)).status, 404);
      assert.equal((await reschedule(as, task.id, reminder.id, { expectedVersion: 1, remindAt: minutes(70) }, options)).status, 404);
      assert.equal((await remove(as, task.id, reminder.id, "?expectedVersion=1", options)).status, 404);
    }
    assert.equal((await add(undefined, task.id, { expectedVersion: 1, remindAt: minutes(70) })).status, 401);
    assert.deepEqual(await stored(task.id), before);
    assert.equal((await get(rep, task.id)).body.data.version, 1);
  });

  await t.test("malformed input is 400", async () => {
    const task = await ok(create(rep, { reminders: [minutes(60)] }), 201);
    const [reminder] = task.reminders;
    expectCode(await add(rep, task.id, { expectedVersion: 1 }), 400, "INVALID_INPUT", "remindAt");
    expectCode(await add(rep, task.id, { remindAt: minutes(60) }), 400, "INVALID_INPUT", "expectedVersion");
    expectCode(await add(rep, task.id, { expectedVersion: 0, remindAt: minutes(60) }), 400, "INVALID_INPUT", "expectedVersion");
    expectCode(await add(rep, task.id, { expectedVersion: 1, remindAt: "2027-02-30T09:00:00Z" }), 400, "INVALID_INPUT", "remindAt");
    expectCode(await add(rep, task.id, { expectedVersion: 1, remindAt: minutes(60), status: "SENT" }), 400, "INVALID_INPUT");
    expectCode(await reschedule(rep, task.id, reminder.id, { expectedVersion: 1, remindAt: minutes(70), generation: 9 }), 400, "INVALID_INPUT");
    expectCode(await reschedule(rep, task.id, "nope", { expectedVersion: 1, remindAt: minutes(70) }), 400, "INVALID_INPUT");
    expectCode(await remove(rep, task.id, reminder.id, ""), 400, "INVALID_INPUT", "expectedVersion");
    expectCode(await remove(rep, task.id, reminder.id, "?expectedVersion=1&force=true"), 400, "INVALID_INPUT");
    assert.deepEqual((await stored(task.id)).map((r) => [r.status, r.generation]), [["SCHEDULED", 1]]);
  });

  await t.test("AC-ENG-038 reminder commands need CSRF proof and the configured Origin", async () => {
    const task = await ok(create(rep, { reminders: [minutes(60)] }), 201);
    const before = await stored(task.id);
    for (const headers of [{ "X-CSRF-Token": "" }, { "X-CSRF-Token": "forged" }, { Origin: "https://evil.example" }]) {
      const statuses = [
        await add(rep, task.id, { expectedVersion: 1, remindAt: minutes(70) }, { headers }),
        await reschedule(rep, task.id, task.reminders[0].id, { expectedVersion: 1, remindAt: minutes(70) }, { headers }),
        await remove(rep, task.id, task.reminders[0].id, "?expectedVersion=1", { headers }),
      ].map((r) => r.status);
      assert.deepEqual(statuses, [403, 403, 403]);
    }
    assert.deepEqual(await stored(task.id), before);
  });

  await t.test("AC-ENG-037 a failed audit write rolls the reminder change back, and the task's with it", async () => {
    const task = await ok(create(rep, { reminders: [minutes(60)] }), 201);
    const before = await stored(task.id);
    const tasks = await count("select count(*) from tasks");
    await admin.query(`create function refuse_reminder_audit() returns trigger language plpgsql as $$
      begin if new.entity_type = 'reminder' then raise exception 'audit refused'; end if; return new; end $$`);
    await admin.query("create trigger refuse_reminder_audit before insert on audit_logs for each row execute function refuse_reminder_audit()");
    try {
      for (const res of [
        await create(rep, { reminders: [minutes(60)] }),
        await add(rep, task.id, { expectedVersion: 1, remindAt: minutes(70) }),
        await reschedule(rep, task.id, task.reminders[0].id, { expectedVersion: 1, remindAt: minutes(70) }),
        await remove(rep, task.id, task.reminders[0].id, "?expectedVersion=1"),
        await move("complete", rep, task.id, 1),
      ]) assert.ok(res.status >= 500, String(res.status));
    } finally {
      await admin.query("drop trigger refuse_reminder_audit on audit_logs");
      await admin.query("drop function refuse_reminder_audit()");
    }
    assert.deepEqual(await stored(task.id), before);
    assert.equal(await count("select count(*) from tasks"), tasks);
    const after = await ok(get(rep, task.id));
    assert.deepEqual([after.status, after.version], ["PENDING", 1]);
  });

  await t.test("a task returns every Scheduled reminder and at most 20 in all", async () => {
    const task = await ok(create(rep, { reminders: [minutes(60)] }), 201);
    await admin.query(
      `insert into reminders (workspace_id, task_id, remind_at, status, cancel_reason)
       select $1, $2, now() + (n || ' days')::interval, 'CANCELLED', 'member' from generate_series(1, 30) n`,
      [ws.id, task.id],
    );
    const shown = (await ok(get(rep, task.id))).reminders;
    assert.equal(shown.length, 20);
    assert.equal(shown.filter((r) => r.status === "SCHEDULED").length, 1);
    assert.deepEqual(shown.map((r) => r.remindAt), shown.map((r) => r.remindAt).toSorted());
  });

  await t.test("reminders are tenant-scoped by RLS, never deleted by the application, and constrained", async () => {
    const task = await ok(create(rep, { reminders: [minutes(60)] }), 201);
    await appRole.query("begin");
    try {
      assert.equal((await appRole.query("select count(*) from reminders")).rows[0].count, "0");
      await appRole.query("select set_config('app.workspace_id', $1, true)", [elsewhere.id]);
      assert.equal((await appRole.query("select count(*) from reminders")).rows[0].count, "0");
      await appRole.query("savepoint s");
      // Another workspace's task cannot carry this workspace's reminder.
      await assert.rejects(
        appRole.query("insert into reminders (workspace_id, task_id, remind_at) values ($1, $2, now())", [elsewhere.id, task.id]),
        (e) => e.constraint === "reminders_task_fk",
      );
      await appRole.query("rollback to s");
      await assert.rejects(
        appRole.query("insert into reminders (workspace_id, task_id, remind_at) values ($1, $2, now())", [ws.id, task.id]),
        (e) => e.code === "42501",
      );
      await appRole.query("rollback to s");
      await assert.rejects(appRole.query("delete from reminders"), (e) => e.code === "42501");
    } finally {
      await appRole.query("rollback");
    }
    const [row] = await stored(task.id);
    for (const [change, constraint] of [
      ["status = 'CANCELLED'", "reminders_cancel_reason"],
      ["status = 'SENT'", "reminders_sent_at"],
      ["status = 'CANCELLED', cancel_reason = 'because'", "reminders_cancel_reason_value"],
    ]) {
      await assert.rejects(admin.query(`update reminders set ${change} where id = $1`, [row.id]), (e) => e.constraint === constraint);
    }
  });
});
