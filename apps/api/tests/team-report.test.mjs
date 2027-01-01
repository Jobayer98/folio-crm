import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createExportInput } from "@folio/contracts/data-transfer";
import { teamReportColumns, teamReportColumnsFor, teamReportQuery } from "@folio/contracts/reports";
import { TeamReportExport } from "../dist/analytics/export.js";
import { ReportsController } from "../dist/analytics/reports-controller.js";
import { TeamReports, rate, teamReportCells, teamReportFields, teamRows } from "../dist/analytics/team-report.js";
import { ConversationReports } from "../dist/communication/reports.js";
import { exportLayout } from "../dist/data-transfer/export-format.js";
import { EngagementReports } from "../dist/engagement/reports.js";
import { LeadsErasure } from "../dist/leads/erasure.js";
import { leadAssigned } from "../dist/leads/events.js";
import { LeadReports } from "../dist/leads/reports.js";
import { SalesReports } from "../dist/sales/reports.js";
import { declaredPermissions, partOf } from "../dist/tenancy/pipeline.js";
import { membersInReport, reportMembers } from "../dist/tenancy/scope.js";

// TC-ANL-009, the part that needs no database: scope, definitions as the statements state them, rates, rows, input and
// export. The figures against stored fixtures and the page belong to the integration and browser parts.
const { drizzle } = createRequire(fileURLToPath(new URL("../../../packages/database/package.json", import.meta.url)))("drizzle-orm/pg-proxy");

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [workspace, owner, manager, rep, other, team, user, lead] = [1, 2, 3, 4, 5, 6, 7, 8].map(id);
const actor = (role, membershipId, extra = {}) => ({ workspaceId: workspace, membershipId, userId: user, role, ...extra });
const period = { from: "2026-10-01", to: "2026-12-31" };
const settings = ["Acme", "USD", null, "America/New_York", null, "ACTIVE", null, null];

/** A database that answers each statement by the first matching pattern and keeps what was asked. */
function scripted(...answers) {
  const asked = [];
  const tx = drizzle(async (sql, params) => {
    asked.push({ sql, params });
    const found = answers.find(([pattern]) => pattern.test(sql));
    return { rows: found ? found[1] : [] };
  });
  return { asked, tx, database: { run: (_context, work) => work(tx) } };
}
const settingsAnswer = [/from "workspaces"/, [settings]];
/** Which members a Manager's teams have. */
const teamAnswer = [/select distinct "membership_id" from "team_members"/, [[manager], [rep]]];
const statement = (asked, pattern) => asked.find(({ sql }) => pattern.test(sql));
/** The statement as it runs, with each parameter in its place, so that a test sees which value goes where. */
const written = ({ sql, params }) => sql.replace(/\$(\d+)/g, (_, place) => `'${params[place - 1]}'`);
const zone = "'America/New_York'::text";
const periodStart = `('2026-10-01'::date::timestamp at time zone ${zone})`;
const periodEnd = `(('2026-12-31'::date + 1)::timestamp at time zone ${zone})`;
const within = (column) => `${column} >= ${periodStart} and ${column} < ${periodEnd}`;

const all = [
  { membershipId: owner, active: true },
  { membershipId: manager, active: true },
  { membershipId: rep, active: true },
  { membershipId: other, active: false },
];
const idsOf = (rows) => rows.map((row) => row.membershipId);

test("TC-ANL-009 AC-ANL-037 whose rows a report has", () => {
  assert.deepEqual(idsOf(membersInReport(all, [null, null], null)), [owner, manager, rep, other], "everyone for Owners and Admins");
  assert.deepEqual(idsOf(membersInReport(all, [[manager, rep], [manager, rep]], null)), [manager, rep], "a Manager's teams");
  assert.deepEqual(idsOf(membersInReport(all, [[rep]], null)), [rep], "a Rep alone");
  assert.deepEqual(idsOf(membersInReport(all, [[rep], null], null)), [owner, manager, rep, other], "any read that reaches everyone");
  assert.deepEqual(membersInReport(all, [], null), [], "no read permission reaches nobody");
  assert.deepEqual(membersInReport(all, [[]], null), []);
  assert.deepEqual(idsOf(membersInReport(all, [null], [rep, id(99)])), [rep], "a team narrows, and never adds a stranger");
  assert.deepEqual(membersInReport(all, [[rep]], [other]), [], "a team never widens the reach");
  assert.deepEqual(membersInReport(all, [null], []), [], "an empty team");
  assert.deepEqual(membersInReport(all, [[id(99)]], null), [], "someone of another workspace");
});

const memberRows = [[/from "workspace_memberships"/, [[owner, "ACTIVE"], [manager, "ACTIVE"], [rep, "ACTIVE"], [other, "DEACTIVATED"]]]];
const reads = ["leads.read", "deals.read"];
test("TC-ANL-009 AC-ANL-037 each role's reach is read from Tenancy", async () => {
  const rows = async (who, teamId, ...answers) => {
    const { tx } = scripted(...answers, teamAnswer, ...memberRows);
    return idsOf(await reportMembers(tx, who, reads, teamId));
  };
  assert.equal((await rows(actor("OWNER", owner))).length, 4);
  assert.equal((await rows(actor("ADMIN", owner))).length, 4);
  assert.deepEqual(await rows(actor("MANAGER", manager)), [manager, rep]);
  assert.deepEqual(await rows(actor("REP", rep)), [rep]);
  assert.deepEqual(await rows(actor("CUSTOM", rep, { grants: new Map() })), [], "a custom role without a read");
  assert.deepEqual(await rows(actor("CUSTOM", rep, { grants: new Map([["deals.read", "OWN"]]) })), [rep]);
  assert.equal((await rows(actor("CUSTOM", rep, { grants: new Map([["leads.read", "ALL"]]) }))).length, 4);
  const teamOf = [/^select "membership_id" from "team_members"/, [[rep], [other]]];
  const named = [/from "teams"/, [[team, "North"]]];
  assert.deepEqual(await rows(actor("OWNER", owner), team, teamOf, named), [rep, other]);
  assert.deepEqual(await rows(actor("MANAGER", manager), team, teamOf, named), [rep], "the other member is not in the Manager's teams");
  await assert.rejects(rows(actor("OWNER", owner), team, teamOf), (error) => error.getStatus() === 404, "an unknown or foreign team");
});

test("TC-ANL-009 AC-ANL-036 rates: a share to four decimals, none of nothing", () => {
  assert.equal(rate(0, 0), null);
  assert.equal(rate(0, 5), 0);
  assert.equal(rate(5, 5), 1);
  assert.equal(rate(1, 3), 0.3333);
  assert.equal(rate(2, 3), 0.6667);
});

const names = new Map([[owner, "Zoë Owner"], [manager, "ana Manager"], [rep, "Ben Rep"], [other, "Cy Left"]]);
const nothing = { leads: new Map(), deals: new Map(), activities: new Map(), tasks: new Map(), firstResponses: new Map() };
test("TC-ANL-009 AC-ANL-036 rows join each owner's figures", () => {
  const rows = teamRows(all, names, {
    leads: new Map([[rep, { assigned: 4, assignedConverted: 1, converted: 6 }]]),
    deals: new Map([[rep, { won: 2, wonValue: "1500.50", lost: 1 }], [manager, { won: 0, wonValue: "0.00", lost: 2 }]]),
    activities: new Map([[rep, { calls: 1, emails: 2, meetings: 3, notes: 4 }]]),
    tasks: new Map([[rep, { completed: 5, overdue: 1 }]]),
    firstResponses: new Map([[rep, 12.5]]),
  });
  assert.deepEqual(rows.map((row) => row.name), ["ana Manager", "Ben Rep", "Zoë Owner"], "by name, whatever the case; a deactivated member without figures is left out");
  assert.deepEqual(rows[1], {
    membershipId: rep,
    name: "Ben Rep",
    active: true,
    // Six conversions of leads assigned earlier too never make a rate above one.
    leads: { assigned: 4, converted: 6, conversionRate: 0.25 },
    deals: { won: 2, wonValue: "1500.50", lost: 1, winRate: 0.6667 },
    activities: { total: 10, calls: 1, emails: 2, meetings: 3, notes: 4 },
    tasks: { completed: 5, overdue: 1 },
    medianFirstResponseMinutes: 12.5,
  });
  assert.equal(rows[0].deals.winRate, 0, "only lost deals are a rate of zero");
  assert.deepEqual(rows[2].leads, { assigned: 0, converted: 0, conversionRate: null });
  assert.deepEqual(rows[2].deals, { won: 0, wonValue: "0.00", lost: 0, winRate: null }, "nothing closed is no rate");
});

test("TC-ANL-009 AC-ANL-039 an empty period keeps the active members; a deactivated one shows only for what they did", () => {
  assert.deepEqual(idsOf(teamRows(all, names, nothing)), [manager, rep, owner]);
  const shows = (figures) => idsOf(teamRows([all[3]], names, { ...nothing, ...figures })).length === 1;
  assert.ok(!shows({}));
  assert.ok(shows({ deals: new Map([[other, { won: 0, wonValue: "0.00", lost: 1 }]]) }));
  assert.ok(shows({ leads: new Map([[other, { assigned: 0, assignedConverted: 0, converted: 1 }]]) }));
  assert.ok(shows({ tasks: new Map([[other, { completed: 0, overdue: 1 }]]) }));
  assert.ok(shows({ firstResponses: new Map([[other, 0]]) }), "an answer within the minute is an answer");
  assert.deepEqual(teamRows([], names, nothing), []);
  assert.equal(teamRows([all[0]], new Map(), nothing)[0].name, "Unknown member");
});

test("TC-ANL-009 parts the viewer may not read are null, not zero", () => {
  const [row] = teamRows([all[0]], names, { leads: null, deals: new Map(), activities: null, tasks: null, firstResponses: null });
  assert.deepEqual([row.leads, row.activities, row.tasks, row.medianFirstResponseMinutes], [null, null, null, null]);
  assert.equal(row.deals.won, 0);
});

function reportsWith(calls, database) {
  const part = (name) => async (who, members) => {
    calls.push([name, members, who.membershipId]);
    return new Map();
  };
  return new TeamReports(
    database,
    { describeMembers: async (_actor, ids) => new Map(ids.map((one) => [one, { name: names.get(one) }])) },
    { byMember: part("leads") },
    { byMember: part("deals") },
    { activitiesByMember: part("activities"), tasksByMember: part("tasks") },
    { firstResponses: part("conversations") },
  );
}
test("TC-ANL-009 AC-ANL-037 each owner is asked only for the members in reach, and only for what the viewer may read", async () => {
  const run = async (who) => {
    const calls = [];
    const { database } = scripted(settingsAnswer, teamAnswer, ...memberRows);
    const report = await reportsWith(calls, database).read(who, period);
    return { calls, report };
  };
  const byRep = await run(actor("REP", rep));
  assert.deepEqual(byRep.calls.map(([name]) => name), ["leads", "deals", "activities", "tasks", "conversations"]);
  assert.ok(byRep.calls.every(([, members]) => members.length === 1 && members[0] === rep));
  assert.deepEqual(byRep.report.period, { ...period, timezone: "America/New_York" });
  assert.equal(byRep.report.currency, "USD");
  assert.deepEqual(idsOf(byRep.report.members), [rep]);
  assert.deepEqual(idsOf((await run(actor("MANAGER", manager))).report.members), [manager, rep]);
  const custom = await run(actor("CUSTOM", rep, { grants: new Map([["leads.read", "OWN"]]) }));
  assert.deepEqual(custom.calls.map(([name]) => name), ["leads"]);
  assert.equal(custom.report.members[0].deals, null);
  const closed = await run(actor("OWNER", owner, { closed: new Map([["conversations", "NOT_INCLUDED"], ["activities", "NOT_INCLUDED"]]) }));
  assert.deepEqual(closed.calls.map(([name]) => name), ["leads", "deals"], "a module the workspace lacks is not read");
});

test("TC-ANL-009 AC-ANL-036, 038, 039 leads: assignments and conversions in the period, only of leads the viewer sees", async () => {
  const { asked, database } = scripted(settingsAnswer, teamAnswer, [/from "lead_assignments"/, [[rep, 3, 1]]], [/from "leads"/, [[rep, 2], [manager, 1], [null, 9]]]);
  const found = await new LeadReports(database).byMember(actor("MANAGER", manager), [manager, rep], period);
  assert.deepEqual(found.get(rep), { assigned: 3, assignedConverted: 1, converted: 2 });
  assert.deepEqual(found.get(manager), { assigned: 0, assignedConverted: 0, converted: 1 });
  assert.equal(found.size, 2, "a lead nobody owns is nobody's");
  const assigned = statement(asked, /from "lead_assignments"/);
  assert.match(assigned.sql, /count\(distinct "leads"\."id"\)/, "a lead that came back counts once");
  assert.match(assigned.sql, /"assigned_at" >= \(\$\d+::date::timestamp at time zone \$\d+::text\) and .*"assigned_at" < \(\(\$\d+::date \+ 1\)::timestamp at time zone/);
  const converted = asked.find(({ sql }) => /^select .* from "leads"/.test(sql));
  assert.match(converted.sql, /"converted_at" >= /);
  for (const { sql, params } of [assigned, converted]) {
    assert.match(sql, /"leads"\."archived_at" is null/);
    assert.match(sql, /"leads"\."owner_membership_id" in \(/, "the lead's owner now is in the viewer's scope");
    assert.ok(["2026-10-01", "2026-12-31", "America/New_York", workspace].every((value) => params.includes(value)));
    assert.ok(!params.includes(other) && !params.includes(owner));
  }
  const byOwner = scripted(settingsAnswer);
  assert.equal((await new LeadReports(byOwner.database).byMember(actor("OWNER", owner), [owner], period)).size, 0);
  assert.doesNotMatch(statement(byOwner.asked, /from "lead_assignments"/).sql, /"leads"\."owner_membership_id" in \(/, "an Owner sees every lead");
});

test("TC-ANL-009 AC-ANL-036, 038 deals: closed in the period, by current owner, only visible and active ones", async () => {
  const { asked, database } = scripted(settingsAnswer, teamAnswer, [/from "deals"/, [[rep, 2, "300.00", 1], [null, 1, "5.00", 0]]]);
  const found = await new SalesReports(database).byMember(actor("MANAGER", manager), [manager, rep], period);
  assert.deepEqual([...found], [[rep, { won: 2, wonValue: "300.00", lost: 1 }]]);
  const { sql } = statement(asked, /from "deals"/);
  const run = written(statement(asked, /from "deals"/));
  assert.ok(run.includes(within('"deals"."closed_at"')), "both edges are midnight in the workspace");
  const won = `filter (where "pipeline_stages"."category" = 'WON')`;
  const sum = `round(coalesce(sum("deals"."closing_amount") ${won}, 0), 2)::text`;
  const lost = `(count(*) filter (where "pipeline_stages"."category" = 'LOST'))::int`;
  assert.ok(run.startsWith(`select "deals"."owner_membership_id", (count(*) ${won})::int, ${sum}, ${lost} from "deals"`), "won, its value and lost, in that order");
  assert.match(sql, /"deals"\."archived_at" is null/);
  assert.equal(sql.match(/"deals"\."owner_membership_id" in \(/g).length, 2, "the asked members and the viewer's scope");
  const shared = scripted(settingsAnswer, [/from "record_shares"/, [[lead]]]);
  await new SalesReports(shared.database).byMember(actor("REP", rep), [rep], period);
  assert.match(statement(shared.asked, /from "deals"/).sql, /"deals"\."id" in \(/, "a shared deal is one the viewer can see");
});

test("TC-ANL-009 AC-ANL-036, 038 activities: logged by the member, not archived nor a rule's, on visible records", async () => {
  const { asked, database } = scripted(settingsAnswer, teamAnswer, [/from "activities"/, [[rep, 1, 2, 3, 4]]]);
  const found = await new EngagementReports(database).activitiesByMember(actor("MANAGER", manager), [manager, rep], period);
  assert.deepEqual([...found], [[rep, { calls: 1, emails: 2, meetings: 3, notes: 4 }]]);
  const { sql } = statement(asked, /from "activities"/);
  assert.match(sql, /"activities"\."archived_at" is null and "activities"\."rule_id" is null/);
  const run = written(statement(asked, /from "activities"/));
  assert.ok(run.includes(within('"activities"."occurred_at"')), "both edges are midnight in the workspace");
  assert.deepEqual([...run.matchAll(/filter \(where "type" = '(\w+)'\)/g)].map(([, type]) => type), ["CALL", "EMAIL", "MEETING", "NOTE"], "each type in its own column");
  for (const kind of ["lead", "contact", "deal"]) assert.match(sql, new RegExp(`"activities"\\."${kind}_id" in \\(select "id" from "${kind}s"`));
  assert.match(sql, /"activities"\."company_id" in \(select "id" from "companies"/);
  const byOwner = scripted(settingsAnswer);
  await new EngagementReports(byOwner.database).activitiesByMember(actor("OWNER", owner), [rep], period);
  assert.doesNotMatch(statement(byOwner.asked, /from "activities"/).sql, /in \(select/, "an Owner sees every record");
});

test("TC-ANL-009 AC-ANL-036, 039 tasks: completed in the period, overdue at its end or now, own tasks always", async () => {
  const { asked, database } = scripted(settingsAnswer, [/from "tasks"/, [[rep, 5, 2], [null, 1, 1]]]);
  const found = await new EngagementReports(database).tasksByMember(actor("REP", rep), [rep], period);
  assert.deepEqual([...found], [[rep, { completed: 5, overdue: 2 }]]);
  const { sql, params } = statement(asked, /from "tasks"/);
  const run = written(statement(asked, /from "tasks"/));
  const completed = `(${within('"tasks"."completed_at"')})`;
  assert.ok(run.startsWith(`select "assignee_membership_id", (count(*) filter (where ${completed}))::int, `), "completed comes first, with both edges at midnight in the workspace");
  assert.ok(run.includes(`"tasks"."due_at" < least(${periodEnd}, now())`), "overdue is measured at the period's end, or now");
  assert.match(sql, /"due_at" < least\(.*, now\(\)\) and \("tasks"\."status" = 'PENDING' or "tasks"\."completed_at" >= least\(.*\) or "tasks"\."cancelled_at" >= least\(/);
  assert.match(sql, /\("tasks"\."assignee_membership_id" = \$\d+ or \("tasks"\."lead_id" in \(select/);
  assert.ok(params.includes(rep));
});

test("TC-ANL-009 first response: the first sent answer after the first message, in the period, on visible conversations", async () => {
  const { asked, database } = scripted(settingsAnswer, [/from "conversations"/, [[rep, 42.5]]]);
  const found = await new ConversationReports(database).firstResponses(actor("REP", rep), [rep], period);
  assert.deepEqual([...found], [[rep, 42.5]]);
  const { sql } = statement(asked, /from "conversations"/);
  const run = written(statement(asked, /from "conversations"/));
  assert.match(run, /percentile_cont\(0\.5\) within group \(order by extract\(epoch from "answered_at" - "asked_at"\)\) \/ 60/, "minutes from the question to the answer");
  assert.match(run, /select min\("sent_at"\) as "asked_at" from "messages" where \([^()]*"messages"\."direction" = 'INBOUND'\)/);
  assert.match(run, /"messages"\."direction" = 'OUTBOUND' and "messages"\."visibility" = 'EXTERNAL'/);
  assert.match(run, /"messages"\."sent_at" >= "asked_at"\) order by/, "nothing sent before the question answers it");
  assert.ok(run.includes(within('"answered_at"')), "the answer went out in the period, by the workspace's midnights");
  assert.match(sql, /"messages"\."visibility" = \$\d+/, "a note is no answer");
  assert.match(sql, /coalesce\("messages"\."status", 'SENT'\) in \('SENT', 'DELIVERED'\)/);
  assert.match(sql, /order by "messages"\."sent_at", "messages"\."id" limit/);
  assert.match(sql, /exists \(select 1 from "conversation_links"/, "the conversation scope applies");
  const byOwner = scripted(settingsAnswer);
  await new ConversationReports(byOwner.database).firstResponses(actor("ADMIN", owner), [rep], period);
  assert.doesNotMatch(statement(byOwner.asked, /from "conversations"/).sql, /conversation_links/, "for an Admin every conversation counts");
});

test("TC-ANL-009 no figure is asked for nobody", async () => {
  const { asked, database } = scripted(settingsAnswer);
  assert.equal((await new SalesReports(database).byMember(actor("OWNER", owner), [], period)).size, 0);
  assert.match(statement(asked, /from "deals"/).sql, /and false and/, "no member means no row, never every row");
});

test("TC-ANL-009 AC-ANL-036 a lead's new owner is recorded with the event, and only a real change is", async () => {
  const record = async (from, to) => {
    const { asked, tx } = scripted();
    await leadAssigned(tx, { leadId: lead, from, to, actorMembershipId: owner });
    return asked;
  };
  const created = await record(null, rep);
  assert.equal(created.length, 2);
  assert.match(created[0].sql, /^insert into "lead_assignments"/);
  assert.match(created[0].sql, /current_setting\('app\.workspace_id', true\)/, "the workspace is the transaction's");
  assert.deepEqual(created[0].params, [lead, rep]);
  assert.match(created[1].sql, /^insert into "outbox_events"/);
  assert.equal((await record(manager, rep)).length, 2);
  assert.deepEqual(await record(rep, rep), [], "the same owner");
  assert.deepEqual(await record(rep, null), [], "no owner now");
});

test("TC-ANL-009 the period and team a request may name", () => {
  const parse = (query) => teamReportQuery.safeParse(query).success;
  assert.ok(parse(period));
  assert.ok(parse({ from: "2026-12-31", to: "2026-12-31" }), "one day");
  assert.ok(parse({ from: "2024-01-01", to: "2024-12-31" }), "366 days");
  assert.ok(!parse({ from: "2024-01-01", to: "2025-01-01" }), "367 days");
  assert.ok(!parse({ from: "2026-02-01", to: "2026-01-31" }), "backwards");
  assert.ok(!parse({ from: "2026-02-30", to: "2026-03-01" }), "no such day");
  assert.ok(!parse({ from: "2026-10-01" }) && !parse({ to: "2026-10-01" }) && !parse({}));
  assert.ok(!parse({ ...period, teamId: "north" }) && !parse({ ...period, teamId: "" }));
  assert.ok(!parse({ ...period, teamId: [team, team] }), "a repeated parameter");
  assert.ok(!parse({ ...period, ownerMembershipId: rep }), "an unknown parameter");
  assert.equal(teamReportQuery.parse({ ...period, teamId: "ABCDEF00-0000-4000-8000-000000000000" }).teamId, "abcdef00-0000-4000-8000-000000000000");
});

test("TC-ANL-009 the route needs a read of leads or deals and belongs to reports", () => {
  const handler = ReportsController.prototype.teamReport;
  assert.deepEqual(declaredPermissions(handler), ["leads.read", "deals.read"]);
  assert.equal(partOf(ReportsController, handler).module, "reports");
});

test("TC-ANL-009 an export names a period for the team report, and only for it", () => {
  const parse = (input) => createExportInput.safeParse(input).success;
  const report = { entity: "TEAM_REPORT", columns: ["member"], report: period };
  assert.ok(parse(report));
  assert.ok(parse({ ...report, report: { ...period, teamId: team } }));
  assert.ok(!parse({ entity: "TEAM_REPORT", columns: ["member"] }), "no period");
  assert.ok(!parse({ ...report, report: { from: "2026-12-31", to: "2026-01-01" } }));
  assert.ok(!parse({ ...report, columns: [] }));
  for (const extra of [{ filter: {} }, { q: "a" }, { archived: "all" }, { sort: [] }, { viewId: team }]) assert.ok(!parse({ ...report, ...extra }), JSON.stringify(extra));
  assert.ok(parse({ entity: "LEAD", columns: ["owner"] }), "lists stay as they were");
  assert.ok(!parse({ entity: "LEAD", columns: ["owner"], report: period }));
});

test("TC-ANL-009 the export has the columns the member may read, with the page's figures", async () => {
  const keysFor = (who) => teamReportFields(who).map((field) => field.key);
  assert.deepEqual(keysFor(actor("MANAGER", manager)), teamReportColumns.map((column) => column.key));
  assert.deepEqual(keysFor(actor("CUSTOM", rep, { grants: new Map([["deals.read", "OWN"]]) })), ["member", "dealsWon", "wonValue", "dealsLost", "winRate"]);
  assert.deepEqual(teamReportColumnsFor(() => false).map((column) => column.key), ["member"]);
  const [row] = teamRows([all[2]], names, { ...nothing, leads: new Map([[rep, { assigned: 7, assignedConverted: 2, converted: 2 }]]), deals: new Map([[rep, { won: 1, wonValue: "10.00", lost: 2 }]]) });
  assert.deepEqual(teamReportCells(row, ["member", "leadsAssigned", "conversionRate", "wonValue", "winRate", "tasksOverdue", "firstResponse"]), [rep, 7, 28.57, "10.00", 33.33, 0, null]);
  assert.throws(() => teamReportCells(row, ["constructor"]), /Unknown export field/);
  const layout = exportLayout(["member", "wonValue", "winRate", "firstResponse"], { fields: teamReportFields(actor("OWNER", owner)), timeZone: "UTC", currency: "USD" });
  assert.deepEqual(layout.header, ["Member", "Won value", "Currency", "Win rate (%)", "Median first response (minutes)"]);
  assert.equal(layout.line(teamReportCells(row, ["member", "wonValue", "winRate", "firstResponse"]), new Map([[rep, "=Ben"]]), new Map()), "'=Ben,10.00,USD,33.33,\r\n");
});

test("TC-ANL-009 the export reads the report as the exporting member and refuses a broken period", async () => {
  let participant;
  const asked = [];
  const reports = {
    read: async (who, query) => {
      asked.push([who.membershipId, query]);
      return { members: teamRows([all[2]], names, nothing) };
    },
  };
  new TeamReportExport({ register: (_kind, entry) => (participant = entry.impl) }, reports).onModuleInit();
  assert.equal(participant.entity, "TEAM_REPORT");
  const page = await participant.page(actor("REP", rep), { report: period }, ["member", "dealsWon"], null);
  assert.deepEqual(page.rows, [[rep, 0]]);
  assert.deepEqual([page.total, page.nextCursor], [1, null]);
  assert.deepEqual(asked, [[rep, period]]);
  await assert.rejects(participant.page(actor("REP", rep), {}, ["member"], null), (error) => error.getStatus() === 400);
  assert.equal(asked.length, 1);
});

test("TC-ANL-009 the assignments table is confined to its workspace, append-only and erasable", () => {
  const folder = new URL("../../../packages/database/migrations/", import.meta.url);
  const file = readdirSync(folder).find((name) => name.endsWith("_team_report.sql"));
  const sql = readFileSync(new URL(file, folder), "utf8").replaceAll("\r\n", "\n");
  assert.match(sql, /-- hand-written:/);
  assert.match(sql, /ALTER TABLE "lead_assignments" ENABLE ROW LEVEL SECURITY/);
  const own = `"workspace_id" = NULLIF(current_setting('app.workspace_id', true), '')::uuid`;
  assert.ok(sql.includes(`CREATE POLICY "lead_assignments_tenant" ON "lead_assignments" TO folio_app\n  USING (${own})\n  WITH CHECK (${own});`), "read and written only in the own workspace");
  assert.match(sql, /REVOKE UPDATE, DELETE, TRUNCATE ON "lead_assignments" FROM folio_app/);
  assert.match(sql, /GRANT SELECT, DELETE ON "lead_assignments" TO folio_erasure/);
  assert.match(sql, /FOREIGN KEY \("workspace_id","lead_id"\).*FOREIGN KEY \("workspace_id","owner_membership_id"\)/s);
});

test("TC-ANL-009 a workspace's erasure removes the assignments, before the leads they name", async () => {
  let purger;
  new LeadsErasure({ register: (_kind, entry) => (purger = entry.impl) }).onModuleInit();
  const { asked, tx } = scripted();
  await purger.purge(tx, workspace, 100);
  const deleted = asked.map(({ sql }) => /delete from "(\w+)"/.exec(sql)?.[1]).filter(Boolean);
  assert.deepEqual(deleted, ["lead_assignments", "leads"]);
});

test("TC-ANL-009 AC-ANL-039 the page is empty only when nobody did anything, and hides what it may not show", async () => {
  const ts = createRequire(import.meta.url)("typescript");
  const source = readFileSync(new URL("../../web/features/reports/team-figures.ts", import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  const { hasWork, shownParts } = await import(`data:text/javascript,${encodeURIComponent(outputText)}`);
  const rows = teamRows(all, names, nothing);
  assert.ok(!rows.some(hasWork));
  assert.deepEqual([...shownParts(rows)], ["leads", "deals", "activities", "tasks"], "no first response without any answer");
  const [overdue] = teamRows([all[0]], names, { ...nothing, tasks: new Map([[owner, { completed: 0, overdue: 1 }]]) });
  assert.ok(hasWork(overdue));
  const [lost] = teamRows([all[0]], names, { ...nothing, deals: new Map([[owner, { won: 0, wonValue: "0.00", lost: 1 }]]) });
  assert.ok(hasWork(lost), "a lost deal is work too");
  const [partial] = teamRows([all[0]], names, { leads: new Map(), deals: null, activities: null, tasks: null, firstResponses: new Map([[owner, 0]]) });
  assert.deepEqual([...shownParts([partial])], ["leads", "firstResponse"]);
  assert.ok(hasWork(partial));
  assert.deepEqual([...shownParts([])], []);
});
