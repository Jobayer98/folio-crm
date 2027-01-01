import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { storeQuarter } from "./team-report-figures.mjs";

const ws = "/api/v1/workspaces/{workspaceId}";

// The report's figures from a real database, against a quarter worked out by hand.
test("TC-ANL-009 the team report's figures", async (t) => {
  const { admin, appRole, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_team_report_test");
  const people = {};
  for (const name of ["Olive", "Mina", "Rae", "Otto", "Dana", "Gone"]) people[name] = await user(name);
  const { id, memberships } = await workspace("Fernhill", [
    { user: people.Olive, role: "OWNER" },
    { user: people.Mina, role: "MANAGER" },
    { user: people.Rae, role: "REP" },
    { user: people.Otto, role: "REP" },
    { user: people.Dana, role: "REP", status: "DEACTIVATED" },
    { user: people.Gone, role: "REP", status: "DEACTIVATED" },
  ]);
  const [olive, mina, rae, otto, dana] = memberships;
  const other = await workspace("Harbour", [{ user: people.Otto, role: "OWNER" }]);
  await admin.query("update workspaces set timezone = 'America/New_York', currency = 'USD'");
  const team = async (name, members) => {
    const { rows } = await admin.query("insert into teams (workspace_id, name) values ($1, $2) returning id", [id, name]);
    for (const [member, leads] of members) await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [id, rows[0].id, member, leads]);
    return rows[0].id;
  };
  const north = await team("North", [[mina, true], [rae, false]]);
  const south = await team("South", [[otto, false]]);
  await storeQuarter(admin, { workspaceId: id, rae, otto, mina, dana });

  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const quarter = { from: "2026-01-01", to: "2026-03-31" };
  const ask = (as, query, { workspaceId = id, contract = true } = {}) =>
    call("GET", `${ws}/reports/team`, { path: `/api/v1/workspaces/${workspaceId}/reports/team?${new URLSearchParams(query)}`, as, contract });
  const rows = async (as, query = quarter) => {
    const answer = await ask(as, query);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return Object.fromEntries(answer.body.data.members.map(({ membershipId, name, ...row }) => [name, row]));
  };

  await t.test("AC-ANL-036 an Owner reads every member's quarter", async () => {
    const answer = await ask(people.Olive, quarter);
    assert.deepEqual(answer.body.data.period, { ...quarter, timezone: "America/New_York" });
    assert.equal(answer.body.data.currency, "USD");
    assert.deepEqual(answer.body.data.members.map((row) => row.name), ["Dana", "Mina", "Olive", "Otto", "Rae"], "a deactivated member only with figures");
    const found = await rows(people.Olive);
    assert.deepEqual(found.Rae, {
      active: true,
      leads: { assigned: 4, converted: 2, conversionRate: 0.25 },
      deals: { won: 2, wonValue: "400.50", lost: 1, winRate: 0.6667 },
      activities: { total: 3, calls: 1, emails: 1, meetings: 0, notes: 1 },
      tasks: { completed: 1, overdue: 3 },
      medianFirstResponseMinutes: 20,
    });
    assert.deepEqual(found.Otto, {
      active: true,
      leads: { assigned: 2, converted: 1, conversionRate: 0.5 },
      deals: { won: 0, wonValue: "0.00", lost: 1, winRate: 0 },
      activities: { total: 4, calls: 4, emails: 0, meetings: 0, notes: 0 },
      tasks: { completed: 0, overdue: 0 },
      medianFirstResponseMinutes: 60,
    });
    assert.deepEqual([found.Dana.active, found.Dana.deals.wonValue, found.Dana.deals.winRate], [false, "50.00", 1]);
    assert.deepEqual([found.Mina.leads.conversionRate, found.Mina.deals.winRate, found.Mina.medianFirstResponseMinutes], [null, null, null]);
  });

  await t.test("AC-ANL-037 AC-ANL-038 a Manager reads their team, and no number says what is hidden", async () => {
    const found = await rows(people.Mina);
    assert.deepEqual(Object.keys(found), ["Mina", "Rae"]);
    // The lead that moved to Otto, its note and its task are out of the Manager's sight, and so is Rae's own mailbox.
    assert.deepEqual(found.Rae, {
      active: true,
      leads: { assigned: 3, converted: 2, conversionRate: 0.3333 },
      deals: { won: 2, wonValue: "400.50", lost: 1, winRate: 0.6667 },
      activities: { total: 2, calls: 1, emails: 1, meetings: 0, notes: 0 },
      tasks: { completed: 1, overdue: 2 },
      medianFirstResponseMinutes: null,
    });
  });

  await t.test("AC-ANL-037 a Rep reads only their own row, whatever team they ask for", async () => {
    const found = await rows(people.Rae);
    assert.deepEqual(Object.keys(found), ["Rae"]);
    assert.deepEqual([found.Rae.leads.assigned, found.Rae.tasks.overdue, found.Rae.activities.total, found.Rae.medianFirstResponseMinutes], [3, 3, 2, 20]);
    assert.deepEqual(await rows(people.Rae, { ...quarter, teamId: south }), {});
  });

  await t.test("AC-ANL-037 a team keeps its own members, and an unknown one is 404", async () => {
    assert.deepEqual(Object.keys(await rows(people.Olive, { ...quarter, teamId: north })), ["Mina", "Rae"]);
    assert.deepEqual(Object.keys(await rows(people.Olive, { ...quarter, teamId: south })), ["Otto"]);
    assert.deepEqual(await rows(people.Mina, { ...quarter, teamId: south }), {}, "a team the Manager does not lead");
    assert.equal((await ask(people.Olive, { ...quarter, teamId: "00000000-0000-4000-8000-000000000001" })).status, 404);
  });

  await t.test("AC-ANL-039 a day ends at midnight in the workspace, also when the clocks change", async () => {
    assert.equal((await rows(people.Olive, { from: "2026-03-08", to: "2026-03-08" })).Otto.activities.calls, 2);
    assert.equal((await rows(people.Olive, { from: "2026-03-07", to: "2026-03-07" })).Otto.activities.calls, 1);
    assert.equal((await rows(people.Olive, { from: "2026-03-09", to: "2026-03-09" })).Otto.activities.calls, 1);
  });

  await t.test("AC-ANL-039 an empty period has a row of zeros for each active member", async () => {
    const found = await rows(people.Olive, { from: "2020-01-01", to: "2020-01-31" });
    assert.deepEqual(Object.keys(found), ["Mina", "Olive", "Otto", "Rae"]);
    assert.deepEqual(found.Rae, {
      active: true,
      leads: { assigned: 0, converted: 0, conversionRate: null },
      deals: { won: 0, wonValue: "0.00", lost: 0, winRate: null },
      activities: { total: 0, calls: 0, emails: 0, meetings: 0, notes: 0 },
      tasks: { completed: 0, overdue: 0 },
      medianFirstResponseMinutes: null,
    });
  });

  await t.test("AC-ANL-039 wrong periods, strangers and too many questions are refused", async () => {
    for (const query of [{}, { from: "2026-01-01" }, { from: "2026-03-31", to: "2026-01-01" }, { from: "2026-02-30", to: "2026-03-01" }, { from: "2025-01-01", to: "2026-03-31" }, { ...quarter, teamId: "x" }, { ...quarter, more: "1" }]) {
      assert.equal((await ask(people.Olive, query, { contract: false })).status, 400, JSON.stringify(query));
    }
    assert.equal((await ask(undefined, quarter)).status, 401);
    assert.equal((await ask(people.Rae, quarter, { workspaceId: other.id })).status, 404);
    assert.deepEqual((await ask(people.Otto, quarter, { workspaceId: other.id })).body.data.members.map((row) => row.leads.assigned), [0], "another workspace has its own figures");
    await redisCommand("FLUSHALL");
    const answers = [];
    for (let asked = 0; asked < 31; asked += 1) answers.push((await ask(people.Olive, quarter)).status);
    assert.deepEqual([answers.slice(0, 30).every((status) => status === 200), answers[30]], [true, 429]);
  });

  await t.test("AC-ANL-036 the export holds the same figures, for those who may export", async () => {
    const body = { entity: "TEAM_REPORT", columns: ["member", "leadsAssigned", "conversionRate", "wonValue", "winRate", "tasksOverdue", "firstResponse"], report: quarter };
    const session = await fetch(`${await app.getUrl()}/api/v1/auth/csrf`);
    const send = async (as, input) =>
      fetch(`${await app.getUrl()}/api/v1/workspaces/${id}/exports`, {
        method: "POST",
        headers: { Cookie: `${session.headers.get("set-cookie").split(";")[0]}; ${as.cookie}`, "Content-Type": "application/json", Origin: process.env.WEB_ORIGIN, "X-CSRF-Token": token },
        body: JSON.stringify(input),
      });
    const token = (await session.json()).data.token;
    const answer = await send(people.Olive, body);
    assert.equal(answer.status, 200);
    assert.match(answer.headers.get("content-disposition"), /filename="team-report-\d{4}-\d\d-\d\d\.csv"/);
    const lines = (await answer.text()).trim().split("\r\n");
    assert.equal(lines.length, 6);
    assert.ok(lines.includes("Rae,4,25,400.50,USD,66.67,3,20"), lines.join("\n"));
    assert.equal((await send(people.Olive, { ...body, report: undefined })).status, 400);
    assert.equal((await send(people.Rae, body)).status, 403);
    assert.equal(Number((await admin.query("select count(*) from audit_logs where action like 'export%' and workspace_id = $1", [id])).rows[0].count), 1);
  });

  await t.test("AC-ANL-036 every new owner is kept, and the migration finds the same ones in the audit log", async () => {
    const lead = async (as, lastName, owner) => {
      const { status, body } = await call("POST", `${ws}/leads`, { path: `/api/v1/workspaces/${id}/leads`, as, body: { lastName, email: `${lastName.toLowerCase()}@new.example.test`, ownerMembershipId: owner } });
      assert.equal(status, 201, JSON.stringify(body));
      return body.data;
    };
    const assign = (made, owner) => call("POST", `${ws}/leads/{leadId}/assign`, { path: `/api/v1/workspaces/${id}/leads/${made.id}/assign`, as: people.Olive, body: { ownerMembershipId: owner, expectedVersion: made.version } });
    const made = await lead(people.Olive, "Fresh", rae);
    await lead(people.Olive, "Steady", otto);
    const answer = await assign(made, otto);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal((await assign(answer.body.data, otto)).status, 200, "the same owner again is no new assignment");
    const kept = async () =>
      (
        await admin.query(
          `select l.last_name, a.owner_membership_id from lead_assignments a join leads l on l.id = a.lead_id
           where l.email like '%@new.example.test' order by l.last_name, a.assigned_at, a.id`,
        )
      ).rows.map((row) => [row.last_name, row.owner_membership_id]);
    const live = [["Fresh", rae], ["Fresh", otto], ["Steady", otto]];
    assert.deepEqual(await kept(), live);

    await admin.query("delete from lead_assignments");
    const statements = readFileSync(new URL("../../../packages/database/migrations/0107_team_report.sql", import.meta.url), "utf8").split("--> statement-breakpoint").filter((text) => /^\s*(--.*\n)?INSERT INTO/.test(text));
    assert.equal(statements.length, 2);
    for (const statement of statements) await admin.query(statement);
    assert.deepEqual(await kept(), live);
    const { rows } = await admin.query("select last_name from leads l where not exists (select from lead_assignments a where a.lead_id = l.id and a.owner_membership_id = l.owner_membership_id)");
    assert.deepEqual(rows, [], "a lead that the log does not explain has its owner now");
  });

  await t.test("the app adds and reads assignments of its own workspace, and changes none", async () => {
    const as = async (workspaceId, query) => {
      await appRole.query("begin");
      try {
        await appRole.query("select set_config('app.workspace_id', $1, true)", [workspaceId]);
        return await appRole.query(query);
      } finally {
        await appRole.query("rollback");
      }
    };
    assert.ok((await as(id, "select * from lead_assignments")).rows.length > 5);
    assert.equal((await as(other.id, "select * from lead_assignments")).rows.length, 0);
    await assert.rejects(as(id, "update lead_assignments set assigned_at = now()"), /permission denied/);
    await assert.rejects(as(id, "delete from lead_assignments"), /permission denied/);
    await assert.rejects(as(other.id, `insert into lead_assignments (workspace_id, lead_id, owner_membership_id) select '${id}', gen_random_uuid(), '${olive}'`), /row-level security/);
  });
});
