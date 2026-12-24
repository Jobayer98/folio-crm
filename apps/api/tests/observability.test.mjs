import "reflect-metadata";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { createApp } from "../dist/app.js";
import { Database, EventHandlers, JobQueues, MailSender, OutboxRelay, ServiceGauges, log, logTo } from "../dist/platform/public.js";
import { metrics, serveMetrics } from "../dist/platform/metrics.js";
import { KeepErrors } from "../dist/platform/trace-export.js";
import { Workspaces } from "../dist/tenancy/workspaces.js";
import { startWorker } from "../dist/worker.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const lines = [];
const captured = { write: (line) => lines.push(JSON.parse(line)) };
const listening = async (server) => {
  server.listen(await freePort(), "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
};

test("a log line holds identifiers and codes only, whatever the caller passes", () => {
  logTo(captured);
  lines.length = 0;
  log.warn("Something.", {
    errorCode: "E_CODE", count: 2, route: "/api/v1/leads/:leadId",
    email: "sam@example.test", password: "hunter2-hunter2", body: { note: "private" },
    handler: "sam@example.test", jobId: "x".repeat(201), workspaceId: { nested: "private" }, requestId: "Call Sam back",
  });
  const [{ time, ...line }] = lines;
  assert.match(time, /^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
  assert.deepEqual(line, { level: "warn", service: "api", errorCode: "E_CODE", count: 2, route: "/api/v1/leads/:leadId", msg: "Something." });
});

test("every metric an alert rule reads is one the services have", async () => {
  const rules = readFileSync(new URL("../../../infrastructure/monitoring/alerts.yml", import.meta.url), "utf8");
  const known = ["folio_ready", "folio_db_pool_connections", "folio_outbox_oldest_pending_seconds", ...metrics.getMetricsAsArray().map((m) => m.name)];
  // Written by the backup job, which comes with the production release.
  known.push("folio_backup_last_success_timestamp_seconds");
  const used = new Set(rules.match(/folio_[a-z_]+/g).map((name) => name.replace(/_bucket$/, "")));
  assert.ok(used.size >= 10);
  assert.deepEqual([...used].filter((name) => !known.includes(name)), []);
});

test("traces: one with an error is always kept, of the others the chosen share, and memory stays bounded", () => {
  const run = (share, work) => {
    const exporter = new InMemorySpanExporter();
    const keep = new KeepErrors(new SimpleSpanProcessor({ exporter }), share);
    work(new TracerProvider({ spanProcessors: [keep] }).getTracer("test"), keep);
    return exporter.getFinishedSpans();
  };
  const pair = (tracer, failed) => {
    const parent = tracer.startSpan("parent");
    const child = tracer.startSpan("child", {}, trace.setSpan(context.active(), parent));
    if (failed) child.setStatus({ code: 2 });
    child.end();
    parent.end();
  };
  assert.equal(run(0, (tracer) => pair(tracer, false)).length, 0);
  assert.deepEqual(run(0, (tracer) => pair(tracer, true)).map((s) => s.name), ["child", "parent"]);
  assert.equal(run(1, (tracer) => pair(tracer, false)).length, 2);
  const share = run(0.1, (tracer) => { for (let i = 0; i < 3000; i += 1) tracer.startSpan("one").end(); }).length;
  assert.ok(share > 200 && share < 400, `${share} of 3000`);
  run(1, (tracer, keep) => {
    for (let i = 0; i < 1200; i += 1) tracer.startSpan("orphan", {}, trace.setSpan(context.active(), tracer.startSpan("never ends"))).end();
    assert.equal(keep.waiting.size, 1000);
  });
});

test("Logs, metrics and traces of the running services", async (t) => {
  const stack = await startStack(t, "folio_observe_test", { mail: true });
  const { admin, user, workspace, cleanup, redisCommand } = stack;
  const owner = await user("Olive Owner");
  const ws = await workspace("Alpha", [{ user: owner, role: "OWNER" }]);
  const exporter = new InMemorySpanExporter();
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [new KeepErrors(new SimpleSpanProcessor({ exporter }), 1)] }));
  logTo(captured);
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  app.get(ServiceGauges).api();
  const base = await app.getUrl();
  const call = await client(base);
  const fresh = () => {
    lines.length = 0;
    exporter.reset();
  };
  // The line is written when the connection reports the answer sent, just after the client has it.
  const lineOf = async (requestId) => {
    for (let i = 0; i < 100; i += 1) {
      const line = lines.find((l) => l.msg === "Request answered." && l.requestId === requestId);
      if (line) return line;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    throw new Error("No line for the request.");
  };
  const value = async (name, labels = {}) => {
    const found = (await (await metrics.getSingleMetric(name)).get()).values.filter((v) => Object.entries(labels).every(([k, x]) => v.labels[k] === x));
    return found.reduce((sum, v) => sum + v.value, 0);
  };

  await t.test("AC-PLT-013 the ID the browser gets is in the log line, the audit entry and the trace", async () => {
    fresh();
    const made = await call("POST", "/api/v1/workspaces/{workspaceId}/companies", { path: `/api/v1/workspaces/${ws.id}/companies`, as: owner, body: { name: "Harbor Ice" }, headers: { "Idempotency-Key": "a" } });
    assert.equal(made.status, 201);
    const requestId = made.headers.get("x-request-id");
    const { time, durationMs, ...line } = await lineOf(requestId);
    assert.ok(time && durationMs >= 0);
    assert.deepEqual(line, {
      level: "info", service: "api", msg: "Request answered.", requestId, userId: owner.id, workspaceId: ws.id, membershipId: ws.memberships[0],
      route: "/api/v1/workspaces/:workspaceId/companies", method: "POST", status: 201,
    });
    const { rows } = await admin.query("select request_id from audit_logs where entity_id = $1", [made.body.data.id]);
    assert.deepEqual(rows, [{ request_id: requestId }]);
    const spans = exporter.getFinishedSpans();
    const root = spans.find((s) => s.name === "POST /api/v1/workspaces/:workspaceId/companies");
    assert.equal(root.attributes["folio.request_id"], requestId);
    assert.ok(spans.some((s) => s.name === "db.transaction") && spans.some((s) => s.name === "db.query"));
    assert.ok(spans.every((s) => s.spanContext().traceId === root.spanContext().traceId), "one trace");
    const refused = await call("GET", "/api/v1/workspaces/{workspaceId}/companies/{companyId}", { path: `/api/v1/workspaces/${ws.id}/companies/${ws.id}`, as: owner });
    assert.equal(refused.body.error.requestId, refused.headers.get("x-request-id"));
    assert.equal((await lineOf(refused.body.error.requestId)).errorCode, "NOT_FOUND");
  });

  await t.test("a password, a token, an email and a note reach no log, metric or span", async () => {
    fresh();
    const secrets = ["correct-horse-battery", "T".repeat(43), "casey.secret@example.test", "casey.secret", "Likes blue boats", "Caseyname", owner.cookie.split("=")[1]];
    const [password, token, email, , note, name] = secrets;
    const answers = [
      await call("POST", "/api/v1/auth/login", { body: { email, password } }),
      await call("POST", "/api/v1/auth/register", { body: { name, email, password } }),
      await call("POST", "/api/v1/auth/verify", { body: { token } }),
      await call("POST", "/api/v1/auth/reset-password", { body: { token, password } }),
      await call("POST", "/api/v1/invitations/preview", { as: owner, body: { token } }),
      await call("POST", "/api/v1/workspaces/{workspaceId}/contacts", { path: `/api/v1/workspaces/${ws.id}/contacts`, as: owner, body: { lastName: name, email }, headers: { "Idempotency-Key": "b" } }),
      await call("GET", "/api/v1/workspaces/{workspaceId}/contacts", { path: `/api/v1/workspaces/${ws.id}/contacts?q=${encodeURIComponent(email)}`, as: owner }),
      await call("GET", "/api/v1/nothing", { path: `/api/v1/nothing/${token}?email=${email}`, contract: false }),
      await call("POST", "/api/v1/workspaces/{workspaceId}/contacts", { path: `/api/v1/workspaces/${ws.id}/contacts`, as: owner, body: { lastName: name, email }, headers: { "Idempotency-Key": "c" } }),
    ];
    const contact = answers[5].body.data.id;
    answers.push(await call("POST", "/api/v1/workspaces/{workspaceId}/activities", { path: `/api/v1/workspaces/${ws.id}/activities`, as: owner, body: { type: "NOTE", subject: "Call", description: note, target: { type: "contact", id: contact } }, headers: { "Idempotency-Key": "d" } }));
    for (const answer of answers) await lineOf(answer.headers.get("x-request-id"));
    assert.deepEqual(answers.map((a) => a.status), [401, 201, 400, 400, 400, 201, 200, 404, 409, 201]);
    const spans = exporter.getFinishedSpans().map((s) => ({ name: s.name, attributes: s.attributes, events: s.events, status: s.status }));
    assert.ok(spans.length > 20 && lines.length >= 10);
    const recorded = { logs: JSON.stringify(lines), metrics: await metrics.metrics(), spans: JSON.stringify(spans) };
    for (const [where, text] of Object.entries(recorded)) {
      for (const secret of secrets) assert.ok(!text.includes(secret), `${secret} in ${where}`);
      assert.ok(!/cookie|csrf-token|select |insert /i.test(text.replaceAll("/auth/csrf", "")), where);
    }
  });

  await t.test("metrics count requests by route template, refused sign-ins, limits and database work", async () => {
    const text = await metrics.metrics();
    assert.match(text, /folio_http_requests_total\{[^}]*route="\/api\/v1\/workspaces\/:workspaceId\/companies"[^}]*status_class="2xx"/);
    assert.match(text, /route="unmatched"[^}]*status_class="4xx"/);
    assert.ok(!/[0-9a-f]{8}-[0-9a-f]{4}-/.test(text), "no IDs");
    assert.ok((await value("folio_auth_failures_total", { reason: "unauthorized" })) >= 1);
    assert.match(text, /folio_db_query_duration_seconds_count\{[^}]*module="customers"/);
    assert.match(text, /folio_db_query_duration_seconds_count\{[^}]*module="identity"/);
    assert.match(text, /folio_db_pool_connections\{[^}]*state="waiting"[^}]*\} 0/);
    assert.deepEqual(await (async () => { const db = new Database(); try { const all = await Promise.all(Array.from({ length: 9 }, () => db.run({}, async (tx) => { await tx.execute("select pg_sleep(0.1)"); return db.connections().waiting; }))); return Math.max(...all) >= 1 && all.at(-1) === 0; } finally { await db.onApplicationShutdown(); } })(), true, "waiting beyond the pool's size is seen, and ends");
    assert.match(text, /folio_ready(\{[^}]*\})? 1/);
    await redisCommand("SET", `api:user:${owner.id}`, "100000", "EX", "60");
    const refused = await call("GET", "/api/v1/workspaces", { as: owner });
    assert.equal(refused.status, 429);
    assert.equal(await value("folio_rate_limit_rejections_total", { limit: "api-user" }), 1);
    assert.equal((await lineOf(refused.headers.get("x-request-id"))).errorCode, "RATE_LIMITED");
    await redisCommand("DEL", `api:user:${owner.id}`);
  });

  await t.test("a defect answers 500 in the standard form, and its text stays out of the answer and the logs", async (t) => {
    const service = app.get(Workspaces);
    t.mock.method(service, "listMine", async () => { throw new TypeError("duplicate key (email)=(casey.secret@example.test)"); });
    fresh();
    const res = await fetch(`${base}/api/v1/workspaces`, { headers: { Cookie: owner.cookie } });
    const body = await res.json();
    assert.equal(res.status, 500);
    assert.deepEqual(body, { error: { code: "INTERNAL_ERROR", message: "Something went wrong. Please try again.", requestId: res.headers.get("x-request-id") } });
    const line = await lineOf(body.error.requestId);
    assert.deepEqual([line.level, line.status, line.errorCode], ["error", 500, "TypeError"]);
    assert.ok(lines.some((l) => l.msg === "Unexpected error in a request." && l.requestId === body.error.requestId));
    assert.ok(!JSON.stringify(lines).includes("casey.secret"));
    assert.equal(exporter.getFinishedSpans().find((s) => s.name === "GET /api/v1/workspaces").status.code, 2);
  });

  await t.test("a path that does not exist answers 404 in the standard form; probes are not logged", async () => {
    fresh();
    const res = await fetch(`${base}/api/v1/none`);
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error.code, "NOT_FOUND");
    assert.equal((await fetch(`${base}/api/v1/health/live`)).status, 200);
    await lineOf(res.headers.get("x-request-id"));
    assert.ok(!JSON.stringify(lines).includes("health"));
  });

  await t.test("the metrics have a port of their own; the public one does not know them, and a taken port stops nothing", async () => {
    const server = await serveMetrics("127.0.0.1", await freePort(), assert.fail);
    const port = server.address().port;
    try {
      const own = await fetch(`http://127.0.0.1:${port}/metrics`);
      assert.equal(own.status, 200);
      assert.match(own.headers.get("content-type"), /^text\/plain/);
      assert.match(await own.text(), /^# HELP folio_/m);
      for (const path of ["/", "/api/v1/workspaces", "/metrics?x=1"]) assert.equal((await fetch(`http://127.0.0.1:${port}${path}`)).status, 404);
      assert.equal((await fetch(`http://127.0.0.1:${port}/metrics`, { method: "POST" })).status, 404);
      assert.equal((await fetch(`${base}/metrics`)).status, 404);
      const failures = [];
      assert.equal(await serveMetrics("127.0.0.1", port, (error) => failures.push(error.code)), undefined);
      assert.deepEqual(failures, ["EADDRINUSE"]);
    } finally {
      server.close();
    }
  });

  await t.test("an event nobody relays makes the backlog grow old; the worker clears it and reports its queues", async (t) => {
    const { rows: [before] } = await admin.query("select count(*)::int as n from outbox_events where status = 'PENDING'");
    await admin.query("update outbox_events set occurred_at = now() - interval '10 minutes' where status = 'PENDING'");
    assert.ok(before.n > 0, "the steps above left events");
    const backlog = await app.get(OutboxRelay).backlog();
    assert.equal(backlog.pending, before.n);
    assert.ok(backlog.oldestSeconds > 590 && backlog.oldestSeconds < 700, `${backlog.oldestSeconds} s`);

    process.env.WORKER_HEALTH_PORT = String(await freePort());
    const worker = await startWorker({ relayIntervalMs: 100, retryBaseMs: 10 });
    // Also when a check below fails: a worker left running would keep this process alive for ever.
    t.after(() => worker.close().catch(() => {}));
    const scrape = async () => (await fetch(`http://127.0.0.1:${worker.healthPort()}/metrics`)).text();
    let text = "";
    // The worker counts as ready once the round that empties the outbox has ended, a moment after the outbox is empty.
    const settled = () => /folio_outbox_pending\{service="worker"\} 0/.test(text) && /folio_ready\{service="worker"\} 1/.test(text);
    for (let i = 0; i < 100 && !settled(); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      text = await scrape();
    }
    assert.match(text, /folio_outbox_pending\{service="worker"\} 0/);
    assert.match(text, /folio_outbox_oldest_pending_seconds\{service="worker"\} 0/);
    assert.match(text, /folio_queue_waiting\{[^}]*queue="events"[^}]*\} \d+/);
    assert.match(text, /folio_queue_oldest_waiting_seconds\{[^}]*queue="jobs"[^}]*\} 0/);
    assert.match(text, /folio_ready\{service="worker"\} 1/);
    const handled = () => lines.find((l) => l.msg === "Event handled.");
    for (let i = 0; i < 100 && !handled(); i += 1) await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(handled()?.service, "worker", "the worker's lines name it");
    assert.ok(handled().eventId);
    for (const handler of worker.get(EventHandlers).all()) assert.ok(text.includes(`handler="${handler.name}"`), `${handler.name} starts at zero`);

    // A gauge whose source fails has no value, instead of an old or a false one.
    t.mock.method(OutboxRelay.prototype, "backlog", async () => { throw new Error("down"); });
    text = await scrape();
    assert.match(text, /folio_queue_waiting/);
    assert.ok(!/^folio_outbox_(pending|oldest_pending_seconds)\b.* \d/m.test(text), text.match(/^folio_outbox.*/gm)?.join("\n"));
    t.mock.restoreAll();
    await worker.close();
    assert.ok(!(await metrics.metrics()).includes("folio_outbox"), "a stopped worker reads nothing any more");
  });

  await t.test("a handler that gives up and an email that is refused are counted", async (t) => {
    const handlers = app.get(EventHandlers);
    const queues = app.get(JobQueues);
    const worker = await startWorker({ relayIntervalMs: 100, retryBaseMs: 10 });
    t.after(() => worker.close());
    const { rows: [event] } = await admin.query("select id, type, version, workspace_id from outbox_events limit 1");
    const broken = { name: "test.broken", type: event.type, version: event.version, handle: async () => { throw new Error("casey.secret@example.test"); } };
    worker.get(EventHandlers).register(broken);
    assert.equal(handlers.named("test.broken"), undefined);
    fresh();
    await queues.addEvent({ eventId: event.id, handler: "test.broken", workspaceId: event.workspace_id });
    for (let i = 0; i < 100 && !(await value("folio_handler_failures_total", { handler: "test.broken" })); i += 1) await new Promise((r) => setTimeout(r, 100));
    assert.equal(await value("folio_handler_failures_total", { handler: "test.broken" }), 1, "once, not once per attempt");
    const gaveUp = lines.find((l) => l.msg === "Event handler gave up.");
    assert.equal(gaveUp.eventId, event.id);
    assert.ok(!JSON.stringify(lines).includes("casey.secret"));

    const port = process.env.MAILPIT_PORT;
    process.env.MAILPIT_PORT = "1";
    t.after(() => { process.env.MAILPIT_PORT = port; });
    await assert.rejects(app.get(MailSender).send({ to: "a@example.test", subject: "s", text: "t", html: "h", purpose: "test.mail" }));
    assert.equal(await value("folio_email_send_failures_total", { purpose: "test.mail" }), 1);
  });

  await t.test("the real API process writes JSON lines, serves metrics on the internal port only and sends traces to its collector", async () => {
    const probe = createServer();
    const port = await listening(probe);
    await new Promise((resolve) => probe.close(resolve));
    const root = fileURLToPath(new URL("../../../", import.meta.url));
    const traces = [];
    const collector = createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c)).on("end", () => {
        traces.push(`${req.url} ${Buffer.concat(chunks)}`);
        res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
      });
    });
    const OTEL_EXPORTER_OTLP_ENDPOINT = `http://127.0.0.1:${await listening(collector)}`;
    const child = spawn(process.execPath, ["apps/api/dist/main.js"], { cwd: root, env: { ...process.env, API_PORT: String(await freePort()), METRICS_PORT: String(port), OTEL_EXPORTER_OTLP_ENDPOINT } });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    try {
      for (let i = 0; i < 200 && !/listening at/.test(out); i += 1) await new Promise((r) => setTimeout(r, 100));
      const url = /listening at (http:\S+)/.exec(out)?.[1];
      assert.ok(url, out);
      const id = (await fetch(`${url}/api/v1/workspaces?email=casey.secret`)).headers.get("x-request-id");
      assert.match(await (await fetch(`http://127.0.0.1:${port}/metrics`)).text(), /folio_http_requests_total\{[^}]*service="api"[^}]*\} 1/);
      assert.equal((await fetch(`${url}/metrics`)).status, 404);
      for (let i = 0; i < 50 && !out.includes(id); i += 1) await new Promise((r) => setTimeout(r, 100));
      const line = JSON.parse(out.split("\n").find((l) => l.includes(id)));
      assert.deepEqual([line.service, line.route, line.status, line.errorCode], ["api", "/api/v1/workspaces", 400, "INVALID_INPUT"]);
      assert.ok(!out.includes("casey.secret"));

      // A tenth of the traces: none of 150 is as likely as one in seven million.
      for (let i = 0; i < 150; i += 1) await (await fetch(`${url}/api/v1/workspaces?email=casey.secret`)).text();
      for (let i = 0; i < 100 && !traces.length; i += 1) await new Promise((r) => setTimeout(r, 100));
      assert.match(traces[0] ?? "", /^\/v1\/traces .*folio-api.*GET \/api\/v1\/workspaces/s);
      assert.ok(!traces.join("").includes("casey.secret"));
      collector.closeAllConnections();
      await new Promise((resolve) => collector.close(resolve));
      const started = Date.now();
      for (let i = 0; i < 100; i += 1) assert.equal((await fetch(`${url}/api/v1/health/live`)).status, 200);
      assert.ok(Date.now() - started < 5000, "a missing collector holds up nothing");
    } finally {
      collector.close();
      child.kill();
      await once(child, "close");
    }
  });
});
