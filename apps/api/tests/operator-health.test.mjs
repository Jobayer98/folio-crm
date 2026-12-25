import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { HealthMonitor, HealthRecords, JobQueues, MailFailed, MailSender, OperatorDatabase, SafeHttpError } from "../dist/platform/public.js";
import { SafeHttp } from "../dist/platform/safe-http.js";
import { countRequest, percentile, takeTraffic, giveBackTraffic } from "../dist/platform/traffic.js";
import { startConsole } from "./operator-stack.mjs";

const MINUTE = 60_000;
const DAY = 86_400_000;

test("requests are counted in buckets, and percentiles estimated from them", () => {
  takeTraffic();
  assert.equal(takeTraffic(), undefined, "nothing counted is nothing measured");
  for (const route of ["/api/v1/health/live", "/api/v1/operator/me", "/api/v1/workspaces/:workspaceId/signals"]) countRequest(route, 200, 5);
  assert.equal(takeTraffic(), undefined, "probes, the console and event streams do not count");
  countRequest("/api/v1/operators-guide", 200, 10);
  countRequest("unmatched", 404, 11);
  countRequest("/api/v1/x", 500, 99_999);
  const taken = takeTraffic();
  assert.deepEqual(taken, { requests: 3, errors: 1, durations: [1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1] });
  countRequest("/api/v1/x", 200, 1);
  giveBackTraffic(taken);
  assert.deepEqual(takeTraffic(), { requests: 4, errors: 1, durations: [2, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1] });

  const buckets = (...counts) => [...counts, ...new Array(11 - counts.length).fill(0)];
  assert.equal(percentile(buckets(), 0.5), null);
  assert.equal(percentile(buckets(10), 0.5), 5);
  assert.equal(percentile(buckets(0, 0, 0, 4), 1), 100);
  assert.equal(percentile(buckets(50, 0, 0, 0, 50), 0.95), 235);
  assert.equal(percentile([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3], 0.5), 10_000, "slower than the last bound is at least that");
});

// TC-OPS-008, health.
test("TC-OPS-008 system health and incidents", async (t) => {
  const { app, admin, count, redisContainer, operator, entries, user, workspace } = await startConsole(t, "folio_operator_health_test");
  const monitor = app.get(HealthMonitor);
  const viewer = await operator("Read-only Admin");
  const manager = await operator("Operations Admin", "Mina Hart");
  const health = async (range = "24h", who = viewer) => (await who.call("GET", "health", { path: `health?range=${range}` })).body.data;
  const part = (data, id) => data.components.find((component) => component.id === id);
  const states = async () => Object.fromEntries((await health()).components.map(({ id, state }) => [id, state]));
  const clear = () => admin.query("truncate health_samples, health_traffic, incident_updates, incidents");
  /** A database or Redis client whose call fails until it is put back. */
  const breaking = async (target, name, error, work) => {
    const own = Object.getOwnPropertyDescriptor(target, name);
    target[name] = async () => {
      throw error;
    };
    try {
      return await work();
    } finally {
      if (own) Object.defineProperty(target, name, own);
      else delete target[name];
    }
  };

  await t.test("AC-OPS-036: without measurements everything is unknown, and no figure is invented", async () => {
    const data = await health();
    assert.equal(data.status, "UNKNOWN");
    assert.equal(data.checkedAt, null);
    assert.deepEqual(data.components.map(({ id }) => id), ["api", "web", "postgres", "redis", "workers", "email", "webhooks"]);
    for (const component of data.components) {
      assert.equal(component.state, "UNKNOWN");
      assert.equal(component.availability, null);
      assert.equal(component.days.length, 90);
      assert.ok(component.days.every((day) => day.state === null && day.availability === null));
    }
    const { waitingJobs, deadJobs, ...metrics } = data.metrics;
    assert.deepEqual([waitingJobs, deadJobs], [0, 0], "the queues were asked");
    assert.deepEqual(metrics, { availability: null, requests: 0, latencyP50: null, latencyP95: null, errorRate: null, deliveries: 0, deliverySuccess: null, emails: 0, emailSuccess: null });
    assert.ok(data.series.every((point) => point.p50 === null && point.p95 === null && point.errorRate === null && point.requests === 0));
  });

  await t.test("AC-OPS-036: a component that stopped shows as down, and what cannot be checked stays unknown", async () => {
    await monitor.seen("api");
    await monitor.round("api", null);
    assert.deepEqual(await states(), { api: "OPERATIONAL", web: "UNKNOWN", postgres: "OPERATIONAL", redis: "OPERATIONAL", workers: "DOWN", email: "UNKNOWN", webhooks: "OPERATIONAL" });
    assert.equal(part(await health(), "workers").errorCode, "NO_SIGN_OF_LIFE");
    assert.equal((await health()).status, "DOWN");

    await monitor.seen("worker");
    await monitor.round("api", null);
    assert.equal((await states()).workers, "OPERATIONAL");
    assert.equal((await health()).status, "UNKNOWN", "not everything was measured");

    // A job that waited too long means the workers do not keep up.
    const queue = app.get(JobQueues).queue("jobs");
    await queue.add("engagement.reminder", {}, { jobId: "late", timestamp: Date.now() - 6 * MINUTE });
    await monitor.round("api", null);
    assert.deepEqual([part(await health(), "workers").state, part(await health(), "workers").errorCode], ["DEGRADED", "JOBS_LATE"]);
    await (await queue.getJob("late")).remove();
  });

  await t.test("the web app is measured at its public address only, and a refusal by the safe client says nothing", async () => {
    const http = app.get(SafeHttp);
    const answers = [
      [async () => ({ status: 200 }), "OPERATIONAL", null], [async () => ({ status: 307 }), "OPERATIONAL", null], [async () => ({ status: 502 }), "DOWN", "HTTP_502"],
      ...["TIMEOUT", "UPSTREAM_ERROR"].map((code) => [async () => { throw new SafeHttpError(code); }, "DOWN", code]),
      ...["ADDRESS_DENIED", "HOST_NOT_ALLOWED", "THROTTLED"].map((code) => [async () => { throw new SafeHttpError(code); }, undefined]),
      [async () => { throw new Error("Redis is away"); }, undefined],
    ];
    try {
      for (const [request, state, code] of answers) {
        http.request = request;
        const web = (await monitor.measure("api")).find(({ component }) => component === "web");
        assert.deepEqual([web?.state, web?.errorCode], [state, code]);
      }
    } finally {
      delete http.request;
    }
  });

  await t.test("only the worker checks the email provider, and records its code, never its message", async () => {
    const mail = app.get(MailSender);
    const email = async (process) => (await monitor.measure(process)).find(({ component }) => component === "email");
    assert.equal(await email("api"), undefined);
    mail.verify = async () => {};
    assert.equal((await email("worker")).state, "OPERATIONAL");
    mail.verify = async () => { throw new MailFailed("550 pat@example.test refused", "MAIL_EAUTH"); };
    const failed = await email("worker");
    assert.deepEqual([failed.state, failed.errorCode], ["DOWN", "MAIL_EAUTH"]);
    assert.ok(!JSON.stringify(failed).includes("pat@"));
    delete mail.verify;
  });

  await t.test("webhook processing is judged by the deliveries of the last hour", async () => {
    const owner = await user("Hook Owner");
    const ws = await workspace("Hook Co", [{ user: owner, role: "OWNER" }]);
    const add = (status, minutes, times = 1) => admin.query(
      `insert into inbound_deliveries (workspace_id, source, external_id, status, error_code, payload_expires_at, received_at, processed_at)
       select $1, 'hook.custom-webhook', gen_random_uuid()::text, $2::text, case when $2::text = 'FAILED' then 'PROCESSING_FAILED' end, now(), now() - make_interval(mins => $3), case when $2::text <> 'RECEIVED' then now() - make_interval(mins => $3) end from generate_series(1, $4)`,
      [ws.id, status, minutes, times]);
    const judged = async () => {
      const found = (await monitor.measure("api")).find(({ component }) => component === "webhooks");
      return [found.state, found.errorCode];
    };
    await add("RECEIVED", 14);
    await add("FAILED", 61, 9);
    assert.deepEqual(await judged(), ["OPERATIONAL", null], "recent ones may wait, and old failures are over");
    await add("PROCESSED", 5, 10);
    await add("FAILED", 5, 1);
    assert.deepEqual(await judged(), ["OPERATIONAL", null], "one of eleven");
    await add("FAILED", 5, 1);
    assert.deepEqual(await judged(), ["DEGRADED", "DELIVERIES_FAIL"]);
    await add("FAILED", 5, 8);
    assert.deepEqual(await judged(), ["DOWN", "DELIVERIES_FAIL"]);
    await admin.query("delete from inbound_deliveries where status = 'FAILED'");
    await add("RECEIVED", 16);
    assert.deepEqual(await judged(), ["DEGRADED", "DELIVERIES_LATE"]);
    const { deliveries, deliverySuccess } = (await health()).metrics;
    assert.deepEqual([deliveries, deliverySuccess], [10, 100]);
    await admin.query("delete from inbound_deliveries");
  });

  await t.test("a measurement is current for eleven minutes; after that the state is unknown again", async () => {
    await clear();
    const sample = (minutes, state) => admin.query("insert into health_samples (component, state, checked_at) values ('api', $1, now() - make_interval(secs => $2))", [state, minutes * 60]);
    await sample(11.2, "OPERATIONAL");
    const old = part(await health(), "api");
    assert.equal(old.state, "UNKNOWN");
    assert.ok(old.checkedAt, "it says when the last check was");
    await sample(10.5, "DEGRADED");
    assert.equal(part(await health(), "api").state, "DEGRADED");
  });

  await t.test("AC-OPS-037: availability, latency, errors and the 90-day strip match the measurements of each range", async () => {
    await clear();
    const today = Math.floor(Date.now() / DAY) * DAY;
    const samples = (daysAgo, states) => admin.query(
      "insert into health_samples (component, state, checked_at, slot) select 'api', s, $1::timestamptz + n * interval '5 minutes', $1::timestamptz + n * interval '5 minutes' from unnest($2::text[]) with ordinality u(s, n)",
      [new Date(today - daysAgo * DAY), states]);
    const [good, slow, down] = ["OPERATIONAL", "DEGRADED", "DOWN"];
    await samples(90, [down, down]); // the day before the strip begins
    await samples(89, [good, good]);
    await samples(40, [good, slow, good, good]);
    await samples(2, [good, slow, down, good]);
    // One somebody asked for is not part of the regular measurements.
    await admin.query("insert into health_samples (component, state, checked_at) values ('api', 'DOWN', $1)", [new Date(today - 40 * DAY)]);
    const api = part(await health(), "api");
    const day = (ago) => api.days.find((entry) => entry.day === new Date(today - ago * DAY).toISOString().slice(0, 10));
    assert.equal(api.days[0].day, new Date(today - 89 * DAY).toISOString().slice(0, 10));
    assert.equal(api.days[89].day, new Date(today).toISOString().slice(0, 10));
    assert.deepEqual([day(89).state, day(40).state, day(2).state, day(3).state], [good, slow, down, null]);
    assert.deepEqual([day(40).availability, day(2).availability], [100, 75]);
    assert.equal(api.availability, 90, "nine of ten checks");
    assert.equal((await health()).metrics.availability, 90);

    const now = Date.now();
    const traffic = (ago, requests, errors, durations) => admin.query("insert into health_traffic (measured_at, requests, errors, durations) values ($1, $2, $3, $4)", [new Date(now - ago), requests, errors, [...durations, ...new Array(11 - durations.length).fill(0)]]);
    await traffic(0, 10, 1, [10]); // two processes in the same minute
    await traffic(0, 10, 0, [0, 0, 0, 10]);
    await traffic(3 * DAY, 20, 4, [0, 0, 0, 0, 20]);
    await traffic(20 * DAY, 60, 0, [60]);
    await traffic(31 * DAY, 1000, 1000, [1000]);
    const [one, week, month] = [await health("24h"), await health("7d"), await health("30d")];
    assert.deepEqual([one.series.length, week.series.length, month.series.length], [24, 28, 30]);
    assert.deepEqual([one, week, month].map(({ metrics }) => [metrics.requests, metrics.errorRate]), [[20, 5], [40, 12.5], [100, 5]]);
    const last = one.series.at(-1);
    assert.deepEqual([last.requests, last.errorRate, last.p50, last.p95], [20, 5, 10, 95]);
    assert.equal(one.series.filter((point) => point.p95 !== null).length, 1, "hours without requests stay empty");
    assert.equal(week.series.filter((point) => point.requests > 0).length, 2);
    for (const { series } of [one, week, month]) assert.ok(series.every((point, index) => index === 0 || point.at > series[index - 1].at));
    assert.equal((await viewer.call("GET", "health", { path: "health?range=90d" })).status, 400);
  });

  await t.test("requests of the CRM are stored once a minute, and kept when the database is away", async () => {
    await clear();
    takeTraffic();
    await fetch(`${await app.getUrl()}/api/v1/auth/me`);
    const records = app.get(OperatorDatabase);
    await breaking(records, "run", new Error("away"), () => assert.rejects(monitor.storeTraffic()));
    await fetch(`${await app.getUrl()}/api/v1/auth/me`);
    await monitor.storeTraffic();
    assert.deepEqual((await admin.query("select requests, errors from health_traffic")).rows, [{ requests: 2, errors: 0 }]);
    await monitor.storeTraffic();
    assert.equal(await count("select count(*) from health_traffic"), 1, "a quiet minute stores nothing");
  });

  /** One round per given minute, in which PostgreSQL answers or not. */
  const start = Date.now() - 60 * MINUTE;
  const round = async (minute, up) => {
    const at = new Date(start + minute * MINUTE);
    const run = () => monitor.round("api", at, at);
    const database = monitor.database;
    return up ? run() : breaking(database, "ping", Object.assign(new Error("secret host"), { code: "ECONNREFUSED" }), run);
  };
  const incidentRows = async () => (await admin.query("select * from incidents where component = 'postgres' order by started_at")).rows;

  await t.test("two failed checks open an incident, one good check watches it, and the second closes it", async () => {
    await clear();
    await round(0, true);
    await round(5, false);
    assert.equal((await incidentRows()).length, 0, "one failure can be chance");
    await round(10, false);
    let [incident] = await incidentRows();
    assert.equal(incident.status, "INVESTIGATING");
    assert.equal(incident.started_at.getTime(), start + 5 * MINUTE, "it began with the first failure");
    await round(15, false);
    await round(20, true);
    assert.equal((await incidentRows())[0].status, "MONITORING");
    await round(25, false);
    assert.equal((await incidentRows())[0].status, "INVESTIGATING", "the good one was chance");
    await round(30, true);
    await round(35, true);
    [incident] = await incidentRows();
    assert.deepEqual([incident.status, incident.resolved_at.getTime()], ["RESOLVED", start + 35 * MINUTE]);
    const { body } = await viewer.call("GET", "incidents/{incidentId}", { path: `incidents/${incident.id}` });
    assert.deepEqual(body.data.updates.map(({ status }) => status), ["INVESTIGATING", "MONITORING", "INVESTIGATING", "MONITORING", "RESOLVED"]);
    assert.equal(body.data.title, "PostgreSQL is not answering");
    const list = async (query) => (await viewer.call("GET", "incidents", { path: `incidents?${query}` })).body;
    const mine = (page) => page.data.filter(({ component }) => component === "postgres").map(({ status }) => status);
    assert.deepEqual([mine(await list("status=resolved")), mine(await list("status=open"))], [["RESOLVED"], []]);
    assert.equal((await viewer.call("GET", "incidents/{incidentId}", { path: `incidents/${randomUUID()}` })).status, 404);
    assert.equal((await viewer.call("GET", "incidents", { path: "incidents?status=new" })).status, 400);
  });

  await t.test("processes that check at the same time store a slot once and open one incident", async () => {
    await clear();
    for (const minute of [0, 5]) {
      const at = new Date(start + minute * MINUTE);
      await breaking(monitor.database, "ping", new Error("away"), () => Promise.all(Array.from({ length: 4 }, () => monitor.round("api", at, at))));
    }
    assert.equal(await count("select count(*) from health_samples where component = 'postgres'"), 2);
    assert.equal((await incidentRows()).length, 1);
    assert.ok((await health()).openIncidents.some(({ component }) => component === "postgres"));
  });

  await t.test("two failures far apart are not in a row", async () => {
    await clear();
    await round(0, false);
    await round(20, false);
    assert.equal((await incidentRows()).length, 0);
  });

  await t.test("AC-OPS-036: an outage of the database itself is stored once it is back", async () => {
    await clear();
    const records = app.get(OperatorDatabase);
    await breaking(records, "run", new Error("away"), async () => {
      await assert.rejects(round(0, false));
      await assert.rejects(round(5, false));
    });
    assert.equal(await count("select count(*) from health_samples"), 0);
    await round(10, true);
    assert.deepEqual((await admin.query("select state from health_samples where component = 'postgres' order by checked_at")).rows.map(({ state }) => state), ["DOWN", "DOWN", "OPERATIONAL"]);
    assert.equal((await incidentRows())[0].status, "MONITORING");
  });

  await t.test("run checks: needs the permission, is logged, counts towards no incident", async () => {
    await clear();
    assert.equal((await viewer.call("POST", "health/checks")).status, 403);
    assert.equal((await viewer.call("POST", "health/checks")).code, "OPERATOR_FORBIDDEN");
    await breaking(monitor.database, "ping", new Error("away"), async () => {
      for (let i = 0; i < 3; i += 1) assert.equal((await manager.call("POST", "health/checks")).status, 204);
      assert.equal(part(await health(), "postgres").state, "DOWN");
    });
    assert.equal(await count("select count(*) from incidents"), 0);
    const logged = await entries("action = 'health.check'");
    assert.equal(logged.length, 3);
    assert.equal(logged[0].operator_name, "Mina Hart");
    assert.equal(logged[0].details.postgres, "DOWN");
    assert.equal((await manager.call("POST", "health/checks", { body: { a: 1 } })).status, 400);
  });

  await t.test("old measurements are removed after 90 days, incidents stay", async () => {
    await clear();
    await admin.query("insert into health_samples (component, state, checked_at) values ('api', 'DOWN', now() - interval '92 days'), ('api', 'DOWN', now() - interval '90 days')");
    await admin.query("insert into health_traffic (measured_at, requests, errors, durations) select now() - d * interval '1 day', 1, 0, array_fill(0, array[11]) from unnest(array[36, 34]) d");
    await admin.query("insert into incidents (component, title, status, started_at, resolved_at) values ('api', 'Old', 'RESOLVED', now() - interval '3 years', now() - interval '3 years')");
    const { Purges } = await import("../dist/platform/public.js");
    await app.get(Purges).run();
    assert.equal(await count("select count(*) from health_samples"), 1);
    assert.equal(await count("select count(*) from health_traffic"), 1);
    assert.equal(await count("select count(*) from incidents"), 1);
    assert.ok(app.get(HealthRecords));
  });

  await t.test("AC-OPS-036: with Redis stopped it is down, and nobody claims to know about the processes", async () => {
    await clear();
    await redisContainer.stop({ timeout: 0 });
    const found = Object.fromEntries((await monitor.round("api", null)).map(({ component, state }) => [component, state]));
    assert.deepEqual(found, { postgres: "OPERATIONAL", redis: "DOWN", webhooks: "OPERATIONAL" });
    const seen = await states();
    assert.deepEqual([seen.redis, seen.api, seen.workers], ["DOWN", "UNKNOWN", "UNKNOWN"]);
    const { waitingJobs, deadJobs, emailSuccess } = (await health()).metrics;
    assert.deepEqual([waitingJobs, deadJobs, emailSuccess], [null, null, null]);
    assert.equal((await viewer.call("GET", "jobs")).status, 503);
  });
});
