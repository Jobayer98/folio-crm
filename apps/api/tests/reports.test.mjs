import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { periodDays, periodProblem } from "@folio/contracts/reports";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const march = { from: "2026-03-01", to: "2026-03-31" };

test("report periods", () => {
  assert.equal(periodDays("2026-03-01", "2026-03-31"), 31);
  assert.equal(periodDays("2026-03-08", "2026-03-08"), 1);
  assert.equal(periodProblem("2028-01-01", "2028-12-31"), null, "a leap year is 366 days");
  assert.match(periodProblem("2028-01-01", "2029-01-01"), /366/);
  assert.match(periodProblem("2026-03-02", "2026-03-01"), /end date/);
});

// TC-ANL-005 Integration: the dashboard figures and the funnel against a fixture on America/New_York whose expected
// values are worked out by hand beside it (AC-ANL-018 to 026), and TC-ANL-007: refused input, the rate limit and other
// workspaces (AC-ANL-029 to 031).
test("TC-ANL-005 dashboard and funnel", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_reports_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Olga Owner");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const rival = await user("Ray Rival");
  const gone = await user("Gil Gone");
  const ws = await workspace("Reports Co", [
    { user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }, { user: rival, role: "REP" },
    { user: gone, role: "REP", status: "DEACTIVATED" },
  ]);
  const other = await workspace("Other Co", [{ user: rival, role: "OWNER" }]);
  const [ownerId, managerId, repId, rivalId, goneId] = ws.memberships;
  await admin.query("update workspaces set timezone = 'America/New_York', currency = 'USD' where id = any($1)", [[ws.id, other.id]]);
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [id, lead] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, id, lead]);
  }
  const insert = async (table, values) => {
    const all = { workspace_id: ws.id, ...values };
    const keys = Object.keys(all);
    const { rows: [row] } = await admin.query(
      `insert into ${table} (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning id`,
      Object.values(all),
    );
    return row.id;
  };
  const pipeline = async (as, workspaceId, name, probabilities) => {
    const res = await call("POST", `${W}/pipelines`, {
      path: `/api/v1/workspaces/${workspaceId}/pipelines`,
      as,
      body: {
        name,
        stages: [
          ...probabilities.map(([stage, probability]) => ({ name: stage, category: "OPEN", probability })),
          { name: "Won", category: "WON", probability: 100 },
          { name: "Lost", category: "LOST", probability: 0 },
        ],
      },
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { id, stages } = res.body.data;
    return { id, stage: Object.fromEntries(stages.map((stage) => [stage.name, stage.id])) };
  };
  const sales = await pipeline(owner, ws.id, "Sales", [["New", 10], ["Proposal", 50], ["Review", 75]]);
  const partners = await pipeline(owner, ws.id, "Partners", [["Intro", 33]]);
  const foreign = await pipeline(rival, other.id, "Foreign", [["Open", 10]]);

  const open = (line, stage, amount, owned, extra) =>
    insert("deals", { pipeline_id: line.id, stage_id: line.stage[stage], title: `${stage} ${amount}`, amount, owner_membership_id: owned, sort_order: 1024, ...extra });
  const closed = (line, stage, amount, owned, created, at, extra) =>
    open(line, stage, amount, owned, { closing_amount: amount, created_at: created, closed_at: at, ...extra });

  // Every request below counts against the limit, so a check that needs many starts from an empty window.
  const ask = async (report, query, as = owner, id = ws.id) => {
    await redisCommand("FLUSHALL");
    return call("GET", `${W}/reports/${report}`, { path: `/api/v1/workspaces/${id}/reports/${report}?${new URLSearchParams(query)}`, as });
  };
  const figures = async (query, as) => {
    const res = await ask("dashboard", query, as);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { period: _period, currency: _currency, hasDeals: _hasDeals, ...rest } = res.body.data;
    return rest;
  };

  await t.test("AC-ANL-020: nothing closed and nothing created", async () => {
    const res = await ask("dashboard", march);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.data, {
      period: { ...march, timezone: "America/New_York" },
      currency: "USD",
      hasDeals: false,
      openPipelineValue: { value: "0.00", count: 0 },
      weightedForecast: { value: "0.00" },
      wonValue: { value: "0.00", count: 0 },
      winRate: { value: null, won: 0, lost: 0 },
      averageDealSize: { value: null },
      salesCycle: { days: null },
      leadConversion: { value: null, created: 0, converted: 0 },
    });
  });

  await open(sales, "New", "1000.00", repId);
  await open(sales, "Proposal", "2500.50", managerId);
  await open(sales, "Proposal", "0.01", ownerId);
  await open(sales, "New", "99.99", null);
  await open(partners, "Intro", "300.00", repId);
  await open(sales, "New", "777.00", repId, { archived_at: "2026-03-10T12:00:00Z" });
  // 1 March begins at 05:00 UTC (EST) and 1 April at 04:00 UTC (EDT).
  await closed(sales, "Won", "1200.00", repId, "2026-02-19T05:00:00Z", "2026-03-01T05:00:00Z");
  await closed(sales, "Won", "800.00", rivalId, "2026-03-12T03:30:00Z", "2026-04-01T03:30:00Z");
  const reopened = await closed(partners, "Won", "500.01", managerId, "2026-03-14T12:00:00Z", "2026-03-15T12:00:00Z");
  await closed(sales, "Lost", "60.00", repId, "2026-03-01T12:00:00Z", "2026-03-20T12:00:00Z");
  await closed(sales, "Won", "9000.00", repId, "2026-02-01T00:00:00Z", "2026-03-01T04:59:59.999Z");
  await closed(sales, "Won", "9000.00", repId, "2026-02-01T00:00:00Z", "2026-04-01T04:00:00Z");
  await closed(sales, "Won", "9000.00", repId, "2026-02-01T00:00:00Z", "2026-03-15T00:00:00Z", { archived_at: "2026-03-16T00:00:00Z" });
  const contact = await insert("contacts", { last_name: "Converted", email: "converted@example.test", owner_membership_id: ownerId });
  const lead = (last, owned, created, converted, extra) =>
    insert("leads", {
      last_name: last, email: `${last.toLowerCase()}@example.test`, owner_membership_id: owned, created_at: created,
      ...(converted ? { status: "CONVERTED", converted_at: converted, converted_contact_id: contact } : {}), ...extra,
    });
  await lead("Adams", repId, "2026-03-01T05:00:00Z", "2026-03-05T00:00:00Z");
  await lead("Brown", rivalId, "2026-03-10T00:00:00Z");
  await lead("Clark", managerId, "2026-04-01T03:59:59Z");
  await lead("Davis", ownerId, "2026-03-20T00:00:00Z", "2026-05-01T00:00:00Z");
  await lead("Evans", repId, "2026-03-20T00:00:00Z", "2026-03-21T00:00:00Z", { archived_at: "2026-03-22T00:00:00Z" });
  await lead("Frost", repId, "2026-03-01T04:59:59Z", "2026-03-21T00:00:00Z");
  await lead("Grant", repId, "2026-04-01T04:00:00Z");

  // By hand. Open: 1000 + 2500.50 + 0.01 + 99.99 + 300 = 3900.50.
  // Forecast: 100 + 1250.25 + 0.005 + 9.999 + 99 = 1459.254.
  // Won: 1200 + 800 + 500.01 = 2500.01 over 3 deals = 833.3366…; 3 of 4 closed.
  // Cycle: (10 + 20 + 1) / 3 = 10.33 days. Leads: Adams, Brown, Clark, Davis; two converted.
  const expected = {
    openPipelineValue: { value: "3900.50", count: 5 },
    weightedForecast: { value: "1459.25" },
    wonValue: { value: "2500.01", count: 3 },
    winRate: { value: 0.75, won: 3, lost: 1 },
    averageDealSize: { value: "833.34" },
    salesCycle: { days: 10.3 },
    leadConversion: { value: 0.5, created: 4, converted: 2 },
  };

  await t.test("AC-ANL-018, 019, 022: an Owner's March", async () => {
    assert.deepEqual(await figures(march), expected);
    const april = await figures({ from: "2026-04-01", to: "2026-04-30" });
    assert.deepEqual(april.wonValue, { value: "9000.00", count: 1 }, "23:30 on 31 March stays in March");
    assert.deepEqual(april.openPipelineValue, expected.openPipelineValue, "a snapshot, whatever the period");
    const day = await figures({ from: "2026-03-01", to: "2026-03-01" });
    assert.deepEqual([day.wonValue.value, day.leadConversion.created], ["1200.00", 1], "one day is a period");
  });

  await t.test("the pipeline and the owner narrow the figures", async () => {
    // Partners: open 300 at 33 %; won 500.01 after one day; every lead of the period, because leads have no pipeline.
    assert.deepEqual(await figures({ ...march, pipelineId: partners.id }), {
      openPipelineValue: { value: "300.00", count: 1 },
      weightedForecast: { value: "99.00" },
      wonValue: { value: "500.01", count: 1 },
      winRate: { value: 1, won: 1, lost: 0 },
      averageDealSize: { value: "500.01" },
      salesCycle: { days: 1 },
      leadConversion: expected.leadConversion,
    });
    const one = await figures({ ...march, ownerMembershipId: repId.toUpperCase() });
    assert.deepEqual([one.openPipelineValue.value, one.wonValue.value, one.winRate.value, one.leadConversion], ["1300.00", "1200.00", 0.5, { value: 1, created: 1, converted: 1 }]);
    const left = await ask("dashboard", { ...march, ownerMembershipId: goneId });
    assert.equal(left.status, 200, "a member who left can still be reported on");
    assert.deepEqual([left.body.data.wonValue.count, left.body.data.hasDeals], [0, true], "hasDeals is about everything the viewer sees");
  });

  await t.test("AC-ANL-024, 025: a Manager's team only, and nobody outside it", async () => {
    // Manager and Rep. Open: 1000 + 2500.50 + 300; forecast 100 + 1250.25 + 99. Won 1200 + 500.01 = 1700.01 / 2 =
    // 850.005, rounded up. 2 of 3 closed. Cycle (10 + 1) / 2. Leads: Adams and Clark.
    assert.deepEqual(await figures(march, manager), {
      openPipelineValue: { value: "3800.50", count: 3 },
      weightedForecast: { value: "1449.25" },
      wonValue: { value: "1700.01", count: 2 },
      winRate: { value: 0.6667, won: 2, lost: 1 },
      averageDealSize: { value: "850.01" },
      salesCycle: { days: 5.5 },
      leadConversion: { value: 0.5, created: 2, converted: 1 },
    });
    assert.equal((await figures({ ...march, ownerMembershipId: repId }, manager)).wonValue.value, "1200.00");
    const refused = [[manager, rivalId], [manager, ownerId], [rep, managerId], [manager, randomUUID()], [owner, randomUUID()], [owner, other.memberships[0]]];
    for (const [as, ownerMembershipId] of refused) {
      for (const report of ["dashboard", "funnel"]) {
        const res = await ask(report, { ...(report === "funnel" ? { pipelineId: sales.id } : march), ownerMembershipId }, as);
        assert.equal(res.status, 403, report);
        assert.equal(res.body.error.code, "FORBIDDEN");
      }
    }
    assert.equal((await figures(march, rep)).openPipelineValue.value, "1300.00", "a Rep sees their own");
  });

  await t.test("AC-ANL-026, 031: the funnel counts visible open deals by stage", async () => {
    const res = await ask("funnel", { pipelineId: sales.id });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const row = (name, probability, count, value, weightedValue) => ({ stageId: sales.stage[name], name, archived: false, probability, count, value, weightedValue });
    assert.deepEqual(res.body.data, {
      currency: "USD",
      pipeline: { id: sales.id, name: "Sales" },
      stages: [row("New", 10, 2, "1099.99", "110.00"), row("Proposal", 50, 2, "2500.51", "1250.26"), row("Review", 75, 0, "0.00", "0.00")],
    });
    const own = await ask("funnel", { pipelineId: sales.id }, rep);
    assert.deepEqual(own.body.data.stages.map((stage) => stage.count), [1, 0, 0]);
    // An archived stage shows only while an open deal is in it.
    await admin.query("update pipeline_stages set archived_at = now() where id = any($1)", [[sales.stage.Review, sales.stage.Proposal]]);
    const after = await ask("funnel", { pipelineId: sales.id });
    assert.deepEqual(after.body.data.stages.map((stage) => [stage.name, stage.archived]), [["New", false], ["Proposal", true]]);
    await admin.query("update pipeline_stages set archived_at = null where pipeline_id = $1", [sales.id]);
    for (const pipelineId of [foreign.id, randomUUID()]) {
      assert.equal((await ask("funnel", { pipelineId })).status, 404);
      assert.equal((await ask("dashboard", { ...march, pipelineId })).status, 404);
    }
    assert.equal((await ask("funnel", { pipelineId: foreign.id }, owner, other.id)).status, 404, "not a member");
  });

  await t.test("won value follows the stage's category after the stage is archived", async () => {
    await admin.query("update pipeline_stages set archived_at = now() where id = $1", [sales.stage.Won]);
    assert.deepEqual((await figures(march)).wonValue, expected.wonValue);
    await admin.query("update pipeline_stages set archived_at = null where id = $1", [sales.stage.Won]);
  });

  await t.test("AC-ANL-021: a reopened deal leaves the period it was won in", async () => {
    const res = await call("POST", `${W}/deals/{dealId}/reopen`, {
      path: `/api/v1/workspaces/${ws.id}/deals/${reopened}/reopen`,
      as: owner,
      body: { expectedVersion: 1, targetStageId: partners.stage.Intro },
    });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const now = await figures(march);
    assert.deepEqual([now.wonValue, now.winRate], [{ value: "2000.00", count: 2 }, { value: 0.6667, won: 2, lost: 1 }]);
    assert.equal(now.openPipelineValue.value, "4400.51");
  });

  await t.test("AC-ANL-023: sums stay exact beyond what a JavaScript number holds", async () => {
    for (const amount of ["9999999999999999.97", "0.01"]) await closed(sales, "Won", amount, ownerId, "2025-01-01T12:00:00Z", "2025-01-02T12:00:00Z");
    const january = { from: "2025-01-01", to: "2025-01-31" };
    assert.equal((await figures(january)).wonValue.value, "9999999999999999.98");
    await closed(sales, "Won", "9999999999999999.99", ownerId, "2025-01-01T12:00:00Z", "2025-01-02T12:00:00Z");
    assert.equal((await figures(january)).wonValue.value, "19999999999999999.97", "past the limit of a single amount");
  });

  await t.test("AC-ANL-029: periods and parameters that cannot be used", async () => {
    const at = (query) => ask("dashboard", query);
    assert.equal((await at({ from: "2028-01-01", to: "2028-12-31" })).status, 200, "366 days");
    const bad = [
      [{ from: "2028-01-01", to: "2029-01-01" }, "to"], [{ from: "2026-03-02", to: "2026-03-01" }, "to"], [{ from: "2026-02-30", to: "2026-03-01" }, "from"],
      [{ from: "2026-03-01" }, "to"], [{ to: "2026-03-01" }, "from"], [{ ...march, from: "2026-03-01T00:00:00Z" }, "from"], [{ ...march, pipelineId: "x" }, "pipelineId"],
      [{ ...march, ownerMembershipId: "unassigned" }, "ownerMembershipId"], [{ ...march, workspaceId: other.id }, null],
    ];
    for (const [query, field] of bad) {
      const res = await at(query);
      assert.equal(res.status, 400, JSON.stringify(query));
      assert.equal(res.body.error.code, "INVALID_INPUT");
      if (field) assert.ok(res.body.error.details[field], `${JSON.stringify(query)} names ${field}`);
    }
    assert.equal((await ask("funnel", {})).status, 400);
    assert.equal((await ask("dashboard", march, { cookie: "" })).status, 401);
  });

  // TC-ANL-005: stage duration. A pipeline of its own, so that its visits are the only ones. The period is March in New
  // York, from 05:00 UTC on the 1st to 04:00 UTC on 1 April.
  await t.test("AC-ANL-027, 028: how long deals stay in each stage", async () => {
    const line = await pipeline(owner, ws.id, "Durations", [["New", 10], ["Proposal", 50], ["Review", 75]]);
    const probability = { New: 10, Proposal: 50, Review: 75, Won: 100, Lost: 0 };
    const category = { Won: "WON", Lost: "LOST" };
    /** A deal and its entries: `[kind, stage, time]`. */
    const story = async (owned, entries, extra = {}) => {
      const last = entries.at(-1);
      const done = ["WON", "LOST"].includes(last[0]) ? { closing_amount: "10.00", closed_at: last[2] } : {};
      const deal = await open(line, last[1], "10.00", owned, { created_at: entries[0][2], ...done, ...extra });
      let from = null;
      for (const [i, [kind, stage, at]] of entries.entries()) {
        await insert("deal_history", {
          deal_id: deal, sequence: i + 1, kind, pipeline_id: line.id, to_stage_id: line.stage[stage], to_category: category[stage] ?? "OPEN",
          to_probability: probability[stage], amount: "10.00", changed_at: at,
          from_stage_id: ["CREATED", "AMOUNT_CHANGED"].includes(kind) ? null : line.stage[from],
          previous_amount: kind === "AMOUNT_CHANGED" ? "5.00" : null,
          closing_amount: ["WON", "LOST"].includes(kind) ? "10.00" : null,
          lost_reason: kind === "LOST" ? "Price" : null,
        });
        from = stage;
      }
      return deal;
    };
    const report = async (query = {}, as) => {
      const res = await ask("stage-duration", { pipelineId: line.id, ...march, ...query }, as);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.data;
    };
    const brief = ({ stages }) => Object.fromEntries(stages.map((s) => [s.name, [s.visits, s.inProgress, s.averageHours, s.medianHours]]));
    const none = [0, 0, null, null];

    const empty = await report();
    assert.deepEqual(empty, {
      period: { ...march, timezone: "America/New_York" },
      pipeline: { id: line.id, name: "Durations" },
      stages: ["New", "Proposal", "Review"].map((name) => ({ stageId: line.stage[name], name, archived: false, visits: 0, inProgress: 0, averageHours: null, medianHours: null })),
    });

    // New 24 h; Proposal 48 h, back to New for 12 h, Proposal again for 6 h, then won. A changed amount ends no visit.
    await story(repId, [
      ["CREATED", "New", "2026-03-02T12:00:00Z"], ["STAGE_CHANGED", "Proposal", "2026-03-03T12:00:00Z"], ["AMOUNT_CHANGED", "Proposal", "2026-03-04T12:00:00Z"],
      ["STAGE_CHANGED", "New", "2026-03-05T12:00:00Z"], ["STAGE_CHANGED", "Proposal", "2026-03-06T00:00:00Z"], ["WON", "Won", "2026-03-06T06:00:00Z"],
    ]);
    assert.deepEqual(brief(await report()), { New: [2, 0, 18, 18], Proposal: [2, 0, 27, 27], Review: none });

    // Began a moment before March: only its Proposal visit counts, which lasts 100 h and is lost, then reopened into
    // Review for 30 minutes and lost for good. The time it was lost belongs to no stage.
    await story(managerId, [
      ["CREATED", "New", "2026-03-01T04:59:59Z"], ["STAGE_CHANGED", "Proposal", "2026-03-10T00:00:00Z"], ["LOST", "Lost", "2026-03-14T04:00:00Z"],
      ["REOPENED", "Review", "2026-03-20T00:00:00Z"], ["LOST", "Lost", "2026-03-20T00:30:00Z"],
    ]);
    // Exactly the first moment counts, the first moment of April does not, and a visit may end long after the period.
    await story(rivalId, [["CREATED", "New", "2026-03-01T05:00:00Z"], ["STAGE_CHANGED", "Review", "2026-04-01T04:00:00Z"], ["WON", "Won", "2026-04-01T05:00:00Z"]]);
    await story(null, [["CREATED", "New", "2026-04-01T03:59:59Z"], ["LOST", "Lost", "2026-04-01T13:59:59Z"]]);
    // Archived deals count nowhere.
    await story(repId, [["CREATED", "New", "2026-03-02T12:00:00Z"]], { archived_at: "2026-03-03T00:00:00Z" });
    // By hand. New: 24, 12, 743, 10: average 197.25, median 18. Proposal: 48, 6, 100: average 51.33, median 48.
    assert.deepEqual(brief(await report()), { New: [4, 0, 197.25, 18], Proposal: [3, 0, 51.33, 48], Review: [1, 0, 0.5, 0.5] });
    assert.deepEqual(brief(await report({ from: "2026-04-01", to: "2026-04-01" })), { New: none, Proposal: none, Review: [1, 0, 1, 1] });

    // Whose deals: a Manager's team, a Rep's own, and one chosen member.
    assert.deepEqual(brief(await report({}, manager)), { New: [2, 0, 18, 18], Proposal: [3, 0, 51.33, 48], Review: [1, 0, 0.5, 0.5] });
    assert.deepEqual(brief(await report({}, rep)), { New: [2, 0, 18, 18], Proposal: [2, 0, 27, 27], Review: none });
    assert.deepEqual(brief(await report({ ownerMembershipId: rivalId })), { New: [1, 0, 743, 743], Proposal: none, Review: none });
    for (const [as, ownerMembershipId] of [[manager, rivalId], [rep, managerId], [owner, other.memberships[0]]]) {
      assert.equal((await ask("stage-duration", { pipelineId: line.id, ...march, ownerMembershipId }, as)).status, 403);
    }

    // An unfinished visit ends now; one whose next entry carries an earlier time lasts no time rather than less.
    const hoursAgo = (hours) => new Date(Date.now() - hours * 3_600_000).toISOString();
    const around = { from: hoursAgo(96).slice(0, 10), to: hoursAgo(-48).slice(0, 10) };
    await story(repId, [["CREATED", "New", hoursAgo(5)], ["STAGE_CHANGED", "Proposal", hoursAgo(3)]]);
    const live = await report(around);
    const proposal = live.stages.find((stage) => stage.name === "Proposal");
    assert.deepEqual([proposal.visits, proposal.inProgress], [1, 1]);
    assert.ok(proposal.averageHours >= 3 && proposal.averageHours < 3.1, `${proposal.averageHours} hours so far`);
    await story(repId, [["CREATED", "Review", hoursAgo(2)], ["STAGE_CHANGED", "New", hoursAgo(2.5)], ["LOST", "Lost", hoursAgo(2)]]);
    assert.deepEqual(brief(await report(around)).Review, [1, 0, 0, 0]);

    // Archived stages: listed and marked while they have visits in the period, left out otherwise.
    await admin.query("update pipeline_stages set archived_at = now() where id = $1", [line.stage.Review]);
    assert.deepEqual((await report()).stages.map((stage) => [stage.name, stage.archived]), [["New", false], ["Proposal", false], ["Review", true]]);
    assert.deepEqual((await report({ from: "2025-03-01", to: "2025-03-31" })).stages.map((stage) => stage.name), ["New", "Proposal"]);

    for (const pipelineId of [foreign.id, randomUUID()]) assert.equal((await ask("stage-duration", { pipelineId, ...march })).status, 404);
    assert.equal((await ask("stage-duration", { pipelineId: foreign.id, ...march }, owner, other.id)).status, 404, "not a member");
    for (const [query, field] of [
      [march, "pipelineId"], [{ pipelineId: line.id, from: "2026-03-01" }, "to"], [{ pipelineId: line.id, from: "2028-01-01", to: "2029-01-01" }, "to"],
      [{ pipelineId: line.id, from: "2026-03-02", to: "2026-03-01" }, "to"], [{ pipelineId: line.id, ...march, stageId: line.stage.New }, null],
    ]) {
      const res = await ask("stage-duration", query);
      assert.equal(res.status, 400, JSON.stringify(query));
      if (field) assert.ok(res.body.error.details[field], `names ${field}`);
    }
    assert.equal((await ask("stage-duration", { pipelineId: line.id, ...march }, { cookie: "" })).status, 401);
  });

  // TC-ANL-005 through the product itself: the entries that moving, closing and reopening a deal write are the visits.
  await t.test("a deal moved in the product makes the visits the report counts", async () => {
    const line = await pipeline(owner, ws.id, "Lived", [["New", 10], ["Proposal", 50]]);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
    const around = { from: today.format(Date.now() - 86_400_000), to: today.format(Date.now() + 86_400_000) };
    const post = async (path, template, body) => {
      const res = await call("POST", `${W}${template}`, { path: `/api/v1/workspaces/${ws.id}${path}`, as: owner, body });
      assert.ok([200, 201].includes(res.status), JSON.stringify(res.body));
      return res.body.data;
    };
    let deal = await post("/deals", "/deals", { title: "Lived", amount: "10.00", pipelineId: line.id, stageId: line.stage.New });
    const step = async (action, body) => {
      deal = await post(`/deals/${deal.id}/${action}`, `/deals/{dealId}/${action}`, { expectedVersion: deal.version, ...body });
    };
    const counts = async () => {
      const res = await ask("stage-duration", { pipelineId: line.id, ...around });
      return res.body.data.stages.map((stage) => [stage.visits, stage.inProgress]);
    };
    assert.deepEqual(await counts(), [[1, 1], [0, 0]]);
    await step("move", { targetStageId: line.stage.Proposal });
    assert.deepEqual(await counts(), [[1, 0], [1, 1]]);
    await step("move", { targetStageId: line.stage.Won });
    assert.deepEqual(await counts(), [[1, 0], [1, 0]]);
    await step("reopen", { targetStageId: line.stage.Proposal });
    assert.deepEqual(await counts(), [[1, 0], [2, 1]]);
  });

  await t.test("AC-ANL-030: 30 reports a minute for each member, whichever they are", async () => {
    await redisCommand("FLUSHALL");
    const send = (n, as = rep) =>
      n % 2
        ? call("GET", `${W}/reports/dashboard`, { path: `/api/v1/workspaces/${ws.id}/reports/dashboard?${new URLSearchParams(march)}`, as })
        : call("GET", `${W}/reports/funnel`, { path: `/api/v1/workspaces/${ws.id}/reports/funnel?pipelineId=${sales.id}`, as });
    for (let n = 1; n <= 30; n += 1) assert.equal((await send(n)).status, 200, `request ${n}`);
    const over = await send(31);
    assert.equal(over.status, 429);
    assert.equal(over.body.error.code, "RATE_LIMITED");
    const wait = Number(over.headers.get("retry-after"));
    assert.ok(wait >= 1 && wait <= 60, `Retry-After ${wait}`);
    assert.equal((await send(1, manager)).status, 200, "another member has their own budget");
  });
});
