import assert from "node:assert/strict";
import { createServer } from "node:http";
import { Server } from "node:net";
import { test } from "node:test";
import { freePort, refusedPorts } from "./free-port.mjs";

test("the refused ports are exactly those that fetch refuses", async () => {
  // Stands in for the network, so only fetch's own check answers.
  const dispatcher = { dispatch() { throw new Error("allowed"); } };
  const refused = [];
  for (let port = 1024; port <= 65_535; port += 1) {
    const { cause } = await fetch(`http://127.0.0.1:${port}/`, { dispatcher }).catch((error) => error);
    if (cause.message !== "allowed") {
      assert.equal(cause.message, "bad port");
      refused.push(port);
    }
  }
  assert.deepEqual(refused, [...refusedPorts]);
});

test("a refused port from the system is passed over, and a server on the port given answers fetch", async (t) => {
  const real = Server.prototype.address;
  let asked = 0;
  t.mock.method(Server.prototype, "address", function () {
    asked += 1;
    return asked <= 2 ? { port: [6000, 10080][asked - 1] } : real.call(this);
  });
  const port = await freePort();
  assert.equal(asked, 3);
  const server = createServer((_req, res) => res.end("ok"));
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  t.after(() => server.close());
  assert.equal(await (await fetch(`http://127.0.0.1:${port}/`, { headers: { Connection: "close" } })).text(), "ok");
});
