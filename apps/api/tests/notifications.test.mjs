import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { connectionAttention } from "../dist/integrations/events.js";
import { leadAssigned } from "../dist/leads/events.js";
import { Database, ErasurePurgers, EventConsumer, Participants, Purges } from "../dist/platform/public.js";
import { Reassignments } from "../dist/tenancy/reassignments.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  list: `${W}/me/notifications`,
  read: `${W}/me/notifications/read`,
  preferences: `${W}/me/notification-preferences`,
  leads: `${W}/leads`,
  assign: `${W}/leads/{leadId}/assign`,
  tasks: `${W}/tasks`,
  deal: `${W}/deals/{dealId}`,
  pipelines: `${W}/pipelines`,
  reassignments: `${W}/reassignments`,
};
const HANDLERS = [
  ["leads.lead-assigned", "notifications.lead-assigned"],
  ["sales.deal-assigned", "notifications.deal-assigned"],
  ["engagement.task-assigned", "notifications.task-assigned"],
  ["integrations.connection-attention", "notifications.connection-attention"],
];

// TC-NTF-001 (AC-NTF-001, 002, 006) and TC-NTF-002 (AC-NTF-003, 004, 007): fan-out from each owner's events, the self
// rule, preferences, bulk collapse, idempotency, own-only reads and marks, visibility, paging, retention and erasure.
test("TC-NTF-001, TC-NTF-002 notifications", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_notifications_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const consumer = app.get(EventConsumer);
  const database = app.get(Database);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const rae = await user("Rae Rep");
  const ravi = await user("Ravi Rep");
  const leaver = await user("Lea Leaver");
  const outsider = await user("Otis Out");
  const ws = await workspace("Notify Co", [
    { user: owner, role: "OWNER" },
    { user: adminUser, role: "ADMIN" },
    { user: rae, role: "REP" },
    { user: ravi, role: "REP" },
    { user: leaver, role: "REP" },
  ]);
  const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }, { user: rae, role: "REP" }]);
  const [ownerId, adminId, raeId, raviId, leaverId] = ws.memberships;

  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
  const list = (as, query = "", workspaceId = ws.id) => call("GET", T.list, { path: `${path(T.list, { workspaceId })}${query}`, as });
  const mark = (as, body, workspaceId = ws.id) => call("POST", T.read, { path: path(T.read, { workspaceId }), as, body });
  const setPreferences = (as, preferences) => call("PUT", T.preferences, { path: path(T.preferences), as, body: { preferences } });
  const rows = (membershipId, kind) =>
    admin.query("select * from notifications where recipient_membership_id = $1 and ($2::text is null or kind = $2) order by created_at", [membershipId, kind ?? null]).then((r) => r.rows);
  /** Runs the worker's consumer for every notification handler over the events it has not processed. */
  const drain = async () => {
    for (const [type, handler] of HANDLERS) {
      const { rows: pending } = await admin.query(
        `select o.id, o.workspace_id from outbox_events o where o.type = $1
           and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2) order by o.occurred_at`,
        [type, handler],
      );
      for (const row of pending) await consumer.consume({ eventId: row.id, handler, workspaceId: row.workspace_id });
    }
  };
  const createLead = async (as, ownerMembershipId, firstName = "Lena") => {
    const res = await call("POST", T.leads, { path: path(T.leads), as, body: { firstName, lastName: "Lead", email: `${randomUUID().slice(0, 8)}@example.com`, ownerMembershipId } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };

  let raeLead;

  await t.test("AC-NTF-001: a lead, deal or task given by someone else notifies its new owner once; the actor gets none", async () => {
    raeLead = await createLead(owner, raeId, "Rita");
    await createLead(owner, ownerId, "Selfie");
    await drain();
    const [lead] = await rows(raeId, "LEAD_ASSIGNED");
    assert.equal(lead.subject_id, raeLead.id);
    assert.equal(lead.actor_kind, "MEMBER");
    assert.equal(lead.actor_id, ownerId);
    assert.equal((await rows(ownerId)).length, 0, "the actor is not told about their own change");

    const page = await list(rae);
    assert.equal(page.status, 200);
    assert.equal(page.body.unreadCount, 1);
    assert.deepEqual(page.body.data[0].subject, { type: "lead", id: raeLead.id, title: "Rita Lead", href: `/w/${ws.id}/leads/${raeLead.id}` });
    assert.deepEqual(page.body.data[0].actor, { kind: "MEMBER", name: "Olga Owner" });
    assert.equal(page.body.data[0].kind, "LEAD_ASSIGNED");
    assert.equal(page.body.data[0].itemCount, 1);
    assert.equal(page.body.data[0].readAt, null);

    const raviLead = await createLead(owner, ownerId, "Moved");
    const assigned = await call("POST", T.assign, { path: path(T.assign, { leadId: raviLead.id }), as: owner, body: { expectedVersion: raviLead.version, ownerMembershipId: raviId } });
    assert.equal(assigned.status, 200, JSON.stringify(assigned.body));
    const task = await call("POST", T.tasks, {
      path: path(T.tasks),
      as: owner,
      body: { title: "Call Rita", dueAt: new Date(Date.now() + 86_400_000).toISOString(), assigneeMembershipId: raeId, target: { type: "lead", id: raeLead.id } },
    });
    assert.equal(task.status, 201, JSON.stringify(task.body));
    const pipeline = await call("POST", T.pipelines, {
      path: path(T.pipelines),
      as: owner,
      body: { name: "Sales", stages: [{ name: "New", category: "OPEN", probability: 25 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] },
    });
    assert.equal(pipeline.status, 201);
    const { rows: [deal] } = await admin.query(
      "insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order) values ($1, $2, $3, 'Big deal', 100, $4, 1024) returning id",
      [ws.id, pipeline.body.data.id, pipeline.body.data.stages[0].id, ownerId],
    );
    const moved = await call("PATCH", T.deal, { path: path(T.deal, { dealId: deal.id }), as: owner, body: { expectedVersion: 1, ownerMembershipId: raeId } });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    await drain();

    assert.equal((await rows(raviId, "LEAD_ASSIGNED")).length, 1);
    const [taskRow] = await rows(raeId, "TASK_ASSIGNED");
    assert.equal(taskRow.subject_id, task.body.data.id);
    const [dealRow] = await rows(raeId, "DEAL_ASSIGNED");
    assert.equal(dealRow.subject_id, deal.id);
    const after = await list(rae);
    // Newest first, in the order the worker handled them.
    assert.deepEqual(after.body.data.map((item) => item.kind), ["TASK_ASSIGNED", "DEAL_ASSIGNED", "LEAD_ASSIGNED"]);
    assert.deepEqual(after.body.data[1].subject, { type: "deal", id: deal.id, title: "Big deal", href: `/w/${ws.id}/deals/${deal.id}` });
    assert.deepEqual(after.body.data[0].subject, { type: "task", id: task.body.data.id, title: "Call Rita", href: `/w/${ws.id}/tasks` });
    assert.equal(after.body.unreadCount, 3);
    assert.equal((await rows(ownerId)).length, 0);
  });

  await t.test("AC-NTF-002: a redelivered event adds nothing; a reassignment of 12 leads is one row counting 12", async () => {
    const { rows: [event] } = await admin.query("select id, workspace_id from outbox_events where type = 'leads.lead-assigned' and payload->>'leadId' = $1", [raeLead.id]);
    await consumer.consume({ eventId: event.id, handler: "notifications.lead-assigned", workspaceId: event.workspace_id });
    // Even with the processed marker gone, the row's event key keeps it to one.
    await admin.query("delete from processed_events where event_id = $1 and handler = 'notifications.lead-assigned'", [event.id]);
    await consumer.consume({ eventId: event.id, handler: "notifications.lead-assigned", workspaceId: event.workspace_id });
    assert.equal((await rows(raeId, "LEAD_ASSIGNED")).length, 1);

    await admin.query(
      "insert into leads (workspace_id, first_name, last_name, owner_membership_id) select $1, 'Bulk', lpad(n::text, 2, '0'), $2 from generate_series(1, 12) n",
      [ws.id, leaverId],
    );
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [leaverId]);
    const job = await call("POST", T.reassignments, {
      path: path(T.reassignments),
      as: adminUser,
      body: { sourceMembershipId: leaverId, targetMembershipId: raviId, entities: ["LEAD"], openOnly: true },
    });
    assert.equal(job.status, 202, JSON.stringify(job.body));
    await app.get(Reassignments).run({ workspaceId: ws.id, jobId: job.body.data.id });
    await drain();
    const bulk = (await rows(raviId, "LEAD_ASSIGNED")).filter((row) => row.job_id === job.body.data.id);
    assert.equal(bulk.length, 1);
    assert.equal(bulk[0].item_count, 12);
    assert.equal(bulk[0].actor_id, adminId);
    const page = await list(ravi);
    const item = page.body.data.find((entry) => entry.itemCount === 12);
    assert.ok(item, "the counted row is listed");
    assert.equal(item.subject.type, "lead");
  });

  await t.test("AC-NTF-006: a kind turned off creates nothing; a mandatory kind can't be turned off", async () => {
    const before = await call("GET", T.preferences, { path: path(T.preferences), as: rae });
    assert.equal(before.status, 200);
    // The closed list (BR-NTF-001), with the kinds Conversations adds.
    assert.deepEqual(
      before.body.data.map((item) => item.kind),
      ["LEAD_ASSIGNED", "DEAL_ASSIGNED", "TASK_ASSIGNED", "IMPORT_FINISHED", "EXPORT_READY", "INTEGRATION_ATTENTION", "CONVERSATION_ASSIGNED", "CONVERSATION_REPLY", "AUTOMATION_NOTICE", "AUTOMATION_PAUSED", "QUOTE_STATUS_CHANGED", "MEETING_REMINDER", "SLA_WARNING", "SLA_BREACHED"],
    );
    assert.ok(before.body.data.every((item) => item.enabled));
    assert.deepEqual(before.body.data.filter((item) => item.mandatory).map((item) => item.kind), ["INTEGRATION_ATTENTION", "AUTOMATION_PAUSED"]);

    const off = await setPreferences(rae, [{ kind: "LEAD_ASSIGNED", enabled: false }]);
    assert.equal(off.status, 200);
    assert.equal(off.body.data.find((item) => item.kind === "LEAD_ASSIGNED").enabled, false);
    assert.equal(off.body.data.find((item) => item.kind === "TASK_ASSIGNED").enabled, true, "kinds left out keep their setting");
    await createLead(owner, raeId, "Muted");
    await drain();
    assert.equal((await rows(raeId, "LEAD_ASSIGNED")).length, 1, "no new lead notification while the kind is off");

    const locked = await setPreferences(rae, [{ kind: "INTEGRATION_ATTENTION", enabled: false }]);
    assert.equal(locked.status, 400);
    assert.equal(locked.body.error.code, "KIND_MANDATORY");
    assert.equal((await setPreferences(rae, [{ kind: "INTEGRATION_ATTENTION", enabled: true }])).status, 200, "keeping it on is allowed");
    for (const body of [
      { preferences: [] },
      { preferences: [{ kind: "LEAD_ASSIGNED", enabled: true }, { kind: "LEAD_ASSIGNED", enabled: false }] },
      { preferences: [{ kind: "NOPE", enabled: true }] },
      { preferences: [{ kind: "LEAD_ASSIGNED", enabled: "no" }] },
      { preferences: [{ kind: "LEAD_ASSIGNED", enabled: true, extra: 1 }] },
      { preferences: [{ kind: "LEAD_ASSIGNED", enabled: true }], extra: 1 },
      {},
    ]) {
      const res = await call("PUT", T.preferences, { path: path(T.preferences), as: rae, body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, "INVALID_INPUT");
    }
    // Settings belong to the membership: the same user's other workspace is untouched.
    const other = await call("GET", T.preferences, { path: path(T.preferences, { workspaceId: elsewhere.id }), as: rae });
    assert.ok(other.body.data.every((item) => item.enabled));
    assert.equal((await setPreferences(rae, [{ kind: "LEAD_ASSIGNED", enabled: true }])).status, 200);

    // Mandatory: every member who can manage integrations hears, the self rule aside; a connection they can't see is hidden.
    await database.run({ workspaceId: ws.id }, (tx) => connectionAttention(tx, { connectionId: randomUUID(), status: "ERROR" }));
    await drain();
    assert.equal((await rows(ownerId, "INTEGRATION_ATTENTION")).length, 1);
    assert.equal((await rows(adminId, "INTEGRATION_ATTENTION")).length, 1);
    assert.equal((await rows(raeId, "INTEGRATION_ATTENTION")).length, 0, "reps can't manage integrations");
    const ownerPage = await list(owner);
    assert.equal(ownerPage.body.data.length, 0, "a connection that no longer exists is left out");
    assert.equal(ownerPage.body.unreadCount, 0);
  });

  await t.test("AC-NTF-003: another member's or workspace's notification is neither returned nor changed", async () => {
    const raeIds = (await rows(raeId)).map((row) => row.id);
    const raviPage = await list(ravi);
    assert.ok(raviPage.body.data.every((item) => !raeIds.includes(item.id)));
    const raviUnread = raviPage.body.unreadCount;
    const foreign = await mark(ravi, { ids: raeIds });
    assert.equal(foreign.status, 200);
    assert.equal(foreign.body.data.unreadCount, raviUnread);
    assert.ok((await rows(raeId)).every((row) => row.read_at === null), "Rae's rows stay unread");
    assert.equal((await mark(outsider, { ids: raeIds }, elsewhere.id)).body.data.unreadCount, 0);
    assert.ok((await rows(raeId)).every((row) => row.read_at === null));
    // Rae's other membership sees none of this workspace's rows.
    assert.equal((await list(rae, "", elsewhere.id)).body.data.length, 0);
    for (const [method, template, body] of [["GET", T.list], ["POST", T.read, { all: true }], ["GET", T.preferences], ["PUT", T.preferences, { preferences: [{ kind: "LEAD_ASSIGNED", enabled: false }] }]]) {
      const res = await call(method, template, { path: path(template), as: outsider, body });
      assert.equal(res.status, 404, `${method} ${template}`);
    }
    const anonymous = await call("GET", T.list, { path: path(T.list), as: null });
    assert.equal(anonymous.status, 401);

    // RLS: with Ravi's user in the context, the table shows only Ravi's rows, whatever the query asks.
    await appRole.query("begin");
    let visible;
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true), set_config('app.user_id', $2, true)", [ws.id, ravi.id]);
      const res = await appRole.query("select distinct recipient_membership_id from notifications");
      const changed = await appRole.query("update notifications set read_at = now() where recipient_membership_id = $1", [raeId]);
      visible = { recipients: res.rows.map((row) => row.recipient_membership_id), changed: changed.rowCount };
    } finally {
      await appRole.query("rollback");
    }
    assert.deepEqual(visible.recipients, [raviId]);
    assert.equal(visible.changed, 0);
  });

  await t.test("mark read: some, all, repeat and invalid input", async () => {
    const page = await list(rae);
    const first = page.body.data[0].id;
    const one = await mark(rae, { ids: [first.toUpperCase()] });
    assert.equal(one.status, 200);
    assert.equal(one.body.data.unreadCount, page.body.unreadCount - 1);
    assert.equal((await mark(rae, { ids: [first] })).body.data.unreadCount, page.body.unreadCount - 1, "repeating changes nothing");
    const unread = await list(rae, "?unreadOnly=true");
    assert.ok(unread.body.data.every((item) => item.readAt === null));
    assert.ok(!unread.body.data.some((item) => item.id === first));
    for (const body of [
      {},
      { ids: [] },
      { ids: ["nope"] },
      { ids: Array.from({ length: 101 }, () => randomUUID()) },
      { all: false },
      { all: true, ids: [first] },
      { all: true, extra: 1 },
    ]) {
      const res = await call("POST", T.read, { path: path(T.read), as: rae, body });
      assert.equal(res.status, 400, JSON.stringify(body).slice(0, 80));
    }
    const all = await mark(rae, { all: true });
    assert.equal(all.body.data.unreadCount, 0);
    assert.equal((await list(rae)).body.unreadCount, 0);
    assert.ok((await rows(raeId)).every((row) => row.read_at !== null));
    // A further record of a counted job makes its row unread again (BR-NTF-002).
    const job = randomUUID();
    for (let i = 0; i < 2; i += 1) {
      await database.run({ workspaceId: ws.id }, (tx) => leadAssigned(tx, { leadId: raeLead.id, from: null, to: raeId, jobId: job, actorMembershipId: ownerId }));
      await drain();
      if (i === 0) await mark(rae, { all: true });
    }
    const [again] = (await rows(raeId, "LEAD_ASSIGNED")).filter((row) => row.job_id === job);
    assert.equal(again.item_count, 2);
    assert.equal(again.read_at, null);
  });

  await t.test("AC-NTF-004: a lead moved out of the reader's sight, or erased, is left out and not counted", async () => {
    const before = await list(rae);
    const leadItems = before.body.data.filter((item) => item.subject.id === raeLead.id && item.kind === "LEAD_ASSIGNED");
    assert.ok(leadItems.length > 0);
    const { rows: [current] } = await admin.query("select version from leads where id = $1", [raeLead.id]);
    const moved = await call("POST", T.assign, { path: path(T.assign, { leadId: raeLead.id }), as: owner, body: { expectedVersion: current.version, ownerMembershipId: raviId } });
    assert.equal(moved.status, 200, JSON.stringify(moved.body));
    await drain();
    const after = await list(rae);
    assert.ok(!after.body.data.some((item) => item.subject.id === raeLead.id), "Rae can no longer see the lead");
    assert.equal(after.body.unreadCount, before.body.unreadCount - leadItems.filter((item) => item.readAt === null).length);

    const doomed = await createLead(owner, raeId, "Doomed");
    await drain();
    assert.ok((await list(rae)).body.data.some((item) => item.subject.id === doomed.id));
    await admin.query("delete from leads where id = $1", [doomed.id]);
    const gone = await list(rae);
    assert.ok(!gone.body.data.some((item) => item.subject.id === doomed.id));
  });

  await t.test("paging: newest first, a cursor bound to its reader, since and limits", async () => {
    await admin.query("update notifications set created_at = '2026-12-01T00:00:00Z' where recipient_membership_id = $1", [raviId]);
    for (let i = 0; i < 4; i += 1) await createLead(owner, raviId, `Page${i}`);
    await drain();
    const seen = [];
    let cursor = null;
    do {
      const res = await list(ravi, `?limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      assert.equal(res.status, 200);
      assert.ok(res.body.data.length <= 2);
      seen.push(...res.body.data);
      cursor = res.body.nextCursor;
    } while (cursor);
    const all = (await list(ravi, "?limit=50")).body.data;
    assert.deepEqual(seen.map((item) => item.id), all.map((item) => item.id), "pages neither skip nor repeat");
    assert.equal(new Set(seen.map((item) => item.id)).size, seen.length);
    const times = seen.map((item) => Date.parse(item.createdAt));
    assert.deepEqual(times, [...times].sort((a, b) => b - a));

    const recent = await list(ravi, `?since=${encodeURIComponent("2026-12-02T00:00:00Z")}`);
    assert.equal(recent.body.data.length, 4);
    const page = await list(ravi, "?limit=1");
    const stolen = await list(rae, `?cursor=${page.body.nextCursor}`);
    assert.equal(stolen.status, 400, "a cursor is bound to its reader");
    for (const query of ["?limit=0", "?limit=51", "?cursor=bad", "?since=yesterday", "?unreadOnly=yes", "?extra=1"]) {
      assert.equal((await call("GET", T.list, { path: `${path(T.list)}${query}`, as: ravi })).status, 400, query);
    }
  });

  await t.test("AC-NTF-007: rows past retention go; a workspace's erasure removes its rows and settings", async () => {
    const [keep, oldRead, oldUnread, oldUnreadKept] = (await rows(raviId)).slice(0, 4);
    await admin.query("update notifications set created_at = now() - interval '91 days', read_at = now() where id = $1", [oldRead.id]);
    await admin.query("update notifications set created_at = now() - interval '181 days', read_at = null where id = $1", [oldUnread.id]);
    await admin.query("update notifications set created_at = now() - interval '100 days', read_at = null where id = $1", [oldUnreadKept.id]);
    await app.get(Purges).run();
    const left = (await rows(raviId)).map((row) => row.id);
    assert.ok(left.includes(keep.id));
    assert.ok(left.includes(oldUnreadKept.id), "unread rows stay until their longer limit");
    assert.ok(!left.includes(oldRead.id));
    assert.ok(!left.includes(oldUnread.id));

    await setPreferences(rae, [{ kind: "DEAL_ASSIGNED", enabled: false }]);
    const before = await count("select count(*) from notifications where workspace_id <> $1", [ws.id]);
    const purger = app.get(Participants).find(ErasurePurgers, "notifications.workspace");
    const db = drizzle(admin);
    let removed;
    do {
      removed = await db.transaction((tx) => purger.purge(tx, ws.id, 3));
      assert.ok(removed <= 3);
    } while (removed > 0);
    assert.equal(await count("select count(*) from notifications where workspace_id = $1", [ws.id]), 0);
    assert.equal(await count("select count(*) from notification_preferences where workspace_id = $1", [ws.id]), 0);
    assert.equal(await count("select count(*) from notifications where workspace_id <> $1", [ws.id]), before, "other workspaces untouched");
  });
});
