import "reflect-metadata";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createApp } from "../dist/app.js";
import { client, origin, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

// What must hold for every workspace operation, present and future, taken from the contract instead of a list kept by
// hand. Rules of single operations (roles per route, ownership, stale versions) are tested with their modules.
const bundle = JSON.parse(readFileSync(new URL("../../../docs/openapi/generated/openapi.json", import.meta.url), "utf8"));
const operations = Object.entries(bundle.paths)
  .filter(([path]) => path.startsWith("/api/v1/workspaces/{workspaceId}"))
  .flatMap(([path, methods]) =>
    Object.entries(methods)
      .filter(([method]) => ["get", "post", "put", "patch", "delete"].includes(method))
      .map(([method, operation]) => ({ method: method.toUpperCase(), path, id: operation.operationId, operation })),
  );
const commands = operations.filter((o) => o.method !== "GET");
// A path enum such as the shared record kind gets a valid value, so each check reaches the part it tests; IDs are random.
const address = (template, workspaceId, fill = randomUUID) =>
  template.replace("{workspaceId}", workspaceId).replace(/\{([^}]+)\}/g, (_, name) => (name === "entity" ? "lead" : name === "personType" ? "contacts" : fill()));

test("Every workspace operation refuses the wrong caller and the malformed request", async (t) => {
  const { admin, user, workspace, appRole, redisCommand, redisContainer, exec, cleanup } = await startStack(t, "folio_security_test");
  const owner = await user("Olive Owner");
  const outsider = await user("Otto Outsider");
  const former = await user("Fay Former");
  const ws = await workspace("Alpha", [
    { user: owner, role: "OWNER" },
    { user: former, role: "ADMIN", status: "DEACTIVATED" },
  ]);
  const other = await workspace("Bravo", [{ user: outsider, role: "OWNER" }]);
  const start = async () => {
    const app = await createApp();
    await app.listen(await freePort(), "127.0.0.1");
    return app;
  };
  const app = await start();
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const send = (o, as, extra = {}) =>
    call(o.method, o.path, { path: address(o.path, ws.id), as, body: o.method === "GET" ? undefined : {}, ...extra });

  await t.test("the sweep covers the contract", () => {
    assert.ok(operations.length > 80, `${operations.length} operations`);
    for (const o of operations) for (const status of ["400", "401", "403", "404", "429", "503"]) assert.ok(o.operation.responses[status], `${o.id} documents ${status}`);
  });

  await t.test("no session is 401 and an unknown session is 401", async () => {
    for (const o of operations) {
      assert.equal((await send(o, undefined)).status, 401, o.id);
      assert.equal((await send(o, { cookie: `folio_access=${"x".repeat(43)}` })).status, 401, o.id);
    }
  });

  await t.test("another workspace's owner and a deactivated admin get 404, the same as for a missing workspace", async () => {
    for (const o of operations) {
      for (const as of [outsider, former]) {
        const { status, body } = await send(o, as);
        assert.equal(status, 404, `${o.id} for ${as.name}`);
        assert.equal(body.error.code, "NOT_FOUND", o.id);
      }
      const missing = await send(o, owner, { path: address(o.path, randomUUID()) });
      assert.equal(missing.status, 404, o.id);
    }
  });

  await t.test("a malformed workspace ID is 400", async () => {
    for (const o of operations) {
      for (const bad of ["not-a-uuid", "%27%20or%201%3D1--", `${ws.id}0`]) {
        assert.equal((await send(o, owner, { path: address(o.path, bad) })).status, 400, `${o.id} ${bad}`);
      }
    }
  });

  await t.test("a command without its CSRF token or from another origin is 403", async () => {
    for (const o of commands) {
      for (const headers of [{ "X-CSRF-Token": "" }, { "X-CSRF-Token": "a".repeat(43) }, { Origin: "https://evil.example" }, { Origin: "null" }]) {
        assert.equal((await send(o, owner, { headers })).status, 403, `${o.id} ${JSON.stringify(headers)}`);
      }
    }
    assert.ok(origin.startsWith("http://127.0.0.1"));
  });

  await t.test("a body that is too large is 413, and broken JSON or another content type is 400", async () => {
    for (const o of commands.filter((c) => c.operation.requestBody)) {
      const raw = (body, type = "application/json") =>
        call(o.method, o.path, { path: address(o.path, ws.id), as: owner, headers: { "Content-Type": type }, body, contract: false });
      assert.equal((await raw({ padding: "x".repeat(257 * 1024) })).status, 413, o.id);
      assert.equal((await raw({}, "text/plain")).status, 400, o.id);
      const broken = await fetch(`${base}${address(o.path, ws.id)}`, { method: o.method, headers: { "Content-Type": "application/json" }, body: "{" });
      assert.equal(broken.status, 400, o.id);
      const text = await broken.text();
      assert.ok(!/SyntaxError|node_modules| at /.test(text), `${o.id} tells nothing about the server`);
    }
  });

  await t.test("server-controlled fields in a body are refused, never stored", async () => {
    for (const o of commands.filter((c) => c.operation.requestBody)) {
      const { status } = await send(o, owner, {
        body: { workspaceId: other.id, role: "OWNER", id: randomUUID(), version: 1, createdByMembershipId: other.memberships[0] },
        headers: { "Idempotency-Key": "sweep" },
      });
      assert.equal(status, 400, o.id);
    }
  });

  await t.test("records of another workspace are missing when addressed through the caller's own", async () => {
    const one = async (query, params) => (await admin.query(`${query} returning id`, params)).rows[0].id;
    const [member] = other.memberships;
    const company = await one("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Secret Co', $2)", [other.id, member]);
    const contact = await one("insert into contacts (workspace_id, first_name, email, owner_membership_id) values ($1, 'Secret', 'secret@example.test', $2)", [other.id, member]);
    const lead = await one("insert into leads (workspace_id, first_name, email, source, owner_membership_id) values ($1, 'Secret', 'lead@example.test', 'REFERRAL', $2)", [other.id, member]);
    const pipeline = await one("insert into pipelines (workspace_id, name) values ($1, 'Secret')", [other.id]);
    const ids = { companyId: company, contactId: contact, leadId: lead, pipelineId: pipeline, membershipId: member };
    let checked = 0;
    for (const o of operations.filter((c) => c.method === "GET")) {
      const names = [...o.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1]).filter((n) => n !== "workspaceId");
      if (!names.length || !names.every((n) => ids[n])) continue;
      const path = o.path.replace(/\{([^}]+)\}/g, (_, n) => (n === "workspaceId" ? ws.id : ids[n]));
      const { status, body } = await call("GET", o.path, { path, as: owner });
      assert.equal(status, 404, o.id);
      assert.ok(!JSON.stringify(body).includes("Secret"), o.id);
      checked += 1;
    }
    assert.ok(checked >= 4, `${checked} record reads checked`);
  });

  await t.test("every table with a workspace enforces row security, and the app role cannot step around it", async () => {
    const { rows } = await admin.query(`
      select c.relname as name, c.relrowsecurity as enabled,
             (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
             pg_get_userbyid(c.relowner) as owner
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p')
        and exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'workspace_id' and not a.attisdropped)`);
    assert.ok(rows.length >= 15, `${rows.length} workspace tables`);
    for (const row of rows) {
      assert.ok(row.enabled && row.policies > 0, `${row.name} has row security`);
      assert.notEqual(row.owner, "folio_app", `${row.name} is not owned by the app role`);
    }
    const { rows: [role] } = await admin.query("select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = 'folio_app'");
    assert.deepEqual(role, { rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false });
    for (const { name } of rows) {
      // Without a workspace in the transaction the app role either sees nothing or may not read the table at all.
      const seen = await appRole.query(`select count(*)::int as n from "${name}"`).then((r) => r.rows[0].n, (e) => e.code);
      assert.ok(seen === 0 || seen === "42501", `${name} without a workspace: ${seen}`);
    }
  });

  await t.test("the general limit: the 301st request in a minute is 429, per user, over all their workspaces", async (t) => {
    const before = process.env.API_RATE_LIMIT_PER_MINUTE;
    delete process.env.API_RATE_LIMIT_PER_MINUTE;
    const limited = await start();
    t.after(async () => {
      process.env.API_RATE_LIMIT_PER_MINUTE = before;
      await limited.close();
    });
    const ask = await client(await limited.getUrl());
    const me = "/api/v1/workspaces/{workspaceId}/me";
    const get = (as, id) => ask("GET", me, { path: `/api/v1/workspaces/${id}/me`, as });
    const key = `api:user:${owner.id}`;
    // A refused caller counts too: guessing workspace IDs uses up the same budget.
    // The sweep before this made more requests than the limit, as both of them.
    await redisCommand("DEL", key, `api:user:${outsider.id}`);
    for (let i = 0; i < 3; i += 1) assert.equal((await get(owner, i ? ws.id : randomUUID())).status, i ? 200 : 404);
    assert.equal((await redisCommand("GET", key)).stdout.trim(), "3");
    await redisCommand("SET", key, "299", "EX", "40");
    assert.equal((await get(owner, ws.id)).status, 200, "the 300th");
    const refused = await get(owner, ws.id);
    assert.equal(refused.status, 429);
    assert.equal(refused.body.error.code, "RATE_LIMITED");
    const wait = Number(refused.headers.get("retry-after"));
    assert.ok(wait >= 1 && wait <= 40, `Retry-After ${wait}`);
    assert.equal((await ask("GET", "/api/v1/workspaces", { as: owner })).status, 429, "the workspace list shares the budget");
    assert.equal((await get(outsider, other.id)).status, 200, "another user is not affected");
    await redisCommand("DEL", key);
    assert.equal((await get(owner, ws.id)).status, 200, "open again with the next window");
  });

  await t.test("without Redis the same limit holds in the process, and work continues", async (t) => {
    const before = process.env.API_RATE_LIMIT_PER_MINUTE;
    process.env.API_RATE_LIMIT_PER_MINUTE = "3";
    const limited = await start();
    await exec("docker", ["pause", redisContainer.getId()]);
    t.after(async () => {
      process.env.API_RATE_LIMIT_PER_MINUTE = before;
      await exec("docker", ["unpause", redisContainer.getId()]).catch(() => {});
      await limited.close();
    });
    const url = `${await limited.getUrl()}/api/v1/workspaces/${ws.id}/me`;
    const statuses = [];
    for (let i = 0; i < 4; i += 1) statuses.push((await fetch(url, { headers: { Cookie: owner.cookie } })).status);
    assert.deepEqual(statuses, [200, 200, 200, 429]);
  });
});
