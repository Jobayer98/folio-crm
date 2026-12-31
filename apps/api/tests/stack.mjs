import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import responseValidation from "openapi-response-validator";
import { DockerComposeEnvironment, Wait } from "testcontainers";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const exec = promisify(execFile);
const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");
const bundle = JSON.parse(readFileSync(new URL("../../../docs/openapi/generated/openapi.json", import.meta.url), "utf8"));
export const origin = "http://127.0.0.1:3000";
const digest = (value) => createHash("sha256").update(value).digest("hex");
const fakeHash = "$argon2id$v=19$m=65536,t=2,p=1$c2FsdHNhbHRzYWx0$aGFzaGhhc2hoYXNoaGFzaA";

function resolve(node, document) {
  if (Array.isArray(node)) return node.map((entry) => resolve(entry, document));
  if (!node || typeof node !== "object") return node;
  if (node.$ref) return resolve(node.$ref.slice(2).split("/").reduce((value, key) => value[key], document), document);
  return Object.fromEntries(Object.entries(node).map(([key, value]) => [key, resolve(value, document)]));
}
const validators = new Map();
/** Validates a response against the bundled contract, or another one, for its documented operation and status. */
export function validateResponse(method, template, status, body, document = bundle) {
  const id = `${method} ${template}`;
  if (!validators.has(id)) {
    const op = resolve(document.paths[template][method.toLowerCase()], document);
    validators.set(id, { op, validator: new responseValidation.default(op) });
  }
  const { op, validator } = validators.get(id);
  assert.ok(op.responses[status], `${id} documents status ${status}`);
  assert.equal(validator.validateResponse(status, body), undefined, `${id} ${status} matches the contract`);
}

/**
 * A disposable PostgreSQL and Redis stack, migrated, with fixture helpers that use the migration role (which owns
 * the tables and so bypasses RLS). With `{ mail: true }` it also starts Mailpit and returns a `mail` helper; with
 * `{ scanner: true }` it starts ClamAV, which takes half a minute, and sets its address.
 * Register teardown with the returned `cleanup` list; it runs last-in, first-out.
 */
export async function startStack(t, database, { mail: withMail = false, scanner = false, migrate = true } = {}) {
  const credentials = {
    PGDATABASE: database,
    POSTGRES_PASSWORD: randomUUID(),
    MIGRATION_PASSWORD: randomUUID(),
    APP_DB_PASSWORD: randomUUID(), RELAY_DB_PASSWORD: randomUUID(), ERASURE_DB_PASSWORD: randomUUID(), OPERATOR_DB_PASSWORD: randomUUID(),
    REDIS_PASSWORD: randomUUID(),
  };
  let environment = new DockerComposeEnvironment(root, ["docker-compose.yml", "docker-compose.test.yml"])
    .withEnvironment({ ...credentials, PGPORT: "0", REDIS_PORT: "0", MAILPIT_PORT: "0", CLAMAV_PORT: "0" })
    .withDefaultWaitStrategy(Wait.forHealthCheck());
  if (withMail) {
    environment = environment.withProfiles("mail").withWaitStrategy("mailpit-1", Wait.forHttp("/readyz", 8025));
  }
  if (scanner) environment = environment.withProfiles("files").withStartupTimeout(240_000);
  const stack = await environment.up();
  const cleanup = [() => stack.down({ removeVolumes: true })];
  t.after(async () => {
    // Every step runs, and one that never ends is named: otherwise the file would hang without a word.
    const stuck = [];
    for (const step of cleanup.reverse()) {
      let timer;
      const limit = new Promise((resolve) => {
        timer = setTimeout(() => resolve("stuck"), 60_000);
      });
      const outcome = await Promise.race([Promise.resolve().then(step).catch((error) => error), limit]);
      clearTimeout(timer);
      if (outcome === "stuck") stuck.push(`never ended: ${step}`);
      else if (outcome instanceof Error) stuck.push(`${step}: ${outcome.message}`);
    }
    if (stuck.length) throw new Error(`Cleanup failed. ${stuck.join("; ")}`);
  });
  const postgres = stack.getContainer("postgres-1");
  const redis = stack.getContainer("redis-1");
  Object.assign(process.env, credentials, {
    NODE_ENV: "test",
    WEB_ORIGIN: origin,
    // Suites act much faster than a person; the limit has tests of its own with the real default.
    API_RATE_LIMIT_PER_MINUTE: "100000",
    PGHOST: postgres.getHost(),
    PGPORT: String(postgres.getMappedPort(5432)),
    REDIS_HOST: redis.getHost(),
    REDIS_PORT: String(redis.getMappedPort(6379)),
  });
  if (scanner) {
    const clamav = stack.getContainer("clamav-1");
    Object.assign(process.env, { CLAMAV_HOST: clamav.getHost(), CLAMAV_PORT: String(clamav.getMappedPort(3310)) });
  }
  const mailpit = withMail ? stack.getContainer("mailpit-1") : undefined;
  if (mailpit) process.env.MAILPIT_PORT = String(mailpit.getMappedPort(8025));
  // `migrate: false` leaves the database empty, for a test that applies migrations itself.
  if (migrate) await exec(process.execPath, ["packages/database/dist/migrate.js"], { cwd: root });
  const connect = async (user, password) => {
    const client = new pg.Client({
      host: process.env.PGHOST, port: Number(process.env.PGPORT), database, user, password,
    });
    // A test may cut connections on purpose; a query on a lost one still fails.
    client.on("error", () => {});
    await client.connect();
    cleanup.push(() => client.end());
    return client;
  };
  const admin = await connect("folio_migrator", credentials.MIGRATION_PASSWORD);
  const appRole = await connect("folio_app", credentials.APP_DB_PASSWORD);

  async function user(name, email) {
    const id = randomUUID();
    const address = email ?? `${name.toLowerCase().replaceAll(" ", ".")}.${id.slice(0, 8)}@example.test`;
    await admin.query(
      "insert into users (id, normalized_email, name, password_hash, verified_at) values ($1, $2, $3, $4, now())",
      [id, address, name, fakeHash],
    );
    const access = randomBytes(32).toString("base64url");
    await admin.query(
      `insert into auth_sessions (user_id, family_id, access_hash, refresh_hash, expires_at)
       values ($1, $2, $3, $4, now() + interval '30 days')`,
      [id, randomUUID(), digest(access), digest(randomBytes(32).toString("base64url"))],
    );
    return { id, name, email: address, cookie: `folio_access=${access}` };
  }
  /** Seeds a workspace; returns its ID and each member's membership ID, in order. */
  async function workspace(name, members) {
    const { rows: [row] } = await admin.query(
      "insert into workspaces (name, currency, timezone, created_by_user_id) values ($1, 'EUR', 'UTC', $2) returning id",
      [name, members[0].user.id],
    );
    const ids = [];
    for (const member of members) {
      const { rows: [m] } = await admin.query(
        `insert into workspace_memberships (workspace_id, user_id, role, status, deactivated_at)
         values ($1, $2, $3, $4::text, case when $4::text = 'DEACTIVATED' then now() end) returning id`,
        [row.id, member.user.id, member.role, member.status ?? "ACTIVE"],
      );
      ids.push(m.id);
    }
    return { id: row.id, memberships: ids };
  }
  const count = async (query, params = []) => Number((await admin.query(query, params)).rows[0].count);
  /** Runs a Redis command in the container, for example to put a rate-limit window at its maximum. */
  const redisCommand = (...args) =>
    exec("docker", ["exec", redis.getId(), "redis-cli", "--no-auth-warning", "-a", credentials.REDIS_PASSWORD, ...args]);
  return {
    admin,
    /** A second migrator connection, for a test that holds a transaction open on one while it watches from the other. */
    adminSession: () => connect("folio_migrator", credentials.MIGRATION_PASSWORD),
    appRole,
    user,
    workspace,
    count,
    redisCommand,
    mail: mailpit ? mailbox(`http://127.0.0.1:${process.env.MAILPIT_PORT}`) : undefined,
    redisContainer: redis,
    postgresContainer: postgres,
    mailContainer: mailpit,
    cleanup,
    exec,
  };
}

/** Mailpit inbox helpers. `messages(to)` lists messages for one address, newest first, with their text. */
function mailbox(catcher) {
  async function messages(to) {
    const list = await (await fetch(`${catcher}/api/v1/messages?limit=500`)).json();
    const mine = list.messages.filter((m) => m.To.some((r) => r.Address.toLowerCase() === to.toLowerCase()));
    return Promise.all(mine.map(async (m) => ({ ...m, ...(await (await fetch(`${catcher}/api/v1/message/${m.ID}`)).json()) })));
  }
  return {
    messages,
    /** The invitation secret from the newest message to `to`, waiting briefly for delivery. */
    async latestToken(to, { after = 0 } = {}) {
      for (let attempt = 0; attempt < 50; attempt += 1) {
        const found = await messages(to);
        if (found.length > after) {
          const match = /\/invitations\/accept#token=([A-Za-z0-9_-]{43})/.exec(found[0].Text);
          assert.ok(match, "the email carries an acceptance link");
          return match[1];
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`No invitation email reached ${to}.`);
    },
  };
}

/** HTTP helper with CSRF proof for unsafe methods and contract validation of every response. */
export async function client(base) {
  const csrf = await fetch(`${base}/api/v1/auth/csrf`);
  const token = (await csrf.json()).data.token;
  const cookie = csrf.headers.get("set-cookie").split(";")[0];
  return async function call(method, template, { path = template, as, body, headers = {}, contract = true } = {}) {
    const requestHeaders = { Cookie: [cookie, as?.cookie].filter(Boolean).join("; ") };
    // A FormData body (an upload) gets its multipart Content-Type, with the boundary, from fetch.
    const form = body instanceof FormData;
    if (method !== "GET") {
      Object.assign(requestHeaders, { ...(form ? {} : { "Content-Type": "application/json" }), Origin: origin, "X-CSRF-Token": token });
    }
    Object.assign(requestHeaders, headers);
    const res = await fetch(`${base}${path}`, {
      method,
      headers: requestHeaders,
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
    });
    const json = await res.json().catch(() => null);
    if (contract) validateResponse(method, template, res.status, json);
    return { status: res.status, body: json, headers: res.headers };
  };
}

/** Closes a workspace as the platform's console does, and opens it again, for suites that have no console. */
export const suspend = (admin, id) =>
  admin.query("update workspaces set suspended_at = now(), suspension_category = 'OTHER', suspension_note = 'For a test.', suspended_by = gen_random_uuid() where id = $1", [id]);
export const reactivate = (admin, id) =>
  admin.query("update workspaces set suspended_at = null, suspension_category = null, suspension_note = null, suspended_by = null, reactivated_at = now() where id = $1", [id]);
