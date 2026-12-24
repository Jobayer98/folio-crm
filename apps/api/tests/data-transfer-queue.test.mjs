import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { createApp } from "../dist/app.js";
import { JobQueues } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { freePort } from "./free-port.mjs";
import { client, startStack } from "./stack.mjs";

const W = "/api/v1/workspaces/{workspaceId}";

// BR-DAT-003 with the real worker: more imports of one workspace wait than the worker has slots, and nothing else does.
test("BR-DAT-003 waiting imports hold up neither other workspaces nor events and short jobs", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_data_transfer_queue_test");
  process.env.DB_POOL_MAX = "5";
  process.env.WORKER_HEALTH_PORT = "0";
  cleanup.push(() => {
    delete process.env.DB_POOL_MAX;
    delete process.env.WORKER_HEALTH_PORT;
  });
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const [olga, rae, nadia] = [await user("Olga Owner"), await user("Rae Rep"), await user("Nadia Neighbour")];
  const busy = await workspace("Busy", [{ user: olga, role: "OWNER" }, { user: rae, role: "REP" }]);
  const next = await workspace("Next", [{ user: nadia, role: "OWNER" }]);

  const send = async (method, path, ws, as, { ids = {}, status = 200, ...rest } = {}) => {
    const at = `${W}${path}`.replace(/\{(\w+)\}/g, (_, key) => ({ workspaceId: ws.id, ...ids })[key]);
    const res = await call(method, `${W}${path}`, { path: at, as, ...rest });
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const jobOf = async (id) => (await admin.query("select status, version, created_count, failure_code from import_jobs where id = $1", [id])).rows[0];
  const until = async (what, look, limitMs = 30_000) => {
    const started = Date.now();
    while (!(await look())) {
      assert.ok(Date.now() - started < limitMs, `${what} took longer than ${limitMs} ms`);
      await delay(100);
    }
  };
  /** An import checked by the worker and ready to commit. */
  const checked = async (ws, as, name) => {
    const body = new FormData();
    body.set("entity", "LEAD");
    body.set("file", new Blob([`Last name,Email\n${name},${name.toLowerCase()}@example.com\n`], { type: "text/csv" }), "a.csv");
    const made = await send("POST", "/imports", ws, as, { body, headers: { "Idempotency-Key": randomUUID() }, status: 201 });
    const ids = { jobId: made.id };
    const mapped = await send("PUT", "/imports/{jobId}/mapping", ws, as, { ids, body: { expectedVersion: made.version, columns: made.suggestedMapping.columns } });
    await send("POST", "/imports/{jobId}/validate", ws, as, { ids, body: { expectedVersion: mapped.version }, status: 202 });
    await until(`checking ${name}`, async () => (await jobOf(made.id)).status === "VALIDATED");
    return made.id;
  };
  const commit = async (ws, as, id) => send("POST", "/imports/{jobId}/commit", ws, as, { ids: { jobId: id }, body: { expectedVersion: (await jobOf(id)).version }, status: 202 });

  const worker = await startWorker();
  cleanup.push(() => worker.close());
  const waiting = [];
  for (const name of ["Ann", "Bob", "Cid", "Dee", "Eve", "Fay"]) waiting.push(await checked(busy, olga, name));
  const other = await checked(next, nadia, "Gus");

  // Another import of the busy workspace is played by a connection that holds its lock.
  await admin.query("begin");
  await admin.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`data-transfer:${busy.id}`]);
  try {
    for (const id of waiting) await commit(busy, olga, id);
    await delay(1_000);
    await commit(next, nadia, other);
    await until("the other workspace's import", async () => (await jobOf(other)).status === "COMPLETED", 10_000);
    const lead = await send("POST", "/leads", busy, olga, { body: { lastName: "Assigned", email: "assigned@example.com", source: "REFERRAL", ownerMembershipId: busy.memberships[1] }, status: 201 });
    await until("the notification", async () => (await admin.query("select 1 from notifications where subject_id = $1", [lead.id])).rowCount === 1, 5_000);
    const { rows: [{ stuck }] } = await admin.query("select count(*)::int as stuck from pg_stat_activity where usename = 'folio_app' and wait_event_type = 'Lock'");
    assert.equal(stuck, 0, "no connection waits for the lock");
    for (const id of waiting) assert.equal((await jobOf(id)).status, "COMMITTING");
    assert.equal(await app.get(JobQueues).queue("jobs").getActiveCount(), 0, "imports take no slot of the short jobs");
  } finally {
    await admin.query("rollback");
  }
  await until("the waiting imports", async () => (await Promise.all(waiting.map(jobOf))).every((job) => job.status === "COMPLETED"), 60_000);
  for (const id of waiting) assert.equal((await jobOf(id)).created_count, 1);
  for (const job of await app.get(JobQueues).queue("long-jobs").getFailed()) assert.fail(`${job.name} failed: ${job.failedReason}`);
});
