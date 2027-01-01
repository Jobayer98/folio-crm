import "reflect-metadata";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { hashPassword } from "../dist/auth/password.js";
import { startWorker } from "../dist/worker.js";
import { authenticator, nextCode } from "./authenticator.mjs";
import { client, startStack } from "./stack.mjs";

const password = "a long enough password 7";
const mfa = "/api/v1/auth/mfa";
const wsPath = "/api/v1/workspaces/{workspaceId}";

// Two-step sign-in against a real database, from the set-up to the workspace that requires it.
test("TC-IDN-012 two-step sign-in", async (t) => {
  const { admin, user, workspace, count, redisCommand, mail, cleanup } = await startStack(t, "folio_mfa_test", { mail: true });
  const sam = await user("Sam Lee");
  const riya = await user("Riya Patel");
  await admin.query("update users set password_hash = $1", [await hashPassword(password)]);
  const { id } = await workspace("Fernhill", [
    { user: sam, role: "OWNER" },
    { user: riya, role: "REP" },
  ]);
  const other = await workspace("Harbour", [{ user: riya, role: "OWNER" }]);
  Object.assign(process.env, { SECRET_KEYS: `1:${randomBytes(32).toString("base64")}`, SECRET_KEY_CURRENT: "1" });
  const app = await createApp();
  await app.listen(0, "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());

  const cookiesOf = (headers) => headers.getSetCookie().map((value) => value.split(";")[0]).join("; ");
  const login = (who, secret = password) => call("POST", "/api/v1/auth/login", { body: { email: who.email, password: secret } });
  /** The first step for somebody with two-step sign-in on. */
  const challenge = async (who) => {
    const answer = await login(who);
    assert.equal(answer.status, 202);
    return answer.body.data.challengeToken;
  };
  const prove = async (challengeToken, proof) => {
    const answer = await call("POST", `${mfa}/challenge`, { body: { challengeToken, ...proof } });
    return { ...answer, cookie: cookiesOf(answer.headers) };
  };
  const command = (path, as, body = {}) => call("POST", `${mfa}/${path}`, { as, body });
  const status = async (as) => (await call("GET", mfa, { as })).body.data;
  const turnOn = async (who) => {
    const { body } = await command("setup", who);
    const phone = authenticator(body.data.secret);
    const confirmed = await command("confirm", who, { code: phone.code() });
    assert.equal(confirmed.status, 200);
    await nextCode(admin, who.id);
    return { phone, codes: confirmed.body.data.recoveryCodes };
  };
  const events = async (who) => (await admin.query("select kind from user_security_events where user_id = $1 order by occurred_at, id", [who.id])).rows.map((row) => row.kind);
  // The limits on sign-in have tests of their own; here they would end the file after ten sign-ins.
  t.beforeEach(() => redisCommand("FLUSHDB"));

  let phone;
  let codes;
  await t.test("AC-IDN-011 the set-up asks for a session, and protects nothing until a code is confirmed", async () => {
    assert.equal((await call("GET", mfa)).status, 401);
    assert.equal((await command("setup")).status, 401);
    assert.equal((await command("confirm", sam, { code: "123456" })).body.error.code, "MFA_NOT_STARTED");
    const first = (await command("setup", sam)).body.data;
    const second = (await command("setup", sam)).body.data;
    assert.notEqual(first.secret, second.secret);
    assert.match(second.uri, /^otpauth:\/\/totp\//);
    assert.deepEqual(await status(sam), { enabled: false, enabledAt: null, recoveryCodesLeft: 0 });
    assert.equal((await login(sam)).status, 200, "a set-up that was left does not lock anybody out");
    assert.equal((await command("confirm", sam, { code: authenticator(first.secret).code() })).body.error.code, "INVALID_CODE", "the earlier key is gone");
    for (const code of ["", "12345", "1234567", "12345a", 123456, null]) assert.equal((await call("POST", `${mfa}/confirm`, { as: sam, body: { code }, contract: false })).status, 400, String(code));

    await redisCommand("FLUSHDB");
    phone = authenticator(second.secret);
    const stored = (await admin.query("select * from user_mfa where user_id = $1", [sam.id])).rows[0];
    assert.ok(!JSON.stringify(stored).includes(second.secret), "the key is not stored as it is");
    const confirmed = await command("confirm", sam, { code: phone.code() });
    assert.equal(confirmed.status, 200);
    codes = confirmed.body.data.recoveryCodes;
    assert.equal(new Set(codes).size, 10);
    const hashes = (await admin.query("select code_hash from mfa_recovery_codes where user_id = $1", [sam.id])).rows.map((row) => row.code_hash);
    assert.equal(hashes.length, 10);
    for (const code of codes) assert.ok(!hashes.some((hash) => hash.includes(code.replace("-", ""))));
    const now = await status(sam);
    assert.deepEqual([now.enabled, now.recoveryCodesLeft], [true, 10]);
    assert.equal((await command("setup", sam)).body.error.code, "MFA_ALREADY_ON", "a second key needs the first to be turned off");
  });

  await t.test("AC-IDN-012 the password alone opens nothing; a code then does", async () => {
    await nextCode(admin, sam.id);
    const wrongPassword = await login(sam, "another long password 7");
    assert.equal(wrongPassword.status, 401, "a wrong password does not say that a code would follow");
    const first = await login(sam);
    assert.equal(first.status, 202);
    assert.equal(first.body.data.status, "MFA_REQUIRED");
    assert.deepEqual(first.headers.getSetCookie().filter((value) => /folio_(access|refresh)/.test(value)), []);
    const token = first.body.data.challengeToken;
    assert.equal((await call("GET", "/api/v1/auth/me", { as: { cookie: `folio_access=${token}` } })).status, 401, "the challenge is no session");
    assert.equal(await count("select count(*) from mfa_challenges where token_hash = $1", [token]), 0, "only its digest is stored");

    const answer = await prove(token, { code: phone.code() });
    assert.equal(answer.status, 200);
    assert.equal((await call("GET", "/api/v1/auth/me", { as: answer })).body.data.email, sam.email);
    assert.equal((await prove(token, { code: phone.code(1) })).body.error.code, "MFA_CHALLENGE_OVER", "a challenge works once");
  });

  await t.test("AC-IDN-012 the second step checks who sends it and what", async () => {
    const challengeToken = await challenge(sam);
    const send = (body, headers) => call("POST", `${mfa}/challenge`, { body, headers, contract: false }).then((answer) => answer.status);
    assert.equal(await send({ challengeToken, code: phone.code() }, { Origin: "https://evil.example" }), 403);
    assert.equal(await send({ challengeToken, code: phone.code() }, { "X-CSRF-Token": "x" }), 403);
    assert.equal(await send({ challengeToken }), 400);
    assert.equal(await send({ challengeToken, code: phone.code(), recoveryCode: codes[0] }), 400, "one proof, not both");
    assert.equal(await send({ challengeToken, code: phone.code(), userId: riya.id }), 400);
    assert.equal((await prove("x".repeat(43), { code: phone.code() })).body.error.code, "MFA_CHALLENGE_OVER");
  });

  await t.test("AC-IDN-014 a code works once, also for two requests at the same moment, and an old one never", async () => {
    await nextCode(admin, sam.id);
    const code = phone.code();
    const [one, two] = [await challenge(sam), await challenge(sam)];
    const answers = await Promise.all([prove(one, { code }), prove(two, { code })]);
    assert.deepEqual(answers.map((answer) => answer.status).sort(), [200, 401]);
    await nextCode(admin, sam.id);
    assert.equal((await prove(await challenge(sam), { code: phone.code(-2) })).status, 401);
  });

  await t.test("AC-IDN-013 five wrong codes end the challenge, and eight the account's sign-in", async () => {
    await admin.query("update users set failed_count = 0");
    await nextCode(admin, sam.id);
    const token = await challenge(sam);
    const left = [];
    for (let tries = 0; tries < 5; tries += 1) {
      const answer = await prove(token, { code: phone.wrong() });
      assert.equal(answer.status, 401);
      left.push(answer.body.error.details.attemptsLeft);
    }
    assert.deepEqual(left, ["4", "3", "2", "1", "0"]);
    assert.equal((await prove(token, { code: phone.code() })).body.error.code, "MFA_CHALLENGE_OVER", "the right code comes too late");

    await redisCommand("FLUSHDB");
    const again = await challenge(sam);
    for (let tries = 0; tries < 3; tries += 1) await prove(again, { code: phone.wrong() });
    assert.equal(await count("select count(*) from users where id = $1 and locked_at is not null", [sam.id]), 1);
    assert.equal((await prove(again, { code: phone.code() })).status, 401);
    assert.equal((await login(sam)).status, 401, "a locked account answers as a wrong password does");
    await admin.query("update users set locked_at = null, failed_count = 0 where id = $1", [sam.id]);
  });

  await t.test("AC-IDN-013 an expired challenge is over", async () => {
    await nextCode(admin, sam.id);
    const token = await challenge(sam);
    await admin.query("update mfa_challenges set created_at = now() - interval '6 minutes', expires_at = now() - interval '1 second' where user_id = $1", [sam.id]);
    assert.equal((await prove(token, { code: phone.code() })).body.error.code, "MFA_CHALLENGE_OVER");
  });

  await t.test("AC-IDN-013 asking for new challenges gives nobody more guesses", async () => {
    const answers = [];
    for (let tries = 0; tries < 11; tries += 1) answers.push((await prove("y".repeat(43), { code: "123456" })).status);
    assert.deepEqual([...new Set(answers)], [401, 429]);
  });

  await t.test("AC-IDN-015 a recovery code signs in once, typed in any case, and an email says so", async () => {
    const worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 50 });
    try {
      const typed = { recoveryCode: ` ${codes[0].toUpperCase().replace("-", " ")} ` };
      const answer = await prove(await challenge(sam), typed);
      assert.equal(answer.status, 200);
      assert.equal((await status(answer)).recoveryCodesLeft, 9);
      assert.equal((await prove(await challenge(sam), typed)).status, 401);
      let letters = [];
      for (let tries = 0; tries < 100 && !letters.length; tries += 1) {
        await new Promise((resolve) => setTimeout(resolve, 100));
        letters = (await mail.messages(sam.email)).filter((letter) => /recovery code was used/.test(letter.Subject));
      }
      assert.equal(letters.length, 1);
      assert.ok(!codes.some((code) => letters[0].Text.includes(code)));
    } finally {
      await worker.close();
    }
  });

  await t.test("AC-IDN-016 new codes and turning it off need a current code, and sign the other devices out", async () => {
    const signIn = async () => {
      await nextCode(admin, sam.id);
      return prove(await challenge(sam), { code: phone.code() });
    };
    const here = await signIn();
    const there = await signIn();
    for (const path of ["recovery-codes", "disable"]) {
      assert.equal((await command(path, here, { code: phone.wrong() })).status, 403, path);
      assert.equal((await call("POST", `${mfa}/${path}`, { as: here, body: {}, contract: false })).status, 400, path);
    }
    assert.equal((await status(there)).enabled, true, "a refusal signs nobody out");

    await nextCode(admin, sam.id);
    const renewed = await command("recovery-codes", here, { code: phone.code() });
    assert.equal(renewed.status, 200);
    assert.equal((await call("GET", mfa, { as: there })).status, 401);
    assert.equal((await status(here)).recoveryCodesLeft, 10);
    await redisCommand("FLUSHDB");
    assert.equal((await prove(await challenge(sam), { recoveryCode: codes[1] })).status, 401, "the earlier codes stopped working");

    await redisCommand("FLUSHDB");
    const third = await signIn();
    await nextCode(admin, sam.id);
    assert.equal((await command("disable", here, { code: phone.code() })).status, 204);
    assert.equal((await call("GET", mfa, { as: third })).status, 401);
    assert.equal((await status(here)).enabled, false);
    assert.equal((await command("disable", here, { code: phone.code(1) })).body.error.code, "MFA_NOT_ON");
    for (const table of ["user_mfa", "mfa_recovery_codes", "mfa_challenges"]) assert.equal(await count(`select count(*) from ${table} where user_id = $1`, [sam.id]), 0, table);
    assert.equal((await login(sam)).status, 200);
    const kinds = await events(sam);
    for (const kind of ["MFA_ENABLED", "MFA_RECOVERY_USED", "MFA_CODES_REPLACED", "MFA_DISABLED", "LOCKED"]) assert.ok(kinds.includes(kind), kind);
  });

  const at = (path = "", workspaceId = id) => ({ path: `/api/v1/workspaces/${workspaceId}${path}` });
  const signedIn = async (who) => ({ cookie: cookiesOf((await login(who)).headers) });
  await t.test("AC-IDN-017 only an Owner with two-step sign-in can require it", async () => {
    const owner = await signedIn(sam);
    const rep = await signedIn(riya);
    const set = (as, requireMfa) => call("PATCH", `${wsPath}/settings`, { ...at("/settings"), as, body: { requireMfa } });
    assert.equal((await set(rep, true)).status, 403);
    assert.equal((await call("GET", `${wsPath}/settings`, { ...at("/settings"), as: rep })).status, 403);
    assert.equal((await set(owner, true)).body.error.code, "OWNER_MFA_NEEDED");
    assert.equal(await count("select count(*) from workspaces where require_mfa"), 0);

    await turnOn({ ...sam, ...owner });
    const answer = await set(owner, true);
    assert.equal(answer.status, 200);
    assert.deepEqual([answer.body.data.requireMfa, answer.body.data.ownMfa, answer.body.data.missing.length], [true, true, 1]);
    assert.equal((await set(owner, true)).status, 200);
    assert.equal(await count("select count(*) from audit_logs where action = 'workspace.mfa-required-changed'"), 1);
  });

  await t.test("AC-IDN-017 a member without it reaches that workspace only after the set-up; other workspaces stay open", async () => {
    const rep = { ...riya, ...(await signedIn(riya)) };
    for (const path of ["/leads", "/deals", "/companies", "/memberships", "/tasks"]) {
      const answer = await call("GET", `${wsPath}${path}`, { ...at(path), as: rep, contract: false });
      assert.deepEqual([answer.status, answer.body.error?.code], [403, "MFA_SETUP_REQUIRED"], path);
    }
    const made = await call("POST", `${wsPath}/companies`, { ...at("/companies"), as: rep, body: { name: "Birch" }, contract: false });
    assert.equal(made.body.error.code, "MFA_SETUP_REQUIRED");
    assert.equal(await count("select count(*) from companies"), 0);
    assert.equal((await call("GET", `${wsPath}/leads`, { ...at("/leads", other.id), as: rep })).status, 200);
    assert.equal((await call("GET", "/api/v1/workspaces", { as: rep })).status, 200);

    await turnOn(rep);
    assert.equal((await call("GET", `${wsPath}/leads`, { ...at("/leads"), as: rep })).status, 200);
  });
});
