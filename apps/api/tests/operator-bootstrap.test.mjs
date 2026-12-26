import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { readOperatorBootstrap } from "@folio/config/env";
import { bootstrapSuperAdmin } from "../dist/operator-console/public.js";
import { inviteFirstSuperAdmin } from "../dist/operator-console/super-admin.js";
import { EventHandlers, OperatorDatabase } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { PASSWORD, startConsole } from "./operator-stack.mjs";

const local = {
  NODE_ENV: "development", PGHOST: "127.0.0.1", REDIS_HOST: "127.0.0.1", OPERATOR_DB_PASSWORD: "test-only",
};
const first = { email: "admin@folio.test", name: "Platform Admin" };

test("only local development defaults to a recipient", () => {
  assert.deepEqual(readOperatorBootstrap(local), first);
  for (const change of [
    { OPERATOR_DB_PASSWORD: "" }, { OPERATOR_BOOTSTRAP_EMAIL: "" }, { NODE_ENV: "test" }, { NODE_ENV: undefined },
    { API_HOST: "0.0.0.0" }, { PGHOST: "postgres" }, { REDIS_HOST: "redis" }, { MAIL_TRANSPORT: "smtp" },
    { ADMIN_ORIGIN: "https://admin.example.test" },
  ]) assert.equal(readOperatorBootstrap({ ...local, ...change }), null);
  const server = { ...local, NODE_ENV: "production", ADMIN_ORIGIN: "https://admin.example.test", MAIL_TRANSPORT: "smtp" };
  assert.equal(readOperatorBootstrap(server), null);
  const enabled = { ...server, OPERATOR_BOOTSTRAP_EMAIL: "owner@example.test", OPERATOR_BOOTSTRAP_NAME: "Owner" };
  assert.deepEqual(readOperatorBootstrap(enabled), { email: "owner@example.test", name: "Owner" });
  assert.throws(() => readOperatorBootstrap({ ...enabled, OPERATOR_DB_PASSWORD: "" }), /OPERATOR_DB_PASSWORD/);
  assert.throws(() => readOperatorBootstrap({ ...enabled, ADMIN_ORIGIN: "http://admin.example.test" }), /ADMIN_ORIGIN/);
  assert.throws(() => readOperatorBootstrap({ ...enabled, MAIL_TRANSPORT: undefined }), /MAIL_TRANSPORT/);
});

// TC-OPS-001, TC-OPS-004. AC-OPS-001, 002, 010, 012.
test("first startup invites once, even under concurrent startup, and never changes an existing account", async (t) => {
  process.env.WORKER_HEALTH_PORT = "0";
  const { app, admin, count, mail, entries, accept, browser, cleanup } = await startConsole(t, "folio_first_operator_test", { mail: true });
  const db = app.get(OperatorDatabase);
  const start = (input = first) => bootstrapSuperAdmin(db, input);
  const invitations = () => count("select count(*) from outbox_events where type = 'operator-console.operator-invited'");
  await assert.rejects(start({ ...first, email: "bad" }), /Invalid email/);
  await assert.rejects(start({ ...first, name: " " }), /Invalid name/);
  await admin.query("alter table operator_audit_logs add constraint reject_invite check (action <> 'operator.invite')");
  await assert.rejects(start());
  assert.equal(await count("select count(*) from operators"), 0);
  assert.equal(await invitations(), 0);
  await admin.query("alter table operator_audit_logs drop constraint reject_invite");

  assert.deepEqual((await Promise.all([start(), start(), start()])).sort(), [false, false, true]);
  assert.equal(await start({ email: "another@folio.test", name: "Another" }), false);
  assert.equal(await count("select count(*) from operators"), 1);
  assert.equal(await invitations(), 1);
  const log = await entries("action = 'operator.invite'");
  assert.equal(log.length, 1);
  const { rows: [event] } = await admin.query("select id, payload from outbox_events where type = 'operator-console.operator-invited'");
  assert.deepEqual(log[0].details, { bootstrapEventId: event.id });
  assert.deepEqual(event.payload, { operatorId: log[0].resource_id });

  const worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 100 });
  cleanup.push(() => worker.close());
  for (let i = 0; i < 150 && !(await mail.messages(first.email)).length; i++) await delay(100);
  const messages = await mail.messages(first.email);
  assert.equal(messages.length, 1);
  const token = /\/accept-invitation#token=([A-Za-z0-9_-]{43})/.exec(messages[0].Text)?.[1];
  assert.ok(token && !JSON.stringify(log).includes(token));
  assert.equal(await start(), false);
  const account = await accept(token);
  assert.equal(account.me.role, "Super Admin");
  const client = await browser();
  assert.equal((await client.call("POST", "accept-invitation", { body: { token, password: PASSWORD } })).code, "LINK_INVALID");
  const snapshot = async () => (await admin.query("select * from operators")).rows;
  const before = await snapshot();
  assert.equal(await start({ ...first, name: "Renamed" }), false);
  assert.ok(JSON.stringify(before) === JSON.stringify(await snapshot()));
  await admin.query("update operators set status = 'SUSPENDED'");
  assert.equal(await start(), false);
  assert.equal(await count("select count(*) from operators where status = 'SUSPENDED'"), 1);
  assert.equal(await invitations(), 1);
});

test("a delayed automatic invitation cannot replace the server command's link", async (t) => {
  const { app, admin, accept } = await startConsole(t, "folio_first_operator_manual_test");
  const db = app.get(OperatorDatabase);
  await bootstrapSuperAdmin(db, first);
  const { rows: [event] } = await admin.query("select id, payload from outbox_events where type = 'operator-console.operator-invited'");
  const delivery = app.get(EventHandlers).named("operator.invitation-email");
  await inviteFirstSuperAdmin(db, first);
  assert.equal(await delivery.prepare(null, event), null);
  const link = await inviteFirstSuperAdmin(db, { name: "Owner", email: "owner@folio.test" });
  assert.equal(await delivery.prepare(null, event), null);
  assert.equal((await accept(link.split("#token=")[1])).me.email, "owner@folio.test");
});
