import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { drizzle } from "drizzle-orm/node-postgres";
import { ErasurePurgers, OutboxRelay, Participants } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { startConsole } from "./operator-stack.mjs";
import { client, suspend } from "./stack.mjs";

const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");
const W = "/api/v1/workspaces/{workspaceId}";
const LIST = `${W}/support-access`;
const SCOPES = ["CONFIGURATION", "INTEGRATIONS", "JOBS", "BILLING"];
const SECRET = "Zanzibar-7731";
const reason = "The Meta sync stopped. I need the log to find the first failed run.";

// TC-OPS-017 and TC-OPS-003 with a real database and worker: support access from asking to erasure. Who decides, what
// two steps at one moment do, when it ends, which fields each part has, the emails, both logs and the row policies.
test("TC-OPS-017 support access with the Owner's approval", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { app, admin, appRole, count, mail, cleanup, operator, entries, user, workspace, liftLimits, redisCommand } = await startConsole(t, "folio_support_access_test", { mail: true });
  const worker = await startWorker({ relayIntervalMs: 3_600_000, reconcileIntervalMs: 3_600_000, retryBaseMs: 30 });
  cleanup.push(() => worker.close());
  const relay = worker.get(OutboxRelay);
  const crm = await client(await app.getUrl());
  const devon = await operator("Support Admin", "Devon Blake");
  const sam = await operator("Support Admin", "Sam Ortiz");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  const [ann, olga, adam, mia, rae, gone, eve] = [
    await user("Ann Owner"), await user("Olga Second"), await user("Adam Admin"), await user("Mia Manager"), await user("Rae Rep"), await user("Gus Gone"), await user("Eve Else"),
  ];
  const north = await workspace("Northwind", [
    { user: ann, role: "OWNER" }, { user: olga, role: "OWNER" }, { user: adam, role: "ADMIN" }, { user: mia, role: "MANAGER" }, { user: rae, role: "REP" }, { user: gone, role: "OWNER", status: "DEACTIVATED" },
  ]);
  const south = await workspace("Southwind", [{ user: eve, role: "OWNER" }]);

  const good = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code) => assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));
  const staff = async (who, method, rest = "", body = undefined, id = undefined) => {
    await liftLimits();
    return who.call(method, `access-requests${id ? "/{accessRequestId}" : ""}${rest}`, { path: `access-requests${id ? `/${id}` : ""}${rest}`, body });
  };
  const ask = async (who = devon, fields = {}) => good(await staff(who, "POST", "", { businessId: north.id, scopes: SCOPES, hours: 4, reason, ...fields }), 201);
  const open = (who, id, scope) => staff(who, "POST", "/views", { scope }, id);
  const read = async (id, who = devon) => good(await staff(who, "GET", "", undefined, id));
  const owners = async (who, step, id, body, ws = north) =>
    crm(step ? "POST" : "GET", `${LIST}${step ? `/{accessRequestId}/${step}` : ""}`, { path: `${LIST.replace("{workspaceId}", ws.id)}${step ? `/${id}/${step}` : ""}`, as: who, body: step === "deny" ? (body ?? {}) : undefined });
  const end = (who, id) => staff(who, "POST", "/end", undefined, id);
  const until = async (what, check) => {
    for (const stop = Date.now() + 20_000; ; ) {
      if (await check()) return;
      if (Date.now() > stop) assert.fail(`Never happened: ${what}`);
      await delay(50);
    }
  };
  const handled = (handler) => count("select count(*) from processed_events where handler = $1", [handler]);
  /** Sends what waits, and returns once every request and decision so far was dealt with. */
  const deliver = async () => {
    await relay.relayOnce();
    const due = (type) => count("select count(*) from outbox_events where type = $1", [type]);
    await until("the requests are told", async () => (await handled("operator.access-request-email")) === (await due("operator-console.access-requested")));
    await until("the decisions are told", async () => (await handled("operator.access-decided")) === (await due("operator-console.access-decided")));
  };

  await t.test("AC-OPS-093 no part shows a customer's record", async () => {
    const post = async (path, body) => good(await crm("POST", `${W}/${path}`, { path: `${W.replace("{workspaceId}", north.id)}/${path}`, as: ann, body }), 201);
    const pipeline = await post("pipelines", { name: "New business", stages: [{ name: "New", category: "OPEN", probability: 10 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] });
    const [owner] = north.memberships;
    await post("contacts", { firstName: SECRET, lastName: "Contact", email: `${SECRET.toLowerCase()}@example.test`, ownerMembershipId: owner });
    await post("companies", { name: `${SECRET} Ltd`, ownerMembershipId: owner });
    await post("leads", { firstName: SECRET, lastName: "Lead", email: `lead.${SECRET.toLowerCase()}@example.test`, ownerMembershipId: owner });
    await post("deals", { title: `${SECRET} deal`, amount: "77.31", pipelineId: pipeline.id, stageId: pipeline.stages[0].id, ownerMembershipId: owner });

    const request = await ask();
    good(await owners(ann, "approve", request.id));
    const parts = { CONFIGURATION: "configuration", INTEGRATIONS: "integrations", JOBS: "jobs", BILLING: "billing" };
    for (const scope of SCOPES) {
      const view = good(await open(devon, request.id, scope));
      assert.deepEqual(Object.keys(view).sort(), ["scope", "viewedAt", parts[scope]].sort());
      assert.equal(JSON.stringify(view).toLowerCase().includes(SECRET.toLowerCase()), false, scope);
      if (scope !== "CONFIGURATION") continue;
      assert.deepEqual(view.configuration.pipelines.map(({ name }) => name), ["New business"]);
      assert.equal(view.configuration.members.length, 6);
      assert.equal(JSON.stringify(view).includes(eve.email), false, "only this business");
    }
    good(await end(devon, request.id));
  });

  await t.test("AC-OPS-089 nothing opens before an Owner approves, and nobody else decides", async () => {
    const request = await ask(devon, { scopes: ["JOBS", "BILLING"], hours: 1 });
    assert.match(request.number, /^SA-\d+$/);
    assert.deepEqual([request.state, request.mine, request.viewCount], ["PENDING_APPROVAL", true, 0]);
    refused(await open(devon, request.id, "JOBS"), 403, "ACCESS_NOT_OPEN");
    refused(await staff(devon, "POST", "", { businessId: north.id, scopes: ["JOBS"], hours: 1, reason }), 409, "ACCESS_ALREADY_REQUESTED");
    for (const who of [adam, mia, rae]) {
      assert.equal((await owners(who)).status, 403);
      for (const step of ["approve", "deny", "end"]) assert.equal((await owners(who, step, request.id)).status, 403);
    }
    assert.equal((await owners(gone, "approve", request.id)).status, 404);
    assert.equal((await owners(undefined, "approve", request.id)).status, 401);
    assert.equal((await owners(eve, "approve", request.id)).status, 404, "an Owner of another business");
    assert.equal((await owners(eve, "approve", request.id, undefined, south)).status, 404, "through their own business");
    assert.equal((await staff(viewer, "POST", "", { businessId: north.id, scopes: ["JOBS"], hours: 1, reason })).status, 403);
    assert.equal((await staff(viewer, "POST", "/withdraw", undefined, request.id)).status, 403);
    assert.equal((await read(request.id)).state, "PENDING_APPROVAL");

    await deliver();
    for (const who of [ann, olga]) {
      const mails = (await mail.messages(who.email)).filter(({ Subject }) => Subject.includes(request.number));
      assert.equal(mails.length, 1, "each Owner once");
      for (const part of ["Devon Blake", reason, "1 hour", `/w/${north.id}/settings/support-access`]) assert.ok(mails[0].Text.includes(part), part);
      assert.equal(mails[0].Text.includes(request.id), false, "the link names no request and approves nothing");
    }
    for (const who of [adam, gone, eve]) assert.equal((await mail.messages(who.email)).filter(({ Subject }) => Subject.includes(request.number)).length, 0);

    const approved = good(await owners(ann, "approve", request.id));
    assert.deepEqual([approved.state, approved.decidedBy], ["ACTIVE", "Ann Owner"]);
    assert.ok(Math.abs(Date.parse(approved.endsAt) - Date.now() - 3_600_000) < 30_000, "the hour runs from the approval");
    refused(await owners(olga, "approve", request.id), 409, "ACCESS_NOT_PENDING");
    good(await open(devon, request.id, "JOBS"));
    refused(await open(devon, request.id, "CONFIGURATION"), 403, "SCOPE_NOT_APPROVED");
    refused(await open(sam, request.id, "JOBS"), 403, "ACCESS_NOT_YOURS");
    assert.equal((await open(viewer, request.id, "JOBS")).status, 403);
    await deliver();
    assert.equal(await count("select count(*) from operator_notifications where kind = 'ACCESS_DECISION' and operator_id = $1", [devon.id]), 2, "one for each approval so far");
    assert.equal(await count("select count(*) from operator_notifications where kind = 'ACCESS_DECISION' and operator_id = $1", [sam.id]), 0);
    good(await owners(olga, "end", request.id));
    refused(await open(devon, request.id, "JOBS"), 403, "ACCESS_NOT_OPEN");
  });

  await t.test("AC-OPS-091 the next request after the end is refused, whoever ended it or when its time is over", async () => {
    const own = await ask();
    good(await owners(ann, "approve", own.id));
    good(await open(devon, own.id, "JOBS"));
    good(await end(sam, own.id));
    refused(await open(devon, own.id, "JOBS"), 403, "ACCESS_NOT_OPEN");
    refused(await end(sam, own.id), 409, "ACCESS_NOT_ACTIVE");
    refused(await owners(ann, "end", own.id), 409, "ACCESS_NOT_ACTIVE");

    const timed = await ask();
    good(await owners(ann, "approve", timed.id));
    await admin.query("update support_access_requests set expires_at = clock_timestamp() where id = $1", [timed.id]);
    refused(await open(devon, timed.id, "JOBS"), 403, "ACCESS_NOT_OPEN");
    assert.equal((await read(timed.id)).state, "EXPIRED");

    const unanswered = await ask();
    await admin.query("update support_access_requests set expires_at = clock_timestamp() where id = $1", [unanswered.id]);
    refused(await owners(ann, "approve", unanswered.id), 409, "ACCESS_NOT_PENDING");
    const list = (await owners(ann)).body;
    assert.deepEqual(list.open, []);
    assert.deepEqual(list.data.slice(0, 2).map(({ id, state }) => [id, state]), [[unanswered.id, "EXPIRED"], [timed.id, "EXPIRED"]]);

    const denied = await ask();
    good(await owners(ann, "deny", denied.id, { note: "Not this week" }));
    assert.deepEqual([(await read(denied.id)).state, (await read(denied.id)).denialNote], ["DENIED", "Not this week"]);
    assert.equal((await owners(ann, "deny", denied.id, { note: "x".repeat(201) })).status, 400);
    refused(await open(devon, denied.id, "JOBS"), 403, "ACCESS_NOT_OPEN");
  });

  await t.test("AC-OPS-092 approve, deny and withdraw at one moment: one wins and both sides see the same", async () => {
    const won = new Set();
    for (let round = 0; round < 8; round += 1) {
      const { id } = await ask();
      await liftLimits();
      const answers = await Promise.all([
        devon.call("POST", "access-requests/{accessRequestId}/withdraw", { path: `access-requests/${id}/withdraw` }),
        owners(ann, "approve", id),
        owners(olga, round % 2 ? "deny" : "approve", id),
      ]);
      assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409, 409], JSON.stringify(answers.map(({ body }) => body)));
      const state = (await read(id)).state;
      const list = (await owners(ann)).body;
      assert.equal([...list.open, ...list.data].find((one) => one.id === id).state, state);
      assert.equal(answers.find(({ status }) => status === 200).body.data.state, state);
      assert.equal(await count("select count(*) from audit_logs where entity_id = $1", [id]), state === "REVOKED" ? 0 : 1, "one decision, or none");
      won.add(state);
      if (state === "ACTIVE") good(await end(devon, id));
    }
    // Two clicks of one operator at once ask one time.
    await liftLimits();
    const body = { businessId: north.id, scopes: ["JOBS"], hours: 1, reason };
    const twice = await Promise.all([1, 2].map(() => devon.call("POST", "access-requests", { body })));
    assert.deepEqual(twice.map(({ status }) => status).sort(), [201, 409]);
    good(await staff(devon, "POST", "/withdraw", undefined, twice.find(({ status }) => status === 201).body.data.id));
    t.diagnostic(`won: ${[...won].join(", ")}`);
  });

  await t.test("AC-OPS-094 each view is in the operator log and in the Owner's list, and a refused one only in the log", async () => {
    const request = await ask(devon, { scopes: ["CONFIGURATION", "JOBS"] });
    good(await owners(ann, "approve", request.id));
    for (const scope of ["CONFIGURATION", "JOBS", "JOBS"]) good(await open(devon, request.id, scope));
    refused(await open(devon, request.id, "BILLING"), 403, "SCOPE_NOT_APPROVED");
    const [shown] = (await owners(ann)).body.open;
    assert.deepEqual([shown.id, shown.viewCount, shown.operatorName], [request.id, 3, "Devon Blake"]);
    assert.deepEqual(shown.views.map(({ scope }) => scope).sort(), ["CONFIGURATION", "JOBS", "JOBS"]);
    assert.equal(JSON.stringify(shown).includes(devon.id), false, "not which account");
    const logged = await entries("action = 'support-access.view' and resource_id = $1", [request.id]);
    assert.deepEqual(logged.map(({ result, details }) => [result, details.scope]), [["SUCCESS", "CONFIGURATION"], ["SUCCESS", "JOBS"], ["SUCCESS", "JOBS"], ["DENIED", "BILLING"]]);

    // A suspended business can still end what it allowed.
    await suspend(admin, north.id);
    await redisCommand("FLUSHDB");
    good(await owners(ann, "end", request.id));
    await admin.query("update workspaces set suspended_at = null, suspension_category = null, suspension_note = null, suspended_by = null, reactivated_at = now() where id = $1", [north.id]);
    refused(await open(devon, request.id, "JOBS"), 403, "ACCESS_NOT_OPEN");
  });

  await t.test("the database itself keeps each side to its part", async () => {
    const request = await ask();
    const inWorkspace = async (who, workspaceId, sql, params = []) => {
      await appRole.query("begin");
      try {
        await appRole.query("select set_config('app.workspace_id', $1, true), set_config('app.user_id', $2, true)", [workspaceId, who]);
        return await appRole.query(sql, params);
      } finally {
        await appRole.query("rollback");
      }
    };
    const seen = async (who, ws) => (await inWorkspace(who.id, ws.id, "select id from support_access_requests")).rowCount;
    assert.ok((await seen(ann, north)) > 0);
    for (const who of [adam, mia, rae, gone, eve]) assert.equal(await seen(who, north), 0, who.name);
    assert.equal(await seen(ann, south), 0);
    assert.equal((await inWorkspace(rae.id, north.id, "select id from support_access_views")).rowCount, 0);
    assert.ok((await inWorkspace(ann.id, north.id, "select id from support_access_views")).rowCount > 0);
    assert.equal((await inWorkspace(rae.id, north.id, "update support_access_requests set state = 'ACTIVE' where id = $1", [request.id])).rowCount, 0);
    await assert.rejects(inWorkspace(ann.id, north.id, "select operator_id from support_access_requests"), /permission denied/);
    await assert.rejects(inWorkspace(ann.id, north.id, "insert into support_access_views (workspace_id, request_id, scope) values ($1, $2, 'JOBS')", [north.id, request.id]), /permission denied/);

    const desk = new pg.Client({ host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE, user: "folio_operator", password: process.env.OPERATOR_DB_PASSWORD });
    await desk.connect();
    try {
      await assert.rejects(desk.query("update support_access_requests set state = 'ACTIVE' where id = $1", [request.id]), /row-level security|check constraint/);
      await assert.rejects(desk.query("update support_access_requests set decided_by = $2 where id = $1", [request.id, north.memberships[0]]), /permission denied/);
      await assert.rejects(desk.query("update support_access_requests set expires_at = now() + interval '1 year' where id = $1", [request.id]), /permission denied/);
      await assert.rejects(desk.query("delete from support_access_views"), /permission denied/);
      for (const table of ["leads", "contacts", "companies", "deals", "activities"]) await assert.rejects(desk.query(`select 1 from ${table} limit 1`), /permission denied/, table);
    } finally {
      await desk.end();
    }
    good(await staff(devon, "POST", "/withdraw", undefined, request.id));
  });

  await t.test("erasure removes the requests with what was opened, and no other business's", async () => {
    const other = good(await staff(devon, "POST", "", { businessId: south.id, scopes: ["JOBS"], hours: 1, reason }), 201);
    good(await owners(eve, "approve", other.id, undefined, south));
    good(await open(devon, other.id, "JOBS"));
    const purger = app.get(Participants).find(ErasurePurgers, "operator-console.support-requests");
    for (let round = 0; round < 100; round += 1) if ((await drizzle(admin).transaction((tx) => purger.purge(tx, north.id, 5))) === 0) break;
    for (const table of ["support_access_requests", "support_access_views"]) {
      assert.equal(await count(`select count(*) from ${table} where workspace_id = $1`, [north.id]), 0, table);
      assert.equal(await count(`select count(*) from ${table} where workspace_id = $1`, [south.id]), 1, table);
    }
    assert.equal((await staff(devon, "GET", "", undefined, randomUUID())).status, 404);
  });
});
