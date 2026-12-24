import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");
const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  pipelines: `${W}/pipelines`,
  pipeline: `${W}/pipelines/{pipelineId}`,
  stage: `${W}/pipelines/{pipelineId}/stages/{stageId}`,
  deals: `${W}/deals`,
  deal: `${W}/deals/{dealId}`,
  restore: `${W}/deals/{dealId}/restore`,
  move: `${W}/deals/{dealId}/move`,
  reopen: `${W}/deals/{dealId}/reopen`,
  history: `${W}/deals/{dealId}/history`,
};
const template = [
  { name: "New", category: "OPEN", probability: 25 },
  { name: "Proposal", category: "OPEN", probability: 50 },
  { name: "Negotiation", category: "OPEN", probability: 75 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Lost", category: "LOST", probability: 0 },
];
const DATABASE = "folio_deal_moves_test";

// Integration against PostgreSQL and Redis; every response is validated against the bundled contract
// (TC-SAL-007). Covers TC-SAL-003 (move, close, reopen, version conflicts, history kinds and snapshots, rollback:
// AC-SAL-020, 021, 025, 026, 028, 029 (stage-change part), 044, 048, 049), TC-SAL-006 (deal-won outbox: AC-SAL-030,
// 031), TC-PLT-007 production (AC-PLT-015, outbox RLS and grants), the archive guards with real closes (AC-SAL-007,
// 043), the move, close and reopen parts of AC-SAL-035 and AC-SAL-042, and decision D66 (archived deals).
test("Deal moves, closes and reopens against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, DATABASE);
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (tpl, values) => tpl.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const otherRep = await user("Otto Rep");
  const ws = await workspace("Moves Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" }, { user: otherRep, role: "REP" },
  ]);
  const [ownerId, adminId, managerId, repId, otherRepId] = ws.memberships;
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, membershipId, isManager]);
  }

  const at = (tpl, ids = {}, workspaceId = ws.id) => path(tpl, { workspaceId, ...ids });
  let serial = 0;
  const unique = (prefix) => `${prefix} ${++serial}`;
  const newPipeline = async (workspaceId = ws.id, as = owner) => {
    const res = await call("POST", T.pipelines, { path: at(T.pipelines, {}, workspaceId), as, body: { name: unique("Pipeline"), stages: template } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const p = res.body.data;
    return { ...p, stage: (name) => p.stages.find((s) => s.name === name) };
  };
  const pipeline = await newPipeline();
  const stage = (name, p = pipeline) => p.stage(name).id;
  const deal = async (as = owner, overrides = {}, p = pipeline, workspaceId = ws.id) => {
    const body = { title: unique("Deal"), amount: "100", pipelineId: p.id, stageId: stage("New", p), ...overrides };
    const res = await call("POST", T.deals, { path: at(T.deals, {}, workspaceId), as, body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const move = (as, dealId, body, options = {}) => call("POST", T.move, { path: at(T.move, { dealId }, options.workspaceId), as, body, ...options });
  const reopen = (as, dealId, body, options = {}) => call("POST", T.reopen, { path: at(T.reopen, { dealId }, options.workspaceId), as, body, ...options });
  const update = (as, dealId, body) => call("PATCH", T.deal, { path: at(T.deal, { dealId }), as, body });
  const archiveDeal = (as, dealId, version) => call("DELETE", T.deal, { path: `${at(T.deal, { dealId })}?expectedVersion=${version}`, as });
  const restoreDeal = (as, dealId, version) => call("POST", T.restore, { path: at(T.restore, { dealId }), as, body: { expectedVersion: version } });
  const history = (as, dealId) => call("GET", T.history, { path: at(T.history, { dealId }), as });
  const list = (as, query) => call("GET", T.deals, { path: `${at(T.deals)}${query}`, as });
  const row = async (dealId) =>
    (await admin.query("select stage_id, closed_at, closing_amount, lost_reason, version, sort_order, amount from deals where id = $1", [dealId])).rows[0];
  const entries = async (dealId) => (await admin.query("select * from deal_history where deal_id = $1 order by sequence", [dealId])).rows;
  const audit = async (entityId) =>
    (await admin.query("select action, changes, actor_membership_id, request_id from audit_logs where entity_id = $1 order by occurred_at, id", [entityId])).rows;
  const allEvents = async (dealId) => (await admin.query("select * from outbox_events where payload->>'dealId' = $1 order by occurred_at, id", [dealId])).rows;
  /** The deal-won events. */
  const events = async (dealId) => (await allEvents(dealId)).filter((event) => event.type === "sales.deal-won");
  const pipelineVersion = async (id) => (await admin.query("select version from pipelines where id = $1", [id])).rows[0].version;
  const ok = (res, status = 200) => assert.equal(res.status, status, JSON.stringify(res.body));
  const refused = (res, status, code) => assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));
  /** Everything a refused change must leave as it was. */
  const snapshot = async (dealId) => ({
    deal: await row(dealId),
    history: (await entries(dealId)).length,
    audit: (await audit(dealId)).length,
    events: (await allEvents(dealId)).length,
  });

  await t.test("AC-SAL-048 one deal's history: CREATED, AMOUNT_CHANGED, STAGE_CHANGED, WON, REOPENED with snapshots", async () => {
    const d = await deal(owner, { amount: "100" });
    ok(await update(owner, d.id, { expectedVersion: 1, amount: "150" }));
    const moved = await move(owner, d.id, { expectedVersion: 2, targetStageId: stage("Proposal") });
    ok(moved);
    assert.deepEqual([moved.body.data.version, moved.body.data.stage.name, moved.body.data.closedAt], [3, "Proposal", null]);
    const won = await move(owner, d.id, { expectedVersion: 3, targetStageId: stage("Won"), closingAmount: "140" });
    ok(won);
    assert.deepEqual([won.body.data.stage.category, won.body.data.closingAmount, won.body.data.lostReason, won.body.data.amount], ["WON", "140.00", null, "150.00"]);
    assert.ok(won.body.data.closedAt);
    const reopened = await reopen(owner, d.id, { expectedVersion: 4, targetStageId: stage("Negotiation") });
    ok(reopened);
    assert.deepEqual([reopened.body.data.closedAt, reopened.body.data.closingAmount, reopened.body.data.lostReason, reopened.body.data.stage.name], [null, null, null, "Negotiation"]);

    const rows = await entries(d.id);
    assert.deepEqual(
      rows.map((r) => [r.sequence, r.kind, r.from_stage_id, r.to_stage_id, r.to_category, r.to_probability, r.amount, r.previous_amount, r.closing_amount, r.lost_reason]),
      [
        [1, "CREATED", null, stage("New"), "OPEN", 25, "100.00", null, null, null],
        [2, "AMOUNT_CHANGED", null, stage("New"), "OPEN", 25, "150.00", "100.00", null, null],
        [3, "STAGE_CHANGED", stage("New"), stage("Proposal"), "OPEN", 50, "150.00", null, null, null],
        [4, "WON", stage("Proposal"), stage("Won"), "WON", 100, "150.00", null, "140.00", null],
        [5, "REOPENED", stage("Won"), stage("Negotiation"), "OPEN", 75, "150.00", null, null, null],
      ],
    );
    for (const r of rows) {
      assert.deepEqual([r.workspace_id, r.pipeline_id, r.changed_by_membership_id], [ws.id, pipeline.id, ownerId]);
      assert.match(r.request_id, /^[0-9a-f-]{36}$/);
      assert.ok(r.changed_at instanceof Date);
    }
    // Each entry's request ID is the one its audit entry carries (Sales §F, correlation).
    const audits = await audit(d.id);
    assert.deepEqual(audits.map((a) => a.action), ["deal.created", "deal.updated", "deal.moved", "deal.won", "deal.reopened"]);
    assert.deepEqual(rows.map((r) => r.request_id), audits.map((a) => a.request_id));
    assert.deepEqual(audits[2].changes, { stageId: { old: stage("New"), new: stage("Proposal") } });
    assert.deepEqual(audits[3].changes, { stageId: { old: stage("Proposal"), new: stage("Won") }, closingAmount: { old: null, new: "140.00" } });
    assert.deepEqual(audits[4].changes, { stageId: { old: stage("Won"), new: stage("Negotiation") }, closingAmount: { old: "140.00", new: null } });

    // A later probability change never rewrites earlier snapshots (BR-SAL-010).
    const version = await pipelineVersion(pipeline.id);
    ok(await call("PATCH", T.stage, { path: at(T.stage, { pipelineId: pipeline.id, stageId: stage("New") }), as: owner, body: { expectedVersion: version, probability: 30 } }));
    assert.deepEqual((await entries(d.id)).map((r) => r.to_probability), [25, 25, 50, 100, 75]);
    const api = await history(owner, d.id);
    ok(api);
    assert.deepEqual(
      api.body.data.map((e) => [e.sequence, e.kind, e.fromStage?.name ?? null, e.toStage.name, e.toCategory, e.toProbability, e.closingAmount]),
      [
        [1, "CREATED", null, "New", "OPEN", 25, null],
        [2, "AMOUNT_CHANGED", null, "New", "OPEN", 25, null],
        [3, "STAGE_CHANGED", "New", "Proposal", "OPEN", 50, null],
        [4, "WON", "Proposal", "Won", "WON", 100, "140.00"],
        [5, "REOPENED", "Won", "Negotiation", "OPEN", 75, null],
      ],
    );
    ok(await call("PATCH", T.stage, { path: at(T.stage, { pipelineId: pipeline.id, stageId: stage("New") }), as: owner, body: { expectedVersion: version + 1, probability: 25 } }));
  });

  await t.test("AC-SAL-025 BR-SAL-016 closing as Lost needs a 1–500 code point reason; the closing amount defaults to the amount", async () => {
    const d = await deal(owner, { amount: "2500.5" });
    const before = await snapshot(d.id);
    const missing = await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Lost") });
    refused(missing, 400, "LOST_REASON_REQUIRED");
    assert.ok(missing.body.error.details.lostReason);
    for (const lostReason of ["", "   ", "x".repeat(501), `${"😀".repeat(500)}a`, "bad\u0007char"]) {
      refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Lost"), lostReason }), 400, "INVALID_INPUT");
    }
    assert.deepEqual(await snapshot(d.id), before, "a refused close changes nothing");
    // 500 code points (each emoji is two UTF-16 units) is the upper bound; line breaks are kept and normalized.
    const tooLong = `${"😀".repeat(499)}\r\nz`;
    refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Lost"), lostReason: tooLong }), 400, "INVALID_INPUT");
    const longest = `${"😀".repeat(498)}\r\nz`;
    const lost = await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Lost"), lostReason: `  ${longest}  ` });
    ok(lost);
    assert.deepEqual([lost.body.data.stage.category, lost.body.data.closingAmount, lost.body.data.lostReason], ["LOST", "2500.50", `${"😀".repeat(498)}\nz`]);
    const [, entry] = await entries(d.id);
    assert.deepEqual([entry.kind, entry.to_category, entry.to_probability, entry.closing_amount, entry.lost_reason], ["LOST", "LOST", 0, "2500.50", `${"😀".repeat(498)}\nz`]);
    const [, lostAudit] = await audit(d.id);
    assert.equal(lostAudit.action, "deal.lost");
    assert.deepEqual(lostAudit.changes.lostReason, { changed: true }, "BR-AUD-003: the reason's text is never audited");
    assert.ok(!JSON.stringify(lostAudit.changes).includes("😀"));
    assert.equal((await events(d.id)).length, 0, "a Lost close emits no deal-won event");
    assert.deepEqual((await allEvents(d.id)).map((event) => event.type).sort(), ["sales.deal-assigned", "sales.deal-created", "sales.deal-lost", "sales.deal-stage-changed"]);
    const read = await history(owner, d.id);
    assert.equal(read.body.data[1].lostReason, `${"😀".repeat(498)}\nz`);
  });

  await t.test("closing amounts are exact decimals within the amount bounds; close fields only apply to closes", async () => {
    const d = await deal(owner, { amount: "10" });
    for (const closingAmount of ["-1", "1.234", "1e3", "NaN", "10000000000000000.00", "", 12]) {
      refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Won"), closingAmount }), 400, "INVALID_INPUT");
    }
    refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Proposal"), closingAmount: "5" }), 400, "INVALID_INPUT");
    refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Proposal"), lostReason: "No" }), 400, "INVALID_INPUT");
    refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Won"), lostReason: "No" }), 400, "INVALID_INPUT");
    refused(await move(owner, d.id, { expectedVersion: 1 }), 400, "INVALID_INPUT");
    refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: "not-a-uuid" }), 400, "INVALID_INPUT");
    refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Won"), stageId: stage("Won") }), 400, "INVALID_INPUT");
    refused(await move(owner, d.id, { expectedVersion: 0, targetStageId: stage("Won") }), 400, "INVALID_INPUT");
    refused(await reopen(owner, d.id, { expectedVersion: 1 }), 400, "INVALID_INPUT");
    assert.equal((await row(d.id)).version, 1);
    const max = await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Won"), closingAmount: "9999999999999999.99" });
    ok(max);
    assert.equal(max.body.data.closingAmount, "9999999999999999.99");
    const zero = await deal(owner, { amount: "10" });
    const free = await move(owner, zero.id, { expectedVersion: 1, targetStageId: stage("Won"), closingAmount: "0" });
    ok(free);
    assert.equal(free.body.data.closingAmount, "0.00");
  });

  await t.test("moving an open deal to its own stage changes nothing", async () => {
    const d = await deal();
    const before = await snapshot(d.id);
    const same = await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("New") });
    ok(same);
    assert.equal(same.body.data.version, 1);
    assert.deepEqual(await snapshot(d.id), before);
    refused(await move(owner, d.id, { expectedVersion: 9, targetStageId: stage("New") }), 409, "VERSION_CONFLICT");
  });

  await t.test("a moved, reopened deal is placed last among the open deals of its new stage", async () => {
    const p = await newPipeline();
    const first = await deal(owner, {}, p);
    const second = await deal(owner, { stageId: stage("Proposal", p) }, p);
    ok(await move(owner, first.id, { expectedVersion: 1, targetStageId: stage("Proposal", p) }));
    assert.ok(Number((await row(first.id)).sort_order) > Number((await row(second.id)).sort_order));
    const third = await deal(owner, {}, p);
    ok(await move(owner, third.id, { expectedVersion: 1, targetStageId: stage("Won", p) }));
    ok(await reopen(owner, third.id, { expectedVersion: 2, targetStageId: stage("Proposal", p) }));
    assert.ok(Number((await row(third.id)).sort_order) > Number((await row(first.id)).sort_order));
  });

  await t.test("AC-SAL-026 AC-SAL-018 a closed deal changes stage or amount only by reopening; reopening keeps earlier snapshots", async () => {
    const d = await deal(owner, { amount: "300" });
    ok(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Lost"), lostReason: "Budget cut", closingAmount: "250" }));
    const before = await snapshot(d.id);
    for (const target of ["New", "Won", "Lost", "Proposal"]) {
      refused(await move(owner, d.id, { expectedVersion: 2, targetStageId: stage(target) }), 409, "DEAL_CLOSED");
    }
    refused(await update(owner, d.id, { expectedVersion: 2, amount: "1" }), 409, "DEAL_CLOSED");
    assert.deepEqual(await snapshot(d.id), before);
    const earlier = await entries(d.id);
    const reopened = await reopen(owner, d.id, { expectedVersion: 2, targetStageId: stage("New") });
    ok(reopened);
    const stored = await row(d.id);
    assert.deepEqual([stored.closed_at, stored.closing_amount, stored.lost_reason, stored.stage_id, stored.version], [null, null, null, stage("New"), 3]);
    const after = await entries(d.id);
    assert.deepEqual(after.slice(0, earlier.length), earlier, "earlier entries are unchanged");
    assert.deepEqual([after.at(-1).kind, after.at(-1).from_stage_id, after.at(-1).closing_amount, after.at(-1).lost_reason], ["REOPENED", stage("Lost"), null, null]);
    const reopenedAudit = (await audit(d.id)).at(-1);
    assert.deepEqual(reopenedAudit.changes, { stageId: { old: stage("Lost"), new: stage("New") }, closingAmount: { old: "250.00", new: null }, lostReason: { changed: true } });
    // Open again, the amount can change and the deal can move.
    ok(await update(owner, d.id, { expectedVersion: 3, amount: "320" }));
    ok(await move(owner, d.id, { expectedVersion: 4, targetStageId: stage("Proposal") }));
  });

  await t.test("AC-SAL-028 reopening needs a closed deal and an active Open stage of its pipeline", async () => {
    const d = await deal();
    refused(await reopen(owner, d.id, { expectedVersion: 1, targetStageId: stage("Proposal") }), 409, "DEAL_NOT_CLOSED");
    ok(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Won") }));
    const before = await snapshot(d.id);
    refused(await reopen(owner, d.id, { expectedVersion: 2, targetStageId: stage("Won") }), 400, "STAGE_NOT_OPEN");
    refused(await reopen(owner, d.id, { expectedVersion: 2, targetStageId: stage("Lost") }), 400, "STAGE_NOT_OPEN");
    const other = await newPipeline();
    refused(await reopen(owner, d.id, { expectedVersion: 2, targetStageId: stage("New", other) }), 400, "STAGE_NOT_IN_PIPELINE");
    refused(await reopen(owner, d.id, { expectedVersion: 1, targetStageId: stage("New") }), 409, "VERSION_CONFLICT");
    assert.deepEqual(await snapshot(d.id), before);
  });

  await t.test("AC-SAL-021 a stage of another pipeline or workspace is refused, and the database refuses it too", async () => {
    const d = await deal();
    const other = await newPipeline();
    const before = await snapshot(d.id);
    for (const target of ["New", "Won", "Lost"]) {
      refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage(target, other) }), 400, "STAGE_NOT_IN_PIPELINE");
    }
    const boss = await user("Fay Foreign");
    const foreign = await workspace("Foreign Co", [{ user: boss, role: "OWNER" }]);
    const foreignPipeline = await newPipeline(foreign.id, boss);
    refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("New", foreignPipeline) }), 400, "STAGE_NOT_IN_PIPELINE");
    refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: "00000000-0000-4000-8000-000000000000" }), 400, "STAGE_NOT_IN_PIPELINE");
    assert.deepEqual(await snapshot(d.id), before);
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      await assert.rejects(
        appRole.query("update deals set stage_id = $2 where id = $1", [d.id, stage("Proposal", other)]),
        (error) => error.code === "23503" && error.constraint === "deals_stage_fk",
      );
    } finally {
      await appRole.query("rollback");
    }
  });

  await t.test("the close fields stay consistent in the database: a close time with a closing amount, a reason only when closed", async () => {
    const d = await deal();
    await appRole.query("begin");
    try {
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      for (const [sql, constraint] of [
        ["update deals set closed_at = now() where id = $1", "deals_close_fields"],
        ["update deals set closing_amount = 1 where id = $1", "deals_close_fields"],
        ["update deals set lost_reason = 'x' where id = $1", "deals_lost_reason_closed"],
      ]) {
        await appRole.query("savepoint s");
        await assert.rejects(appRole.query(sql, [d.id]), (error) => error.code === "23514" && error.constraint === constraint);
        await appRole.query("rollback to savepoint s");
      }
    } finally {
      await appRole.query("rollback");
    }
  });

  await t.test("AC-SAL-044 BR-SAL-027 nothing moves or reopens into an archived stage or a stage of an archived pipeline", async () => {
    const p = await newPipeline();
    const d = await deal(owner, {}, p);
    const closed = await deal(owner, {}, p);
    ok(await move(owner, closed.id, { expectedVersion: 1, targetStageId: stage("Won", p) }));
    ok(await archiveStage(p, "Negotiation"), 204);
    const before = await snapshot(d.id);
    refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Negotiation", p) }), 400, "STAGE_ARCHIVED");
    assert.deepEqual(await snapshot(d.id), before);
    const closedBefore = await snapshot(closed.id);
    refused(await reopen(owner, closed.id, { expectedVersion: 2, targetStageId: stage("Negotiation", p) }), 400, "STAGE_ARCHIVED");
    assert.deepEqual(await snapshot(closed.id), closedBefore);
    // An archived Won stage cannot receive a close either; the pipeline keeps another Won stage for that.
    const extra = await call("POST", `${W}/pipelines/{pipelineId}/stages`, {
      path: at(`${W}/pipelines/{pipelineId}/stages`, { pipelineId: p.id }), as: owner,
      body: { expectedVersion: await pipelineVersion(p.id), name: "Won (legacy)", category: "WON", probability: 100 },
    });
    ok(extra, 201);
    const legacy = extra.body.data.stages.find((s) => s.name === "Won (legacy)").id;
    ok(await call("DELETE", T.stage, { path: `${at(T.stage, { pipelineId: p.id, stageId: legacy })}?expectedVersion=${await pipelineVersion(p.id)}`, as: owner }), 204);
    refused(await move(owner, d.id, { expectedVersion: 1, targetStageId: legacy }), 400, "STAGE_ARCHIVED");
    // A stage of an archived pipeline: the pipeline archives once its open deal is closed.
    ok(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Lost", p), lostReason: "Gone quiet" }));
    ok(await call("DELETE", T.pipeline, { path: `${at(T.pipeline, { pipelineId: p.id })}?expectedVersion=${await pipelineVersion(p.id)}`, as: owner }), 204);
    refused(await reopen(owner, d.id, { expectedVersion: 2, targetStageId: stage("New", p) }), 400, "STAGE_ARCHIVED");
    assert.equal((await row(d.id)).stage_id, stage("Lost", p));
  });

  async function archiveStage(p, name) {
    return call("DELETE", T.stage, { path: `${at(T.stage, { pipelineId: p.id, stageId: stage(name, p) })}?expectedVersion=${await pipelineVersion(p.id)}`, as: owner });
  }

  await t.test("AC-SAL-007 AC-SAL-043 deals closed through the API no longer block archiving and stay listed by category", async () => {
    const p = await newPipeline();
    const open = await deal(owner, {}, p);
    const blocked = await call("DELETE", T.pipeline, { path: `${at(T.pipeline, { pipelineId: p.id })}?expectedVersion=${await pipelineVersion(p.id)}`, as: owner });
    refused(blocked, 409, "PIPELINE_HAS_OPEN_DEALS");
    const won = await deal(owner, {}, p);
    ok(await move(owner, won.id, { expectedVersion: 1, targetStageId: stage("Won", p) }));
    ok(await move(owner, open.id, { expectedVersion: 1, targetStageId: stage("Lost", p), lostReason: "No budget" }));
    const wonBefore = (await list(owner, `?pipelineId=${p.id}&state=won`)).body.data.map((x) => x.id);
    assert.deepEqual(wonBefore, [won.id]);
    // AC-SAL-043: archiving a Won stage holding only closed deals, with another Won stage present.
    const added = await call("POST", `${W}/pipelines/{pipelineId}/stages`, {
      path: at(`${W}/pipelines/{pipelineId}/stages`, { pipelineId: p.id }), as: owner,
      body: { expectedVersion: await pipelineVersion(p.id), name: "Won again", category: "WON", probability: 100 },
    });
    ok(added, 201);
    const historyBefore = await entries(won.id);
    ok(await archiveStage(p, "Won"), 204);
    const stored = await row(won.id);
    assert.deepEqual([stored.stage_id, Boolean(stored.closed_at), stored.closing_amount], [stage("Won", p), true, "100.00"]);
    assert.deepEqual(await entries(won.id), historyBefore);
    const wonAfter = await list(owner, `?pipelineId=${p.id}&state=won`);
    assert.deepEqual(wonAfter.body.data.map((x) => [x.id, x.stage.archived]), [[won.id, true]]);
    ok(await call("DELETE", T.pipeline, { path: `${at(T.pipeline, { pipelineId: p.id })}?expectedVersion=${await pipelineVersion(p.id)}`, as: owner }), 204);
    ok(await call("GET", T.deal, { path: at(T.deal, { dealId: won.id }), as: owner }));
  });

  await t.test("AC-SAL-020 two concurrent moves from the same version: one succeeds, one gets 409, one history entry", async () => {
    for (let round = 0; round < 6; round++) {
      const d = await deal();
      const targets = round % 2 ? ["Proposal", "Won"] : ["Won", "Negotiation"];
      const results = await Promise.all(targets.map((target, i) => move(i ? adminUser : owner, d.id, { expectedVersion: 1, targetStageId: stage(target) })));
      const statuses = results.map((r) => r.status).sort();
      assert.deepEqual(statuses, [200, 409], JSON.stringify(results.map((r) => r.body)));
      const loser = results.find((r) => r.status === 409);
      assert.equal(loser.body.error.code, "VERSION_CONFLICT");
      const winner = results.find((r) => r.status === 200).body.data;
      const rows = await entries(d.id);
      assert.equal(rows.length, 2, "exactly one new history entry");
      assert.equal(rows[1].to_stage_id, winner.stage.id);
      assert.equal((await row(d.id)).version, 2);
      assert.equal((await events(d.id)).length, winner.stage.category === "WON" ? 1 : 0);
    }
  });

  await t.test("AC-SAL-020 with both moves queued on the deal's row lock, the first wins and the second gets VERSION_CONFLICT", async () => {
    const holder = new pg.Client({
      host: process.env.PGHOST, port: Number(process.env.PGPORT), database: DATABASE,
      user: "folio_migrator", password: process.env.MIGRATION_PASSWORD,
    });
    await holder.connect();
    try {
      const d = await deal();
      const waiting = () => count("select count(distinct pid) from pg_locks where not granted");
      const until = async (n) => {
        for (let i = 0; i < 200 && (await waiting()) < n; i++) await new Promise((done) => setTimeout(done, 25));
        assert.equal(await waiting(), n, "the requests are queued on the deal row");
      };
      await holder.query("begin");
      await holder.query("select id from deals where id = $1 for update", [d.id]);
      const first = move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Won") });
      await until(1);
      // The second request targets another stage, so it does not queue behind the first on the stage lock.
      const second = move(adminUser, d.id, { expectedVersion: 1, targetStageId: stage("Proposal") });
      await until(2);
      await holder.query("commit");
      const [a, b] = await Promise.all([first, second]);
      ok(a);
      refused(b, 409, "VERSION_CONFLICT");
      assert.deepEqual((await entries(d.id)).map((r) => r.kind), ["CREATED", "WON"]);
      assert.equal((await events(d.id)).length, 1);
    } finally {
      await holder.query("rollback").catch(() => {});
      await holder.end();
    }
  });

  await t.test("AC-SAL-030 a deal won, reopened and won again has exactly two deal-won outbox rows, each from its close", async () => {
    const d = await deal(owner, { amount: "900" });
    const firstWin = await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Won") });
    ok(firstWin);
    ok(await reopen(owner, d.id, { expectedVersion: 2, targetStageId: stage("Proposal") }));
    ok(await move(owner, d.id, { expectedVersion: 3, targetStageId: stage("Lost"), lostReason: "Changed their mind" }));
    ok(await reopen(owner, d.id, { expectedVersion: 4, targetStageId: stage("New") }));
    const secondWin = await move(adminUser, d.id, { expectedVersion: 5, targetStageId: stage("Won"), closingAmount: "850" });
    ok(secondWin);
    const rows = await events(d.id);
    assert.equal(rows.length, 2);
    const history = await entries(d.id);
    const wins = history.filter((h) => h.kind === "WON");
    assert.deepEqual(rows.map((r) => [r.type, r.version, r.status, r.workspace_id, r.payload]), [
      ["sales.deal-won", 1, "PENDING", ws.id, { dealId: d.id, stageHistorySequence: wins[0].sequence }],
      ["sales.deal-won", 1, "PENDING", ws.id, { dealId: d.id, stageHistorySequence: wins[1].sequence }],
    ]);
    assert.deepEqual(rows.map((r) => r.actor_membership_id), [ownerId, adminId]);
    assert.deepEqual(rows.map((r) => r.correlation_id), [firstWin.headers.get("x-request-id"), secondWin.headers.get("x-request-id")]);
    assert.deepEqual(rows.map((r) => r.correlation_id), wins.map((w) => w.request_id), "the event and its history entry share the request");
    for (const r of rows) {
      assert.deepEqual([r.lease_until, r.published_at, r.publish_attempts], [null, null, 0]);
      assert.ok(r.available_at.getTime() <= Date.now() + 1000);
    }
  });

  await t.test("AC-SAL-049 AC-SAL-031 AC-PLT-015 a failure anywhere in a move, close or reopen leaves nothing behind", async () => {
    // A test-only trigger makes the history insert fail for one closing amount or one target stage.
    const failing = await newPipeline();
    await admin.query(`create function fail_history() returns trigger language plpgsql as $$
      begin if new.closing_amount = 777 or new.to_stage_id = '${stage("Negotiation", failing)}' then raise exception 'history refused'; end if; return new; end $$`);
    await admin.query("create trigger fail_history before insert on deal_history for each row execute function fail_history()");
    // A deferred trigger fails the transaction at commit, after every write including the outbox row (AC-SAL-031).
    await admin.query(`create function fail_at_commit() returns trigger language plpgsql as $$
      begin if new.type not in ('sales.deal-assigned', 'sales.deal-created') and exists (select 1 from deals where id = (new.payload->>'dealId')::uuid and amount = 778) then raise exception 'commit refused'; end if; return null; end $$`);
    await admin.query(`create constraint trigger fail_at_commit after insert on outbox_events deferrable initially deferred
      for each row execute function fail_at_commit()`);
    try {
      const a = await deal(owner, {}, failing);
      const before = await snapshot(a.id);
      const moved = await move(owner, a.id, { expectedVersion: 1, targetStageId: stage("Negotiation", failing) });
      assert.ok(moved.status >= 500, `got ${moved.status}`);
      assert.deepEqual(await snapshot(a.id), before, "a failed STAGE_CHANGED leaves the deal and audit unchanged");
      const won = await move(owner, a.id, { expectedVersion: 1, targetStageId: stage("Won", failing), closingAmount: "777" });
      assert.ok(won.status >= 500);
      assert.deepEqual(await snapshot(a.id), before, "a failed WON writes no deal change, audit or outbox row");
      const lost = await move(owner, a.id, { expectedVersion: 1, targetStageId: stage("Lost", failing), closingAmount: "777", lostReason: "x" });
      assert.ok(lost.status >= 500);
      assert.deepEqual(await snapshot(a.id), before);
      ok(await move(owner, a.id, { expectedVersion: 1, targetStageId: stage("Lost", failing), lostReason: "x" }));
      const closed = await snapshot(a.id);
      const reopened = await reopen(owner, a.id, { expectedVersion: 2, targetStageId: stage("Negotiation", failing) });
      assert.ok(reopened.status >= 500);
      assert.deepEqual(await snapshot(a.id), closed, "a failed REOPENED leaves the deal closed");
      // The commit-time failure: the close, its history, audit and outbox row all disappear together.
      const b = await deal(owner, { amount: "778" }, failing);
      const bBefore = await snapshot(b.id);
      const producerEvents = "select count(*) from outbox_events";
      const eventsBefore = await count(producerEvents);
      const late = await move(owner, b.id, { expectedVersion: 1, targetStageId: stage("Won", failing) });
      assert.ok(late.status >= 500, `got ${late.status}`);
      assert.deepEqual(await snapshot(b.id), bBefore);
      assert.equal(await count(producerEvents), eventsBefore, "no outbox row survives a rolled-back producer");
    } finally {
      await admin.query("drop trigger fail_at_commit on outbox_events");
      await admin.query("drop function fail_at_commit()");
      await admin.query("drop trigger fail_history on deal_history");
      await admin.query("drop function fail_history()");
    }
  });

  await t.test("Platform §7 the application inserts outbox rows only for its workspace and never changes or removes one", async () => {
    const d = await deal();
    ok(await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Won") }));
    const [event] = await events(d.id);
    const boss = await user("Ola Other");
    const other = await workspace("Other Co", [{ user: boss, role: "OWNER" }]);
    await appRole.query("begin");
    try {
      // No tenant context: nothing is visible and nothing can be written (fail closed).
      assert.equal((await appRole.query("select count(*) from outbox_events")).rows[0].count, "0");
      const insert = (workspaceId) =>
        appRole.query("insert into outbox_events (workspace_id, type, version, payload, actor_kind) values ($1, 'sales.deal-won', 1, '{}', 'SYSTEM')", [workspaceId]);
      await appRole.query("savepoint s");
      await assert.rejects(insert(ws.id), (error) => error.code === "42501");
      await appRole.query("rollback to savepoint s");
      await appRole.query("select set_config('app.workspace_id', $1, true)", [other.id]);
      assert.equal((await appRole.query("select count(*) from outbox_events where id = $1", [event.id])).rows[0].count, "0", "another workspace's events are invisible");
      await appRole.query("savepoint s");
      await assert.rejects(insert(ws.id), (error) => error.code === "42501", "a row for another workspace is refused");
      await appRole.query("rollback to savepoint s");
      await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
      assert.equal((await appRole.query("select count(*) from outbox_events where id = $1", [event.id])).rows[0].count, "1");
      for (const sql of ["update outbox_events set status = 'PUBLISHED', published_at = now() where id = $1", "delete from outbox_events where id = $1"]) {
        await appRole.query("savepoint s");
        await assert.rejects(appRole.query(sql, [event.id]), (error) => error.code === "42501");
        await appRole.query("rollback to savepoint s");
      }
      for (const [values, constraint] of [
        [["sales.deal-won", 1, "[]"], "outbox_events_payload_object"],
        [["Sales.DealWon", 1, "{}"], "outbox_events_type"],
        [["sales.deal-won", 0, "{}"], "outbox_events_version"],
        [["sales.deal-won", 1, JSON.stringify({ blob: "x".repeat(16384) })], "outbox_events_payload_size"],
      ]) {
        await appRole.query("savepoint s");
        await assert.rejects(
          appRole.query("insert into outbox_events (workspace_id, type, version, payload, actor_kind) values ($1, $2, $3, $4::jsonb, 'SYSTEM')", [ws.id, ...values]),
          (error) => error.code === "23514" && error.constraint === constraint,
        );
        await appRole.query("rollback to savepoint s");
      }
    } finally {
      await appRole.query("rollback");
    }
  });

  await t.test("AC-SAL-035 visibility: Reps move their own deals, Managers their scope; others' and other workspaces' deals are 404", async () => {
    const mine = await deal(rep, { ownerMembershipId: repId });
    const theirs = await deal(owner, { ownerMembershipId: otherRepId });
    ok(await move(rep, mine.id, { expectedVersion: 1, targetStageId: stage("Proposal") }));
    ok(await move(manager, mine.id, { expectedVersion: 2, targetStageId: stage("Won") }), 200);
    ok(await reopen(rep, mine.id, { expectedVersion: 3, targetStageId: stage("New") }));
    const before = await snapshot(theirs.id);
    refused(await move(rep, theirs.id, { expectedVersion: 1, targetStageId: stage("Won") }), 404, "NOT_FOUND");
    refused(await move(manager, theirs.id, { expectedVersion: 1, targetStageId: stage("Won") }), 404, "NOT_FOUND");
    ok(await move(owner, theirs.id, { expectedVersion: 1, targetStageId: stage("Lost"), lostReason: "Lost" }));
    refused(await reopen(rep, theirs.id, { expectedVersion: 2, targetStageId: stage("New") }), 404, "NOT_FOUND");
    assert.equal((await row(theirs.id)).version, before.deal.version + 1);
    const boss = await user("Xena Elsewhere");
    const other = await workspace("Elsewhere Co", [{ user: boss, role: "OWNER" }]);
    const otherPipeline = await newPipeline(other.id, boss);
    const foreign = await deal(boss, {}, otherPipeline, other.id);
    // A member of A names B's deal in A's workspace, and a member of B names A's deal.
    refused(await move(owner, foreign.id, { expectedVersion: 1, targetStageId: stage("Won", otherPipeline) }), 404, "NOT_FOUND");
    refused(await reopen(owner, foreign.id, { expectedVersion: 1, targetStageId: stage("New", otherPipeline) }), 404, "NOT_FOUND");
    refused(await move(boss, foreign.id, { expectedVersion: 1, targetStageId: stage("Won", otherPipeline) }), 404, "NOT_FOUND");
    refused(await move(boss, mine.id, { expectedVersion: 4, targetStageId: stage("Won") }, { workspaceId: other.id }), 404, "NOT_FOUND");
    // Outside their workspace a caller has no membership at all.
    const outsider = await move(boss, mine.id, { expectedVersion: 4, targetStageId: stage("Won") });
    assert.equal(outsider.status, 404);
    assert.equal((await row(foreign.id)).version, 1);
    assert.equal((await row(mine.id)).version, 4);
  });

  await t.test("D66 an archived deal is restored before it moves, closes or reopens", async () => {
    const d = await deal();
    ok(await archiveDeal(owner, d.id, 1), 204);
    const before = await snapshot(d.id);
    refused(await move(owner, d.id, { expectedVersion: 2, targetStageId: stage("Won") }), 409, "DEAL_ARCHIVED");
    refused(await move(owner, d.id, { expectedVersion: 2, targetStageId: stage("Proposal") }), 409, "DEAL_ARCHIVED");
    assert.deepEqual(await snapshot(d.id), before);
    ok(await restoreDeal(owner, d.id, 2));
    ok(await move(owner, d.id, { expectedVersion: 3, targetStageId: stage("Won") }));
    ok(await archiveDeal(owner, d.id, 4), 204);
    refused(await reopen(owner, d.id, { expectedVersion: 5, targetStageId: stage("New") }), 409, "DEAL_ARCHIVED");
    refused(await reopen(owner, d.id, { expectedVersion: 4, targetStageId: stage("New") }), 409, "VERSION_CONFLICT");
  });

  await t.test("AC-SAL-042 move and reopen need CSRF proof and the configured Origin", async () => {
    const d = await deal();
    const closed = await deal();
    ok(await move(owner, closed.id, { expectedVersion: 1, targetStageId: stage("Won") }));
    const before = [await snapshot(d.id), await snapshot(closed.id)];
    for (const headers of [{ "X-CSRF-Token": "" }, { "X-CSRF-Token": "forged" }, { Origin: "https://evil.example" }]) {
      assert.equal((await move(owner, d.id, { expectedVersion: 1, targetStageId: stage("Won") }, { headers })).status, 403);
      assert.equal((await reopen(owner, closed.id, { expectedVersion: 2, targetStageId: stage("New") }, { headers })).status, 403);
    }
    assert.deepEqual([await snapshot(d.id), await snapshot(closed.id)], before);
  });
});
