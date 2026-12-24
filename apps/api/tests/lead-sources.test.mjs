import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { capturedLeads } from "./captured-leads.mjs";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = "/api/v1/workspaces/{workspaceId}/reports/lead-sources";
const march = { from: "2026-03-01", to: "2026-03-31" };
const inMarch = "2026-03-10T12:00:00Z";

// TC-ACQ-010 Integration: the lead sources report (AC-ACQ-022): grouping, what became of the leads, the period in the
// workspace's time zone, visibility, refused input and other workspaces.
test("TC-ACQ-010 lead sources report", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_lead_sources_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const [owner, manager, rep, rival] = [await user("Olga Owner"), await user("Max Manager"), await user("Rae Rep"), await user("Ray Rival")];
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }, { user: rival, role: "REP" }]);
  const other = await workspace("Other Co", [{ user: rival, role: "OWNER" }]);
  const [ownerId, managerId, repId, rivalId] = ws.memberships;
  await admin.query("update workspaces set timezone = 'America/New_York' where id = any($1)", [[ws.id, other.id]]);
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [id, lead] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, id, lead]);
  }
  const ask = async (query, as = owner, id = ws.id) => {
    await redisCommand("FLUSHALL");
    return call("GET", T, { path: `/api/v1/workspaces/${id}/reports/lead-sources?${new URLSearchParams(query)}`, as });
  };
  const report = async (query, as) => {
    const res = await ask({ ...march, ...query }, as);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data;
  };
  const lines = (data) => data.groups.map((group) => [group.label, group.leads, group.converted, group.conversionRate, group.disqualified]);

  await t.test("nothing captured", async () => {
    assert.deepEqual(await report({ groupBy: "source" }), {
      period: { ...march, timezone: "America/New_York" },
      groupBy: "source",
      totals: { leads: 0, converted: 0, conversionRate: null, disqualified: 0 },
      groupCount: 0,
      groups: [],
    });
  });

  const capture = await capturedLeads(admin, ws.id, ownerId);
  await capture({ at: inMarch, status: "CONVERTED", owner: repId, attribution: { utmCampaign: "spring", campaign: "ignored" } });
  await capture({ at: inMarch, owner: repId, attribution: { campaign: "spring" } });
  await capture({ at: inMarch, status: "DISQUALIFIED", owner: rivalId, attribution: { utmCampaign: "  ", campaign: " expo " } });
  await capture({ at: inMarch, leadSource: "REFERRAL", status: "CONVERTED", owner: managerId });
  await capture({ at: inMarch, leadSource: null });
  // Neither counts: archived, and a source's own test.
  await capture({ at: inMarch, owner: repId, archived: true });
  await capture({ at: inMarch, owner: repId, test: true });
  // A lead added by hand and a rejected submission have nothing to count.
  await admin.query("insert into leads (workspace_id, last_name, email, source, created_at) values ($1, 'Hand', 'hand@example.com', 'WEBSITE', $2)", [ws.id, inMarch]);
  await admin.query(
    `insert into lead_submissions (workspace_id, source_id, delivery_id, external_submission_id, received_at, outcome, rejection_code, owner_applied)
     select workspace_id, id, gen_random_uuid(), 'refused', $2, 'REJECTED', 'EMAIL_INVALID', 'UNASSIGNED' from capture_sources where workspace_id = $1`,
    [ws.id, inMarch],
  );
  await (await capturedLeads(admin, other.id, other.memberships[0]))({ at: inMarch, leadSource: "WEBSITE" });

  await t.test("AC-ACQ-022 by source: created, converted and disqualified, largest first and no source last", async () => {
    const data = await report({ groupBy: "source" });
    assert.deepEqual(lines(data), [["Website", 3, 1, 0.3333, 1], ["Referral", 1, 1, 1, 0], [null, 1, 0, 0, 0]]);
    assert.deepEqual(data.groups.map((group) => group.key), ["WEBSITE", "REFERRAL", null]);
    assert.deepEqual(data.totals, { leads: 5, converted: 2, conversionRate: 0.4, disqualified: 1 });
    assert.equal(data.groupCount, 3);
  });

  await t.test("AC-ACQ-022 by campaign: the utm campaign before the source's own, spaces ignored", async () => {
    const data = await report({ groupBy: "campaign" });
    assert.deepEqual(lines(data), [["spring", 2, 1, 0.5, 0], ["expo", 1, 0, 0, 1], [null, 2, 1, 0.5, 0]]);
    assert.equal(data.totals.leads, 5);
  });

  await t.test("AC-ACQ-022 only the leads the reader can see", async () => {
    assert.deepEqual(lines(await report({ groupBy: "source" }, rep)), [["Website", 2, 1, 0.5, 0]]);
    assert.deepEqual(lines(await report({ groupBy: "source" }, rival)), [["Website", 1, 0, 0, 1]]);
    const managed = await report({ groupBy: "source" }, manager);
    assert.deepEqual(managed.groups.map((group) => [group.label, group.leads]), [["Website", 2], ["Referral", 1]]);
    assert.equal(managed.totals.leads, 3, "the total never counts a hidden lead");
    assert.deepEqual(lines(await report({ groupBy: "campaign" }, rep)), [["spring", 2, 1, 0.5, 0]], "a hidden lead's campaign is not named");
  });

  await t.test("AC-ACQ-022 the period is whole days in the workspace's time zone, across a clock change", async () => {
    const day = async (from, to) => (await report({ from, to, groupBy: "source" })).totals.leads;
    // 1 July begins at 04:00 UTC in New York and 1 December at 05:00 UTC.
    for (const at of ["2026-07-01T03:59:59.999Z", "2026-07-01T04:00:00Z", "2026-12-01T04:59:59.999Z", "2026-12-01T05:00:00Z"]) await capture({ at });
    assert.equal(await day("2026-06-30", "2026-06-30"), 1);
    assert.equal(await day("2026-07-01", "2026-11-30"), 2);
    assert.equal(await day("2026-12-01", "2026-12-01"), 1);
  });

  await t.test("an archived option keeps its name, marked", async () => {
    await admin.query("update option_set_options set archived_at = now() where workspace_id = $1 and key = 'REFERRAL'", [ws.id]);
    assert.ok((await report({ groupBy: "source" })).groups.some((group) => group.label === "Referral (archived)"));
  });

  await t.test("at most 100 campaigns are listed; the totals and the leads without one stay whole", async () => {
    for (let i = 0; i < 102; i += 1) await capture({ at: "2026-05-05T12:00:00Z", attribution: { campaign: `Campaign ${i}` } });
    await capture({ at: "2026-05-05T12:00:00Z" });
    await capture({ at: "2026-05-05T12:00:00Z", attribution: { campaign: "Campaign 101" } });
    const data = await report({ from: "2026-05-01", to: "2026-05-31", groupBy: "campaign" });
    assert.equal(data.groups.length, 100);
    assert.equal(data.groupCount, 103);
    assert.equal(data.totals.leads, 104);
    assert.equal(data.groups[0].label, "Campaign 101");
    assert.equal(data.groups.at(-1).key, null);
  });

  await t.test("refused input, callers and the shared limit", async () => {
    for (const query of [
      march, { ...march, groupBy: "owner" }, { from: march.from, groupBy: "source" }, { from: "2026-03-02", to: "2026-03-01", groupBy: "source" },
      { from: "2026-02-30", to: "2026-03-01", groupBy: "source" }, { from: "2025-01-01", to: "2026-01-02", groupBy: "source" }, { ...march, groupBy: "source", ownerMembershipId: ownerId },
    ]) {
      assert.equal((await ask(query)).status, 400, JSON.stringify(query));
    }
    const good = { ...march, groupBy: "source" };
    assert.equal((await ask(good, null)).status, 401);
    assert.equal((await ask(good, owner, other.id)).status, 404);
    assert.equal((await ask(good, owner, randomUUID())).status, 404);
    await redisCommand("FLUSHALL");
    const path = `/api/v1/workspaces/${ws.id}/reports/lead-sources?${new URLSearchParams(good)}`;
    const many = await Promise.all(Array.from({ length: 31 }, () => call("GET", T, { path, as: owner })));
    assert.equal(many.filter((res) => res.status === 429).length, 1);
  });
});
