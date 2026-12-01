import assert from "node:assert/strict";
import { test } from "node:test";
import { hashPassword, verifyPassword } from "../dist/auth/password.js";

test("Argon2id uses independent salts and preserves the exact password", async () => {
  const password = "  café passphrase 🔐 ";
  const encoded = await hashPassword(password);
  assert.match(encoded, /^\$argon2id\$v=19\$m=65536,t=2,p=1\$/);
  assert.notEqual(await hashPassword(password), encoded);
  assert.equal(await verifyPassword(encoded, password), true);
  for (const other of [password.trim(), password.normalize("NFD"), "another long password"]) {
    assert.equal(await verifyPassword(encoded, other), false);
  }
});

test("password bounds count Unicode code points", async () => {
  for (const length of [12, 128]) {
    const password = "🔐".repeat(length);
    assert.equal(await verifyPassword(await hashPassword(password), password), true);
  }
  for (const value of ["", "🔐".repeat(11), "a".repeat(129), `${"a".repeat(12)}\uD800`, null]) {
    await assert.rejects(hashPassword(value), RangeError);
    assert.equal(await verifyPassword("", value), false);
  }
});
