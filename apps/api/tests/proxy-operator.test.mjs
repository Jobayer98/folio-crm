import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const run = promisify(execFile);
const operator = fileURLToPath(new URL("../dist/auth/operator-command.js", import.meta.url));
const login = "/api/v1/auth/login";

// The smoke-account operator command (D48) and D23 trusted proxies (fixes review SEC-01, Identity I-3),
// against PostgreSQL and Redis.
test("Operator smoke account and trusted-proxy client addresses", async (t) => {
  const { admin, redisCommand, cleanup } = await startStack(t, "folio_proxy_operator_test");
  const email = `smoke.${randomUUID().slice(0, 8)}@example.test`;
  const password = `smoke-${randomUUID()}`;
  const command = (env, args = ["create-smoke-account"]) =>
    run(process.execPath, [operator, ...args], { env: { ...process.env, ...env } }).then(
      (result) => ({ code: 0, ...result }),
      (error) => ({ code: error.code, stdout: error.stdout, stderr: error.stderr }),
    );

  await t.test("D48 the operator command creates one verified account and never changes an existing one", async () => {
    const created = await command({ SMOKE_EMAIL: `  ${email.toUpperCase()} `, SMOKE_PASSWORD: password, SMOKE_NAME: "Smoke Test" });
    assert.equal(created.code, 0, created.stderr);
    assert.match(created.stdout, /created and verified/);
    const { rows: [row] } = await admin.query("select name, password_hash, verified_at from users where normalized_email = $1", [email]);
    assert.equal(row.name, "Smoke Test");
    assert.ok(row.verified_at);
    assert.match(row.password_hash, /^\$argon2id\$/);
    // Run again with another password: nothing changes.
    const again = await command({ SMOKE_EMAIL: email, SMOKE_PASSWORD: `other-${randomUUID()}` });
    assert.equal(again.code, 0);
    assert.match(again.stdout, /already exists; nothing was changed/);
    const { rows: [after] } = await admin.query("select password_hash from users where normalized_email = $1", [email]);
    assert.equal(after.password_hash, row.password_hash);
    // Invalid input names the field, never the value; unknown commands are refused.
    const bad = await command({ SMOKE_EMAIL: "not-an-email", SMOKE_PASSWORD: "short" });
    assert.equal(bad.code, 1);
    assert.match(bad.stderr, /Invalid email, password\./);
    assert.ok(!bad.stderr.includes("short") && !bad.stderr.includes("not-an-email"));
    assert.equal((await command({}, ["drop-everything"])).code, 2);
    for (const output of [created, again]) assert.ok(!`${output.stdout}${output.stderr}`.includes(password));
    assert.equal(Number((await admin.query("select count(*) from users")).rows[0].count), 1);
  });

  await t.test("the demo-account command reads only DEMO_ values and leaves existing accounts alone", async () => {
    const demoEmail = `demo.${randomUUID().slice(0, 8)}@example.test`;
    const demoPassword = `demo-${randomUUID()}`;
    const demo = (env) => command(env, ["create-demo-account"]);
    // SMOKE_ values are ignored: without DEMO_EMAIL and DEMO_PASSWORD the input is invalid.
    const missing = await demo({ SMOKE_EMAIL: `x.${demoEmail}`, SMOKE_PASSWORD: demoPassword });
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /Invalid email, password\./);
    const created = await demo({ DEMO_EMAIL: demoEmail, DEMO_PASSWORD: demoPassword, DEMO_NAME: "" });
    assert.equal(created.code, 0, created.stderr);
    assert.match(created.stdout, /^Demo account created and verified\./);
    const { rows: [row] } = await admin.query("select name, verified_at from users where normalized_email = $1", [demoEmail]);
    assert.equal(row.name, "Demo Owner", "an empty name falls back to the default");
    assert.ok(row.verified_at);
    const again = await demo({ DEMO_EMAIL: demoEmail, DEMO_PASSWORD: `other-${randomUUID()}` });
    assert.equal(again.code, 0);
    assert.match(again.stdout, /already exists; nothing was changed/);
    for (const output of [created, again]) assert.ok(!`${output.stdout}${output.stderr}`.includes(demoPassword));
    await admin.query("delete from users where normalized_email = $1", [demoEmail]);
  });

  // The created account signs in through the API, as the staging smoke test does.
  const start = async (trusted) => {
    process.env.TRUSTED_PROXIES = trusted;
    const app = await createApp();
    await app.listen(await freePort(), "127.0.0.1");
    cleanup.push(() => app.close());
    return client(await app.getUrl());
  };
  const attempt = (call, forwardedFor, body = { email, password: "wrong-password-123" }) =>
    call("POST", login, { body, headers: forwardedFor ? { "X-Forwarded-For": forwardedFor } : {} });
  const keys = async () => (await redisCommand("--scan", "--pattern", "auth:public:login:*")).stdout.split(/\s+/).filter(Boolean);

  await t.test("D23 behind a trusted proxy, limits key on the forwarded client and ignore spoofed hops", async () => {
    const call = await start("127.0.0.1");
    const ok = await attempt(call, "203.0.113.9", { email, password });
    assert.equal(ok.status, 200, "the operator-created account signs in");
    await redisCommand("SET", "auth:public:login:203.0.113.5", "10", "EX", "900");
    assert.equal((await attempt(call, "203.0.113.5")).status, 429, "the forwarded client is at its limit");
    assert.equal((await attempt(call, "203.0.113.6")).status, 401, "another client is not");
    // A client cannot escape its limit by prepending a forged hop: the proxy appends the real address last.
    assert.equal((await attempt(call, "198.51.100.7, 203.0.113.5")).status, 429);
    assert.ok(!(await keys()).includes("auth:public:login:198.51.100.7"), "the forged hop is never used as a key");
  });

  await t.test("D23 without a trusted proxy, forwarding headers are ignored", async () => {
    await redisCommand("DEL", ...(await keys()));
    const call = await start("");
    assert.equal((await attempt(call, "203.0.113.5")).status, 401);
    const used = await keys();
    assert.equal(used.length, 1);
    assert.match(used[0], /^auth:public:login:(::ffff:)?127\.0\.0\.1$/, "the socket peer, not the header");
  });
  delete process.env.TRUSTED_PROXIES;
});
