import assert from "node:assert/strict";
import { randomInt } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  pipelines: `${W}/pipelines`,
  stage: `${W}/pipelines/{pipelineId}/stages/{stageId}`,
  board: `${W}/pipelines/{pipelineId}/board`,
  deals: `${W}/deals`,
  deal: `${W}/deals/{dealId}`,
  restore: `${W}/deals/{dealId}/restore`,
  move: `${W}/deals/{dealId}/move`,
  reorder: `${W}/deals/{dealId}/reorder`,
  history: `${W}/deals/{dealId}/history`,
};
const template = [
  { name: "New", category: "OPEN", probability: 10 },
  { name: "Proposal", category: "OPEN", probability: 50 },
  { name: "Won", category: "WON", probability: 100 },
  { name: "Negotiation", category: "OPEN", probability: 75 },
  { name: "Lost", category: "LOST", probability: 0 },
];
/** AC-SAL-024 runs for one minute; FOLIO_CONTENTION_MS shortens it for local iteration only. */
const contentionMs = Number(process.env.FOLIO_CONTENTION_MS ?? 60000);

// Integration against PostgreSQL and Redis; every response is validated against the bundled contract
// (TC-SAL-007). Covers TC-SAL-004 (reorder, rebalance and neighbours under contention: AC-SAL-022, 023, 024),
// TC-SAL-005 (board by scope, owner filter, closed columns and archived stages: AC-SAL-019 board part, 027, 050), the
// reorder parts of AC-SAL-029, 035 and 042, history paging (AC-SAL-034), and board paging and query validation.
test("Board, reorder and rebalance against PostgreSQL and Redis", async (t) => {
  const { admin, adminSession, user, workspace, count, cleanup } = await startStack(t, "folio_board_test");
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
  const ws = await workspace("Board Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" }, { user: otherRep, role: "REP" },
  ]);
  const [ownerId, , managerId, repId, otherRepId] = ws.memberships;
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, membershipId, isManager]);
  }

  const at = (tpl, ids = {}, workspaceId = ws.id) => path(tpl, { workspaceId, ...ids });
  let serial = 0;
  const unique = (prefix) => `${prefix} ${String(++serial).padStart(3, "0")}`;
  const newPipeline = async (workspaceId = ws.id, as = owner) => {
    const res = await call("POST", T.pipelines, { path: at(T.pipelines, {}, workspaceId), as, body: { name: unique("Pipeline"), stages: template } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const p = res.body.data;
    return { ...p, stage: (name) => p.stages.find((s) => s.name === name).id };
  };
  const deal = async (p, overrides = {}, as = owner, workspaceId = ws.id) => {
    const body = { title: unique("Deal"), amount: "100", pipelineId: p.id, stageId: p.stage("New"), ...overrides };
    const res = await call("POST", T.deals, { path: at(T.deals, {}, workspaceId), as, body });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const board = (as, p, query = "", workspaceId = ws.id) => call("GET", T.board, { path: `${at(T.board, { pipelineId: p.id }, workspaceId)}${query}`, as });
  const reorder = (as, dealId, body, options = {}) => call("POST", T.reorder, { path: at(T.reorder, { dealId }, options.workspaceId), as, body, ...options });
  const move = (as, dealId, body) => call("POST", T.move, { path: at(T.move, { dealId }), as, body });
  const version = async (dealId) => (await admin.query("select version from deals where id = $1", [dealId])).rows[0].version;
  /** The stage's open, non-archived deals in board order, as IDs. */
  const order = async (stageId) =>
    (await admin.query("select id from deals where stage_id = $1 and closed_at is null and archived_at is null order by sort_order, id", [stageId])).rows.map((r) => r.id);
  const positions = async (stageId) =>
    (await admin.query("select sort_order from deals where stage_id = $1 and closed_at is null and archived_at is null", [stageId])).rows.map((r) => Number(r.sort_order));
  const column = (res, key) => res.body.data.columns.find((c) => c.key === key);
  const ok = (res, status = 200) => assert.equal(res.status, status, JSON.stringify(res.body));
  const refused = (res, status, code) => assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));

  await t.test("the board has one column per active Open stage in order, and one Won and one Lost column", async () => {
    const p = await newPipeline();
    const empty = await board(owner, p);
    ok(empty);
    assert.equal(empty.body.data.pipelineId, p.id);
    assert.deepEqual(
      empty.body.data.columns.map((c) => [c.key, c.category, c.stageId, c.count, c.total, c.deals.length, c.nextCursor]),
      [
        [p.stage("New"), "OPEN", p.stage("New"), 0, "0.00", 0, null],
        [p.stage("Proposal"), "OPEN", p.stage("Proposal"), 0, "0.00", 0, null],
        ["WON", "WON", null, 0, "0.00", 0, null],
        [p.stage("Negotiation"), "OPEN", p.stage("Negotiation"), 0, "0.00", 0, null],
        ["LOST", "LOST", null, 0, "0.00", 0, null],
      ],
    );
    assert.equal(empty.headers.get("cache-control"), "no-store");
  });

  await t.test("AC-SAL-027 counts and totals cover only the deals the viewer may see, every page of them", async () => {
    const p = await newPipeline();
    const owners = [repId, repId, repId, otherRepId, otherRepId, managerId, ownerId, ownerId, null, otherRepId];
    const made = [];
    for (const [i, ownerMembershipId] of owners.entries()) made.push(await deal(p, { amount: `${(i + 1) * 100}.25`, ownerMembershipId }));
    const sum = (indexes) => indexes.reduce((total, i) => total + (i + 1) * 100 + 0.25, 0).toFixed(2);
    const all = column(await board(owner, p), p.stage("New"));
    assert.deepEqual([all.count, all.total, all.deals.length], [10, sum([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]), 10]);
    assert.deepEqual(all.deals.map((d) => d.id), made.map((d) => d.id), "board order is creation order");
    const repColumn = column(await board(rep, p), p.stage("New"));
    assert.deepEqual([repColumn.count, repColumn.total], [3, sum([0, 1, 2])]);
    assert.deepEqual(repColumn.deals.map((d) => d.id), made.slice(0, 3).map((d) => d.id));
    const managerColumn = column(await board(manager, p), p.stage("New"));
    assert.deepEqual([managerColumn.count, managerColumn.total], [4, sum([0, 1, 2, 5])]);
    // The totals stay those of every visible deal when only a page is returned.
    const paged = column(await board(rep, p, "?limit=2"), p.stage("New"));
    assert.deepEqual([paged.count, paged.total, paged.deals.length, typeof paged.nextCursor], [3, sum([0, 1, 2]), 2, "string"]);
    const next = await board(rep, p, `?stageId=${p.stage("New")}&limit=2&cursor=${encodeURIComponent(paged.nextCursor)}`);
    ok(next);
    assert.equal(next.body.data.columns.length, 1);
    assert.deepEqual(next.body.data.columns[0].deals.map((d) => d.id), [made[2].id]);
    assert.equal(next.body.data.columns[0].nextCursor, null);
    // Owner filter: one member, or unassigned for Owners and Admins only.
    const filtered = column(await board(owner, p, `?owner=${otherRepId}`), p.stage("New"));
    assert.deepEqual([filtered.count, filtered.total], [3, sum([3, 4, 9])]);
    const unassigned = column(await board(adminUser, p, "?owner=unassigned"), p.stage("New"));
    assert.deepEqual([unassigned.count, unassigned.deals.map((d) => d.id)], [1, [made[8].id]]);
    const repUnassigned = column(await board(rep, p, "?owner=unassigned"), p.stage("New"));
    assert.deepEqual([repUnassigned.count, repUnassigned.total, repUnassigned.deals], [0, "0.00", []]);
    // A card carries what the board shows.
    const card = all.deals[0];
    assert.deepEqual(
      [card.title, card.amount, card.closingAmount, card.stage, card.ownerMembershipId, card.ownerName, card.closedAt, card.version],
      [made[0].title, "100.25", null, { id: p.stage("New"), name: "New", archived: false }, repId, "Rae Rep", null, 1],
    );
  });

  await t.test("AC-SAL-019 AC-SAL-050 closed columns: the last 30 days by category, archived stages marked, archived deals absent", async () => {
    const p = await newPipeline();
    const won = await deal(p, { amount: "500" });
    ok(await move(owner, won.id, { expectedVersion: 1, targetStageId: p.stage("Won"), closingAmount: "450" }));
    const lost = await deal(p, { amount: "70" });
    ok(await move(owner, lost.id, { expectedVersion: 1, targetStageId: p.stage("Lost"), lostReason: "Too late" }));
    const old = await deal(p, { amount: "999" });
    ok(await move(owner, old.id, { expectedVersion: 1, targetStageId: p.stage("Won") }));
    await admin.query("update deals set closed_at = now() - interval '31 days' where id = $1", [old.id]);
    const hiddenDeal = await deal(p, { amount: "5" });
    ok(await call("DELETE", T.deal, { path: `${at(T.deal, { dealId: hiddenDeal.id })}?expectedVersion=1`, as: owner }), 204);
    // A second Won stage is added, then the original one archived: its deal stays in the Won column, marked.
    const pv = async () => (await admin.query("select version from pipelines where id = $1", [p.id])).rows[0].version;
    const added = await call("POST", `${W}/pipelines/{pipelineId}/stages`, {
      path: at(`${W}/pipelines/{pipelineId}/stages`, { pipelineId: p.id }), as: owner,
      body: { expectedVersion: await pv(), name: "Signed", category: "WON", probability: 100 },
    });
    ok(added, 201);
    ok(await call("DELETE", T.stage, { path: `${at(T.stage, { pipelineId: p.id, stageId: p.stage("Won") })}?expectedVersion=${await pv()}`, as: owner }), 204);
    const res = await board(owner, p);
    ok(res);
    const wonColumn = column(res, "WON");
    assert.deepEqual([wonColumn.count, wonColumn.total], [1, "450.00"], "the closing amount, last 30 days only");
    assert.deepEqual(wonColumn.deals.map((d) => [d.id, d.stage.name, d.stage.archived, d.closingAmount]), [[won.id, "Won", true, "450.00"]]);
    const lostColumn = column(res, "LOST");
    assert.deepEqual([lostColumn.count, lostColumn.total, lostColumn.deals.map((d) => d.id)], [1, "70.00", [lost.id]]);
    assert.ok(lostColumn.deals[0].closedAt);
    assert.equal(column(res, p.stage("New")).count, 0, "the archived deal is not on the board");
    // The Won column sits where the first active Won stage is; "won" pages it alone.
    const only = await board(owner, p, "?state=won");
    assert.deepEqual(only.body.data.columns.map((c) => c.key), ["WON"]);
  });

  await t.test("board queries are validated; another workspace's pipeline is 404", async () => {
    const p = await newPipeline();
    const other = await newPipeline();
    for (const query of [
      "?limit=0", "?limit=101", "?limit=1e1", "?state=open", `?stageId=${p.stage("New")}&state=won`, "?cursor=abc",
      `?stageId=${p.stage("Won")}`, `?stageId=${other.stage("New")}`, "?owner=someone", "?extra=1",
    ]) {
      const res = await board(owner, p, query);
      assert.equal(res.status, 400, `${query}: ${JSON.stringify(res.body)}`);
    }
    // A cursor belongs to its column, filter and workspace.
    for (let i = 0; i < 3; i++) await deal(p);
    const first = column(await board(owner, p, "?limit=1"), p.stage("New"));
    refused(await board(owner, p, `?stageId=${p.stage("Proposal")}&cursor=${encodeURIComponent(first.nextCursor)}`), 400, "INVALID_INPUT");
    refused(await board(owner, p, `?stageId=${p.stage("New")}&owner=${ownerId}&cursor=${encodeURIComponent(first.nextCursor)}`), 400, "INVALID_INPUT");
    const boss = await user("Fay Foreign");
    const foreign = await workspace("Foreign Co", [{ user: boss, role: "OWNER" }]);
    const foreignPipeline = await newPipeline(foreign.id, boss);
    refused(await board(owner, foreignPipeline), 404, "NOT_FOUND");
    refused(await board(boss, p, "", foreign.id), 404, "NOT_FOUND");
    refused(await board(owner, { id: "00000000-0000-4000-8000-000000000000" }), 404, "NOT_FOUND");
  });

  await t.test("reorder places a deal between, above or below its neighbours, and writes no history or audit (AC-SAL-029)", async () => {
    const p = await newPipeline();
    const [a, b, c, d] = [await deal(p), await deal(p), await deal(p), await deal(p)];
    const stage = p.stage("New");
    const histories = await count("select count(*) from deal_history");
    const audits = await count("select count(*) from audit_logs");
    ok(await reorder(owner, d.id, { expectedVersion: 1, afterDealId: a.id, beforeDealId: b.id }));
    assert.deepEqual(await order(stage), [a.id, d.id, b.id, c.id]);
    ok(await reorder(owner, c.id, { expectedVersion: 1, beforeDealId: a.id }));
    assert.deepEqual(await order(stage), [c.id, a.id, d.id, b.id]);
    ok(await reorder(owner, c.id, { expectedVersion: 2, afterDealId: b.id }));
    assert.deepEqual(await order(stage), [a.id, d.id, b.id, c.id]);
    const res = await reorder(owner, a.id, { expectedVersion: 1, afterDealId: d.id });
    ok(res);
    assert.equal(res.body.data.version, 2);
    assert.deepEqual(await order(stage), [d.id, a.id, b.id, c.id]);
    assert.equal(await count("select count(*) from deal_history"), histories, "reorders write no history");
    assert.equal(await count("select count(*) from audit_logs"), audits, "reorders write no audit entry");
    assert.deepEqual(column(await board(owner, p), stage).deals.map((x) => x.id), [d.id, a.id, b.id, c.id]);
  });

  await t.test("a move into another stage takes neighbours and writes STAGE_CHANGED; with its own stage it only reorders", async () => {
    const p = await newPipeline();
    const [x, y] = [await deal(p, { stageId: p.stage("Proposal") }), await deal(p, { stageId: p.stage("Proposal") })];
    const m = await deal(p);
    ok(await move(owner, m.id, { expectedVersion: 1, targetStageId: p.stage("Proposal"), afterDealId: x.id, beforeDealId: y.id }));
    assert.deepEqual(await order(p.stage("Proposal")), [x.id, m.id, y.id]);
    assert.equal((await admin.query("select count(*) from deal_history where deal_id = $1 and kind = 'STAGE_CHANGED'", [m.id])).rows[0].count, "1");
    ok(await move(owner, m.id, { expectedVersion: 2, targetStageId: p.stage("Proposal"), beforeDealId: x.id }));
    assert.deepEqual(await order(p.stage("Proposal")), [m.id, x.id, y.id]);
    assert.equal((await admin.query("select count(*) from deal_history where deal_id = $1", [m.id])).rows[0].count, "2", "a reorder by move writes no history");
    refused(await move(owner, m.id, { expectedVersion: 3, targetStageId: p.stage("Won"), afterDealId: x.id }), 400, "INVALID_INPUT");
    refused(await move(owner, m.id, { expectedVersion: 3, targetStageId: p.stage("New"), afterDealId: x.id }), 409, "STALE_NEIGHBOUR");
    assert.equal(await version(m.id), 3);
  });

  await t.test("AC-SAL-022 neighbours that moved, closed, were archived or are hidden: 409 STALE_NEIGHBOUR, order unchanged", async () => {
    const p = await newPipeline();
    const [a, b, c] = [await deal(p, { ownerMembershipId: repId }), await deal(p, { ownerMembershipId: repId }), await deal(p, { ownerMembershipId: repId })];
    const hidden = await deal(p, { ownerMembershipId: otherRepId });
    const elsewhere = await deal(p, { stageId: p.stage("Proposal") });
    const closed = await deal(p);
    ok(await move(owner, closed.id, { expectedVersion: 1, targetStageId: p.stage("Won") }));
    const archived = await deal(p);
    ok(await call("DELETE", T.deal, { path: `${at(T.deal, { dealId: archived.id })}?expectedVersion=1`, as: owner }), 204);
    const stage = p.stage("New");
    const before = await order(stage);
    for (const body of [
      { afterDealId: elsewhere.id },
      { afterDealId: closed.id },
      { beforeDealId: archived.id },
      { afterDealId: "00000000-0000-4000-8000-000000000000" },
      { afterDealId: c.id, beforeDealId: a.id },
    ]) {
      refused(await reorder(owner, b.id, { expectedVersion: 1, ...body }), 409, "STALE_NEIGHBOUR");
    }
    // A Rep cannot name a deal they cannot see; the answer is the same as for a missing one.
    refused(await reorder(rep, b.id, { expectedVersion: 1, afterDealId: hidden.id }), 409, "STALE_NEIGHBOUR");
    // A neighbour that moved to another stage since the client loaded the board.
    ok(await move(owner, c.id, { expectedVersion: 1, targetStageId: p.stage("Proposal") }));
    refused(await reorder(owner, a.id, { expectedVersion: 1, afterDealId: c.id }), 409, "STALE_NEIGHBOUR");
    assert.deepEqual(await order(stage), before.filter((id) => id !== c.id));
    assert.deepEqual([await version(a.id), await version(b.id)], [1, 1]);
    for (const body of [{}, { afterDealId: b.id }, { afterDealId: a.id, beforeDealId: a.id }, { afterDealId: "x" }, { afterDealId: a.id, extra: 1 }]) {
      refused(await reorder(owner, b.id, { expectedVersion: 1, ...body }), 400, "INVALID_INPUT");
    }
    refused(await reorder(owner, b.id, { expectedVersion: 9, afterDealId: a.id }), 409, "VERSION_CONFLICT");
    refused(await reorder(owner, closed.id, { expectedVersion: 2, afterDealId: a.id }), 409, "DEAL_CLOSED");
    refused(await reorder(owner, archived.id, { expectedVersion: 2, afterDealId: a.id }), 409, "DEAL_ARCHIVED");
    // A Rep reorders around hidden deals: only the relative order of visible cards is promised.
    ok(await reorder(rep, a.id, { expectedVersion: 1, afterDealId: b.id }));
    const repOrder = (await order(stage)).filter((id) => [a.id, b.id].includes(id));
    assert.deepEqual(repOrder, [b.id, a.id]);
  });

  await t.test("BR-SAL-019 with no gap left the stage is renumbered in the same transaction, keeping every deal and its order", async () => {
    const p = await newPipeline();
    const made = [];
    for (let i = 0; i < 6; i++) made.push(await deal(p));
    const stage = p.stage("New");
    // Squeeze the positions so no gap remains between neighbours.
    for (const [i, d] of made.entries()) await admin.query("update deals set sort_order = $2 where id = $1", [d.id, i + 1]);
    ok(await reorder(owner, made[5].id, { expectedVersion: 1, afterDealId: made[0].id, beforeDealId: made[1].id }));
    assert.deepEqual(await order(stage), [made[0].id, made[5].id, made[1].id, made[2].id, made[3].id, made[4].id]);
    const after = await positions(stage);
    assert.equal(new Set(after).size, 6);
    assert.deepEqual([...after].sort((x, y) => x - y), [1024, 2048, 3072, 4096, 5120, 6144]);
    // Placing above the first deal when it sits at 1: renumbered again.
    await admin.query("update deals set sort_order = 1 where id = $1", [made[0].id]);
    ok(await reorder(owner, made[4].id, { expectedVersion: 1, beforeDealId: made[0].id }));
    assert.equal((await order(stage))[0], made[4].id);
    assert.equal(new Set(await positions(stage)).size, 6);
  });

  await t.test("restoring an open deal puts it last in its column", async () => {
    const p = await newPipeline();
    const a = await deal(p);
    ok(await call("DELETE", T.deal, { path: `${at(T.deal, { dealId: a.id })}?expectedVersion=1`, as: owner }), 204);
    const b = await deal(p);
    ok(await call("POST", T.restore, { path: at(T.restore, { dealId: a.id }), as: owner, body: { expectedVersion: 2 } }));
    assert.deepEqual(await order(p.stage("New")), [b.id, a.id]);
  });

  await t.test("AC-SAL-023 50 concurrent reorders in one stage, with forced rebalances: distinct positions, none lost", async () => {
    const p = await newPipeline();
    const made = [];
    for (let i = 0; i < 50; i++) made.push(await deal(p));
    const stage = p.stage("New");
    for (const [i, d] of made.entries()) await admin.query("update deals set sort_order = $2 where id = $1", [d.id, i + 1]);
    const results = await Promise.all(made.map((d, i) => {
      const other = made[(i + 1 + randomInt(made.length - 1)) % made.length];
      return reorder(i % 2 ? owner : adminUser, d.id, { expectedVersion: 1, ...(i % 3 ? { afterDealId: other.id } : { beforeDealId: other.id }) });
    }));
    const statuses = results.map((r) => r.status);
    assert.ok(statuses.every((s) => s === 200), `every reorder succeeds: ${JSON.stringify(results.filter((r) => r.status !== 200).map((r) => r.body))}`);
    const ids = await order(stage);
    assert.deepEqual([...ids].sort(), made.map((d) => d.id).sort(), "no deal is lost or duplicated");
    const finalPositions = await positions(stage);
    assert.equal(new Set(finalPositions).size, 50, "every deal has a distinct position");
    t.diagnostic(`rebalanced: ${finalPositions.every((v) => v % 1024 === 0 || v > 50) ? "yes" : "partly"}`);
  });

  await t.test("AC-SAL-023 30 concurrent reorders into the same gap: each takes its own midpoint, none collides", async () => {
    const p = await newPipeline();
    const made = [];
    for (let i = 0; i < 32; i++) made.push(await deal(p));
    const stage = p.stage("New");
    const [anchor, ...rest] = made;
    // Every request names the same neighbour, so each one's midpoint is computed in the gap just after `anchor`.
    const results = await Promise.all(rest.slice(1).map((d, i) => reorder(i % 2 ? owner : adminUser, d.id, { expectedVersion: 1, afterDealId: anchor.id })));
    assert.ok(results.every((r) => r.status === 200), `every reorder succeeds: ${JSON.stringify(results.filter((r) => r.status !== 200).map((r) => r.body))}`);
    const finalPositions = await positions(stage);
    assert.equal(finalPositions.length, 32);
    assert.equal(new Set(finalPositions).size, 32, `every deal has a distinct position: ${finalPositions.join(",")}`);
    const ids = await order(stage);
    assert.equal(ids[0], anchor.id);
    assert.equal(ids.at(-1), rest[0].id, "the deal no one moved is now last");
  });

  await t.test("a rebalance never renumbers a deal that left the stage while the rebalance waited for its row", async () => {
    const p = await newPipeline();
    const [a, b, x] = [await deal(p), await deal(p), await deal(p)];
    const stage = p.stage("New");
    for (const [i, d] of [a, b, x].entries()) await admin.query("update deals set sort_order = $2 where id = $1", [d.id, i + 1]);
    // Another change holds X's row, moves it to Proposal and commits only once the reorder is waiting for that row.
    const other = await adminSession();
    await other.query("begin");
    await other.query("select id from deals where id = $1 for update", [x.id]);
    const pending = reorder(owner, a.id, { expectedVersion: 1, afterDealId: b.id }); // no gap after B: renumbers B and X
    // Wait (bounded) until the reorder's transaction is blocked on a lock; report what it is doing if it never is.
    // (pg_locks, because pg_stat_activity hides other roles' wait events from this non-superuser role.)
    let blocked;
    for (let tries = 0; !blocked && tries < 500; tries++) {
      blocked = (await admin.query("select locktype || ' ' || mode as lock from pg_locks where not granted")).rows[0]?.lock;
      if (!blocked) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!blocked) {
      await other.query("rollback");
      assert.fail(`the reorder never waited for X's row: ${JSON.stringify((await pending).body)}`);
    }
    t.diagnostic(`the reorder waited for: ${blocked}`);
    await other.query("update deals set stage_id = $2, sort_order = 777, version = version + 1 where id = $1", [x.id, p.stage("Proposal")]);
    await other.query("commit");
    ok(await pending);
    const moved = (await admin.query("select stage_id, sort_order from deals where id = $1", [x.id])).rows[0];
    assert.deepEqual([moved.stage_id, Number(moved.sort_order)], [p.stage("Proposal"), 777], "X keeps the place its new stage gave it");
    assert.deepEqual(await order(stage), [b.id, a.id]);
    assert.equal(new Set(await positions(stage)).size, 2);
  });

  await t.test("AC-SAL-024 a move waits for a reorder holding its current stage before it locks the deal: no deadlock", async () => {
    const p = await newPipeline();
    const [a, x] = [await deal(p), await deal(p)];
    const source = p.stage("New");
    const deadlocks = async () => Number((await admin.query("select deadlocks from pg_stat_database where datname = current_database()")).rows[0].deadlocks);
    const before = await deadlocks();
    // A reorder in New holds New's lock and is about to renumber X (a rebalance), while X is moved to Proposal.
    const other = await adminSession();
    await other.query("begin");
    await other.query("select id from pipeline_stages where id = $1 for update", [source]);
    const pending = move(owner, x.id, { expectedVersion: 1, targetStageId: p.stage("Proposal") });
    let blocked;
    for (let tries = 0; !blocked && tries < 500; tries++) {
      blocked = (await admin.query("select locktype || ' ' || mode as lock from pg_locks where not granted")).rows[0]?.lock;
      if (!blocked) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!blocked) {
      await other.query("rollback");
      assert.fail(`the move never waited for New: ${JSON.stringify((await pending).body)}`);
    }
    // The move must not hold X yet: the renumbering takes X's row without waiting, so neither side can deadlock.
    const renumbered = await other.query("update deals set sort_order = 4096 where id = $1", [x.id]).then(
      () => null,
      (error) => error,
    );
    await other.query(renumbered ? "rollback" : "commit");
    assert.equal(renumbered?.code, undefined, `the renumbering of X failed: ${renumbered?.message}`);
    ok(await pending);
    assert.equal(await deadlocks(), before, "no deadlock was detected (and retried)");
    assert.deepEqual(await order(source), [a.id]);
    assert.deepEqual(await order(p.stage("Proposal")), [x.id]);
  });

  await t.test("AC-SAL-024 an amount change waits for a reorder holding its stage before it locks the deal: no deadlock", async () => {
    const p = await newPipeline();
    const x = await deal(p, { amount: "100" });
    const stage = p.stage("New");
    const deadlocks = async () => Number((await admin.query("select deadlocks from pg_stat_database where datname = current_database()")).rows[0].deadlocks);
    const before = await deadlocks();
    // A reorder in New holds New's lock and is about to renumber X, while X's amount changes (which writes history).
    const other = await adminSession();
    await other.query("begin");
    await other.query("select id from pipeline_stages where id = $1 for update", [stage]);
    const pending = call("PATCH", T.deal, { path: at(T.deal, { dealId: x.id }), as: owner, body: { expectedVersion: 1, amount: "250" } });
    let blocked;
    for (let tries = 0; !blocked && tries < 500; tries++) {
      blocked = (await admin.query("select locktype || ' ' || mode as lock from pg_locks where not granted")).rows[0]?.lock;
      if (!blocked) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    if (!blocked) {
      await other.query("rollback");
      assert.fail(`the amount change never waited for New: ${JSON.stringify((await pending).body)}`);
    }
    // The amount change must not hold X yet: the renumbering takes X's row without waiting, so neither side can deadlock.
    const renumbered = await other.query("update deals set sort_order = 4096 where id = $1", [x.id]).then(
      () => null,
      (error) => error,
    );
    await other.query(renumbered ? "rollback" : "commit");
    assert.equal(renumbered?.code, undefined, `the renumbering of X failed: ${renumbered?.message}`);
    const res = await pending;
    ok(res);
    assert.equal(res.body.data.amount, "250.00");
    assert.equal(await deadlocks(), before, "no deadlock was detected");
    const history = (await admin.query("select kind, previous_amount from deal_history where deal_id = $1 order by sequence", [x.id])).rows;
    assert.deepEqual(history.map((h) => h.kind), ["CREATED", "AMOUNT_CHANGED"]);
  });

  await t.test(`AC-SAL-024 20 clients moving, reordering and configuring stages for ${contentionMs / 1000} s: no deadlock error`, async () => {
    const p = await newPipeline();
    const made = [];
    for (let i = 0; i < 40; i++) made.push(await deal(p, { stageId: p.stage(i % 2 ? "New" : "Proposal") }));
    const openStages = ["New", "Proposal", "Negotiation"].map((n) => p.stage(n));
    const deadlocksBefore = Number((await admin.query("select deadlocks from pg_stat_database where datname = current_database()")).rows[0].deadlocks);
    const outcomes = new Map();
    const until = Date.now() + contentionMs;
    const clientLoop = async (index) => {
      const as = index % 4 === 0 ? owner : adminUser;
      while (Date.now() < until) {
        const target = made[randomInt(made.length)];
        const current = (await admin.query("select version, stage_id from deals where id = $1", [target.id])).rows[0];
        const choice = index === 0 ? "configure" : randomInt(3);
        let res;
        if (choice === "configure") {
          const pv = (await admin.query("select version from pipelines where id = $1", [p.id])).rows[0].version;
          res = await call("PATCH", T.stage, {
            path: at(T.stage, { pipelineId: p.id, stageId: openStages[randomInt(3)] }), as,
            body: { expectedVersion: pv, probability: 10 + randomInt(80) },
          });
        } else if (choice === 0) {
          const peers = (await order(current.stage_id)).filter((id) => id !== target.id);
          res = peers.length
            ? await reorder(as, target.id, { expectedVersion: current.version, afterDealId: peers[randomInt(peers.length)] })
            : await move(as, target.id, { expectedVersion: current.version, targetStageId: openStages[randomInt(3)] });
        } else {
          const stageId = openStages[randomInt(3)];
          const peers = (await order(stageId)).filter((id) => id !== target.id);
          res = await move(as, target.id, {
            expectedVersion: current.version,
            targetStageId: stageId,
            ...(peers.length && randomInt(2) ? { beforeDealId: peers[randomInt(peers.length)] } : {}),
          });
        }
        const key = `${res.status}${res.body?.error ? ` ${res.body.error.code}` : ""}`;
        outcomes.set(key, (outcomes.get(key) ?? 0) + 1);
      }
    };
    await Promise.all(Array.from({ length: 20 }, (_, i) => clientLoop(i)));
    const deadlocks = Number((await admin.query("select deadlocks from pg_stat_database where datname = current_database()")).rows[0].deadlocks) - deadlocksBefore;
    t.diagnostic(`outcomes: ${JSON.stringify(Object.fromEntries(outcomes))}; database deadlocks detected (retried): ${deadlocks}`);
    const failures = [...outcomes.keys()].filter((k) => !/^(200|409 (VERSION_CONFLICT|STALE_NEIGHBOUR))$/.test(k));
    assert.deepEqual(failures, [], "only successes and expected conflicts; no 503 from a deadlock after the bounded retry");
    assert.ok((outcomes.get("200") ?? 0) > 20, "the clients made progress");
    for (const stageId of openStages) {
      const stagePositions = await positions(stageId);
      assert.equal(new Set(stagePositions).size, stagePositions.length, "positions stay distinct in every stage");
    }
    assert.equal(await count(`select count(*) from deals where pipeline_id = '${p.id}'`), 40, "no deal is lost");
  });

  await t.test("AC-SAL-034 a deal with 120 history entries pages every entry once in sequence order", async () => {
    const p = await newPipeline();
    const d = await deal(p, { amount: "1" });
    let v = 1;
    for (let i = 2; i <= 120; i++) {
      ok(await call("PATCH", T.deal, { path: at(T.deal, { dealId: d.id }), as: owner, body: { expectedVersion: v, amount: String(i) } }));
      v += 1;
    }
    const seen = [];
    let cursor = null;
    let pages = 0;
    do {
      const res = await call("GET", T.history, { path: `${at(T.history, { dealId: d.id })}?limit=50${cursor ? `&cursor=${cursor}` : ""}`, as: owner });
      ok(res);
      seen.push(...res.body.data.map((e) => e.sequence));
      cursor = res.body.nextCursor;
      pages += 1;
    } while (cursor && pages < 10);
    assert.equal(pages, 3);
    assert.deepEqual(seen, Array.from({ length: 120 }, (_, i) => i + 1));
  });

  await t.test("AC-SAL-035 AC-SAL-042 reorder is tenant-scoped and needs CSRF proof and the configured Origin", async () => {
    const p = await newPipeline();
    const [a, b] = [await deal(p), await deal(p, { ownerMembershipId: otherRepId })];
    refused(await reorder(rep, b.id, { expectedVersion: 1, afterDealId: a.id }), 404, "NOT_FOUND");
    const boss = await user("Xena Elsewhere");
    const other = await workspace("Elsewhere Co", [{ user: boss, role: "OWNER" }]);
    refused(await reorder(boss, a.id, { expectedVersion: 1, beforeDealId: b.id }, { workspaceId: other.id }), 404, "NOT_FOUND");
    assert.equal((await reorder(boss, a.id, { expectedVersion: 1, beforeDealId: b.id })).status, 404);
    const before = await order(p.stage("New"));
    for (const headers of [{ "X-CSRF-Token": "" }, { "X-CSRF-Token": "forged" }, { Origin: "https://evil.example" }]) {
      assert.equal((await reorder(owner, b.id, { expectedVersion: 1, beforeDealId: a.id }, { headers })).status, 403);
    }
    assert.deepEqual(await order(p.stage("New")), before);
    assert.deepEqual([await version(a.id), await version(b.id)], [1, 1]);
  });
});
