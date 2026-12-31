import "reflect-metadata";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { sql } from "drizzle-orm";
import { DockerComposeEnvironment, Wait } from "testcontainers";
import { createApp } from "../dist/app.js";
import { Database } from "../dist/platform/database.js";
import { freePort } from "./free-port.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const exec = promisify(execFile);
const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");
const digest = (value) => createHash("sha256").update(value).digest("hex");
const fakeHash = "$argon2id$v=19$m=65536,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA";
const rows = (result) => result.rows;

test("Platform pool, unit of work and fail-closed tenant context against PostgreSQL", async (t) => {
  const credentials = {
    PGDATABASE: "folio_platform_test",
    POSTGRES_PASSWORD: randomUUID(),
    MIGRATION_PASSWORD: randomUUID(),
    APP_DB_PASSWORD: randomUUID(), RELAY_DB_PASSWORD: randomUUID(), ERASURE_DB_PASSWORD: randomUUID(),
    REDIS_PASSWORD: randomUUID(),
  };
  const stack = await new DockerComposeEnvironment(root, ["docker-compose.yml", "docker-compose.test.yml"])
    .withEnvironment({ ...credentials, PGPORT: "0", REDIS_PORT: "0" })
    .withDefaultWaitStrategy(Wait.forHealthCheck())
    .up();
  const cleanup = [() => stack.down({ removeVolumes: true })];
  t.after(async () => {
    for (const step of cleanup.reverse()) await step();
  });
  const postgres = stack.getContainer("postgres-1");
  const redis = stack.getContainer("redis-1");
  Object.assign(process.env, credentials, {
    NODE_ENV: "test",
    WEB_ORIGIN: "http://127.0.0.1:3000",
    PGHOST: postgres.getHost(),
    PGPORT: String(postgres.getMappedPort(5432)),
    REDIS_HOST: redis.getHost(),
    REDIS_PORT: String(redis.getMappedPort(6379)),
  });
  await exec(process.execPath, ["packages/database/dist/migrate.js"], { cwd: root });
  const connect = async (user, password) => {
    const client = new pg.Client({
      host: process.env.PGHOST, port: Number(process.env.PGPORT), database: credentials.PGDATABASE, user, password,
    });
    await client.connect();
    return client;
  };
  const admin = await connect("folio_migrator", credentials.MIGRATION_PASSWORD);
  cleanup.push(() => admin.end());

  async function user(name) {
    const id = randomUUID();
    await admin.query(
      "insert into users (id, normalized_email, name, password_hash, verified_at) values ($1, $2, $3, $4, now())",
      [id, `${id}@example.test`, name, fakeHash],
    );
    return id;
  }
  async function workspace(name, ownerId) {
    const { rows: [row] } = await admin.query(
      "insert into workspaces (name, currency, timezone, created_by_user_id) values ($1, 'EUR', 'UTC', $2) returning id",
      [name, ownerId],
    );
    const { rows: [membership] } = await admin.query(
      "insert into workspace_memberships (workspace_id, user_id, role) values ($1, $2, 'OWNER') returning id",
      [row.id, ownerId],
    );
    return { id: row.id, membershipId: membership.id };
  }
  const ana = await user("Ana");
  const ben = await user("Ben");
  const a = await workspace("Alpha", ana);
  const b = await workspace("Bravo", ben);
  await admin.query(
    `insert into idempotency_keys (workspace_id, scope_kind, scope_id, operation, key, fingerprint, response_status, response_body)
     values ($1, 'MEMBERSHIP', $2, 'fixture', 'a', repeat('0', 64), 200, '{}'), ($3, 'MEMBERSHIP', $4, 'fixture', 'b', repeat('0', 64), 200, '{}')`,
    [a.id, a.membershipId, b.id, b.membershipId],
  );
  const count = async (query, params = []) => Number((await admin.query(query, params)).rows[0].count);

  // TC-PLT-001 AC-PLT-002 and TC-TEN-004 AC-TEN-023: a pooled connection never keeps another transaction's context.
  await t.test("TC-PLT-001 TC-TEN-004 context is transaction-local on a reused pooled connection", async () => {
    process.env.DB_POOL_MAX = "1";
    const database = new Database();
    try {
      const first = await database.run({ workspaceId: a.id }, async (tx) => ({
        pid: rows(await tx.execute(sql`select pg_backend_pid() as pid`))[0].pid,
        visible: rows(await tx.execute(sql`select id from workspaces`)).map((r) => r.id),
      }));
      assert.deepEqual(first.visible, [a.id]);
      const second = await database.run({}, async (tx) => ({
        pid: rows(await tx.execute(sql`select pg_backend_pid() as pid`))[0].pid,
        visible: rows(await tx.execute(sql`select id from workspaces`)),
        setting: rows(await tx.execute(sql`select current_setting('app.workspace_id', true) as value`))[0].value,
      }));
      assert.equal(second.pid, first.pid, "the same pooled connection was reused");
      assert.deepEqual(second.visible, []);
      assert.ok(!second.setting, "no workspace setting survives the transaction");
      assert.deepEqual(rows(await database.db.execute(sql`select id from workspace_memberships`)), []);
    } finally {
      await database.onApplicationShutdown();
      delete process.env.DB_POOL_MAX;
    }
  });

  // TC-PLT-001 AC-PLT-004: participants share one transaction; any failure rolls back every write and skips afterCommit.
  await t.test("TC-PLT-001 nested participants join one transaction and roll back together", async () => {
    const database = new Database();
    const carol = await user("Carol");
    const dave = await user("Dave");
    try {
      let called = false;
      await assert.rejects(
        database.run({ workspaceId: a.id }, async (tx) => {
          const outer = rows(await tx.execute(sql`select txid_current() as id`))[0].id;
          await tx.execute(sql`insert into workspace_memberships (workspace_id, user_id, role) values (${a.id}, ${carol}, 'REP')`);
          await database.run({ workspaceId: a.id }, async (inner) => {
            assert.equal(rows(await inner.execute(sql`select txid_current() as id`))[0].id, outer, "joined the outer transaction");
            await inner.execute(sql`insert into workspace_memberships (workspace_id, user_id, role) values (${a.id}, ${dave}, 'REP')`);
            database.afterCommit(() => {
              called = true;
            });
          });
          throw new Error("participant failure after both writes");
        }),
        (error) => error.getStatus?.() === 503,
      );
      assert.equal(called, false, "afterCommit does not run after a rollback");
      assert.equal(await count("select count(*) from workspace_memberships where user_id = any($1)", [[carol, dave]]), 0);

      // A nested unit may not change the context, and afterCommit needs a unit.
      await assert.rejects(
        database.run({ workspaceId: a.id }, () => database.run({ workspaceId: b.id }, async () => {})),
        (error) => error.getStatus?.() === 503,
      );
      assert.throws(() => database.afterCommit(() => {}), /unit of work/);

      // On success, afterCommit runs once the writes are visible to other connections.
      let seen = -1;
      await database.run({ workspaceId: a.id }, async (tx) => {
        await tx.execute(sql`insert into workspace_memberships (workspace_id, user_id, role) values (${a.id}, ${carol}, 'REP')`);
        database.afterCommit(async () => {
          seen = await count("select count(*) from workspace_memberships where user_id = $1", [carol]);
        });
      });
      assert.equal(seen, 1);
    } finally {
      await database.onApplicationShutdown();
    }
  });

  // TC-PLT-001: retry-safe units retry serialization failures and deadlocks at most 3 attempts; others do not.
  await t.test("TC-PLT-001 retries only retry-safe work on serialization failures", async () => {
    const database = new Database();
    const failure = () => Object.assign(new Error("could not serialize access"), { code: "40001" });
    try {
      let attempts = 0;
      const result = await database.run(
        {},
        async () => {
          attempts += 1;
          if (attempts === 1) throw failure();
          return "done";
        },
        { retrySafe: true },
      );
      assert.deepEqual([result, attempts], ["done", 2]);
      attempts = 0;
      await assert.rejects(database.run({}, async () => { attempts += 1; throw failure(); }, { retrySafe: true }));
      assert.equal(attempts, 3);
      attempts = 0;
      await assert.rejects(database.run({}, async () => { attempts += 1; throw failure(); }));
      assert.equal(attempts, 1);
    } finally {
      await database.onApplicationShutdown();
    }
  });

  // TC-PLT-002 AC-PLT-003 and TC-TEN-004 AC-TEN-022: without context the app role sees and inserts nothing in any
  // tenant table; with A's context it never sees B's rows.
  await t.test("TC-PLT-002 TC-TEN-004 every tenant table fails closed without context", async () => {
    const app = await connect("folio_app", credentials.APP_DB_PASSWORD);
    try {
      const inserts = {
        workspaces: [`insert into workspaces (id, name, currency, timezone, created_by_user_id) values ($1, 'Forged', 'EUR', 'UTC', $2)`, [randomUUID(), ana]],
        workspace_memberships: [`insert into workspace_memberships (workspace_id, user_id, role) values ($1, $2, 'OWNER')`, [b.id, ana]],
        idempotency_keys: [
          `insert into idempotency_keys (workspace_id, scope_kind, scope_id, operation, key, fingerprint, response_status, response_body)
           values ($1, 'MEMBERSHIP', $2, 'forged', 'x', repeat('0', 64), 200, '{}')`,
          [b.id, b.membershipId],
        ],
      };
      for (const [table, [insert, params]] of Object.entries(inserts)) {
        assert.ok((await count(`select count(*) from ${table}`)) >= 2, `${table} has fixture rows`);
        for (const settings of [{}, { "app.workspace_id": "" }]) {
          await app.query("begin");
          try {
            for (const [name, value] of Object.entries(settings)) await app.query("select set_config($1, $2, true)", [name, value]);
            assert.deepEqual((await app.query(`select * from ${table}`)).rows, [], `${table} without context`);
            await assert.rejects(app.query(insert, params), /row-level security/, `${table} insert without context`);
          } finally {
            await app.query("rollback");
          }
        }
        await app.query("begin");
        try {
          await app.query("select set_config('app.workspace_id', $1, true)", [a.id]);
          const column = table === "workspaces" ? "id" : "workspace_id";
          const seen = (await app.query(`select ${column} as workspace from ${table}`)).rows.map((r) => r.workspace);
          assert.ok(seen.length > 0 && seen.every((id) => id === a.id), `${table} with A's context`);
          await assert.rejects(app.query(insert, params), /row-level security/, `${table} insert into B with A's context`);
        } finally {
          await app.query("rollback");
        }
      }
    } finally {
      await app.end();
    }
  });

  // TC-PLT-001 AC-PLT-001: every module serves requests from one pool bounded by DB_POOL_MAX.
  await t.test("TC-PLT-001 all API modules share one pool bounded by DB_POOL_MAX", async () => {
    process.env.DB_POOL_MAX = "3";
    const access = randomBytes(32).toString("base64url");
    await admin.query(
      `insert into auth_sessions (user_id, family_id, access_hash, refresh_hash, expires_at)
       values ($1, $2, $3, $4, now() + interval '30 days')`,
      [ana, randomUUID(), digest(access), digest(randomBytes(32).toString("base64url"))],
    );
    const app = await createApp();
    await app.listen(await freePort(), "127.0.0.1");
    const base = await app.getUrl();
    try {
      const headers = { Cookie: `folio_access=${access}` };
      const paths = ["/api/v1/health/ready", "/api/v1/auth/me", "/api/v1/workspaces", `/api/v1/workspaces/${a.id}`, `/api/v1/workspaces/${a.id}/me`];
      let peak = 0;
      let sampling = true;
      const sampler = (async () => {
        while (sampling) {
          peak = Math.max(peak, await count("select count(*) from pg_stat_activity where usename = 'folio_app'"));
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
      })();
      const responses = await Promise.all(
        Array.from({ length: 60 }, (_, i) => fetch(`${base}${paths[i % paths.length]}`, { headers })),
      );
      sampling = false;
      await sampler;
      assert.deepEqual([...new Set(responses.map((r) => r.status))], [200]);
      assert.ok(peak >= 1 && peak <= 3, `peak app connections ${peak}`);
    } finally {
      await app.close();
      delete process.env.DB_POOL_MAX;
    }
  });
});
