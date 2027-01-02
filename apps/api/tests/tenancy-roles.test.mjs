import assert from "node:assert/strict";
import { test } from "node:test";
import { grantablePermissions } from "@folio/contracts/tenancy";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  roles: `${W}/roles`,
  role: `${W}/roles/{roleId}`,
  membership: `${W}/memberships/{membershipId}`,
  me: `${W}/me`,
  leads: `${W}/leads`,
  deals: `${W}/deals`,
  company: `${W}/companies/{companyId}`,
  search: `${W}/search`,
  dashboard: `${W}/reports/dashboard`,
  timeline: `${W}/timeline`,
};

// TC-TEN-013 AC-TEN-063, AC-TEN-064, AC-TEN-065, AC-TEN-072, AC-TEN-073: custom roles (names, the allow-list, who may
// create, edit, delete and assign them, no self-assignment), what each grant scope reaches, edits applying on the next
// request, deletion of a role in use, and combined reads that show no entity the role cannot read.
test("TC-TEN-013 custom roles", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_tenancy_roles_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const holder = await user("Hal Holder");
  const north = await user("Nia North");
  const south = await user("Sol South");
  const far = await user("Fay Far");
  const leaver = await user("Lee Leaver");
  const outsider = await user("Otis Out");
  const ws = await workspace("Roles Co", [
    { user: owner, role: "OWNER" },
    { user: adminUser, role: "ADMIN" },
    { user: manager, role: "MANAGER" },
    { user: holder, role: "REP" },
    { user: north, role: "REP" },
    { user: south, role: "REP" },
    { user: far, role: "REP" },
    { user: leaver, role: "REP" },
  ]);
  const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [ownerId, adminId, managerId, holderId, northId, southId, farId, leaverId] = ws.memberships;
  const one = async (query, params) => (await admin.query(`${query} returning id`, params)).rows[0].id;
  const team = async (name, members, departmentId = null) => {
    const id = await one("insert into teams (workspace_id, name, department_id) values ($1, $2, $3)", [ws.id, name, departmentId]);
    for (const membershipId of members) {
      await admin.query("insert into team_members (workspace_id, team_id, membership_id) values ($1, $2, $3)", [ws.id, id, membershipId]);
    }
    return id;
  };
  // The holder is in North; North and South form a department; Far is in no department.
  const sales = await one("insert into departments (workspace_id, name) values ($1, 'Sales')", [ws.id]);
  await team("North", [holderId, northId], sales);
  await team("South", [southId], sales);
  await team("Far", [farId]);
  const leadOf = (owner) => one("insert into leads (workspace_id, last_name, owner_membership_id) values ($1, $2, $3)", [ws.id, `Lead of ${owner}`, owner]);
  const leads = {};
  for (const id of [holderId, northId, southId, farId]) leads[id] = await leadOf(id);
  const unowned = await one("insert into leads (workspace_id, last_name) values ($1, 'Nobody')", [ws.id]);
  const acme = await one("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Searchable Acme', $2)", [ws.id, holderId]);
  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
  const list = (as) => call("GET", T.roles, { path: path(T.roles), as });
  const create = (as, body) => call("POST", T.roles, { path: path(T.roles), as, body });
  const update = (as, roleId, body) => call("PATCH", T.role, { path: path(T.role, { roleId }), as, body });
  const remove = (as, roleId) => call("DELETE", T.role, { path: path(T.role, { roleId }), as });
  const version = async (membershipId) => (await admin.query("select version from workspace_memberships where id = $1", [membershipId])).rows[0].version;
  const assign = async (as, membershipId, role, customRoleId) =>
    call("PATCH", T.membership, {
      path: path(T.membership, { membershipId }),
      as,
      body: { expectedVersion: await version(membershipId), role, ...(customRoleId ? { customRoleId } : {}) },
    });
  const visibleLeads = async (as) => {
    const res = await call("GET", T.leads, { path: `${path(T.leads)}?limit=100`, as });
    return res.status === 200 ? res.body.data.map((lead) => lead.id).sort() : res.status;
  };
  const audits = async (action) => (await admin.query("select * from audit_logs where workspace_id = $1 and action = $2 order by occurred_at, id", [ws.id, action])).rows;
  const grants = (scope) => [
    { permission: "leads.read", scope },
    { permission: "members.read", scope: null },
    { permission: "workspace.settings.read", scope: null },
  ];
  let coordinator;

  const created = await call("POST", `${W}/pipelines`, {
    path: path(`${W}/pipelines`),
    as: owner,
    body: { name: "Main", stages: [{ name: "New", category: "OPEN", probability: 25 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const stage = created.body.data.stages.find((s) => s.name === "New").id;
  const deal = await one(
    "insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order, company_id) values ($1, $2, $3, 'Searchable deal', 100, $4, 1024, $5)",
    [ws.id, created.body.data.id, stage, holderId, acme],
  );
  await admin.query(
    "insert into activities (workspace_id, type, subject, occurred_at, author_membership_id, deal_id) values ($1, 'NOTE', 'Deal note', now(), $2, $3)",
    [ws.id, holderId, deal],
  );

  await t.test("AC-TEN-064, AC-TEN-072: Owners and Admins create roles from the allow-list only", async () => {
    const res = await create(adminUser, { name: " Coordinator ", description: "Works leads.", grants: grants("OWN") });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    coordinator = res.body.data;
    assert.equal(coordinator.name, "Coordinator");
    assert.deepEqual(coordinator.grants, [
      { permission: "leads.read", scope: "OWN" },
      { permission: "members.read", scope: null },
      { permission: "workspace.settings.read", scope: null },
    ]);
    assert.deepEqual([coordinator.holderCount, coordinator.version], [0, 1]);
    const [created] = await audits("role.created");
    assert.equal(created.actor_membership_id, adminId);
    assert.equal(created.changes.name, "Coordinator");

    for (const permission of ["workspace.erase", "members.role.update", "roles.manage", "audit.read", "invitations.manage", "integrations.manage", "customization.manage"]) {
      const refused = await create(owner, { name: `Bad ${permission.replaceAll(".", " ")}`, grants: [{ permission, scope: null }] });
      assert.equal(refused.status, 400, permission);
      assert.equal(refused.body.error.code, "GRANT_NOT_ALLOWED", permission);
      assert.match(refused.body.error.message, new RegExp(permission.replaceAll(".", "\\.")));
    }
    assert.equal((await create(owner, { name: "Unknown", grants: [{ permission: "deals.delete", scope: "ALL" }] })).body.error.code, "GRANT_NOT_ALLOWED");
    // A record permission needs a scope, any other none.
    assert.equal((await create(owner, { name: "No scope", grants: [{ permission: "leads.read", scope: null }] })).status, 400);
    assert.equal((await create(owner, { name: "Odd scope", grants: [{ permission: "members.read", scope: "ALL" }] })).status, 400);
    assert.equal((await create(owner, { name: "Twice", grants: [grants("OWN")[0], grants("ALL")[0]] })).status, 400);
    assert.equal((await create(owner, { name: "Empty", grants: [] })).status, 400);
    assert.equal((await create(owner, { name: "Manager", grants: grants("OWN") })).status, 400, "a built-in name");
    assert.equal((await create(owner, { name: "x".repeat(41), grants: grants("OWN") })).status, 400);
    assert.equal((await create(owner, { name: "COORDINATOR", grants: grants("OWN") })).body.error.code, "DUPLICATE_NAME");
    assert.equal((await create(owner, { name: "Extra", grants: grants("OWN"), color: "red" })).status, 400);

    assert.equal((await create(manager, { name: "Mine", grants: grants("OWN") })).status, 403);
    assert.equal((await create(holder, { name: "Mine", grants: grants("OWN") })).status, 403);
    assert.equal((await call("POST", T.roles, { path: path(T.roles), body: { name: "Anon", grants: grants("OWN") } })).status, 401);
  });

  await t.test("AC-TEN-064 BR-TEN-035: a role can hold every permission of the allow-list at once", async () => {
    const all = grantablePermissions.map(({ permission, scoped }) => ({ permission, scope: scoped ? "ALL" : null }));
    assert.ok(all.some(({ permission }) => permission === "booking-pages.manage"));
    const res = await create(owner, { name: "Everything", grants: all });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual(res.body.data.grants.map(({ permission }) => permission).sort(), all.map(({ permission }) => permission).sort());
    await admin.query("delete from custom_role_grants where role_id = $1", [res.body.data.roleId]);
    await admin.query("delete from custom_roles where id = $1", [res.body.data.roleId]);
  });

  await t.test("listRoles shows the read-only built-in roles and the custom roles to every member", async () => {
    const res = await list(manager);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.data.map((role) => role.name), ["Coordinator"]);
    assert.deepEqual(res.body.builtIn.map((role) => [role.role, role.holderCount]), [["OWNER", 1], ["ADMIN", 1], ["MANAGER", 1], ["REP", 5]]);
    assert.ok(res.body.builtIn.find((role) => role.role === "OWNER").permissions.includes("workspace.erase"));
    assert.equal((await call("GET", T.role, { path: path(T.role, { roleId: coordinator.roleId }), as: holder })).status, 200);
    assert.equal((await call("GET", T.role, { path: `/api/v1/workspaces/${elsewhere.id}/roles/${coordinator.roleId}`, as: outsider })).status, 404);
  });

  await t.test("AC-TEN-072: role assignment by Owner and Admin only, never to oneself", async () => {
    assert.equal((await assign(manager, holderId, "CUSTOM", coordinator.roleId)).status, 403);
    assert.equal((await assign(adminUser, adminId, "CUSTOM", coordinator.roleId)).status, 403, "not oneself");
    // The last Owner is checked first (BR-TEN-001), then an Admin is refused on any Owner.
    assert.equal((await assign(adminUser, ownerId, "CUSTOM", coordinator.roleId)).body.error.code, "LAST_OWNER");
    assert.equal((await assign(adminUser, managerId, "OWNER")).status, 403, "an Admin never appoints an Owner");
    assert.equal((await assign(owner, holderId, "CUSTOM", "00000000-0000-4000-8000-000000000000")).status, 404);
    assert.equal((await assign(owner, holderId, "CUSTOM")).status, 400, "a custom role needs its ID");
    assert.equal((await call("PATCH", T.membership, { path: path(T.membership, { membershipId: holderId }), as: owner, body: { expectedVersion: await version(holderId), role: "REP", customRoleId: coordinator.roleId } })).status, 400);
    const res = await assign(adminUser, holderId, "CUSTOM", coordinator.roleId);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.data.role, res.body.data.customRoleId, res.body.data.customRoleName], ["CUSTOM", coordinator.roleId, "Coordinator"]);
    const [changed] = (await audits("membership.role-changed")).slice(-1);
    assert.deepEqual(changed.changes, { role: { old: "REP", new: "CUSTOM" }, customRoleId: { old: null, new: coordinator.roleId } });
    const me = await call("GET", T.me, { path: path(T.me), as: holder });
    assert.deepEqual(me.body.data.permissions.sort(), ["leads.read", "members.read", "workspace.settings.read"]);
    assert.equal((await assign(holder, holderId, "REP")).status, 403, "a holder cannot change their own role");
  });

  await t.test("AC-TEN-063, AC-TEN-065: each scope reaches what it says, and an edit applies on the next request", async () => {
    assert.deepEqual(await visibleLeads(holder), [leads[holderId]], "OWN");
    let res = await update(owner, coordinator.roleId, { expectedVersion: 1, grants: grants("TEAM") });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(await visibleLeads(holder), [leads[holderId], leads[northId]].sort(), "TEAM: the holder's teams");
    res = await update(owner, coordinator.roleId, { expectedVersion: 2, grants: grants("DEPARTMENT") });
    assert.deepEqual(await visibleLeads(holder), [leads[holderId], leads[northId], leads[southId]].sort(), "DEPARTMENT: both teams, not Far");
    res = await update(owner, coordinator.roleId, { expectedVersion: 3, grants: grants("ALL") });
    assert.deepEqual(await visibleLeads(holder), [...Object.values(leads), unowned].sort(), "ALL");
    assert.equal((await update(owner, coordinator.roleId, { expectedVersion: 3, name: "Stale" })).body.error.code, "VERSION_CONFLICT");
    res = await update(adminUser, coordinator.roleId, { expectedVersion: 4, grants: [{ permission: "members.read", scope: null }, { permission: "workspace.settings.read", scope: null }] });
    assert.equal(res.status, 200);
    assert.equal(await visibleLeads(holder), 403, "a removed grant is refused on the next request");
    const updates = await audits("role.updated");
    assert.equal(updates.length, 4);
    assert.deepEqual(updates[0].changes.grants.new[0], { permission: "leads.read", scope: "TEAM" });
    assert.equal((await update(manager, coordinator.roleId, { expectedVersion: 5, name: "Mine" })).status, 403);
  });

  await t.test("AC-TEN-073: without deals.read, search, the dashboard, a company's deals and its timeline show no deal", async () => {
    const reader = await create(owner, {
      name: "Reader",
      grants: [
        { permission: "leads.read", scope: "ALL" },
        { permission: "companies.read", scope: "ALL" },
        { permission: "contacts.read", scope: "ALL" },
        { permission: "activities.read", scope: "ALL" },
        { permission: "members.read", scope: null },
      ],
    });
    assert.equal(reader.status, 201);
    assert.equal((await assign(owner, holderId, "CUSTOM", reader.body.data.roleId)).status, 200);
    const found = await call("POST", T.search, { path: path(T.search), as: holder, body: { q: "Searchable" } });
    assert.equal(found.status, 200, JSON.stringify(found.body));
    assert.deepEqual([found.body.data.companies.length, found.body.data.deals.length], [1, 0]);
    const today = new Date().toISOString().slice(0, 10);
    const yearAgo = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
    const dashboard = await call("GET", T.dashboard, { path: `${path(T.dashboard)}?from=${yearAgo}&to=${today}`, as: holder });
    assert.equal(dashboard.status, 200, JSON.stringify(dashboard.body));
    assert.equal(dashboard.body.data.hasDeals, false);
    assert.equal(dashboard.body.data.openPipelineValue.count, 0);
    assert.equal((await call("GET", T.deals, { path: `${path(T.deals)}?companyId=${acme}`, as: holder })).status, 403);
    assert.equal((await call("GET", T.company, { path: path(T.company, { companyId: acme }), as: holder })).status, 200);
    const timeline = await call("GET", T.timeline, { path: `${path(T.timeline)}?targetType=company&targetId=${acme}`, as: holder });
    assert.equal(timeline.status, 200, JSON.stringify(timeline.body));
    assert.ok(!JSON.stringify(timeline.body).includes("Deal note"), "no activity of a deal");
    assert.ok(!JSON.stringify(timeline.body).includes("Searchable deal"));
    // The Owner, who reads deals, sees both.
    const ownerSearch = await call("POST", T.search, { path: path(T.search), as: owner, body: { q: "Searchable" } });
    assert.equal(ownerSearch.body.data.deals.length, 1);
    await assign(owner, holderId, "CUSTOM", coordinator.roleId);
    await remove(owner, reader.body.data.roleId);
  });

  await t.test("AC-TEN-065: a role in use cannot be deleted; deactivated holders move to Rep", async () => {
    let res = await remove(owner, coordinator.roleId);
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "ROLE_IN_USE");
    assert.equal(res.body.error.details.holders, "1");
    assert.equal((await remove(manager, coordinator.roleId)).status, 403);
    assert.equal((await assign(owner, leaverId, "CUSTOM", coordinator.roleId)).status, 200);
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [leaverId]);
    assert.equal((await assign(owner, holderId, "REP")).status, 200);
    res = await remove(adminUser, coordinator.roleId);
    assert.equal(res.status, 204, JSON.stringify(res.body));
    const { rows: [left] } = await admin.query("select role, custom_role_id from workspace_memberships where id = $1", [leaverId]);
    assert.deepEqual(left, { role: "REP", custom_role_id: null });
    const deleted = (await audits("role.deleted")).find((entry) => entry.changes.name === "Coordinator");
    assert.deepEqual(deleted.changes, { name: "Coordinator", formerHoldersMovedToRep: [leaverId] });
    assert.equal((await remove(owner, coordinator.roleId)).status, 404);
  });

  await t.test("the database keeps role and custom role together, and RLS keeps workspaces apart", async () => {
    await assert.rejects(admin.query("update workspace_memberships set role = 'CUSTOM' where id = $1", [farId]), /workspace_memberships_custom_role/);
    const roleId = (await create(owner, { name: "Kept", grants: grants("OWN") })).body.data.roleId;
    await assert.rejects(admin.query("update workspace_memberships set role = 'REP', custom_role_id = $2 where id = $1", [farId, roleId]), /workspace_memberships_custom_role/);
    await assert.rejects(admin.query("update workspace_memberships set role = 'CUSTOM', custom_role_id = $2 where workspace_id = $1", [elsewhere.id, roleId]), /custom_role_fk/);
    assert.equal((await appRole.query("select count(*)::int as n from custom_roles")).rows[0].n, 0);
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [elsewhere.id]);
      assert.equal((await appRole.query("select count(*)::int as n from custom_role_grants")).rows[0].n, 0);
      await assert.rejects(appRole.query("insert into custom_roles (workspace_id, name, created_by_membership_id) values ($1, 'Sneak', $2)", [ws.id, ownerId]));
    } finally {
      await appRole.query("rollback");
    }
  });

  await t.test("ROLE_LIMIT caps custom roles per workspace", async () => {
    const existing = (await admin.query("select count(*)::int as n from custom_roles where workspace_id = $1", [ws.id])).rows[0].n;
    for (let i = existing; i < 20; i += 1) {
      assert.equal((await create(owner, { name: `Role ${i}`, grants: grants("OWN") })).status, 201);
    }
    const res = await create(owner, { name: "One too many", grants: grants("OWN") });
    assert.equal(res.status, 409);
    assert.equal(res.body.error.code, "ROLE_LIMIT");
  });
});
