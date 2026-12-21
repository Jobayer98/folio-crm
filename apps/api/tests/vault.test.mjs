import "reflect-metadata";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { readSecretKeys } from "@folio/config/env";
import { Participants } from "../dist/platform/participants.js";
import { SealedSecretHolders, SecretVault, VaultError } from "../dist/platform/vault.js";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const key = () => randomBytes(32).toString("base64");
const binding = () => ({ workspaceId: randomUUID(), purpose: "integration.webhook-secret", recordId: randomUUID() });
const jobs = { cron() {} };

/** A vault with the given keys, built as Nest would, outside an application. */
function vaultWith(keys, current, participants = new Participants()) {
  const saved = { SECRET_KEYS: process.env.SECRET_KEYS, SECRET_KEY_CURRENT: process.env.SECRET_KEY_CURRENT };
  process.env.SECRET_KEYS = Object.entries(keys).map(([v, k]) => `${v}:${k}`).join(",");
  process.env.SECRET_KEY_CURRENT = String(current);
  try {
    return new SecretVault(participants, jobs);
  } finally {
    for (const [name, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

// TC-PLT-017 AC-PLT-045: the binding is authenticated.
test("TC-PLT-017 AC-PLT-045 a sealed value opens only with its own workspace, purpose, record and key version", () => {
  const k1 = key();
  const vault = vaultWith({ 1: k1 }, 1);
  const where = binding();
  const secret = Buffer.from("whsec_live_7f3a9c");
  const sealed = vault.seal(where, secret);
  assert.equal(vault.open(where, sealed).toString(), "whsec_live_7f3a9c");
  assert.equal(sealed.ciphertext.includes(secret), false, "ciphertext does not contain the plaintext");
  assert.notDeepEqual(vault.seal(where, secret).ciphertext, sealed.ciphertext, "fresh data key and nonce each time");
  for (const other of [
    { ...where, workspaceId: randomUUID() },
    { ...where, purpose: "integration.oauth-token" },
    { ...where, recordId: randomUUID() },
  ]) {
    assert.throws(() => vault.open(other, sealed), VaultError);
  }
  assert.throws(() => vault.open(where, { ...sealed, keyVersion: 2 }), VaultError);
  // Tampering with any part fails.
  for (const part of ["wrappedKey", "nonce", "ciphertext"]) {
    const changed = Buffer.from(sealed[part]);
    changed[0] ^= 1;
    assert.throws(() => vault.open(where, { ...sealed, [part]: changed }), VaultError, part);
  }
  // Another environment's key cannot open it.
  assert.throws(() => vaultWith({ 1: key() }, 1).open(where, sealed), VaultError);
  assert.throws(() => vault.seal({ ...where, purpose: "Not A Purpose" }, secret), VaultError);
});

test("TC-PLT-017 AC-PLT-044 without SECRET_KEYS nothing can be sealed or opened", () => {
  const vault = vaultWith({ 1: key() }, 1);
  const where = binding();
  const sealed = vault.seal(where, Buffer.from("x"));
  const saved = { ...process.env };
  delete process.env.SECRET_KEYS;
  delete process.env.SECRET_KEY_CURRENT;
  process.env.NODE_ENV = "test";
  try {
    const none = new SecretVault(new Participants(), jobs);
    assert.throws(() => none.open(where, sealed), /No secret keys/);
    assert.throws(() => none.seal(where, Buffer.from("x")), /No secret keys/);
  } finally {
    Object.assign(process.env, saved);
  }
});

test("TC-PLT-017 AC-PLT-044 key configuration is validated, and errors never echo a key", () => {
  const k = key();
  assert.equal(readSecretKeys({ SECRET_KEYS: `1:${k}, 2:${key()}`, SECRET_KEY_CURRENT: "2" }).current, 2);
  assert.equal(readSecretKeys({ NODE_ENV: "development" }), null);
  const refusals = [
    [{ NODE_ENV: "production" }, /required in production/],
    [{ SECRET_KEYS: `1:${k}` }, /SECRET_KEY_CURRENT/],
    [{ SECRET_KEYS: `1:${k}`, SECRET_KEY_CURRENT: "2" }, /must name a version/],
    [{ SECRET_KEYS: `1:${k},1:${k}`, SECRET_KEY_CURRENT: "1" }, /unique/],
    [{ SECRET_KEYS: `1:${randomBytes(16).toString("base64")}`, SECRET_KEY_CURRENT: "1" }, /32 bytes/],
    [{ SECRET_KEYS: k, SECRET_KEY_CURRENT: "1" }, /version:base64/],
    [{ SECRET_KEY_CURRENT: "1" }, /Missing SECRET_KEYS/],
  ];
  for (const [env, message] of refusals) {
    assert.throws(() => readSecretKeys(env), (error) => message.test(error.message) && !error.message.includes(k));
  }
});

test("TC-PLT-017 AC-PLT-044 production refuses to start without the keys, and says so without secrets", async () => {
  const env = { ...process.env, NODE_ENV: "production" };
  delete env.SECRET_KEYS;
  delete env.SECRET_KEY_CURRENT;
  const outcome = await exec(process.execPath, ["apps/api/dist/main.js"], { cwd: root, env, timeout: 20_000 }).then(
    () => ({ code: 0, text: "" }),
    (error) => ({ code: error.code, text: `${error.stdout}${error.stderr}` }),
  );
  assert.notEqual(outcome.code, 0);
  assert.match(outcome.text, /SECRET_KEYS|required/);
});

test("TC-PLT-017 AC-PLT-045 rotation re-wraps every row, keeps the ciphertext, and resumes after an interruption", async () => {
  const k1 = key();
  const k2 = key();
  // A holder's rows, as an owner module would store them.
  const rows = Array.from({ length: 1203 }, (_, i) => ({ binding: binding(), plaintext: Buffer.from(`secret-${i}`) }));
  const before = vaultWith({ 1: k1 }, 1);
  for (const row of rows) row.sealed = before.seal(row.binding, row.plaintext);
  const ciphertexts = rows.map((row) => Buffer.from(row.sealed.ciphertext));

  let vault;
  let failAfter = 2; // the first run is interrupted after two batches
  const holder = {
    name: "test.secrets",
    rewrap: async (limit, current) => {
      if (failAfter-- === 0) throw new Error("connection lost");
      const old = rows.filter((row) => row.sealed.keyVersion < current).slice(0, limit);
      for (const row of old) row.sealed = vault.rewrap(row.binding, row.sealed);
      return old.length;
    },
    countByVersion: async () => {
      const counts = {};
      for (const row of rows) counts[row.sealed.keyVersion] = (counts[row.sealed.keyVersion] ?? 0) + 1;
      return counts;
    },
  };
  const participants = new Participants();
  participants.register(SealedSecretHolders, { name: holder.name, impl: holder });
  participants.freeze();
  vault = vaultWith({ 1: k1, 2: k2 }, 2, participants);

  await assert.rejects(vault.rewrapAll(), /connection lost/);
  assert.equal(rows.filter((row) => row.sealed.keyVersion === 2).length, 1000, "two committed batches of 500");
  assert.deepEqual(await vault.rewrapAll(), { "test.secrets": { 2: 1203 } });
  rows.forEach((row, i) => {
    assert.deepEqual(row.sealed.ciphertext, ciphertexts[i], "ciphertext unchanged");
    assert.equal(vault.open(row.binding, row.sealed).toString(), `secret-${i}`);
  });
  // Once nothing uses version 1, it can leave the environment.
  const withoutOld = vaultWith({ 2: k2 }, 2);
  assert.equal(withoutOld.open(rows[0].binding, rows[0].sealed).toString(), "secret-0");
  // Re-wrapping a current row changes nothing.
  assert.equal(vault.rewrap(rows[0].binding, rows[0].sealed), rows[0].sealed);
});
