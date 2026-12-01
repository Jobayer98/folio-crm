import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import pg from "pg";
import { readDatabaseEnv } from "@folio/config/env";

const digest = () => randomBytes(32).toString("hex");

export async function checkAuthSchema(settings) {
  const client = new pg.Client(readDatabaseEnv(settings, "runtime"));
  await client.connect();
  try {
    // Synthetic PHC fixture for format constraints; password verification is tested in the API.
    const phcPart = (bytes) => randomBytes(bytes).toString("base64").replace(/=+$/, "");
    const phc = `$argon2id$v=19$m=65536,t=2,p=1$${phcPart(16)}$${phcPart(32)}`;
    const addUser = (email, name = "Example", passwordHash = phc) => client.query(
      "INSERT INTO users (normalized_email, name, password_hash) VALUES ($1,$2,$3) RETURNING id", [email, name, passwordHash],
    );
    const alice = (await addUser("alice@example.test")).rows[0].id;
    const bob = (await addUser("bob@example.test")).rows[0].id;
    await assert.rejects(addUser("alice@example.test"), { code: "23505" });
    const maxEmail = `a@${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(63)}.${"e".repeat(60)}`;
    assert.equal(Buffer.byteLength(maxEmail), 254);
    await addUser(maxEmail, "名".repeat(200));
    for (const email of [" Alice@example.test", "Alice@example.test", "a@b@c", `${maxEmail}x`, `${"é".repeat(124)}@abc.test`]) {
      await assert.rejects(addUser(email), { code: "23514" });
    }
    await assert.rejects(addUser("empty@example.test", ""), { code: "23514" });
    await assert.rejects(addUser("long@example.test", "名".repeat(201)), { code: "23514" });
    await assert.rejects(addUser("plain@example.test", "Example", "plaintext"), { code: "23514" });

    const family = randomUUID();
    const addSession = (user, familyId, hash = digest()) => client.query(
      "INSERT INTO auth_sessions (user_id,family_id,refresh_hash,expires_at) VALUES ($1,$2,$3, now()+interval '30 days') RETURNING id",
      [user, familyId, hash],
    );
    const refresh = digest();
    const first = (await addSession(alice, family, refresh)).rows[0].id;
    await assert.rejects(addSession(alice, family, refresh), { code: "23505" });
    await assert.rejects(addSession(randomUUID(), family), { code: "23503" });
    await assert.rejects(addSession(alice, family, "raw-token"), { code: "23514" });
    const replace = (target) => client.query("UPDATE auth_sessions SET replaced_by=$1, revoked_at=now() WHERE id=$2", [target, first]);
    await assert.rejects(replace(first), { code: "23514" });
    await assert.rejects(replace((await addSession(bob, family)).rows[0].id), { code: "23503" });
    await assert.rejects(replace((await addSession(alice, randomUUID())).rows[0].id), { code: "23503" });
    assert.equal((await replace((await addSession(alice, family)).rows[0].id)).rowCount, 1);

    for (const table of ["password_reset_tokens", "email_verification_tokens"]) {
      const insert = (user, hash, lifetime) => client.query(
        `INSERT INTO ${table} (user_id,token_hash,expires_at) VALUES ($1,$2,now()+$3::interval) RETURNING id`, [user, hash, lifetime],
      );
      const hash = digest();
      const lifetime = table === "password_reset_tokens" ? "30 minutes" : "24 hours";
      const { id } = (await insert(alice, hash, lifetime)).rows[0];
      await assert.rejects(insert(bob, hash, lifetime), { code: "23505" });
      await assert.rejects(insert(randomUUID(), digest(), lifetime), { code: "23503" });
      await assert.rejects(insert(alice, "raw-token", lifetime), { code: "23514" });
      await assert.rejects(insert(alice, digest(), "-1 second"), { code: "23514" });
      await assert.rejects(client.query(`UPDATE ${table} SET consumed_at=expires_at WHERE id=$1`, [id]), { code: "23514" });
      const consume = () => client.query(`UPDATE ${table} SET consumed_at=now() WHERE id=$1 AND consumed_at IS NULL AND expires_at>now()`, [id]);
      assert.equal((await consume()).rowCount, 1);
      assert.equal((await consume()).rowCount, 0);
    }
    await assert.rejects(client.query("DELETE FROM users WHERE id=$1", [alice]), { code: "23503" });
  } finally {
    await client.end();
  }
}
