import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { createDatabase } from "@folio/database";
import { sql } from "drizzle-orm";
import { Redis } from "ioredis";
import responseValidation from "openapi-response-validator";
import { DockerComposeEnvironment, Wait } from "testcontainers";
import { createApp } from "../dist/app.js";
import { RateLimiter } from "../dist/platform/rate-limit.js";
import { RedisConnection } from "../dist/platform/redis.js";
import { lockCurrency } from "../dist/tenancy/public.js";
import { freePort } from "./free-port.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const exec = promisify(execFile);
const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");
const bundle = JSON.parse(readFileSync(new URL("../../../docs/openapi/generated/openapi.json", import.meta.url), "utf8"));
const origin = "http://127.0.0.1:3000";
const digest = (value) => createHash("sha256").update(value).digest("hex");
const fakeHash = "$argon2id$v=19$m=65536,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA";
const valid = { name: "Northwind Studio", currency: "EUR", timezone: "Europe/Berlin" };

function resolve(node) {
  if (Array.isArray(node)) return node.map(resolve);
  if (!node || typeof node !== "object") return node;
  if (node.$ref) return resolve(node.$ref.slice(2).split("/").reduce((value, key) => value[key], bundle));
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, resolve(value)]));
}
const validators = new Map();
function validateResponse(method, template, status, body) {
  const id = `${method} ${template}`;
  if (!validators.has(id)) {
    const op = resolve(bundle.paths[template][method.toLowerCase()]);
    validators.set(id, { op, validator: new responseValidation.default(op) });
  }
  const { op, validator } = validators.get(id);
  assert.ok(op.responses[status], `${id} documents status ${status}`);
  assert.equal(validator.validateResponse(status, body), undefined, `${id} ${status} matches the contract`);
}

test("Tenancy workspaces, idempotency, rate limits and bootstrap RLS against PostgreSQL and Redis", async (t) => {
  const credentials = {
    PGDATABASE: "folio_tenancy_test",
    POSTGRES_PASSWORD: randomUUID(),
    MIGRATION_PASSWORD: randomUUID(),
    APP_DB_PASSWORD: randomUUID(), RELAY_DB_PASSWORD: randomUUID(), ERASURE_DB_PASSWORD: randomUUID(),
    REDIS_PASSWORD: randomUUID(),
  };
  const stack = await new DockerComposeEnvironment(root, ["docker-compose.yml", "docker-compose.test.yml"])
    .withEnvironment({ ...credentials, PGPORT: "0", REDIS_PORT: "0" })
    .withDefaultWaitStrategy(Wait.forHealthCheck())
    .up();
  // Teardown runs last-in, first-out so clients close before their containers stop.
  const cleanup = [() => stack.down({ removeVolumes: true })];
  t.after(async () => {
    for (const step of cleanup.reverse()) await step();
  });
  const postgres = stack.getContainer("postgres-1");
  const redisContainer = stack.getContainer("redis-1");
  Object.assign(process.env, credentials, {
    NODE_ENV: "test",
    WEB_ORIGIN: origin,
    PGHOST: postgres.getHost(),
    PGPORT: String(postgres.getMappedPort(5432)),
    REDIS_HOST: redisContainer.getHost(),
    REDIS_PORT: String(redisContainer.getMappedPort(6379)),
  });
  await exec(process.execPath, ["packages/database/dist/migrate.js"], { cwd: root });
  const connect = async (user, password) => {
    const client = new pg.Client({
      host: process.env.PGHOST, port: Number(process.env.PGPORT), database: credentials.PGDATABASE, user, password,
    });
    await client.connect();
    return client;
  };
  // Fixture credentials: the migration role owns the tables, so it sets up and inspects rows without RLS.
  const admin = await connect("folio_migrator", credentials.MIGRATION_PASSWORD);
  cleanup.push(() => admin.end());
  const appRole = await connect("folio_app", credentials.APP_DB_PASSWORD);
  cleanup.push(() => appRole.end());
  const redis = new Redis({ host: process.env.REDIS_HOST, port: Number(process.env.REDIS_PORT), password: credentials.REDIS_PASSWORD });
  cleanup.push(() => redis.disconnect());
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();

  const csrf = await fetch(`${base}/api/v1/auth/csrf`);
  const csrfToken = (await csrf.json()).data.token;
  const csrfCookie = csrf.headers.get("set-cookie").split(";")[0];

  async function user(name, { verified = true } = {}) {
    const id = randomUUID();
    await admin.query(
      "insert into users (id, normalized_email, name, password_hash, verified_at) values ($1, $2, $3, $4, $5)",
      [id, `${id}@example.test`, name, fakeHash, verified ? new Date() : null],
    );
    const access = randomBytes(32).toString("base64url");
    await admin.query(
      `insert into auth_sessions (user_id, family_id, access_hash, refresh_hash, expires_at)
       values ($1, $2, $3, $4, now() + interval '30 days')`,
      [id, randomUUID(), digest(access), digest(randomBytes(32).toString("base64url"))],
    );
    return { id, cookie: `folio_access=${access}` };
  }
  async function seedWorkspace(name, members, status = "ACTIVE") {
    const [owner] = members;
    const { rows } = await admin.query(
      `insert into workspaces (name, currency, timezone, created_by_user_id, status, erasure_requested_at, erasure_due_at)
       values ($1, 'EUR', 'UTC', $2, $3::text,
         case when $3::text = 'ERASURE_REQUESTED' then now() end,
         case when $3::text = 'ERASURE_REQUESTED' then now() + interval '30 days' end)
       returning id`,
      [name, owner.user.id, status],
    );
    const workspaceId = rows[0].id;
    for (const member of members) {
      await admin.query(
        `insert into workspace_memberships (workspace_id, user_id, role, status, deactivated_at)
         values ($1, $2, $3, $4::text, case when $4::text = 'DEACTIVATED' then now() end)`,
        [workspaceId, member.user.id, member.role, member.status ?? "ACTIVE"],
      );
    }
    return workspaceId;
  }
  const count = async (table, where = "true", params = []) =>
    Number((await admin.query(`select count(*) from ${table} where ${where}`, params)).rows[0].count);

  async function call(method, template, { path = template, as, body, key, headers = {}, contract = true } = {}) {
    const requestHeaders = { Cookie: [csrfCookie, as?.cookie].filter(Boolean).join("; ") };
    if (method !== "GET") {
      Object.assign(requestHeaders, { "Content-Type": "application/json", Origin: origin, "X-CSRF-Token": csrfToken });
    }
    if (key !== undefined) requestHeaders["Idempotency-Key"] = key;
    Object.assign(requestHeaders, headers);
    const res = await fetch(`${base}${path}`, {
      method,
      headers: requestHeaders,
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    assert.equal(res.headers.get("cache-control"), "no-store", `${method} ${path} is private`);
    if (contract) validateResponse(method, template, res.status, json);
    return { status: res.status, body: json, headers: res.headers };
  }
  const create = (as, body = valid, key = randomUUID(), extra = {}) =>
    call("POST", "/api/v1/workspaces", { as, body, key, ...extra });
  const one = "/api/v1/workspaces/{workspaceId}";
  const at = (id, suffix = "") => ({ path: `/api/v1/workspaces/${id}${suffix}` });

  // TC-TEN-003 Workspace creation atomicity and idempotency. AC-TEN-001 (audit part in members.test.mjs), AC-TEN-003,
  // AC-TEN-004.
  await t.test("TC-TEN-003 creates one workspace and Owner membership, and replays retries", async () => {
    const founder = await user("Founder");
    const key = randomUUID();
    const created = await create(founder, { ...valid, name: "  Northwind Studio  ", defaultPhoneRegion: "DE" }, key);
    assert.equal(created.status, 201);
    const workspace = created.body.data;
    assert.deepEqual(
      { ...workspace, id: undefined, createdAt: undefined },
      { id: undefined, createdAt: undefined, name: "Northwind Studio", currency: "EUR", currencyLocked: false,
        timezone: "Europe/Berlin", defaultPhoneRegion: "DE", version: 1 },
    );
    assert.equal(await count("workspaces", "id = $1 and created_by_user_id = $2", [workspace.id, founder.id]), 1);
    assert.equal(
      await count("workspace_memberships", "workspace_id = $1 and user_id = $2 and role = 'OWNER' and status = 'ACTIVE'", [workspace.id, founder.id]),
      1,
    );
    assert.equal(await count("idempotency_keys", "scope_kind = 'USER' and scope_id = $1 and key = $2", [founder.id, key]), 1);

    // AC-TEN-003: a sequential retry and two concurrent duplicates all return the same workspace.
    const retry = await create(founder, { ...valid, name: "  Northwind Studio  ", defaultPhoneRegion: "DE" }, key);
    assert.equal(retry.status, 201);
    assert.deepEqual(retry.body, created.body);
    const racer = await user("Racer");
    const raceKey = randomUUID();
    const [a, b] = await Promise.all([create(racer, valid, raceKey), create(racer, valid, raceKey)]);
    assert.deepEqual([a.status, b.status], [201, 201]);
    assert.equal(a.body.data.id, b.body.data.id);
    assert.equal(await count("workspace_memberships", "user_id = $1", [racer.id]), 1);

    // AC-TEN-004 and AC-PLT-008: same key, different body.
    const conflict = await create(founder, { ...valid, name: "Other" }, key);
    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.error.code, "IDEMPOTENCY_CONFLICT");
    assert.equal(await count("workspaces", "created_by_user_id = $1", [founder.id]), 1);

    // AC-PLT-010: another user's identical key runs independently.
    const other = await user("Other");
    const independent = await create(other, { ...valid, name: "Other" }, key);
    assert.equal(independent.status, 201);
    assert.notEqual(independent.body.data.id, workspace.id);
  });

  // TC-TEN-003 AC-TEN-002 rollback after the workspace insert (audit rows: members.test.mjs).
  await t.test("TC-TEN-003 a failure after the workspace insert leaves no workspace, membership or key", async () => {
    const victim = await user("Victim");
    await admin.query(`create function fail_injection() returns trigger language plpgsql as $$
      begin raise exception 'injected failure'; end $$`);
    await admin.query(`create trigger fail_injection before insert on workspace_memberships for each row
      when (new.user_id = '${victim.id}') execute function fail_injection()`);
    try {
      const key = randomUUID();
      const failed = await create(victim, valid, key);
      assert.equal(failed.status, 503);
      assert.equal(await count("workspaces", "created_by_user_id = $1", [victim.id]), 0);
      assert.equal(await count("workspace_memberships", "user_id = $1", [victim.id]), 0);
      assert.equal(await count("idempotency_keys", "scope_id = $1", [victim.id]), 0);
    } finally {
      await admin.query("drop trigger fail_injection on workspace_memberships; drop function fail_injection()");
    }
  });

  // TC-TEN-008 Contract and boundaries. AC-TEN-005, AC-TEN-007, AC-TEN-008, AC-TEN-052, AC-PLT-009.
  await t.test("TC-TEN-008 rejects invalid input, missing keys and unauthenticated callers", async () => {
    const author = await user("Author");
    for (const currency of ["JPY", "KWD", "usd", "XXX"]) {
      const res = await create(author, { ...valid, currency });
      assert.equal(res.status, 400, currency);
      assert.ok(res.body.error.details.currency, currency);
    }
    for (const name of ["x".repeat(201), "   ", "Bad\u0007name"]) {
      const res = await create(author, { ...valid, name });
      assert.equal(res.status, 400);
      assert.ok(res.body.error.details.name);
    }
    const mars = await create(author, { ...valid, timezone: "Mars/Base" });
    assert.equal(mars.status, 400);
    assert.ok(mars.body.error.details.timezone);
    for (const defaultPhoneRegion of ["gb", "UK", "XX", "GBR"]) {
      const res = await create(author, { ...valid, defaultPhoneRegion });
      assert.equal(res.status, 400, defaultPhoneRegion);
    }
    const unknownField = await create(author, { ...valid, role: "OWNER" });
    assert.equal(unknownField.status, 400);
    assert.equal(unknownField.body.error.details.body, "Unexpected fields.");
    const longest = await create(author, { ...valid, name: "🍀".repeat(200), defaultPhoneRegion: "GB" });
    assert.equal(longest.status, 201);
    assert.equal(longest.body.data.name, "🍀".repeat(200));
    assert.equal(longest.body.data.defaultPhoneRegion, "GB");
    assert.equal(await count("workspaces", "created_by_user_id = $1", [author.id]), 1);

    const missingKey = await call("POST", "/api/v1/workspaces", { as: author, body: valid });
    assert.equal(missingKey.status, 400);
    assert.equal(missingKey.body.error.code, "IDEMPOTENCY_KEY_REQUIRED");
    const badKey = await create(author, valid, "bad key!");
    assert.equal(badKey.status, 400);
    assert.equal(badKey.body.error.code, "INVALID_INPUT");

    const tooLarge = await create(author, { ...valid, name: "x".repeat(256 * 1024) });
    assert.equal(tooLarge.status, 413);

    // AC-TEN-007: signed out, or a session for an unverified account.
    const signedOut = await create(undefined);
    assert.equal(signedOut.status, 401);
    const unverified = await user("Pending", { verified: false });
    assert.equal((await create(unverified)).status, 401);
    assert.equal(await count("workspaces", "created_by_user_id = $1", [unverified.id]), 0);

    // AC-TEN-050 (Tenancy part of P-1): Origin and CSRF proof are required on every unsafe operation.
    assert.equal((await create(author, valid, randomUUID(), { headers: { Origin: "https://evil.example" } })).status, 403);
    assert.equal((await create(author, valid, randomUUID(), { headers: { "X-CSRF-Token": "" } })).status, 403);
    assert.equal((await call("GET", "/api/v1/workspaces", { path: "/api/v1/workspaces?all=1", as: author })).status, 400);
  });

  // TC-TEN-003 AC-TEN-006 and TC-PLT-005 AC-PLT-011, AC-PLT-012: creation limit, ownership cap and limiter behaviour.
  await t.test("TC-TEN-003 TC-PLT-005 enforces the creation rate limit, the ownership cap and fail-closed limits", async () => {
    const busy = await user("Busy");
    for (let i = 0; i < 5; i += 1) assert.equal((await create(busy, { ...valid, name: `Busy ${i}` })).status, 201);
    const limited = await create(busy, { ...valid, name: "Busy 6" });
    assert.equal(limited.status, 429);
    assert.equal(limited.body.error.code, "RATE_LIMITED");
    const retryAfter = Number(limited.headers.get("retry-after"));
    assert.ok(retryAfter > 3500 && retryAfter <= 3600, `Retry-After ${retryAfter}`);

    // AC-PLT-011: 20 minutes into the window, Retry-After is the remaining time, not the full hour.
    const late = await user("Late");
    await redis.set(`tenancy:workspace-create:${late.id}`, "5", "EX", 2400);
    const remaining = await create(late);
    assert.equal(remaining.status, 429);
    const seconds = Number(remaining.headers.get("retry-after"));
    assert.ok(seconds > 2390 && seconds <= 2400, `Retry-After ${seconds}`);

    // AC-TEN-006: at the cap of 10 owned workspaces, creation is refused with 403 WORKSPACE_LIMIT.
    const owner = await user("Owner of ten");
    for (let i = 0; i < 10; i += 1) await seedWorkspace(`Owned ${i}`, [{ user: owner, role: "OWNER" }]);
    const capped = await create(owner);
    assert.equal(capped.status, 403);
    assert.equal(capped.body.error.code, "WORKSPACE_LIMIT");
    assert.equal(await count("workspace_memberships", "user_id = $1", [owner.id]), 10);
    // Memberships in other roles do not count toward the cap.
    const member = await user("Member of many");
    for (let i = 0; i < 10; i += 1) {
      await seedWorkspace(`Joined ${i}`, [{ user: owner, role: "OWNER" }, { user: member, role: "REP" }]);
    }
    assert.equal((await create(member)).status, 201);

    // AC-PLT-012: with Redis paused, the fail-closed creation limit returns 503; a non-fail-closed limit proceeds.
    const connection = new RedisConnection();
    const limiter = new RateLimiter(connection);
    const headers = new Map();
    const response = { setHeader: (name, value) => headers.set(name, value) };
    await exec("docker", ["pause", redisContainer.getId()]);
    try {
      const blocked = await create(await user("During outage"));
      assert.equal(blocked.status, 503);
      await limiter.limit(response, { key: "test:open", max: 1, windowSeconds: 60, failClosed: false });
      await assert.rejects(
        limiter.limit(response, { key: "test:closed", max: 1, windowSeconds: 60, failClosed: true }),
        (error) => error.getStatus() === 503,
      );
    } finally {
      await exec("docker", ["unpause", redisContainer.getId()]);
      connection.onApplicationShutdown();
    }
  });

  // TC-TEN-003 AC-TEN-009 and TC-PLT-003 AC-PLT-005: the bootstrap list and the policies behind it.
  await t.test("TC-TEN-003 TC-PLT-003 lists only the user's own active memberships under context-keyed RLS", async () => {
    const u = await user("Consultant");
    const stranger = await user("Stranger");
    const active = await seedWorkspace("Alpha active", [{ user: u, role: "MANAGER" }, { user: stranger, role: "OWNER" }]);
    const left = await seedWorkspace("Bravo left", [{ user: stranger, role: "OWNER" }, { user: u, role: "REP", status: "DEACTIVATED" }]);
    const erasingOwned = await seedWorkspace("Charlie erasing", [{ user: u, role: "OWNER" }], "ERASURE_REQUESTED");
    const erasingMember = await seedWorkspace("Delta erasing", [{ user: stranger, role: "OWNER" }, { user: u, role: "REP" }], "ERASURE_REQUESTED");
    const list = await call("GET", "/api/v1/workspaces", { as: u });
    assert.equal(list.status, 200);
    assert.deepEqual(list.body.data.map((w) => w.id), [active, erasingOwned]);
    assert.deepEqual(list.body.data.map((w) => [w.role, w.erasureRequested]), [["MANAGER", false], ["OWNER", true]]);
    assert.equal(list.body.data[0].erasureDueAt, null);
    assert.ok(Date.parse(list.body.data[1].erasureDueAt) > Date.now());
    assert.ok(![left, erasingMember].some((id) => list.body.data.some((w) => w.id === id)));
    assert.equal((await call("GET", "/api/v1/workspaces", { as: undefined })).status, 401);

    // Direct SQL with the restricted app role: own memberships only, active-member workspaces only, nothing without context.
    async function asApp(settings, query) {
      await appRole.query("begin");
      try {
        for (const [name, value] of Object.entries(settings)) {
          await appRole.query("select set_config($1, $2, true)", [name, value]);
        }
        return (await appRole.query(query)).rows;
      } finally {
        await appRole.query("rollback");
      }
    }
    const mine = await asApp({ "app.user_id": u.id }, "select user_id, workspace_id from workspace_memberships");
    assert.ok(mine.length === 4 && mine.every((row) => row.user_id === u.id));
    const visible = await asApp({ "app.user_id": u.id }, "select id from workspaces order by name");
    assert.deepEqual(visible.map((row) => row.id), [active, erasingOwned, erasingMember]);
    assert.deepEqual(await asApp({}, "select id from workspaces"), []);
    assert.deepEqual(await asApp({}, "select id from workspace_memberships"), []);
    assert.deepEqual(await asApp({ "app.user_id": "" }, "select id from idempotency_keys"), []);
    const othersKeys = await asApp({ "app.user_id": u.id }, "select scope_id from idempotency_keys");
    assert.ok(othersKeys.every((row) => row.scope_id === u.id));
    // A forged insert into another workspace is refused by WITH CHECK.
    await assert.rejects(
      asApp({ "app.user_id": u.id }, `insert into workspace_memberships (workspace_id, user_id, role) values ('${left}', '${u.id}', 'OWNER')`),
      /row-level security/,
    );
    // The app role cannot delete workspaces or memberships, or rewrite stored idempotency results.
    await assert.rejects(asApp({ "app.workspace_id": active }, "delete from workspace_memberships"), /permission denied/);
    await assert.rejects(asApp({ "app.user_id": u.id }, "update idempotency_keys set response_status = 200"), /permission denied/);
  });

  // TC-TEN-008 AC-TEN-011, AC-TEN-013, AC-TEN-052 and TC-TEN-003 AC-TEN-012: settings, versions and currency lock.
  await t.test("TC-TEN-008 reads and updates settings with versions, roles and the currency lock", async () => {
    const owner = await user("Settings owner");
    const admin1 = await user("Settings admin");
    const manager = await user("Settings manager");
    const rep = await user("Settings rep");
    const outsider = await user("Outsider");
    const gone = await user("Former rep");
    const id = await seedWorkspace("Settings", [
      { user: owner, role: "OWNER" }, { user: admin1, role: "ADMIN" }, { user: manager, role: "MANAGER" },
      { user: rep, role: "REP" }, { user: gone, role: "REP", status: "DEACTIVATED" },
    ]);
    for (const member of [owner, admin1, manager, rep]) {
      const read = await call("GET", one, { ...at(id), as: member });
      assert.equal(read.status, 200);
      assert.equal(read.body.data.version, 1);
    }
    for (const hidden of [outsider, gone]) {
      assert.equal((await call("GET", one, { ...at(id), as: hidden })).status, 404);
      assert.equal((await call("GET", `${one}/me`, { ...at(id, "/me"), as: hidden })).status, 404);
    }
    assert.equal((await call("GET", one, { ...at(randomUUID()), as: owner })).status, 404);
    assert.equal((await call("GET", one, { ...at("not-a-uuid"), as: owner })).status, 400);
    assert.equal((await call("GET", one, { ...at(id), as: undefined })).status, 401);

    const me = await call("GET", `${one}/me`, { ...at(id, "/me"), as: rep });
    assert.equal(me.status, 200);
    assert.equal(me.body.data.role, "REP");
    assert.ok(me.body.data.permissions.includes("workspace.settings.read"));
    assert.ok(!me.body.data.permissions.includes("workspace.settings.update"));

    // AC-TEN-013: Managers and Reps cannot change settings.
    for (const member of [manager, rep]) {
      const denied = await call("PATCH", one, { ...at(id), as: member, body: { expectedVersion: 1, name: "Taken" } });
      assert.equal(denied.status, 403);
    }
    // AC-TEN-052: region stored, returned and cleared with null.
    const updated = await call("PATCH", one, {
      ...at(id), as: admin1, body: { expectedVersion: 1, name: "Settings GmbH", timezone: "UTC", defaultPhoneRegion: "GB" },
    });
    assert.equal(updated.status, 200);
    assert.deepEqual(
      [updated.body.data.name, updated.body.data.timezone, updated.body.data.defaultPhoneRegion, updated.body.data.version],
      ["Settings GmbH", "UTC", "GB", 2],
    );
    for (const region of ["gb", "UK", "XX", "GBR"]) {
      const res = await call("PATCH", one, { ...at(id), as: owner, body: { expectedVersion: 2, defaultPhoneRegion: region } });
      assert.equal(res.status, 400, region);
    }
    assert.equal((await call("PATCH", one, { ...at(id), as: owner, body: { expectedVersion: 2 } })).status, 400);
    assert.equal(
      (await call("PATCH", one, { ...at(id), as: owner, body: { expectedVersion: 2, status: "ERASURE_REQUESTED" } })).status,
      400,
    );
    const cleared = await call("PATCH", one, { ...at(id), as: owner, body: { expectedVersion: 2, defaultPhoneRegion: null } });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.body.data.defaultPhoneRegion, null);

    // AC-TEN-011: a stale version changes nothing.
    const stale = await call("PATCH", one, { ...at(id), as: owner, body: { expectedVersion: 1, name: "Stale" } });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.error.code, "VERSION_CONFLICT");
    assert.equal(await count("workspaces", "id = $1 and name = 'Settings GmbH' and version = 3", [id]), 1);

    // AC-TEN-012: lockCurrency twice and concurrently sets the lock once; a locked currency cannot change.
    const database = createDatabase(process.env);
    try {
      const lock = () =>
        database.db.transaction(async (tx) => {
          await tx.execute(sql`select set_config('app.workspace_id', ${id}, true)`);
          await lockCurrency(tx, id);
        });
      await Promise.all([lock(), lock()]);
      const first = (await admin.query("select currency_locked_at from workspaces where id = $1", [id])).rows[0].currency_locked_at;
      assert.ok(first instanceof Date);
      await lock();
      const again = (await admin.query("select currency_locked_at from workspaces where id = $1", [id])).rows[0].currency_locked_at;
      assert.equal(again.getTime(), first.getTime());
    } finally {
      await database.close();
    }
    const locked = await call("PATCH", one, { ...at(id), as: owner, body: { expectedVersion: 3, currency: "USD" } });
    assert.equal(locked.status, 409);
    assert.equal(locked.body.error.code, "CURRENCY_LOCKED");
    const same = await call("PATCH", one, { ...at(id), as: owner, body: { expectedVersion: 3, currency: "EUR" } });
    assert.equal(same.status, 200);
    assert.equal(same.body.data.currencyLocked, true);
    assert.equal(
      (await call("PATCH", one, { ...at(id), as: owner, body: { expectedVersion: 4, name: "x" }, headers: { Origin: "https://evil.example" } })).status,
      403,
    );
  });

  // TC-TEN-004 AC-TEN-020, AC-TEN-021 (workspace routes; membership, team and invitation IDs are covered in
  // teams-invitations.test.mjs) and the composite erasure-requester foreign key.
  await t.test("TC-TEN-004 another workspace's ID behaves exactly like a missing one", async () => {
    const alice = await user("Alice");
    const bob = await user("Bob");
    const own = await seedWorkspace("Alice's shop", [{ user: alice, role: "OWNER" }]);
    const foreign = await seedWorkspace("Bob's shop", [{ user: bob, role: "OWNER" }]);
    const missing = randomUUID();
    const strip = ({ status, body }) => ({ status, code: body.error.code, message: body.error.message });
    for (const [method, suffix, body] of [
      ["GET", "", undefined],
      ["GET", "/me", undefined],
      ["PATCH", "", { expectedVersion: 1, name: "Taken over" }],
    ]) {
      const template = suffix ? `${one}${suffix}` : one;
      const seen = await call(method, template, { ...at(foreign, suffix), as: alice, body });
      const absent = await call(method, template, { ...at(missing, suffix), as: alice, body });
      assert.deepEqual(strip(seen), strip(absent), `${method} ${suffix || "/"}`);
      assert.equal(seen.status, 404);
      assert.ok(!JSON.stringify(seen.body).includes("Bob"), "no data from the other workspace");
    }
    assert.equal(await count("workspaces", "id = $1 and name = $2 and version = 1", [foreign, "Bob's shop"]), 1);
    assert.equal((await call("GET", one, { ...at(own), as: alice })).status, 200);

    // A workspace cannot reference a membership of another workspace, even with the migration role.
    const { rows: [bobs] } = await admin.query("select id from workspace_memberships where workspace_id = $1", [foreign]);
    await assert.rejects(
      admin.query(
        `update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(),
           erasure_due_at = now() + interval '30 days', erasure_requested_by = $1 where id = $2`,
        [bobs.id, own],
      ),
      (error) => error.code === "23503" && error.constraint === "workspaces_erasure_requester_fk",
    );
  });
});
