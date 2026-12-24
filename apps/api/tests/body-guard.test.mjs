import assert from "node:assert/strict";
import { connect } from "node:net";
import { test } from "node:test";
import express from "express";
import { guardBodies } from "../dist/platform/public.js";
import { freePort } from "./free-port.mjs";

const UPLOAD = "/api/v1/workspaces/w/imports";

/** Starts a request and leaves its body unfinished. `answer` resolves with what comes back until the server closes. */
function unfinished(port, { path = "/x", address = "203.0.113.1", type = "application/json", length = 100, sent = "{" } = {}) {
  const socket = connect(port, "127.0.0.1");
  let text = "";
  const answer = new Promise((resolve) => {
    socket.on("data", (chunk) => {
      text += chunk;
    });
    socket.on("error", () => {});
    socket.on("close", () => resolve(text));
  });
  const framing = length === null ? "Transfer-Encoding: chunked" : `Content-Length: ${length}`;
  socket.write(`POST ${path} HTTP/1.1\r\nHost: x\r\nX-Forwarded-For: ${address}\r\nContent-Type: ${type}\r\n${framing}\r\n\r\n${length === null ? `1\r\n${sent}\r\n` : sent}`);
  return { socket, answer, text: () => text };
}

async function serve(t, options) {
  const app = express();
  app.set("trust proxy", true);
  app.use(guardBodies(options));
  app.use(express.json(), express.raw({ type: "multipart/form-data" }));
  // Bodies cut off on purpose are not worth a line each.
  app.use((_error, _req, res, _next) => void (res.headersSent || res.status(400).end()));
  app.use((req, res) => res.json({ body: req.body ?? null }));
  const server = app.listen(await freePort(), "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address();
  const post = (address = "203.0.113.1", path = "/x") =>
    fetch(`http://127.0.0.1:${port}${path}`, { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": address }, body: '{"a":1}' });
  return { port, post };
}
const later = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("a body that does not arrive in time is 408 and its connection ends", async (t) => {
  const { port, post } = await serve(t, { deadlineMs: 300 });
  for (const length of [100, null]) {
    const answer = await unfinished(port, { length }).answer;
    assert.match(answer, /^HTTP\/1\.1 408 /);
    assert.match(answer, /"code":"REQUEST_TIMEOUT"/);
    assert.match(answer, /connection: close/i);
  }
  assert.deepEqual(await (await post()).json(), { body: { a: 1 } });
  await later(400);
  assert.equal((await post()).status, 200, "a finished body has no deadline left");
});

test("an address has few unfinished bodies at once; others and finished ones do not count", async (t) => {
  const { port, post } = await serve(t, { perAddress: 3 });
  const open = [1, 2, 3].map(() => unfinished(port));
  await later(200);
  const refused = await post();
  assert.equal(refused.status, 429);
  assert.equal(refused.headers.get("retry-after"), "1");
  assert.equal((await refused.json()).error.code, "RATE_LIMITED");
  assert.equal((await post("203.0.113.2")).status, 200, "another address");
  const get = await fetch(`http://127.0.0.1:${port}/x`, { headers: { "X-Forwarded-For": "203.0.113.1" } });
  assert.equal(get.status, 200, "nothing to wait for");
  // One that gives up and one that ends make room.
  open[0].socket.destroy();
  await later(200);
  assert.equal((await post()).status, 200);
  for (let n = 0; n < 10; n += 1) assert.equal((await post()).status, 200, "one after another");
  for (const { socket } of open) socket.destroy();
});

test("uploads of a workspace are read by their own rules", async (t) => {
  const { port } = await serve(t, { deadlineMs: 200, perAddress: 1 });
  const type = "multipart/form-data; boundary=b";
  const upload = unfinished(port, { path: UPLOAD, type });
  await later(500);
  assert.doesNotMatch(upload.text(), /408/);
  upload.socket.destroy();
  // Only there: the same type elsewhere is held to the deadline.
  assert.match(await unfinished(port, { path: "/api/v1/auth/login", type }).answer, /^HTTP\/1\.1 408 /);
});
