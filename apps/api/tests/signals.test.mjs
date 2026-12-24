import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { Exports } from "../dist/data-transfer/exports.js";
import { Database, SignalHub, Signals } from "../dist/platform/public.js";
import { STREAMS_PER_PROCESS } from "../dist/platform/signals.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

/** An open signal stream read as text; `until` waits for a frame matching a pattern. */
async function stream(base, workspaceId, as, headers = {}) {
  const abort = new AbortController();
  const res = await fetch(`${base}/api/v1/workspaces/${workspaceId}/signals`, {
    headers: { ...(as ? { Cookie: as.cookie } : {}), ...headers },
    signal: abort.signal,
  });
  const state = { text: "", ended: false };
  if (res.status !== 200) return { res, state, body: await res.json(), close: () => abort.abort() };
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const reading = (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        state.text += decoder.decode(value, { stream: true });
      }
    } catch {
      // Aborted by the test.
    }
    state.ended = true;
  })();
  const until = async (check, ms = 5000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (check(state)) return true;
      await sleep(20);
    }
    return false;
  };
  return {
    res,
    state,
    until,
    close: async () => {
      abort.abort();
      await reading;
    },
  };
}
const frames = (text) =>
  text
    .split("\n\n")
    .filter((block) => block.includes("event: signal"))
    .map((block) => JSON.parse(block.split("\n").find((line) => line.startsWith("data: ")).slice(6)));

// TC-PLT-021 AC-PLT-052 to AC-PLT-054 (BR-PLT-015 to 017): who may open the stream, what a signal frame holds and who
// gets it, publication after commit only, the per-member limit, heartbeats, resync on reconnect, the lifetime, closing
// when the member leaves or signs out, and a real publisher (a background export).
test("TC-PLT-021 the signal stream", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_signals_test");
  const blobDir = mkdtempSync(join(tmpdir(), "folio-signals-"));
  const saved = process.env.BLOB_DIR;
  process.env.BLOB_DIR = blobDir;
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  cleanup.push(() => {
    if (saved === undefined) delete process.env.BLOB_DIR;
    else process.env.BLOB_DIR = saved;
    rmSync(blobDir, { recursive: true, force: true });
  });
  const base = await app.getUrl();
  const call = await client(base);
  const hub = app.get(SignalHub);
  const signals = app.get(Signals);
  const database = app.get(Database);
  const defaults = { ...hub.timing };
  const open = [];
  const opened = async (...args) => {
    const s = await stream(base, ...args);
    open.push(s);
    return s;
  };
  cleanup.push(async () => {
    for (const s of open) await s.close();
  });

  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const leaver = await user("Lee Leaver");
  const outsider = await user("Otis Out");
  const ws = await workspace("Signal Co", [
    { user: owner, role: "OWNER" },
    { user: rep, role: "REP" },
    { user: leaver, role: "REP" },
  ]);
  const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [ownerId, repId, leaverId] = ws.memberships;
  const publish = (workspaceId, ids, signal) => database.run({ workspaceId }, async () => signals.publish(workspaceId, ids, signal));

  await t.test("AC-PLT-052: only an active member of the workspace opens a stream", async () => {
    assert.equal((await opened(ws.id, null)).res.status, 401);
    const stranger = await opened(ws.id, outsider);
    assert.equal(stranger.res.status, 404);
    assert.equal(stranger.body.error.code, "NOT_FOUND");
    assert.equal((await opened(randomUUID(), owner)).res.status, 404);
    assert.equal((await opened("not-a-uuid", owner)).res.status, 400);
    const query = await fetch(`${base}/api/v1/workspaces/${ws.id}/signals?topic=all`, { headers: { Cookie: owner.cookie } });
    assert.equal(query.status, 400);
    const ok = await opened(ws.id, owner);
    assert.equal(ok.res.status, 200);
    assert.match(ok.res.headers.get("content-type"), /^text\/event-stream/);
    assert.equal(ok.res.headers.get("cache-control"), "no-store, no-transform");
    assert.ok(await ok.until((s) => s.text.includes("retry: 5000")), "the first frame arrives at once");
    await ok.close();
  });

  await t.test("AC-PLT-053: a signal reaches only the named member's streams, after commit, with a topic and IDs only", async () => {
    const repStream = await opened(ws.id, rep);
    const repElsewhere = await opened(elsewhere.id, rep);
    const ownerStream = await opened(ws.id, owner);
    await repStream.until((s) => s.text.includes("retry"));
    await ownerStream.until((s) => s.text.includes("retry"));
    const id = randomUUID();

    // Nothing is sent while the publishing transaction is still open.
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    const running = database.run({ workspaceId: ws.id }, async () => {
      signals.publish(ws.id, [repId], { topic: "export", ids: [id] });
      await held;
    });
    await sleep(300);
    assert.deepEqual(frames(repStream.state.text), [], "not before commit");
    release();
    await running;
    assert.ok(await repStream.until((s) => frames(s.text).length === 1));
    assert.deepEqual(frames(repStream.state.text), [{ topic: "export", ids: [id] }], "a topic and IDs, nothing else");
    assert.match(repStream.state.text, /id: \d+\nevent: signal\n/);

    // A rolled-back unit sends nothing; a signal outside a unit of work is a programming error.
    await assert.rejects(
      database.run({ workspaceId: ws.id }, async () => {
        signals.publish(ws.id, [repId], { topic: "export", ids: [randomUUID()] });
        throw new Error("roll back");
      }),
    );
    assert.throws(() => signals.publish(ws.id, [repId], { topic: "export" }), /unit of work/);
    await assert.rejects(publish(ws.id, ["not-an-id"], { topic: "export" }), (error) => /by ID only/.test(error.cause?.message ?? ""));

    await publish(ws.id, [ownerId], { topic: "notifications" });
    assert.ok(await ownerStream.until((s) => frames(s.text).length === 1));
    assert.deepEqual(frames(ownerStream.state.text), [{ topic: "notifications", ids: [] }]);
    await sleep(200);
    assert.equal(frames(repStream.state.text).length, 1, "the rolled-back signal and the owner's never reach the rep");
    assert.equal(frames(repElsewhere.state.text).length, 0, "the same person's stream in another workspace gets nothing");
    assert.ok(!ownerStream.state.text.includes(id), "the owner's stream never sees the rep's signal");
    for (const s of [repStream, repElsewhere, ownerStream]) await s.close();
  });

  await t.test("AC-PLT-054: a fourth stream closes the oldest; heartbeats; resync with Last-Event-ID; lifetime", async () => {
    hub.timing.heartbeatMs = 100;
    try {
      const first = await opened(ws.id, rep);
      const second = await opened(ws.id, rep);
      const third = await opened(ws.id, rep);
      await third.until((s) => s.text.includes("retry"));
      assert.equal(first.state.ended, false);
      const fourth = await opened(ws.id, rep);
      assert.ok(await first.until((s) => s.ended), "the oldest closes");
      assert.equal(second.state.ended, false);
      assert.ok(await fourth.until((s) => s.text.includes(": heartbeat")), "heartbeat comments keep it open");
      for (const s of [second, third, fourth]) await s.close();
      await sleep(100);
      assert.equal(hub.size, 0, "closed streams leave the hub");

      const resumed = await opened(ws.id, rep, { "Last-Event-ID": "41" });
      assert.ok(await resumed.until((s) => s.text.includes("event: resync")), "a reconnect is told to refetch");
      await resumed.close();
      const fresh = await opened(ws.id, rep);
      await fresh.until((s) => s.text.includes(": heartbeat"));
      assert.ok(!fresh.state.text.includes("resync"), "a first open needs no resync");
      await fresh.close();

      hub.timing.lifetimeMs = 300;
      const short = await opened(ws.id, rep);
      assert.ok(await short.until((s) => s.ended, 3000), "the server ends a stream after its lifetime");
    } finally {
      Object.assign(hub.timing, defaults);
    }
  });

  await t.test("AC-PLT-052: a member who leaves or signs out loses the stream at the next check", async () => {
    hub.timing.checkMs = 150;
    try {
      const leaving = await opened(ws.id, leaver);
      const staying = await opened(ws.id, rep);
      await leaving.until((s) => s.text.includes("retry"));
      await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [leaverId]);
      assert.ok(await leaving.until((s) => s.ended, 3000), "deactivation closes it");
      await sleep(400);
      assert.equal(staying.state.ended, false, "others keep theirs");

      // Signing out ends the session; the next check finds no session and closes the stream.
      await admin.query("delete from auth_sessions where user_id = $1", [rep.id]);
      assert.ok(await staying.until((s) => s.ended, 3000), "signing out closes it");
    } finally {
      Object.assign(hub.timing, defaults);
    }
  });

  await t.test("BR-PLT-016: a full process refuses new streams with a JSON 503", async () => {
    const sink = { write() {}, end() {} };
    const stub = [];
    const room = STREAMS_PER_PROCESS - hub.size;
    while (stub.length < room) {
      stub.push(hub.open({ workspaceId: elsewhere.id, membershipId: randomUUID(), sink, resumed: false, stillAllowed: async () => true }));
    }
    try {
      assert.equal(hub.size, STREAMS_PER_PROCESS);
      const refused = await opened(ws.id, owner);
      assert.equal(refused.res.status, 503);
      assert.match(refused.res.headers.get("content-type"), /^application\/json/);
      assert.equal(refused.res.headers.get("x-accel-buffering"), null);
      assert.equal(refused.body.error.code, "UNAVAILABLE");
    } finally {
      for (const close of stub) close();
    }
    assert.equal(hub.size, 0);
  });

  await t.test("a background export signals its creator when it is ready", async () => {
    await admin.query(
      `insert into leads (workspace_id, last_name, owner_membership_id) select $1, 'Bulk ' || n, $2 from generate_series(1, 5001) n`,
      [ws.id, ownerId],
    );
    const ownerStream = await opened(ws.id, owner);
    await ownerStream.until((s) => s.text.includes("retry"));
    const res = await call("POST", "/api/v1/workspaces/{workspaceId}/exports", { path: `/api/v1/workspaces/${ws.id}/exports`, as: owner, body: { entity: "LEAD", columns: ["lastName"] } });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    await app.get(Exports).run({ workspaceId: ws.id, exportId: res.body.data.id });
    assert.ok(await ownerStream.until((s) => frames(s.text).length === 1));
    assert.deepEqual(frames(ownerStream.state.text), [{ topic: "export", ids: [res.body.data.id] }]);
    await ownerStream.close();
  });
});
