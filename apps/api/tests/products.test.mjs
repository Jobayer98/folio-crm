import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = { products: `${W}/products`, product: `${W}/products/{productId}`, restore: `${W}/products/{productId}/restore` };

// TC-SOP-002 Integration against PostgreSQL and Redis. Every response is validated against the bundled contract by the
// client. Covers AC-SOP-001 and the catalog part of AC-SOP-002 (quote lines arrive with quotes).
test("TC-SOP-002 product catalog against PostgreSQL and Redis", async (t) => {
  const { admin, appRole, user, workspace, count, cleanup } = await startStack(t, "folio_products_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const [owner, adminUser, manager, rep, outsider] = [await user("Olga Owner"), await user("Ada Admin"), await user("Max Manager"), await user("Rae Rep"), await user("Otto Other")];
  const ws = await workspace("Sales Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
  ]);
  const other = await workspace("Other Co", [{ user: outsider, role: "OWNER" }]);

  const at = (tpl, productId, workspaceId = ws.id) => tpl.replace("{workspaceId}", workspaceId).replace("{productId}", productId);
  const list = (as, query = "", workspaceId = ws.id) => call("GET", T.products, { path: `${at(T.products, "", workspaceId)}${query}`, as });
  const get = (as, id, workspaceId) => call("GET", T.product, { path: at(T.product, id, workspaceId), as });
  const create = (as, body, { workspaceId, ...options } = {}) => call("POST", T.products, { path: at(T.products, "", workspaceId), as, body, ...options });
  const update = (as, id, body, { workspaceId, ...options } = {}) => call("PATCH", T.product, { path: at(T.product, id, workspaceId), as, body, ...options });
  const archive = (as, id, version, { workspaceId, ...options } = {}) =>
    call("DELETE", T.product, { path: `${at(T.product, id, workspaceId)}?expectedVersion=${version}`, as, ...options });
  const restore = (as, id, version, { workspaceId, ...options } = {}) =>
    call("POST", T.restore, { path: at(T.restore, id, workspaceId), as, body: { expectedVersion: version }, ...options });
  let serial = 0;
  const valid = (changes = {}) => ({ sku: `SKU-${++serial}`, name: `Product ${serial}`, unit: "box", unitPrice: "1.85", ...changes });
  const fresh = async (changes, as = owner) => {
    const res = await create(as, valid(changes));
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };
  const audit = async (id) => (await admin.query("select action, entity_type, changes, actor_membership_id from audit_logs where entity_id = $1 order by occurred_at, id", [id])).rows;
  const refused = (res, status, code, label) => {
    assert.equal(res.status, status, `${label ?? ""} ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error.code, code, label);
  };

  await t.test("an Owner and an Admin add products; every member reads them", async () => {
    const res = await create(owner, { sku: " CCL-40 ", name: "  Cold-chain liner  ", description: " Insulated.\r\nPacks of 50. ", unit: " liner ", unitPrice: "6.4" });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const product = res.body.data;
    assert.deepEqual(
      { ...product, id: 0, createdAt: 0, updatedAt: 0 },
      { id: 0, sku: "CCL-40", name: "Cold-chain liner", description: "Insulated.\nPacks of 50.", unit: "liner", unitPrice: "6.40", active: true, archivedAt: null, version: 1, createdAt: 0, updatedAt: 0 },
    );
    assert.deepEqual(await audit(product.id), [{
      action: "product.created", entity_type: "product", actor_membership_id: ws.memberships[0],
      changes: { sku: "CCL-40", name: "Cold-chain liner", unit: "liner", unitPrice: "6.40", active: true, description: { changed: true } },
    }]);
    assert.equal((await create(adminUser, valid())).status, 201);
    for (const as of [owner, adminUser, manager, rep]) {
      assert.deepEqual((await get(as, product.id)).body.data, product);
      assert.ok((await list(as)).body.data.some((one) => one.id === product.id));
    }
  });

  await t.test("AC-SOP-001 a SKU, a name, a unit and a price are required and checked; nothing is saved otherwise", async () => {
    const before = await count("select count(*) from products");
    refused(await create(owner, {}), 400, "INVALID_INPUT", "empty");
    for (const field of ["sku", "name", "unit", "unitPrice"]) {
      for (const value of [undefined, "", "   ", null, 5]) {
        const res = await create(owner, valid({ [field]: value }));
        refused(res, 400, "INVALID_INPUT", `${field} ${value}`);
        assert.ok(res.body.error.details[field], `${field} is named`);
      }
    }
    for (const [label, changes] of [
      ["SKU with a space", { sku: "A B" }], ["SKU of 41", { sku: "x".repeat(41) }], ["SKU with a slash", { sku: "a/b" }], ["SKU outside ASCII", { sku: "é1" }],
      ["name of 201", { name: "x".repeat(201) }], ["name with a line break", { name: "a\nb" }],
      ["unit of 21", { unit: "x".repeat(21) }],
      ["description of 2,001", { description: "x".repeat(2001) }], ["description with a control character", { description: "a\u0000b" }],
      ["negative price", { unitPrice: "-1" }], ["3 decimals", { unitPrice: "1.005" }], ["10^13", { unitPrice: "10000000000000" }], ["exponent", { unitPrice: "1e3" }],
      ["comma", { unitPrice: "1,50" }], ["leading zero", { unitPrice: "01" }], ["no digits after the point", { unitPrice: "1." }], ["NaN", { unitPrice: "NaN" }], ["a number", { unitPrice: 1.5 }],
      ["active as text", { active: "true" }], ["unknown field", { price: "1" }], ["another workspace", { workspaceId: other.id }],
    ]) refused(await create(owner, valid(changes)), 400, "INVALID_INPUT", label);
    assert.equal(await count("select count(*) from products"), before);
    const atBounds = await fresh({ sku: "x".repeat(40), name: "🙂".repeat(200), unit: "🙂".repeat(20), description: "é".repeat(2000), unitPrice: "9999999999999.99", active: false });
    assert.equal(atBounds.unitPrice, "9999999999999.99", "no digit is lost");
    assert.equal(atBounds.active, false);
    assert.equal((await fresh({ unitPrice: "0", description: "  " })).description, null);
  });

  await t.test("AC-SOP-001 a SKU is unique in any letter case, archived products included", async () => {
    const first = await fresh({ sku: "Dup-1" });
    const second = await fresh({ sku: "Dup-2" });
    const taken = await create(owner, valid({ sku: "dUP-1" }));
    refused(taken, 409, "SKU_EXISTS");
    assert.ok(taken.body.error.details.sku);
    refused(await update(owner, second.id, { expectedVersion: 1, sku: "DUP-1", name: "Not saved" }), 409, "SKU_EXISTS");
    assert.deepEqual((await get(owner, second.id)).body.data, second, "a refused change changes nothing");
    assert.equal((await archive(owner, first.id, 1)).status, 204);
    refused(await create(owner, valid({ sku: "dup-1" })), 409, "SKU_EXISTS", "archived");
    assert.equal((await update(owner, second.id, { expectedVersion: 1, sku: "DUP-2" })).body.data.sku, "DUP-2", "its own SKU in another case");
    const theirs = await create(outsider, valid({ sku: "Dup-1" }), { workspaceId: other.id });
    assert.equal(theirs.status, 201, "another workspace may use the same SKU");
  });

  await t.test("two requests with one SKU at once: one product", async () => {
    const answers = await Promise.all(Array.from({ length: 6 }, (_, i) => create(owner, valid({ sku: i % 2 ? "RACE" : "race" }))));
    assert.deepEqual(answers.map((res) => res.status).sort(), [201, 409, 409, 409, 409, 409]);
    assert.equal(await count("select count(*) from products where lower(sku) = 'race'"), 1);
  });

  await t.test("a change is saved once, audited with old and new values, and refused when stale", async () => {
    const product = await fresh({ unitPrice: "5.00", description: "Old words" });
    const res = await update(adminUser, product.id, { expectedVersion: 1, unitPrice: "5.5", description: "Secret words", active: false });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual([res.body.data.unitPrice, res.body.data.description, res.body.data.active, res.body.data.version], ["5.50", "Secret words", false, 2]);
    assert.deepEqual((await audit(product.id))[1].changes, { unitPrice: { old: "5.00", new: "5.50" }, active: { old: true, new: false }, description: { changed: true } });
    const same = await update(owner, product.id, { expectedVersion: 2, unitPrice: "5.5", name: ` ${product.name} ` });
    assert.equal(same.body.data.version, 2, "equal values make no new version");
    assert.equal((await audit(product.id)).length, 2);
    refused(await update(owner, product.id, { expectedVersion: 1, name: "Late" }), 409, "VERSION_CONFLICT");
    const race = await Promise.all(["A", "B", "C"].map((name) => update(owner, product.id, { expectedVersion: 2, name })));
    assert.deepEqual(race.map((one) => one.status).sort(), [200, 409, 409]);
    for (const body of [{}, { expectedVersion: 3 }, { name: "x" }, { expectedVersion: 0, name: "x" }, { expectedVersion: 3, name: null }, { expectedVersion: 3, archivedAt: null }]) {
      refused(await update(owner, product.id, body), 400, "INVALID_INPUT", JSON.stringify(body));
    }
    assert.equal((await update(owner, product.id, { expectedVersion: 3, description: null })).body.data.description, null);
  });

  await t.test("AC-SOP-002 an archived product leaves the list and comes back when restored; nothing is ever deleted", async () => {
    const product = await fresh({ name: "Leaving soon" });
    refused(await restore(owner, product.id, 1), 409, "NOT_ARCHIVED");
    refused(await archive(owner, product.id, 7), 409, "VERSION_CONFLICT");
    assert.equal((await archive(owner, product.id, 1)).status, 204);
    refused(await archive(owner, product.id, 2), 409, "ALREADY_ARCHIVED");
    const names = async (query) => (await list(rep, query)).body.data.map((one) => one.name);
    assert.deepEqual(await names("?q=leaving"), []);
    assert.deepEqual(await names("?q=leaving&active=true"), [], "what a picker asks for");
    assert.deepEqual(await names("?q=leaving&status=archived"), ["Leaving soon"]);
    assert.deepEqual(await names("?q=leaving&status=all"), ["Leaving soon"]);
    assert.ok((await get(rep, product.id)).body.data.archivedAt, "still readable by its ID");
    const back = await restore(adminUser, product.id, 2);
    assert.deepEqual([back.status, back.body.data.archivedAt, back.body.data.version], [200, null, 3]);
    assert.deepEqual((await audit(product.id)).map((entry) => entry.action), ["product.created", "product.archived", "product.restored"]);
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [ws.id]);
    await assert.rejects(appRole.query("delete from products where id = $1", [product.id]), /permission denied/);
    await appRole.query("rollback");
  });

  await t.test("AC-SOP-002 a Manager and a Rep get 403 on every change, and nothing changes", async () => {
    const product = await fresh();
    for (const as of [manager, rep]) {
      refused(await create(as, valid()), 403, "FORBIDDEN");
      refused(await update(as, product.id, { expectedVersion: 1, name: "Mine" }), 403, "FORBIDDEN");
      refused(await archive(as, product.id, 1), 403, "FORBIDDEN");
      refused(await restore(as, product.id, 1), 403, "FORBIDDEN");
    }
    assert.deepEqual((await get(owner, product.id)).body.data, product);
  });

  await t.test("another workspace's products are missing, not forbidden; signed-out and forged requests are refused", async () => {
    const product = await fresh();
    for (const res of [
      await get(outsider, product.id, other.id), await update(outsider, product.id, { expectedVersion: 1, name: "Theirs" }, { workspaceId: other.id }),
      await archive(outsider, product.id, 1, { workspaceId: other.id }), await restore(outsider, product.id, 1, { workspaceId: other.id }),
      await get(owner, randomUUID()), await get(outsider, product.id), await list(outsider), await create(outsider, valid()),
    ]) refused(res, 404, "NOT_FOUND");
    assert.ok(!(await list(outsider, "?limit=100", other.id)).body.data.some((one) => one.id === product.id));
    assert.equal((await list(undefined)).status, 401);
    refused(await create(owner, valid(), { headers: { "x-csrf-token": "wrong" } }), 403, "FORBIDDEN");
    refused(await create(owner, valid(), { headers: { origin: "https://evil.example" } }), 403, "FORBIDDEN");
    refused(await get(owner, "not-an-id"), 400, "INVALID_INPUT");
    // Row-level security on its own, without the application's conditions.
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [other.id]);
    assert.equal((await appRole.query("select id from products where id = $1", [product.id])).rowCount, 0);
    await assert.rejects(appRole.query("insert into products (workspace_id, sku, name, unit, unit_price) values ($1, 'X', 'X', 'x', 1)", [ws.id]), /row-level security/);
    await appRole.query("rollback");
  });

  await t.test("search, sort and paging", async () => {
    const shop = await workspace("Shop", [{ user: owner, role: "OWNER" }]);
    for (const [sku, name, unitPrice, active] of [["C-1", "apple", "10.00", true], ["b_2", "Banana 100%", "9.00", true], ["A-3", "cherry", "100.00", false], ["D-4", "Apple pie", "9.00", true]]) {
      assert.equal((await create(owner, { sku, name, unit: "piece", unitPrice, active }, { workspaceId: shop.id })).status, 201);
    }
    const skus = async (query) => {
      const res = await list(owner, query, shop.id);
      assert.equal(res.status, 200, JSON.stringify(res.body));
      return res.body.data.map((one) => one.sku);
    };
    assert.deepEqual(await skus(""), ["C-1", "D-4", "b_2", "A-3"], "by name, ignoring case");
    assert.deepEqual(await skus("?sort=sku"), ["A-3", "b_2", "C-1", "D-4"]);
    assert.deepEqual((await skus("?sort=unitPrice&direction=desc")).slice(0, 2), ["A-3", "C-1"], "as numbers, not text");
    assert.deepEqual(await skus("?q=APPLE"), ["C-1", "D-4"]);
    assert.deepEqual(await skus("?q=B_"), ["b_2"], "_ is a letter, not a wildcard");
    assert.deepEqual(await skus("?q=%25"), ["b_2"]);
    assert.deepEqual(await skus("?active=false"), ["A-3"]);
    assert.deepEqual(await skus("?limit=3&page=2"), ["A-3"]);
    for (const sort of ["name", "sku", "unitPrice"]) {
      for (const direction of ["asc", "desc"]) {
        const query = `?sort=${sort}&direction=${direction}`;
        const seen = [];
        let cursor = null;
        do {
          const { body } = await list(owner, `${query}&limit=1${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`, shop.id);
          assert.equal(body.total, 4);
          seen.push(...body.data.map((one) => one.sku));
          cursor = body.nextCursor;
        } while (cursor);
        assert.deepEqual(seen, await skus(query), `${query} walks every product once`);
      }
    }
    const { nextCursor } = (await list(owner, "?limit=1", shop.id)).body;
    const tampered = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from((await list(owner, "?limit=1&sort=unitPrice", shop.id)).body.nextCursor, "base64url")), v: "1; drop" })).toString("base64url");
    for (const query of [`?cursor=${nextCursor}&sort=sku`, `?cursor=${nextCursor}&page=1`, `?sort=unitPrice&cursor=${tampered}`, "?cursor=x", "?limit=0", "?limit=101", "?page=0", "?sort=price", "?status=gone", "?active=1", "?q=", "?owner=me"]) {
      refused(await list(owner, query, shop.id), 400, "INVALID_INPUT", query);
    }
    refused(await list(owner, `?cursor=${nextCursor}`), 400, "INVALID_INPUT", "a cursor of another workspace");
  });
});
