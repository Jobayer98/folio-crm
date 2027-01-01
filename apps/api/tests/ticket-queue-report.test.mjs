import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import "reflect-metadata";
import { supportReportQuery } from "@folio/contracts/reports";
import { listTicketsQuery, ticketSorts } from "@folio/contracts/tickets";
import { tickets } from "@folio/database/schema/support";
import { PgDialect, QueryBuilder } from "drizzle-orm/pg-core";
import { ReportsController } from "../dist/analytics/reports-controller.js";
import { SupportSettingsController } from "../dist/support/controller.js";
import { decodeCursor, encodeCursor, fingerprint } from "../dist/support/cursor.js";
import { afterPosition, ticketOrder } from "../dist/support/order.js";
import { arrangeReport, reportColumns, SupportReports } from "../dist/support/report.js";
import { can } from "../dist/tenancy/permissions.js";

const ID = "3c2b1a0f-9e8d-4c7b-8a6f-5e4d3c2b1a0f";
const OTHER = "7b6a5f4e-3d2c-4b1a-9f8e-7d6c5b4a3f2e";
const THIRD = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const WS = "11111111-1111-4111-8111-111111111111";
const AT = "2027-01-04T10:00:00.123456Z";
const DUE = "2027-01-05T09:30:00.000001Z";
const dialect = new PgDialect();
const render = (value) => dialect.sqlToQuery(value);

// The web app's own decisions, run without a browser.
const ts = createRequire(import.meta.url)("typescript");
const urlOf = (path, imports = {}) => {
  const source = readFileSync(new URL(`../../web/${path}`, import.meta.url), "utf8");
  let { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  for (const [name, url] of Object.entries({ "@folio/contracts/tickets": import.meta.resolve("@folio/contracts/tickets"), ...imports })) outputText = outputText.replaceAll(`"${name}"`, `"${url}"`);
  return `data:text/javascript,${encodeURIComponent(outputText)}`;
};
const { defaultFilters, listQuery, readFilters, ticketViews, viewFilters, viewOf, writeFilters } = await import(
  urlOf("features/tickets/filters.ts", { "../../lib/record-id": urlOf("lib/record-id.ts") })
);
const { runningAfterMiss } = await import(urlOf("features/tickets/target-words.ts"));
const { assigneeName, bothTargets, metText } = await import(urlOf("features/reports/support-figures.ts"));

test("AC-SUP-009 the API filters by status, priority, assignee and team together, and sorts by time left", () => {
  const query = { status: "PENDING", priority: "HIGH", assignee: ID, teamId: OTHER, sort: "timeLeft" };
  assert.deepEqual(listTicketsQuery.parse(query), query);
  for (const sort of ["timeleft", "time-left", "TIMELEFT", "", "dueAt"]) assert.equal(listTicketsQuery.safeParse({ sort }).success, false, sort);
});

test("AC-SUP-009 the least time left comes first, and tickets without a running target last", () => {
  const { sql } = new QueryBuilder().select({ id: tickets.id }).from(tickets).orderBy(...ticketOrder.timeLeft).toSQL();
  assert.match(sql, /order by least\("tickets"\."first_response_due_at", "tickets"\."resolution_due_at"\) asc nulls last, "tickets"\."created_at" desc, "tickets"\."id" desc$/);
  for (const sort of ticketSorts) assert.match(render(ticketOrder[sort].at(-1)).sql, /"id"/, `${sort} ends with the ID, so pages never overlap`);
});

test("AC-SUP-009 the next page goes on after the last ticket, with or without a due time", () => {
  const position = { rank: 1, at: AT, id: ID };
  const withDue = render(afterPosition("timeLeft", { ...position, due: DUE }));
  assert.match(withDue.sql, /^\(least\(.*\) > \$1::timestamptz or least\(.*\) is null or \(least\(.*\) = \$2::timestamptz and \(.*\) < \(\$3::timestamptz, \$4::uuid\)\)\)$/);
  assert.deepEqual(withDue.params, [DUE, DUE, AT, ID]);
  for (const due of [null, undefined]) {
    const without = render(afterPosition("timeLeft", { ...position, due }));
    assert.match(without.sql, /^\(least\(.*\) is null and \(.*\) < \(\$1::timestamptz, \$2::uuid\)\)$/, "only the rest of those without one");
    assert.deepEqual(without.params, [AT, ID]);
  }
  assert.match(render(afterPosition("newest", position)).sql, / < \(/);
  assert.match(render(afterPosition("oldest", position)).sql, / > \(/);
  assert.deepEqual(render(afterPosition("priority", position)).params, [1, AT, ID]);
});

test("AC-SUP-009 a cursor carries the due time, and a forged one never reaches the query", () => {
  const filter = fingerprint({ sort: "timeLeft" });
  for (const due of [DUE, null]) {
    const position = { rank: 0, at: AT, id: ID, due };
    assert.deepEqual(decodeCursor(encodeCursor(WS, filter, position), WS, filter), position);
  }
  for (const due of ["", "now()", "2027-02-30T10:00:00.000000Z", "2027-01-05", 7, {}, false]) {
    const cursor = encodeCursor(WS, filter, { rank: 0, at: AT, id: ID, due });
    assert.throws(() => decodeCursor(cursor, WS, filter), (error) => error.getStatus() === 400, JSON.stringify(due));
  }
});

const read = (text) => readFilters(new URLSearchParams(text));

test("AC-SUP-009 a view is a set of filters, and each address leads back to what it was made from", () => {
  for (const view of ticketViews) {
    assert.equal(viewOf(viewFilters[view]), view);
    const filters = { ...defaultFilters, ...viewFilters[view] };
    assert.deepEqual(read(writeFilters(filters)), filters, view);
  }
  const own = { status: "PENDING", priority: "URGENT", assignee: ID, team: "mine", sort: "oldest" };
  assert.equal(viewOf(own), null);
  assert.deepEqual(read(writeFilters(own)), own);
  for (const change of [{ status: "ALL" }, { assignee: "me" }, { assignee: "" , team: OTHER }, { status: "NEW", assignee: "", team: "" }, { team: "mine" }]) {
    const filters = { ...defaultFilters, ...change };
    assert.deepEqual(read(writeFilters(filters)), filters, JSON.stringify(change));
  }
  assert.equal(writeFilters(defaultFilters), "", "the plain list has a plain address");
  for (const view of ticketViews) {
    const filters = { ...defaultFilters, ...viewFilters[view] };
    assert.deepEqual(readFilters(new URLSearchParams(writeFilters(filters, "open")), "open"), filters, `${view}, for a demo visitor`);
  }
  assert.deepEqual(readFilters(new URLSearchParams(""), "open"), { ...defaultFilters, ...viewFilters.open }, "a demo visitor starts with everybody's");
  assert.equal(defaultFilters.sort, "timeLeft");
  assert.deepEqual(read("view=team"), { ...defaultFilters, ...viewFilters.team }, "older links still work");
});

test("AC-SUP-009 a broken address shows the default, and never asks the server for something it refuses", () => {
  for (const text of ["view=everything", "priority=SOON&sort=dueAt", "view="]) assert.deepEqual(read(text), defaultFilters, text);
  assert.deepEqual(read("status=LATE&assignee=nobody&team=x"), { ...defaultFilters, ...viewFilters.open });
  assert.equal(read(`assignee=${ID.toUpperCase()}`).assignee, ID);
  for (const text of ["", "view=closed", "status=ALL&assignee=me&team=mine&priority=LOW&sort=oldest", `assignee=${ID}&team=${OTHER}`, "assignee='--&team=%00"]) {
    assert.equal(listTicketsQuery.safeParse(listQuery(read(text))).success, true, text);
  }
});

test("TC-SUP-004 a row with a missed target also says how long the other one has", () => {
  const running = { state: "RUNNING", targetMinutes: 240, usedSeconds: 3600, dueAt: "2027-01-18T18:00:00.000Z", breachedAt: null };
  const missed = { state: "STOPPED", targetMinutes: 60, usedSeconds: 7200, dueAt: null, breachedAt: "2027-01-18T11:00:00.000Z" };
  const ticket = { firstRespondedAt: "x", firstResponse: missed, resolution: running };
  assert.deepEqual(runningAfterMiss(ticket), { tone: "neutral", text: "Solution: 3 h left" });
  assert.equal(runningAfterMiss({ ...ticket, firstResponse: { ...missed, breachedAt: null } }), null, "nothing was missed");
  assert.equal(runningAfterMiss({ ...ticket, firstResponse: { ...missed, state: "RUNNING" } }), null, "the missed reply is still owed, and comes first");
  assert.equal(runningAfterMiss({ ...ticket, resolution: { ...running, state: "PAUSED", dueAt: null } }), null);
  assert.equal(runningAfterMiss({ ...ticket, resolution: { ...running, breachedAt: running.dueAt } }), null, "both are missed");
  assert.equal(runningAfterMiss({ ...ticket, firstResponse: null, resolution: null }), null);
});

test("AC-SUP-010 a report needs a real period of at most 366 days, and nothing else", () => {
  const period = { from: "2027-01-01", to: "2027-01-31" };
  assert.deepEqual(supportReportQuery.parse(period), period);
  const ok = (query) => supportReportQuery.safeParse(query).success;
  assert.equal(ok({ from: "2027-01-01", to: "2027-01-01" }), true);
  assert.deepEqual([ok({ from: "2026-01-01", to: "2027-01-01" }), ok({ from: "2026-01-01", to: "2027-01-02" })], [true, false], "366 days and one more");
  for (const query of [{}, { from: period.from }, { to: period.to }, { from: period.to, to: period.from }, { ...period, to: "2027-02-30" }, { ...period, from: ["2027-01-01", "2027-01-02"] }, { ...period, assignee: ID }]) assert.equal(ok(query), false, JSON.stringify(query));
});

const row = (change) => ({ grouping: "ALL", priority: null, assignee: null, tickets: 1, answered: 0, answerMinutes: null, answerMet: 0, answerMissed: 0, resolved: 0, resolveMinutes: null, resolveMet: 0, resolveMissed: 0, ...change });

test("AC-SUP-010 the figures follow the counted tickets, with rates only where something is decided", () => {
  const report = arrangeReport(
    [
      row({ tickets: 7, answered: 5, answerMinutes: 42.5, answerMet: 2, answerMissed: 1, resolved: 3, resolveMinutes: 600, resolveMet: 3, resolveMissed: 1 }),
      row({ grouping: "PRIORITY", priority: "HIGH", tickets: 7, answerMet: 2, answerMissed: 1 }),
    ],
    new Map(),
  );
  assert.deepEqual(report.totals, {
    tickets: 7,
    firstResponse: { count: 5, medianMinutes: 42.5, met: 2, missed: 1, metRate: 0.6667 },
    resolution: { count: 3, medianMinutes: 600, met: 3, missed: 1, metRate: 0.75 },
    slaMetRate: 0.7143,
  });
  assert.deepEqual(report.byPriority.map(({ priority, tickets }) => [priority, tickets]), [["URGENT", 0], ["HIGH", 7], ["NORMAL", 0], ["LOW", 0]], "every priority, also one without tickets");
  const [urgent, high] = report.byPriority;
  assert.deepEqual([urgent.slaMetRate, urgent.firstResponse.metRate, urgent.firstResponse.medianMinutes], [null, null, null], "nothing decided is no zero");
  assert.deepEqual([high.resolution.metRate, high.slaMetRate], [null, 0.6667]);
  assert.equal(arrangeReport([row({ answerMissed: 2 })], new Map()).totals.slaMetRate, 0, "all missed is zero");
});

test("AC-SUP-010 assignees by tickets, then by name, with the unassigned last", () => {
  const of = (assignee, count) => row({ grouping: "ASSIGNEE", assignee, tickets: count });
  const names = new Map([[ID, { name: "Priya" }], [OTHER, { name: "amara" }]]);
  const { byAssignee, totals } = arrangeReport([of(null, 9), of(ID, 2), of(THIRD, 3), of(OTHER, 2)], names);
  assert.deepEqual(byAssignee.map(({ membershipId, name, tickets: count }) => [membershipId, name, count]), [[THIRD, "Unknown member", 3], [OTHER, "amara", 2], [ID, "Priya", 2], [null, null, 9]]);
  assert.equal(totals.tickets, 0, "a missing total is none");
  assert.deepEqual(byAssignee.map(assigneeName), ["Unknown member", "amara", "Priya", "Unassigned"]);
});

test("AC-SUP-010 what counts as met and as missed; a miss needs no target, or another priority would hide it", () => {
  const sql = Object.fromEntries(Object.entries(reportColumns).map(([name, column]) => [name, render(column).sql.replaceAll('"tickets".', "").replaceAll('"', "")]));
  assert.match(sql.answerMet, /first_response_target_minutes is not null and first_responded_at is not null and first_response_breached_at is null/);
  assert.match(sql.answerMissed, /filter \(where \(first_response_breached_at is not null or first_response_due_at <= statement_timestamp\(\)\)\)/);
  assert.match(sql.resolveMet, /resolution_target_minutes is not null and resolved_at is not null and resolution_breached_at is null/);
  assert.match(sql.resolveMissed, /filter \(where \(resolution_breached_at is not null or resolution_due_at <= statement_timestamp\(\)\)\)/);
  assert.match(sql.answerMinutes, /percentile_cont\(0\.5\).*first_responded_at - created_at/);
  assert.match(sql.resolveMinutes, /percentile_cont\(0\.5\).*resolved_at - created_at/);
});

// The report's statement as it is sent, without a database that runs it.
const { drizzle } = createRequire(fileURLToPath(new URL("../../../packages/database/package.json", import.meta.url)))("drizzle-orm/pg-proxy");
const TEAM = "22222222-2222-4222-8222-222222222222";
const noFigures = [0, 0, null, 0, 0, 0, null, 0, 0];

async function reported(role, groups = [["ALL", null, null, ...noFigures]]) {
  const asked = [];
  const tx = drizzle(async (sql, params) => {
    asked.push(sql.replace(/\$(\d+)/g, (_, place) => `'${params[place - 1]}'`));
    if (/from "workspaces"/.test(sql)) return { rows: [["Acme", "USD", null, "America/New_York", null, "ACTIVE", null, null]] };
    if (/from "team_members" inner join "teams"/.test(sql)) return { rows: [[TEAM, "Help desk"]] };
    return { rows: /grouping sets/.test(sql) ? groups : [] };
  });
  const contexts = [];
  const database = {
    run: (context, work) => {
      contexts.push(context);
      return work(tx);
    },
  };
  const named = [];
  const members = {
    describeMembers: async (_actor, ids) => {
      named.push(...ids);
      return new Map(ids.map((id) => [id, { name: "Priya" }]));
    },
  };
  const report = await new SupportReports(database, members).read({ workspaceId: WS, membershipId: ID, userId: OTHER, role }, { from: "2027-01-01", to: "2027-01-31" });
  return { report, contexts, named, statement: asked.find((sql) => /grouping sets/.test(sql)) };
}

test("AC-SUP-008 the report counts one workspace's tickets, and a Rep's only those they can see", async () => {
  const rep = await reported("REP");
  assert.deepEqual(rep.contexts, [{ workspaceId: WS }]);
  assert.ok(rep.statement.includes(`"tickets"."workspace_id" = '${WS}'`));
  assert.ok(rep.statement.includes(`("tickets"."assignee_membership_id" = '${ID}' or "tickets"."team_id" in ('${TEAM}') or "tickets"."requester_contact_id" in (select "id" from "contacts"`), rep.statement);
  const owner = await reported("OWNER");
  assert.ok(owner.statement.includes(`"tickets"."workspace_id" = '${WS}'`));
  assert.doesNotMatch(owner.statement, /"requester_contact_id" in/);
});

test("AC-SUP-010 the report covers whole days of the workspace, and tells its groups apart", async () => {
  const { report, named, statement } = await reported("OWNER", [
    ["ALL", null, null, 3, 0, null, 0, 0, 0, null, 0, 0],
    ["PRIORITY", "HIGH", null, 3, 0, null, 0, 0, 0, null, 0, 0],
    ["ASSIGNEE", null, null, 1, 0, null, 0, 0, 0, null, 0, 0],
    ["ASSIGNEE", null, THIRD, 2, 0, null, 0, 0, 0, null, 0, 0],
  ]);
  assert.ok(statement.includes(`"tickets"."created_at" >= ('2027-01-01'::date::timestamp at time zone 'America/New_York'::text) and "tickets"."created_at" < (('2027-01-31'::date + 1)::timestamp at time zone 'America/New_York'::text)`), statement);
  assert.match(statement, /case grouping\("priority", "assignee_membership_id"\) when 3 then 'ALL' when 1 then 'PRIORITY' else 'ASSIGNEE' end/);
  assert.match(statement, /group by grouping sets \(\(\), \("tickets"\."priority"\), \("tickets"\."assignee_membership_id"\)\)$/);
  assert.deepEqual([report.timezone, report.totals.tickets, report.byPriority[1].tickets], ["America/New_York", 3, 3]);
  assert.deepEqual(report.byAssignee.map(({ membershipId, name, tickets: count }) => [membershipId, name, count]), [[THIRD, "Priya", 2], [null, null, 1]]);
  assert.deepEqual(named, [THIRD], "the unassigned group asks for no name");
});

test("AC-SUP-010 shares in words keep the numbers behind them", () => {
  const percent = (share) => `${Math.round(share * 100)}%`;
  assert.equal(metText({ count: 9, medianMinutes: 1, met: 8, missed: 2, metRate: 0.8 }, percent), "80% (8 of 10)");
  assert.equal(metText({ count: 9, medianMinutes: 1, met: 0, missed: 0, metRate: null }, percent), "—");
  assert.deepEqual(bothTargets({ firstResponse: { met: 1, missed: 2 }, resolution: { met: 3, missed: 4 } }), { met: 4, missed: 6 });
});

const required = (controller, method) => Reflect.getMetadata("folio:permission", controller.prototype[method]);

test("AC-SUP-011 reading and changing targets and hours takes sla.manage, which Managers and Reps lack", () => {
  for (const method of ["get", "saveTargets", "saveHours"]) assert.deepEqual([required(SupportSettingsController, method)].flat(), ["sla.manage"], method);
  for (const role of ["MANAGER", "REP"]) assert.equal(can({ role }, "sla.manage"), false, role);
});

test("AC-SUP-008 the report takes tickets.read, which goes with the Support module", () => {
  assert.deepEqual([required(ReportsController, "supportReport")].flat(), ["tickets.read"]);
  assert.equal(can({ role: "REP" }, "tickets.read"), true);
  assert.equal(can({ role: "OWNER", closed: new Map([["support", "PLAN"]]) }, "tickets.read"), false);
  assert.equal(can({ role: "CUSTOM", grants: new Map([["deals.read", null]]) }, "tickets.read"), false);
});
