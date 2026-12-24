import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/pg-proxy";
import { createApp } from "../dist/app.js";
import { listEntries } from "../dist/audit/list.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const AUDIT = "/api/v1/workspaces/{workspaceId}/audit";

// TC-AUD-004 Contract: who may read the log, paging, filters and the workspace's own days (AC-AUD-009 to 012).
test("TC-AUD-004 the audit log", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_audit_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Olga Owner");
  const boss = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const gone = await user("Gil Gone");
  const stranger = await user("Stan Stranger");
  const ws = await workspace("Audit Co", [
    { user: owner, role: "OWNER" }, { user: boss, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
    { user: gone, role: "REP", status: "DEACTIVATED" },
  ]);
  const other = await workspace("Other Co", [{ user: stranger, role: "OWNER" }, { user: owner, role: "REP" }]);
  const [ownerId, , , repId, goneId] = ws.memberships;
  await admin.query("update workspaces set timezone = 'America/New_York' where id = $1", [ws.id]);
  const list = (query = {}, as = owner, id = ws.id) => call("GET", AUDIT, { path: `/api/v1/workspaces/${id}/audit?${new URLSearchParams(query)}`, as });
  const page = async (query, as) => {
    const res = await list(query, as);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  };
  const write = async (at, { actor = ownerId, action = "deal.updated", type = "deal", entity = randomUUID(), changes = {}, workspaceId = ws.id } = {}) => {
    const { rows: [row] } = await admin.query(
      `insert into audit_logs (workspace_id, occurred_at, actor_type, actor_membership_id, action, entity_type, entity_id, changes)
       values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
      [workspaceId, at, actor ? "MEMBER" : "SYSTEM", actor, action, type, entity, changes],
    );
    return row.id;
  };

  await t.test("AC-AUD-009: only Owners and Admins read it, and only their own workspace's", async () => {
    await write("2026-01-01T12:00:00Z", { actor: other.memberships[0], workspaceId: other.id });
    for (const as of [owner, boss]) assert.equal((await list({}, as)).status, 200);
    for (const as of [manager, rep]) {
      const res = await list({}, as);
      assert.equal(res.status, 403);
      assert.equal(res.body.error.code, "FORBIDDEN");
    }
    assert.equal((await list({}, gone)).status, 404, "a deactivated member");
    assert.equal((await list({}, stranger)).status, 404, "not a member");
    assert.equal((await list({}, owner, other.id)).status, 403, "an Owner here is a Rep there");
    assert.equal((await list({}, { cookie: "" })).status, 401);
    assert.deepEqual((await page({})).data, [], "nothing of the other workspace");
  });

  await t.test("AC-AUD-010: 120 entries in three pages, each once, newest first, also within one moment", async () => {
    const entity = randomUUID();
    const ids = [];
    // Groups of 40 share a time, so page ends fall inside a group.
    for (let n = 0; n < 120; n += 1) ids.push(await write(`2026-02-0${1 + Math.floor(n / 40)}T10:00:00.123456Z`, { entity, type: "lead" }));
    const seen = [];
    let cursor;
    for (const size of [50, 50, 20]) {
      const res = await page({ entityType: "lead", limit: "50", ...(cursor ? { cursor } : {}) }, boss);
      assert.equal(res.data.length, size);
      seen.push(...res.data);
      cursor = res.nextCursor;
      // An entry written while someone reads appears on none of the older pages.
      await write("2026-02-09T10:00:00Z", { entity, type: "lead" });
    }
    assert.equal(cursor, null);
    assert.deepEqual(seen.map((entry) => entry.id).sort(), ids.sort());
    assert.deepEqual(seen.map((entry) => entry.occurredAt), seen.map((entry) => entry.occurredAt).sort().reverse());
    const first = await page({ entityType: "lead", limit: "50" });
    for (const query of [{ cursor: first.nextCursor }, { cursor: first.nextCursor, entityType: "deal" }, { cursor: "nonsense", entityType: "lead" }]) {
      assert.equal((await list(query)).status, 400, "a cursor continues only its own list");
    }
    assert.equal((await page({})).data.length, 25, "25 by default");
  });

  await t.test("AC-AUD-011, 012: a local day across the clock change, and a filter that matches nothing", async () => {
    // 8 March 2026 has 23 hours in New York: from 05:00 UTC to 04:00 UTC the next day.
    const type = "pipeline";
    await write("2026-03-08T04:59:59.999999Z", { type });
    const inside = [await write("2026-03-08T05:00:00Z", { type }), await write("2026-03-09T03:59:59.999999Z", { type })];
    await write("2026-03-09T04:00:00Z", { type });
    const day = await page({ entityType: type, from: "2026-03-08", to: "2026-03-08" });
    assert.deepEqual(day.data.map((entry) => entry.id), inside.reverse());
    assert.equal((await page({ entityType: type, from: "2026-03-08" })).data.length, 3);
    assert.equal((await page({ entityType: type, to: "2026-03-08" })).data.length, 3);
    assert.deepEqual(await page({ from: "2020-01-01", to: "2020-01-02" }), { data: [], nextCursor: null });
  });

  await t.test("filters by record and by member, with who acted", async () => {
    const deal = randomUUID();
    const mine = await write("2026-04-01T10:00:00Z", { entity: deal, actor: repId, changes: { amount: { old: "1.00", new: "2.00" } } });
    const left = await write("2026-04-02T10:00:00Z", { entity: deal, actor: goneId });
    const system = await write("2026-04-03T10:00:00Z", { entity: deal, actor: null, action: "deal.archived" });
    const record = await page({ entityType: "deal", entityId: deal.toUpperCase() });
    assert.deepEqual(record.data.map((entry) => [entry.id, entry.actor]), [
      [system, { type: "SYSTEM", membershipId: null, name: null, deactivated: false, runId: null }],
      [left, { type: "MEMBER", membershipId: goneId, name: "Gil Gone", deactivated: true, runId: null }],
      [mine, { type: "MEMBER", membershipId: repId, name: "Rae Rep", deactivated: false, runId: null }],
    ]);
    assert.deepEqual(record.data[2], {
      id: mine, occurredAt: "2026-04-01T10:00:00.000Z", actor: record.data[2].actor, action: "deal.updated",
      entity: { type: "deal", id: deal }, changes: { amount: { old: "1.00", new: "2.00" } }, requestId: null,
    });
    assert.deepEqual((await page({ actorMembershipId: repId })).data.map((entry) => entry.id), [mine]);
    assert.deepEqual((await page({ actorMembershipId: other.memberships[0] })).data, [], "a member of another workspace acted nowhere here");
  });

  await t.test("a change made in the product is listed with its request ID", async () => {
    const res = await call("POST", "/api/v1/workspaces/{workspaceId}/companies", { path: `/api/v1/workspaces/${ws.id}/companies`, as: rep, body: { name: "<b>Harbor</b>" } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { data: [entry] } = await page({ entityType: "company", entityId: res.body.data.id });
    assert.equal(entry.action, "company.created");
    assert.equal(entry.actor.membershipId, repId);
    assert.equal(entry.changes.name, "<b>Harbor</b>");
    assert.equal(entry.requestId, res.headers.get("x-request-id"));
  });

  await t.test("a page is read from the index in its order, so its cost does not grow with the log", async () => {
    let asked;
    const listener = drizzle(async (text, params) => {
      asked = { text, params };
      return { rows: [] };
    });
    const at = { at: "2026-05-01T00:00:00.000000Z", id: randomUUID() };
    for (const position of [undefined, at]) {
      await listEntries(listener, ws.id, { timezone: "UTC" }, 25, position);
      await admin.query("begin");
      try {
        // The test's log is small, so a full read would be chosen for that alone. A sort would still be needed if the
        // index had another order than the query.
        await admin.query("set local enable_seqscan = off; set local enable_bitmapscan = off");
        const plan = (await admin.query(`explain ${asked.text}`, asked.params)).rows.map((row) => row["QUERY PLAN"]).join("\n");
        assert.match(plan, /Index Scan using audit_logs_recent/);
        assert.doesNotMatch(plan, /Sort/);
      } finally {
        await admin.query("rollback");
      }
    }
  });

  await t.test("parameters that cannot be used", async () => {
    for (const [query, field] of [
      [{ entityId: randomUUID() }, "entityType"], [{ entityType: "Deal" }, "entityType"], [{ entityType: "deal", entityId: "1" }, "entityId"],
      [{ actorMembershipId: "me" }, "actorMembershipId"], [{ from: "2026-02-30" }, "from"], [{ from: "2026-03-02", to: "2026-03-01" }, "to"],
      [{ limit: "0" }, "limit"], [{ limit: "101" }, "limit"], [{ cursor: "x".repeat(1025) }, "cursor"], [{ action: "deal.won" }, null],
    ]) {
      const res = await list(query);
      assert.equal(res.status, 400, JSON.stringify(query));
      if (field) assert.ok(res.body.error.details[field], `${JSON.stringify(query)} names ${field}`);
    }
  });
});
