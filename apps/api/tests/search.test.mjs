import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { searchText } from "@folio/contracts/analytics";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const template = "/api/v1/workspaces/{workspaceId}/search";

// TC-ANL-004 Integration: search over every kind of record. Matches, ranking and the cap of 10 (AC-ANL-014), length
// limits (AC-ANL-015), visibility without any hint of what is hidden (AC-ANL-016), archived records (AC-ANL-017),
// hostile text, other workspaces, and the CSRF proof (AC-ANL-035).
test("TC-ANL-004 search over leads, contacts, companies and deals", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_search_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Olga Owner");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const outsider = await user("Oz Outsider");
  const ws = await workspace("Search Co", [{ user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }]);
  const other = await workspace("Other Co", [{ user: outsider, role: "OWNER" }]);
  const [ownerId, managerId, repId] = ws.memberships;
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [id, lead] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, id, lead]);
  }
  const insert = async (table, values) => {
    const all = { workspace_id: ws.id, owner_membership_id: ownerId, ...values };
    const keys = Object.keys(all);
    const { rows: [row] } = await admin.query(
      `insert into ${table} (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning id`,
      Object.values(all),
    );
    return row.id;
  };
  const ask = (body, as = owner, extra = {}) => call("POST", template, { path: `/api/v1/workspaces/${ws.id}/search`, as, body, ...extra });
  const find = async (q, as) => {
    const res = await ask({ q }, as);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return Object.fromEntries(Object.entries(res.body.data).map(([kind, list]) => [kind, list.map((hit) => hit.title)]));
  };
  const nothing = { leads: [], contacts: [], companies: [], deals: [], conversations: [] };

  const made = await call("POST", "/api/v1/workspaces/{workspaceId}/pipelines", {
    path: `/api/v1/workspaces/${ws.id}/pipelines`,
    as: owner,
    body: {
      name: "Sales",
      stages: [
        { name: "Proposal", category: "OPEN", probability: 50 },
        { name: "Won", category: "WON", probability: 100 },
        { name: "Lost", category: "LOST", probability: 0 },
      ],
    },
  });
  assert.equal(made.status, 201);
  const pipeline = made.body.data;
  const deal = (title, values) => insert("deals", { pipeline_id: pipeline.id, stage_id: pipeline.stages[0].id, title, amount: "10.00", sort_order: 1024, ...values });

  await t.test("AC-ANL-014: every kind, starts first, then the most recently updated", async () => {
    await insert("leads", { last_name: "Balsam", email: "b@example.test", company_name: "Trees Ltd", updated_at: "2026-03-03T00:00:00Z" });
    await insert("leads", { first_name: "SAM", last_name: "Price", email: "p@example.test", updated_at: "2026-01-01T00:00:00Z" });
    await insert("leads", { last_name: "Quill", email: "sam.q@example.test", updated_at: "2026-02-01T00:00:00Z" });
    await insert("leads", { last_name: "Unrelated", email: "u@example.test" });
    await insert("contacts", { first_name: "Sam", last_name: "Lee", email: "lee@example.test" });
    await insert("companies", { name: "Samson & Co", domain: "samson.test" });
    await deal("Website for Sam");
    const res = await ask({ q: "  sam " });
    assert.equal(res.status, 200);
    const { data } = res.body;
    assert.deepEqual(data.leads.map((hit) => [hit.title, hit.detail]), [
      ["Quill", "sam.q@example.test"],
      ["SAM Price", "p@example.test"],
      ["Balsam", "Trees Ltd"],
    ]);
    assert.deepEqual(data.contacts.map((hit) => [hit.title, hit.detail]), [["Sam Lee", "lee@example.test"]]);
    assert.deepEqual(data.companies.map((hit) => [hit.title, hit.detail]), [["Samson & Co", "samson.test"]]);
    assert.deepEqual(data.deals.map((hit) => [hit.title, hit.detail]), [["Website for Sam", "Proposal"]]);
    assert.deepEqual(await find("sam lee"), { ...nothing, contacts: ["Sam Lee"] }, "the whole name");
    assert.deepEqual(await find("nobody at all"), nothing);
    for (const kind of ["leads", "contacts", "companies", "deals"]) assert.deepEqual(Object.keys(data[kind][0]).sort(), ["detail", "id", "title"], "a summary only");
  });

  await t.test("AC-ANL-015: 2 to 100 characters, as plain text", async () => {
    for (const q of ["s", "", "  ", " s ", "x".repeat(101), "a\0b", "\ud800\ud800", 12, null, ["sam"], { a: 1 }]) {
      const res = await ask({ q });
      assert.equal(res.status, 400, JSON.stringify(q));
      assert.equal(res.body.error.code, "INVALID_INPUT");
      assert.ok(res.body.error.details.q);
    }
    for (const body of [{}, [], { q: "sam", limit: 50 }, { q: "sam", archived: true }]) assert.equal((await ask(body)).status, 400, JSON.stringify(body));
    for (const q of ["sa", "x".repeat(100), "😀".repeat(100), "日本"]) assert.equal((await ask({ q })).status, 200, q);
    assert.equal(searchText("😀"), null, "one character, not two");
  });

  await t.test("AC-ANL-016: only visible records, at most 10, and no hint of the rest", async () => {
    const ownerOf = (n) => (n <= 4 ? repId : n <= 6 ? managerId : n === 15 ? null : ownerId);
    for (let n = 1; n <= 15; n += 1) {
      await insert("contacts", { last_name: `Kestrel ${String(n).padStart(2, "0")}`, email: `k${n}@example.test`, owner_membership_id: ownerOf(n) });
    }
    await insert("leads", { last_name: "Kestrel", email: "kl@example.test" });
    await insert("companies", { name: "Kestrel Ltd" });
    await deal("Kestrel deal");
    assert.deepEqual((await find("kestrel", rep)).contacts.sort(), ["Kestrel 01", "Kestrel 02", "Kestrel 03", "Kestrel 04"]);
    assert.equal((await find("kestrel", manager)).contacts.length, 6);
    assert.equal((await find("kestrel")).contacts.length, 10);
    const res = await ask({ q: "kestrel" }, rep);
    assert.deepEqual([res.body.data.leads, res.body.data.companies, res.body.data.deals], [[], [], []]);
    assert.deepEqual(Object.keys(res.body), ["data"]);
    assert.deepEqual(Object.keys(res.body.data).sort(), ["companies", "contacts", "conversations", "deals", "leads"], "no total and no sign of more");
  });

  await t.test("AC-ANL-017: archived records are left out", async () => {
    const archived = { archived_at: "2026-01-01T00:00:00Z" };
    await insert("leads", { last_name: "Osprey", email: "o@example.test", ...archived });
    await insert("contacts", { last_name: "Osprey", email: "o@example.test", ...archived });
    await insert("companies", { name: "Osprey", ...archived });
    await deal("Osprey", archived);
    assert.deepEqual(await find("osprey"), nothing);
  });

  await t.test("hostile text is literal, and other workspaces stay out of reach", async () => {
    await insert("companies", { name: "100% Pure_Wool" });
    for (const q of ["%%", "__", "\\\\", "' or 1=1 --", "$1 or true"]) assert.deepEqual(await find(q), nothing, q);
    assert.deepEqual((await find("0% pure_w")).companies, ["100% Pure_Wool"]);
    assert.equal((await ask({ q: "sam" }, outsider)).status, 404);
    const own = await call("POST", template, { path: `/api/v1/workspaces/${other.id}/search`, as: outsider, body: { q: "sam" } });
    assert.deepEqual(own.body.data, nothing);
  });

  await t.test("AC-ANL-035: the Origin and CSRF proof are required", async () => {
    for (const headers of [{ "X-CSRF-Token": "" }, { "X-CSRF-Token": "wrong" }, { Origin: "https://evil.example" }]) {
      assert.equal((await ask({ q: "sam" }, owner, { headers })).status, 403, JSON.stringify(headers));
    }
    assert.equal((await ask({ q: "sam" }, { cookie: "" })).status, 401);
  });
});
