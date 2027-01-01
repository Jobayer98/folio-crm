import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { settingsDefaults } from "@folio/contracts/platform-settings";
import { drizzle } from "drizzle-orm/pg-proxy";
import { Mfa } from "../dist/auth/mfa.js";
import { recoveryCodeDigest } from "../dist/auth/mfa-rules.js";
import { Sessions } from "../dist/auth/sessions.js";
import { newTotpKey, totpCode } from "../dist/auth/totp.js";

// The commands with a stand-in for the database: it answers each statement from `rows` and keeps what was written. It
// proves which statements a command sends and in which order, not what PostgreSQL makes of them.
const userId = randomUUID();
const token = "t".repeat(43);
const source = { ip: null, device: null };
const step = () => Math.floor(Date.now() / 30_000);
const soon = () => new Date(Date.now() + 60_000).toISOString();

function setUp({ session = true, enabled = true, attempts = 0, expiresAt = soon(), lastStep = 1, failures = 0, unusedCode = false } = {}) {
  const key = newTotpKey();
  const statements = [];
  let committed = 0;
  const rows = {
    users: { id: userId, normalized_email: "sam@example.test", name: "Sam Lee", locked_at: failures >= 7 ? new Date().toISOString() : null },
    auth_sessions: session ? { id: randomUUID(), expires_at: soon() } : undefined,
    user_mfa: { user_id: userId, enabled_at: enabled ? "2026-12-01T00:00:00Z" : null, last_step: enabled ? lastStep : null },
    mfa_challenges: { user_id: userId, attempts, expires_at: expiresAt },
    mfa_recovery_codes: unusedCode ? { user_id: userId } : undefined,
  };
  const tx = drizzle(async (sql, params) => {
    const table = /(?:from|into|update) "(\w+)"/.exec(sql)[1];
    statements.push({ kind: sql.split(" ")[0], table, sql, params });
    const listed = /^select (.*?) from /.exec(sql)?.[1] ?? / returning (.*)$/.exec(sql)?.[1];
    const row = rows[table];
    if (!listed || !row) return { rows: [] };
    return { rows: [listed.split(", ").map((column) => row[/"(\w+)"$/.exec(column)[1]] ?? null)] };
  });
  const database = {
    db: tx,
    async run(_context, work) {
      const result = await work(tx);
      committed += 1;
      return result;
    },
  };
  // Nobody saved platform settings: a session lasts 30 days, and the 8th failure locks.
  const settings = { read: async (section) => settingsDefaults({ supportEmail: null, trialDays: 14, graceDays: 7 })[section] };
  const keys = { open: () => Buffer.from(key), seal: () => ({ secretKeyVersion: 1, secretWrappedKey: key, secretNonce: key, secretCiphertext: key }) };
  const written = () => statements.filter(({ kind }) => kind !== "select").map(({ kind, table }) => `${kind} ${table}`);
  const events = () => statements.filter(({ kind, table }) => kind === "insert" && table === "user_security_events").flatMap(({ params }) => params.filter((value) => /^[A-Z_]{5,}$/.test(value)));
  return { mfa: new Mfa(database, new Sessions(database, settings), keys), code: () => totpCode(key, step()), wrong: () => (totpCode(key, step()) === "000000" ? "999999" : "000000"), statements, written, events, committed: () => committed };
}
const refusal = (status, code, attemptsLeft) => (error) => {
  assert.equal(error.getStatus?.(), status, String(error.cause ?? error));
  assert.equal(error.getResponse().error.code, code);
  assert.equal(error.getResponse().error.details?.attemptsLeft, attemptsLeft);
  return true;
};

test("AC-IDN-016 a session that ended after the request was let in changes nothing", async () => {
  const commands = {
    setup: (mfa) => mfa.setup(userId, "family"),
    confirm: (mfa, code) => mfa.confirm(userId, "family", code, source),
    disable: (mfa, code) => mfa.disable(userId, "family", code, source),
    renew: (mfa, code) => mfa.renewRecoveryCodes(userId, "family", code, source),
  };
  for (const [name, run] of Object.entries(commands)) {
    const enabled = name === "disable" || name === "renew";
    const ended = setUp({ session: false, enabled });
    await assert.rejects(run(ended.mfa, ended.code()), refusal(401, "UNAUTHORIZED"), name);
    assert.deepEqual(ended.written(), [], name);
    const [account, session] = ended.statements;
    assert.match(account.sql, /from "users".* for no key update$/, "the account is locked before the session is looked at");
    assert.equal(session.table, "auth_sessions");
    assert.ok(session.params.includes("family"));
    const open = setUp({ enabled });
    await run(open.mfa, open.code());
    assert.ok(open.written().length > 0, name);
  }
});

test("AC-IDN-016 without a current code nothing is turned off; with one every other session ends", async () => {
  for (const command of ["disable", "renewRecoveryCodes"]) {
    const refused = setUp();
    await assert.rejects(refused.mfa[command](userId, "family", refused.wrong(), source), refusal(403, "INVALID_CODE"));
    assert.deepEqual([refused.written(), refused.committed()], [[], 0], command);
    const spent = setUp({ lastStep: step() + 1 });
    await assert.rejects(spent.mfa[command](userId, "family", spent.code(), source), refusal(403, "INVALID_CODE"), "used already");
    const done = setUp();
    await done.mfa[command](userId, "family", done.code(), source);
    const ended = done.statements.find(({ kind, table }) => kind === "update" && table === "auth_sessions");
    assert.match(ended.sql, /"family_id" <> \$/);
    assert.ok(ended.params.includes("family"));
    assert.deepEqual(done.events(), [command === "disable" ? "MFA_DISABLED" : "MFA_CODES_REPLACED"]);
  }
});

test("AC-IDN-012 AC-IDN-014 a current code starts the session, is spent, and ends the challenge", async () => {
  const { mfa, code, written, statements, events } = setUp();
  const result = await mfa.verify(token, userId, { code: code() }, source);
  assert.equal(result.data.email, "sam@example.test");
  assert.deepEqual(written().slice(0, 3), ["update user_mfa", "delete mfa_challenges", "insert auth_sessions"]);
  assert.ok(statements.find(({ kind, table }) => kind === "update" && table === "user_mfa").params.some((value) => Math.abs(Number(value) - step()) <= 1));
  assert.deepEqual(events(), ["SIGNED_IN"]);
  const replay = setUp({ lastStep: step() + 1 });
  await assert.rejects(replay.mfa.verify(token, userId, { code: replay.code() }, source), refusal(401, "INVALID_CODE", "4"));
  assert.ok(!replay.written().includes("insert auth_sessions"));
});

test("AC-IDN-013 a wrong code is counted and committed; the fifth, or the one that locks, ends the challenge", async () => {
  const first = setUp();
  await assert.rejects(first.mfa.verify(token, userId, { code: first.wrong() }, source), refusal(401, "INVALID_CODE", "4"));
  assert.equal(first.committed(), 1, "the refusal comes after the commit");
  assert.deepEqual(first.written(), ["update users", "insert user_security_events", "update mfa_challenges"]);
  for (const last of [setUp({ attempts: 4 }), setUp({ failures: 7 })]) {
    await assert.rejects(last.mfa.verify(token, userId, { code: last.wrong() }, source), refusal(401, "INVALID_CODE", "0"));
    assert.equal(last.written().at(-1), "delete mfa_challenges");
  }
  for (const over of [{ attempts: 5 }, { expiresAt: new Date(Date.now() - 1).toISOString() }, { enabled: false }]) {
    const { mfa, code, written } = setUp(over);
    await assert.rejects(mfa.verify(token, userId, { code: code() }, source), refusal(401, "MFA_CHALLENGE_OVER"));
    assert.deepEqual(written(), [], "even a right code");
  }
});

test("AC-IDN-015 an unused recovery code signs in, is marked used and asks for the email; a used one counts as wrong", async () => {
  const proof = { recoveryCode: "abcdefghjk" };
  const unused = setUp({ unusedCode: true });
  await unused.mfa.verify(token, userId, proof, source);
  const spent = unused.statements.find(({ table }) => table === "mfa_recovery_codes");
  assert.match(spent.sql, /^update .*"used_at" is null/);
  assert.ok(spent.params.includes(await recoveryCodeDigest(userId, "abcdefghjk")));
  assert.ok(unused.statements.some(({ kind, table, params }) => kind === "insert" && table === "outbox_events" && params.includes("identity.recovery-code-used")));
  assert.deepEqual(unused.events(), ["MFA_RECOVERY_USED", "SIGNED_IN"]);
  const used = setUp();
  await assert.rejects(used.mfa.verify(token, userId, proof, source), refusal(401, "INVALID_CODE", "4"));
  assert.ok(!used.written().some((name) => name === "insert auth_sessions" || name === "insert outbox_events"));
});
