import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { Exports } from "../dist/data-transfer/exports.js";
import { ExportParticipants, Participants } from "../dist/platform/public.js";
import { departmentMembers, memberScope, recordScope } from "../dist/tenancy/scope.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  list: `${W}/departments`,
  one: `${W}/departments/{departmentId}`,
  exports: `${W}/exports`,
};

// TC-TEN-012 AC-TEN-074, AC-TEN-075: departments (names, one department per team, head, delete with teams, permission,
// audit, RLS), what a department scope reaches, the one scope description for built-in roles, and an export that
// re-reads the member on every page.
test("TC-TEN-012 departments and the scope description", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_tenancy_departments_test");
  const blobDir = mkdtempSync(join(tmpdir(), "folio-departments-"));
  const savedBlobDir = process.env.BLOB_DIR;
  process.env.BLOB_DIR = blobDir;
  cleanup.push(() => {
    if (savedBlobDir === undefined) delete process.env.BLOB_DIR;
    else process.env.BLOB_DIR = savedBlobDir;
    rmSync(blobDir, { recursive: true, force: true });
  });
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const other = await user("Oli Other");
  const leaver = await user("Lee Leaver");
  const outsider = await user("Otis Out");
  const ws = await workspace("Dept Co", [
    { user: owner, role: "OWNER" },
    { user: adminUser, role: "ADMIN" },
    { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" },
    { user: other, role: "REP" },
    { user: leaver, role: "REP" },
  ]);
  const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [ownerId, adminId, managerId, repId, otherId, leaverId] = ws.memberships;
  await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [leaverId]);
  const team = async (workspaceId, name, members = []) => {
    const { rows: [row] } = await admin.query("insert into teams (workspace_id, name) values ($1, $2) returning id", [workspaceId, name]);
    for (const [membershipId, isManager] of members) {
      await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [workspaceId, row.id, membershipId, isManager]);
    }
    return row.id;
  };
  const north = await team(ws.id, "North", [[managerId, true], [repId, false]]);
  const south = await team(ws.id, "South", [[otherId, false]]);
  const west = await team(ws.id, "West", [[leaverId, false]]);
  const foreignTeam = await team(elsewhere.id, "Far");

  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
  const list = (as) => call("GET", T.list, { path: path(T.list), as });
  const create = (as, body) => call("POST", T.list, { path: path(T.list), as, body });
  const update = (as, departmentId, body) => call("PATCH", T.one, { path: path(T.one, { departmentId }), as, body });
  const remove = (as, departmentId) => call("DELETE", T.one, { path: path(T.one, { departmentId }), as });
  const audits = async (action) => (await admin.query("select * from audit_logs where workspace_id = $1 and action = $2 order by occurred_at, id", [ws.id, action])).rows;
  let admissions;

  await t.test("AC-TEN-074: Owners and Admins create, rename and set teams; names are unique ignoring case", async () => {
    const res = await create(adminUser, { name: "  Admissions ", headMembershipId: managerId, teamIds: [north.toUpperCase(), south] });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    admissions = res.body.data;
    assert.equal(admissions.name, "Admissions");
    assert.deepEqual([admissions.headMembershipId, admissions.headName], [managerId, "Max Manager"]);
    assert.deepEqual(admissions.teamIds, [north, south], "ordered by team name");
    assert.equal(admissions.version, 1);
    const [created] = await audits("department.created");
    assert.deepEqual(created.changes, { name: "Admissions", headMembershipId: managerId, teamIds: [north, south].sort() });
    assert.equal(created.actor_membership_id, adminId);

    assert.equal((await create(owner, { name: "ADMISSIONS" })).body.error.code, "DUPLICATE_NAME");
    const renamed = await update(owner, admissions.departmentId, { expectedVersion: 1, name: "Admissions and Outreach", teamIds: [north] });
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal(renamed.body.data.version, 2);
    assert.deepEqual(renamed.body.data.teamIds, [north], "South left the department");
    const [updated] = await audits("department.updated");
    assert.deepEqual(updated.changes, { name: { old: "Admissions", new: "Admissions and Outreach" }, teamIds: { old: [north, south].sort(), new: [north] } });
    const same = await update(owner, admissions.departmentId, { expectedVersion: 2, name: "Admissions and Outreach" });
    assert.equal(same.body.data.version, 2, "nothing changed, nothing written");
    assert.equal((await audits("department.updated")).length, 1);
    assert.equal((await update(owner, admissions.departmentId, { expectedVersion: 1, name: "X" })).body.error.code, "VERSION_CONFLICT");
    admissions = renamed.body.data;
  });

  await t.test("AC-TEN-074: a team is in one department; the head is an active member; bad input is refused", async () => {
    const training = await create(owner, { name: "Training", teamIds: [south] });
    assert.equal(training.status, 201);
    const taken = await create(owner, { name: "Corporate", teamIds: [south] });
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, "TEAM_IN_DEPARTMENT");
    assert.equal((await list(owner)).body.data.length, 2, "nothing was created");
    const moved = await update(owner, admissions.departmentId, { expectedVersion: admissions.version, teamIds: [north, south] });
    assert.equal(moved.body.error.code, "TEAM_IN_DEPARTMENT", "moving takes two steps");
    assert.equal((await update(owner, admissions.departmentId, { expectedVersion: admissions.version, headMembershipId: leaverId })).body.error.code, "INACTIVE_MEMBER");
    assert.equal((await create(owner, { name: "Far", teamIds: [foreignTeam] })).status, 404, "another workspace's team");
    assert.equal((await create(owner, { name: "Far", headMembershipId: elsewhere.memberships[0] })).body.error.code, "INACTIVE_MEMBER");
    for (const body of [
      {},
      { name: "" },
      { name: "x".repeat(61) },
      { name: "Tab\there" },
      { name: "Dupes", teamIds: [north, north] },
      { name: "Bad", teamIds: ["not-a-uuid"] },
      { name: "Extra", color: "red" },
    ]) {
      const res = await create(owner, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, "INVALID_INPUT");
    }
    assert.equal((await update(owner, admissions.departmentId, { name: "No version" })).status, 400);
    assert.equal((await create(owner, { name: "x".repeat(60) })).status, 201, "60 characters is the limit");
  });

  await t.test("AC-TEN-074: writes need departments.manage; every role reads", async () => {
    for (const as of [manager, rep]) {
      assert.equal((await create(as, { name: "Mine" })).status, 403);
      assert.equal((await update(as, admissions.departmentId, { expectedVersion: admissions.version, name: "Mine" })).status, 403);
      assert.equal((await remove(as, admissions.departmentId)).status, 403);
      const read = await list(as);
      assert.equal(read.status, 200);
      assert.ok(read.body.data.some((d) => d.departmentId === admissions.departmentId));
    }
    assert.equal((await list(outsider)).status, 404, "not a member");
    assert.equal((await call("GET", T.list, { path: path(T.list) })).status, 401);
  });

  await t.test("AC-TEN-074: a department with teams cannot be deleted; an empty one can", async () => {
    const refused = await remove(owner, admissions.departmentId);
    assert.equal(refused.status, 409);
    assert.equal(refused.body.error.code, "DEPARTMENT_HAS_TEAMS");
    const emptied = await update(owner, admissions.departmentId, { expectedVersion: admissions.version, teamIds: [], headMembershipId: null });
    assert.deepEqual([emptied.body.data.teamIds, emptied.body.data.headMembershipId, emptied.body.data.headName], [[], null, null]);
    assert.equal((await remove(owner, admissions.departmentId)).status, 204);
    assert.deepEqual((await audits("department.deleted"))[0].changes, { name: "Admissions and Outreach" });
    assert.equal((await remove(owner, admissions.departmentId)).status, 404);
    const { rows } = await admin.query("select count(*)::int as n from teams where workspace_id = $1", [ws.id]);
    assert.equal(rows[0].n, 3, "teams are untouched");
  });

  await t.test("BR-TEN-034: a department scope reaches members of every team in it, any status, and no others", async () => {
    const res = await create(owner, { name: "Field", teamIds: [north, west] });
    const db = drizzle(appRole);
    const reached = await db.transaction(async (tx) => {
      await tx.execute(`select set_config('app.workspace_id', '${ws.id}', true)`);
      return departmentMembers(tx, ws.id, [res.body.data.departmentId]);
    });
    assert.deepEqual(reached, [managerId, repId, leaverId].sort());
  });

  await t.test("RLS: another workspace sees no departments; the app role cannot read them without a context", async () => {
    const { rows } = await appRole.query("select count(*)::int as n from departments");
    assert.equal(rows[0].n, 0);
    const client2 = appRole;
    try {
      await client2.query("begin");
      await client2.query("select set_config('app.workspace_id', $1, true)", [elsewhere.id]);
      assert.equal((await client2.query("select count(*)::int as n from departments")).rows[0].n, 0);
      await assert.rejects(client2.query("insert into departments (workspace_id, name) values ($1, 'Sneak')", [ws.id]));
    } finally {
      await client2.query("rollback");
    }
  });

  await t.test("AC-TEN-075: one scope description gives each built-in role what it had", async () => {
    const db = drizzle(appRole);
    const actor = (membershipId, userId, role) => ({ workspaceId: ws.id, membershipId, userId, role });
    await db.transaction(async (tx) => {
      await tx.execute(`select set_config('app.workspace_id', '${ws.id}', true)`);
      const everyone = [ownerId, adminId, managerId, repId, otherId, leaverId];
      const reach = async (a, permission) => {
        const scope = await recordScope(tx, a, permission);
        return scope.all ? "all" : everyone.filter((id) => scope.allows(id)).sort();
      };
      assert.equal(await reach(actor(ownerId, owner.id, "OWNER"), "deals.read"), "all");
      assert.equal(await reach(actor(adminId, adminUser.id, "ADMIN"), "contacts.update"), "all");
      assert.deepEqual(await reach(actor(managerId, manager.id, "MANAGER"), "leads.read"), [managerId, repId].sort());
      assert.deepEqual(await reach(actor(repId, rep.id, "REP"), "companies.read"), [repId]);
      // A permission the role does not hold reaches nothing, not even its own records.
      assert.deepEqual(await reach(actor(repId, rep.id, "REP"), "deals.archive"), []);
      assert.equal((await recordScope(tx, actor(repId, rep.id, "REP"), "deals.archive")).allows(null), false);
      const people = await memberScope(tx, actor(managerId, manager.id, "MANAGER"), "deals.reassign");
      assert.deepEqual([people.all, people.allows(repId), people.allows(otherId)], [false, true, false]);
      const repPeople = await memberScope(tx, actor(repId, rep.id, "REP"), "tasks.update");
      assert.deepEqual([repPeople.onlySelf, repPeople.none], [true, false]);
      assert.equal((await memberScope(tx, actor(repId, rep.id, "REP"), "deals.reassign")).none, true);
      assert.equal((await memberScope(tx, actor(adminId, adminUser.id, "ADMIN"), "members.reassign")).all, true);
    });
  });

  await t.test("AC-TEN-075: a stored export reads the member again on every page and stops when data.export is lost", async () => {
    await admin.query(
      `insert into leads (workspace_id, last_name, owner_membership_id) select $1, 'Bulk ' || n, $2 from generate_series(1, 5200) n`,
      [ws.id, managerId],
    );
    const res = await call("POST", T.exports, { path: path(T.exports), as: manager, body: { entity: "LEAD", columns: ["lastName"] } });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    const participant = app.get(Participants).list(ExportParticipants).find((entry) => entry.impl.entity === "LEAD").impl;
    const page = participant.page.bind(participant);
    let pages = 0;
    participant.page = async (...args) => {
      pages += 1;
      const result = await page(...args);
      // After the first page the Manager becomes a Rep, who may not export.
      if (pages === 1) await admin.query("update workspace_memberships set role = 'REP' where id = $1", [managerId]);
      return result;
    };
    try {
      await app.get(Exports).run({ workspaceId: ws.id, exportId: res.body.data.id });
    } finally {
      participant.page = page;
      await admin.query("update workspace_memberships set role = 'MANAGER' where id = $1", [managerId]);
    }
    const { rows: [job] } = await admin.query("select status, failure_code, blob_key from export_jobs where id = $1", [res.body.data.id]);
    assert.deepEqual(job, { status: "FAILED", failure_code: "EXPORTER_INACTIVE", blob_key: null });
    assert.equal(pages, 1, "no page is read after the permission is lost");
  });
});
