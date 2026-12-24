import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { sql } from "drizzle-orm";
import { replayEvent } from "../dist/operations/replay.js";
import {
  Database, EventConsumer, EventHandlers, EventNotFound, JobQueues, MailSender, OutboxRelay, WorkRefused, outbox,
} from "../dist/platform/public.js";
import { retryDelay } from "../dist/platform/queues.js";
import { startWorker } from "../dist/worker.js";
import { startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const pg = createRequire(new URL("../../../packages/database/package.json", import.meta.url))("pg");
const HOUR = 3_600_000;

/** Waits for a condition on the database or the queue; says what was awaited when it never comes. */
async function until(what, check, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) assert.fail(`Never happened: ${what}`);
    await delay(50);
  }
}

test("retry delays double from 5 seconds to a cap of 5 minutes, with at most a fifth of jitter", () => {
  for (const [made, base] of [[1, 5_000], [2, 10_000], [3, 20_000], [4, 40_000], [7, 300_000], [50, 300_000]]) {
    for (let i = 0; i < 50; i += 1) {
      const value = retryDelay(made);
      assert.ok(value >= base && value <= base * 1.2, `attempt ${made}: ${value}`);
    }
  }
});

// TC-PLT-007 and TC-PLT-008 (Platform §7). The worker runs in this process with its relay and reconciliation idle, so
// each test decides when a round happens; the Redis outage test uses a worker with the real relay interval.
test("TC-PLT-007, TC-PLT-008 relay, consumers, failures and replay against PostgreSQL and Redis", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { admin, user, workspace, count, redisCommand, redisContainer, cleanup, exec } = await startStack(t, "folio_events_test");
  const owner = await user("Sam Lee");
  const a = await workspace("Northwind", [{ user: owner, role: "OWNER" }]);
  const b = await workspace("Fabrikam", [{ user: owner, role: "OWNER" }]);

  const idle = { relayIntervalMs: HOUR, reconcileIntervalMs: HOUR, retryBaseMs: 60 };
  let worker = await startWorker(idle);
  cleanup.push(() => worker?.close());
  const database = worker.get(Database);
  const handlers = worker.get(EventHandlers);
  const relay = worker.get(OutboxRelay);
  const consumer = worker.get(EventConsumer);
  const queues = worker.get(JobQueues);
  const mail = worker.get(MailSender);

  const produce = (ws, type, payload = {}) =>
    database.run({ workspaceId: ws.id }, (tx) => outbox.add(tx, { type, version: 1, payload, actorMembershipId: ws.memberships[0] }));
  const row = async (id) => (await admin.query("select * from outbox_events where id = $1", [id])).rows[0];
  const teams = (name) => count("select count(*) from teams where name = $1", [name]);
  const markers = (id) => count("select count(*) from processed_events where event_id = $1", [id]);
  const failures = async (id) => (await admin.query("select * from event_handler_failures where event_id = $1", [id])).rows;
  const job = (id, handler) => queues.queue("events").getJob(`${id}.${handler}`);
  /** A handler whose effect is one team named after the event. */
  const addTeam = (name, type, before = async () => {}) => handlers.register({
    name, type, version: 1,
    async handle(tx, event) {
      await before(event);
      await tx.execute(sql`insert into teams (workspace_id, name) values (nullif(current_setting('app.workspace_id', true), '')::uuid, ${event.id})`);
    },
  });

  await t.test("a committed event reaches each of its handlers once and is then published", async () => {
    addTeam("test.first", "test.plain");
    const seen = [];
    handlers.register({ name: "test.second", type: "test.plain", version: 1, handle: async (_tx, event) => { seen.push(event); } });
    handlers.register({ name: "test.later-version", type: "test.plain", version: 2, handle: async () => assert.fail("wrong version") });
    const id = await produce(a, "test.plain", { n: 7 });
    assert.equal((await row(id)).status, "PENDING");
    assert.equal(await relay.relayOnce(), 1);
    await until("both markers", async () => (await markers(id)) === 2);
    assert.equal(await teams(id), 1);
    assert.deepEqual(seen.map((e) => [e.id, e.workspaceId, e.payload]), [[id, a.id, { n: 7 }]]);
    const stored = await row(id);
    assert.equal(stored.status, "PUBLISHED");
    assert.equal(stored.lease_until, null);
    assert.equal(stored.publish_attempts, 1);
    assert.equal(await relay.relayOnce(), 0, "nothing is left");
  });

  await t.test("an event nobody handles is published and leaves no job", async () => {
    const id = await produce(a, "test.unheard");
    assert.equal(await relay.relayOnce(), 1);
    assert.equal((await row(id)).status, "PUBLISHED");
    assert.equal(await markers(id), 0);
  });

  await t.test("two relays at once never claim the same event", async () => {
    const ids = await Promise.all(Array.from({ length: 20 }, () => produce(a, "test.unheard")));
    const claimed = await Promise.all([relay.relayOnce(), relay.relayOnce()]);
    assert.equal(claimed[0] + claimed[1], 20);
    const { rows } = await admin.query("select publish_attempts, status from outbox_events where id = any($1)", [ids]);
    assert.ok(rows.every((r) => r.publish_attempts === 1 && r.status === "PUBLISHED"));
  });

  await t.test("AC-PLT-017: a relay that dies between queuing and marking repeats the event without a second effect", async () => {
    addTeam("test.crash", "test.crash");
    const id = await produce(a, "test.crash");
    const dying = new OutboxRelay({ db: relay.database.db }, handlers, {
      addEvent: async (data) => {
        await queues.addEvent(data);
        throw new Error("process killed");
      },
    });
    await assert.rejects(dying.relayOnce(), /process killed/);
    await until("the queued job ran", async () => (await markers(id)) === 1);
    assert.equal((await row(id)).status, "PENDING");
    assert.equal(await relay.relayOnce(), 0, "the lease holds");
    await admin.query("update outbox_events set lease_until = now() - interval '1 second' where id = $1", [id]);
    assert.equal(await relay.relayOnce(), 1);
    assert.equal((await row(id)).status, "PUBLISHED");
    // The queue may forget a finished job; the marker still stops a repeat.
    await (await job(id, "test.crash")).remove();
    await queues.addEvent({ eventId: id, handler: "test.crash", workspaceId: a.id });
    await until("the repeat finished", async () => (await (await job(id, "test.crash"))?.getState()) === "completed");
    assert.equal(await teams(id), 1);
    assert.equal(await markers(id), 1);
  });

  await t.test("AC-PLT-018: the same job twice at the same moment has one effect and one marker", async () => {
    addTeam("test.twice", "test.twice", () => delay(150));
    const id = await produce(a, "test.twice");
    const data = { eventId: id, handler: "test.twice", workspaceId: a.id };
    await Promise.all([consumer.consume(data), consumer.consume(data), consumer.consume(data)]);
    assert.equal(await teams(id), 1);
    assert.equal(await markers(id), 1);
  });

  await t.test("a handler that fails halfway leaves neither its effect nor a marker, and the retry completes", async () => {
    let calls = 0;
    handlers.register({
      name: "test.half", type: "test.half", version: 1,
      async handle(tx, event) {
        await tx.execute(sql`insert into teams (workspace_id, name) values (${event.workspaceId}::uuid, ${event.id})`);
        calls += 1;
        if (calls === 1) throw new Error("halfway");
      },
    });
    const id = await produce(a, "test.half");
    await assert.rejects(consumer.consume({ eventId: id, handler: "test.half", workspaceId: a.id }));
    assert.equal(await teams(id), 0);
    assert.equal(await markers(id), 0);
    await relay.relayOnce();
    await until("the marker", async () => (await markers(id)) === 1);
    assert.equal(await teams(id), 1);
    assert.deepEqual(await failures(id), []);
  });

  await t.test("AC-PLT-019: a job naming another workspace reads no event and changes nothing", async () => {
    addTeam("test.tenant", "test.tenant");
    const id = await produce(a, "test.tenant");
    const before = await count("select count(*) from teams");
    for (const data of [
      { eventId: id, handler: "test.tenant", workspaceId: b.id },
      { eventId: id, handler: "test.tenant", workspaceId: null },
      { eventId: id, handler: "test.tenant", workspaceId: "not-a-uuid" },
      { eventId: randomUUID(), handler: "test.tenant", workspaceId: a.id },
      { eventId: "' or 1=1 --", handler: "test.tenant", workspaceId: a.id },
      { eventId: id, handler: "test.unknown", workspaceId: a.id },
      // A handler for another event type.
      { eventId: id, handler: "test.twice", workspaceId: a.id },
    ]) {
      await assert.rejects(consumer.consume(data), EventNotFound, JSON.stringify(data));
    }
    // Through the queue it fails at once: repeating it cannot help, and it is not the handler's failure.
    await queues.addEvent({ eventId: id, handler: "test.tenant", workspaceId: b.id });
    const failed = await until("the job failed", async () => {
      const found = await job(id, "test.tenant");
      return (await found?.getState()) === "failed" && found;
    });
    assert.equal(failed.attemptsMade, 1);
    assert.equal(failed.failedReason, "EVENT_NOT_FOUND");
    assert.equal(await count("select count(*) from teams"), before);
    assert.equal(await markers(id), 0);
    assert.deepEqual(await failures(id), []);
  });

  const broken = { on: true, at: [] };
  const brokenId = await produce(a, "test.broken");
  await t.test("AC-PLT-020: a handler that always fails is tried 5 times, recorded, and left alone", async () => {
    addTeam("test.broken", "test.broken", async () => {
      if (!broken.on) return;
      broken.at.push(Date.now());
      throw Object.assign(new Error("secret detail sam@example.test"), { code: "PROVIDER_DOWN" });
    });
    await relay.relayOnce();
    const [failure] = await until("the failure row", async () => {
      const rows = await failures(brokenId);
      return rows.length > 0 && rows;
    });
    assert.equal(broken.at.length, 5);
    const gaps = broken.at.slice(1).map((time, i) => time - broken.at[i]);
    for (const [i, gap] of gaps.entries()) assert.ok(gap >= 60 * 2 ** i, `delay ${i + 1} was ${gap} ms`);
    assert.equal(failure.attempts, 5);
    assert.equal(failure.last_error_code, "PROVIDER_DOWN");
    assert.equal(failure.workspace_id, a.id);
    const kept = await until("the job is failed", async () => {
      const found = await job(brokenId, "test.broken");
      return (await found?.getState()) === "failed" && found;
    });
    assert.equal(kept.failedReason, "PROVIDER_DOWN", "the queue keeps the code, never the message");
    assert.ok(!JSON.stringify(kept.stacktrace).includes("secret detail"));
    await relay.reconcile(0);
    await delay(300);
    assert.equal(broken.at.length, 5, "reconciliation leaves a recorded failure alone");
  });

  await t.test("AC-PLT-021: a replay removes the failure, runs the handler again and is recorded", async () => {
    const services = { database, relay, queues };
    assert.deepEqual(await replayEvent(services, randomUUID(), "test.broken"), { status: "not-found" });
    assert.deepEqual(await replayEvent(services, brokenId, "test.first"), { status: "not-found" });
    broken.on = false;
    const both = await Promise.all([replayEvent(services, brokenId, "test.broken"), replayEvent(services, brokenId, "test.broken")]);
    assert.deepEqual(both.map((r) => r.status).sort(), ["not-found", "queued"]);
    await until("the effect", async () => (await teams(brokenId)) === 1);
    assert.deepEqual(await failures(brokenId), []);
    assert.equal(await markers(brokenId), 1);
    const { rows } = await admin.query("select * from audit_logs where action = 'event.replayed'");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].workspace_id, a.id);
    assert.equal(rows[0].entity_id, brokenId);
    assert.equal(rows[0].actor_type, "SYSTEM");
  });

  await t.test("AC-PLT-022: a published event whose job was lost is queued again, once", async () => {
    addTeam("test.lost", "test.lost");
    await queues.queue("events").pause();
    const id = await produce(a, "test.lost");
    await relay.relayOnce();
    assert.equal(await relay.reconcile(), 0, "published moments ago: left to its job");
    const waiting = await relay.reconcile(0);
    assert.equal(await teams(id), 0);
    assert.ok((await job(id, "test.lost")) !== undefined);
    await redisCommand("FLUSHALL");
    assert.equal(await job(id, "test.lost"), undefined);
    assert.ok((await relay.reconcile(0)) > 0, `queued again (while still queued: ${waiting})`);
    await until("the effect", async () => (await teams(id)) === 1, 30_000);
    await until("the marker", async () => (await markers(id)) === 1);
    await relay.reconcile(0);
    await delay(300);
    assert.equal(await teams(id), 1);
  });

  await t.test("a waiting job is not queued twice by reconciliation", async () => {
    addTeam("test.waiting", "test.waiting");
    await queues.queue("events").pause();
    const id = await produce(a, "test.waiting");
    await relay.relayOnce();
    assert.equal(await queues.restoreEvent({ eventId: id, handler: "test.waiting", workspaceId: a.id }), false);
    await queues.queue("events").resume();
    await until("the effect", async () => (await teams(id)) === 1);
  });

  await t.test("an email handler prepares, sends outside the transaction, then marks; a repeat sends nothing", async () => {
    const sent = [];
    let outage = 2;
    const original = mail.send;
    mail.send = async (message) => {
      // Nothing is held open while a provider is slow.
      assert.equal(await count("select count(*) from pg_stat_activity where usename = 'folio_app' and state = 'idle in transaction'"), 0);
      if (outage-- > 0) throw Object.assign(new Error("down"), { code: "MAIL_FAILED" });
      sent.push(message);
    };
    try {
      handlers.register({
        name: "test.mail", type: "test.mail", version: 1,
        prepare: async (_tx, event) => (event.payload.skip ? null : { to: "sam@example.test", subject: "Hello", text: event.id, html: "" }),
      });
      const id = await produce(a, "test.mail");
      const skipped = await produce(a, "test.mail", { skip: true });
      await relay.relayOnce();
      await until("both markers", async () => (await markers(id)) === 1 && (await markers(skipped)) === 1);
      assert.deepEqual(sent, [{ to: "sam@example.test", subject: "Hello", text: id, html: "", purpose: "test.mail", idempotencyKey: `${id}.test.mail` }]);
      await consumer.consume({ eventId: id, handler: "test.mail", workspaceId: a.id });
      assert.equal(sent.length, 1);
    } finally {
      mail.send = original;
    }
  });

  await t.test("a global event is reachable only by its own ID", async () => {
    const seen = [];
    handlers.register({ name: "test.global", type: "test.global", version: 1, handle: async (_tx, event) => { seen.push(event.id); } });
    const insert = async () =>
      (await admin.query("insert into outbox_events (type, version, occurred_at, payload, available_at, actor_kind) values ('test.global', 1, now(), '{}', now(), 'SYSTEM') returning id")).rows[0].id;
    const [one, other] = [await insert(), await insert()];
    await relay.relayOnce();
    await until("both ran", async () => (await markers(one)) === 1 && (await markers(other)) === 1);
    assert.deepEqual([...seen].sort(), [one, other].sort());
    const visible = (context) => database.run(context, async (tx) =>
      (await tx.execute(sql`select id from outbox_events where workspace_id is null`)).rows.map((r) => r.id));
    assert.deepEqual(await visible({ eventId: one }), [one]);
    assert.deepEqual(await visible({ workspaceId: a.id }), []);
    assert.deepEqual(await visible({}), []);
    await assert.rejects(database.run({ eventId: one, workspaceId: a.id }, async () => {}), /without other context/);
    // Its context writes no marker for another event, nor one that claims a workspace.
    for (const [event, ws] of [[other, null], [one, a.id]]) {
      await assert.rejects(database.run({ eventId: one }, (tx) =>
        tx.execute(sql`insert into processed_events (event_id, handler, workspace_id) values (${event}::uuid, 'test.forged', ${ws}::uuid)`)));
    }
  });

  await t.test("the application cannot change a published event or a marker", async () => {
    const denied = async (statement) => assert.rejects(
      database.run({ workspaceId: a.id }, (tx) => tx.execute(statement)),
      (error) => error.cause?.cause?.code === "42501" || error.cause?.code === "42501",
    );
    await denied(sql`update outbox_events set status = 'PENDING'`);
    await denied(sql`delete from outbox_events`);
    await denied(sql`update processed_events set handler = 'test.other'`);
    await denied(sql`delete from processed_events`);
  });

  await t.test("AC-PLT-023: the relay's role reaches the outbox records and no business table", async () => {
    const client = new pg.Client({
      host: process.env.PGHOST, port: Number(process.env.PGPORT), database: process.env.PGDATABASE,
      user: "folio_relay", password: process.env.RELAY_DB_PASSWORD,
    });
    await client.connect();
    try {
      const denied = (statement) => assert.rejects(client.query(statement), { code: "42501" }, statement);
      const { rows } = await admin.query("select tablename from pg_tables where schemaname = 'public'");
      const allowed = ["outbox_events", "processed_events", "event_handler_failures"];
      assert.ok(rows.length > 20);
      for (const { tablename } of rows) {
        if (!allowed.includes(tablename)) await denied(`select 1 from "${tablename}" limit 1`);
        // The daily purge removes old finished events and markers; its policies leave every younger row alone.
        if (["outbox_events", "processed_events"].includes(tablename)) {
          assert.equal((await client.query(`delete from "${tablename}"`)).rowCount, 0, tablename);
        } else await denied(`delete from "${tablename}"`);
        await denied(`insert into "${tablename}" default values`);
      }
      await denied("select payload from outbox_events");
      await denied("select * from outbox_events");
      await denied("update outbox_events set workspace_id = null");
      await denied("update outbox_events set type = 'test.other'");
      await denied("update processed_events set handler = 'test.other'");
      await denied("update event_handler_failures set attempts = 1");
      await denied("create table public.relay_owned (id integer)");
      await denied("set role folio_app");
      const { rows: [flags] } = await client.query("select rolsuper, rolbypassrls, rolcreaterole, rolcreatedb from pg_roles where rolname = current_user");
      assert.deepEqual(flags, { rolsuper: false, rolbypassrls: false, rolcreaterole: false, rolcreatedb: false });
      assert.ok((await client.query("select id, workspace_id from outbox_events")).rowCount > 0, "it does read events of every workspace");
    } finally {
      await client.end();
    }
  });

  await t.test("shutdown lets a running handler finish", async () => {
    let started;
    const running = new Promise((resolve) => { started = resolve; });
    addTeam("test.slow", "test.slow", async () => { started(); await delay(1_000); });
    const id = await produce(a, "test.slow");
    await relay.relayOnce();
    await running;
    await worker.close();
    worker = undefined;
    assert.equal(await teams(id), 1);
    assert.equal(await markers(id), 1);
  });

  await t.test("AC-PLT-016: events produced while Redis is away are published after it returns", async () => {
    process.env.WORKER_HEALTH_PORT = String(await freePort());
    worker = await startWorker({ retryBaseMs: 60 });
    const names = worker.get(EventHandlers);
    names.register({
      name: "test.outage", type: "test.outage", version: 1,
      async handle(tx, event) {
        await tx.execute(sql`insert into teams (workspace_id, name) values (${event.workspaceId}::uuid, ${event.id})`);
      },
    });
    const health = async (path) => (await fetch(`http://127.0.0.1:${worker.healthPort()}${path}`)).status;
    await until("ready", async () => (await health("/health/ready")) === 200);
    assert.equal(await health("/elsewhere"), 404);
    const db = worker.get(Database);
    await exec("docker", ["pause", redisContainer.getId()]);
    let ids;
    try {
      ids = await Promise.all([a, a, b].map((ws) =>
        db.run({ workspaceId: ws.id }, (tx) => outbox.add(tx, { type: "test.outage", version: 1, payload: {}, actorMembershipId: null }))));
      await until("a relay attempt", async () => (await row(ids[0])).publish_attempts > 0);
      await delay(3_000);
      for (const id of ids) assert.equal((await row(id)).status, "PENDING");
      assert.equal(await health("/health/ready"), 503);
      assert.equal(await health("/health/live"), 200);
      // A replay during the outage clears the failure and leaves the queuing to reconciliation.
      await admin.query(
        "insert into event_handler_failures (event_id, handler, workspace_id, attempts, last_error_code) values ($1, 'test.outage', $2, 5, 'X')",
        [ids[0], a.id],
      );
      const services = { database: db, relay: worker.get(OutboxRelay), queues: worker.get(JobQueues) };
      assert.deepEqual(await replayEvent(services, ids[0], "test.outage"), { status: "deferred" });
      assert.deepEqual(await failures(ids[0]), []);
    } finally {
      await exec("docker", ["unpause", redisContainer.getId()]);
    }
    await until("all three effects", async () => (await count("select count(*) from teams where name = any($1)", [ids])) === 3, 60_000);
    for (const id of ids) {
      await until("published", async () => (await row(id)).status === "PUBLISHED", 60_000);
      assert.equal(await teams(id), 1);
    }
    await until("ready again", async () => (await health("/health/ready")) === 200);
  });
});

test("a refused unit of work keeps its own error", () => {
  assert.ok(new EventNotFound("x") instanceof WorkRefused);
});
