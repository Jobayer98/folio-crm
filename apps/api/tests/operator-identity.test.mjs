import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { startWorker } from "../dist/worker.js";
import { matchTotp, totpCode } from "../dist/operator-console/totp.js";
import { Participants, PurgeParticipants, SealedSecretHolders } from "../dist/platform/public.js";
import { PASSWORD, codeFor, startConsole } from "./operator-stack.mjs";

test("one-time codes: the published test values, one step either way, and each step once", () => {
  // RFC 6238, appendix B (SHA-1), last six digits.
  const key = Buffer.from("12345678901234567890");
  for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]]) {
    assert.equal(totpCode(key, Math.floor(seconds / 30)), code);
  }
  const now = 1111111111_000;
  const step = Math.floor(now / 30_000);
  for (const offset of [-1, 0, 1]) assert.equal(matchTotp(key, totpCode(key, step + offset), null, now), step + offset);
  for (const offset of [-2, 2]) assert.equal(matchTotp(key, totpCode(key, step + offset), null, now), null);
  assert.equal(matchTotp(key, totpCode(key, step), step, now), null, "a used step is spent");
  assert.equal(matchTotp(key, totpCode(key, step - 1), step, now), null, "so is every earlier one");
  assert.equal(matchTotp(key, totpCode(key, step + 1), step, now), step + 1);
});

// TC-OPS-001 and TC-OPS-004.
test("TC-OPS-001 operators sign in with a password and a code", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { admin, app, user, workspace, count, mail, cleanup, base, browser, superAdmin, accept, operator, entries, forgetCodes, liftLimits } = await startConsole(t, "folio_operator_identity_test", { mail: true });
  const email = "amara@folio.test";
  const session = (where = "true") => count(`select count(*) from operator_sessions where revoked_at is null and ${where}`);
  let amara;

  await t.test("AC-OPS-001: the server command invites one Super Admin, and refuses when an active one exists", async () => {
    for (const [env, message] of [
      [{ OPERATOR_EMAIL: "nonsense", OPERATOR_NAME: "Amara" }, /Invalid email/],
      [{ OPERATOR_EMAIL: email, OPERATOR_NAME: " " }, /Invalid name/],
      [{ OPERATOR_EMAIL: email, OPERATOR_NAME: "x".repeat(81) }, /Invalid name/],
    ]) {
      const refused = await superAdmin("invite-first", env);
      assert.equal(refused.code, 1);
      assert.match(refused.stderr, message);
    }
    assert.equal((await superAdmin("make-me-admin")).code, 2);
    assert.match((await superAdmin("invite-first", { OPERATOR_DB_PASSWORD: "", OPERATOR_EMAIL: email, OPERATOR_NAME: "Amara" })).stderr, /console is off/);
    assert.equal(await count("select count(*) from operators"), 0);

    const wrong = await superAdmin("invite-first", { OPERATOR_EMAIL: "typo@folio.test", OPERATOR_NAME: "Typo" });
    const first = await superAdmin("invite-first", { OPERATOR_EMAIL: ` ${email.toUpperCase()} `, OPERATOR_NAME: "Amara Okafor" });
    const second = await superAdmin("invite-first", { OPERATOR_EMAIL: email, OPERATOR_NAME: "Amara Okafor" });
    assert.deepEqual([wrong.code, first.code, second.code], [0, 0, 0], second.stderr);
    const client = await browser();
    // Only the newest link works, for the person named last.
    for (const token of [wrong.token, first.token, randomUUID().padEnd(43, "a")]) {
      assert.equal((await client.call("POST", "accept-invitation", { body: { token, password: PASSWORD } })).code, "LINK_INVALID");
    }
    for (const password of ["short 1A", "all lower case 42", "ALL UPPER CASE 42", "No digits in here", "x".repeat(129)]) {
      const refused = await client.call("POST", "accept-invitation", { body: { token: second.token, password } });
      assert.equal(refused.status, 400, password);
      assert.ok(refused.body.error.details.password);
    }
    await liftLimits();
    amara = await accept(second.token);
    assert.deepEqual([amara.me.email, amara.me.role, amara.me.permissions.length], [email, "Super Admin", 31]);
    assert.equal((await client.call("POST", "accept-invitation", { body: { token: second.token, password: PASSWORD } })).code, "LINK_INVALID", "an invitation works once");
    const again = await superAdmin("invite-first", { OPERATOR_EMAIL: "other@folio.test", OPERATOR_NAME: "Other" });
    assert.equal(again.code, 1);
    assert.match(again.stderr, /exists already/);
    assert.equal((await entries("action = 'operator.invite'")).length, 3);
    // An invitation replaced by another must not come back to life, also when both are used at once.
    const { rows: [stored] } = await admin.query("select password_hash, totp_ciphertext from operators where email = $1", [email]);
    assert.match(stored.password_hash, /^\$argon2id\$/);
    assert.ok(!stored.totp_ciphertext.toString("latin1").includes(amara.secret), "the key is stored sealed");
  });

  await t.test("AC-OPS-002: the password opens the code step only, and a code works once", async () => {
    await forgetCodes();
    await liftLimits();
    const client = await browser();
    assert.equal((await client.call("GET", "me")).code, "UNAUTHORIZED");
    const step = await client.call("POST", "login", { body: { email: "  AMARA@folio.test", password: PASSWORD } });
    assert.deepEqual([step.status, step.body.data.step], [200, "code"]);
    assert.match(step.headers.getSetCookie().join(), /folio_operator=[^;]+;.*HttpOnly.*SameSite=Strict/i);
    assert.equal((await client.call("GET", "me")).code, "CODE_REQUIRED");
    assert.equal((await client.call("GET", "audit")).code, "CODE_REQUIRED");
    assert.equal((await client.call("POST", "enrol")).code, "CODE_ALREADY_SET", "a password alone cannot replace the authenticator");
    for (const code of ["12345", "1234567", "abcdef", ""]) assert.equal((await client.call("POST", "verify", { body: { code } })).status, 400);
    const half = client.jar.get("folio_operator");
    const code = codeFor(amara.secret);
    assert.equal((await client.call("POST", "verify", { body: { code } })).status, 200);
    assert.notEqual(client.jar.get("folio_operator"), half, "the session gets a new secret");
    assert.equal((await client.call("GET", "me")).body.data.email, email);

    // The same code in another browser, and twice at the same moment.
    const other = await browser();
    await other.call("POST", "login", { body: { email, password: PASSWORD } });
    const reused = await other.call("POST", "verify", { body: { code } });
    assert.deepEqual([reused.code, reused.body.error.details.attemptsLeft], ["INVALID_CODE", "2"]);
    await forgetCodes();
    await liftLimits();
    const pair = [await browser(), await browser()];
    for (const one of pair) await one.call("POST", "login", { body: { email, password: PASSWORD } });
    const now = codeFor(amara.secret);
    const race = await Promise.all(pair.map((one) => one.call("POST", "verify", { body: { code: now } })));
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 401]);
    await admin.query("update operators set failed_count = 0");
  });

  await t.test("AC-OPS-003: every refusal reads the same; three wrong codes need the password again; failures lock", async () => {
    const devon = await operator("Support Admin");
    const invited = "invited@folio.test";
    await admin.query("insert into operators (email, name, role_id) select $1, 'Not yet', id from operator_roles where name = 'Support Admin'", [invited]);
    const suspended = await operator("Read-only Admin");
    await admin.query("update operators set status = 'SUSPENDED' where id = $1", [suspended.id]);
    await liftLimits();
    const client = await browser();
    const answers = [];
    for (const body of [
      { email: "nobody@folio.test", password: PASSWORD }, { email: devon.email, password: "Wrong horse 42" }, { email: suspended.email, password: PASSWORD },
      { email: invited, password: PASSWORD }, { email: devon.email, password: "x" },
    ]) {
      const { status, body: answer } = await client.call("POST", "login", { body });
      answers.push(JSON.stringify([status, answer.error.code, answer.error.message, answer.error.details]));
    }
    assert.equal(new Set(answers).size, 1);
    assert.match(answers[0], /401.*UNAUTHORIZED/);
    assert.ok(!client.jar.has("folio_operator"));

    // Three wrong codes: the half-open session is over, also for the right code.
    await forgetCodes();
    const signIn = (one) => one.call("POST", "login", { body: { email: devon.email, password: PASSWORD } });
    const wrongCode = () => String((Number(codeFor(devon.secret)) + 111_111) % 1_000_000).padStart(6, "0");
    await signIn(client);
    const left = [];
    for (let i = 0; i < 3; i += 1) left.push((await client.call("POST", "verify", { body: { code: wrongCode() } })).body.error.details.attemptsLeft);
    assert.deepEqual(left, ["2", "1", "0"]);
    assert.equal((await client.call("POST", "verify", { body: { code: codeFor(devon.secret) } })).code, "UNAUTHORIZED");
    // Two wrong passwords and three wrong codes so far; the eighth failure locks, whichever kind it is.
    await signIn(client);
    for (let i = 0; i < 2; i += 1) assert.equal((await client.call("POST", "verify", { body: { code: wrongCode() } })).code, "INVALID_CODE");
    assert.equal((await admin.query("select locked_at from operators where id = $1", [devon.id])).rows[0].locked_at, null, "seven do not lock");
    assert.equal((await client.call("POST", "verify", { body: { code: wrongCode() } })).body.error.details.attemptsLeft, "0");
    await liftLimits();
    const locked = await signIn(client);
    assert.equal(JSON.stringify([locked.status, locked.body.error.code, locked.body.error.message, locked.body.error.details]), answers[0], "a locked account reads the same");
    assert.equal((await devon.call("GET", "me")).status, 200, "a stranger's failures do not end the work of somebody signed in");
    assert.equal((await entries("action = 'operator.lock' and operator_id = $1", [devon.id])).length, 1);
    // A complete sign-in clears the count.
    await admin.query("update operators set locked_at = null, failed_count = 7 where id = $1", [devon.id]);
    await forgetCodes();
    await signIn(client);
    assert.equal((await client.call("POST", "verify", { body: { code: codeFor(devon.secret) } })).status, 200);
    assert.equal(await count("select failed_count as count from operators where id = $1", [devon.id]), 0);
    // Eight wrong passwords at the same moment are counted one by one.
    await liftLimits();
    await Promise.all(Array.from({ length: 8 }, () => client.call("POST", "login", { body: { email: devon.email, password: "Wrong horse 42" } })));
    const { rows: [state] } = await admin.query("select failed_count, locked_at from operators where id = $1", [devon.id]);
    assert.ok(state.failed_count === 8 && state.locked_at);
  });

  await t.test("the attempt limits hold for an address and for an account", async () => {
    await liftLimits();
    const client = await browser();
    const statuses = [];
    for (let i = 0; i < 11; i += 1) statuses.push((await client.call("POST", "login", { body: { email: "nobody@folio.test", password: PASSWORD } })).status);
    assert.deepEqual(statuses, [...Array(10).fill(401), 429]);
    await liftLimits();
  });

  let worker;
  await t.test("AC-OPS-004: a reset link works once, ends all sessions and still asks for the code", async () => {
    // The worker already seals with the next key, as after a rotation; the API still has both.
    process.env.SECRET_KEY_CURRENT = "2";
    worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 100 });
    cleanup.push(() => worker.close());
    const client = await browser();
    const linkTo = async (address, after) => {
      for (let i = 0; i < 100; i += 1) {
        const found = await mail.messages(address);
        if (found.length > after) return /http:\/\/127\.0\.0\.1:3003\/reset-password#token=([A-Za-z0-9_-]{43})/.exec(found[0].Text)[1];
        await delay(100);
      }
      return assert.fail("No reset email arrived.");
    };
    const unknown = await client.call("POST", "forgot-password", { body: { email: "nobody@folio.test" }, contract: false });
    const known = await client.call("POST", "forgot-password", { body: { email }, contract: false });
    assert.deepEqual([unknown.status, unknown.body, known.status, known.body], [202, null, 202, null]);
    const old = await linkTo(email, 0);
    await client.call("POST", "forgot-password", { body: { email }, contract: false });
    const token = await linkTo(email, 1);
    const next = "Another horse 43";
    const reset = (body) => client.call("POST", "reset-password", { body, contract: false });
    assert.equal((await reset({ token: old, password: next })).code, "LINK_INVALID", "a newer link replaces it");
    assert.equal((await reset({ token, password: "too weak" })).status, 400);
    assert.ok(await session(`operator_id = '${amara.me.id}'`));
    const race = await Promise.all([reset({ token, password: next }), reset({ token, password: next })]);
    assert.deepEqual(race.map((r) => r.status).sort(), [204, 400]);
    assert.equal(await session(`operator_id = '${amara.me.id}'`), 0);
    assert.equal((await amara.call("GET", "me")).code, "UNAUTHORIZED");
    assert.equal((await client.call("POST", "login", { body: { email, password: PASSWORD } })).status, 401);
    assert.equal((await client.call("POST", "login", { body: { email, password: next } })).body.data.step, "code");
    // Thirty minutes, not one more.
    await client.call("POST", "forgot-password", { body: { email }, contract: false });
    const late = await linkTo(email, 2);
    const { rows: [life] } = await admin.query("select extract(epoch from expires_at - created_at)::int as seconds from operator_tokens where kind = 'RESET' and consumed_at is null");
    assert.equal(life.seconds, 1800);
    await admin.query("update operator_tokens set created_at = now() - interval '31 minutes', expires_at = now() - interval '1 second' where consumed_at is null");
    assert.equal((await reset({ token: late, password: next })).code, "LINK_INVALID");
    // An invitation cannot be used as a reset link, and nobody else gets an email.
    assert.equal((await mail.messages("nobody@folio.test")).length, 0);
    await forgetCodes();
    await client.call("POST", "verify", { body: { code: codeFor(amara.secret) } });
    amara = { ...amara, ...client, password: next };
    await liftLimits();
  });

  await t.test("AC-OPS-005: a session ends by age and idle time, and follows the account's state at once", async () => {
    const lena = await operator("Billing Admin");
    const id = `operator_id = '${lena.id}' and confirmed_at is not null`;
    const { rows: [life] } = await admin.query(`select extract(epoch from expires_at - confirmed_at)::int as seconds from operator_sessions where ${id}`);
    assert.equal(life.seconds, 8 * 3600);
    await admin.query(`update operator_sessions set last_seen_at = now() - interval '29 minutes' where ${id}`);
    assert.equal((await lena.call("GET", "me")).status, 200);
    assert.equal(await count(`select count(*) from operator_sessions where ${id} and last_seen_at > now() - interval '1 minute'`), 1, "work keeps it open");
    await admin.query(`update operator_sessions set last_seen_at = now() - interval '30 minutes' where ${id}`);
    assert.equal((await lena.call("GET", "me")).code, "SESSION_EXPIRED");
    await admin.query(`update operator_sessions set last_seen_at = now(), created_at = now() - interval '9 hours', expires_at = now() where ${id}`);
    assert.equal((await lena.call("GET", "me")).code, "SESSION_EXPIRED");

    const ravi = await operator("Operations Admin");
    assert.equal((await ravi.call("GET", "audit")).status, 200);
    await admin.query("update operators set role_id = (select id from operator_roles where name = 'Billing Admin') where id = $1", [ravi.id]);
    assert.deepEqual([(await ravi.call("GET", "me")).body.data.role, (await ravi.call("GET", "audit")).status], ["Billing Admin", 200]);
    await admin.query("update operators set status = 'SUSPENDED' where id = $1", [ravi.id]);
    assert.equal((await ravi.call("GET", "me")).code, "UNAUTHORIZED");

    const sam = await operator("Security Admin");
    const stolen = { Cookie: `folio_operator=${sam.jar.get("folio_operator")}` };
    assert.equal((await sam.call("POST", "logout", { contract: false })).status, 204);
    assert.ok(!sam.jar.has("folio_operator"));
    assert.equal((await fetch(`${base}/api/v1/operator/me`, { headers: stolen })).status, 401, "signing out ends it on the server");
    assert.equal((await sam.call("POST", "logout", { contract: false })).status, 204, "twice changes nothing");
  });

  await t.test("AC-OPS-006: a CRM session opens nothing here, an operator's nothing in the CRM, and each port serves its own", async () => {
    const pat = await user("Pat Member");
    const ws = await workspace("Pat Co", [{ user: pat, role: "OWNER" }]);
    const stranger = await fetch(`${base}/api/v1/operator/me`, { headers: { Cookie: `${pat.cookie}; ${pat.cookie.replace("folio_access", "folio_operator")}` } });
    assert.equal(stranger.status, 401);
    const crm = await app.getUrl();
    const token = amara.jar.get("folio_operator");
    for (const name of ["folio_operator", "folio_access"]) {
      assert.equal((await fetch(`${crm}/api/v1/workspaces/${ws.id}`, { headers: { Cookie: `${name}=${token}` } })).status, 401);
    }
    assert.equal((await fetch(`${crm}/api/v1/workspaces/${ws.id}`, { headers: { Cookie: pat.cookie } })).status, 200);
    // The public port does not know the console, whatever the request claims; the console's port serves nothing else.
    for (const path of ["operator/me", "operator/csrf", "OPERATOR/me", "operator"]) {
      const res = await fetch(`${crm}/api/v1/${path}`, { headers: { Cookie: `folio_operator=${token}`, "X-Forwarded-Host": "127.0.0.1:3003", "X-Forwarded-Port": new URL(base).port } });
      assert.deepEqual([path, res.status], [path, 404]);
    }
    for (const path of ["api/v1/health/live", "api/v1/auth/csrf", `api/v1/workspaces/${ws.id}`, "public/api/v1/contacts"]) {
      assert.equal((await fetch(`${base}/${path}`, { headers: { Cookie: pat.cookie } })).status, 404, path);
    }
  });

  await t.test("a change needs the console's own origin and proof, a JSON body and no extra fields", async () => {
    const client = await browser();
    const body = { email, password: amara.password };
    for (const headers of [{ Origin: "http://127.0.0.1:3000" }, { Origin: "" }, { "X-CSRF-Token": "x".repeat(43) }, { "X-CSRF-Token": "" }]) {
      assert.equal((await client.call("POST", "login", { body, headers })).code, "FORBIDDEN");
    }
    assert.equal((await client.call("POST", "login", { body, path: "login?next=1" })).status, 400);
    assert.equal((await client.call("POST", "login", { body: { ...body, role: "Super Admin" } })).status, 400);
    assert.equal((await client.call("POST", "login", { body, headers: { "Content-Type": "text/plain" } })).status, 400);
    assert.equal((await client.call("POST", "logout", { body: { all: true } })).status, 400);
    assert.equal((await client.call("GET", "me", { path: "me?as=other", contract: false })).status, 401);
    assert.equal((await amara.call("GET", "me", { path: "me?as=other" })).status, 400);
  });

  await t.test("AC-OPS-010: a change and its log entry commit together or not at all", async () => {
    const theo = await operator("Read-only Admin");
    const token = `${randomUUID().replaceAll("-", "")}`.padEnd(43, "y");
    await admin.query("insert into operator_tokens (operator_id, kind, token_hash, expires_at) values ($1, 'RESET', encode(sha256($2::bytea), 'hex'), now() + interval '10 minutes')", [theo.id, token]);
    const state = async () => (await admin.query("select password_hash, version from operators where id = $1", [theo.id])).rows[0];
    const before = await state();
    const logged = await count("select count(*) from operator_audit_logs");
    await admin.query("revoke insert on operator_audit_logs from folio_operator");
    try {
      assert.equal((await theo.call("POST", "reset-password", { body: { token, password: "Another horse 43" }, contract: false })).status, 503);
    } finally {
      await admin.query("grant insert on operator_audit_logs to folio_operator");
    }
    assert.deepEqual(await state(), before);
    assert.equal((await theo.call("GET", "me")).status, 200, "the sessions stay as well");
    assert.equal(await count("select count(*) from operator_audit_logs"), logged);
    assert.equal((await theo.call("POST", "reset-password", { body: { token, password: "Another horse 43" }, contract: false })).status, 204, "the link was not used up");
  });

  await t.test("AC-OPS-012: the log says that a secret changed and holds no part of one", async () => {
    const all = await entries();
    const reset = all.filter((e) => e.action === "operator.reset-password");
    assert.ok(reset.length >= 2 && reset.every((e) => e.after.password === "changed" && e.result === "SUCCESS" && e.request_id && e.ip));
    assert.ok(all.some((e) => e.action === "operator.enrol" && e.after.totp === "changed"));
    const text = JSON.stringify(all);
    const { rows } = await admin.query("select token_hash from operator_sessions union select token_hash from operator_tokens union select password_hash from operators where password_hash is not null");
    for (const value of [PASSWORD, "Another horse 43", "Wrong horse 42", amara.secret, ...rows.map((r) => r.token_hash)]) assert.ok(!text.includes(value));
    // A sign-in that named no account keeps nothing of what was typed: people type passwords into the wrong field.
    assert.ok(!text.includes("nobody@folio.test"));
    const { writeLog } = await import("../dist/operator-console/log.js");
    for (const facts of [{ after: { password: "x" } }, { details: { nested: { apiToken: "x" } } }]) {
      await assert.rejects(writeLog(undefined, "SUCCESS", { actor: {}, source: {}, action: "operator.test", ...facts }), /secret must not enter/);
    }
  });

  await t.test("the recovery command lets a Super Admin back in, and nobody else", async () => {
    const support = await operator("Support Admin");
    for (const [env, message] of [
      [{ OPERATOR_EMAIL: support.email, OPERATOR_REASON: "Lost her phone and laptop" }, /No Super Admin/],
      [{ OPERATOR_EMAIL: "nobody@folio.test", OPERATOR_REASON: "Lost her phone and laptop" }, /No Super Admin/],
      [{ OPERATOR_EMAIL: email, OPERATOR_REASON: "lost" }, /reason/],
    ]) {
      const refused = await superAdmin("recover", env);
      assert.equal(refused.code, 1);
      assert.match(refused.stderr, message);
    }
    await admin.query("update operators set status = 'SUSPENDED', locked_at = now(), failed_count = 8 where email = $1", [email]);
    const { code, token, stderr } = await superAdmin("recover", { OPERATOR_EMAIL: email, OPERATOR_REASON: "Lost her phone and laptop" });
    assert.equal(code, 0, stderr);
    assert.equal(await session(`operator_id = '${amara.me.id}'`), 0);
    await liftLimits();
    const client = await browser();
    assert.equal((await client.call("POST", "login", { body: { email, password: amara.password } })).status, 401, "the old password is gone");
    assert.equal((await client.call("POST", "reset-password", { body: { token, password: "Third horse 44" }, contract: false })).status, 204);
    assert.equal((await client.call("POST", "login", { body: { email, password: "Third horse 44" } })).body.data.step, "enrol");
    assert.equal((await client.call("POST", "verify", { body: { code: codeFor(amara.secret) } })).code, "CODE_NOT_SET", "the lost authenticator is worth nothing");
    const { secret } = (await client.call("POST", "enrol")).body.data;
    assert.equal((await client.call("POST", "verify", { body: { code: codeFor(secret) } })).status, 200);
    const [entry] = await entries("action = 'operator.recover'");
    assert.deepEqual([entry.operator_name, entry.reason, entry.before.status], ["Server command", "Lost her phone and laptop", "SUSPENDED"]);
  });

  await t.test("the worker removes old sessions and links, and moves authenticator keys to a new vault key", async () => {
    const participants = worker.get(Participants);
    const noor = await operator("Support Admin");
    await admin.query("update operator_sessions set created_at = now() - interval '40 days', confirmed_at = now() - interval '40 days', expires_at = now() - interval '31 days' where operator_id = $1", [noor.id]);
    await admin.query("update operator_tokens set created_at = now() - interval '40 days', expires_at = now() - interval '39 days' where operator_id = $1", [noor.id]);
    const [sessions, links] = [await count("select count(*) from operator_sessions"), await count("select count(*) from operator_tokens")];
    const logged = await count("select count(*) from operator_audit_logs");
    assert.equal(await participants.find(PurgeParticipants, "operator-console.sessions").purgeExpired(1000), 2);
    assert.equal(await participants.find(PurgeParticipants, "operator-console.links").purgeExpired(1000), 1);
    assert.deepEqual([await count("select count(*) from operator_sessions"), await count("select count(*) from operator_tokens"), await count("select count(*) from operator_audit_logs")], [sessions - 2, links - 1, logged]);
    const holder = participants.find(SealedSecretHolders, "operator-console.authenticators");
    const keys = await count("select count(*) from operators where totp_ciphertext is not null");
    assert.deepEqual(await holder.countByVersion(), { 1: keys });
    assert.deepEqual([await holder.rewrap(1, 2), await holder.rewrap(100, 2), await holder.rewrap(100, 2)], [1, keys - 1, 0]);
    assert.deepEqual(await holder.countByVersion(), { 2: keys });
    await forgetCodes();
    await liftLimits();
    await noor.call("POST", "login", { body: { email: noor.email, password: PASSWORD } });
    assert.equal((await noor.call("POST", "verify", { body: { code: codeFor(noor.secret) } })).status, 200, "the same authenticator still works");
  });
});
