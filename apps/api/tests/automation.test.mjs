import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { RuleDispatcher } from "../dist/automation/dispatcher.js";
import { RunExecutor } from "../dist/automation/executor.js";
import { AUTOMATION_ERASURE } from "../dist/automation/participants.js";
import { Database, ErasurePurgers, EventConsumer, EventHandlers, Jobs, Participants, PurgeParticipants } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const R = `${W}/automation-rules`;
const RUNS = `${W}/automation-runs`;
const leaf = (field, operator, value) => ({ field, operator, value });
const all = (...children) => ({ op: "and", children });
const LEAD = ["leads.read", "leads.update", "leads.assign", "tasks.create", "activities.log"];

// TC-AUT-002, 003, 004 and 007 (AC-AUT-001 to AC-AUT-009, 011, 017): rules and versions, dispatch, steps through the
// records' owners, failures and retries, authority, runaway control, history and erasure.
test("TC-AUT-002, TC-AUT-003, TC-AUT-004, TC-AUT-007 automation rules and runs", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_automation_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const [consumer, executor, dispatcher, database] = [app.get(EventConsumer), app.get(RunExecutor), app.get(RuleDispatcher), app.get(Database)];
  const [owner, ada, manager, rae, ravi, rival] = [
    await user("Olga Owner"), await user("Ada Admin"), await user("Max Manager"), await user("Rae Rep"), await user("Ravi Rep"), await user("Ray Rival"),
  ];
  const ws = await workspace("Rule Co", [
    { user: owner, role: "OWNER" }, { user: ada, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rae, role: "REP" }, { user: ravi, role: "REP" },
  ]);
  const other = await workspace("Other Co", [{ user: rival, role: "OWNER" }]);
  const [ownerId, adaId, , raeId, raviId] = ws.memberships;

  const send = async (method, template, { as = owner, id = ws.id, ids = {}, query = "", ...rest } = {}) => {
    await redisCommand("FLUSHALL");
    const path = template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent({ workspaceId: id, ...ids }[key]));
    return call(method, template, { path: path + query, as, ...rest });
  };
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code, path) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    assert.equal(res.body.error.code, code);
    if (path) assert.ok(path in (res.body.error.details ?? {}), `${path} in ${JSON.stringify(res.body.error.details)}`);
  };
  const idempotent = () => ({ headers: { "Idempotency-Key": randomUUID() } });
  const draft = (change = {}) => ({ name: "Follow up", trigger: { kind: "lead.created" }, condition: null, steps: [{ action: "notify", recipients: { type: "owner" }, message: "New lead" }], ceiling: LEAD, ...change });
  const create = (change, options) => send("POST", R, { body: draft(change), ...options });
  const act = (action, rule, options) => send("POST", `${R}/{ruleId}/${action}`, { ids: { ruleId: rule.id }, body: { expectedVersion: rule.version }, ...options });
  const get = async (rule, options) => ok(await send("GET", `${R}/{ruleId}`, { ids: { ruleId: rule.id }, ...options }));
  const active = async (change, options) => ok(await act("activate", ok(await create(change, options), 201), options));
  const save = (rule, change = {}, options = {}) => send("POST", `${R}/{ruleId}/versions`, { ids: { ruleId: rule.id }, body: { ...draft(), name: undefined, expectedVersion: rule.version, ...change }, ...options });
  const disable = async (rule) => ok(await act("disable", await get(rule)));
  const lead = async (change = {}, as = owner) => ok(await send("POST", `${W}/leads`, { as, body: { lastName: "Lead", email: `${randomUUID()}@example.com`, ownerMembershipId: raeId, ...change } }), 201);
  const readLead = async (id) => ok(await send("GET", `${W}/leads/{leadId}`, { ids: { leadId: id } }));
  const runs = async (query = "", options = {}) => ok(await send("GET", RUNS, { query, ...options }));
  const runOf = async (rule, record) => {
    const found = await runs(`?ruleId=${rule.id}&recordId=${record.id}`);
    assert.equal(found.length, 1, JSON.stringify(found));
    return ok(await send("GET", `${RUNS}/{runId}`, { ids: { runId: found[0].id } }));
  };
  const auditOf = (entityId, action) => admin.query("select * from audit_logs where entity_id = $1 and ($2::text is null or action = $2) order by occurred_at, id", [entityId, action ?? null]).then((r) => r.rows);
  const notices = (membershipId, kind) => admin.query("select * from notifications where recipient_membership_id = $1 and kind = $2 order by created_at", [membershipId, kind]).then((r) => r.rows);

  const handlers = app.get(EventHandlers).all().filter((handler) => handler.name.startsWith("automation."));
  /** Hands every event to the automation handlers that have not seen it; the number of events handled. */
  const deliver = async () => {
    let handled = 0;
    for (const handler of handlers) {
      const { rows } = await admin.query(
        `select o.id, o.workspace_id from outbox_events o where o.type = $1 and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2) order by o.occurred_at, o.id`,
        [handler.type, handler.name],
      );
      for (const row of rows) await consumer.consume({ eventId: row.id, handler: handler.name, workspaceId: row.workspace_id });
      handled += rows.length;
    }
    return handled;
  };
  const execute = async () => {
    const { rows } = await admin.query("select id, workspace_id from automation_runs where status in ('QUEUED', 'RUNNING') order by created_at, id");
    for (const row of rows) await executor.execute(row.workspace_id, row.id);
    return rows.length;
  };
  const settle = async () => {
    for (let round = 0; (await deliver()) + (await execute()) > 0; round += 1) assert.ok(round < 50, "rules keep going");
  };
  /** Moves the runs back in time, past the cooldown. */
  const age = (seconds = 61) => admin.query("update automation_runs set created_at = created_at - make_interval(secs => $1)", [seconds]);

  const tag = async (name) => ok(await send("POST", `${W}/tags`, { body: { name, color: "GREEN" } }), 201).id;
  const hot = await tag("Hot");
  const cold = await tag("Cold");
  const field = async (entity, key, type = "TEXT") => ok(await send("POST", `${W}/custom-fields`, { body: { entity, key, label: key, type, required: false }, ...idempotent() }), 201);
  const region = await field("LEAD", "region");
  await settle();

  await t.test("AC-AUT-003 only an Owner or Admin writes rules; a Manager reads them; another workspace sees nothing", async () => {
    const rule = ok(await create(), 201);
    assert.equal(rule.status, "DRAFT");
    assert.equal(rule.authorName, "Olga Owner");
    for (const as of [manager, rae]) {
      refused(await create({}, { as }), 403, "FORBIDDEN");
      refused(await save(rule, {}, { as }), 403, "FORBIDDEN");
      for (const action of ["activate", "pause", "disable"]) refused(await act(action, rule, { as }), 403, "FORBIDDEN");
    }
    assert.equal((await get(rule, { as: manager })).id, rule.id);
    assert.equal(ok(await send("GET", R, { as: manager })).length, 1);
    ok(await send("GET", RUNS, { as: manager }));
    for (const template of [R, RUNS, `${W}/automation-catalogue`]) refused(await send("GET", template, { as: rae }), 403, "FORBIDDEN");
    refused(await send("GET", `${R}/{ruleId}`, { ids: { ruleId: rule.id }, as: rival, id: other.id }), 404, "NOT_FOUND");
    refused(await act("activate", rule, { as: rival, id: other.id }), 404, "NOT_FOUND");
    refused(await send("GET", R, { as: rival }), 404, "NOT_FOUND");
    const catalogue = ok(await send("GET", `${W}/automation-catalogue`));
    assert.equal(catalogue.triggers.length, 16);
    assert.ok(catalogue.permissions.includes("leads.update") && !catalogue.permissions.includes("automation.manage"));
    await disable(rule);
    assert.equal(ok(await send("GET", R)).length, 0, "disabled rules are listed only when asked for");
    assert.equal(ok(await send("GET", R, { query: "?status=DISABLED" })).length, 1);
  });

  await t.test("AC-AUT-001 a rule outside the catalogue is refused and names the path", async () => {
    refused(await create({ trigger: { kind: "lead.deleted" } }), 400, "RULE_INVALID", "trigger.kind");
    refused(await create({ steps: [{ action: "send-email" }] }), 400, "RULE_INVALID", "steps[0].action");
    refused(await create({ steps: Array(11).fill(draft().steps[0]) }), 400, "RULE_INVALID", "steps");
    refused(await create({ condition: all(leaf("nope", "eq", 1)) }), 400, "RULE_INVALID", "condition.children[0].field");
    refused(await create({ steps: [{ action: "add-tag", tagId: randomUUID() }] }), 400, "RULE_INVALID", "steps[0].tagId");
    refused(await create({ steps: [{ action: "set-field", field: "custom.missing", value: "x" }] }), 400, "RULE_INVALID", "steps[0].field");
    refused(await create({ steps: [{ action: "set-field", field: "custom.region", value: 4 }] }), 400, "RULE_INVALID", "steps[0].value");
    refused(await create({ steps: [{ action: "assign-owner", membershipId: other.memberships[0] }] }), 400, "RULE_INVALID", "steps[0].membershipId");
    refused(await create({ trigger: { kind: "contact.created" }, ceiling: ["contacts.read", "contacts.update"], steps: [{ action: "set-field", field: "lifecycleStage", value: "NOPE" }] }), 400, "RULE_INVALID", "steps[0].value");
    refused(await create({ ceiling: ["leads.update"] }), 400, "RULE_INVALID", "ceiling");
    refused(await create({ ceiling: ["leads.read", "everything"] }), 400, "RULE_INVALID", "ceiling");
    refused(await create({ ceiling: ["leads.read", "members.role.update"] }), 400, "PERMISSION_NOT_DELEGABLE");
    for (const body of [{ ...draft(), name: "" }, { ...draft(), name: "x".repeat(81) }, { ...draft(), ceiling: [] }, { ...draft(), status: "ACTIVE" }, {}]) refused(await send("POST", R, { body }), 400, "INVALID_INPUT");
  });

  await t.test("AC-AUT-001 the 201st rule is refused; disabled ones do not count", async () => {
    const rule = ok(await create({ name: "Seed" }), 201);
    await admin.query(
      `insert into automation_rules (workspace_id, name, trigger_kind, author_membership_id) select $1, 'Rule ' || n, 'lead.created', $2 from generate_series(1, 199) n`,
      [ws.id, ownerId],
    );
    refused(await create(), 409, "RULE_LIMIT");
    await disable(rule);
    const last = ok(await create(), 201);
    refused(await create(), 409, "RULE_LIMIT");
    await disable(last);
    await admin.query("delete from automation_rules where workspace_id = $1 and name like 'Rule %'", [ws.id]);
  });

  await t.test("AC-AUT-002 a version never changes; a run finishes on the version it started with", async () => {
    const rule = await active({ steps: [{ action: "add-note", subject: "Version one" }] });
    refused(await save({ ...rule, version: rule.version - 1 }), 409, "VERSION_CONFLICT");
    const one = await lead();
    await deliver();
    const saved = ok(await save(rule, { steps: [{ action: "add-note", subject: "Version two" }] }), 201);
    assert.deepEqual([saved.status, saved.currentVersion, saved.name], ["ACTIVE", 2, "Follow up"]);
    await execute();
    const two = await lead();
    await settle();
    const subjects = async (record) => (await admin.query("select subject from activities where lead_id = $1", [record.id])).rows.map((row) => row.subject);
    assert.deepEqual([await subjects(one), await subjects(two)], [["Version one"], ["Version two"]]);
    assert.deepEqual([(await runOf(rule, one)).ruleVersion, (await runOf(rule, two)).ruleVersion], [1, 2]);
    await assert.rejects(
      database.run({ workspaceId: ws.id }, (tx) => tx.execute(sql`update automation_rule_versions set steps = '[]' where rule_id = ${rule.id}`)),
      (error) => error.cause?.cause?.code === "42501",
    );
    await assert.rejects(
      database.run({ workspaceId: other.id }, async (tx) => {
        assert.equal((await tx.execute(sql`select 1 from automation_runs`)).rowCount, 0);
        await tx.execute(sql`insert into automation_rules (workspace_id, name, trigger_kind, author_membership_id) values (${ws.id}, 'x', 'lead.created', ${ownerId})`);
      }),
      (error) => error.cause?.cause?.code === "42501",
    );
    await disable(rule);
    refused(await save(await get(rule)), 409, "RULE_DISABLED");
    refused(await act("activate", await get(rule)), 409, "RULE_DISABLED");
  });

  await t.test("AC-AUT-004 one event starts one run, however often it is delivered", async () => {
    const rule = await active();
    const record = await lead();
    const { rows } = await admin.query("select id from outbox_events where type = 'leads.lead-created' and payload->>'leadId' = $1", [record.id]);
    const job = { eventId: rows[0].id, handler: "automation.lead-created", workspaceId: ws.id };
    await Promise.all([consumer.consume(job), consumer.consume(job), consumer.consume(job)]);
    // Even a consumer that lost its mark adds nothing.
    await admin.query("delete from processed_events where event_id = $1", [rows[0].id]);
    await age();
    await consumer.consume(job);
    assert.equal((await runs(`?ruleId=${rule.id}`)).length, 1);
    await settle();
    // Two workers on one run at once do its steps once.
    const next = await lead();
    await deliver();
    const { id } = await runOf(rule, next);
    await Promise.all([executor.execute(ws.id, id), executor.execute(ws.id, id)]);
    assert.equal((await runOf(rule, next)).status, "SUCCEEDED");
    assert.equal((await admin.query("select 1 from notifications where subject_type = 'automation-step' and subject_id in (select id from automation_run_steps where run_id = $1)", [id])).rowCount, 1);
    await disable(rule);
  });

  await t.test("AC-AUT-005 the condition is read when the run starts; one that no longer works pauses the rule", async () => {
    const rule = await active({ condition: all(leaf("custom.region", "eq", "North")) });
    const matched = await lead({ customFields: { region: "North" } });
    const changed = await lead({ customFields: { region: "North" } });
    const never = await lead({ customFields: { region: "South" } });
    await deliver();
    ok(await send("PATCH", `${W}/leads/{leadId}`, { ids: { leadId: changed.id }, body: { expectedVersion: changed.version, customFields: { region: "South" } } }));
    await execute();
    const outcomes = [];
    for (const record of [matched, changed, never]) outcomes.push((await runOf(rule, record)).status);
    assert.deepEqual(outcomes, ["SUCCEEDED", "SKIPPED", "SKIPPED"]);

    const archived = await lead({ customFields: { region: "North" } });
    await deliver();
    ok(await send("POST", `${W}/custom-fields/{fieldId}/archive`, { ids: { fieldId: region.id }, body: { expectedVersion: region.version } }));
    await execute();
    assert.equal((await runOf(rule, archived)).status, "SKIPPED_INVALID");
    const paused = await get(rule);
    assert.deepEqual([paused.status, paused.pauseReason], ["PAUSED", "CONDITION_INVALID"]);
    for (const member of [ownerId, adaId]) assert.equal((await notices(member, "AUTOMATION_PAUSED")).length, 1);
    assert.equal((await notices(raeId, "AUTOMATION_PAUSED")).length, 0);
    const shown = (await send("GET", `${W}/me/notifications`, { as: ada })).body.data.find((item) => item.kind === "AUTOMATION_PAUSED");
    assert.deepEqual([shown.subject.title, shown.subject.href], ["Follow up", `/w/${ws.id}/settings/automation`]);
    assert.equal((await auditOf(rule.id, "automation-rule.paused"))[0].actor_type, "SYSTEM");
    refused(await act("activate", paused), 400, "RULE_INVALID", "condition.children[0].field");
    await disable(rule);
    // An archived record is no match for a rule without a condition either.
    const plain = await active();
    const gone = await lead();
    await deliver();
    await admin.query("update leads set archived_at = now() where id = $1", [gone.id]);
    await execute();
    assert.equal((await runOf(plain, gone)).status, "SKIPPED");
    await disable(plain);
  });

  await t.test("AC-AUT-006, AC-AUT-011 steps run in order through the owners as the rule, and history and audit name the run", async () => {
    const score = await field("LEAD", "stage_note");
    const rule = await active({
      name: "Web lead",
      steps: [
        { action: "add-tag", tagId: hot },
        { action: "add-tag", tagId: hot },
        { action: "set-field", field: "custom.stage_note", value: "New from web" },
        { action: "create-task", title: "Call back", dueInDays: 2, assignee: { type: "owner" }, priority: "HIGH" },
        { action: "add-note", subject: "{{rule.name}}: {{record.name}}", text: "Added on {{date}}" },
        { action: "notify", recipients: { type: "members", members: [raeId, raviId] }, message: "Please call" },
        { action: "assign-owner", membershipId: raviId },
        { action: "remove-tag", tagId: cold },
      ],
    });
    const record = await lead({ firstName: "Lena", tagIds: [cold] });
    await settle();
    const run = await runOf(rule, record);
    assert.equal(run.status, "SUCCEEDED", JSON.stringify(run));
    assert.deepEqual(run.steps.map((step) => step.status), ["SUCCEEDED", "NO_CHANGE", "SUCCEEDED", "SUCCEEDED", "SUCCEEDED", "SUCCEEDED", "SUCCEEDED", "SUCCEEDED"]);
    assert.deepEqual([run.ruleName, run.recordName, run.triggerKind, run.depth], ["Web lead", "Lena Lead", "lead.created", 0]);
    const after = await readLead(record.id);
    assert.deepEqual([after.tagIds, after.customFields.stage_note, after.ownerMembershipId], [[hot], "New from web", raviId]);
    const { rows: tasks } = await admin.query("select *, (due_at at time zone 'UTC')::text as due, ((now() at time zone 'UTC')::date + 2)::text as day from tasks where lead_id = $1", [record.id]);
    assert.deepEqual([tasks.length, tasks[0].title, tasks[0].priority, tasks[0].assignee_membership_id, tasks[0].created_by_membership_id], [1, "Call back", "HIGH", raeId, null]);
    assert.equal(tasks[0].id, run.steps[3].targetId);
    const timezone = (await admin.query("select timezone from workspaces where id = $1", [ws.id])).rows[0].timezone;
    if (timezone === "UTC") assert.equal(tasks[0].due, `${tasks[0].day} 23:59:00`);
    const timeline = ok(await send("GET", `${W}/timeline`, { query: `?targetType=lead&targetId=${record.id}` }));
    const note = timeline.find((entry) => entry.id === run.steps[4].targetId);
    assert.deepEqual([note.subject, note.loggedByRule, note.authorName], ["Web lead: Lena Lead", "Web lead", "Olga Owner"]);
    assert.match(note.description, /^Added on \d{1,2} \w{3,4} \d{4}$/);

    const audited = (await auditOf(record.id)).filter((entry) => entry.actor_type === "AUTOMATION");
    assert.ok(audited.length >= 3);
    for (const entry of audited) assert.deepEqual([entry.actor_id, entry.actor_label, entry.actor_run_id], [rule.id, "Web lead", run.id]);
    const log = ok(await send("GET", `${W}/audit`, { query: `?entityType=lead&entityId=${record.id}` }));
    assert.ok(log.some((entry) => entry.actor.type === "AUTOMATION" && entry.actor.name === "Web lead" && entry.actor.runId === run.id));
    assert.ok(log.some((entry) => entry.actor.type === "MEMBER" && entry.actor.runId === null));

    // The message reaches members who can see the record; Rae lost sight of it when the lead moved to Ravi.
    const inbox = async (as) => (await send("GET", `${W}/me/notifications`, { as })).body.data.filter((item) => item.kind === "AUTOMATION_NOTICE" && item.subject.title.startsWith("Please call"));
    const [notice] = await inbox(ravi);
    assert.deepEqual([notice.subject.title, notice.subject.href, notice.actor.kind], ["Please call · Lena Lead", `/w/${ws.id}/leads/${record.id}`, "AUTOMATION"]);
    assert.equal((await inbox(rae)).length, 0);

    // History: filters, paging and names only for records the reader can see.
    const seen = await send("GET", RUNS, { query: "?limit=1", as: manager });
    assert.equal(seen.body.data[0].recordName, null, "a Manager does not see a lead outside their teams");
    assert.ok(seen.body.nextCursor);
    const page = await send("GET", RUNS, { query: `?limit=1&cursor=${seen.body.nextCursor}`, as: manager });
    assert.notEqual(page.body.data[0].id, seen.body.data[0].id);
    refused(await send("GET", RUNS, { query: `?limit=1&status=FAILED&cursor=${seen.body.nextCursor}` }), 400, "INVALID_INPUT");
    for (const query of ["?limit=0", "?limit=101", "?status=DONE", "?ruleId=x", "?cursor=abc", "?other=1"]) refused(await send("GET", RUNS, { query, contract: false }), 400, "INVALID_INPUT");
    assert.ok((await runs("?status=SUCCEEDED")).every((one) => one.status === "SUCCEEDED"));
    refused(await send("GET", `${RUNS}/{runId}`, { ids: { runId: run.id }, as: rival, id: other.id }), 404, "NOT_FOUND");
    const listed = await get(rule);
    assert.deepEqual([listed.runsLastDay, listed.failuresLastDay], [1, 0]);
    await disable(rule);
    ok(await send("POST", `${W}/custom-fields/{fieldId}/archive`, { ids: { fieldId: score.id }, body: { expectedVersion: score.version } }));
  });

  await t.test("AC-OPS-039 a run whose job staff cancelled fails with that reason and does nothing", async () => {
    const rule = await active();
    const record = await lead();
    await deliver();
    const { id } = await runOf(rule, record);
    const cancel = () => database.run({ workspaceId: ws.id }, (tx) => app.get(Jobs).handlers.get("automation.run").cancel(tx, { workspaceId: ws.id, runId: id }));
    await cancel();
    await cancel();
    await executor.execute(ws.id, id);
    const run = await runOf(rule, record);
    assert.deepEqual([run.status, run.steps.map((step) => [step.status, step.code])], ["FAILED", [["FAILED", "RUN_CANCELLED"]]]);
    await disable(rule);
  });

  await t.test("AC-AUT-007 a failed step stops the run; a retry does only what is not done", async () => {
    const rule = await active({
      steps: [{ action: "add-note", subject: "First" }, { action: "create-task", title: "For the owner", dueInDays: 0, assignee: { type: "owner" } }, { action: "add-tag", tagId: hot }],
    });
    const record = await lead();
    await admin.query("update leads set owner_membership_id = null where id = $1", [record.id]);
    await settle();
    const failed = await runOf(rule, record);
    assert.equal(failed.status, "FAILED");
    assert.deepEqual(failed.steps.map((step) => [step.status, step.code]), [["SUCCEEDED", null], ["FAILED", "NO_OWNER"], ["NOT_RUN", null]]);
    assert.equal((await get(rule)).failuresLastDay, 1);
    const retry = (options) => send("POST", `${RUNS}/{runId}/retry`, { ids: { runId: failed.id }, ...options });
    refused(await retry({ as: manager }), 403, "FORBIDDEN");
    refused(await retry({ as: rival, id: other.id }), 404, "NOT_FOUND");
    const paused = ok(await act("pause", await get(rule)));
    refused(await act("pause", paused), 409, "RULE_NOT_ACTIVE");
    refused(await retry(), 409, "RULE_NOT_ACTIVE");
    ok(await act("activate", paused));
    await admin.query("update leads set owner_membership_id = $2 where id = $1", [record.id, raeId]);
    assert.equal(ok(await retry(), 202).status, "QUEUED");
    refused(await retry(), 409, "RUN_NOT_FAILED");
    await settle();
    const done = await runOf(rule, record);
    assert.deepEqual([done.status, done.steps.map((step) => step.status)], ["SUCCEEDED", ["SUCCEEDED", "SUCCEEDED", "SUCCEEDED"]]);
    assert.equal(done.steps[0].at, failed.steps[0].at, "the first step was not done again");
    assert.equal((await admin.query("select 1 from activities where lead_id = $1", [record.id])).rowCount, 1);
    assert.equal((await auditOf(failed.id, "automation-run.retried")).length, 1);

    // A run that keeps breaking off for reasons that are not its own ends as failed.
    const broken = await lead();
    await deliver();
    await admin.query("update automation_runs set attempts = 5 where record_id = $1", [broken.id]);
    await execute();
    const gaveUp = await runOf(rule, broken);
    assert.deepEqual([gaveUp.status, gaveUp.steps[0].code], ["FAILED", "GAVE_UP"]);

    // A run whose job was lost is queued again after a minute.
    const lost = await lead();
    await deliver();
    await redisCommand("FLUSHALL");
    await age();
    await dispatcher.recover();
    const { rows: open } = await admin.query("select id from automation_runs where record_id = $1", [lost.id]);
    assert.match((await redisCommand("KEYS", `*automation-run-${open[0].id}`)).stdout, new RegExp(open[0].id));
    await settle();
    await disable(rule);
  });

  await t.test("AC-AUT-008 a step beyond the rule's permissions fails; a rule stops with its author's role", async () => {
    const narrow = await active({ ceiling: ["leads.read"], steps: [{ action: "add-tag", tagId: hot }] });
    const record = await lead();
    await settle();
    assert.deepEqual((await runOf(narrow, record)).steps.map((step) => [step.status, step.code]), [["FAILED", "NOT_PERMITTED"]]);
    assert.deepEqual((await readLead(record.id)).tagIds, []);
    await disable(narrow);

    const members = `${W}/memberships/{membershipId}`;
    const role = async (membershipId, change) => {
      const { rows } = await admin.query("select version from workspace_memberships where id = $1", [membershipId]);
      return ok(await send("PATCH", members, { ids: { membershipId }, body: { expectedVersion: rows[0].version, ...change } }));
    };
    const rule = await active({}, { as: ada });
    const waiting = await lead();
    await deliver();
    await role(adaId, { role: "REP" });
    // The run had started its way before the role changed: it is refused and pauses the rule.
    await execute();
    const stopped = await runOf(rule, waiting);
    assert.deepEqual([stopped.status, stopped.refusalCode], ["REFUSED", "AUTHOR_INACTIVE"]);
    let current = await get(rule);
    assert.deepEqual([current.status, current.pauseReason], ["PAUSED", "AUTHOR_INACTIVE"]);
    await settle();
    const later = await lead();
    await settle();
    assert.equal((await runs(`?ruleId=${rule.id}&recordId=${later.id}`)).length, 0, "no further runs");
    refused(await act("activate", current), 409, "AUTHOR_INACTIVE");
    const taken = ok(await save(current), 201);
    assert.equal(taken.authorMembershipId, ownerId);
    assert.equal((await auditOf(rule.id, "automation-rule.author-changed")).length, 1);
    current = ok(await act("activate", taken));
    assert.equal(current.pauseReason, null);
    await disable(rule);

    // The event alone pauses the rules of a member who leaves.
    await role(adaId, { role: "ADMIN" });
    await settle();
    const leaving = await active({}, { as: ada });
    await role(adaId, { status: "DEACTIVATED" });
    await deliver();
    assert.equal((await get(leaving)).pauseReason, "AUTHOR_INACTIVE");
    await disable(leaving);
  });

  await t.test("triggers: settings, other records, and nothing for a bulk change", async () => {
    const qualified = await active({ name: "Qualified", trigger: { kind: "lead.status-changed", to: "QUALIFIED" } });
    const record = await lead();
    const contacted = ok(await send("POST", `${W}/leads/{leadId}/transition`, { ids: { leadId: record.id }, body: { expectedVersion: record.version, toStatus: "CONTACTED" } }));
    await settle();
    assert.equal((await runs(`?ruleId=${qualified.id}`)).length, 0);
    ok(await send("POST", `${W}/leads/{leadId}/transition`, { ids: { leadId: record.id }, body: { expectedVersion: contacted.version, toStatus: "QUALIFIED" } }));
    await settle();
    assert.equal((await runOf(qualified, record)).status, "SUCCEEDED");
    await disable(qualified);

    const pipeline = ok(await send("POST", `${W}/pipelines`, { body: { name: "Sales", stages: [{ name: "New", category: "OPEN", probability: 10 }, { name: "Offer", category: "OPEN", probability: 50 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] } }), 201);
    const [first, offer] = pipeline.stages;
    const DEAL = ["deals.read", "deals.update", "tasks.create", "activities.log"];
    const steps = [{ action: "add-tag", tagId: hot }];
    const moved = await active({ name: "Offer", trigger: { kind: "deal.stage-changed", pipelineId: pipeline.id, toStageId: offer.id }, ceiling: DEAL, steps });
    const deal = ok(await send("POST", `${W}/deals`, { body: { title: "Roof", amount: "10.00", pipelineId: pipeline.id, stageId: first.id }, ...idempotent() }), 201);
    await settle();
    assert.equal((await runs(`?ruleId=${moved.id}`)).length, 0);
    ok(await send("POST", `${W}/deals/{dealId}/move`, { ids: { dealId: deal.id }, body: { expectedVersion: deal.version, targetStageId: offer.id }, ...idempotent() }));
    await settle();
    assert.equal((await runOf(moved, deal)).status, "SUCCEEDED");
    assert.deepEqual((await admin.query("select tag_ids from deals where id = $1", [deal.id])).rows[0].tag_ids, [hot]);
    await disable(moved);

    const CONTACT = ["contacts.read", "contacts.update"];
    const customer = await active({ name: "Customer", trigger: { kind: "contact.created" }, ceiling: CONTACT, steps: [{ action: "set-field", field: "lifecycleStage", value: "CUSTOMER" }] });
    const contact = ok(await send("POST", `${W}/contacts`, { body: { lastName: "Person", email: `${randomUUID()}@example.com` } }), 201);
    await settle();
    assert.equal((await runOf(customer, contact)).status, "SUCCEEDED");
    assert.equal((await admin.query("select lifecycle_stage from contacts where id = $1", [contact.id])).rows[0].lifecycle_stage, "CUSTOMER");
    await disable(customer);

    const done = await active({ name: "Task done", trigger: { kind: "task.completed", record: "LEAD" } });
    for (const target of [{ type: "lead", id: record.id }, { type: "contact", id: contact.id }]) {
      const task = ok(await send("POST", `${W}/tasks`, { body: { title: "Do it", dueAt: new Date(Date.now() + 86_400_000).toISOString(), target } }), 201);
      ok(await send("POST", `${W}/tasks/{taskId}/complete`, { ids: { taskId: task.id }, body: { expectedVersion: task.version } }));
    }
    await settle();
    assert.deepEqual((await runs(`?ruleId=${done.id}`)).map((run) => run.recordId), [record.id]);
    await disable(done);

    const assigned = await active({ name: "Assigned", trigger: { kind: "lead.assigned" } });
    await admin.query(
      `insert into outbox_events (id, workspace_id, type, version, occurred_at, actor_kind, payload, available_at)
       values ($1, $2, 'leads.lead-assigned', 1, now(), 'SYSTEM', $3, now())`,
      [randomUUID(), ws.id, JSON.stringify({ leadId: record.id, fromMembershipId: null, toMembershipId: raeId, jobId: randomUUID() })],
    );
    await settle();
    assert.equal((await runs(`?ruleId=${assigned.id}`)).length, 0);
    await disable(assigned);
  });

  await t.test("AC-AUT-009, TC-AUT-007 rules that set each other off stop at depth 3", async () => {
    const back = await active({ name: "To Rae", trigger: { kind: "lead.assigned" }, condition: all(leaf("owner", "eq", raviId)), steps: [{ action: "assign-owner", membershipId: raeId }] });
    const forth = await active({ name: "To Ravi", trigger: { kind: "lead.assigned" }, condition: all(leaf("owner", "eq", raeId)), steps: [{ action: "assign-owner", membershipId: raviId }] });
    const record = await lead();
    let rounds = 0;
    // Without the cooldown, which would stop them sooner, only the depth ends the chain.
    while ((await deliver()) + (await execute()) > 0) {
      await age();
      rounds += 1;
      assert.ok(rounds < 20, "the loop does not end");
    }
    const chain = await runs(`?recordId=${record.id}&limit=100`);
    assert.ok(chain.every((run) => run.depth <= 3));
    // Both rules read the lead as it is when they run, so each may act at every depth, but never beyond the third.
    const did = chain.filter((run) => run.status === "SUCCEEDED");
    assert.deepEqual([...new Set(did.map((run) => run.depth))].sort(), [0, 1, 2]);
    const roots = did.filter((run) => run.depth === 0).map((run) => run.id);
    assert.ok(did.every((run) => (run.depth === 0 ? run.originRunId === null : roots.includes(run.originRunId))), "a chain names the run it began with");
    const limited = chain.filter((run) => run.depth === 3);
    assert.ok(limited.length > 0 && limited.every((run) => run.status === "REFUSED" && run.refusalCode === "DEPTH_LIMIT"));
    assert.ok(chain.every((run) => run.status !== "QUEUED" && (run.status !== "REFUSED" || run.refusalCode)), "every run is explained");

    // With the cooldown a rule leaves the record alone for a minute.
    const quick = await lead();
    await settle();
    const codes = (await runs(`?recordId=${quick.id}&limit=100`)).filter((run) => run.status === "REFUSED").map((run) => run.refusalCode);
    assert.ok(codes.includes("COOLDOWN"), JSON.stringify(codes));
    await disable(back);
    await disable(forth);
  });

  await t.test("AC-AUT-009 a rule over its hourly share pauses and tells the Admins; the workspace has a budget", async () => {
    const rule = await active({ name: "Busy" });
    const fill = (id, count, minutes) =>
      admin.query(
        `insert into automation_runs (workspace_id, rule_id, rule_version, trigger_kind, event_id, entity, record_id, status, created_at, finished_at)
         select $1, $2, 1, 'lead.created', gen_random_uuid(), 'LEAD', gen_random_uuid(), 'SUCCEEDED', now() - make_interval(mins => $4), now() from generate_series(1, $3::int)`,
        [ws.id, id, count, minutes],
      );
    await fill(rule.id, 299, 30);
    await fill(rule.id, 100, 61);
    const before = (await notices(ownerId, "AUTOMATION_PAUSED")).length;
    const last = await lead();
    await settle();
    assert.equal((await runOf(rule, last)).status, "SUCCEEDED", "the 300th run of the hour");
    const over = await lead();
    await settle();
    const refusedRun = await runOf(rule, over);
    assert.deepEqual([refusedRun.status, refusedRun.refusalCode, refusedRun.steps[0].status], ["REFUSED", "RATE_EXCEEDED", "NOT_RUN"]);
    const paused = await get(rule);
    assert.deepEqual([paused.status, paused.pauseReason], ["PAUSED", "RATE_EXCEEDED"]);
    assert.equal((await notices(ownerId, "AUTOMATION_PAUSED")).length, before + 1);
    await disable(rule);

    const calm = await active({ name: "Calm" });
    await fill(rule.id, 1_000, 5);
    const none = await lead();
    await settle();
    assert.equal((await runOf(calm, none)).refusalCode, "BUDGET_EXCEEDED");
    assert.equal((await get(calm)).status, "ACTIVE", "the budget is not this rule's fault");
    await disable(calm);
  });

  await t.test("AC-AUT-010 a dry run says what each step would do, and leaves nothing behind", async () => {
    const attempt = async (record, change = {}, options = {}) => send("POST", `${R}/dry-run`, { body: { ...draft(change), recordId: record.id }, ...options });
    const counted = ["leads", "tasks", "activities", "notifications", "audit_logs", "outbox_events", "automation_rules", "automation_rule_versions", "automation_runs", "automation_run_steps"];
    const state = async () => {
      const totals = [];
      for (const table of counted) totals.push((await admin.query(`select count(*)::int as n from ${table}`)).rows[0].n);
      return JSON.stringify([totals, (await admin.query("select id, version, tag_ids, owner_membership_id, updated_at from leads order by id")).rows]);
    };
    const record = await lead({ firstName: "Dora", tagIds: [cold] });
    await settle();
    const before = await state();
    const steps = [
      { action: "create-task", title: "Call back", dueInDays: 1, assignee: { type: "owner" } },
      { action: "remove-tag", tagId: hot },
      { action: "add-tag", tagId: hot },
      { action: "add-tag", tagId: hot },
      { action: "add-note", subject: "{{rule.name}}: {{record.name}}" },
      { action: "notify", recipients: { type: "members", members: [ownerId, raviId] }, message: "Look" },
      { action: "assign-owner", membershipId: raviId },
    ];
    const result = ok(await attempt(record, { steps }));
    assert.deepEqual([result.matches, result.recordName], [true, "Dora Lead"]);
    assert.deepEqual(result.steps.map((step) => step.outcome), ["WOULD_DO", "NO_CHANGE", "WOULD_DO", "NO_CHANGE", "WOULD_DO", "WOULD_DO", "WOULD_DO"]);
    assert.deepEqual(result.steps.map((step) => step.people), [["Rae Rep"], [], [], [], [], ["Olga Owner", "Ravi Rep"], ["Ravi Rep"]]);
    assert.ok(Date.parse(result.steps[0].dueAt) > Date.now());
    assert.equal(result.steps[4].subject, "Follow up: Dora Lead");
    assert.equal(await state(), before, "nothing was written");

    // A failing step stops the rest, also when the record does not match.
    const failing = ok(await attempt(record, { condition: all(leaf("status", "eq", "QUALIFIED")), ceiling: ["leads.read", "leads.update"], steps: [steps[2], steps[0], steps[4]] }));
    assert.equal(failing.matches, false);
    assert.deepEqual(failing.steps.map((step) => [step.outcome, step.code]), [["WOULD_DO", null], ["WOULD_FAIL", "NOT_PERMITTED"], ["NOT_REACHED", null]]);
    await admin.query("update leads set owner_membership_id = null where id = $1", [record.id]);
    assert.equal(ok(await attempt(record, { steps: [steps[0]] })).steps[0].code, "NO_OWNER");

    refused(await attempt(record, { steps: [] }), 400, "RULE_INVALID", "steps");
    refused(await attempt(record, { trigger: { kind: "nope" } }), 400, "RULE_INVALID", "trigger.kind");
    refused(await attempt({ id: randomUUID() }), 404, "NOT_FOUND");
    refused(await attempt({ id: "x" }), 400, "INVALID_INPUT");
    for (const as of [manager, rae]) refused(await attempt(record, {}, { as }), 403, "FORBIDDEN");
    const foreign = ok(await send("POST", `${W}/leads`, { as: rival, id: other.id, body: { lastName: "Theirs", email: "theirs@example.com" } }), 201);
    refused(await attempt(foreign), 404, "NOT_FOUND");
    refused(await attempt(record, {}, { as: rival, id: other.id }), 404, "NOT_FOUND");

    // 20 a minute for each member.
    const path = `/api/v1/workspaces/${ws.id}/automation-rules/dry-run`;
    await redisCommand("FLUSHALL");
    const answers = [];
    for (let i = 0; i < 21; i += 1) answers.push(await call("POST", `${R}/dry-run`, { path, as: owner, body: { ...draft(), recordId: record.id } }));
    assert.deepEqual(answers.map((answer) => answer.status), [...Array(20).fill(200), 429]);
    assert.ok(Number(answers[20].headers.get("retry-after")) > 0);
  });

  await t.test("BR-AUT-011 finished runs are removed after their time; the application deletes no others", async () => {
    const rule = await active();
    const [old, recent] = [await lead(), await lead()];
    await settle();
    const [oldRun, recentRun] = [await runOf(rule, old), await runOf(rule, recent)];
    await admin.query("update automation_runs set finished_at = now() - interval '91 days' where id = $1", [oldRun.id]);
    await admin.query("update automation_runs set finished_at = now() - interval '89 days' where id = $1", [recentRun.id]);
    const remove = (context) => database.run(context, async (tx) => (await tx.execute(sql`delete from automation_runs where rule_id = ${rule.id}`)).rowCount);
    assert.equal(await remove({ workspaceId: ws.id }), 0);
    const purge = app.get(Participants).find(PurgeParticipants, "automation.runs");
    assert.equal(await purge.purgeExpired(100), 1);
    assert.equal((await admin.query("select 1 from automation_run_steps where run_id = $1", [oldRun.id])).rowCount, 0);
    assert.equal((await runs(`?ruleId=${rule.id}`)).length, 1);
    await disable(rule);
  });

  await t.test("AC-AUT-017 an erasure removes rules, versions, runs and steps of its workspace only", async () => {
    const kept = ok(await create({ steps: [{ action: "notify", recipients: { type: "author" }, message: "Hello" }] }, { as: rival, id: other.id }), 201);
    await active({ trigger: { kind: "daily", record: "LEAD", time: "09:00" } });
    assert.equal((await admin.query("select 1 from automation_schedule_marks where workspace_id = $1", [ws.id])).rowCount, 1);
    const purger = app.get(Participants).find(ErasurePurgers, AUTOMATION_ERASURE);
    const db = drizzle(admin);
    let removed = 0;
    for (let round = 0; round < 1_000; round += 1) {
      const some = await purger.purge(db, ws.id, 50);
      assert.ok(some <= 50);
      if (some === 0) break;
      removed += some;
    }
    assert.ok(removed > 0);
    for (const table of ["automation_rules", "automation_rule_versions", "automation_runs", "automation_run_steps", "automation_schedule_marks"]) {
      assert.equal((await admin.query(`select 1 from ${table} where workspace_id = $1`, [ws.id])).rowCount, 0, table);
    }
    assert.equal((await admin.query("select 1 from automation_rules where id = $1", [kept.id])).rowCount, 1);
  });
});
