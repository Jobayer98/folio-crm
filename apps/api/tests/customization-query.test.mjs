import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";

// TC-CFG-005 AC-CFG-009: custom fields as query descriptors in filters, sorts and the published metadata, with values
// only ever bound as parameters; lead source and lifecycle stage choices from the workspace's pick lists.
test("TC-CFG-005 custom descriptors in filters, sorts and metadata", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_customization_query_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const other = await user("Otto Other");
  const ws = await workspace("Query Co", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const elsewhere = await workspace("Elsewhere", [{ user: other, role: "OWNER" }]);
  await admin.query("update workspaces set default_phone_region = 'GB' where id = any($1)", [[ws.id, elsewhere.id]]);
  const at = (template, workspaceId, ids = {}) =>
    template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent({ workspaceId, ...ids }[key]));
  const field = async (body, as = owner, workspaceId = ws.id) => {
    const res = await call("POST", `${W}/custom-fields`, { path: at(`${W}/custom-fields`, workspaceId), as, body: { required: false, ...body }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const create = async (entity, body, as = owner, workspaceId = ws.id) => {
    const res = await call("POST", `${W}/${entity}`, { path: at(`${W}/${entity}`, workspaceId), as, body, headers: entity === "leads" ? { "Idempotency-Key": randomUUID() } : {} });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const ask = (entity, body, as = owner, workspaceId = ws.id) => call("POST", `${W}/${entity}/query`, { path: at(`${W}/${entity}/query`, workspaceId), as, body });
  const describe = (entity, as = owner) => call("GET", `${W}/metadata/{entity}/fields`, { path: `/api/v1/workspaces/${ws.id}/metadata/${entity}/fields`, as });
  const leaf = (fieldKey, operator, value) => ({ field: fieldKey, operator, value });
  const all = (...children) => ({ op: "and", children });
  const names = async (entity, filter, extra = {}, as = owner) => {
    const res = await ask(entity, { ...(filter && { filter }), ...extra }, as);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data.map((row) => row.lastName ?? row.name ?? row.title);
  };
  const found = async (filter, extra) => (await names("leads", filter, extra)).sort();
  const refused = async (body, path) => {
    const res = await ask("leads", body);
    assert.equal(res.status, 400, JSON.stringify(res.body));
    assert.equal(res.body.error.code, "INVALID_FILTER");
    if (path) assert.ok(path in res.body.error.details, `${path} in ${JSON.stringify(res.body.error.details)}`);
  };

  await field({ entity: "LEAD", key: "badge", label: "Badge", type: "TEXT" });
  await field({ entity: "LEAD", key: "notes", label: "Notes", type: "LONG_TEXT" });
  await field({ entity: "LEAD", key: "volume", label: "Volume", type: "NUMBER", numberScale: 2 });
  await field({ entity: "LEAD", key: "budget", label: "Budget", type: "MONEY" });
  await field({ entity: "LEAD", key: "visit", label: "Visit", type: "DATE" });
  await field({ entity: "LEAD", key: "vip", label: "VIP", type: "BOOLEAN" });
  await field({ entity: "LEAD", key: "interest", label: "Interest", type: "SELECT", options: [{ key: "RETAIL", label: "Retail" }, { key: "WHOLESALE", label: "Wholesale" }, { key: "OEM", label: "OEM" }] });
  await field({ entity: "LEAD", key: "regions", label: "Regions", type: "MULTI_SELECT", options: [{ key: "NORTH", label: "North" }, { key: "SOUTH", label: "South" }, { key: "EAST", label: "East" }] });
  await field({ entity: "LEAD", key: "site", label: "Site", type: "URL" });
  await field({ entity: "LEAD", key: "billing", label: "Billing", type: "EMAIL" });
  await field({ entity: "LEAD", key: "line", label: "Line", type: "PHONE" });
  const retired = await field({ entity: "LEAD", key: "retired", label: "Retired", type: "TEXT" });

  const lead = (lastName, customFields, as = owner) => create("leads", { lastName, email: `${lastName.toLowerCase()}@example.com`, customFields }, as);
  await lead("Adams", { badge: "B-1", notes: "Loves 100% wool", volume: "12.5", budget: "1000", visit: "2027-01-10", vip: true, interest: "RETAIL", regions: ["NORTH", "SOUTH"], site: "https://adams.example", billing: "ap@adams.example", line: "+44 7911 123456", retired: "x" });
  await lead("Brown", { badge: "b-2", notes: "Under_score and back\\slash", volume: "-3", budget: "250.50", visit: "2027-02-01", vip: false, interest: "WHOLESALE", regions: ["EAST"] });
  await lead("Clark", { badge: "' OR 1=1 --", volume: "99999999999999.99", interest: "OEM", regions: ["SOUTH"] });
  await lead("Davis", {});
  await lead("Evans", { badge: "B-5", volume: "0", vip: true }, rep);
  const archived = await call("POST", `${W}/custom-fields/{fieldId}/archive`, { path: at(`${W}/custom-fields/{fieldId}/archive`, ws.id, { fieldId: retired.id }), as: owner, body: { expectedVersion: retired.version } });
  assert.equal(archived.status, 200);

  // Another workspace with the same key and value: different field IDs and RLS keep it out.
  await field({ entity: "LEAD", key: "badge", label: "Badge", type: "TEXT" }, other, elsewhere.id);
  await create("leads", { lastName: "Stranger", email: "s@example.com", customFields: { badge: "B-1" } }, other, elsewhere.id);

  await t.test("metadata lists active custom fields after the built-in ones, without SQL", async () => {
    const res = await describe("leads", rep);
    assert.equal(res.status, 200);
    const custom = res.body.data.filter((f) => f.source === "CUSTOM");
    assert.deepEqual(
      custom.map((f) => [f.key, f.type, f.operators, f.sortable]),
      [
        ["custom.badge", "text", ["contains", "eq", "isNull"], true],
        ["custom.notes", "text", ["contains", "isNull"], false],
        ["custom.volume", "number", ["eq", "gte", "lte", "isNull"], true],
        ["custom.budget", "money", ["gte", "lte", "isNull"], true],
        ["custom.visit", "date", ["gte", "lte", "isNull"], true],
        ["custom.vip", "enum", ["eq", "isNull"], false],
        ["custom.interest", "enum", ["eq", "in", "isNull"], true],
        ["custom.regions", "enum", ["in", "isNull"], false],
        ["custom.site", "text", ["contains", "eq", "isNull"], true],
        ["custom.billing", "text", ["contains", "eq", "isNull"], true],
        ["custom.line", "text", ["eq", "isNull"], false],
      ],
      "archived fields are not offered",
    );
    assert.equal(res.body.data.findIndex((f) => f.source === "CUSTOM"), res.body.data.length - custom.length, "custom fields come last");
    assert.deepEqual(custom.find((f) => f.key === "custom.interest").options, [{ value: "RETAIL", label: "Retail" }, { value: "WHOLESALE", label: "Wholesale" }, { value: "OEM", label: "OEM" }]);
    assert.deepEqual(custom.find((f) => f.key === "custom.vip").options, [{ value: "true", label: "Yes" }, { value: "false", label: "No" }]);
    assert.ok(res.body.data.every((f) => !("column" in f) && !("normalize" in f) && !("matchAny" in f)), "no SQL in the metadata");
    const json = JSON.stringify(res.body);
    assert.ok(!json.includes(retired.id) && !json.includes("custom_values"), "neither field IDs nor columns are published");
    const elsewhereFields = await call("GET", `${W}/metadata/{entity}/fields`, { path: `/api/v1/workspaces/${elsewhere.id}/metadata/leads/fields`, as: other });
    assert.deepEqual(elsewhereFields.body.data.filter((f) => f.source === "CUSTOM").map((f) => f.key), ["custom.badge"], "per workspace");
  });

  await t.test("filters of every type return the expected rows", async () => {
    assert.deepEqual(await found(all(leaf("custom.badge", "eq", "b-1"))), ["Adams"], "text equality ignores case");
    assert.deepEqual(await found(all(leaf("custom.badge", "contains", "B-"))), ["Adams", "Brown", "Evans"]);
    assert.deepEqual(await found(all(leaf("custom.badge", "isNull", true))), ["Davis"]);
    assert.deepEqual(await found(all(leaf("custom.notes", "contains", "100%"))), ["Adams"], "% is literal");
    assert.deepEqual(await found(all(leaf("custom.notes", "contains", "_"))), ["Brown"], "_ is literal");
    assert.deepEqual(await found(all(leaf("custom.notes", "contains", "\\"))), ["Brown"], "\\ is literal");
    assert.deepEqual(await found(all(leaf("custom.volume", "gte", "0"))), ["Adams", "Clark", "Evans"], "numbers compare as numbers");
    assert.deepEqual(await found(all(leaf("custom.volume", "lte", "-1"))), ["Brown"]);
    assert.deepEqual(await found(all(leaf("custom.volume", "eq", "12.50"))), ["Adams"]);
    assert.deepEqual(await found(all(leaf("custom.budget", "gte", "250.5"))), ["Adams", "Brown"]);
    assert.deepEqual(await found(all(leaf("custom.budget", "lte", "500"))), ["Brown"]);
    assert.deepEqual(await found(all(leaf("custom.visit", "gte", "2027-01-11"), leaf("custom.visit", "lte", "2027-12-31"))), ["Brown"]);
    assert.deepEqual(await found(all(leaf("custom.vip", "eq", "true"))), ["Adams", "Evans"]);
    assert.deepEqual(await found(all(leaf("custom.vip", "eq", "false"))), ["Brown"]);
    assert.deepEqual(await found(all(leaf("custom.vip", "isNull", true))), ["Clark", "Davis"]);
    assert.deepEqual(await found(all(leaf("custom.interest", "eq", "RETAIL"))), ["Adams"]);
    assert.deepEqual(await found(all(leaf("custom.interest", "in", ["WHOLESALE", "OEM"]))), ["Brown", "Clark"]);
    assert.deepEqual(await found(all(leaf("custom.regions", "in", ["SOUTH"]))), ["Adams", "Clark"], "holds the option");
    assert.deepEqual(await found(all(leaf("custom.regions", "in", ["EAST", "NORTH"]))), ["Adams", "Brown"], "holds any of them");
    assert.deepEqual(await found(all(leaf("custom.regions", "isNull", false))), ["Adams", "Brown", "Clark"]);
    assert.deepEqual(await found(all(leaf("custom.site", "contains", "adams"))), ["Adams"]);
    assert.deepEqual(await found(all(leaf("custom.billing", "eq", "AP@adams.example"))), ["Adams"]);
    assert.deepEqual(await found(all(leaf("custom.line", "eq", "+44 (7911) 123-456"))), ["Adams"], "phone punctuation dropped");
    assert.deepEqual(await found({ op: "or", children: [leaf("custom.interest", "eq", "OEM"), all(leaf("custom.vip", "eq", "true"), leaf("custom.volume", "lte", "1"))] }), ["Clark", "Evans"]);
    assert.deepEqual(await found(all(leaf("custom.badge", "contains", "B"), leaf("status", "eq", "NEW"))), ["Adams", "Brown", "Evans"], "with built-in fields");
  });

  await t.test("sorts by custom fields, empty values last ascending, with keyset pages", async () => {
    assert.deepEqual(await names("leads", undefined, { sort: [{ field: "custom.volume", direction: "asc" }] }), ["Brown", "Evans", "Adams", "Clark", "Davis"]);
    assert.deepEqual(await names("leads", undefined, { sort: [{ field: "custom.volume", direction: "desc" }] }), ["Davis", "Clark", "Adams", "Evans", "Brown"]);
    assert.deepEqual((await names("leads", undefined, { sort: [{ field: "custom.visit", direction: "asc" }] })).slice(0, 2), ["Adams", "Brown"], "dates in order, empty after");
    assert.deepEqual((await names("leads", undefined, { sort: [{ field: "custom.badge", direction: "asc" }, { field: "lastName", direction: "asc" }] })).slice(0, 4), ["Clark", "Adams", "Brown", "Evans"]);
    const seen = [];
    let cursor;
    do {
      const res = await ask("leads", { sort: [{ field: "custom.budget", direction: "desc" }], limit: 2, ...(cursor && { cursor }) });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      seen.push(...res.body.data.map((row) => row.lastName));
      cursor = res.body.nextCursor;
    } while (cursor);
    assert.equal(seen.length, 5);
    assert.deepEqual(seen.slice(3), ["Adams", "Brown"], "empty first descending, then by amount");
    assert.deepEqual(new Set(seen).size, 5, "no row twice across pages");
  });

  await t.test("refusals name the part that is wrong", async () => {
    await refused({ filter: all(leaf("custom.unknown", "eq", "x")) }, "filter.children[0].field");
    await refused({ filter: all(leaf("custom.retired", "eq", "x")) }, "filter.children[0].field");
    await refused({ filter: all(leaf("custom.volume", "gte", "1e3")) }, "filter.children[0].value");
    await refused({ filter: all(leaf("custom.volume", "gte", "1; drop table leads")) }, "filter.children[0].value");
    await refused({ filter: all(leaf("custom.interest", "eq", "RETAIL' OR '1'='1")) }, "filter.children[0].value");
    await refused({ filter: all(leaf("custom.regions", "eq", "NORTH")) }, "filter.children[0].operator");
    await refused({ filter: all(leaf("custom.vip", "eq", "yes")) }, "filter.children[0].value");
    await refused({ filter: all(leaf("custom.visit", "gte", "2027-02-30")) }, "filter.children[0].value");
    await refused({ sort: [{ field: "custom.regions", direction: "asc" }] }, "sort[0].field");
    await refused({ sort: [{ field: "custom.notes", direction: "asc" }] }, "sort[0].field");
    await refused({ filter: all(leaf("badge", "eq", "B-1")) }, "filter.children[0].field");
    await refused({ filter: all(leaf("custom.badge') or ('1'='1", "eq", "x")) }, "filter.children[0].field");
    await refused({ filter: all(leaf("custom_values", "isNull", false)) }, "filter.children[0].field");
  });

  await t.test("injection fixtures match only literally and return no extra rows", async () => {
    for (const value of ["' OR 1=1 --", "x') or ('1'='1", "\"; drop table leads; --", "{\"a\":1}", "b-1' --", "%", "B-1\\"]) {
      const equal = await found(all(leaf("custom.badge", "eq", value)));
      const contains = await found(all(leaf("custom.badge", "contains", value)));
      const expected = value === "' OR 1=1 --" ? ["Clark"] : [];
      assert.deepEqual(equal, expected, `eq ${value}`);
      assert.deepEqual(contains, expected, `contains ${value}`);
    }
    assert.equal(Number((await admin.query("select count(*) from leads where workspace_id = $1", [ws.id])).rows[0].count), 5, "nothing changed");
  });

  await t.test("the viewer's scope and the workspace still apply around custom conditions", async () => {
    assert.deepEqual(await names("leads", all(leaf("custom.badge", "contains", "B")), {}, rep), ["Evans"], "a Rep sees own leads only");
    assert.deepEqual(await found(all(leaf("custom.badge", "eq", "B-1"))), ["Adams"], "not the other workspace's lead");
    const res = await ask("leads", { filter: all(leaf("custom.badge", "eq", "B-1")) }, other, elsewhere.id);
    assert.deepEqual(res.body.data.map((row) => row.lastName), ["Stranger"]);
  });

  await t.test("lead source and lifecycle stage choices come from the pick lists", async () => {
    const sets = await call("GET", `${W}/option-sets`, { path: at(`${W}/option-sets`, ws.id), as: owner });
    const bySet = Object.fromEntries(sets.body.data.map((set) => [set.purpose, set]));
    const added = await call("POST", `${W}/option-sets/{setId}/options`, { path: at(`${W}/option-sets/{setId}/options`, ws.id, { setId: bySet.LEAD_SOURCE.id }), as: owner, body: { key: "TRADE_FAIR", label: "Trade fair" } });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    await create("leads", { lastName: "Fair", email: "fair@example.com", source: "TRADE_FAIR" });
    const source = (await describe("leads")).body.data.find((f) => f.key === "source");
    assert.ok(source.options.some((option) => option.value === "TRADE_FAIR" && option.label === "Trade fair"));
    assert.deepEqual(await found(all(leaf("source", "eq", "TRADE_FAIR"))), ["Fair"]);

    for (const entity of ["contacts", "companies"]) {
      const stage = (await describe(entity, rep)).body.data.find((f) => f.key === "lifecycleStage");
      assert.deepEqual(stage.options.map((o) => o.value), ["PROSPECT", "CUSTOMER", "FORMER_CUSTOMER"], entity);
    }
    await create("contacts", { lastName: "Prospect", email: "p@example.com", lifecycleStage: "PROSPECT" });
    await create("contacts", { lastName: "Unstaged", email: "u@example.com" });
    assert.deepEqual(await names("contacts", all(leaf("lifecycleStage", "eq", "PROSPECT"))), ["Prospect"]);
    assert.deepEqual(await names("contacts", all(leaf("lifecycleStage", "isNull", true))), ["Unstaged"]);
    await create("companies", { name: "Acme", lifecycleStage: "CUSTOMER" });
    assert.deepEqual(await names("companies", all(leaf("lifecycleStage", "in", ["CUSTOMER", "FORMER_CUSTOMER"]))), ["Acme"]);
  });

  await t.test("contacts, companies and deals filter and sort by their own fields", async () => {
    await field({ entity: "CONTACT", key: "tier", label: "Tier", type: "NUMBER", numberScale: 0 });
    await field({ entity: "COMPANY", key: "segment", label: "Segment", type: "SELECT", options: [{ key: "SMB", label: "SMB" }, { key: "ENT", label: "Enterprise" }] });
    await field({ entity: "DEAL", key: "po", label: "PO number", type: "TEXT" });
    await create("contacts", { lastName: "Tier1", email: "t1@example.com", customFields: { tier: "1" } });
    await create("contacts", { lastName: "Tier3", email: "t3@example.com", customFields: { tier: "3" } });
    assert.deepEqual(await names("contacts", all(leaf("custom.tier", "gte", "2"))), ["Tier3"]);
    assert.deepEqual((await names("contacts", all(leaf("custom.tier", "isNull", false)), { sort: [{ field: "custom.tier", direction: "desc" }] })), ["Tier3", "Tier1"]);
    await create("companies", { name: "Big Co", customFields: { segment: "ENT" } });
    assert.deepEqual(await names("companies", all(leaf("custom.segment", "eq", "ENT"))), ["Big Co"]);
    const pipeline = await call("POST", `${W}/pipelines`, { path: at(`${W}/pipelines`, ws.id), as: owner, body: { name: "Sales", stages: [{ name: "New", category: "OPEN", probability: 25 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] } });
    const stageId = pipeline.body.data.stages[0].id;
    await create("deals", { title: "Fit-out", amount: "100", pipelineId: pipeline.body.data.id, stageId, customFields: { po: "PO-7" } });
    await create("deals", { title: "Repair", amount: "50", pipelineId: pipeline.body.data.id, stageId });
    assert.deepEqual(await names("deals", all(leaf("custom.po", "eq", "po-7"))), ["Fit-out"]);
    assert.deepEqual(await names("deals", all(leaf("custom.po", "isNull", true))), ["Repair"]);
  });
});
