import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { sql } from "drizzle-orm";
import { createApp } from "../dist/app.js";
import { append } from "../dist/audit/append.js";
import { Database } from "../dist/platform/database.js";
import { Workspaces } from "../dist/tenancy/workspaces.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const list = "/api/v1/workspaces/{workspaceId}/memberships";
const one = "/api/v1/workspaces/{workspaceId}/memberships/{membershipId}";
const settings = "/api/v1/workspaces/{workspaceId}";

test("Members, role changes, audit and request IDs against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_members_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const member = (ws, id) => ({ path: `/api/v1/workspaces/${ws}/memberships/${id}` });
  const members = (ws, query = "") => ({ path: `/api/v1/workspaces/${ws}/memberships${query}` });
  const audit = (workspaceId, action) =>
    admin.query("select * from audit_logs where workspace_id = $1 and action = $2 order by occurred_at", [workspaceId, action]);

  // TC-TEN-008 AC-TEN-014, AC-TEN-015: paging, stable order, limits and email visibility.
  await t.test("TC-TEN-008 lists members in stable pages and shows emails only to Owner and Admin", async () => {
    const owner = await user("Olivia Owner");
    const rep = await user("Ravi Rep");
    const others = [];
    for (let i = 0; i < 58; i += 1) others.push({ user: await user(`Member ${i}`), role: "REP" });
    const ws = await workspace("Sixty", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }, ...others]);
    const seen = [];
    let cursor = "";
    let pages = 0;
    do {
      const res = await call("GET", list, { ...members(ws.id, `?limit=25${cursor ? `&cursor=${cursor}` : ""}`), as: owner });
      assert.equal(res.status, 200);
      assert.ok(res.body.data.every((m) => typeof m.email === "string" && m.email.endsWith("@example.test")));
      seen.push(...res.body.data.map((m) => m.membershipId));
      cursor = res.body.nextCursor ?? "";
      pages += 1;
    } while (cursor);
    assert.equal(pages, 3);
    assert.equal(seen.length, 60);
    assert.equal(new Set(seen).size, 60);
    assert.deepEqual(seen, ws.memberships, "joining order, every member once");
    const asRep = await call("GET", list, { ...members(ws.id), as: rep });
    assert.equal(asRep.status, 200);
    assert.equal(asRep.body.data.length, 25);
    assert.ok(asRep.body.data.every((m) => !("email" in m) && typeof m.name === "string"));
    for (const query of ["?limit=101", "?limit=0", "?limit=abc", "?status=GONE", "?cursor=not-a-cursor", "?sort=name"]) {
      assert.equal((await call("GET", list, { ...members(ws.id, query), as: owner })).status, 400, query);
    }
    // A cursor from one filter or workspace is refused elsewhere.
    const first = await call("GET", list, { ...members(ws.id, "?limit=1"), as: owner });
    const other = await workspace("Other", [{ user: owner, role: "OWNER" }]);
    assert.equal((await call("GET", list, { ...members(other.id, `?cursor=${first.body.nextCursor}`), as: owner })).status, 400);
    assert.equal((await call("GET", list, { ...members(ws.id, `?status=ACTIVE&cursor=${first.body.nextCursor}`), as: owner })).status, 400);
    const active = await call("GET", list, { ...members(ws.id, "?status=DEACTIVATED"), as: owner });
    assert.deepEqual(active.body, { data: [], nextCursor: null });
  });

  // TC-TEN-001 AC-TEN-019, AC-TEN-026, AC-TEN-027 and TC-TEN-005 AC-TEN-025: who may change whom.
  await t.test("TC-TEN-001 TC-TEN-005 role changes follow BR-TEN-004 and the Admin-on-Admin rule", async () => {
    const owner = await user("Owner A");
    const adminUser = await user("Admin A");
    const admin2 = await user("Admin B");
    const manager = await user("Manager A");
    const rep = await user("Rep A");
    const ws = await workspace("Roles", [
      { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: admin2, role: "ADMIN" },
      { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
    ]);
    const [ownerId, adminId, admin2Id, managerId, repId] = ws.memberships;
    const patch = (as, id, body) => call("PATCH", one, { ...member(ws.id, id), as, body });
    // Managers and Reps hold neither members.role.update nor members.deactivate.
    for (const caller of [manager, rep]) {
      assert.equal((await patch(caller, repId, { expectedVersion: 1, role: "MANAGER" })).status, 403);
      assert.equal((await patch(caller, repId, { expectedVersion: 1, status: "DEACTIVATED" })).status, 403);
    }
    // AC-TEN-026: an Admin moves a Rep to Manager, but cannot change or deactivate another Admin.
    const promoted = await patch(adminUser, repId, { expectedVersion: 1, role: "MANAGER" });
    assert.equal(promoted.status, 200);
    assert.deepEqual([promoted.body.data.role, promoted.body.data.version], ["MANAGER", 2]);
    assert.equal((await patch(adminUser, admin2Id, { expectedVersion: 1, role: "REP" })).status, 403);
    assert.equal((await patch(adminUser, admin2Id, { expectedVersion: 1, status: "DEACTIVATED" })).status, 403);
    // With a single Owner this would be LAST_OWNER (AC-TEN-028); the Admin-on-Owner rule is checked below with two.
    // AC-TEN-027: an Admin never grants Owner or Admin.
    for (const role of ["OWNER", "ADMIN"]) {
      const denied = await patch(adminUser, managerId, { expectedVersion: 1, role });
      assert.equal(denied.status, 403, role);
    }
    assert.equal(await count("select count(*) from workspace_memberships where id = $1 and role = 'MANAGER' and version = 1", [managerId]), 1);
    // AC-TEN-025: an Owner promotes an Admin to Owner, audited.
    const owner2 = await patch(owner, adminId, { expectedVersion: 1, role: "OWNER" });
    assert.equal(owner2.status, 200);
    assert.equal(owner2.body.data.role, "OWNER");
    const { rows } = await audit(ws.id, "membership.role-changed");
    const entry = rows.find((r) => r.entity_id === adminId);
    assert.deepEqual(entry.changes, { role: { old: "ADMIN", new: "OWNER" } });
    assert.equal(entry.actor_membership_id, ownerId);
    // Two Owners now: an Admin still cannot deactivate or demote either of them.
    assert.equal((await patch(admin2, ownerId, { expectedVersion: 1, status: "DEACTIVATED" })).status, 403);
    assert.equal((await patch(admin2, adminId, { expectedVersion: 2, role: "REP" })).status, 403);
    // Input rules: one change per request; unknown fields; stale versions; unchanged role is a no-op.
    for (const body of [{ expectedVersion: 1 }, { expectedVersion: 1, role: "REP", status: "DEACTIVATED" }, { expectedVersion: 1, role: "BOSS" }, { expectedVersion: 1, role: "REP", workspaceId: randomUUID() }]) {
      assert.equal((await patch(owner, managerId, body)).status, 400, JSON.stringify(body));
    }
    const stale = await patch(owner, repId, { expectedVersion: 1, role: "REP" });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, "VERSION_CONFLICT");
    const same = await patch(owner, managerId, { expectedVersion: 1, role: "MANAGER" });
    assert.deepEqual([same.status, same.body.data.version], [200, 1]);
    assert.equal((await patch(owner, randomUUID(), { expectedVersion: 1, role: "REP" })).status, 404);
    assert.equal((await call("PATCH", one, { path: `/api/v1/workspaces/${ws.id}/memberships/nope`, as: owner, body: { expectedVersion: 1, role: "REP" } })).status, 400);
    // Deactivation, then no role change for a deactivated member.
    const gone = await patch(owner, managerId, { expectedVersion: 1, status: "DEACTIVATED" });
    assert.deepEqual([gone.status, gone.body.data.status], [200, "DEACTIVATED"]);
    const dormant = await patch(owner, managerId, { expectedVersion: 2, role: "REP" });
    assert.equal(dormant.status, 409);
    assert.equal(dormant.body.error.code, "MEMBERSHIP_DEACTIVATED");
    // AC-TEN-017: the deactivated member's own requests now return 404.
    assert.equal((await call("GET", settings, { path: `/api/v1/workspaces/${ws.id}`, as: manager })).status, 404);
    // AC-TEN-050: CSRF and Origin are required on updateMembership, and nothing changes.
    for (const headers of [{ "X-CSRF-Token": "" }, { "X-CSRF-Token": "x".repeat(43) }, { Origin: "https://evil.example" }]) {
      assert.equal((await call("PATCH", one, { ...member(ws.id, repId), as: owner, body: { expectedVersion: 2, role: "REP" }, headers })).status, 403);
    }
    assert.equal(await count("select count(*) from workspace_memberships where id = $1 and role = 'MANAGER'", [repId]), 1);
  });

  // TC-TEN-005 AC-TEN-028, AC-TEN-029: the last Active Owner, sequentially and under concurrency.
  await t.test("TC-TEN-005 the last Active Owner cannot be removed, even concurrently", async () => {
    const solo = await user("Solo Owner");
    const helper = await user("Helper Admin");
    const ws = await workspace("Solo", [{ user: solo, role: "OWNER" }, { user: helper, role: "ADMIN" }]);
    for (const [as, body] of [
      [solo, { expectedVersion: 1, role: "ADMIN" }],
      [solo, { expectedVersion: 1, status: "DEACTIVATED" }],
      [helper, { expectedVersion: 1, status: "DEACTIVATED" }],
      [helper, { expectedVersion: 1, role: "REP" }],
    ]) {
      const res = await call("PATCH", one, { ...member(ws.id, ws.memberships[0]), as, body });
      assert.equal(res.status, 409, JSON.stringify(body));
      assert.equal(res.body.error.code, "LAST_OWNER");
    }
    for (let round = 0; round < 5; round += 1) {
      const a = await user(`Twin A${round}`);
      const b = await user(`Twin B${round}`);
      const pair = await workspace(`Twins ${round}`, [{ user: a, role: "OWNER" }, { user: b, role: "OWNER" }]);
      const results = await Promise.all([
        call("PATCH", one, { ...member(pair.id, pair.memberships[1]), as: a, body: { expectedVersion: 1, role: "ADMIN" } }),
        call("PATCH", one, { ...member(pair.id, pair.memberships[0]), as: b, body: { expectedVersion: 1, role: "ADMIN" } }),
      ]);
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409], `round ${round}`);
      assert.equal(results.find((r) => r.status === 409).body.error.code, "LAST_OWNER");
      assert.equal(await count("select count(*) from workspace_memberships where workspace_id = $1 and role = 'OWNER' and status = 'ACTIVE'", [pair.id]), 1);
    }
  });

  // TC-TEN-010 AC-TEN-048 and TC-AUD-001 AC-AUD-001, AC-AUD-002, AC-AUD-003, AC-AUD-008; also the audit clause
  // of AC-TEN-001 and AC-TEN-002. TC-PLT-006 AC-PLT-013.
  await t.test("TC-TEN-010 TC-AUD-001 TC-PLT-006 every change writes one entry in its own transaction", async () => {
    const founder = await user("Founder");
    const created = await call("POST", "/api/v1/workspaces", {
      as: founder,
      body: { name: "Audited", currency: "EUR", timezone: "UTC" },
      headers: { "Idempotency-Key": randomUUID() },
    });
    assert.equal(created.status, 201);
    const wsId = created.body.data.id;
    const [creation] = (await audit(wsId, "workspace.created")).rows;
    assert.deepEqual(creation.changes, { name: "Audited", currency: "EUR", timezone: "UTC", defaultPhoneRegion: null });
    assert.equal(creation.actor_type, "MEMBER");
    assert.equal(creation.request_id, created.headers.get("x-request-id"), "audit carries the request ID");
    assert.equal(await count("select count(*) from audit_logs where workspace_id = $1", [wsId]), 1);

    const renamed = await call("PATCH", settings, { path: `/api/v1/workspaces/${wsId}`, as: founder, body: { expectedVersion: 1, name: "Audited GmbH", timezone: "UTC" } });
    assert.equal(renamed.status, 200);
    const [update] = (await audit(wsId, "workspace.updated")).rows;
    assert.deepEqual(update.changes, { name: { old: "Audited", new: "Audited GmbH" } }, "only changed fields");
    assert.equal(update.request_id, renamed.headers.get("x-request-id"));
    const noop = await call("PATCH", settings, { path: `/api/v1/workspaces/${wsId}`, as: founder, body: { expectedVersion: 2, timezone: "UTC" } });
    assert.equal(noop.body.data.version, 2);
    assert.equal(await count("select count(*) from audit_logs where workspace_id = $1", [wsId]), 2, "no entry without a change");

    // AC-PLT-013: on failure, the error body's request ID equals the header; AC-PLT-014: an inbound ID is not adopted.
    const failed = await call("PATCH", settings, { path: `/api/v1/workspaces/${wsId}`, as: founder, body: { expectedVersion: 9, name: "x" }, headers: { "X-Request-Id": "attacker-chosen-id" } });
    assert.equal(failed.status, 409);
    assert.match(failed.headers.get("x-request-id"), /^[0-9a-f-]{36}$/);
    assert.equal(failed.body.error.requestId, failed.headers.get("x-request-id"));
    for (const path of ["/api/v1/workspaces", "/api/v1/auth/me", "/api/v1/health/live?x=1"]) {
      const res = await fetch(`${base}${path}`, { headers: { "X-Request-Id": "attacker-chosen-id" } });
      const body = await res.json();
      assert.notEqual(res.headers.get("x-request-id"), "attacker-chosen-id");
      if (body.error) assert.equal(body.error.requestId, res.headers.get("x-request-id"), path);
    }

    // AC-TEN-048: a failing audit write rolls the membership change back.
    const helper = await user("Helper");
    const { rows: [helperMembership] } = await admin.query(
      "insert into workspace_memberships (workspace_id, user_id, role) values ($1, $2, 'REP') returning id",
      [wsId, helper.id],
    );
    await admin.query(`create function audit_failure() returns trigger language plpgsql as $$ begin raise exception 'audit down'; end $$`);
    await admin.query("create trigger audit_failure before insert on audit_logs for each row execute function audit_failure()");
    try {
      const res = await call("PATCH", one, { ...member(wsId, helperMembership.id), as: founder, body: { expectedVersion: 1, role: "MANAGER" } });
      assert.equal(res.status, 503);
      assert.equal(await count("select count(*) from workspace_memberships where id = $1 and role = 'REP' and version = 1", [helperMembership.id]), 1);
      // AC-TEN-002's audit clause: a creation whose audit write fails leaves nothing behind.
      const key = randomUUID();
      const blocked = await call("POST", "/api/v1/workspaces", { as: founder, body: { name: "Never", currency: "EUR", timezone: "UTC" }, headers: { "Idempotency-Key": key } });
      assert.equal(blocked.status, 503);
      assert.equal(await count("select count(*) from workspaces where name = 'Never'"), 0);
      assert.equal(await count("select count(*) from idempotency_keys where key = $1", [key]), 0);
    } finally {
      await admin.query("drop trigger audit_failure on audit_logs; drop function audit_failure()");
    }

    // AC-AUD-002, AC-AUD-003, AC-AUD-008 directly on the unit of work.
    const database = new Database();
    try {
      await assert.rejects(
        database.run({ workspaceId: wsId }, async (tx) => {
          await append(tx, { type: "SYSTEM", workspaceId: wsId }, { action: "workspace.checked", entityType: "workspace", entityId: wsId, changes: {} });
          throw new Error("caller fails after append");
        }),
      );
      assert.equal(await count("select count(*) from audit_logs where action = 'workspace.checked'"), 0);
      await assert.rejects(
        database.run({ workspaceId: wsId }, async (tx) => {
          await tx.execute(sql`update workspaces set name = 'Rolled back' where id = ${wsId}`);
          await append(tx, { type: "SYSTEM", workspaceId: wsId }, { action: "workspace.updated", entityType: "workspace", entityId: wsId, changes: { apiToken: "x" } });
        }),
      );
      assert.equal(await count("select count(*) from workspaces where name = 'Rolled back'"), 0);
      await database.run({ workspaceId: wsId }, (tx) =>
        append(tx, { type: "SYSTEM", workspaceId: wsId }, { action: "workspace.checked", entityType: "workspace", entityId: wsId, changes: {} }),
      );
      const [system] = (await audit(wsId, "workspace.checked")).rows;
      assert.deepEqual([system.actor_type, system.actor_membership_id, system.request_id], ["SYSTEM", null, null]);
    } finally {
      await database.onApplicationShutdown();
    }
  });

  // TC-AUD-002 AC-AUD-004, AC-AUD-005: append-only for the app role, isolated by workspace.
  await t.test("TC-AUD-002 the app role cannot alter entries and never sees another workspace's", async () => {
    const a = await user("Audit A");
    const b = await user("Audit B");
    const wa = await workspace("Audit A", [{ user: a, role: "OWNER" }]);
    const wb = await workspace("Audit B", [{ user: b, role: "OWNER" }]);
    for (const ws of [wa, wb]) {
      await admin.query(
        "insert into audit_logs (workspace_id, actor_type, action, entity_type, entity_id, changes) values ($1, 'SYSTEM', 'workspace.checked', 'workspace', $1, '{}')",
        [ws.id],
      );
    }
    const asApp = async (workspaceId, query) => {
      await appRole.query("begin");
      try {
        await appRole.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
        return (await appRole.query(query)).rows;
      } finally {
        await appRole.query("rollback");
      }
    };
    const visible = await asApp(wa.id, "select workspace_id from audit_logs");
    assert.ok(visible.length >= 1 && visible.every((r) => r.workspace_id === wa.id));
    await assert.rejects(asApp(wa.id, "update audit_logs set action = 'workspace.forged'"), /permission denied/);
    await assert.rejects(asApp(wa.id, "delete from audit_logs"), /permission denied/);
    await assert.rejects(
      asApp(wa.id, `insert into audit_logs (workspace_id, actor_type, action, entity_type, entity_id, changes) values ('${wb.id}', 'SYSTEM', 'workspace.forged', 'workspace', '${wb.id}', '{}')`),
      /row-level security/,
    );
    // The actor must be a membership of the same workspace.
    await assert.rejects(
      admin.query(
        "insert into audit_logs (workspace_id, actor_type, actor_membership_id, action, entity_type, entity_id, changes) values ($1, 'MEMBER', $2, 'workspace.checked', 'workspace', $1, '{}')",
        [wa.id, wb.memberships[0]],
      ),
      (error) => error.code === "23503",
    );
  });

  // Review corrections (2026-12-05): CR-1 malformed cursors are 400; CR-2 a settings change re-checks the caller's
  // current role under the row lock; CR-3 a membership ID from another workspace is 404 and changes nothing.
  await t.test("TC-TEN-008 TC-TEN-004 review corrections CR-1, CR-2 and CR-3", async () => {
    const owner = await user("Cora Owner");
    const adminUser = await user("Cora Admin");
    const ws = await workspace("Corrections", [{ user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }]);
    const cursor = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
    const good = { w: ws.id, s: "", t: "2026-12-05T09:30:00.123456Z", i: randomUUID() };
    for (const bad of [
      "null", "[]", "42", '"text"',
      { ...good, i: "zzzzzzzz-zzzz-zzzz-zzzz-zzzzzzzzzzzz" },
      { ...good, i: "------------------------------------" },
      { ...good, t: "2026-13-45T00:00:00.000000Z" },
      { ...good, t: "2026-02-30T00:00:00.000000Z" },
      { ...good, t: 1765000000 },
    ]) {
      const res = await call("GET", list, { ...members(ws.id, `?cursor=${cursor(bad)}`), as: owner });
      assert.equal(res.status, 400, JSON.stringify(bad));
      assert.equal(res.body.error.code, "INVALID_INPUT");
      assert.ok(res.body.error.details.cursor);
    }
    assert.equal((await call("GET", list, { ...members(ws.id, `?cursor=${cursor(good)}`), as: owner })).status, 200);

    // CR-2: an actor whose role or membership changed after the pipeline ran is judged by the current state.
    const workspaces = app.get(Workspaces, { strict: false });
    const stale = { workspaceId: ws.id, userId: adminUser.id, membershipId: ws.memberships[1], role: "ADMIN" };
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [ws.memberships[1]]);
    await assert.rejects(workspaces.update(stale, { expectedVersion: 1, name: "Demoted edit" }), (e) => e.getStatus() === 403);
    await admin.query("update workspace_memberships set role = 'ADMIN', status = 'DEACTIVATED', deactivated_at = now() where id = $1", [ws.memberships[1]]);
    await assert.rejects(workspaces.update(stale, { expectedVersion: 1, name: "Deactivated edit" }), (e) => e.getStatus() === 404);
    await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [ws.memberships[1]]);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days' where id = $1", [ws.id]);
    await assert.rejects(workspaces.update(stale, { expectedVersion: 1, name: "Erasing edit" }), (e) => e.getStatus() === 404);
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null where id = $1", [ws.id]);
    const allowed = await workspaces.update(stale, { expectedVersion: 1, name: "Current admin edit" });
    assert.equal(allowed.data.name, "Current admin edit");
    assert.equal(await count("select count(*) from workspaces where id = $1 and version = 2", [ws.id]), 1);

    // CR-3: another workspace's membership ID behaves like a missing one.
    const stranger = await user("Other Owner");
    const other = await workspace("Elsewhere", [{ user: stranger, role: "OWNER" }, { user: await user("Other Rep"), role: "REP" }]);
    const foreign = await call("PATCH", one, { ...member(ws.id, other.memberships[1]), as: owner, body: { expectedVersion: 1, role: "MANAGER" } });
    const missing = await call("PATCH", one, { ...member(ws.id, randomUUID()), as: owner, body: { expectedVersion: 1, role: "MANAGER" } });
    assert.deepEqual([foreign.status, foreign.body.error.code], [missing.status, missing.body.error.code]);
    assert.equal(foreign.status, 404);
    assert.equal(await count("select count(*) from workspace_memberships where id = $1 and role = 'REP' and version = 1", [other.memberships[1]]), 1);
  });
});
