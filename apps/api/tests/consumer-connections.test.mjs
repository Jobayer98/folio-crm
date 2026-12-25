import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import test from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { Worker } from "bullmq";
import { ConsumerConnections } from "../dist/platform/queues.js";

async function until(check, what) {
  const end = Date.now() + 5_000;
  while (!check()) {
    if (Date.now() > end) assert.fail(`Never happened: ${what}`);
    await delay(20);
  }
}

test("Connections of a queue consumer that Redis never greeted can be cut", async (t) => {
  // Takes connections and never says a word, as a frozen Redis does.
  const open = new Set();
  let made = 0;
  const silent = createServer((socket) => {
    made += 1;
    open.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => open.delete(socket));
    socket.resume();
  }).listen(0, "127.0.0.1");
  await once(silent, "listening");
  t.after(() => {
    for (const socket of open) socket.destroy();
    silent.close();
  });
  const secret = "development-only-password";
  Object.assign(process.env, {
    NODE_ENV: "test", PGHOST: "127.0.0.1", PGPORT: "1", PGDATABASE: "none", APP_DB_PASSWORD: secret,
    REDIS_HOST: "127.0.0.1", REDIS_PORT: String(silent.address().port), REDIS_PASSWORD: secret,
  });

  const connections = new ConsumerConnections();
  const worker = new Worker("silent", async () => {}, { connection: connections.options() });
  worker.on("error", () => {});
  await until(() => open.size === 2, "both connections of the consumer are open");
  const closed = worker.close();
  connections.cut();
  await until(() => open.size === 0, "every connection is closed");
  assert.equal(await Promise.race([closed.then(() => "closed"), delay(5_000, "still open", { ref: false })]), "closed");

  // Longer than the wait before a second try to connect.
  await delay(500);
  assert.equal(made, 2, "a stopped consumer does not connect again");
});
