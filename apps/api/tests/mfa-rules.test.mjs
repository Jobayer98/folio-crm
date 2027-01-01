import "reflect-metadata";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { RECOVERY_CODE_ALPHABET, mfaChallengeInput, mfaCodeInput, recoveryCode } from "@folio/contracts/auth";
import { RequestAuthentication } from "../dist/auth/access.js";
import { AuthController } from "../dist/auth/controller.js";
import { AuthRequests } from "../dist/auth/http.js";
import { MfaController } from "../dist/auth/mfa-controller.js";
import { MfaKeys } from "../dist/auth/mfa-keys.js";
import { CHALLENGE_LASTS_MS, CHALLENGE_TRIES, challengeOpen, mfaState, newRecoveryCodes, recoveryCodeDigest, shownRecoveryCode, wrongCode } from "../dist/auth/mfa-rules.js";
import { base32, matchTotp, newTotpKey, totpCode, totpUri } from "../dist/auth/totp.js";
import { SecretVault } from "../dist/platform/public.js";

// The browser proof reads it for each request.
process.env.WEB_ORIGIN = "http://127.0.0.1:3000";

const failure = (status, code) => (error) => {
  assert.equal(error.getStatus?.(), status, String(error));
  assert.equal(error.getResponse().error.code, code);
  return true;
};

test("TC-IDN-011 codes follow RFC 6238 (appendix B, SHA-1, last six digits)", () => {
  const key = Buffer.from("12345678901234567890");
  for (const [seconds, code] of [[59, "287082"], [1111111109, "081804"], [1111111111, "050471"], [1234567890, "005924"], [2000000000, "279037"], [20000000000, "353130"]]) {
    assert.equal(totpCode(key, Math.floor(seconds / 30)), code);
    assert.equal(matchTotp(key, code, null, seconds * 1000), Math.floor(seconds / 30));
  }
});

test("TC-IDN-011 AC-IDN-014 one step either way, two steps old refused, and each step once", () => {
  const key = newTotpKey();
  const step = 40_000_000;
  // Both ends of the 30 seconds belong to the same step.
  for (const now of [step * 30_000, step * 30_000 + 29_999]) {
    for (const [offset, accepted] of [[-2, false], [-1, true], [0, true], [1, true], [2, false]]) {
      const found = matchTotp(key, totpCode(key, step + offset), null, now);
      // Two steps can share a code by chance; the step it is accepted for is then still inside the window.
      if (accepted) assert.ok(found !== null && Math.abs(found - step) <= 1);
      else if (![step - 1, step, step + 1].some((near) => totpCode(key, near) === totpCode(key, step + offset))) assert.equal(found, null, `${offset} steps`);
    }
  }
  const fixed = Buffer.from("12345678901234567890");
  const at = Math.floor(1111111111 / 30);
  const now = 1111111111_000;
  assert.equal(matchTotp(fixed, totpCode(fixed, at), at, now), null, "used already");
  assert.equal(matchTotp(fixed, totpCode(fixed, at - 1), at, now), null, "older than the last accepted one");
  assert.equal(matchTotp(fixed, totpCode(fixed, at + 1), at, now), at + 1);
});

test("TC-IDN-011 text that is no code never matches and never throws", () => {
  const key = newTotpKey();
  for (const code of ["", "12345", "1234567", "12345a", " 123456", "１２３４５６", "-12345"]) assert.equal(matchTotp(key, code, null), null, code);
});

test("TC-IDN-011 AC-IDN-011 the key has 160 bits, and the address names the account and Folio", () => {
  const key = newTotpKey();
  assert.equal(key.length, 20);
  assert.match(base32(key), /^[A-Z2-7]{32}$/);
  assert.equal(base32(Buffer.from("foobar")), "MZXW6YTBOI", "RFC 4648 example, without padding");
  const uri = new URL(totpUri(key, "sam+crm@example.test", "Folio"));
  assert.equal(uri.protocol, "otpauth:");
  assert.equal(decodeURIComponent(uri.pathname.split("/").at(-1)), "Folio:sam+crm@example.test");
  assert.deepEqual([uri.searchParams.get("secret"), uri.searchParams.get("issuer")], [base32(key), "Folio"]);
  assert.ok(!totpUri(key, "a@b.test", "Folio Admin").includes("+"), "apps show a plus sign as it is");
});

test("TC-IDN-011 AC-IDN-011 ten different recovery codes, of characters that are not mistaken for one another", () => {
  const seen = new Set();
  for (let round = 0; round < 20; round += 1) {
    const codes = newRecoveryCodes();
    assert.equal(new Set(codes).size, 10);
    for (const code of codes) {
      assert.match(code, new RegExp(`^[${RECOVERY_CODE_ALPHABET}]{10}$`));
      seen.add(code);
      assert.equal(recoveryCode.parse(shownRecoveryCode(code)), code, "the way it is shown is accepted");
    }
  }
  assert.equal(seen.size, 200);
  assert.doesNotMatch(RECOVERY_CODE_ALPHABET, /[01ilo]/);
  assert.equal(shownRecoveryCode("abcdefghjk"), "abcde-fghjk");
});

test("TC-IDN-011 AC-IDN-011 a recovery code is stored as a slow digest that differs per account", async () => {
  const [sam, riya] = [randomUUID(), randomUUID()];
  const digest = await recoveryCodeDigest(sam, "abcdefghjk");
  assert.match(digest, /^[0-9a-f]{64}$/);
  assert.equal(await recoveryCodeDigest(sam, "abcdefghjk"), digest);
  assert.notEqual(await recoveryCodeDigest(riya, "abcdefghjk"), digest);
  assert.notEqual(await recoveryCodeDigest(sam, "abcdefghjm"), digest);
});

test("TC-IDN-011 AC-IDN-011 nothing is asked for before a first code confirmed the key", () => {
  assert.equal(mfaState(undefined), "OFF");
  assert.equal(mfaState({ enabledAt: null }), "STARTED");
  assert.equal(mfaState({ enabledAt: new Date() }), "ON");
});

test("TC-IDN-011 AC-IDN-013 a challenge ends with its fifth wrong code or its fifth minute", () => {
  let attempts = 0;
  const left = [];
  for (let i = 0; i < CHALLENGE_TRIES; i += 1) {
    const next = wrongCode(attempts);
    attempts = next.attempts;
    left.push(next.left);
  }
  assert.deepEqual(left, [4, 3, 2, 1, 0]);
  assert.deepEqual(wrongCode(5), { attempts: 5, left: 0 });
  const now = new Date("2026-12-31T10:00:00Z");
  const after = (ms) => new Date(now.getTime() + ms);
  assert.equal(CHALLENGE_LASTS_MS, 300_000);
  assert.equal(challengeOpen({ expiresAt: after(CHALLENGE_LASTS_MS), attempts: 0 }, now), true);
  assert.equal(challengeOpen({ expiresAt: after(1), attempts: 4 }, now), true);
  assert.equal(challengeOpen({ expiresAt: now, attempts: 0 }, now), false, "the last moment is over");
  assert.equal(challengeOpen({ expiresAt: after(1000), attempts: 5 }, now), false);
  assert.equal(challengeOpen(undefined, now), false);
});

test("TC-IDN-011 input: six digits, or one recovery code, never both or neither", () => {
  for (const code of ["000000", "123456"]) assert.equal(mfaCodeInput.safeParse({ code }).success, true);
  for (const body of [undefined, null, {}, { code: 123456 }, { code: "12345" }, { code: "1234567" }, { code: "123 456" }, { code: "123456\n" }, { code: "１２３４５６" }, { code: "123456", more: 1 }]) {
    assert.equal(mfaCodeInput.safeParse(body).success, false, JSON.stringify(body));
  }
  for (const typed of ["ABCDE-FGHJK", " abcde fghjk ", "abcdefghjk"]) assert.equal(recoveryCode.parse(typed), "abcdefghjk");
  for (const typed of ["", "abcdefghj", "abcdefghjkm", "abcdefghj0", "abcdefghjl", "a".repeat(21), "-".repeat(20)]) assert.equal(recoveryCode.safeParse(typed).success, false, typed);
  const challengeToken = "t".repeat(43);
  assert.equal(mfaChallengeInput.safeParse({ challengeToken, code: "123456" }).success, true);
  assert.equal(mfaChallengeInput.safeParse({ challengeToken, recoveryCode: "abcde-fghjk" }).data.recoveryCode, "abcdefghjk");
  for (const body of [{ challengeToken }, { challengeToken, code: "123456", recoveryCode: "abcdefghjk" }, { code: "123456" }, { challengeToken: "short", code: "123456" }, { challengeToken, code: "123456", userId: "x" }]) {
    assert.equal(mfaChallengeInput.safeParse(body).success, false, JSON.stringify(body));
  }
});

test("TC-IDN-011 AC-IDN-011 the key is sealed, opens for its own account only, and takes part in key rotation", () => {
  const before = { SECRET_KEYS: process.env.SECRET_KEYS, SECRET_KEY_CURRENT: process.env.SECRET_KEY_CURRENT };
  Object.assign(process.env, { SECRET_KEYS: `1:${randomBytes(32).toString("base64")}`, SECRET_KEY_CURRENT: "1" });
  try {
    const holders = [];
    const participants = { register: (_kind, { name }) => void holders.push(name) };
    const keys = new MfaKeys({}, new SecretVault(participants, {}), participants);
    keys.onModuleInit();
    assert.deepEqual(holders, ["identity.authenticators"]);
    const [userId, other] = [randomUUID(), randomUUID()];
    const key = newTotpKey();
    const row = keys.seal(userId, key);
    for (const value of Object.values(row)) if (Buffer.isBuffer(value)) assert.equal(value.includes(key), false);
    assert.deepEqual(keys.open({ userId, ...row }), key);
    assert.throws(() => keys.open({ userId: other, ...row }), /cannot be opened/);
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

// The controllers with stand-ins for what needs a database or Redis.
const identity = { id: randomUUID(), email: "sam@example.test", name: "Sam Lee" };
function request({ body = {}, method = "POST", origin = "http://127.0.0.1:3000", csrf = "c".repeat(43), query = {} } = {}) {
  const headers = { origin, "x-csrf-token": csrf, "content-type": "application/json", cookie: `folio_csrf=${"c".repeat(43)}; folio_access=${"a".repeat(43)}` };
  const res = { statusCode: 200, cookies: [], headers: {}, status(code) { this.statusCode = code; return this; }, cookie(name) { this.cookies.push(name); }, setHeader(name, value) { this.headers[name] = value; } };
  const req = { method, query, headers, ip: "203.0.113.1", socket: {}, res, get: (name) => headers[name.toLowerCase()], is: (type) => (String(type).includes("json") ? "application/json" : false), body, url: "/", originalUrl: "/" };
  return { req, res, body };
}
function setUp({ demo = false } = {}) {
  const calls = [];
  const note = (name, answer) => async (...args) => {
    calls.push([name, ...args]);
    return answer;
  };
  const sessions = {
    current: async () => ({ data: { ...identity, ...(demo ? { demo: true } : {}) } }),
    familyOf: async () => "family-1",
    login: note("login", { challengeToken: "t".repeat(43), challengeExpiresAt: new Date("2026-12-31T10:05:00Z") }),
  };
  const limiter = { limit: async (_res, rule) => void calls.push(["limit", rule.key.split(":").slice(0, 3).join(":"), rule.max, rule.failClosed]) };
  const requests = new AuthRequests(limiter);
  const signedIn = { access: "a", refresh: "r", expiresAt: new Date(Date.now() + 1000), data: identity };
  const mfa = { status: note("status", {}), setup: note("setup", {}), confirm: note("confirm", []), disable: note("disable"), renewRecoveryCodes: note("renew", []), challenged: note("challenged", { userId: identity.id, email: identity.email }), verify: note("verify", signedIn) };
  const did = () => calls.map(([name]) => name).filter((name) => name !== "limit");
  return { calls, did, auth: new AuthController(sessions, requests, {}), controller: new MfaController(mfa, sessions, requests, new RequestAuthentication(sessions, limiter)) };
}
const commands = ["setup", "confirm", "disable", "regenerate"];

test("BR-IDN-012 the demo account is refused every change of two-step sign-in, whatever it sends", async () => {
  const { controller, did } = setUp({ demo: true });
  for (const name of commands) {
    for (const body of [{}, { code: "123456" }]) {
      const { req, res } = request();
      await assert.rejects(controller[name](req, res, body), failure(403, "DEMO_READ_ONLY"), name);
    }
  }
  assert.deepEqual(did(), []);
});

test("AC-IDN-016 commands need our own page and a six-digit code, and spare the caller's session family", async () => {
  const { controller, did, calls } = setUp();
  for (const name of commands) {
    for (const wrong of [{ origin: "https://evil.example" }, { csrf: "x".repeat(43) }]) {
      const { req, res } = request(wrong);
      await assert.rejects(controller[name](req, res, { code: "123456" }), failure(403, "FORBIDDEN"), name);
    }
  }
  for (const name of ["confirm", "disable", "regenerate"]) {
    for (const body of [{}, { code: "12345" }, { code: "123456", family: "other" }]) {
      const { req, res } = request();
      await assert.rejects(controller[name](req, res, body), failure(400, "INVALID_INPUT"), name);
    }
  }
  assert.deepEqual(did(), []);
  for (const name of ["confirm", "disable", "regenerate"]) {
    const { req, res } = request();
    await controller[name](req, res, { code: "123456" });
    const [, userId, family, code] = calls.findLast(([called]) => called !== "limit");
    assert.deepEqual([userId, family, code], [identity.id, "family-1", "123456"]);
  }
  assert.ok(calls.some(([kind, key, max, failClosed]) => kind === "limit" && key === "auth:mfa:account" && max === 10 && failClosed), "guessing is limited, also without Redis");
});

test("AC-IDN-012 the right password alone sets no cookie and answers a challenge", async () => {
  const { auth } = setUp();
  const { req, res } = request();
  const answer = await auth.login(req, res, { email: identity.email, password: "correct horse battery" });
  assert.equal(res.statusCode, 202);
  assert.deepEqual(res.cookies, []);
  assert.deepEqual(answer, { data: { status: "MFA_REQUIRED", challengeToken: "t".repeat(43), expiresAt: "2026-12-31T10:05:00.000Z" } });
});

test("AC-IDN-012 the code step shares the sign-in limits and sets the cookies only once it passed", async () => {
  const { controller, calls, did } = setUp();
  const challengeToken = "t".repeat(43);
  const bad = request();
  await assert.rejects(controller.challenge(bad.req, bad.res, { challengeToken }), failure(400, "INVALID_INPUT"));
  assert.deepEqual([did(), bad.res.cookies], [[], []]);
  const { req, res } = request();
  assert.deepEqual(await controller.challenge(req, res, { challengeToken, recoveryCode: "ABCDE-FGHJK" }), { data: identity });
  assert.deepEqual(did(), ["challenged", "verify"]);
  assert.deepEqual(calls.at(-1).slice(1, 4), [challengeToken, identity.id, { recoveryCode: "abcdefghjk" }]);
  assert.deepEqual(res.cookies, ["folio_access", "folio_refresh"]);
  const limits = calls.filter(([kind]) => kind === "limit").map(([, key, max]) => [key, max]);
  assert.deepEqual(limits.slice(-2).map(([key, max]) => [key.split(":").slice(0, 2).join(":"), max]), [["auth:public", 10], ["auth:account", 10]]);
});
