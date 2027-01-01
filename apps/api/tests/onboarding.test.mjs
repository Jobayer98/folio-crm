import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createApp } from "../dist/app.js";
import { onboardingTitle } from "../dist/engagement/onboarding.js";
import { Database, EventConsumer, outbox } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  pipelines: `${W}/pipelines`, deals: `${W}/deals`, move: `${W}/deals/{dealId}/move`, reopenDeal: `${W}/deals/{dealId}/reopen`,
  tasks: `${W}/tasks`, task: `${W}/tasks/{taskId}`, complete: `${W}/tasks/{taskId}/complete`, reminders: `${W}/tasks/{taskId}/reminders`,
};
const stages = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
async function until(what, check, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) assert.fail(`Never happened: ${what}`);
    await delay(50);
  }
}

test("an onboarding title keeps to 200 characters and never cuts one in half", () => {
  assert.equal(onboardingTitle("Bakery refit"), "Onboard: Bakery refit");
  assert.equal(onboardingTitle("x".repeat(200)), `Onboard: ${"x".repeat(191)}`);
  assert.equal(Array.from(onboardingTitle("🍀".repeat(200))).length, 200);
  assert.ok(onboardingTitle("🍀".repeat(200)).endsWith("🍀"));
  assert.equal(onboardingTitle(`${"x".repeat(190)} y`), `Onboard: ${"x".repeat(190)}`, "no space left at the end");
});

// TC-ENG-006, through the API, the outbox, the worker and the replay command.
test("TC-ENG-006 the onboarding task of a won deal", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { admin, user, workspace, count, cleanup, exec } = await startStack(t, "folio_onboarding_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const options = { relayIntervalMs: 50, retryBaseMs: 30 };
  let worker = await startWorker(options);
  cleanup.push(() => worker?.close());

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const gone = await user("Gus Gone");
  const ws = await workspace("Onboarding Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }, { user: gone, role: "REP" },
  ]);
  const [, , managerId, repId, goneId] = ws.memberships;
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [id, isManager] of [[managerId, true], [repId, false], [goneId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, id, isManager]);
  }
  const at = (tpl, ids = {}) => tpl.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: ws.id, ...ids })[key]);
  const ok = async (pending, status = 200) => {
    const res = await pending;
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const pipeline = await ok(call("POST", T.pipelines, { path: at(T.pipelines), as: owner, body: { name: "Sales", stages } }), 201);
  const stage = (name) => pipeline.stages.find((s) => s.name === name).id;
  const deal = (title, ownerMembershipId = repId) =>
    ok(call("POST", T.deals, { path: at(T.deals), as: owner, body: { title, amount: "100", pipelineId: pipeline.id, stageId: stage("New"), ownerMembershipId } }), 201);
  const win = (d) => ok(call("POST", T.move, { path: at(T.move, { dealId: d.id }), as: owner, body: { expectedVersion: d.version, targetStageId: stage("Won") } }));
  const reopen = (d) => ok(call("POST", T.reopenDeal, { path: at(T.reopenDeal, { dealId: d.id }), as: owner, body: { expectedVersion: d.version, targetStageId: stage("New") } }));
  const taskOf = async (dealId) => (await admin.query("select * from tasks where source_deal_id = $1", [dealId])).rows;
  const eventsOf = async (dealId) => (await admin.query("select id from outbox_events where type = 'sales.deal-won' and payload->>'dealId' = $1 order by occurred_at", [dealId])).rows.map((r) => r.id);
  const handled = (dealId) => until("every event of the deal is handled", async () => {
    const ids = await eventsOf(dealId);
    return ids.length > 0 && (await count("select count(*) from processed_events where event_id = any($1) and handler = 'engagement.onboarding-task'", [ids])) === ids.length;
  });
  const list = (as, query) => call("GET", T.tasks, { path: `${at(T.tasks)}?${query}`, as });
  const get = (as, taskId) => call("GET", T.task, { path: at(T.task, { taskId }), as });

  await t.test("AC-ENG-032: one task for the deal's active owner, due seven days after the close, audited as the system", async () => {
    const d = await deal("Bakery refit");
    await win(d);
    await handled(d.id);
    const { rows: [close] } = await admin.query("select changed_at from deal_history where deal_id = $1 and kind = 'WON'", [d.id]);
    const [task, ...more] = await taskOf(d.id);
    assert.equal(more.length, 0);
    assert.deepEqual(
      [task.title, task.deal_id, task.priority, task.status, task.assignee_membership_id, task.created_by_membership_id, task.source, task.description],
      ["Onboard: Bakery refit", d.id, "NORMAL", "PENDING", repId, null, "ONBOARDING", null],
    );
    assert.equal(task.due_at.getTime() - close.changed_at.getTime(), 7 * 86_400_000);
    const { rows: [entry] } = await admin.query("select * from audit_logs where entity_id = $1", [task.id]);
    assert.deepEqual([entry.action, entry.actor_type, entry.changes.source], ["task.created", "SYSTEM", "ONBOARDING"]);
    const { rows: [wonEntry] } = await admin.query("select request_id from audit_logs where entity_id = $1 and action = 'deal.won'", [d.id]);
    assert.equal(entry.request_id, wonEntry.request_id, "traceable to the request that closed the deal");
    const mine = await ok(list(rep, "assignee=me"));
    assert.deepEqual(mine.map((x) => [x.id, x.assigneeName, x.createdByName]), [[task.id, "Rae Rep", null]]);
  });

  await t.test("AC-ENG-033: the event twice, and the deal won, reopened and won again, still one task", async () => {
    const d = await deal("Won twice");
    const won = await win(d);
    await handled(d.id);
    const [task] = await taskOf(d.id);
    // The member finishes it; winning again does not bring it back.
    await ok(call("POST", T.complete, { path: at(T.complete, { taskId: task.id }), as: rep, body: { expectedVersion: 1 } }));
    const [eventId] = await eventsOf(d.id);
    await worker.get(EventConsumer).consume({ eventId, handler: "engagement.onboarding-task", workspaceId: ws.id });
    await win(await reopen(won));
    assert.equal((await eventsOf(d.id)).length, 2);
    await handled(d.id);
    const rows = await taskOf(d.id);
    assert.deepEqual(rows.map((r) => [r.id, r.status]), [[task.id, "COMPLETED"]]);
    assert.equal(await count("select count(*) from audit_logs where entity_id = $1 and action = 'task.created'", [task.id]), 1);
  });

  await t.test("the same deal's two events handled at the same moment make one task", async () => {
    const d = await deal("Race");
    await worker.close();
    await win(await reopen(await win(d)));
    const ids = await eventsOf(d.id);
    worker = await startWorker({ relayIntervalMs: 3_600_000, retryBaseMs: 30 });
    await handled(d.id); // The first relay round runs at once and queues both.
    assert.equal(ids.length, 2);
    assert.equal((await taskOf(d.id)).length, 1);
    await worker.close();
    worker = await startWorker(options);
  });

  await t.test("AC-ENG-034: without an active owner the task waits unassigned, for Owner and Admin only", async () => {
    const ownerless = await deal("Nobody's deal");
    await admin.query("update deals set owner_membership_id = null where id = $1", [ownerless.id]);
    const left = await deal("Gus's deal", goneId);
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [goneId]);
    for (const d of [ownerless, left]) {
      await win(d);
      await handled(d.id);
      assert.equal((await taskOf(d.id))[0].assignee_membership_id, null);
    }
    for (const as of [owner, adminUser]) {
      const rows = await ok(list(as, "unassigned=true&status=PENDING"));
      assert.deepEqual(rows.map((r) => [r.title, r.assigneeMembershipId, r.assigneeName]).sort(), [["Onboard: Gus's deal", null, null], ["Onboard: Nobody's deal", null, null]]);
    }
    const [task] = await taskOf(left.id);
    for (const as of [manager, rep]) {
      const refused = await list(as, "unassigned=true");
      assert.equal(refused.status, 400);
      assert.ok(refused.body.error.details.unassigned);
      assert.equal((await get(as, task.id)).status, 404);
      const edit = await call("PATCH", T.task, { path: at(T.task, { taskId: task.id }), as, body: { expectedVersion: 1, title: "Mine now" } });
      assert.equal(edit.status, 404);
    }
    // A Manager who sees the deal sees its other tasks, not this one.
    assert.deepEqual(await ok(list(manager, `targetType=deal&targetId=${left.id}`)), []);
    assert.equal((await ok(list(owner, `targetType=deal&targetId=${left.id}`))).length, 1);
    assert.deepEqual((await ok(list(owner, "assignee=me"))), []);
    for (const query of ["unassigned=true&assignee=me", "unassigned=false", "unassigned=1", "unassigned="]) assert.equal((await list(owner, query)).status, 400, query);

    // No reminder before somebody has it: there is nobody to email.
    const reminder = (expectedVersion) => call("POST", T.reminders, {
      path: at(T.reminders, { taskId: task.id }), as: owner, body: { expectedVersion, remindAt: new Date(Date.now() + 3_600_000).toISOString() },
    });
    const early = await reminder(1);
    assert.equal(early.status, 400);
    assert.match(early.body.error.details.remindAt, /Assign this task first/);
    // It can be edited while it waits, and cannot be given to someone who may not have it.
    const renamed = await ok(call("PATCH", T.task, { path: at(T.task, { taskId: task.id }), as: owner, body: { expectedVersion: 1, title: "Welcome Gus's customer" } }));
    assert.equal(renamed.assigneeMembershipId, null);
    const assign = (to, expectedVersion) => call("PATCH", T.task, { path: at(T.task, { taskId: task.id }), as: adminUser, body: { expectedVersion, assigneeMembershipId: to } });
    for (const to of [goneId, repId]) assert.equal((await assign(to, 2)).body.error.code, "ASSIGNEE_NOT_ALLOWED", "inactive, or cannot see the deal");
    assert.equal((await assign(null, 2)).status, 400);
    const assigned = await ok(assign(managerId, 2));
    assert.equal(assigned.assigneeName, "Max Manager");
    const { rows: [entry] } = await admin.query("select changes from audit_logs where entity_id = $1 and action = 'task.reassigned'", [task.id]);
    assert.deepEqual(entry.changes, { assigneeMembershipId: { old: null, new: managerId } });
    assert.deepEqual((await ok(list(manager, "assignee=me"))).map((x) => x.id), [task.id]);
    await ok(reminder(3), 201);
    assert.deepEqual((await ok(list(owner, "unassigned=true"))).map((r) => r.title), ["Onboard: Nobody's deal"]);
  });

  await t.test("the database keeps an assignee on every other task, and one onboarding task for each deal", async () => {
    const d = await deal("Constraints");
    const insert = (source, sourceDeal, assignee) => admin.query(
      "insert into tasks (workspace_id, title, due_at, deal_id, source, source_deal_id, assignee_membership_id) values ($1, 'x', now(), $2, $3, $4, $5)",
      [ws.id, d.id, source, sourceDeal, assignee],
    );
    await assert.rejects(insert("MANUAL", null, null), { constraint: "tasks_assignee_set" });
    await assert.rejects(insert("MANUAL", d.id, repId), { constraint: "tasks_source_deal_set" });
    await assert.rejects(insert("ONBOARDING", null, repId), { constraint: "tasks_source_deal_set" });
    await assert.rejects(insert("IMPORT", null, repId), { constraint: "tasks_source" });
    await insert("ONBOARDING", d.id, null);
    await assert.rejects(insert("ONBOARDING", d.id, repId), { constraint: "tasks_source_deal" });
  });

  await t.test("AC-ENG-035: a deal won while the worker is stopped gets its task after the restart", async () => {
    await worker.close();
    worker = undefined;
    const d = await deal("While away");
    await win(d);
    await delay(300);
    assert.deepEqual(await taskOf(d.id), []);
    worker = await startWorker(options);
    await handled(d.id);
    assert.equal((await taskOf(d.id)).length, 1);
  });

  await t.test("an event that names no close is recorded as failed; the command lists it and replays it", async () => {
    const other = await workspace("Elsewhere", [{ user: owner, role: "OWNER" }]);
    const d = await deal("Not won");
    const add = (workspaceId, payload) => worker.get(Database).run({ workspaceId }, (tx) =>
      outbox.add(tx, { type: "sales.deal-won", version: 1, payload, actorMembershipId: null }));
    // Another workspace's deal, a deal that was never won, and a broken payload.
    const bad = [
      [other.id, await add(other.id, { dealId: d.id, stageHistorySequence: 1 })],
      [ws.id, await add(ws.id, { dealId: d.id, stageHistorySequence: 2 })],
      [ws.id, await add(ws.id, { dealId: 7 })],
      [ws.id, await add(ws.id, { dealId: randomUUID(), stageHistorySequence: 1 })],
    ];
    for (const [, id] of bad) {
      const row = await until("a failure row", async () => (await admin.query("select * from event_handler_failures where event_id = $1", [id])).rows[0]);
      assert.deepEqual([row.attempts, row.last_error_code], [5, "INVALID_EVENT"]);
    }
    assert.deepEqual(await taskOf(d.id), []);

    const command = async (...args) => {
      try {
        const { stdout } = await exec(process.execPath, ["apps/api/dist/operations/events-command.js", ...args], { cwd: root, env: process.env });
        return { code: 0, out: stdout };
      } catch (error) {
        return { code: error.code, out: `${error.stdout}${error.stderr}` };
      }
    };
    const listed = await command("list");
    assert.equal(listed.code, 0);
    for (const [workspaceId, id] of bad) assert.ok(listed.out.includes(`${id}  engagement.onboarding-task  ${workspaceId}  5 attempts  INVALID_EVENT`), listed.out);
    // The close that is not there fails for the webhooks too, which tell of the same deal.
    assert.match(listed.out, /integrations\.webhook-deal-won/);
    assert.match(listed.out, /5 failed events\./);
    for (const args of [[], ["replay"], ["replay", "not-an-id", "x"], ["replay", bad[0][1]], ["list", "extra"], ["drop", "everything"]]) {
      assert.equal((await command(...args)).code, 2, args.join(" "));
    }
    const missing = await command("replay", randomUUID(), "engagement.onboarding-task");
    assert.deepEqual([missing.code, /nothing was changed/.test(missing.out)], [1, true]);

    // The cause is repaired (the missing close is there now), then the operator replays.
    const [, fixable] = bad[1];
    await admin.query(
      `insert into deal_history (workspace_id, deal_id, sequence, kind, pipeline_id, from_stage_id, to_stage_id, to_category, to_probability, amount, closing_amount)
       select workspace_id, deal_id, 2, 'WON', pipeline_id, to_stage_id, $2, 'WON', 100, amount, amount from deal_history where deal_id = $1`,
      [d.id, stage("Won")],
    );
    const replayed = await command("replay", fixable, "engagement.onboarding-task");
    assert.deepEqual([replayed.code, /^Queued/m.test(replayed.out)], [0, true], replayed.out);
    await until("the task", async () => (await taskOf(d.id)).length === 1);
    assert.equal(await count("select count(*) from audit_logs where action = 'event.replayed' and entity_id = $1 and workspace_id = $2", [fixable, ws.id]), 1);
    assert.equal(await count("select count(*) from event_handler_failures"), 4);
  });
});
