import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { IntegrationsErasure } from "../dist/integrations/erasure.js";
import { API_KEY_RESOLVER, ApiKeys } from "../dist/integrations/public.js";
import { Database } from "../dist/platform/database.js";
import { PrincipalResolvers, principalCan, principalScope } from "../dist/tenancy/public.js";
import { client, reactivate, startStack, suspend } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  keys: "/api/v1/workspaces/{workspaceId}/api-keys",
  revoke: "/api/v1/workspaces/{workspaceId}/api-keys/{apiKeyId}/revoke",
};
const UNKNOWN = "00000000-0000-4000-8000-000000000001";

// TC-INT-010 AC-INT-022 to 024 (creation side) BR-INT-013 to 015, 017: keys through HTTP, and the principal a key
// resolves to. Every response is validated against the bundled contract by the client.
test("TC-INT-010 API keys", async (t) => {
  const { admin, appRole, user, workspace, cleanup } = await startStack(t, "folio_api_keys_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const service = app.get(ApiKeys, { strict: false });
  const database = app.get(Database, { strict: false });
  const resolvers = app.get(PrincipalResolvers, { strict: false });

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const stranger = await user("Sid Stranger");
  const ws = await workspace("Keys Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
  ]);
  const other = await workspace("Elsewhere Ltd", [{ user: stranger, role: "OWNER" }]);

  const keysPath = (id = ws.id) => T.keys.replace("{workspaceId}", id);
  const input = (extra = {}) => ({ name: "Booking system", ceiling: ["leads.create"], visibility: "NONE", expiresInDays: 90, ...extra });
  const create = (body, { as = owner, id = ws.id, key = randomUUID() } = {}) =>
    call("POST", T.keys, { path: keysPath(id), as, body, headers: { "Idempotency-Key": key } });
  const revoke = (id, { as = owner, workspaceId = ws.id } = {}) =>
    call("POST", T.revoke, { path: T.revoke.replace("{workspaceId}", workspaceId).replace("{apiKeyId}", id), as });
  const list = (as = owner, id = ws.id, query = "") => call("GET", T.keys, { path: `${keysPath(id)}${query}`, as });
  const refusal = (header) => service.authenticate(header).then(
    () => assert.fail("the key was accepted"),
    (error) => {
      const { requestId, ...rest } = error.getResponse().error;
      assert.ok(requestId);
      return { status: error.getStatus(), error: rest };
    },
  );

  let first;
  await t.test("AC-INT-022 the secret is shown once; only its hash is stored", async () => {
    const before = Date.now();
    const key = randomUUID();
    const made = await create(input({ ceiling: ["leads.create", "leads.assign"] }), { key });
    assert.equal(made.status, 201);
    const { secret, key: view } = made.body.data;
    assert.match(secret, /^fk_[A-Za-z0-9]{8}_[A-Za-z0-9_-]{43}$/);
    assert.equal(secret.slice(3, 11), view.prefix);
    assert.deepEqual(view.ceiling, ["leads.assign", "leads.create"]);
    assert.equal(view.status, "ACTIVE");
    assert.equal(view.lastUsedAt, null);
    assert.equal(view.createdBy.name, "Olga Owner");
    assert.ok(Math.abs(Date.parse(view.expiresAt) - before - 90 * 86_400_000) < 3_700_000);

    // A repeat of the same request makes no second key and cannot show the secret again.
    const again = await create(input({ ceiling: ["leads.create", "leads.assign"] }), { key });
    assert.equal(again.status, 201);
    assert.equal(again.body.data.key.id, view.id);
    assert.equal(again.body.data.secret, null);

    const listed = await list();
    assert.equal(listed.status, 200);
    assert.equal(listed.body.data.length, 1);
    const part = secret.slice(12);
    assert.ok(!JSON.stringify(listed.body).includes(part));
    const { rows: [row] } = await admin.query("select secret_hash from api_keys where id = $1", [view.id]);
    assert.deepEqual(row.secret_hash, createHash("sha256").update(part).digest());
    // Nowhere else in the database either: the audit log and the idempotency record.
    for (const table of ["api_keys", "audit_logs", "idempotency_keys", "outbox_events"]) {
      const { rows: [found] } = await admin.query(`select count(*)::int as n from ${table} t where t::text like $1`, [`%${part}%`]);
      assert.equal(found.n, 0, table);
    }
    first = { id: view.id, secret };
  });

  await t.test("only members who manage integrations; other workspaces see nothing", async () => {
    for (const as of [manager, rep]) {
      assert.equal((await list(as)).status, 403);
      assert.equal((await create(input(), { as })).status, 403);
      assert.equal((await revoke(first.id, { as })).status, 403);
    }
    assert.equal((await list(stranger)).status, 404);
    assert.equal((await list(null)).status, 401);
    assert.equal((await revoke(first.id, { as: stranger, workspaceId: other.id })).status, 404);
    assert.equal((await revoke(UNKNOWN)).status, 404);
    assert.equal((await list(adminUser)).status, 200);
    assert.deepEqual((await list(stranger, other.id)).body.data, []);
  });

  await t.test("bad input is refused and creates nothing", async () => {
    const cases = {
      "no name": { name: undefined },
      "blank name": { name: "   " },
      "long name": { name: "x".repeat(101) },
      "control character": { name: "a\u0007b" },
      "no ceiling": { ceiling: undefined },
      "empty ceiling": { ceiling: [] },
      "repeated permission": { ceiling: ["leads.create", "leads.create"] },
      "not a code": { ceiling: ["DROP TABLE"] },
      "no visibility": { visibility: undefined },
      "unknown visibility": { visibility: "OWN" },
      "no expiry": { expiresInDays: undefined },
      "zero days": { expiresInDays: 0 },
      "half a day": { expiresInDays: 30.5 },
      "text days": { expiresInDays: "30" },
      "a lifetime that is not offered": { expiresInDays: 31 },
      "unknown field": { secret: "mine" },
    };
    for (const [name, extra] of Object.entries(cases)) {
      const refused = await create(input(extra));
      assert.equal(refused.status, 400, name);
      assert.equal(refused.body.error.code, "INVALID_INPUT", name);
    }
    assert.equal((await call("POST", T.keys, { path: keysPath(), as: owner, body: input() })).status, 400, "no Idempotency-Key");
    assert.equal((await list()).body.data.length, 1);
  });

  await t.test("AC-INT-023 a lifetime over 365 days is EXPIRY_TOO_LONG; 365 is accepted", async () => {
    for (const expiresInDays of [366, 100000]) {
      const refused = await create(input({ expiresInDays }));
      assert.equal(refused.status, 400);
      assert.equal(refused.body.error.code, "EXPIRY_TOO_LONG");
    }
    const year = await create(input({ expiresInDays: 365 }));
    assert.equal(year.status, 201);
    assert.equal((await revoke(year.body.data.key.id)).status, 200);
  });

  await t.test("AC-INT-024 ceilings that a key may not have", async () => {
    const cases = [
      [["leads.archive"], "NONE"], [["workspace.erase"], "NONE"], [["leads.convert"], "WORKSPACE"],
      // Delegable in general, but not to a key.
      [["deals.create"], "NONE"], [["tasks.read"], "WORKSPACE"],
      // A key that may not read records only creates.
      [["leads.create", "leads.read"], "NONE"], [["contacts.update"], "NONE"],
      [["made.up"], "NONE"],
    ];
    for (const [ceiling, visibility] of cases) {
      const refused = await create(input({ ceiling, visibility }));
      assert.equal(refused.status, 400, ceiling.join());
      assert.equal(refused.body.error.code, "CEILING_NOT_ALLOWED", ceiling.join());
    }
    // A custom role that manages integrations without holding the permission, or without seeing the whole workspace.
    const held = { workspaceId: ws.id, membershipId: ws.memberships[1], userId: adminUser.id, role: "ADMIN" };
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [ws.memberships[1]]);
    await assert.rejects(service.create(held, input(), randomUUID()), (error) => error.getStatus() === 403);
    await admin.query("update workspace_memberships set role = 'ADMIN' where id = $1", [ws.memberships[1]]);
  });

  await t.test("a key resolves to its principal and nothing more", async () => {
    const principal = await service.authenticate(`Bearer ${first.secret}`);
    assert.equal(principal.kind, "INTEGRATION");
    assert.equal(principal.source, "API_KEY");
    assert.equal(principal.workspaceId, ws.id);
    assert.equal(principal.id, first.id);
    assert.equal(principal.label, "Booking system");
    assert.equal(principalCan(principal, "leads.create"), true);
    assert.equal(principalCan(principal, "leads.read"), false);
    assert.equal(principalCan(principal, "contacts.create"), false);
    // The scheme's case does not matter.
    assert.equal((await service.authenticate(`bearer ${first.secret}`)).id, first.id);
    // The scope of a key without visibility holds nothing, even for a permission it has.
    const scope = await database.run({ workspaceId: ws.id }, (tx) => principalScope(tx, principal, "leads.create"));
    assert.notEqual(scope.all, true);
  });

  await t.test("AC-INT-022 last use is recorded at most once a minute", async () => {
    const used = async () => (await admin.query("select last_used_at from api_keys where id = $1", [first.id])).rows[0].last_used_at;
    const at = await used();
    assert.ok(at);
    await service.authenticate(`Bearer ${first.secret}`);
    assert.deepEqual(await used(), at);
    await admin.query("update api_keys set last_used_at = now() - interval '61 seconds' where id = $1", [first.id]);
    await Promise.all([1, 2, 3].map(() => service.authenticate(`Bearer ${first.secret}`)));
    assert.ok(Date.now() - (await used()).getTime() < 30_000);
    assert.ok((await list()).body.data.find((key) => key.id === first.id).lastUsedAt);
  });

  await t.test("AC-INT-023 the same 401 for every key that does not work", async () => {
    const wrong = `${first.secret.slice(0, -1)}${first.secret.endsWith("A") ? "B" : "A"}`;
    const expired = (await create(input({ name: "Old" }))).body.data;
    await admin.query("update api_keys set created_at = now() - interval '91 days', expires_at = now() - interval '1 second' where id = $1", [expired.key.id]);
    const revoked = (await create(input({ name: "Gone" }))).body.data;
    assert.equal((await revoke(revoked.key.id)).status, 200);
    const closed = (await create(input(), { as: stranger, id: other.id })).body.data;
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '1 day' where id = $1", [other.id]);

    const headers = [
      undefined, "", "Bearer", first.secret, `Basic ${first.secret}`, `Bearer  ${first.secret}`, `Bearer ${first.secret} `, `Bearer ${first.secret}\n`,
      `Bearer ${first.secret.toUpperCase()}`, `Bearer ${wrong}`, `Bearer ${"x".repeat(5000)}`,
      `Bearer fk_AAAAAAAA_${"a".repeat(43)}`, `Bearer ${expired.secret}`, `Bearer ${revoked.secret}`,
      // Its workspace is being erased.
      `Bearer ${closed.secret}`,
    ];
    const answers = [];
    for (const header of headers) answers.push(await refusal(header));
    for (const answer of answers) assert.deepEqual(answer, answers[0]);
    assert.equal(answers[0].status, 401);
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null where id = $1", [other.id]);

    // AC-OPS-028: a good key of a suspended workspace is told why; a bad one learns nothing. Afterwards the key works again.
    await suspend(admin, ws.id);
    const shut = await refusal(`Bearer ${first.secret}`);
    assert.deepEqual([shut.status, shut.error.code], [403, "WORKSPACE_SUSPENDED"]);
    assert.deepEqual(await refusal(`Bearer ${revoked.secret}`), answers[0]);
    await reactivate(admin, ws.id);
    assert.ok(await service.authenticate(`Bearer ${first.secret}`));

    const listed = (await list()).body.data;
    assert.equal(listed.find((key) => key.id === expired.key.id).status, "EXPIRED");
    assert.equal(listed.find((key) => key.id === revoked.key.id).status, "REVOKED");
  });

  await t.test("revoking stops a request that already authenticated, and repeats change nothing", async () => {
    const made = (await create(input({ name: "Racing" }))).body.data;
    const principal = await service.authenticate(`Bearer ${made.secret}`);
    const confirm = (permission) => database.run({ workspaceId: ws.id }, (tx) => resolvers.reconfirm(tx, principal, API_KEY_RESOLVER, permission));
    assert.equal((await confirm("leads.create")).id, made.key.id);
    await assert.rejects(confirm("contacts.create"), (error) => error.getStatus() === 403);
    const one = await revoke(made.key.id);
    const two = await revoke(made.key.id, { as: adminUser });
    assert.equal(two.status, 200);
    assert.equal(two.body.data.revokedAt, one.body.data.revokedAt);
    await assert.rejects(confirm("leads.create"), (error) => error.getResponse().error?.code === "PRINCIPAL_REVOKED" || error.getStatus() === 403);
    const { rows } = await admin.query("select action, changes::text as changes from audit_logs where entity_id = $1 order by occurred_at", [made.key.id]);
    assert.deepEqual(rows.map((row) => row.action), ["api-key.created", "api-key.revoked"]);
    assert.ok(rows.every((row) => !row.changes.includes(made.secret.slice(12))));
  });

  await t.test("BR-INT-015 at most 20 active keys, also when created together", async () => {
    const { rows: [{ n }] } = await admin.query("select count(*)::int as n from api_keys where workspace_id = $1 and revoked_at is null and expires_at > now()", [ws.id]);
    for (let i = n; i < 18; i += 1) assert.equal((await create(input({ name: `Key ${i}` }))).status, 201);
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => create(input({ name: `Late ${i}` }))));
    assert.equal(results.filter((r) => r.status === 201).length, 2);
    for (const refused of results.filter((r) => r.status !== 201)) {
      assert.equal(refused.status, 409);
      assert.equal(refused.body.error.code, "KEY_LIMIT");
    }
    // An expired or revoked key leaves its place.
    assert.equal((await revoke(first.id)).status, 200);
    assert.equal((await create(input({ name: "In its place" }))).status, 201);
  });

  await t.test("the list pages newest first; a cursor stays in its workspace", async () => {
    const seen = [];
    let cursor = null;
    do {
      const page = await list(owner, ws.id, `?limit=7${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      assert.equal(page.status, 200);
      seen.push(...page.body.data);
      cursor = page.body.nextCursor;
      if (cursor) assert.equal((await list(stranger, other.id, `?cursor=${encodeURIComponent(cursor)}`)).status, 400);
    } while (cursor);
    const { rows: [{ n }] } = await admin.query("select count(*)::int as n from api_keys where workspace_id = $1", [ws.id]);
    assert.equal(new Set(seen.map((key) => key.id)).size, n);
    assert.deepEqual(seen.map((key) => key.createdAt), seen.map((key) => key.createdAt).sort().reverse());
    for (const query of ["?limit=0", "?limit=101", "?cursor=bad", "?status=ACTIVE"]) assert.equal((await list(owner, ws.id, query)).status, 400, query);
  });

  await t.test("row security: no context sees nothing, a prefix sees one key and changes nothing", async () => {
    assert.equal((await appRole.query("select 1 from api_keys")).rowCount, 0);
    const { rows: [{ prefix }] } = await admin.query("select prefix from api_keys where workspace_id = $1 limit 1", [ws.id]);
    await appRole.query("begin");
    await appRole.query("select set_config('app.api_key_prefix', $1, true)", [prefix]);
    assert.equal((await appRole.query("select 1 from api_keys")).rowCount, 1);
    assert.equal((await appRole.query("update api_keys set ceiling = '{leads.read}'")).rowCount, 0);
    await appRole.query("savepoint before");
    await assert.rejects(appRole.query("delete from api_keys"), { code: "42501" });
    await appRole.query("rollback");
    await appRole.query("begin");
    await appRole.query("select set_config('app.workspace_id', $1, true)", [other.id]);
    assert.equal((await appRole.query("select 1 from api_keys where workspace_id = $1", [ws.id])).rowCount, 0);
    await appRole.query("rollback");
    await assert.rejects(database.run({ apiKeyPrefix: prefix, workspaceId: ws.id }, async () => 1), /without other context/);
    await assert.rejects(database.run({ apiKeyPrefix: "'; --" }, async () => 1), /key prefix/);
  });

  await t.test("erasing the workspace removes its keys", async () => {
    const erasure = app.get(IntegrationsErasure, { strict: false });
    // The erasure runner works with a role that may delete; the API's own role may not.
    await drizzle(admin).transaction((tx) => erasure.purge(tx, ws.id, 1000));
    assert.equal((await admin.query("select 1 from api_keys where workspace_id = $1", [ws.id])).rowCount, 0);
    assert.equal((await admin.query("select 1 from api_keys where workspace_id = $1", [other.id])).rowCount, 1);
  });
});
