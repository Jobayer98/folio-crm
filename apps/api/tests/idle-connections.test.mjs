import assert from "node:assert/strict";
import { once } from "node:events";
import { Agent, createServer, get } from "node:http";
import { connect } from "node:net";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { dropIdleConnections, keepIdleConnections } from "../dist/platform/public.js";

const answer = (port, agent, path = "/") =>
  new Promise((resolve, reject) => {
    const req = get({ host: "127.0.0.1", port, path, agent }, (res) => {
      res.resume();
      res.on("end", () => resolve({ status: res.statusCode, header: res.headers["keep-alive"], reused: req.reusedSocket }));
    });
    req.on("error", reject);
  });

async function start(t) {
  let finish;
  const server = createServer((req, res) => {
    if (req.url === "/slow") finish = () => res.end("late");
    else res.end("ok");
  });
  keepIdleConnections(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const agent = new Agent({ keepAlive: true });
  t.after(() => {
    agent.destroy();
    server.closeAllConnections();
    server.close();
  });
  return { server, agent, port: server.address().port, finish: () => finish() };
}

test("a connection that was idle for longer than Node's own 5 seconds is used again", async (t) => {
  const { agent, port } = await start(t);
  const first = await answer(port, agent);
  assert.ok(Number(/timeout=(\d+)/.exec(first.header)[1]) > 120, `${first.header}: Caddy keeps its connections for 2 minutes`);
  await sleep(6500);
  assert.deepEqual([(await answer(port, agent)).reused, first.status], [true, 200]);
});

test("a connection that was opened in advance and never used does not hold up a server that stops", async (t) => {
  const { server, port } = await start(t);
  const unused = connect(port, "127.0.0.1");
  t.after(() => unused.destroy());
  unused.on("error", () => {});
  await once(server, "connection");
  const closed = once(server, "close");
  server.close();
  dropIdleConnections(server);
  assert.equal(await Promise.race([closed.then(() => "closed"), sleep(5000, "open")]), "closed");
});

test("a server that stops ends at once, also when a request is still being answered", async (t) => {
  const { server, agent, port, finish } = await start(t);
  await answer(port, agent);
  const late = answer(port, agent, "/slow");
  await once(server, "request");
  const closed = once(server, "close");
  server.close();
  dropIdleConnections(server);
  finish();
  assert.equal((await late).status, 200, "the running request is still answered");
  assert.equal(await Promise.race([closed.then(() => "closed"), sleep(3000, "open")]), "closed");
});
