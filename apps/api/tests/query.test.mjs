import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { FilterProblem, checkFilter, checkQuery } from "@folio/contracts/analytics";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const leaf = (field, operator, value) => ({ field, operator, value });
const all = (...children) => ({ op: "and", children });
const any = (...children) => ({ op: "or", children });

const base = { source: "COLUMN", filterable: true, sortable: true };
const fields = [
  { ...base, key: "name", label: "Name", type: "text", operators: ["contains", "eq", "isNull"] },
  { ...base, key: "kind", label: "Kind", type: "enum", operators: ["eq", "in"], options: [{ value: "A", label: "A" }, { value: "B", label: "B" }] },
  { ...base, key: "owner", label: "Owner", type: "membership", operators: ["eq", "in", "isNull"], sortable: false },
  { ...base, key: "amount", label: "Amount", type: "money", operators: ["gte", "lte"] },
  { ...base, key: "due", label: "Due", type: "date", operators: ["gte", "lte", "isNull"] },
  { ...base, key: "at", label: "At", type: "timestamp", operators: ["gte", "lte"] },
  { ...base, key: "secret", label: "Secret", type: "text", operators: ["eq"], filterable: false, sortable: false },
];
const problem = (run) => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof FilterProblem, String(error));
    return error.path;
  }
  return null;
};

test("TC-ANL-001 the filter rules, with the path of what is wrong", async (t) => {
  const at = (filter) => problem(() => checkFilter(filter, fields));
  const ok = leaf("name", "eq", "x");

  await t.test("AC-ANL-003: limits at the edge and one past it", () => {
    assert.equal(at(all(all(all(ok)))), null);
    assert.equal(at(all(all(all(all(ok))))), "filter.children[0].children[0].children[0]");
    assert.equal(at(all(...Array(20).fill(ok))), null);
    assert.equal(at(all(...Array(21).fill(ok))), "filter.children[20]");
    assert.equal(at(all(any(...Array(15).fill(ok)), any(...Array(6).fill(ok)))), "filter.children[1].children[5]", "counted over all groups");
    const ids = (n) => Array.from({ length: n }, () => randomUUID());
    assert.equal(at(all(leaf("owner", "in", ids(100)))), null);
    assert.equal(at(all(leaf("owner", "in", ids(101)))), "filter.children[0].value");
    assert.equal(at(all(leaf("owner", "in", []))), "filter.children[0].value");
    const query = (body) => problem(() => checkQuery(body, fields));
    const sort = (...keys) => keys.map((field) => ({ field, direction: "asc" }));
    assert.equal(query({ sort: sort("name", "kind") }), null);
    assert.equal(query({ sort: sort("name", "kind", "due") }), "sort[2]");
    assert.equal(query({ sort: sort("name", "name") }), "sort[1].field");
    assert.equal(query({ sort: sort("owner") }), "sort[0].field");
    assert.equal(query({ sort: [{ field: "name", direction: "up" }] }), "sort[0].direction");
    assert.deepEqual([1, 100].map((limit) => query({ limit })), [null, null]);
    for (const limit of [0, 101, -1, 2.5, "25", null]) assert.equal(query({ limit }), "limit", String(limit));
    for (const page of [0, 10_001, "1"]) assert.equal(query({ page }), "page", String(page));
    assert.equal(query({ page: 1, cursor: "x" }), "page");
    assert.equal(query({ archived: false }), "archived");
    assert.deepEqual(["", " ", "x".repeat(101), 5].map((q) => query({ q })), ["q", "q", "q", "q"]);
    assert.equal(query({ q: "x".repeat(100) }), null);
    for (const body of [null, [], "x", undefined]) assert.equal(query(body), "body");
    assert.equal(query({ workspaceId: "x" }), "body");
  });

  await t.test("AC-ANL-004: shapes, operators and values of the wrong type", () => {
    for (const root of [null, [], "x", ok]) assert.ok(at(root)?.startsWith("filter"), JSON.stringify(root));
    assert.equal(at({ op: "not", children: [ok] }), "filter.op");
    assert.equal(at({ op: "and", children: [] }), "filter.children");
    assert.equal(at({ op: "and", children: {} }), "filter.children");
    assert.equal(at({ op: "and", children: [ok], extra: 1 }), "filter");
    assert.equal(at(all(null)), "filter.children[0]");
    assert.equal(at(all({ ...ok, sql: "1=1" })), "filter.children[0]");
    assert.equal(at(all({ ...ok, op: "and" })), "filter.children[0]", "neither a leaf nor a group");
    for (const field of ["owner_membership_id", "password_hash", "1=1", "__proto__", "constructor", "secret", "", 5, null]) {
      assert.equal(at(all(leaf(field, "eq", "x"))), "filter.children[0].field", String(field));
    }
    for (const [field, operator] of [["amount", "contains"], ["name", "gte"], ["due", "in"], ["name", "like"], ["kind", "isNull"], ["name", null]]) {
      assert.equal(at(all(leaf(field, operator, "x"))), "filter.children[0].operator", `${field} ${operator}`);
    }
    const bad = [
      ["name", "eq", 5], ["name", "eq", ""], ["name", "eq", "   "], ["name", "eq", null], ["name", "eq", ["x"]], ["name", "eq", "a\0b"], ["name", "eq", "\ud800"],
      ["name", "eq", "x".repeat(255)], ["name", "contains", "x".repeat(101)], ["name", "isNull", "true"], ["kind", "eq", "C"], ["kind", "eq", "a"],
      ["owner", "eq", "me"], ["owner", "eq", "1; drop table users"], ["amount", "gte", 5], ["amount", "gte", "-1"], ["amount", "gte", "1.234"], ["amount", "gte", "1e9"],
      ["amount", "gte", "NaN"], ["amount", "gte", "1".repeat(17)], ["due", "gte", "2026-02-30"], ["due", "gte", "0000-01-01"], ["due", "gte", "2026-1-1"],
      ["due", "gte", "2026-01-01T00:00:00Z"], ["at", "gte", "2026-01-01T00:00:00"], ["at", "gte", "2026-02-30T00:00:00Z"], ["at", "gte", "2026-01-01T24:00:00Z"],
      ["at", "gte", "now()"], ["at", "gte", "infinity"],
    ];
    for (const [field, operator, value] of bad) assert.equal(at(all(leaf(field, operator, value))), "filter.children[0].value", `${field} ${operator} ${JSON.stringify(value)}`);
    assert.equal(at(all(leaf("kind", "in", ["A", "C"]))), "filter.children[0].value[1]");
    const good = [
      ["name", "contains", "x".repeat(100)], ["name", "eq", "x".repeat(254)], ["amount", "lte", "9999999999999999.99"], ["due", "gte", "2028-02-29"],
      ["at", "gte", "2026-01-01"], ["at", "gte", "2026-01-01T09:30:00+06:00"],
    ];
    for (const [field, operator, value] of good) assert.equal(at(all(leaf(field, operator, value))), null, value);
    // A hostile depth is refused on the way down, long before it could exhaust the stack.
    let deep = ok;
    for (let i = 0; i < 5_000; i += 1) deep = all(deep);
    assert.equal(at(deep), "filter.children[0].children[0].children[0]");
  });
});

test("TC-ANL-002, TC-ANL-003, TC-ANL-007 record queries", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_query_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const [owner, manager, rep, rival] = [await user("Olga Owner"), await user("Max Manager"), await user("Rae Rep"), await user("Rick Rival")];
  const ws = await workspace("Query Co", [{ user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }, { user: rival, role: "REP" }]);
  const other = await workspace("Other Co", [{ user: owner, role: "OWNER" }]);
  const [ownerId, managerId, repId, rivalId] = ws.memberships;
  await admin.query("update workspaces set timezone = 'America/New_York' where id = $1", [ws.id]);
  const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
  for (const [id, lead] of [[managerId, true], [repId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, team.id, id, lead]);
  }

  const insert = async (table, values) => {
    const keys = Object.keys(values);
    const { rows: [row] } = await admin.query(`insert into ${table} (${keys.join(", ")}) values (${keys.map((_, i) => `$${i + 1}`).join(", ")}) returning id`, Object.values(values));
    return row.id;
  };
  const ask = (entity, body, as = owner, id = ws.id) => call("POST", `${W}/${entity}/query`, { path: `/api/v1/workspaces/${id}/${entity}/query`, as, body });
  const describe = (entity, as = owner) => call("GET", `${W}/metadata/{entity}/fields`, { path: `/api/v1/workspaces/${ws.id}/metadata/${entity}/fields`, as });
  const rows = async (entity, body, as) => {
    const res = await ask(entity, body, as);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  };
  const name = { leads: (r) => r.lastName, contacts: (r) => r.lastName, companies: (r) => r.name, deals: (r) => r.title };
  const found = async (entity, filter, as, extra) => {
    const page = await rows(entity, { limit: 100, ...(filter ? { filter } : {}), ...extra }, as);
    assert.equal(page.total, page.data.length, "the total counts what is shown");
    return page.data.map(name[entity]).sort();
  };

  const lead = (last, values = {}) => insert("leads", { workspace_id: ws.id, last_name: last, email: `${last.toLowerCase()}@example.test`, owner_membership_id: ownerId, ...values });
  await lead("Adams", { status: "NEW", source: "WEBSITE", owner_membership_id: repId, created_at: "2026-01-01T05:00:00Z", first_name: "Sam", company_name: "Acme 100%" });
  await lead("Brown", { status: "CONTACTED", source: "PHONE", owner_membership_id: rivalId, created_at: "2026-01-01T04:59:59.999Z", phone: "+15551230000" });
  await lead("Clark", { status: "CONTACTED", owner_membership_id: repId, created_at: "2026-02-01T04:59:59Z", company_name: "under_score" });
  await lead("Davis", { status: "QUALIFIED", owner_membership_id: null, created_at: "2026-02-01T05:00:00Z", company_name: "Back\\slash" });
  await lead("Evans", { status: "NEW", owner_membership_id: managerId, created_at: "2026-03-01T00:00:00Z" });
  await lead("Old", { status: "NEW", owner_membership_id: repId, archived_at: "2026-03-02T00:00:00Z", created_at: "2026-01-15T00:00:00Z" });
  await insert("leads", { workspace_id: other.id, last_name: "Elsewhere", email: "e@example.test", owner_membership_id: other.memberships[0] });

  await t.test("AC-ANL-001: the published fields are exactly the registry's", async () => {
    const text = ["contains", "eq", "isNull"];
    const range = ["gte", "lte"];
    const ref = ["eq", "in", "isNull"];
    const times = { createdAt: ["timestamp", range, true], updatedAt: ["timestamp", range, true] };
    const member = ["membership", ref, false];
    const registry = {
      leads: { status: ["enum", ["eq", "in"], true], source: ["enum", ["eq", "in"], true], firstName: ["text", text, true], lastName: ["text", text, true], companyName: ["text", text, true], email: ["text", text, false], phone: ["text", ["eq", "isNull"], false], owner: member, ...times, tags: ["enum", ["in", "isNull"], false] },
      contacts: { firstName: ["text", text, true], lastName: ["text", text, true], email: ["text", text, false], jobTitle: ["text", text, false], phone: ["text", ["eq", "isNull"], false], company: ["reference", ref, false], owner: member, ...times, lifecycleStage: ["enum", ref, false], tags: ["enum", ["in", "isNull"], false] },
      companies: { name: ["text", text, true], domain: ["text", text, false], industry: ["text", text, false], owner: member, ...times, lifecycleStage: ["enum", ref, false], tags: ["enum", ["in", "isNull"], false] },
      deals: { title: ["text", ["contains"], true], amount: ["money", range, true], pipeline: ["reference", ["eq", "in"], false], stage: ["reference", ["eq", "in"], false], state: ["enum", ["eq", "in"], false], owner: member, company: ["reference", ref, false], expectedCloseDate: ["date", ["gte", "lte", "isNull"], true], closedAt: ["timestamp", range, true], createdAt: ["timestamp", range, true], tags: ["enum", ["in", "isNull"], false] },
    };
    for (const [entity, expected] of Object.entries(registry)) {
      const res = await describe(entity, rep);
      assert.equal(res.status, 200);
      assert.deepEqual(Object.fromEntries(res.body.data.map((f) => [f.key, [f.type, f.operators, f.sortable]])), expected, entity);
      assert.ok(res.body.data.every((f) => !("column" in f) && !("normalize" in f)), "no SQL in the metadata");
    }
    for (const entity of ["users", "workspaces", "Leads", "__proto__", "constructor"]) assert.equal((await describe(entity)).status, 404, entity);
    assert.equal((await describe("leads", { cookie: "" })).status, 401);
  });

  await t.test("AC-ANL-002, AC-ANL-009: conditions, groups and the archived rule", async () => {
    assert.deepEqual(await found("leads"), ["Adams", "Brown", "Clark", "Davis", "Evans"]);
    assert.deepEqual(await found("leads", undefined, owner, { archived: "true" }), ["Old"]);
    assert.deepEqual(await found("leads", undefined, owner, { archived: "all" }), ["Adams", "Brown", "Clark", "Davis", "Evans", "Old"]);
    const filter = all(leaf("status", "in", ["NEW", "CONTACTED"]), leaf("createdAt", "gte", "2026-01-01"));
    assert.deepEqual(await found("leads", filter), ["Adams", "Clark", "Evans"], "1 January starts at 05:00 UTC in New York");
    assert.deepEqual(await found("leads", all(leaf("createdAt", "lte", "2026-01-31"))), ["Adams", "Brown", "Clark"], "the last day counts whole");
    assert.deepEqual(await found("leads", all(leaf("createdAt", "gte", "2026-02-01T05:00:00Z"))), ["Davis", "Evans"]);
    assert.deepEqual(await found("leads", all(leaf("createdAt", "lte", "2026-01-31T23:59:59-05:00"))), ["Adams", "Brown", "Clark"]);
    assert.deepEqual(await found("leads", any(all(leaf("status", "eq", "NEW"), leaf("source", "eq", "WEBSITE")), leaf("status", "eq", "QUALIFIED"))), ["Adams", "Davis"]);
    assert.deepEqual(await found("leads", all(leaf("owner", "isNull", true))), ["Davis"]);
    assert.deepEqual(await found("leads", all(leaf("owner", "isNull", false), leaf("phone", "isNull", false))), ["Brown"]);
    assert.deepEqual(await found("leads", all(leaf("phone", "eq", "+1 (555) 123-0000"))), ["Brown"], "spaces and punctuation in a phone do not matter");
    assert.deepEqual(await found("leads", all(leaf("lastName", "eq", "ADAMS"))), ["Adams"], "text compares without case");
    assert.deepEqual(await found("leads", any(leaf("status", "eq", "NEW"), leaf("lastName", "eq", "brown")), owner, { q: "adams" }), ["Adams"], "the search narrows the filter");
  });

  await t.test("AC-ANL-006: hostile text matches literally", async () => {
    for (const value of ["' OR 1=1 --", "'; drop table leads; --", "\\'", "$1"]) {
      assert.deepEqual(await found("leads", all(leaf("companyName", "contains", value))), [], value);
      assert.deepEqual(await found("leads", any(leaf("companyName", "eq", value), leaf("lastName", "eq", value))), [], value);
    }
    assert.deepEqual(await found("leads", all(leaf("companyName", "contains", "%"))), ["Adams"]);
    assert.deepEqual(await found("leads", all(leaf("companyName", "contains", "_"))), ["Clark"]);
    assert.deepEqual(await found("leads", all(leaf("companyName", "contains", "\\"))), ["Davis"]);
    assert.deepEqual(await found("leads", undefined, owner, { q: "%" }), ["Adams"], "the search treats it literally too");
  });

  await t.test("AC-ANL-003 to AC-ANL-005: a refused filter names its place", async () => {
    const refused = async (body, path, entity = "leads") => {
      const res = await ask(entity, body);
      assert.deepEqual([res.status, res.body.error.code, Object.keys(res.body.error.details)], [400, "INVALID_FILTER", [path]], JSON.stringify(res.body));
    };
    for (const field of ["owner_membership_id", "password_hash", "1=1"]) await refused({ filter: all(leaf(field, "eq", "x")) }, "filter.children[0].field");
    await refused({ filter: all(leaf("amount", "contains", "5")) }, "filter.children[0].operator", "deals");
    await refused({ filter: all(all(all(all(leaf("status", "eq", "NEW"))))) }, "filter.children[0].children[0].children[0]");
    await refused({ sort: [{ field: "phone", direction: "asc" }] }, "sort[0].field");
    await refused({ limit: 101 }, "limit");
    await refused([], "body");
  });

  await t.test("AC-ANL-010: an or group never widens the viewer's scope", async () => {
    const widen = any(leaf("owner", "eq", rivalId), leaf("status", "eq", "NEW"), leaf("owner", "isNull", true), leaf("owner", "isNull", false));
    assert.deepEqual(await found("leads", widen, rep), ["Adams", "Clark"]);
    assert.deepEqual(await found("leads", widen, manager), ["Adams", "Clark", "Evans"]);
    assert.deepEqual(await found("leads", widen, rival), ["Brown"]);
    assert.deepEqual(await found("leads", any(leaf("owner", "eq", rivalId)), rep), []);
    assert.deepEqual(await found("leads", undefined, rep, { archived: "all" }), ["Adams", "Clark", "Old"]);
    assert.equal((await ask("leads", {}, rep, other.id)).status, 404, "not a member there");
  });

  const company = (title, o, values = {}) => insert("companies", { workspace_id: ws.id, name: title, owner_membership_id: o, ...values });
  const seen = await company("Seen Ltd", repId, { industry: "Retail", domain: "seen.example" });
  const hidden = await company("Hidden Ltd", rivalId);
  await insert("contacts", { workspace_id: ws.id, last_name: "Field", email: "f@example.test", owner_membership_id: repId, company_id: seen, job_title: "Buyer" });
  await insert("contacts", { workspace_id: ws.id, last_name: "Gray", email: "g@example.test", owner_membership_id: repId, company_id: hidden });
  await insert("contacts", { workspace_id: ws.id, last_name: "Hill", email: "h@example.test", owner_membership_id: rivalId, company_id: hidden });
  const stages = [{ name: "New", category: "OPEN", probability: 10 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }];
  const made = await call("POST", `${W}/pipelines`, { path: `/api/v1/workspaces/${ws.id}/pipelines`, as: owner, body: { name: "Sales", stages } });
  assert.equal(made.status, 201);
  const pipeline = made.body.data;
  const [fresh, won, lost] = pipeline.stages.map((s) => s.id);
  let order = 0;
  const deal = (title, values = {}) => {
    order += 1024;
    return insert("deals", { workspace_id: ws.id, pipeline_id: pipeline.id, stage_id: fresh, title, amount: "100", owner_membership_id: repId, sort_order: order, ...values });
  };
  await deal("Alpha", { amount: "99.99", company_id: seen, expected_close_date: "2026-05-31" });
  await deal("Beta", { amount: "100.00", company_id: hidden, expected_close_date: "2026-06-01" });
  await deal("Gamma", { amount: "100.01", stage_id: won, closed_at: "2026-04-01T03:30:00Z", closing_amount: "90", created_at: "2026-03-01T00:00:00Z" });
  await deal("Delta", { amount: "9999999999999999.99", stage_id: lost, closed_at: "2026-04-01T04:00:00Z", closing_amount: "0", lost_reason: "Price", owner_membership_id: rivalId, created_at: "2026-03-01T00:00:00Z" });

  await t.test("every other entity's fields and operators against the database", async () => {
    assert.deepEqual(await found("companies", all(leaf("industry", "contains", "RET"), leaf("domain", "eq", "seen.example"), leaf("name", "contains", "ltd"))), ["Seen Ltd"]);
    assert.deepEqual(await found("companies", all(leaf("industry", "isNull", true))), ["Hidden Ltd"]);
    assert.deepEqual(await found("contacts", all(leaf("jobTitle", "eq", "buyer"), leaf("company", "eq", seen))), ["Field"]);
    assert.deepEqual(await found("contacts", all(leaf("company", "in", [seen, hidden]))), ["Field", "Gray", "Hill"]);
    assert.deepEqual(await found("deals", all(leaf("amount", "gte", "100"), leaf("amount", "lte", "100.01"))), ["Beta", "Gamma"]);
    assert.deepEqual(await found("deals", all(leaf("amount", "gte", "9999999999999999.99"))), ["Delta"]);
    assert.deepEqual(await found("deals", all(leaf("state", "eq", "open"))), ["Alpha", "Beta"]);
    assert.deepEqual(await found("deals", all(leaf("state", "in", ["won", "lost"]))), ["Delta", "Gamma"]);
    assert.deepEqual(await found("deals", all(leaf("stage", "in", [won, fresh]), leaf("pipeline", "eq", pipeline.id))), ["Alpha", "Beta", "Gamma"]);
    assert.deepEqual(await found("deals", all(leaf("expectedCloseDate", "lte", "2026-05-31"))), ["Alpha"]);
    assert.deepEqual(await found("deals", all(leaf("expectedCloseDate", "isNull", true))), ["Delta", "Gamma"]);
    assert.deepEqual(await found("deals", all(leaf("closedAt", "lte", "2026-03-31"))), ["Gamma"], "23:30 on 31 March in New York");
    assert.deepEqual(await found("deals", all(leaf("title", "contains", "et"), leaf("owner", "eq", repId))), ["Beta"]);
  });

  await t.test("every sortable field pages the same way it lists, in both directions", async () => {
    for (const entity of ["leads", "contacts", "companies", "deals"]) {
      for (const { key } of (await describe(entity)).body.data.filter((f) => f.sortable)) {
        for (const direction of ["asc", "desc"]) {
          const sort = [{ field: key, direction }];
          const whole = (await rows(entity, { sort, limit: 100 })).data.map((r) => r.id);
          const paged = [];
          let cursor;
          do {
            const page = await rows(entity, { sort, limit: 1, ...(cursor ? { cursor } : {}) });
            paged.push(...page.data.map((r) => r.id));
            cursor = page.nextCursor;
          } while (cursor);
          assert.deepEqual(paged, whole, `${entity} ${key} ${direction}`);
        }
      }
    }
  });

  await t.test("AC-ANL-011: naming a hidden company matches nothing and says nothing", async () => {
    assert.deepEqual(await found("contacts", all(leaf("company", "eq", hidden)), rep), []);
    assert.deepEqual(await found("deals", all(leaf("company", "eq", hidden)), rep), [], "although the deal itself is visible");
    assert.deepEqual(await found("deals", any(leaf("company", "in", [hidden, seen])), rep), ["Alpha"]);
    const unknown = await ask("deals", { filter: all(leaf("company", "eq", randomUUID())) }, rep);
    const secret = await ask("deals", { filter: all(leaf("company", "eq", hidden)) }, rep);
    assert.deepEqual(secret.body, unknown.body);
    assert.deepEqual(await found("deals", all(leaf("company", "eq", hidden))), ["Beta"]);
  });

  await t.test("AC-ANL-007, AC-ANL-008: stable pages over ties and empty values", async () => {
    const tied = await workspace("Ties Co", [{ user: owner, role: "OWNER" }]);
    const p = await call("POST", `${W}/pipelines`, { path: `/api/v1/workspaces/${tied.id}/pipelines`, as: owner, body: { name: "Sales", stages } });
    await admin.query(
      `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order, expected_close_date)
       select $1, $2, $3, 'T' || g, 500, $4, g * 1024, case when g % 5 = 0 then null else date '2026-01-01' + (g % 3) end from generate_series(1, 250) g`,
      [tied.id, p.body.data.id, p.body.data.stages[0].id, tied.memberships[0]],
    );
    const walk = async (sort) => {
      const got = [];
      const sizes = [];
      let cursor;
      do {
        const res = await ask("deals", { sort, limit: 100, ...(cursor ? { cursor } : {}) }, owner, tied.id);
        assert.equal(res.status, 200);
        assert.equal(res.body.total, 250, "the total does not shrink on later pages");
        sizes.push(res.body.data.length);
        got.push(...res.body.data);
        cursor = res.body.nextCursor;
      } while (cursor);
      assert.deepEqual(sizes, [100, 100, 50]);
      assert.equal(new Set(got.map((r) => r.id)).size, 250);
      return got;
    };
    const ids = (await walk([{ field: "amount", direction: "asc" }])).map((r) => r.id);
    assert.deepEqual(ids, [...ids].sort(), "equal amounts by ID");
    const asc = (await walk([{ field: "expectedCloseDate", direction: "asc" }])).map((r) => r.expectedCloseDate);
    assert.deepEqual([asc.slice(0, 200).includes(null), asc.slice(200).every((d) => d === null)], [false, true]);
    const desc = await walk([{ field: "expectedCloseDate", direction: "desc" }, { field: "title", direction: "asc" }]);
    assert.ok(desc.slice(0, 50).every((r) => r.expectedCloseDate === null));
    const days = desc.slice(50).map((r) => r.expectedCloseDate);
    assert.deepEqual(days, [...days].sort().reverse());
    const numbered = await ask("deals", { sort: [{ field: "amount", direction: "asc" }], limit: 100, page: 3 }, owner, tied.id);
    assert.deepEqual(numbered.body.data.map((r) => r.id), ids.slice(200));
  });

  await t.test("AC-ANL-012: a cursor fits only its workspace, filter and sort, and opens nothing", async () => {
    const body = { sort: [{ field: "lastName", direction: "asc" }], limit: 1 };
    const cursor = (await rows("leads", body)).nextCursor;
    const refused = async (changed, id = ws.id, entity = "leads") => {
      const res = await ask(entity, { ...body, cursor, ...changed }, owner, id);
      assert.deepEqual([res.status, res.body.error.code], [400, "INVALID_CURSOR"], JSON.stringify(changed).slice(0, 200));
    };
    await refused({}, other.id);
    await refused({ filter: all(leaf("status", "eq", "NEW")) });
    await refused({ sort: [{ field: "lastName", direction: "desc" }] });
    await refused({ sort: [{ field: "firstName", direction: "asc" }] });
    await refused({ archived: "all" });
    await refused({ q: "a" });
    await refused({}, ws.id, "contacts");
    const parts = JSON.parse(Buffer.from(cursor, "base64url"));
    const pack = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
    const edits = [{ v: [] }, { v: ["a", "b"] }, { v: [5] }, { v: ["a\0"] }, { i: "x" }, { i: "' or 1=1" }].map((edit) => pack({ ...parts, ...edit }));
    for (const bad of ["", "%%%", pack("nope"), pack("null"), pack([]), ...edits, "x".repeat(8193)]) await refused({ cursor: bad });
    // The Owner's cursor, or one edited to start before everything, shows a Rep their own records only.
    for (const edited of [cursor, pack({ ...parts, v: [""], i: "00000000-0000-0000-0000-000000000000" }), pack({ ...parts, v: [null] })]) {
      const res = await ask("leads", { ...body, cursor: edited }, rep);
      assert.equal(res.status, 200);
      assert.ok(res.body.data.every((r) => r.ownerMembershipId === repId));
      assert.equal(res.body.total, 2);
    }
    // Typed positions are checked before they reach a cast.
    const byTime = { sort: [{ field: "createdAt", direction: "asc" }], limit: 1 };
    const time = JSON.parse(Buffer.from((await rows("leads", byTime)).nextCursor, "base64url"));
    for (const v of ["yesterday", "2026-02-30T00:00:00.000000Z", "infinity"]) {
      const res = await ask("leads", { ...byTime, cursor: pack({ ...time, v: [v] }) });
      assert.deepEqual([res.status, res.body.error.code], [400, "INVALID_CURSOR"], v);
    }
  });

  await t.test("AC-ANL-035: the queries need Origin, CSRF and a session, and take no query string", async () => {
    for (const entity of ["leads", "contacts", "companies", "deals"]) {
      const template = `${W}/${entity}/query`;
      const path = `/api/v1/workspaces/${ws.id}/${entity}/query`;
      for (const headers of [{ "X-CSRF-Token": "" }, { "X-CSRF-Token": "x".repeat(43) }, { Origin: "https://evil.example" }, { Origin: "" }]) {
        assert.equal((await call("POST", template, { path, as: owner, body: {}, headers })).status, 403, `${entity} ${JSON.stringify(headers)}`);
      }
      assert.equal((await call("POST", template, { path, body: {} })).status, 401);
      // The pipeline refuses a query string on any command before the route is reached.
      assert.ok([400, 403].includes((await call("POST", template, { path: `${path}?limit=5`, as: owner, body: {} })).status));
      assert.equal((await call("POST", template, { path, as: owner, body: { q: "x".repeat(300_000) } })).status, 413);
    }
  });
});
