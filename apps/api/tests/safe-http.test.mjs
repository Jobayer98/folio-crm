import "reflect-metadata";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { RedisConnection } from "../dist/platform/redis.js";
import { SafeHttp, SafeHttpError, hostAllowed, isDeniedAddress } from "../dist/platform/safe-http.js";
import { startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../../", import.meta.url));
const code = (expected) => (error) => error instanceof SafeHttpError && error.code === expected;

// TC-PLT-016 AC-PLT-041: hosts and addresses.
test("TC-PLT-016 AC-PLT-041 denied address ranges, including mapped and NAT64 forms", () => {
  for (const address of [
    "0.0.0.0", "10.1.2.3", "100.64.0.1", "127.0.0.1", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.0.0.8", "192.168.1.1",
    "198.18.0.1", "224.0.0.1", "240.0.0.1", "255.255.255.255", "::", "::1", "fc00::1", "fd12::1", "fe80::1", "ff02::1",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "64:ff9b::10.0.0.1", "64:ff9b::a00:1", "not-an-ip",
  ]) assert.equal(isDeniedAddress(address), true, address);
  for (const address of ["93.184.216.34", "8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "::ffff:8.8.8.8", "64:ff9b::808:808"]) {
    assert.equal(isDeniedAddress(address), false, address);
  }
});

test("TC-PLT-016 AC-PLT-041 hosts match exactly; a wildcard covers one level only", () => {
  const allowed = ["graph.facebook.com", "*.googleapis.com"];
  assert.equal(hostAllowed("graph.facebook.com", allowed), true);
  assert.equal(hostAllowed("GRAPH.facebook.com", allowed), true);
  assert.equal(hostAllowed("gmail.googleapis.com", allowed), true);
  for (const host of ["facebook.com", "evil.graph.facebook.com", "graph.facebook.com.evil.test", "googleapis.com", "a.b.googleapis.com", "xgoogleapis.com"]) {
    assert.equal(hostAllowed(host, allowed), false, host);
  }
});

test("TC-PLT-016 the safe client against a local HTTPS provider", async (t) => {
  const { cleanup, redisCommand } = await startStack(t, "folio_safe_http_test");
  const certs = mkdtempSync(join(tmpdir(), "folio-cert-"));
  cleanup.push(() => rmSync(certs, { recursive: true, force: true }));
  await exec(process.execPath, ["infrastructure/release/local-mail-cert.mjs", certs], { cwd: root });
  const cert = readFileSync(join(certs, "tls.crt"));
  const seen = [];
  let behaviour = "ok";
  const server = createServer({ cert, key: readFileSync(join(certs, "tls.key")) }, (req, res) => {
    seen.push({ method: req.method, url: req.url, host: req.headers.host, agent: req.headers["user-agent"], cookie: req.headers.cookie, address: req.socket.localAddress });
    if (behaviour === "stall") return; // never answers
    if (req.url === "/redirect-away") return res.writeHead(302, { Location: "https://evil.test/steal" }).end();
    if (req.url === "/redirect-same") return res.writeHead(302, { Location: "/final" }).end();
    if (req.url === "/big") return res.end(Buffer.alloc(4096, 1));
    if (req.url === "/limited") return res.writeHead(429, { "Retry-After": "120" }).end();
    if (behaviour === "error") return res.writeHead(502).end();
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ ok: true, path: req.url }));
  });
  const port = await freePort();
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  cleanup.push(() => new Promise((resolve) => server.close(resolve)));
  server.on("connection", (socket) => cleanup.push(() => socket.destroy()));
  const redis = new RedisConnection();
  cleanup.push(() => redis.onApplicationShutdown());
  // "mailpit" is the certificate's name; it resolves to the local server, which tests treat as an allowed address.
  let answers = [[{ address: "127.0.0.1", family: 4 }]];
  const lookups = [];
  const http = new SafeHttp(redis, {
    ca: cert,
    allowAnyPort: true,
    denied: (address) => address !== "127.0.0.1" && isDeniedAddress(address),
    resolve: async (host) => {
      lookups.push(host);
      return answers.shift() ?? [{ address: "10.0.0.1", family: 4 }];
    },
  });
  const endpoint = { provider: "test-provider", allowedHosts: ["mailpit"], timeoutMs: 2000 };
  const url = (path) => `https://mailpit:${port}${path}`;
  const reset = async () => {
    await redisCommand("FLUSHALL");
    behaviour = "ok";
  };

  await t.test("a request to an allowed host reaches it, with only the caller's headers", async () => {
    const response = await http.request(endpoint, { method: "POST", url: url("/v1/items?token=secret"), headers: { Authorization: "Bearer x", Connection: "keep-alive", Host: "evil.test" }, body: "{}" });
    assert.equal(response.status, 200);
    assert.deepEqual(JSON.parse(response.body.toString()), { ok: true, path: "/v1/items?token=secret" });
    const last = seen.at(-1);
    assert.deepEqual([last.host, last.agent, last.cookie], [`mailpit:${port}`, "Folio", undefined]);
  });

  await t.test("AC-PLT-041 hosts outside the descriptor and denied addresses are refused before connecting", async () => {
    const before = seen.length;
    for (const target of ["http://mailpit/x", "https://other.test/x", "https://127.0.0.1/x", "https://user:pw@mailpit/x", "not a url", `https://mailpit.evil.test:${port}/x`]) {
      await assert.rejects(http.request(endpoint, { method: "GET", url: target }), code("HOST_NOT_ALLOWED"), target);
    }
    answers = [[{ address: "127.0.0.1", family: 4 }, { address: "169.254.169.254", family: 4 }]];
    await assert.rejects(http.request(endpoint, { method: "GET", url: url("/x") }), code("ADDRESS_DENIED"));
    answers = [[{ address: "::ffff:10.0.0.1", family: 6 }]];
    await assert.rejects(http.request(endpoint, { method: "GET", url: url("/x") }), code("ADDRESS_DENIED"));
    answers = [[]];
    await assert.rejects(http.request(endpoint, { method: "GET", url: url("/x") }), code("ADDRESS_DENIED"));
    assert.equal(seen.length, before, "nothing reached the server");
    // The real client also refuses a port other than 443.
    const strict = new SafeHttp(redis, { ca: cert, resolve: async () => [{ address: "93.184.216.34", family: 4 }] });
    await assert.rejects(strict.request(endpoint, { method: "GET", url: url("/x") }), code("HOST_NOT_ALLOWED"));
  });

  await t.test("AC-PLT-042 the connection goes to the checked address, whatever DNS says next", async () => {
    lookups.length = 0;
    // One check per request: a later answer (here a private address) is never asked for or used.
    answers = [[{ address: "127.0.0.1", family: 4 }], [{ address: "10.0.0.1", family: 4 }]];
    const response = await http.request(endpoint, { method: "GET", url: url("/pinned") });
    assert.equal(response.status, 200);
    assert.deepEqual(lookups, ["mailpit"]);
    assert.equal(seen.at(-1).address, "127.0.0.1");
    answers = [];
  });

  await t.test("AC-PLT-042 a redirect to another host is not followed; same-host ones only when allowed", async () => {
    answers = [[{ address: "127.0.0.1", family: 4 }]];
    const away = await http.request({ ...endpoint, followSameHostRedirects: true }, { method: "GET", url: url("/redirect-away") });
    assert.equal(away.status, 302);
    assert.equal(seen.at(-1).url, "/redirect-away");
    answers = [[{ address: "127.0.0.1", family: 4 }]];
    const notFollowed = await http.request(endpoint, { method: "GET", url: url("/redirect-same") });
    assert.equal(notFollowed.status, 302);
    answers = [[{ address: "127.0.0.1", family: 4 }], [{ address: "127.0.0.1", family: 4 }]];
    const followed = await http.request({ ...endpoint, followSameHostRedirects: true }, { method: "GET", url: url("/redirect-same") });
    assert.equal(followed.status, 200);
    assert.equal(seen.at(-1).url, "/final");
  });

  await t.test("limits: response size and Retry-After", async () => {
    await reset();
    answers = [[{ address: "127.0.0.1", family: 4 }]];
    await assert.rejects(http.request({ ...endpoint, maxResponseBytes: 1024 }, { method: "GET", url: url("/big") }), code("RESPONSE_TOO_LARGE"));
    answers = [[{ address: "127.0.0.1", family: 4 }]];
    const limited = await http.request(endpoint, { method: "GET", url: url("/limited"), connectionId: "c1" });
    assert.equal(limited.status, 429);
    const paused = await http.request(endpoint, { method: "GET", url: url("/x"), connectionId: "c1" }).catch((e) => e);
    assert.ok(code("THROTTLED")(paused));
    assert.ok(paused.retryAt.getTime() - Date.now() > 100_000);
    // Another connection of the same provider is not paused.
    answers = [[{ address: "127.0.0.1", family: 4 }]];
    assert.equal((await http.request(endpoint, { method: "GET", url: url("/x"), connectionId: "c2" })).status, 200);
    // A token bucket per connection.
    await reset();
    for (let i = 0; i < 2; i += 1) {
      answers = [[{ address: "127.0.0.1", family: 4 }]];
      await http.request({ ...endpoint, ratePerMinute: 2 }, { method: "GET", url: url("/x"), connectionId: "c3" });
    }
    await assert.rejects(http.request({ ...endpoint, ratePerMinute: 2 }, { method: "GET", url: url("/x"), connectionId: "c3" }), code("THROTTLED"));
  });

  await t.test("AC-PLT-043 a stalled provider times out, then its circuit opens and calls fail at once", async () => {
    await reset();
    behaviour = "stall";
    const fast = { ...endpoint, timeoutMs: 150 };
    for (let i = 0; i < 10; i += 1) {
      answers = [[{ address: "127.0.0.1", family: 4 }]];
      await assert.rejects(http.request(fast, { method: "GET", url: url("/slow") }), code("TIMEOUT"));
    }
    const before = seen.length;
    const started = performance.now();
    const refused = await http.request(fast, { method: "GET", url: url("/slow") }).catch((e) => e);
    assert.ok(code("CIRCUIT_OPEN")(refused));
    assert.ok(performance.now() - started < 50, "fails fast instead of waiting on the provider");
    assert.equal(seen.length, before);
    // Another provider is unaffected.
    behaviour = "ok";
    answers = [[{ address: "127.0.0.1", family: 4 }]];
    assert.equal((await http.request({ ...endpoint, provider: "other-provider" }, { method: "GET", url: url("/x") })).status, 200);
    // After the open period one trial goes through; success closes the circuit.
    await redisCommand("DEL", "safehttp:open:test-provider");
    answers = [[{ address: "127.0.0.1", family: 4 }]];
    assert.equal((await http.request(fast, { method: "GET", url: url("/x") })).status, 200);
    answers = [[{ address: "127.0.0.1", family: 4 }]];
    assert.equal((await http.request(fast, { method: "GET", url: url("/x") })).status, 200);
  });

  await t.test("a failed trial reopens the circuit; 5xx answers count as failures", async () => {
    await reset();
    behaviour = "error";
    for (let i = 0; i < 10; i += 1) {
      answers = [[{ address: "127.0.0.1", family: 4 }]];
      assert.equal((await http.request(endpoint, { method: "GET", url: url("/x") })).status, 502);
    }
    await assert.rejects(http.request(endpoint, { method: "GET", url: url("/x") }), code("CIRCUIT_OPEN"));
    await redisCommand("DEL", "safehttp:open:test-provider");
    answers = [[{ address: "127.0.0.1", family: 4 }]];
    assert.equal((await http.request(endpoint, { method: "GET", url: url("/x") })).status, 502);
    await assert.rejects(http.request(endpoint, { method: "GET", url: url("/x") }), code("CIRCUIT_OPEN"));
  });
});
