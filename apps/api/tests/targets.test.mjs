import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { Merges } from "../dist/customers/merges.js";
import { WorkspaceErasure } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  targets: `${W}/targets`,
  target: `${W}/targets/{targetId}`,
  team: `${W}/teams/{teamId}`,
  pipelines: `${W}/pipelines`,
  deals: `${W}/deals`,
  ofDeal: `${W}/deals/{dealId}/quotes`,
  quote: `${W}/quotes/{quoteId}`,
  send: `${W}/quotes/{quoteId}/send`,
  preview: `${W}/contacts/merge/preview`,
  merge: `${W}/contacts/merge`,
  undo: `${W}/merges/{jobId}/undo`,
};
const stages = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];

// TC-SOP-005 Integration against PostgreSQL and Redis; every response is validated against the bundled contract. Covers
// AC-SOP-011, AC-SOP-012 and AC-SOP-013 without links and PDFs, which do not exist yet.
test("TC-SOP-005 sales targets against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_targets_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const people = {};
  for (const name of ["Olga Owner", "Ada Admin", "Max Manager", "Mia Manager", "Rae Rep", "Sam Rep", "Cleo Custom", "Gus Gone", "Ned Else"]) {
    people[name.split(" ")[0].toLowerCase()] = await user(name);
  }
  const { olga, ada, max, mia, rae, sam, cleo, gus, ned } = people;
  const ws = await workspace("Target Co", [
    { user: olga, role: "OWNER" }, { user: ada, role: "ADMIN" }, { user: max, role: "MANAGER" }, { user: mia, role: "MANAGER" },
    { user: rae, role: "REP" }, { user: sam, role: "REP" }, { user: cleo, role: "REP" }, { user: gus, role: "REP", status: "DEACTIVATED" },
  ]);
  const other = await workspace("Other Co", [{ user: ned, role: "OWNER" }]);
  // Max manages North (Max, Rae). Mia is in South without managing it, with Sam.
  const [olgaId, , maxId, miaId, raeId, samId, cleoId, gusId] = ws.memberships;
  await admin.query("update workspaces set timezone = 'America/New_York' where id = $1", [ws.id]);
  const one = async (query, params) => (await admin.query(query, params)).rows[0];
  const team = async (name, workspaceId = ws.id) => (await one("insert into teams (workspace_id, name) values ($1, $2) returning id", [workspaceId, name])).id;
  const join = (teamId, membershipId, isManager = false) =>
    admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, teamId, membershipId, isManager]);
  const leave = (teamId, membershipId) => admin.query("delete from team_members where team_id = $1 and membership_id = $2", [teamId, membershipId]);
  const [north, south, foreignTeam] = [await team("North"), await team("South"), await team("Foreign", other.id)];
  await join(north, maxId, true);
  await join(north, raeId);
  await join(south, miaId);
  await join(south, samId);
  const { id: roleId } = await one("insert into custom_roles (workspace_id, name, created_by_membership_id) values ($1, 'Analyst', $2) returning id", [ws.id, olgaId]);
  const grant = (permission) => admin.query("insert into custom_role_grants (workspace_id, role_id, permission, scope) values ($1, $2, $3, 'ALL')", [ws.id, roleId, permission]);
  await grant("leads.read");
  await admin.query("update workspace_memberships set role = 'CUSTOM', custom_role_id = $2 where id = $1", [cleoId, roleId]);

  const at = (tpl, ids = {}, workspaceId = ws.id) => tpl.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId, ...ids })[key]);
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const refused = (res, status, code, label) => {
    assert.equal(res.status, status, `${label ?? ""} ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error.code, code, label);
    return res.body.error;
  };
  const list = (as, query = "?period=2026-Q1", workspaceId) => call("GET", T.targets, { path: `${at(T.targets, {}, workspaceId)}${query}`, as });
  const set = (as, body, workspaceId) => call("POST", T.targets, { path: at(T.targets, {}, workspaceId), as, body });
  const update = (as, targetId, body) => call("PATCH", T.target, { path: at(T.target, { targetId }), as, body });
  const remove = (as, targetId, version) => call("DELETE", T.target, { path: `${at(T.target, { targetId })}${version === undefined ? "" : `?expectedVersion=${version}`}`, as });
  const goal = (extra = {}) => ({ subjectType: "MEMBER", subjectId: raeId, period: "2026-Q1", metric: "WON_VALUE", amount: "90000", ...extra });
  const forTeam = (subjectId, extra = {}) => goal({ subjectType: "TEAM", subjectId, ...extra });
  const names = async (as, query) => ok(await list(as, query)).targets.map((row) => row.subjectName);
  const attained = async (id, query, as = olga) => ok(await list(as, query)).targets.find((row) => row.id === id)?.attained;
  const audit = async (id) => (await admin.query("select action, entity_type, changes, actor_membership_id from audit_logs where entity_id = $1 order by occurred_at, id", [id])).rows;
  const clear = () => admin.query("delete from sales_targets");

  const pipeline = ok(await call("POST", T.pipelines, { path: at(T.pipelines), as: olga, body: { name: "Sales", stages } }), 201);
  const stage = (name) => pipeline.stages.find((row) => row.name === name).id;
  const deal = async (owner, amount, closedAt, { name = "Won", archived = false } = {}) =>
    (await one(
      `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order, closed_at, closing_amount, archived_at)
       values ($1, $2, $3, 'Deal', 1, $4, 1024, $5, $6, case when $7 then now() end) returning id`,
      [ws.id, pipeline.id, stage(name), owner, closedAt, closedAt && amount, archived],
    )).id;

  await t.test("AC-SOP-011 each role sees the targets it may", async () => {
    for (const body of [goal({ subjectId: maxId }), goal(), goal({ subjectId: samId }), goal({ subjectId: miaId }), forTeam(north), forTeam(south)]) ok(await set(olga, body), 201);
    const all = ["Max Manager", "Mia Manager", "Rae Rep", "Sam Rep", "North", "South"];
    assert.deepEqual(await names(olga), all, "members by name, then teams");
    assert.deepEqual(await names(ada), all);
    assert.deepEqual(await names(max), ["Max Manager", "Rae Rep", "North"]);
    assert.deepEqual(await names(mia), ["Mia Manager"], "being in a team is not managing it");
    assert.deepEqual(await names(rae), ["Rae Rep"], "not the team's target either");
    const flags = async (as) => [...new Set(ok(await list(as)).targets.map((row) => row.manageable))];
    assert.deepEqual([await flags(olga), await flags(max), await flags(mia), await flags(rae)], [[true], [true], [false], [false]]);

    refused(await list(cleo), 403, "FORBIDDEN", "a custom role without deals");
    await grant("deals.read");
    assert.deepEqual(await names(cleo), []);
    ok(await set(olga, goal({ subjectId: cleoId })), 201);
    assert.deepEqual(await names(cleo), ["Cleo Custom"], "even with a grant on all deals");
    refused(await list(undefined), 401, "UNAUTHORIZED");
    refused(await list(ned), 404, "NOT_FOUND");
    refused(await list(gus), 404, "NOT_FOUND");
    assert.deepEqual(ok(await list(ned, "?period=2026-Q1", other.id)).targets, []);
  });

  await t.test("AC-SOP-011 only an Owner, an Admin or the team's Manager sets targets", async () => {
    await clear();
    const before = await count("select count(*) from audit_logs");
    for (const [as, label] of [[rae, "a Rep"], [cleo, "a custom role"]]) for (const body of [goal({ subjectId: raeId }), goal({ subjectId: cleoId }), forTeam(north)]) refused(await set(as, body), 403, "FORBIDDEN", label);
    for (const body of [goal({ subjectId: samId }), goal({ subjectId: olgaId }), goal({ subjectId: gusId }), forTeam(south), forTeam(foreignTeam), goal({ subjectId: randomUUID() })]) refused(await set(max, body), 403, "FORBIDDEN", "outside North");
    for (const body of [goal({ subjectId: miaId }), goal({ subjectId: samId }), forTeam(south)]) refused(await set(mia, body), 403, "FORBIDDEN", "manages no team");
    refused(await set(undefined, goal()), 401, "UNAUTHORIZED");
    refused(await set(ned, goal()), 404, "NOT_FOUND");
    refused(await set(olga, goal({ subjectId: gusId })), 400, "INACTIVE_MEMBER");
    refused(await set(olga, goal({ subjectId: other.memberships[0] })), 400, "INACTIVE_MEMBER", "a member of another workspace");
    assert.ok(refused(await set(olga, forTeam(foreignTeam)), 400, "INVALID_INPUT").details.subjectId);
    refused(await set(olga, forTeam(raeId)), 400, "INVALID_INPUT", "a member is not a team");
    assert.equal(await count("select count(*) from sales_targets"), 0);
    assert.equal(await count("select count(*) from audit_logs"), before);

    for (const [as, body] of [[max, goal()], [max, goal({ subjectId: maxId })], [max, forTeam(north)], [ada, forTeam(south)], [ada, goal({ subjectId: olgaId })]]) ok(await set(as, body), 201);
    // The Manager's right ends with the flag.
    const raes = ok(await list(max)).targets.find((row) => row.subjectId === raeId);
    await admin.query("update team_members set is_manager = false where membership_id = $1", [maxId]);
    refused(await update(max, raes.id, { expectedVersion: 1, amount: "5" }), 404, "NOT_FOUND");
    refused(await set(max, goal({ period: "2026-Q2" })), 403, "FORBIDDEN");
    assert.deepEqual(await names(max), ["Max Manager"]);
    await admin.query("update team_members set is_manager = true where membership_id = $1", [maxId]);
  });

  await t.test("AC-SOP-011 one target per subject, period and measure", async () => {
    await clear();
    const first = ok(await set(olga, goal()), 201);
    assert.deepEqual(first, {
      id: first.id, subjectType: "MEMBER", subjectId: raeId, subjectName: "Rae Rep", period: "2026-Q1", metric: "WON_VALUE",
      amount: "90000.00", attained: "0.00", manageable: true, version: 1,
    });
    assert.ok(refused(await set(max, goal({ amount: "5" })), 409, "TARGET_EXISTS").details.subjectId);
    for (const extra of [{ metric: "WON_COUNT", amount: "3" }, { period: "2026-Q2" }, { period: "2026-01" }, { period: "2025-Q1" }]) ok(await set(olga, goal(extra)), 201);
    const both = await Promise.all(Array.from({ length: 6 }, () => set(olga, forTeam(north))));
    assert.deepEqual(both.map((res) => res.status).sort(), [201, 409, 409, 409, 409, 409], "six at once make one");
    for (const res of both) if (res.status === 409) assert.equal(res.body.error.code, "TARGET_EXISTS");
    const rows = ok(await list(olga)).targets;
    assert.deepEqual(rows.map((row) => [row.subjectName, row.metric, row.amount]), [["Rae Rep", "WON_VALUE", "90000.00"], ["Rae Rep", "WON_COUNT", "3"], ["North", "WON_VALUE", "90000.00"]]);
    // Removing it makes room again.
    ok(await remove(olga, first.id, 1), 204);
    ok(await set(olga, goal()), 201);
  });

  await t.test("input at and past the limits", async () => {
    await clear();
    const wrong = [
      ["amount", ["", " ", "0", "0.00", "-1", "1.234", "1e5", "1,000", "12345678901234", "abc", 5, null, undefined]],
      ["period", ["", "2026", "2026-Q0", "2026-Q5", "2026-13", "2026-00", "2026-1", "1999-Q4", "2100-Q1", "2026-q1", "2026-Q1 ", null, undefined]],
      ["metric", ["", "won_value", "LOST", null, undefined]],
      ["subjectType", ["", "PERSON", null, undefined]],
      ["subjectId", ["", "rae", null, undefined]],
    ];
    for (const [field, values] of wrong) for (const value of values) {
      const error = refused(await set(olga, goal({ [field]: value })), 400, "INVALID_INPUT", `${field}: ${value}`);
      assert.ok(error.details[field], `${field}: ${value} ${JSON.stringify(error)}`);
    }
    refused(await set(olga, {}), 400, "INVALID_INPUT");
    refused(await set(olga, goal({ note: "x" })), 400, "INVALID_INPUT", "an unknown field");
    for (const amount of ["2.5", "2.00", "0"]) assert.ok(refused(await set(olga, goal({ metric: "WON_COUNT", amount })), 400, "INVALID_INPUT").details.amount, amount);
    for (const query of ["?period=2026-Q9", "?period=", "?period=2026-Q1&period=2026-Q2", "?limit=5"]) refused(await list(olga, query), 400, "INVALID_INPUT", query);
    assert.equal(await count("select count(*) from sales_targets"), 0);

    assert.equal(ok(await set(olga, goal({ amount: "0.01" })), 201).amount, "0.01");
    assert.equal(ok(await set(olga, goal({ period: "2000-01", amount: "9999999999999.99" })), 201).amount, "9999999999999.99");
    assert.equal(ok(await set(olga, goal({ period: "2099-12", metric: "WON_COUNT", amount: "1" })), 201).amount, "1");
    const period = async (value) => {
      const { from, to } = ok(await list(olga, `?period=${value}`));
      return [from, to];
    };
    assert.deepEqual(await period("2026-Q4"), ["2026-10-01", "2026-12-31"]);
    assert.deepEqual(await period("2024-02"), ["2024-02-01", "2024-02-29"]);
    assert.deepEqual(await period("2026-02"), ["2026-02-01", "2026-02-28"]);
    const [year, month] = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()).split("-");
    assert.equal(ok(await list(olga, "")).period, `${year}-Q${Math.ceil(Number(month) / 3)}`, "the current quarter of the workspace");
  });

  await t.test("a goal is changed and removed with the version that was read, and leaves an audit entry", async () => {
    await clear();
    const target = ok(await set(max, goal()), 201);
    const saved = ok(await update(max, target.id, { expectedVersion: 1, amount: "95000.5" }));
    assert.deepEqual([saved.amount, saved.version], ["95000.50", 2]);
    refused(await update(olga, target.id, { expectedVersion: 1, amount: "1" }), 409, "VERSION_CONFLICT");
    refused(await remove(olga, target.id, 1), 409, "VERSION_CONFLICT");
    assert.equal(ok(await update(olga, target.id, { expectedVersion: 2, amount: "95000.50" })).version, 2, "the same goal changes nothing");
    for (const body of [{ expectedVersion: 2 }, { amount: "5" }, { expectedVersion: 0, amount: "5" }, { expectedVersion: 2, amount: "0" }, { expectedVersion: 2, amount: "5", metric: "WON_COUNT" }]) refused(await update(olga, target.id, body), 400, "INVALID_INPUT", JSON.stringify(body));
    refused(await remove(olga, target.id), 400, "INVALID_INPUT");
    refused(await remove(olga, target.id, "x"), 400, "INVALID_INPUT");
    refused(await update(olga, "nope", { expectedVersion: 1, amount: "5" }), 400, "INVALID_INPUT");
    refused(await update(olga, randomUUID(), { expectedVersion: 1, amount: "5" }), 404, "NOT_FOUND");
    refused(await update(rae, target.id, { expectedVersion: 2, amount: "5" }), 403, "FORBIDDEN", "a Rep's own");
    refused(await remove(rae, target.id, 2), 403, "FORBIDDEN");
    const mias = ok(await set(olga, goal({ subjectId: miaId })), 201);
    refused(await update(mia, mias.id, { expectedVersion: 1, amount: "5" }), 403, "FORBIDDEN", "seen, but not theirs to set");
    refused(await remove(mia, mias.id, 1), 403, "FORBIDDEN");
    refused(await update(max, mias.id, { expectedVersion: 1, amount: "5" }), 404, "NOT_FOUND", "out of sight");
    refused(await call("PATCH", T.target, { path: at(T.target, { targetId: target.id }, other.id), as: ned, body: { expectedVersion: 2, amount: "5" } }), 404, "NOT_FOUND");
    const deals = ok(await set(olga, goal({ metric: "WON_COUNT", amount: "3" })), 201);
    assert.ok(refused(await update(olga, deals.id, { expectedVersion: 1, amount: "3.5" }), 400, "INVALID_INPUT").details.amount);
    ok(await update(olga, deals.id, { expectedVersion: 1, amount: "4" }));
    const race = await Promise.all(["5", "6"].map((amount) => update(olga, deals.id, { expectedVersion: 2, amount })));
    assert.deepEqual(race.map((res) => res.status).sort(), [200, 409]);

    ok(await remove(olga, target.id, 2), 204);
    refused(await remove(olga, target.id, 2), 404, "NOT_FOUND");
    const base = { period: "2026-Q1", membershipId: raeId };
    assert.deepEqual(await audit(target.id), [
      { action: "target.set", entity_type: "target", actor_membership_id: maxId, changes: { ...base, targetAmount: "90000.00" } },
      { action: "target.set", entity_type: "target", actor_membership_id: maxId, changes: { ...base, targetAmount: { old: "90000.00", new: "95000.50" } } },
      { action: "target.removed", entity_type: "target", actor_membership_id: olgaId, changes: { ...base, targetAmount: "95000.50" } },
    ]);
    assert.deepEqual((await audit(deals.id)).slice(0, 2).map((row) => row.changes.targetDeals), ["3", { old: "3", new: "4" }]);
  });

  await t.test("AC-SOP-012 only deals won inside the period count, in the workspace's time zone", async () => {
    await clear();
    const quarter = ok(await set(olga, goal()), 201);
    const deals = ok(await set(olga, goal({ metric: "WON_COUNT", amount: "10" })), 201);
    const march = ok(await set(olga, goal({ period: "2026-03" })), 201);
    // New York: 1 January starts at 05:00 UTC, 1 March too, and 1 April at 04:00 UTC, in summer time.
    await deal(raeId, "1", "2026-01-01T04:59:59.999Z");
    await deal(raeId, "10.10", "2026-01-01T05:00:00Z");
    await deal(raeId, "100", "2026-03-01T04:59:59.999Z");
    await deal(raeId, "1000.20", "2026-03-01T05:00:00Z");
    await deal(raeId, "10000", "2026-04-01T03:59:59.999Z");
    await deal(raeId, "100000", "2026-04-01T04:00:00Z");
    await deal(raeId, "0.03", "2026-02-01T12:00:00Z", { archived: true });
    await deal(raeId, "0.04", "2026-02-01T12:00:00Z", { name: "Lost" });
    await deal(raeId, null, null, { name: "New" });
    await deal(samId, "7", "2026-02-01T12:00:00Z");
    await deal(null, "7", "2026-02-01T12:00:00Z");
    assert.equal(await attained(quarter.id), "11110.30");
    assert.equal(await attained(deals.id), "4");
    assert.equal(await attained(march.id, "?period=2026-03"), "11000.20");
    assert.equal(ok(await list(rae)).targets[0].attained, "11110.30", "the Rep reads the same");
    await admin.query("update workspaces set timezone = 'UTC' where id = $1", [ws.id]);
    assert.equal(await attained(quarter.id), "1111.30", "another time zone moves the edges");
    await admin.query("update workspaces set timezone = 'America/New_York' where id = $1", [ws.id]);
  });

  await t.test("AC-SOP-012 a deal counts for who owns it now, and a team for who is in it now", async () => {
    await clear();
    await admin.query("delete from deals");
    const targets = [];
    for (const body of [goal(), goal({ subjectId: samId }), forTeam(north), forTeam(south)]) targets.push(ok(await set(olga, body), 201).id);
    const read = async () => {
      const rows = ok(await list(olga)).targets;
      return targets.map((id) => rows.find((row) => row.id === id)?.attained);
    };
    const mine = await deal(raeId, "500", "2026-02-01T12:00:00Z");
    await deal(maxId, "20", "2026-02-02T12:00:00Z");
    await deal(gusId, "3", "2026-02-02T12:00:00Z");
    assert.deepEqual(await read(), ["500.00", "0.00", "520.00", "0.00"]);
    await admin.query("update deals set owner_membership_id = $2 where id = $1", [mine, samId]);
    assert.deepEqual(await read(), ["0.00", "500.00", "20.00", "500.00"]);
    await leave(south, samId);
    assert.deepEqual(await read(), ["0.00", "500.00", "20.00", "0.00"]);
    // A person in two teams counts in both; a member who left still has what they won.
    await join(south, samId);
    await join(north, samId);
    await join(south, gusId);
    assert.deepEqual(await read(), ["0.00", "500.00", "520.00", "503.00"]);
    await admin.query("delete from team_members where team_id = $1", [north]);
    assert.deepEqual((await read())[2], "0.00", "a team without members");
    await join(north, maxId, true);
    await join(north, raeId);
  });

  await t.test("deleting a team removes its targets; a member who leaves keeps theirs", async () => {
    await clear();
    const west = await team("West");
    ok(await set(olga, forTeam(west)), 201);
    const sams = ok(await set(olga, goal({ subjectId: samId })), 201);
    ok(await call("DELETE", T.team, { path: at(T.team, { teamId: west }), as: olga }), 204);
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [samId]);
    assert.deepEqual(await names(olga), ["Sam Rep"]);
    ok(await update(olga, sams.id, { expectedVersion: 1, amount: "5" }));
    await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [samId]);
  });

  await t.test("the database keeps workspaces apart and its own rules", async () => {
    await clear();
    ok(await set(olga, goal()), 201);
    assert.equal((await appRole.query("select * from sales_targets")).rowCount, 0, "nothing without a workspace");
    const inWorkspace = async (id, query, params) => {
      await appRole.query("begin");
      try {
        await appRole.query("select set_config('app.workspace_id', $1, true)", [id]);
        return await appRole.query(query, params);
      } finally {
        await appRole.query("rollback");
      }
    };
    assert.equal((await inWorkspace(ws.id, "select * from sales_targets")).rowCount, 1);
    assert.equal((await inWorkspace(other.id, "select * from sales_targets")).rowCount, 0);
    assert.equal((await inWorkspace(other.id, "delete from sales_targets")).rowCount, 0);
    const insert = (values) => {
      const row = { workspace_id: ws.id, subject_membership_id: samId, subject_team_id: null, period_kind: "QUARTER", period_start: "2026-01-01", metric: "WON_VALUE", amount: "5", created_by_membership_id: olgaId, ...values };
      return [`insert into sales_targets (${Object.keys(row).join(", ")}) values (${Object.keys(row).map((_, i) => `$${i + 1}`).join(", ")})`, Object.values(row)];
    };
    await inWorkspace(ws.id, ...insert({}));
    await assert.rejects(inWorkspace(other.id, ...insert({})), (error) => error.code === "42501");
    for (const values of [
      { subject_team_id: north }, { subject_membership_id: null }, { period_start: "2026-01-02" }, { period_start: "2026-02-01" }, { period_kind: "YEAR" },
      { metric: "OTHER" }, { amount: "0" }, { metric: "WON_COUNT", amount: "1.5" },
    ]) await assert.rejects(inWorkspace(ws.id, ...insert(values)), (error) => error.code === "23514", JSON.stringify(values));
    await assert.rejects(inWorkspace(ws.id, ...insert({ subject_membership_id: other.memberships[0] })), (error) => error.code === "23503");
    await assert.rejects(appRole.query("truncate sales_targets"), (error) => error.code === "42501");
  });

  await t.test("AC-SOP-013 merged contacts: their quotes point to the survivor, and undo puts them back", async () => {
    const contact = async (lastName) => (await one("insert into contacts (workspace_id, first_name, last_name, email) values ($1, 'Ann', $2, $3) returning id, version", [ws.id, lastName, `${randomUUID()}@example.test`]));
    const [kept, gone] = [await contact("Kept"), await contact("Gone")];
    const { id: dealId } = ok(await call("POST", T.deals, { path: at(T.deals), as: rae, body: { title: "Cold chain", amount: "100", pipelineId: pipeline.id, stageId: stage("New") } }), 201);
    await admin.query("insert into deal_contacts (workspace_id, deal_id, contact_id, is_primary) values ($1, $2, $3, true)", [ws.id, dealId, gone.id]);
    const quote = async () =>
      ok(await call("POST", T.ofDeal, {
        path: at(T.ofDeal, { dealId }), as: rae, headers: { "Idempotency-Key": randomUUID() },
        body: { contactId: gone.id, lines: [{ name: "Installation", quantity: "2", unitPrice: "250" }] },
      }), 201);
    const draft = await quote();
    let sent = await quote();
    sent = ok(await call("POST", T.send, { path: at(T.send, { quoteId: sent.id }), as: rae, body: { expectedVersion: sent.rowVersion } }));
    const pair = { survivorId: kept.id, loserId: gone.id };
    const preview = ok(await call("POST", T.preview, { path: at(T.preview), as: olga, body: pair }));
    assert.deepEqual(preview.counts.find((row) => row.records === "QUOTES")?.count, 2);
    const job = ok(await call("POST", T.merge, {
      path: at(T.merge), as: olga, headers: { "Idempotency-Key": randomUUID().replaceAll("-", "") },
      body: { ...pair, resolution: {}, expectedVersions: { survivor: kept.version, loser: gone.version } },
    }), 202);
    await app.get(Merges).run({ workspaceId: ws.id, jobId: job.id });
    const read = async (quoteId) => ok(await call("GET", T.quote, { path: at(T.quote, { quoteId }), as: olga }));
    for (const before of [draft, sent]) {
      const after = await read(before.id);
      assert.equal(after.contact.id, kept.id);
      assert.deepEqual([after.status, after.subtotal, after.lines, after.sentAt, after.validUntil], [before.status, before.subtotal, before.lines, before.sentAt, before.validUntil], "the rest stays as sent");
    }
    ok(await call("POST", T.undo, { path: at(T.undo, { jobId: job.id }), as: olga }));
    for (const { id } of [draft, sent]) assert.equal((await read(id)).contact.id, gone.id);
  });

  await t.test("AC-SOP-013 an erased workspace keeps no target and no quote; another keeps its own", async () => {
    const [theirs] = other.memberships;
    ok(await call("POST", T.targets, { path: at(T.targets, {}, other.id), as: ned, body: goal({ subjectId: theirs }) }), 201);
    const left = (id) => count("select (select count(*) from sales_targets where workspace_id = $1) + (select count(*) from quotes where workspace_id = $1) + (select count(*) from quote_lines where workspace_id = $1) as count", [id]);
    assert.ok((await left(ws.id)) >= 5);
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now() - interval '40 days', erasure_requested_by = $2, erasure_due_at = now() where id = $1", [ws.id, olgaId]);
    await app.get(WorkspaceErasure).erase(ws.id);
    assert.equal(await left(ws.id), 0);
    assert.equal(await count("select count(*) from workspaces where id = $1", [ws.id]), 0);
    assert.equal(await left(other.id), 1);
  });
});
