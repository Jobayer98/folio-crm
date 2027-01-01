import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";

const command = fileURLToPath(new URL("../dist/tenancy/demo-visitor-command.js", import.meta.url));
const visitor = "visitor@demo.example.test";
const ws = "/api/v1/workspaces/{workspaceId}";

test("TC-IDN-014 the demo account: one click in, nothing to change", async (t) => {
  const { admin, user, workspace, count, exec, cleanup } = await startStack(t, "folio_demo_visitor_test");
  const sam = await user("Sam Lee");
  const riya = await user("Riya Patel");
  const { id } = await workspace("Fernhill", [
    { user: sam, role: "OWNER" },
    { user: riya, role: "REP" },
  ]);
  const other = await workspace("Private", [{ user: riya, role: "OWNER" }]);

  /** Starts an API with these settings. Trusts the test as a proxy, so that a test can speak for several visitors. */
  const start = async (settings) => {
    Object.assign(process.env, { TRUSTED_PROXIES: "127.0.0.1", ...settings });
    const app = await createApp();
    await app.listen(0, "127.0.0.1");
    cleanup.push(() => app.close());
    return client(await app.getUrl());
  };
  /** Runs the operator command; answers its exit code and what it said. */
  const setUp = (settings = {}) =>
    exec(process.execPath, [command], { env: { ...process.env, DEMO_EMAIL: sam.email, DEMO_VISITOR_EMAIL: visitor, ...settings } }).then(
      ({ stdout }) => ({ code: 0, text: stdout }),
      (error) => ({ code: error.code, text: error.stderr }),
    );
  const cookiesOf = (headers) => headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const enter = async (call, from = "203.0.113.1") => {
    const answer = await call("POST", "/api/v1/auth/demo", { body: {}, headers: { "X-Forwarded-For": from } });
    return { ...answer, cookie: cookiesOf(answer.headers) };
  };

  await t.test("AC-IDN-019 without the setting there is no demo, and the answer says nothing more", async () => {
    const call = await start({ DEMO_VISITOR_EMAIL: "" });
    const answer = await enter(call);
    assert.equal(answer.status, 404);
    assert.equal(answer.headers.getSetCookie().length, 0);
  });

  const call = await start({ DEMO_VISITOR_EMAIL: visitor });

  await t.test("AC-IDN-019 the setting without the account is 404 too", async () => {
    assert.equal((await enter(call)).status, 404);
  });

  await t.test("AC-IDN-023 the command refuses what would open somebody's account or a wrong workspace", async () => {
    const before = await count("select count(*) from users");
    for (const [settings, reason] of [
      [{ DEMO_VISITOR_EMAIL: "" }, /Set DEMO_VISITOR_EMAIL/],
      [{ DEMO_EMAIL: "nobody@example.test" }, /no account/],
      [{ DEMO_EMAIL: "" }, /no account/],
      [{ DEMO_VISITOR_EMAIL: riya.email }, /another account/],
      [{ DEMO_VISITOR_EMAIL: sam.email }, /another account/],
    ]) {
      const { code, text } = await setUp(settings);
      assert.equal(code, 1, reason.source);
      assert.match(text, reason);
    }
    assert.equal(await count("select count(*) from users"), before);
    assert.equal(await count("select count(*) from custom_roles"), 0);
    assert.equal(await count("select count(*) from workspace_memberships where role = 'CUSTOM'"), 0);
  });

  await t.test("AC-IDN-023 it makes one account, role and membership, and repeating it changes nothing", async () => {
    assert.deepEqual(await setUp().then(({ code }) => code), 0);
    assert.deepEqual(await setUp().then(({ code }) => code), 0);
    const { rows } = await admin.query(
      `select m.role, m.status, r.name, u.verified_at is not null as verified from users u
       join workspace_memberships m on m.user_id = u.id join custom_roles r on r.id = m.custom_role_id where u.normalized_email = $1`,
      [visitor],
    );
    assert.deepEqual(rows, [{ role: "CUSTOM", status: "ACTIVE", name: "Demo visitor", verified: true }]);
    assert.equal(await count("select count(*) from audit_logs where action = 'membership.created' and workspace_id = $1", [id]), 1);
    const grants = await admin.query("select permission from custom_role_grants");
    for (const { permission } of grants.rows) assert.match(permission, /\.read$/);
  });

  let me;
  await t.test("AC-IDN-020 one request signs in, for a day, as the marked demo account", async () => {
    me = await enter(call);
    assert.equal(me.status, 200);
    assert.deepEqual({ email: me.body.data.email, demo: me.body.data.demo }, { email: visitor, demo: true });
    const { rows } = await admin.query("select extract(epoch from expires_at - now())::int as left from auth_sessions where user_id = $1", [me.body.data.id]);
    assert.ok(rows[0].left > 86_300 && rows[0].left <= 86_400, `${rows[0].left} seconds`);
    const known = await call("GET", "/api/v1/auth/me", { as: me });
    assert.equal(known.body.data.demo, true);
    assert.equal("demo" in (await call("GET", "/api/v1/auth/me", { as: sam })).body.data, false);
  });

  await t.test("AC-IDN-020 only our own page can start it, and with an empty body", async () => {
    assert.equal((await call("POST", "/api/v1/auth/demo", { body: {}, headers: { Origin: "https://evil.example" } })).status, 403);
    assert.equal((await call("POST", "/api/v1/auth/demo", { body: {}, headers: { "X-CSRF-Token": "x" } })).status, 403);
    assert.equal((await call("POST", "/api/v1/auth/demo", { body: { email: sam.email } })).status, 400);
    assert.equal((await call("POST", "/api/v1/auth/demo", { path: "/api/v1/auth/demo?email=a", body: {} })).status, 400);
  });

  const at = (path) => `/api/v1/workspaces/${id}${path}`;
  await t.test("AC-IDN-021 it reads and searches the demo workspace, and no other", async () => {
    for (const path of ["/companies", "/contacts", "/leads", "/deals", "/memberships", "/teams", "/tickets"]) {
      assert.equal((await call("GET", `${ws}${path}`, { path: at(path), as: me, contract: false })).status, 200, path);
    }
    for (const kind of ["leads", "contacts", "companies", "deals"]) {
      const answer = await call("POST", `${ws}/${kind}/query`, { path: at(`/${kind}/query`), as: me, body: {}, contract: false });
      assert.notEqual(answer.body?.error?.code, "DEMO_READ_ONLY", kind);
      assert.notEqual(answer.status, 403, kind);
    }
    assert.equal((await call("GET", `${ws}/companies`, { path: `/api/v1/workspaces/${other.id}/companies`, as: me, contract: false })).status, 404);
  });

  await t.test("AC-IDN-021 it sees nothing an Owner or Admin keeps", async () => {
    for (const path of ["/audit", "/invitations", "/api-keys"]) {
      const { status } = await call("GET", `${ws}${path}`, { path: at(path), as: me, contract: false });
      assert.equal(status, 403, path);
    }
  });

  await t.test("AC-IDN-022 nobody can put a second step before the shared account", async () => {
    const mfa = "/api/v1/auth/mfa";
    for (const command of ["setup", "confirm", "disable", "recovery-codes"]) {
      const answer = await call("POST", `${mfa}/${command}`, { as: me, body: command === "setup" ? {} : { code: "123456" } });
      assert.deepEqual([answer.status, answer.body.error.code], [403, "DEMO_READ_ONLY"], command);
    }
    assert.equal(await count("select count(*) from user_mfa"), 0);
  });

  await t.test("AC-IDN-022 every documented change is refused, whatever the route", async () => {
    const before = await count("select count(*) from audit_logs");
    const { paths } = JSON.parse(readFileSync(new URL("../../../docs/openapi/generated/openapi.json", import.meta.url), "utf8"));
    const reads = new Set(["leads", "contacts", "companies", "deals"].map((kind) => `${ws}/${kind}/query`).concat(`${ws}/search`, `${ws}/segments/count`));
    // These take no session: signing in, web forms and shared quotes, and joining with a new account. The platform
    // admin's API is another server with sessions of its own.
    const open = (path) => /^(\/api\/v1\/(auth|operator)|\/public)\//.test(path) || path === "/api/v1/invitations/preview" || path === "/api/v1/invitations/join";
    let tried = 0;
    const passed = [];
    for (const [path, operations] of Object.entries(paths)) {
      if (open(path) || reads.has(path)) continue;
      for (const method of ["post", "put", "patch", "delete"]) {
        if (!operations[method]) continue;
        tried += 1;
        const real = path.replace("{workspaceId}", id).replace(/\{[^}]+\}/g, "00000000-0000-4000-8000-000000000001");
        const upload = Boolean(operations[method].requestBody?.content?.["multipart/form-data"]);
        const answer = await call(method.toUpperCase(), path, { path: real, as: me, body: upload ? new FormData() : {}, contract: false });
        if (answer.status !== 403 || answer.body?.error?.code !== "DEMO_READ_ONLY") passed.push(`${method} ${path}: ${answer.status} ${answer.body?.error?.code}`);
      }
    }
    assert.deepEqual(passed, []);
    assert.ok(tried > 150, `${tried} changes tried`);
    assert.equal(await count("select count(*) from audit_logs"), before);
    // The same request from a real account is not stopped by it.
    const real = await call("POST", `${ws}/companies`, { path: at("/companies"), as: riya, body: {}, contract: false });
    assert.notEqual(real.body.error.code, "DEMO_READ_ONLY");
  });

  await t.test("AC-IDN-024 nobody signs in to it by password, locks it or mails it", async () => {
    // Even the right password: it is random, so the test sets a known one.
    const { hashPassword } = await import("../dist/auth/password.js");
    const password = "correct horse battery";
    await admin.query("update users set password_hash = $1 where normalized_email = $2", [await hashPassword(password), visitor]);
    const login = (body, from) => call("POST", "/api/v1/auth/login", { body, headers: { "X-Forwarded-For": from } });
    assert.equal((await login({ email: visitor, password }, "203.0.113.50")).status, 401);
    for (let i = 0; i < 9; i += 1) await login({ email: visitor, password: "wrong password here" }, `203.0.113.${60 + i}`);
    const { rows } = await admin.query("select failed_count, locked_at from users where normalized_email = $1", [visitor]);
    assert.deepEqual(rows, [{ failed_count: 0, locked_at: null }]);
    assert.equal((await enter(call, "203.0.113.70")).status, 200);
    const requests = () => count("select count(*) from user_security_events where kind = 'PASSWORD_RESET_REQUESTED'");
    for (const [email, expected] of [[visitor, 0], [sam.email, 1]]) {
      const answer = await call("POST", "/api/v1/auth/forgot-password", { body: { email }, headers: { "X-Forwarded-For": "203.0.113.71" } });
      assert.equal(answer.status, 202, "the answer does not tell them apart");
      assert.equal(await requests(), expected, email);
    }
  });

  await t.test("AC-IDN-025 visitors have limits of their own, and one leaving signs nobody else out", async () => {
    const from = "203.0.113.80";
    const answers = [];
    for (let i = 0; i < 21; i += 1) answers.push(await enter(call, from));
    assert.deepEqual(answers.map(({ status }) => status), [...Array(20).fill(200), 429]);
    assert.ok(Number(answers[20].headers.get("retry-after")) > 0);
    const neighbour = await enter(call, "203.0.113.81");
    assert.equal(neighbour.status, 200);
    assert.equal((await call("POST", "/api/v1/auth/logout", { as: neighbour, body: {} })).status, 204);
    assert.equal((await call("GET", "/api/v1/auth/me", { as: neighbour })).status, 401);
    assert.equal((await call("GET", "/api/v1/auth/me", { as: me })).status, 200);
  });

  await t.test("AC-IDN-020 refreshing keeps the mark and the day", async () => {
    const guest = await enter(call, "203.0.113.90");
    const last = async () => (await admin.query("select max(expires_at) as at from auth_sessions where user_id = $1", [guest.body.data.id])).rows[0].at;
    const before = await last();
    const next = await call("POST", "/api/v1/auth/refresh", { as: guest, body: {} });
    assert.equal(next.status, 200);
    assert.equal(next.body.data.demo, true);
    assert.deepEqual(await last(), before);
  });

  await t.test("AC-IDN-019 disabling the account closes the demo", async () => {
    await admin.query("update users set disabled_at = now(), disabled_reason = 'For a test.' where normalized_email = $1", [visitor]);
    assert.equal((await enter(call, "203.0.113.91")).status, 404);
    await admin.query("update users set disabled_at = null, disabled_reason = null where normalized_email = $1", [visitor]);
  });
});
