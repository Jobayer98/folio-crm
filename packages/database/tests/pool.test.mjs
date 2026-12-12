import assert from "node:assert/strict";
import { createServer } from "node:net";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createDatabase } from "../dist/pool.js";

/** Accepts connections like PostgreSQL, answers `answers` statements on each, then hangs up on the next one. */
async function droppingServer(t, answers) {
  const message = (type, body) => {
    const head = Buffer.alloc(5);
    head.write(type);
    head.writeInt32BE(body.length + 4, 1);
    return Buffer.concat([head, body]);
  };
  const ready = message("Z", Buffer.from("I"));
  const server = createServer((socket) => {
    let left = answers;
    let started = false;
    socket.on("error", () => {});
    socket.on("data", () => {
      if (!started) {
        started = true;
        socket.write(Buffer.concat([message("R", Buffer.alloc(4)), ready]));
      } else if (left > 0) {
        left -= 1;
        socket.write(Buffer.concat([message("C", Buffer.from("BEGIN\0")), ready]));
      } else {
        socket.destroy();
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  return server.address().port;
}

for (const [moment, answers] of [["at BEGIN", 0], ["inside the transaction", 1]]) {
  test(`a connection lost ${moment} goes back to the pool`, async (t) => {
    const port = await droppingServer(t, answers);
    const env = { NODE_ENV: "test", PGHOST: "127.0.0.1", PGPORT: String(port), PGDATABASE: "x", APP_DB_PASSWORD: "x", DB_POOL_MAX: "2" };
    const database = createDatabase(env, "runtime", { connectionLost: () => {} });
    // More failures than the pool has connections: a leak would leave the last ones waiting for a free one.
    for (let i = 0; i < 5; i += 1) {
      const started = Date.now();
      await assert.rejects(database.db.transaction((tx) => tx.execute("select 1")));
      assert.ok(Date.now() - started < 2_000, `failure ${i + 1} took ${Date.now() - started} ms`);
    }
    assert.equal(database.connections().in_use, 0);
    const closed = await Promise.race([database.close().then(() => true), delay(2_000, false, { ref: false })]);
    assert.equal(closed, true, "the pool closes");
  });
}
