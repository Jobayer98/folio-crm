import assert from "node:assert/strict";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { startWorker } from "../dist/worker.js";
import { hashPassword } from "../dist/auth/password.js";
import { WorkspaceErasure } from "../dist/platform/public.js";
import { client, origin, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  erasure: "/api/v1/workspaces/{workspaceId}/erasure",
  workspace: "/api/v1/workspaces/{workspaceId}",
  workspaces: "/api/v1/workspaces",
  contacts: "/api/v1/workspaces/{workspaceId}/contacts",
};
const PASSWORD = "correct horse battery staple";

// Integration: TC-TEN-006 (erasure request, cancel and emails), TC-TEN-001 (Owner only).
test("Workspace erasure request and cancel against PostgreSQL, Redis and Mailpit", async (t) => {
  const stack = await startStack(t, "folio_erasure_test", { mail: true });
  const { admin, user, workspace, count, mail, cleanup } = stack;
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  process.env.WORKER_HEALTH_PORT = "0";
  const worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 200 });
  cleanup.push(() => worker.close());
  const base = await app.getUrl();
  const call = await client(base);
  const hash = await hashPassword(PASSWORD);
  const at = (template, workspaceId) => template.replace("{workspaceId}", workspaceId);
  const request = (ws, as, body) => call("POST", T.erasure, { path: at(T.erasure, ws), as, body });
  const cancel = (ws, as) => call("DELETE", T.erasure, { path: at(T.erasure, ws), as });
  const state = async (ws) => (await admin.query("select * from workspaces where id = $1", [ws])).rows[0];
  const audit = async (ws, action) =>
    (await admin.query("select * from audit_logs where workspace_id = $1 and action = $2", [ws, action])).rows;
  const withPassword = async (person) => {
    await admin.query("update users set password_hash = $2 where id = $1", [person.id, hash]);
    return person;
  };
  const waitForMail = async (to, subject) => {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const found = (await mail.messages(to)).filter((m) => m.Subject === subject);
      if (found.length > 0) return found[0];
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error(`No "${subject}" email reached ${to}.`);
  };

  const owner = await withPassword(await user("Olga Owner"));
  const adminUser = await withPassword(await user("Ada Admin"));
  const manager = await withPassword(await user("Max Manager"));
  const rep = await withPassword(await user("Rae Rep"));
  const stranger = await withPassword(await user("Bo Stranger"));
  const ws = await workspace("Erase Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" },
    { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
  ]);

  await t.test("AC-TEN-054 only an Owner may request or cancel erasure", async () => {
    for (const person of [adminUser, manager, rep]) {
      const refused = await request(ws.id, person, { password: PASSWORD, confirmName: "Erase Co" });
      assert.equal(refused.status, 403, person.name);
      assert.equal(refused.body.error.code, "FORBIDDEN");
      assert.equal((await cancel(ws.id, person)).status, 403, person.name);
    }
    assert.equal((await request(ws.id, stranger, { password: PASSWORD, confirmName: "Erase Co" })).status, 404);
    assert.equal((await cancel(ws.id, stranger)).status, 404);
    assert.equal((await state(ws.id)).status, "ACTIVE");
  });

  await t.test("AC-TEN-053 bad input, wrong password or mistyped name change nothing", async () => {
    const before = await state(ws.id);
    const cases = [
      [{ password: "wrong password", confirmName: "Erase Co" }, "CONFIRMATION_MISMATCH"],
      [{ password: PASSWORD, confirmName: "erase co" }, "CONFIRMATION_MISMATCH"],
      [{ password: PASSWORD, confirmName: "Erase Co." }, "CONFIRMATION_MISMATCH"],
      [{ password: PASSWORD }, "INVALID_INPUT"],
      [{ password: "", confirmName: "Erase Co" }, "INVALID_INPUT"],
      [{ password: PASSWORD, confirmName: "   " }, "INVALID_INPUT"],
      [{ password: "x".repeat(129), confirmName: "Erase Co" }, "INVALID_INPUT"],
      [{ password: PASSWORD, confirmName: "Erase Co", extra: true }, "INVALID_INPUT"],
    ];
    for (const [body, code] of cases) {
      const refused = await request(ws.id, owner, body);
      assert.equal(refused.status, 400, JSON.stringify(body));
      assert.equal(refused.body.error.code, code);
    }
    const query = await call("POST", T.erasure, { path: `${at(T.erasure, ws.id)}?now=1`, as: owner, body: { password: PASSWORD, confirmName: "Erase Co" } });
    assert.equal(query.status, 400);
    const after = await state(ws.id);
    assert.equal(after.status, "ACTIVE");
    assert.equal(after.version, before.version);
    assert.equal((await audit(ws.id, "workspace.erasure-requested")).length, 0);
  });

  await t.test("Origin, CSRF and authentication are required", async () => {
    const url = `${base}${at(T.erasure, ws.id)}`;
    const noCsrf = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin, Cookie: owner.cookie }, body: "{}" });
    assert.equal(noCsrf.status, 403);
    const noCsrfCancel = await fetch(url, { method: "DELETE", headers: { Origin: origin, Cookie: owner.cookie } });
    assert.equal(noCsrfCancel.status, 403);
    assert.equal((await request(ws.id, undefined, { password: PASSWORD, confirmName: "Erase Co" })).status, 401);
    assert.equal((await cancel(ws.id, undefined)).status, 401);
    assert.equal((await call("DELETE", T.erasure, { path: at(T.erasure, "not-a-uuid"), as: owner, contract: false })).status, 400);
  });

  await t.test("AC-TEN-053, AC-TEN-055, AC-TEN-056 request hides the workspace and emails the Owner", async () => {
    const accepted = await request(ws.id, owner, { password: PASSWORD, confirmName: "  Erase Co " });
    assert.equal(accepted.status, 202);
    const due = Date.parse(accepted.body.data.erasureDueAt);
    assert.ok(Math.abs(due - Date.now() - 30 * 86_400_000) < 60_000, "due after the 30-day default");
    const row = await state(ws.id);
    assert.equal(row.status, "ERASURE_REQUESTED");
    assert.equal(row.erasure_requested_by, ws.memberships[0]);
    assert.equal(row.erasure_due_at.toISOString(), accepted.body.data.erasureDueAt);
    const [entry] = await audit(ws.id, "workspace.erasure-requested");
    assert.equal(entry.actor_membership_id, ws.memberships[0]);

    // AC-TEN-056: every member, the Owner included, gets 404 for workspace data.
    for (const person of [owner, adminUser, manager, rep]) {
      assert.equal((await call("GET", T.workspace, { path: at(T.workspace, ws.id), as: person })).status, 404, person.name);
      assert.equal((await call("GET", T.contacts, { path: at(T.contacts, ws.id), as: person })).status, 404, person.name);
    }
    // A repeated request meets the hidden workspace.
    assert.equal((await request(ws.id, owner, { password: PASSWORD, confirmName: "Erase Co" })).status, 404);
    // Only Owners still see it, flagged, in the switcher.
    const listed = (await call("GET", T.workspaces, { as: owner })).body.data.find((w) => w.id === ws.id);
    assert.deepEqual([listed.erasureRequested, listed.erasureDueAt], [true, accepted.body.data.erasureDueAt]);
    assert.equal((await call("GET", T.workspaces, { as: rep })).body.data.some((w) => w.id === ws.id), false);

    // AC-TEN-055: the confirmation names the due time and how to cancel.
    const message = await waitForMail(owner.email, "Your Folio CRM workspace will be erased");
    assert.match(message.Text, /Erase Co/);
    assert.match(message.Text, new RegExp(new Date(due).toUTCString()));
    assert.match(message.Text, new RegExp(`/workspaces/${ws.id}/erasure`));
    assert.equal((await mail.messages(adminUser.email)).length, 0, "only the requester is emailed");
  });

  await t.test("AC-TEN-054 a non-Owner cannot cancel while erasure is requested", async () => {
    for (const person of [adminUser, rep]) assert.equal((await cancel(ws.id, person)).status, 403);
    assert.equal((await state(ws.id)).status, "ERASURE_REQUESTED");
  });

  await t.test("AC-TEN-055 cancel before the run returns the workspace to Active", async () => {
    const version = (await state(ws.id)).version;
    const cancelled = await cancel(ws.id, owner);
    assert.equal(cancelled.status, 204);
    const row = await state(ws.id);
    assert.deepEqual(
      [row.status, row.erasure_requested_at, row.erasure_due_at, row.erasure_requested_by, row.version],
      ["ACTIVE", null, null, null, version + 1],
    );
    assert.equal((await audit(ws.id, "workspace.erasure-cancelled")).length, 1);
    assert.equal((await call("GET", T.workspace, { path: at(T.workspace, ws.id), as: rep })).status, 200);
    const again = await cancel(ws.id, owner);
    assert.deepEqual([again.status, again.body.error.code], [409, "NOT_REQUESTED"]);
  });

  await t.test("cancel is refused once the runner has started", async () => {
    assert.equal((await request(ws.id, owner, { password: PASSWORD, confirmName: "Erase Co" })).status, 202);
    await admin.query("update workspaces set erasure_started_at = now() where id = $1", [ws.id]);
    const refused = await cancel(ws.id, owner);
    assert.deepEqual([refused.status, refused.body.error.code], [409, "ERASURE_STARTED"]);
    assert.equal((await state(ws.id)).status, "ERASURE_REQUESTED");
  });

  await t.test("a cancelled request sends no confirmation", async () => {
    const other = await withPassword(await user("Cal Cancel"));
    const quick = await workspace("Quick Co", [{ user: other, role: "OWNER" }]);
    // Stop the relay picking the event up before the cancel commits.
    await worker.close();
    assert.equal((await request(quick.id, other, { password: PASSWORD, confirmName: "Quick Co" })).status, 202);
    assert.equal((await cancel(quick.id, other)).status, 204);
    const restarted = await startWorker({ relayIntervalMs: 50, retryBaseMs: 200 });
    cleanup.push(() => restarted.close());
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const pending = await count(
        "select count(*) from outbox_events where workspace_id = $1 and type = 'tenancy.workspace-erasure-requested' and status <> 'PUBLISHED'",
        [quick.id],
      );
      if (pending === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
    assert.equal((await mail.messages(other.email)).length, 0);
  });

  await t.test("the end of the erasure is emailed to the requester", async () => {
    await admin.query("update workspaces set erasure_started_at = null, erasure_due_at = now() where id = $1", [ws.id]);
    await app.get(WorkspaceErasure).erase(ws.id);
    assert.equal(await state(ws.id), undefined);
    const message = await waitForMail(owner.email, "Your Folio CRM workspace was erased");
    assert.match(message.Text, /has been erased/);
  });

  await t.test("requests are rate-limited per user", async () => {
    const busy = await withPassword(await user("Rita Retry"));
    const limited = await workspace("Limit Co", [{ user: busy, role: "OWNER" }]);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      assert.equal((await request(limited.id, busy, { password: "wrong", confirmName: "Limit Co" })).status, 400);
    }
    const refused = await request(limited.id, busy, { password: PASSWORD, confirmName: "Limit Co" });
    assert.equal(refused.status, 429);
    assert.equal((await state(limited.id)).status, "ACTIVE");
  });
});
