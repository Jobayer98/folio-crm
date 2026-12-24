import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { ErasurePurgers, Participants } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  views: `${W}/saved-views`,
  view: `${W}/saved-views/{viewId}`,
  defaults: `${W}/me/default-views/{entity}`,
  leads: `${W}/leads`,
  leadQuery: `${W}/leads/query`,
  contactQuery: `${W}/contacts/query`,
  fields: `${W}/custom-fields`,
  archiveField: `${W}/custom-fields/{fieldId}/archive`,
};

// TC-CFG-006 AC-CFG-011 to AC-CFG-015, AC-CFG-021: saved views by visibility, sharing permissions, revalidation at use,
// default views, limits, and erasure.
test("TC-CFG-006 saved views and default views", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_customization_views_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Olga Owner");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const rep2 = await user("Ray Rep");
  const other = await user("Otto Other");
  const ws = await workspace("View Co", [
    { user: owner, role: "OWNER" },
    { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" },
    { user: rep2, role: "REP" },
  ]);
  const [, managerId, repId] = ws.memberships;
  const elsewhere = await workspace("Elsewhere", [{ user: other, role: "OWNER" }]);
  const { rows: [north] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  const { rows: [south] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'South') returning id", [ws.id]);
  for (const membershipId of [managerId, repId]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id) values ($1, $2, $3)", [ws.id, north.id, membershipId]);
  }

  const at = (template, ids = {}, workspaceId = ws.id) =>
    template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent({ workspaceId, ...ids }[key]));
  const list = (as, entity = "LEAD") => call("GET", T.views, { path: `${at(T.views)}?entity=${entity}`, as });
  const create = (body, as = owner) => call("POST", T.views, { path: at(T.views), as, body: { entity: "LEAD", visibility: "PRIVATE", ...body } });
  const update = (view, body, as = owner) => call("PATCH", T.view, { path: at(T.view, { viewId: view.id }), as, body: { expectedVersion: view.version, ...body } });
  const remove = (view, as = owner) => call("DELETE", T.view, { path: `${at(T.view, { viewId: view.id })}?expectedVersion=${view.version}`, as });
  const setDefault = (savedViewId, as, entity = "LEAD") => call("PUT", T.defaults, { path: at(T.defaults, { entity }), as, body: { savedViewId } });
  const query = (as, body) => call("POST", T.leadQuery, { path: at(T.leadQuery), as, body });
  const newLead = async (lastName, as, body = {}) => {
    const res = await call("POST", T.leads, { path: at(T.leads), as, body: { lastName, email: `${lastName.toLowerCase()}@example.com`, ...body }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const names = (res) => res.body.data.map((row) => row.name ?? row.lastName).sort();
  const audits = async (entityId) =>
    (await admin.query("select action, changes from audit_logs where entity_id = $1 order by occurred_at, id", [entityId])).rows;
  const hot = { op: "and", children: [{ field: "status", operator: "eq", value: "NEW" }] };

  // Leads: the Rep owns Adams and Baker; the Owner owns Clark; Davis is qualified.
  await newLead("Adams", rep);
  await newLead("Baker", rep);
  await newLead("Clark", owner);
  const davis = await newLead("Davis", owner);
  await admin.query("update leads set status = 'CONTACTED' where id = $1", [davis.id]);

  let workspaceView;
  let teamView;
  let repView;
  await t.test("AC-CFG-011 sharing needs views.share and the team, or customization.manage", async () => {
    const mine = await create({ name: "  My new leads ", filter: hot, columns: [], sort: { field: "createdAt", direction: "asc" } }, rep);
    assert.equal(mine.status, 201, JSON.stringify(mine.body));
    repView = mine.body.data;
    assert.deepEqual(
      { name: repView.name, visibility: repView.visibility, mine: repView.mine, canEdit: repView.canEdit, needsAttention: repView.needsAttention, sort: repView.sort },
      { name: "My new leads", visibility: "PRIVATE", mine: true, canEdit: true, needsAttention: false, sort: { field: "createdAt", direction: "asc" } },
    );
    assert.equal((await create({ name: "Rep team", visibility: "TEAM", teamId: north.id }, rep)).status, 403);
    assert.equal((await create({ name: "Rep all", visibility: "WORKSPACE" }, rep)).status, 403);
    assert.equal((await create({ name: "Not my team", visibility: "TEAM", teamId: south.id }, manager)).status, 403);
    assert.equal((await create({ name: "Manager all", visibility: "WORKSPACE" }, manager)).status, 403);
    const team = await create({ name: "Hot leads this week", visibility: "TEAM", teamId: north.id, filter: hot }, manager);
    assert.equal(team.status, 201, JSON.stringify(team.body));
    teamView = team.body.data;
    assert.equal(teamView.teamName, "North");
    const everyone = await create({ name: "New leads", visibility: "WORKSPACE", filter: hot }, owner);
    assert.equal(everyone.status, 201);
    workspaceView = everyone.body.data;
    // A team view names a team; only a team view does.
    assert.equal((await create({ name: "No team", visibility: "TEAM" }, manager)).status, 400);
    assert.equal((await create({ name: "Stray team", visibility: "PRIVATE", teamId: north.id }, manager)).status, 400);
    assert.deepEqual((await audits(teamView.id)).map((row) => row.action), ["saved-view.created"]);
    assert.deepEqual(await audits(repView.id), [], "private views are not audited");
  });

  await t.test("each member lists only the views they may use", async () => {
    assert.deepEqual(names(await list(rep)), ["Hot leads this week", "My new leads", "New leads"]);
    assert.deepEqual(names(await list(rep2)), ["New leads"], "not in North, and not the Rep's private view");
    assert.deepEqual(names(await list(manager)), ["Hot leads this week", "New leads"]);
    assert.deepEqual(names(await list(owner)), ["New leads"], "an Owner outside North does not see its team view");
    assert.deepEqual((await list(rep, "CONTACT")).body.data, []);
    assert.equal((await call("GET", T.views, { path: `${at(T.views)}?entity=TICKET`, as: rep })).status, 400);
    assert.equal((await call("GET", T.views, { path: `${at(T.views)}?entity=LEAD`, as: other })).status, 404, "not a member");
  });

  await t.test("AC-CFG-012 a shared view lists only what the viewer may see", async () => {
    const asRep = await query(rep, { viewId: workspaceView.id });
    assert.equal(asRep.status, 200, JSON.stringify(asRep.body));
    assert.deepEqual(names(asRep), ["Adams", "Baker"], "the Owner's Clark stays hidden");
    assert.deepEqual(asRep.body.view, { id: workspaceView.id, name: "New leads", needsAttention: false, problems: [] });
    assert.deepEqual(names(await query(owner, { viewId: workspaceView.id })), ["Adams", "Baker", "Clark"], "Davis is not new");
    // The view's filter joins the request's with AND; the request's sort wins over the view's.
    const narrowed = await query(rep, { viewId: repView.id, filter: { op: "and", children: [{ field: "lastName", operator: "contains", value: "Ba" }] } });
    assert.deepEqual(names(narrowed), ["Baker"]);
    assert.deepEqual((await query(rep, { viewId: repView.id })).body.data.map((row) => row.lastName), ["Adams", "Baker"], "the view's sort");
    assert.deepEqual(
      (await query(rep, { viewId: repView.id, sort: [{ field: "createdAt", direction: "desc" }] })).body.data.map((row) => row.lastName),
      ["Baker", "Adams"],
    );
    assert.equal((await query(rep2, { viewId: repView.id })).status, 404, "another member's private view");
    assert.equal((await query(rep2, { viewId: teamView.id })).status, 404, "a team the member is not in");
    assert.equal((await query(rep, { viewId: randomUUID() })).status, 404);
    assert.equal((await query(rep, { viewId: "nope" })).status, 400);
    assert.equal((await call("POST", T.contactQuery, { path: at(T.contactQuery), as: rep, body: { viewId: workspaceView.id } })).status, 404, "a lead view on contacts");
  });

  await t.test("refusals: filters, columns and sorts the list does not accept", async () => {
    const bad = async (body, path) => {
      const res = await create({ name: `Bad ${randomUUID().slice(0, 6)}`, ...body }, rep);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, "INVALID_FILTER");
      assert.ok(path in res.body.error.details, `${path} in ${JSON.stringify(res.body.error.details)}`);
    };
    await bad({ filter: { op: "and", children: [{ field: "password", operator: "eq", value: "x" }] } }, "filter.children[0].field");
    await bad({ filter: { op: "and", children: [{ field: "status", operator: "eq", value: "WON" }] } }, "filter.children[0].value");
    await bad({ columns: ["custom.nothing"] }, "columns[0]");
    await bad({ sort: { field: "tags", direction: "asc" } }, "sort.field");
    for (const body of [{ name: "" }, { name: "x".repeat(61) }, { columns: ["a", "a"] }, { columns: Array.from({ length: 21 }, (_, i) => `c${i}`) }, { sort: { field: "createdAt", direction: "up" } }, { extra: 1 }]) {
      assert.equal((await create({ name: "Fine", ...body }, rep)).status, 400, JSON.stringify(body));
    }
    assert.equal((await create({ name: "Contacts", entity: "TICKET" }, rep)).status, 400);
  });

  await t.test("AC-CFG-013 at most 50 views per member, and names are unique per member and list", async () => {
    const taken = await create({ name: "MY NEW LEADS" }, rep);
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, "VIEW_EXISTS");
    assert.equal((await create({ name: "My new leads", entity: "CONTACT" }, rep)).status, 201, "another list");
    assert.equal((await create({ name: "My new leads" }, rep2)).status, 201, "another member");
    const { rows: [{ n }] } = await admin.query("select count(*)::int n from saved_views where created_by_membership_id = $1", [repId]);
    await admin.query(
      "insert into saved_views (workspace_id, entity, name, visibility, created_by_membership_id) select $1, 'DEAL', 'Filler ' || g, 'PRIVATE', $2 from generate_series(1, $3) g",
      [ws.id, repId, 50 - n],
    );
    const over = await create({ name: "Fifty-first" }, rep);
    assert.equal(over.status, 409);
    assert.equal(over.body.error.code, "VIEW_LIMIT");
    await admin.query("delete from saved_views where name like 'Filler %'");
  });

  await t.test("updates: creator, or an Owner or Admin for shared views; version checks; audit of shared ones", async () => {
    const renamed = await update(repView, { name: "Fresh leads" }, rep);
    assert.equal(renamed.status, 200, JSON.stringify(renamed.body));
    assert.equal(renamed.body.data.version, 2);
    assert.equal((await update(repView, { name: "Stale" }, rep)).status, 409, "stale version");
    repView = renamed.body.data;
    assert.equal((await update(repView, { name: "Fresh leads" }, rep)).body.data.version, 2, "unchanged writes nothing");
    assert.equal((await update(repView, { name: "Mine now" }, owner)).status, 404, "another member's private view stays hidden");
    assert.equal((await update(teamView, { name: "Rep edit" }, rep)).status, 403, "a team view the Rep can see but did not create");
    assert.equal((await update(repView, { visibility: "WORKSPACE" }, rep)).status, 403, "sharing on update is checked too");
    assert.equal((await update(repView, {}, rep)).status, 400);
    const byOwner = await update(teamView, { name: "Hot this week", filter: null }, owner);
    assert.equal(byOwner.status, 200, "an Owner edits a shared view");
    assert.equal(byOwner.body.data.filter, undefined, "filter removed");
    assert.equal(byOwner.body.data.canEdit, true);
    teamView = byOwner.body.data;
    const shared = await update(teamView, { visibility: "PRIVATE" }, manager);
    assert.equal(shared.status, 200);
    teamView = shared.body.data;
    assert.equal(teamView.teamId, null);
    assert.deepEqual((await audits(teamView.id)).slice(1), [
      { action: "saved-view.updated", changes: { changed: ["name", "filter"], name: { old: "Hot leads this week", new: "Hot this week" } } },
      { action: "saved-view.updated", changes: { changed: ["visibility", "teamId"], visibility: { old: "TEAM", new: "PRIVATE" }, teamId: { old: north.id, new: null } } },
    ]);
    const back = await update(teamView, { visibility: "TEAM", teamId: north.id }, manager);
    assert.equal(back.status, 200);
    teamView = back.body.data;
  });

  await t.test("a creator who may no longer share a view only takes it back; an Owner keeps it in order", async () => {
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [managerId]);
    assert.equal((await update(teamView, { name: "Still mine" }, manager)).status, 403);
    assert.equal((await update(teamView, { filter: hot }, manager)).status, 403);
    const renamed = await update(teamView, { name: "Kept in order" }, owner);
    assert.equal(renamed.status, 200, "the Owner is in no team");
    const taken = await update(renamed.body.data, { visibility: "PRIVATE" }, manager);
    assert.equal(taken.status, 200, JSON.stringify(taken.body));
    assert.equal((await update(taken.body.data, { visibility: "TEAM", teamId: north.id }, manager)).status, 403);
    await admin.query("update workspace_memberships set role = 'MANAGER' where id = $1", [managerId]);
    const back = await update(taken.body.data, { name: "Hot this week", visibility: "TEAM", teamId: north.id }, manager);
    assert.equal(back.status, 200);
    teamView = back.body.data;
  });

  await t.test("AC-CFG-014 a view whose field was archived needs attention and is not applied in part", async () => {
    const field = await call("POST", T.fields, {
      path: at(T.fields),
      as: owner,
      body: { entity: "LEAD", key: "badge", label: "Trade fair badge", type: "TEXT", required: false },
      headers: { "Idempotency-Key": randomUUID() },
    });
    assert.equal(field.status, 201, JSON.stringify(field.body));
    const badged = await create(
      {
        name: "Badged",
        visibility: "WORKSPACE",
        filter: { op: "and", children: [hot.children[0], { field: "custom.badge", operator: "isNull", value: false }] },
        columns: ["custom.badge"],
        sort: { field: "custom.badge", direction: "asc" },
      },
      owner,
    );
    assert.equal(badged.status, 201, JSON.stringify(badged.body));
    assert.equal((await query(owner, { viewId: badged.body.data.id })).body.data.length, 0, "no lead has a badge yet");
    const archived = await call("POST", T.archiveField, { path: at(T.archiveField, { fieldId: field.body.data.id }), as: owner, body: { expectedVersion: field.body.data.version } });
    assert.equal(archived.status, 200);

    const listed = (await list(rep)).body.data.find((view) => view.name === "Badged");
    assert.equal(listed.needsAttention, true);
    assert.deepEqual(
      listed.problems.map((problem) => [problem.field, problem.message]),
      [
        ["custom.badge", "The field Trade fair badge is no longer available."],
        ["custom.badge", "The column Trade fair badge is no longer available."],
        ["custom.badge", "The field Trade fair badge can no longer be sorted."],
      ],
    );
    const applied = await query(rep, { viewId: listed.id });
    assert.equal(applied.status, 200);
    assert.equal(applied.body.view.needsAttention, true);
    assert.deepEqual(names(applied), ["Adams", "Baker"], "the default list: not even the status condition applies");
    assert.equal((await update(listed, { name: "Badged again" }, owner)).status, 200, "renaming needs no repair");
  });

  await t.test("AC-CFG-015 default views fall back to the built-in list", async () => {
    const set = await setDefault(teamView.id, rep);
    assert.deepEqual(set.body.data, { entity: "LEAD", savedViewId: teamView.id });
    assert.equal((await list(rep)).body.data.find((view) => view.isDefault)?.id, teamView.id);
    assert.equal((await setDefault(teamView.id, rep2)).status, 404, "a view the member may not use");
    assert.equal((await setDefault(teamView.id, rep, "CONTACT")).status, 404, "a view of another list");
    assert.equal((await call("PUT", T.defaults, { path: at(T.defaults, { entity: "TICKET" }), as: rep, body: { savedViewId: null } })).status, 404);
    // Leaving the team hides the view, and the default with it.
    await admin.query("delete from team_members where team_id = $1 and membership_id = $2", [north.id, repId]);
    assert.equal((await list(rep)).body.data.some((view) => view.isDefault), false);
    await admin.query("insert into team_members (workspace_id, team_id, membership_id) values ($1, $2, $3)", [ws.id, north.id, repId]);
    // Deleting the view removes it as anyone's default.
    const gone = await remove(teamView, manager);
    assert.equal(gone.status, 204);
    assert.equal((await list(rep)).body.data.some((view) => view.isDefault), false);
    assert.equal(Number((await admin.query("select count(*) from member_view_defaults where membership_id = $1", [repId])).rows[0].count), 0);
    assert.equal((await audits(teamView.id)).at(-1).action, "saved-view.deleted");
    assert.equal((await remove(repView, rep2)).status, 404);
    assert.equal((await remove({ ...repView, version: 99 }, rep)).status, 409);
    const cleared = await setDefault(repView.id, rep);
    assert.equal(cleared.status, 200);
    assert.deepEqual((await setDefault(null, rep)).body.data, { entity: "LEAD", savedViewId: null });
  });

  await t.test("a team going removes its views", async () => {
    const northView = await create({ name: "North only", visibility: "TEAM", teamId: north.id }, manager);
    assert.equal(northView.status, 201);
    await admin.query("delete from teams where id = $1", [north.id]);
    assert.equal(Number((await admin.query("select count(*) from saved_views where id = $1", [northView.body.data.id])).rows[0].count), 0);
  });

  await t.test("AC-CFG-021 RLS isolates views, and erasure removes views and defaults", async () => {
    assert.equal((await create({ name: "Not a member" }, other)).status, 404);
    const theirs = await call("POST", T.views, { path: at(T.views, {}, elsewhere.id), as: other, body: { entity: "LEAD", name: "Theirs", visibility: "PRIVATE" } });
    assert.equal(theirs.status, 201);
    await setDefault(workspaceView.id, rep);
    assert.equal(Number((await appRole.query("select count(*) from saved_views")).rows[0].count), 0, "nothing without tenant context");
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      assert.equal(Number((await appRole.query("select count(*) from saved_views where workspace_id = $1", [elsewhere.id])).rows[0].count), 0);
      assert.equal(Number((await appRole.query("select count(*) from member_view_defaults")).rows[0].count), 1);
    } finally {
      await appRole.query("rollback");
    }
    const purger = app.get(Participants).find(ErasurePurgers, "customization.workspace");
    const db = drizzle(admin);
    let removed;
    do {
      removed = await db.transaction((tx) => purger.purge(tx, ws.id, 100));
    } while (removed > 0);
    for (const table of ["saved_views", "member_view_defaults"]) {
      assert.equal(Number((await admin.query(`select count(*) from ${table} where workspace_id = $1`, [ws.id])).rows[0].count), 0, table);
    }
    assert.equal(Number((await admin.query("select count(*) from saved_views where workspace_id = $1", [elsewhere.id])).rows[0].count), 1, "not another workspace's");
  });
});
