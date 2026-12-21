import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { sql } from "drizzle-orm";
import { logTo } from "../dist/platform/log.js";
import { Database, EventHandlers, JobQueues, Jobs, OutboxRelay, Participants, PurgeParticipants, Purges, RelayDatabase } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { startStack } from "./stack.mjs";

const hash = () => createHash("sha256").update(randomUUID()).digest("hex");

// TC-PLT-010. Rows are aged by the administrator; everything else goes through the worker's own code and roles.
test("TC-PLT-010 daily purge of expired rows", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { admin, user, workspace, count, cleanup } = await startStack(t, "folio_purge_test");
  const worker = await startWorker({ relayIntervalMs: 3_600_000, retryBaseMs: 30 });
  cleanup.push(() => worker.close());
  const purges = worker.get(Purges);
  const step = (name) => worker.get(Participants).find(PurgeParticipants, name).purgeExpired;
  const u = await user("Pat Purge");
  const ws = await workspace("Purge Co", [{ user: u, role: "OWNER" }]);
  const days = (n) => `${n} days`;

  /** A session whose times are given as ages in days; a negative age is in the future. */
  const session = async ({ created = 70, expired, revoked = null, replacedBy = null }) => {
    const { rows: [row] } = await admin.query(
      `insert into auth_sessions (user_id, family_id, refresh_hash, created_at, expires_at, revoked_at, replaced_by)
       values ($1, $2, $3, now() - $4::interval, now() - $5::interval, now() - $6::interval, $7) returning id`,
      [u.id, replacedBy?.family ?? randomUUID(), hash(), days(created), days(expired), revoked === null ? null : days(revoked), replacedBy?.id ?? null],
    );
    return row.id;
  };
  const left = async (table, ids) => (await admin.query(`select id from ${table} where id = any($1)`, [ids])).rows.map((r) => r.id).sort();

  await t.test("AC-PLT-026: sessions go 30 days after they expired or were revoked; audit entries stay", async () => {
    await admin.query(
      `insert into audit_logs (workspace_id, actor_type, action, entity_type, entity_id, changes, occurred_at)
       select $1, 'SYSTEM', 'task.created', 'task', gen_random_uuid(), '{}', now() - interval '400 days' from generate_series(1, 5)`,
      [ws.id],
    );
    const audits = await count("select count(*) from audit_logs");
    const gone = [await session({ expired: 31 }), await session({ expired: 5, revoked: 31 }), await session({ expired: -5, revoked: 30.01 })];
    const kept = [await session({ expired: 29 }), await session({ expired: 5, revoked: 29 }), await session({ expired: 29.99 }), await session({ expired: -20, created: 10 })];
    await purges.run();
    assert.deepEqual(await left("auth_sessions", [...gone, ...kept]), [...kept].sort());
    assert.equal(await count("select count(*) from audit_logs"), audits);
  });

  await t.test("a replaced session goes before the one that replaced it, and a held one waits without an error", async () => {
    const chain = async (ages) => {
      const family = randomUUID();
      const ids = [];
      let next = null;
      for (const revoked of [...ages].reverse()) {
        const id = await session({ expired: -1, revoked, replacedBy: next ? { id: next, family } : { family } });
        ids.unshift(id);
        next = id;
      }
      return ids;
    };
    const [a, b, c] = await chain([45, 40, 10]);
    // Odd clocks: the predecessor stopped working after its successor did.
    const [late, early] = await chain([20, 50]);
    await purges.run();
    assert.deepEqual(await left("auth_sessions", [a, b, c, late, early]), [c, late, early].sort());
    await admin.query("update auth_sessions set revoked_at = now() - interval '31 days' where id = any($1)", [[c, late]]);
    await purges.run();
    assert.deepEqual(await left("auth_sessions", [c, late, early]), []);
  });

  await t.test("a large backlog goes in batches of 1,000, also when two purges run at once", async () => {
    const fill = () => admin.query(
      `insert into auth_sessions (user_id, family_id, refresh_hash, created_at, expires_at)
       select $1, gen_random_uuid(), encode(sha256(gen_random_uuid()::text::bytea), 'hex'), now() - interval '70 days', now() - interval '40 days' from generate_series(1, 2300)`,
      [u.id],
    );
    await fill();
    const one = step("identity.sessions");
    assert.deepEqual([await one(1000), await one(1000), await one(1000), await one(1000)], [1000, 1000, 300, 0]);
    await fill();
    await Promise.all([purges.run(), purges.run()]);
    await purges.run();
    assert.equal(await count("select count(*) from auth_sessions where expires_at < now() - interval '30 days'"), 0);
  });

  await t.test("emailed secrets go 30 days after they expired or were used", async () => {
    for (const table of ["password_reset_tokens", "email_verification_tokens"]) {
      const token = async (expired, consumed = null) => (await admin.query(
        `insert into ${table} (user_id, token_hash, created_at, expires_at, consumed_at)
         values ($1, $2, now() - interval '60 days', now() - $3::interval, now() - $4::interval) returning id`,
        [u.id, hash(), days(expired), consumed === null ? null : days(consumed)],
      )).rows[0].id;
      const gone = [await token(31), await token(20, 31)];
      const kept = [await token(29), await token(-1), await token(10, 29)];
      await purges.run();
      assert.deepEqual(await left(table, [...gone, ...kept]), [...kept].sort(), table);
    }
  });

  await t.test("request keys go after 24 hours, of accounts and of every workspace", async () => {
    const key = async (hours, inWorkspace) => (await admin.query(
      `insert into idempotency_keys (workspace_id, scope_kind, scope_id, operation, key, fingerprint, response_status, response_body, created_at)
       values ($1, $2, $3, 'createDeal', $4, $5, 201, '{}', now() - $6::interval) returning id`,
      [inWorkspace ? ws.id : null, inWorkspace ? "MEMBERSHIP" : "USER", inWorkspace ? ws.memberships[0] : u.id, randomUUID(), hash(), `${hours} hours`],
    )).rows[0].id;
    const gone = [await key(25, true), await key(24.1, false)];
    const kept = [await key(23.9, true), await key(0, false)];

    // The database refuses to show or remove a young key, or anything else, under the purge's setting.
    const database = worker.get(Database);
    const seen = await database.run({ systemJob: "purge-expired" }, async (tx) => ({
      keys: (await tx.execute(sql`select id from idempotency_keys`)).rows.map((r) => r.id).sort(),
      other: (await tx.execute(sql`select 1 from workspaces union all select 1 from workspace_memberships union all select 1 from audit_logs`)).rowCount,
    }));
    assert.deepEqual(seen, { keys: [...gone].sort(), other: 0 });
    // Without the setting, or under another job's, none of them.
    for (const context of [{}, { systemJob: "due-reminders" }]) {
      assert.equal(await database.run(context, async (tx) => (await tx.execute(sql`delete from idempotency_keys`)).rowCount), 0);
    }
    await assert.rejects(database.run({ systemJob: "purge-expired", workspaceId: ws.id }, async () => {}), /without other context/);
    await purges.run();
    assert.deepEqual(await left("idempotency_keys", [...gone, ...kept]), [...kept].sort());
  });

  await t.test("events go 30 days after publication once every handler finished; a failed one stays for replay", async () => {
    const handled = [];
    const handlers = worker.get(EventHandlers);
    for (const name of ["test.first", "test.second"]) {
      handlers.register({ name, type: "test.purge", version: 1, handle: async (_tx, event) => void handled.push([name, event.id]) });
    }
    const event = async (published, { type = "test.purge", version = 1, done = [], failed = [], processed = published, global = false } = {}) => {
      const { rows: [{ id }] } = await admin.query(
        `insert into outbox_events (workspace_id, type, version, payload, occurred_at, status, published_at, actor_kind)
         values ($1, $2, $3, '{}', now() - interval '90 days', $4, now() - $5::interval, 'SYSTEM') returning id`,
        [global ? null : ws.id, type, version, published === null ? "PENDING" : "PUBLISHED", published === null ? null : days(published)],
      );
      for (const name of done) {
        await admin.query("insert into processed_events (event_id, handler, workspace_id, processed_at) values ($1, $2, $3, now() - $4::interval)", [id, name, global ? null : ws.id, days(processed)]);
      }
      for (const name of failed) {
        await admin.query("insert into event_handler_failures (event_id, handler, workspace_id, attempts, last_error_code) values ($1, $2, $3, 5, 'TEST')", [id, name, global ? null : ws.id]);
      }
      return id;
    };
    const both = ["test.first", "test.second"];
    const finished = await event(31, { done: both });
    const globalOne = await event(31, { done: both, global: true });
    const nobody = await event(31, { type: "test.unheard" });
    const otherVersion = await event(31, { version: 2 });
    const justFinished = await event(31, { done: both, processed: 3 });
    const young = await event(29, { done: both });
    const halfDone = await event(40, { done: ["test.first"], failed: ["test.second"] });
    const waiting = await event(31, { done: ["test.first"] });
    const unpublished = await event(null);
    const markers = async (id) => (await admin.query("select handler from processed_events where event_id = $1 order by handler", [id])).rows.map((r) => r.handler);

    await purges.run();
    const all = [finished, globalOne, nobody, otherVersion, justFinished, young, halfDone, waiting, unpublished];
    assert.deepEqual(await left("outbox_events", all), [young, halfDone, waiting, unpublished].sort());
    for (const id of [finished, globalOne]) assert.deepEqual(await markers(id), []);
    assert.deepEqual(await markers(justFinished), both, "a marker keeps its own 30 days");
    // Its event is still there, so the old marker stays: reconciliation must not run that handler again.
    assert.deepEqual(await markers(halfDone), ["test.first"]);
    assert.equal(await count("select count(*) from event_handler_failures where event_id = $1", [halfDone]), 1);
    assert.equal(await worker.get(OutboxRelay).reconcile(), 1, "only the handler that never finished");
    for (let i = 0; i < 100 && handled.length === 0; i += 1) await delay(50);
    await delay(200);
    assert.deepEqual(handled, [["test.second", waiting]]);

    // The relay's role cannot remove anything younger, whatever it asks.
    const relay = worker.get(RelayDatabase).db;
    await admin.query("delete from processed_events where event_id = any($1)", [[halfDone, waiting]]);
    await relay.execute(sql`delete from outbox_events`);
    assert.deepEqual(await left("outbox_events", [young, unpublished]), [young, unpublished].sort());
    await relay.execute(sql`delete from processed_events`);
    assert.deepEqual(await markers(justFinished), both);
  });

  await t.test("one failing purge does not stop the others, and the job reports the failure", async () => {
    const first = await session({ expired: 31 });
    // The outbox purge fails for real: its role briefly loses DELETE. Its error text must not reach the log.
    const secret = "permission denied for table";
    await admin.query("revoke delete on outbox_events from folio_relay");
    const lines = [];
    logTo({ write: (line) => lines.push(line) });
    try {
      await assert.rejects(purges.run());
    } finally {
      logTo();
      await admin.query("grant delete on outbox_events to folio_relay");
    }
    assert.deepEqual(await left("auth_sessions", [first]), []);
    const failures = lines.filter((line) => line.includes('"level":"error"'));
    assert.equal(failures.length, 1);
    assert.ok(failures[0].includes('"handler":"platform.outbox-events"'), failures[0]);
    assert.ok(!lines.join("").includes(secret));
    await purges.run();
    // Owners register only while the process starts (BR-PLT-007).
    assert.throws(() => purges.register({ name: "identity.sessions", purgeExpired: async () => 0 }), /after start-up/);
  });

  await t.test("it runs every day at 03:00 UTC, as a job of the worker", async () => {
    const queue = worker.get(JobQueues).queue("jobs");
    const schedulers = (await queue.getJobSchedulers()).filter((s) => s.key === "platform.purge-expired");
    assert.equal(schedulers.length, 1);
    assert.deepEqual([schedulers[0].pattern, schedulers[0].tz], ["0 3 * * *", "UTC"]);
    assert.match(new Date(schedulers[0].next).toISOString(), /T03:00:00\.000Z$/);
    const old = await session({ expired: 31 });
    const job = await queue.add("platform.purge-expired", {});
    for (let i = 0; i < 200 && (await job.getState()) !== "completed"; i += 1) await delay(50);
    assert.equal(await job.getState(), "completed");
    assert.deepEqual(await left("auth_sessions", [old]), []);
  });

  await t.test("a run that came due while the worker was away is kept, and runs when it returns", async () => {
    await worker.close();
    const queues = new JobQueues();
    cleanup.push(() => queues.onApplicationShutdown());
    const every = "*/2 * * * * *";
    const due = async () => (await queues.queue("jobs").getDelayed()).filter((job) => job.name === "test.tick");
    await queues.repeat("test.tick", every);
    const [first, ...more] = await due();
    assert.equal(more.length, 0);
    await delay(2_500);
    await queues.repeat("test.tick", every);
    assert.deepEqual((await due()).map((job) => job.id), [first.id]);

    const returned = await startWorker({ relayIntervalMs: 3_600_000, reconcileIntervalMs: 3_600_000 });
    cleanup.push(() => returned.close());
    let runs = 0;
    returned.get(Jobs).cron({ name: "test.tick", cron: every, run: async () => { runs += 1; } });
    for (let i = 0; i < 200 && runs < 2; i += 1) await delay(50);
    assert.ok(runs >= 2, "the late run, and the schedule goes on after it");

    // A schedule that was lost is set up again.
    await returned.close();
    for (const job of await due()) await queues.queue("jobs").removeJobScheduler("test.tick").then(() => job.remove().catch(() => {}));
    await queues.repeat("test.tick", every);
    assert.equal((await due()).length, 1);
  });
});
