import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { sql } from "drizzle-orm";
import { createApp } from "../dist/app.js";
import { RuleDispatcher } from "../dist/automation/dispatcher.js";
import { RuleSchedules } from "../dist/automation/schedules.js";
import { Database } from "../dist/platform/public.js";
import { client, reactivate, startStack, suspend } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const R = `${W}/automation-rules`;
const DEAL = ["deals.read", "deals.update", "tasks.create", "activities.log"];
const LEAD = ["leads.read", "leads.update", "tasks.create", "activities.log"];

// TC-AUT-005 (AC-AUT-012): daily and relative-date triggers, the workspace's own day, once per period, paging.
test("TC-AUT-005 rules that start by the clock", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_schedules_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const [schedules, dispatcher, database] = [app.get(RuleSchedules), app.get(RuleDispatcher), app.get(Database)];
  const owner = await user("Olga Owner");
  const ws = await workspace("Clock Co", [{ user: owner, role: "OWNER" }]);
  const other = await workspace("Other Co", [{ user: await user("Ray Rival"), role: "OWNER" }]);
  const [ownerId] = ws.memberships;

  // A zone whose date differs from the date in UTC right now.
  const zone = new Date().getUTCHours() >= 10 ? "Pacific/Kiritimati" : "Pacific/Pago_Pago";
  await admin.query("update workspaces set timezone = $2 where id = $1", [ws.id, zone]);
  const one = async (text, values = []) => (await admin.query(text, values)).rows[0];
  const day = async (offset = 0) => (await one("select to_char((now() at time zone $1)::date + $2::int, 'YYYY-MM-DD') as day", [zone, offset])).day;
  assert.notEqual(await day(), new Date().toISOString().slice(0, 10));

  const send = async (method, template, { ids = {}, query = "", ...rest } = {}) => {
    await redisCommand("FLUSHALL");
    const path = template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent({ workspaceId: ws.id, ...ids }[key]));
    return call(method, template, { path: path + query, as: owner, ...rest });
  };
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const invalid = (res, path) => {
    assert.deepEqual([res.status, res.body.error?.code], [400, "RULE_INVALID"], JSON.stringify(res.body));
    assert.ok(path in res.body.error.details, JSON.stringify(res.body.error.details));
  };
  const idempotent = () => ({ headers: { "Idempotency-Key": randomUUID() } });
  const tag = ok(await send("POST", `${W}/tags`, { body: { name: "Hot", color: "GREEN" } }), 201).id;
  const steps = [{ action: "add-tag", tagId: tag }];
  const daily = (time, record = "LEAD") => ({ kind: "daily", record, time });
  const before = (time, change = {}) => ({ kind: "relative-date", record: "DEAL", field: "expectedCloseDate", days: 3, when: "BEFORE", time, ...change });
  const create = (trigger, change = {}) => send("POST", R, { body: { name: "Clock", trigger, condition: null, steps, ceiling: trigger.record === "DEAL" ? DEAL : LEAD, ...change } });
  const get = async (rule) => ok(await send("GET", `${R}/{ruleId}`, { ids: { ruleId: rule.id } }));
  const act = async (action, rule) => ok(await send("POST", `${R}/{ruleId}/${action}`, { ids: { ruleId: rule.id }, body: { expectedVersion: (await get(rule)).version } }));
  const active = async (trigger, change) => act("activate", ok(await create(trigger, change), 201));
  const mark = (rule) => one("select *, to_char(next_at at time zone $2, 'YYYY-MM-DD HH24:MI') as local from automation_schedule_marks where rule_id = $1", [rule.id, zone]);
  const due = (rule, ago = "1 second") => admin.query("update automation_schedule_marks set next_at = now() - $2::interval where rule_id = $1", [rule.id, ago]);
  const runsOf = async (rule) => (await admin.query("select * from automation_runs where rule_id = $1 order by created_at, id", [rule.id])).rows;
  const lead = async (change = {}) => ok(await send("POST", `${W}/leads`, { body: { lastName: "Lead", email: `${randomUUID()}@example.com`, ownerMembershipId: ownerId, ...change } }), 201);
  const ruleColumns = (await admin.query("select column_name from information_schema.columns where table_name = 'automation_rules' and column_name <> 'id'")).rows.map((row) => `"${row.column_name}"`).join(", ");
  const pipeline = ok(await send("POST", `${W}/pipelines`, { body: { name: "Sales", stages: [{ name: "New", category: "OPEN", probability: 10 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] } }), 201);
  const deal = async (title, expectedCloseDate) =>
    ok(await send("POST", `${W}/deals`, { body: { title, amount: "10.00", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ownerMembershipId: ownerId, ...(expectedCloseDate ? { expectedCloseDate } : {}) }, ...idempotent() }), 201);

  await t.test("a schedule needs a time, a record and a date that record has", async () => {
    invalid(await create(daily("25:00")), "trigger.time");
    invalid(await create({ kind: "daily", time: "09:00" }), "trigger.record");
    invalid(await create(before("09:00", { days: 366 })), "trigger.days");
    invalid(await create(before("09:00", { record: "LEAD" })), "trigger.field");
    invalid(await create(before("09:00", { field: "custom.nowhere" })), "trigger.field");
    invalid(await create(before("09:00", { record: "COMPANY" })), "trigger.record");
    ok(await send("POST", `${W}/custom-fields`, { body: { entity: "DEAL", key: "note", label: "Note", type: "TEXT", required: false }, ...idempotent() }), 201);
    invalid(await create(before("09:00", { field: "custom.note" })), "trigger.field");
  });

  await t.test("a time that has passed today counts from tomorrow; one still to come counts today", async () => {
    const minuteOfDay = async () => Number((await one("select extract(hour from now() at time zone $1) * 60 + extract(minute from now() at time zone $1) as m", [zone])).m);
    const now = await minuteOfDay();
    const late = await active(daily("00:00"));
    assert.equal((await mark(late)).local, `${await day(1)} 00:00`);
    if (now < 1438) {
      const soon = await active(daily("23:59"));
      assert.equal((await mark(soon)).local, `${await day()} 23:59`);
      await act("disable", soon);
    }
    await lead();
    await schedules.round();
    assert.equal((await runsOf(late)).length, 0, "activating starts nothing");
    // A new version with another time, and one that waits for an event.
    const saved = await get(late);
    const save = (rule, trigger) => send("POST", `${R}/{ruleId}/versions`, { ids: { ruleId: rule.id }, body: { expectedVersion: rule.version, trigger, condition: null, steps, ceiling: LEAD } });
    const second = ok(await save(saved, daily("00:01")), 201);
    assert.deepEqual([(await mark(late)).rule_version, (await mark(late)).local.slice(11)], [2, "00:01"]);
    ok(await save(second, { kind: "lead.created" }), 201);
    assert.equal(await mark(late), undefined);
    await act("disable", late);
  });

  await t.test("AC-AUT-012 each deal that closes in three days runs once, across pages, and not again that day", async () => {
    const target = await day(3);
    const near = [await deal("Early", await day(2)), await deal("Late", await day(4)), await deal("None")];
    const archived = await deal("Archived", target);
    await admin.query("update deals set archived_at = now() where id = $1", [archived.id]);
    const wrongStage = await deal("Skipped by the condition", target);
    await deal("Pattern", target);
    // Enough for three pages; copies of a deal made through the API.
    const columns = (await admin.query("select column_name from information_schema.columns where table_name = 'deals' and column_name not in ('id', 'title', 'board_rank')")).rows.map((row) => `"${row.column_name}"`).join(", ");
    const hasRank = (await admin.query("select 1 from information_schema.columns where table_name = 'deals' and column_name = 'board_rank'")).rowCount > 0;
    await admin.query(`insert into deals (title, ${hasRank ? "board_rank, " : ""}${columns}) select 'Copy ' || n, ${hasRank ? "board_rank, " : ""}${columns} from deals, generate_series(1, 1099) n where title = 'Pattern' and workspace_id = $1`, [ws.id]);

    const rule = await active(before("00:00"), { condition: { op: "and", children: [{ field: "title", operator: "contains", value: "p" }] } });
    await admin.query("update deals set title = 'Zero' where id = $1", [wrongStage.id]);
    await due(rule);
    // One page, then two workers at once: the day goes on where it stopped.
    assert.equal(await schedules.page({ workspaceId: ws.id, ruleId: rule.id }), true);
    const halfway = await mark(rule);
    assert.equal(halfway.period, await day());
    assert.ok(halfway.cursor);
    assert.equal((await runsOf(rule)).length, 500);
    await Promise.all([schedules.collect(), schedules.collect()]);
    const runs = await runsOf(rule);
    assert.equal(runs.length, 1100);
    assert.equal(new Set(runs.map((run) => run.record_id)).size, 1100);
    assert.ok(runs.every((run) => run.schedule_period === halfway.period && run.event_id === null && run.depth === 0));
    for (const record of [...near, archived, wrongStage]) assert.ok(!runs.some((run) => run.record_id === record.id), record.title);
    const after = await mark(rule);
    assert.deepEqual([after.period, after.cursor], [null, null]);
    assert.equal(after.local.slice(0, 10), await day(1));

    // The same day once more, as after a restored mark, adds nothing.
    await due(rule);
    await schedules.collect();
    assert.equal((await runsOf(rule)).length, 1100);

    // The job queue is not asked to do them.
    await admin.query("update automation_runs set created_at = now() - interval '2 minutes' where rule_id = $1", [rule.id]);
    await redisCommand("FLUSHALL");
    await dispatcher.recover();
    assert.doesNotMatch((await redisCommand("KEYS", "*automation-run-*")).stdout, /automation-run/);

    await admin.query("delete from automation_runs where rule_id = $1 and id not in (select id from automation_runs where rule_id = $1 order by id limit 320)", [rule.id]);
    while ((await runsOf(rule)).some((run) => run.finished_at === null)) await schedules.round();
    const done = await runsOf(rule);
    assert.equal(done.length, 320);
    assert.ok(done.every((run) => run.status === "SUCCEEDED"), JSON.stringify(done.find((run) => run.status !== "SUCCEEDED")));
    assert.equal(Number((await one("select count(*) from deals where $1 = any(tag_ids)", [tag])).count), 320);
    assert.equal((await get(rule)).status, "ACTIVE", "the hourly limits are for runs that events start");
    const shown = ok(await send("GET", `${W}/automation-runs`, { query: `?ruleId=${rule.id}&limit=1` }))[0];
    assert.deepEqual([shown.triggerKind, shown.schedulePeriod], ["relative-date", halfway.period]);

    // They do not use up what other rules may do in an hour either.
    const refusal = await database.run({ workspaceId: ws.id }, (tx) => dispatcher.refusal(tx, ws.id, { id: rule.id, currentVersion: 1 }, randomUUID(), 0));
    assert.equal(refusal, null);
    await act("disable", rule);
  });

  await t.test("days after a date, a date of your own and the day an open task is due", async () => {
    const field = ok(await send("POST", `${W}/custom-fields`, { body: { entity: "LEAD", key: "renewal", label: "Renewal", type: "DATE", required: false }, ...idempotent() }), 201);
    const past = await lead({ customFields: { renewal: await day(-5) } });
    await lead({ customFields: { renewal: await day(5) } });
    const time = "00:00";
    const after = await active({ kind: "relative-date", record: "LEAD", field: "custom.renewal", days: 5, when: "AFTER", time });
    await due(after);
    await schedules.round();
    assert.deepEqual((await runsOf(after)).map((run) => [run.record_id, run.status]), [[past.id, "SUCCEEDED"]]);

    const [open, done] = [await lead(), await lead()];
    // 23:30 there today, which is another date in UTC.
    const dueAt = (await one("select ((((now() at time zone $1)::date + time '23:30') at time zone $1)) as at", [zone])).at.toISOString();
    const taskOn = (record) => admin.query("insert into tasks (workspace_id, title, due_at, lead_id, assignee_membership_id, created_by_membership_id) values ($1, 'Call', $2, $3, $4, $4)", [ws.id, dueAt, record.id, ownerId]);
    await taskOn(open);
    await taskOn(open);
    await taskOn(done);
    await admin.query("update tasks set status = 'COMPLETED', completed_at = now() where lead_id = $1", [done.id]);
    const tasks = await active({ kind: "relative-date", record: "LEAD", field: "taskDue", days: 0, when: "BEFORE", time });
    await due(tasks);
    await schedules.round();
    assert.deepEqual((await runsOf(tasks)).map((run) => run.record_id), [open.id], "once for a record with two tasks");

    // The field goes away: the rule pauses and says why.
    ok(await send("POST", `${W}/custom-fields/{fieldId}/archive`, { ids: { fieldId: field.id }, body: { expectedVersion: field.version } }));
    await due(after);
    await schedules.round();
    const paused = await get(after);
    assert.deepEqual([paused.status, paused.pauseReason], ["PAUSED", "CONDITION_INVALID"]);
    invalid(await send("POST", `${R}/{ruleId}/activate`, { ids: { ruleId: after.id }, body: { expectedVersion: paused.version } }), "trigger.field");
    await schedules.round();
    assert.equal(await mark(after), undefined);
    await act("disable", after);
    await act("disable", tasks);
  });

  await t.test("missed days run once; a paused rule, a lost author and a workspace that is being erased do not run", async () => {
    await admin.query("update leads set archived_at = now() where workspace_id = $1", [ws.id]);
    const record = await lead();
    const rule = await active(daily("00:00"));
    await due(rule, "4 days");
    await schedules.round();
    assert.deepEqual((await runsOf(rule)).map((run) => [run.record_id, run.schedule_period]), [[record.id, await day()]]);

    await admin.query("delete from automation_runs where rule_id = $1 and not exists (select 1 from automation_run_steps s where s.run_id = automation_runs.id)", [rule.id]);
    await admin.query("update automation_runs set schedule_period = '2000-01-01' where rule_id = $1", [rule.id]);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days' where id = $1", [ws.id]);
    await due(rule);
    await schedules.round();
    assert.equal((await runsOf(rule)).length, 1);
    assert.equal((await mark(rule)).local.slice(0, 10), await day(1));
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null where id = $1", [ws.id]);

    // AC-OPS-028, AC-OPS-030: a suspended workspace lets the day pass as well, and does not make up for it.
    await suspend(admin, ws.id);
    await due(rule);
    await schedules.round();
    assert.deepEqual([(await runsOf(rule)).length, (await mark(rule)).local.slice(0, 10)], [1, await day(1)]);
    await reactivate(admin, ws.id);
    await schedules.round();
    assert.equal((await runsOf(rule)).length, 1);

    await act("pause", rule);
    await due(rule);
    await schedules.round();
    assert.equal((await runsOf(rule)).length, 1);
    await act("activate", rule);
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [ownerId]);
    await due(rule);
    await schedules.round();
    const { status, pause_reason: reason } = await one("select status, pause_reason from automation_rules where id = $1", [rule.id]);
    assert.deepEqual([status, reason, (await runsOf(rule)).length], ["PAUSED", "AUTHOR_INACTIVE", 1]);
    await admin.query("update workspace_memberships set role = 'OWNER' where id = $1", [ownerId]);
  });

  await t.test("a rule saved again does not take the day's records a second time", async () => {
    await admin.query("update leads set archived_at = now() where workspace_id = $1", [ws.id]);
    const record = await lead();
    const rule = await active(daily("00:00"));
    await due(rule);
    await schedules.round();
    assert.equal((await runsOf(rule)).length, 1);
    for (const time of ["00:01", "00:02"]) {
      ok(await send("POST", `${R}/{ruleId}/versions`, { ids: { ruleId: rule.id }, body: { expectedVersion: (await get(rule)).version, trigger: daily(time), condition: null, steps, ceiling: LEAD } }), 201);
      await due(rule);
      await schedules.round();
    }
    assert.deepEqual((await runsOf(rule)).map((run) => run.record_id), [record.id]);
    // A record that came since is new to the day.
    const later = await lead();
    await due(rule);
    await schedules.round();
    assert.deepEqual((await runsOf(rule)).map((run) => run.record_id).sort(), [record.id, later.id].sort());
    await act("disable", rule);
  });

  await t.test("reading records goes round the workspaces and stops when its time is up", async () => {
    const rows = [];
    for (const [workspaceId, ago] of [[ws.id, 3], [ws.id, 2], [other.id, 1]]) rows.push({ workspaceId, ruleId: randomUUID(), ago });
    const { page } = schedules;
    const read = async (until) => {
      const order = [];
      const left = new Map(rows.map((row) => [row.ruleId, 2]));
      schedules.page = async ({ ruleId }) => {
        const index = rows.findIndex((row) => row.ruleId === ruleId);
        if (index < 0) return false;
        order.push(index);
        left.set(ruleId, left.get(ruleId) - 1);
        return left.get(ruleId) > 0;
      };
      try {
        await schedules.collect(until);
      } finally {
        schedules.page = page;
      }
      return order;
    };
    const owned = [await active(daily("00:00")), await active(daily("00:00"))];
    rows[0].ruleId = owned[0].id;
    rows[1].ruleId = owned[1].id;
    const { rows: [{ id: theirs }] } = await admin.query(
      `insert into automation_rules (id, ${ruleColumns}) select gen_random_uuid(), ${ruleColumns.replace('"workspace_id"', "$2::uuid").replace('"author_membership_id"', "$3::uuid")} from automation_rules where id = $1 returning id`,
      [owned[0].id, other.id, other.memberships[0]],
    );
    rows[2].ruleId = theirs;
    await admin.query(
      `insert into automation_rule_versions (workspace_id, rule_id, version, trigger, condition, steps, ceiling, visibility_all, created_by_membership_id)
       select $2, $3, 1, trigger, condition, steps, ceiling, visibility_all, $4 from automation_rule_versions where rule_id = $1`,
      [owned[0].id, other.id, theirs, other.memberships[0]],
    );
    await admin.query("insert into automation_schedule_marks (workspace_id, rule_id, rule_version, next_at) values ($1, $2, 1, now())", [other.id, theirs]);
    for (const row of rows) await due({ id: row.ruleId }, `${row.ago} minutes`);
    assert.deepEqual(await read(Date.now() + 60_000), [0, 2, 0, 2, 1, 1]);
    assert.deepEqual(await read(Date.now() - 1), []);
    await admin.query("delete from automation_schedule_marks where rule_id = $1", [theirs]);
    for (const rule of owned) await act("disable", rule);
  });

  await t.test("marks belong to their workspace; the round sees only those that are due", async () => {
    const rule = await active(daily("00:00"));
    const seen = (context) => database.run(context, async (tx) => (await tx.execute(sql`select rule_id from automation_schedule_marks`)).rows.map((row) => row.rule_id));
    assert.deepEqual(await seen({ workspaceId: ws.id }).then((ids) => ids.includes(rule.id)), true);
    assert.deepEqual(await seen({ workspaceId: other.id }), []);
    assert.ok(!(await seen({ systemJob: "automation-runs" })).includes(rule.id));
    await due(rule);
    assert.ok((await seen({ systemJob: "automation-runs" })).includes(rule.id));
  });
});
