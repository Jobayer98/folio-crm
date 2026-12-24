import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { request as httpRequest } from "node:http";
import { test } from "node:test";
import { Inject, Injectable, Module } from "@nestjs/common";
import { ApiModule, createApp } from "../dist/app.js";
import { IntegrationsModule } from "../dist/integrations/module.js";
import { Deliveries } from "../dist/integrations/public.js";
import { EventConsumer, EventHandlers, SecretVault } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  create: "/api/v1/workspaces/{workspaceId}/integrations/connections/webhook",
  connection: "/api/v1/workspaces/{workspaceId}/integrations/connections/{connectionId}",
  connections: "/api/v1/workspaces/{workspaceId}/integrations/connections",
  rotate: "/api/v1/workspaces/{workspaceId}/integrations/connections/{connectionId}/rotate-secret",
};

/** A raw POST to the public intake, so the test controls every header and byte. */
function post(base, path, body, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = httpRequest(new URL(path, base), { method: "POST", headers: { "Content-Type": "application/json", ...headers } }, (res) => {
      const parts = [];
      res.on("data", (chunk) => parts.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString() }));
    });
    req.on("error", reject);
    req.end(body);
  });
}
const sign = (secret, timestamp, body) => `v1=${createHmac("sha256", Buffer.from(secret, "utf8")).update(`${timestamp}.${body}`).digest("hex")}`;
const now = () => String(Math.floor(Date.now() / 1000));

// A stand-in for Acquisition: it takes lead-source deliveries, reads their notices and records an outcome chosen by
// the test.
const seen = [];
let outcome = { status: "PROCESSED" };
class TestConsumer {
  constructor(deliveries, handlers) {
    this.deliveries = deliveries;
    this.handlers = handlers;
  }
  onModuleInit() {
    this.deliveries.registerConsumer("lead-source", "test.lead-capture");
    this.handlers.register({
      name: "test.lead-capture",
      type: "integrations.delivery-received",
      version: 1,
      handle: async (tx, event) => {
        const notices = await this.deliveries.notices(tx, event.payload.deliveryId);
        seen.push({ event, notices });
        await this.deliveries.completeDelivery(tx, event.payload.deliveryId, outcome);
      },
    });
  }
}
Injectable()(TestConsumer);
Inject(Deliveries)(TestConsumer, undefined, 0);
Inject(EventHandlers)(TestConsumer, undefined, 1);
class TestRoot {}
Module({ imports: [ApiModule, IntegrationsModule], providers: [TestConsumer] })(TestRoot);

// TC-INT-003 (custom webhook), TC-INT-006 (hand-off) and the audit side of TC-INT-001. Covers AC-INT-002, AC-INT-007,
// AC-INT-008 (for webhook secrets), AC-INT-009, AC-INT-010 and AC-INT-017.
test("TC-INT-003 custom webhook: create, secret once, signed intake, rotation and hand-off", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_webhook_test");
  // A throwaway key for this run's vault.
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  const app = await createApp(TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const consumer = app.get(EventConsumer);
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const rep = await user("Rae Rep");
  const ws = await workspace("Hooks Co", [{ user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: rep, role: "REP" }]);
  const other = await workspace("Elsewhere Ltd", [{ user: owner, role: "OWNER" }]);

  const create = (as, body, key = randomUUID(), workspaceId = ws.id) =>
    call("POST", T.create, { path: path(T.create, { workspaceId }), as, body, headers: key ? { "Idempotency-Key": key } : {} });
  const get = (as, connectionId) => call("GET", T.connection, { path: path(T.connection, { workspaceId: ws.id, connectionId }), as });
  const rename = (as, connectionId, body) => call("PATCH", T.connection, { path: path(T.connection, { workspaceId: ws.id, connectionId }), as, body });
  const rotate = (as, connectionId, body) => call("POST", T.rotate, { path: path(T.rotate, { workspaceId: ws.id, connectionId }), as, body });
  const deliver = (target, secret, body = JSON.stringify({ name: "Jordan Price", email: "jordan@example.com" }), extra = {}) => {
    const timestamp = extra.timestamp ?? now();
    return post(base, target, body, {
      "Folio-Timestamp": timestamp,
      "Folio-Signature": extra.signature ?? sign(secret, timestamp, body),
      ...(extra.headers ?? {}),
    });
  };
  const ledger = async (connectionId) =>
    (await admin.query("select id, status, error_code, external_id from inbound_deliveries where target_id = $1 order by received_at", [connectionId])).rows;
  /** Runs the background steps the worker would: the ledger's processor, then the consumer. */
  const drain = async () => {
    for (const handler of ["platform.inbound-process", "test.lead-capture"]) {
      const type = handler === "test.lead-capture" ? "integrations.delivery-received" : "platform.inbound-received";
      const { rows } = await admin.query(
        `select o.id, o.workspace_id from outbox_events o where o.type = $1
           and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2)`,
        [type, handler],
      );
      for (const row of rows) await consumer.consume({ eventId: row.id, handler, workspaceId: row.workspace_id });
    }
  };

  let hook;
  let secret;
  await t.test("AC-INT-007 an Admin creates a webhook and sees its secret exactly once", async () => {
    const key = randomUUID();
    const res = await create(adminUser, { displayName: "  Website enquiry form " }, key);
    assert.equal(res.status, 201);
    hook = res.body.data.connection;
    secret = res.body.data.signingSecret;
    assert.match(secret, /^whsec_[A-Za-z0-9_-]{43}$/);
    assert.equal(hook.displayName, "Website enquiry form");
    assert.equal(hook.status, "ACTIVE");
    assert.equal(hook.provider, "custom-webhook");
    assert.deepEqual(hook.ceiling, ["leads.create", "leads.assign"]);
    assert.match(hook.intakePath, /^\/hooks\/c\/[A-Za-z0-9_-]{22}$/);

    // The same key again: the same connection, without the secret.
    const again = await create(adminUser, { displayName: "  Website enquiry form " }, key);
    assert.equal(again.status, 201);
    assert.equal(again.body.data.connection.id, hook.id);
    assert.equal(again.body.data.signingSecret, null);
    assert.equal((await create(adminUser, { displayName: "Other" }, key)).status, 409, "same key, other body");
    assert.equal((await admin.query("select count(*)::int as n from integration_connections where workspace_id = $1", [ws.id])).rows[0].n, 1);

    // No later read returns it, and nothing stored holds it readable.
    const reads = [await get(owner, hook.id), await call("GET", T.connections, { path: path(T.connections, { workspaceId: ws.id }), as: owner })];
    for (const res of reads) assert.ok(!JSON.stringify(res.body).includes(secret));
    const stored = JSON.stringify((await admin.query("select * from integration_credentials")).rows) +
      JSON.stringify((await admin.query("select * from idempotency_keys")).rows) +
      JSON.stringify((await admin.query("select * from audit_logs")).rows) +
      JSON.stringify((await admin.query("select * from outbox_events")).rows);
    assert.ok(!stored.includes(secret.slice(6)) && !stored.includes(Buffer.from(secret).toString("hex")), "no readable copy anywhere");
    const vault = app.get(SecretVault);
    const [row] = (await admin.query("select * from integration_credentials where connection_id = $1", [hook.id])).rows;
    assert.equal(row.purpose, "webhook.signing-secret");
    const opened = vault.open({ workspaceId: ws.id, purpose: "webhook.signing-secret", recordId: hook.id }, {
      keyVersion: row.key_version, wrappedKey: row.wrapped_key, nonce: row.nonce, ciphertext: row.ciphertext,
    });
    assert.equal(opened.toString("utf8"), secret);
  });

  await t.test("creation rules: permission, idempotency key, names", async () => {
    assert.equal((await create(rep, { displayName: "Mine" })).status, 403);
    const missing = await create(owner, { displayName: "No key" }, null);
    assert.equal(missing.status, 400);
    assert.equal(missing.body.error.code, "IDEMPOTENCY_KEY_REQUIRED");
    for (const body of [{}, { displayName: "" }, { displayName: "   " }, { displayName: "x".repeat(101) }, { displayName: "a\u0007b" }, { displayName: "ok", extra: 1 }, { displayName: 7 }]) {
      assert.equal((await create(owner, body)).status, 400, JSON.stringify(body));
    }
    assert.equal((await create(owner, { displayName: "x".repeat(100) })).status, 201, "100 characters is allowed");
  });

  await t.test("AC-INT-009 AC-INT-017 a signed delivery is stored once and handed to its consumer", async () => {
    const body = JSON.stringify({ name: "Jordan Price", email: "jordan@example.com", utm: { campaign: "spring" } });
    const res = await deliver(hook.intakePath, secret, body, { headers: { "Folio-Delivery-Id": "enquiry-1" } });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(res.text), { received: true });
    assert.equal(res.headers["set-cookie"], undefined);
    // The same delivery ID again is acknowledged and stored once.
    assert.equal((await deliver(hook.intakePath, secret, body, { headers: { "Folio-Delivery-Id": "enquiry-1" } })).status, 200);
    assert.deepEqual((await ledger(hook.id)).map((row) => [row.status, row.external_id]), [["RECEIVED", "enquiry-1"]]);

    await drain();
    assert.equal(seen.length, 1);
    const [{ event, notices }] = seen;
    assert.deepEqual(event.payload, { deliveryId: (await ledger(hook.id))[0].id, connectionId: hook.id, capability: "lead-source" });
    assert.equal(notices.length, 1);
    assert.equal(notices[0].kind, "submission");
    assert.equal(notices[0].externalAccountId, hook.id);
    assert.equal(notices[0].externalObjectId, "enquiry-1");
    assert.deepEqual(notices[0].payload, JSON.parse(body));
    assert.deepEqual((await ledger(hook.id)).map((row) => row.status), ["PROCESSED"]);
    // Running the steps again changes nothing.
    await drain();
    assert.equal(seen.length, 1);

    // Without a delivery ID the body's hash identifies it; the consumer's rejection is recorded with its code.
    outcome = { status: "REJECTED", errorCode: "MAPPING_FAILED" };
    assert.equal((await deliver(hook.intakePath, secret, JSON.stringify({ name: "Mei Tanaka" }))).status, 200);
    await drain();
    const rows = await ledger(hook.id);
    assert.deepEqual(rows.map((row) => [row.status, row.error_code]), [["PROCESSED", null], ["REJECTED", "MAPPING_FAILED"]]);
    assert.match(rows[1].external_id, /^[0-9a-f]{64}$/);
    outcome = { status: "PROCESSED" };
  });

  await t.test("AC-INT-009 forged, stale, future, unsigned and unknown deliveries get the uniform 404 and store nothing", async () => {
    const before = (await ledger(hook.id)).length;
    const body = JSON.stringify({ name: "Forged" });
    const old = String(Math.floor(Date.now() / 1000) - 301);
    // Past the 300 seconds by enough that the clock moving on before it is sent does not bring it inside.
    const future = String(Math.floor(Date.now() / 1000) + 310);
    const answers = [
      await deliver(hook.intakePath, "whsec_wrong", body),
      await deliver(hook.intakePath, secret, body, { timestamp: old }),
      await deliver(hook.intakePath, secret, body, { timestamp: future }),
      await post(base, hook.intakePath, body, {}),
      await deliver(hook.intakePath, secret, body, { signature: sign(secret, now(), `${body} `) }),
      await deliver(hook.intakePath, secret, body, { signature: "v1=zz" }),
      await deliver(hook.intakePath, secret, body, { timestamp: "12abc" }),
      await deliver(hook.intakePath, secret, "[1,2]"),
      await deliver(hook.intakePath, secret, "not json"),
      await deliver(hook.intakePath, secret, body, { headers: { "Folio-Delivery-Id": "x".repeat(201) } }),
      await deliver("/hooks/c/AAAAAAAAAAAAAAAAAAAAAA", secret, body),
      await deliver("/hooks/c/short", secret, body),
    ];
    for (const res of answers) {
      assert.equal(res.status, 404, res.text);
      assert.deepEqual(Object.keys(JSON.parse(res.text).error).sort(), ["code", "message", "requestId"]);
      assert.equal(JSON.parse(res.text).error.code, "NOT_FOUND");
    }
    // 300 seconds old is still inside the window.
    assert.equal((await deliver(hook.intakePath, secret, JSON.stringify({ name: "Edge" }), { timestamp: String(Math.floor(Date.now() / 1000) - 295) })).status, 200);
    assert.equal((await ledger(hook.id)).length, before + 1);
    // Another workspace's connection with this one's secret is refused too.
    const foreign = await create(owner, { displayName: "Theirs" }, randomUUID(), other.id);
    assert.equal((await deliver(foreign.body.data.connection.intakePath, secret, body)).status, 404);
  });

  await t.test("AC-INT-009 equal content under two delivery IDs in one second is two deliveries, a repeated ID is one", async () => {
    const before = (await ledger(hook.id)).length;
    const body = JSON.stringify({ name: "Twice" });
    const timestamp = now();
    for (const id of ["first", "first", "second"]) assert.equal((await deliver(hook.intakePath, secret, body, { timestamp, headers: { "Folio-Delivery-Id": id } })).status, 200);
    assert.deepEqual((await ledger(hook.id)).slice(before).map((row) => row.external_id).sort(), ["first", "second"]);
    await drain();
    seen.length = 2;
  });

  await t.test("two connections of a workspace may be sent the same delivery ID", async () => {
    const made = await create(owner, { displayName: "Second site" });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    const { connection, signingSecret } = made.body.data;
    const headers = { "Folio-Delivery-Id": "shared-id" };
    assert.equal((await deliver(hook.intakePath, secret, JSON.stringify({ name: "One" }), { headers })).status, 200);
    assert.equal((await deliver(connection.intakePath, signingSecret, JSON.stringify({ name: "Two" }), { headers })).status, 200);
    for (const id of [hook.id, connection.id]) assert.equal((await ledger(id)).filter((row) => row.external_id === "shared-id").length, 1);
    await drain();
    assert.equal(seen.length, 4, "both reach the consumer");
    seen.length = 2;
  });

  await t.test("AC-INT-010 rotation: the previous secret works for 24 hours, then stops", async () => {
    const version = (await get(owner, hook.id)).body.data.version;
    assert.equal((await rotate(rep, hook.id, { expectedVersion: version })).status, 403);
    assert.equal((await rotate(owner, hook.id, { expectedVersion: version + 5 })).status, 409);
    const res = await rotate(owner, hook.id, { expectedVersion: version });
    assert.equal(res.status, 200);
    const fresh = res.body.data.signingSecret;
    assert.notEqual(fresh, secret);
    const until = Date.parse(res.body.data.previousValidUntil);
    assert.ok(Math.abs(until - (Date.now() + 24 * 3600_000)) < 60_000, "24 hours from now");
    assert.equal((await deliver(hook.intakePath, fresh, JSON.stringify({ n: 1 }))).status, 200, "new secret");
    assert.equal((await deliver(hook.intakePath, secret, JSON.stringify({ n: 2 }))).status, 200, "previous secret within the overlap");
    // The overlap ends.
    await admin.query("update integration_credentials set expires_at = now() - interval '1 second' where connection_id = $1 and purpose = 'webhook.signing-secret.previous'", [hook.id]);
    assert.equal((await deliver(hook.intakePath, secret, JSON.stringify({ n: 3 }))).status, 404, "previous secret after the overlap");
    assert.equal((await deliver(hook.intakePath, fresh, JSON.stringify({ n: 4 }))).status, 200);
    // A second rotation drops the oldest secret at once.
    const second = await rotate(adminUser, hook.id, { expectedVersion: version + 1 });
    assert.equal(second.status, 200);
    assert.equal((await deliver(hook.intakePath, fresh, JSON.stringify({ n: 5 }))).status, 200, "the one before stays for its overlap");
    assert.equal((await deliver(hook.intakePath, second.body.data.signingSecret, JSON.stringify({ n: 6 }))).status, 200);
    const purposes = (await admin.query("select purpose from integration_credentials where connection_id = $1 order by purpose", [hook.id])).rows.map((row) => row.purpose);
    assert.deepEqual(purposes, ["webhook.signing-secret", "webhook.signing-secret.previous"]);
    secret = second.body.data.signingSecret;
  });

  await t.test("rename, and the states that receive nothing", async () => {
    const current = (await get(owner, hook.id)).body.data;
    assert.equal((await rename(rep, hook.id, { expectedVersion: current.version, displayName: "Nope" })).status, 403);
    assert.equal((await rename(owner, hook.id, { expectedVersion: current.version - 1, displayName: "Stale" })).status, 409);
    const renamed = await rename(owner, hook.id, { expectedVersion: current.version, displayName: "Website form" });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.data.displayName, "Website form");
    assert.equal(renamed.body.data.version, current.version + 1);
    assert.equal((await rename(owner, randomUUID(), { expectedVersion: 1, displayName: "Ghost" })).status, 404);

    // BR-INT-004: an ERROR connection still receives; SUSPENDED and REVOKED get the uniform 404.
    await admin.query("update integration_connections set status = 'ERROR', status_reason = 'PROVIDER_ERRORS' where id = $1", [hook.id]);
    assert.equal((await deliver(hook.intakePath, secret, JSON.stringify({ s: 1 }))).status, 200);
    await admin.query("update integration_connections set status = 'SUSPENDED', status_reason = 'WORKSPACE_SUSPENDED' where id = $1", [hook.id]);
    assert.equal((await deliver(hook.intakePath, secret, JSON.stringify({ s: 2 }))).status, 404);
    // A delivery accepted before the suspension is rejected at hand-off, not passed on.
    const waiting = (await ledger(hook.id)).filter((row) => row.status === "RECEIVED").length;
    const handed = seen.length;
    await drain();
    assert.equal(seen.length, handed, "nothing reached the consumer");
    assert.ok((await ledger(hook.id)).filter((row) => row.error_code === "CONNECTION_INACTIVE").length >= waiting);
    await admin.query("update integration_connections set status = 'REVOKED', revoked_at = now(), status_reason = null where id = $1", [hook.id]);
    assert.equal((await deliver(hook.intakePath, secret, JSON.stringify({ s: 3 }))).status, 404);
    const after = (await get(owner, hook.id)).body.data;
    assert.equal((await rename(owner, hook.id, { expectedVersion: after.version, displayName: "Late" })).body.error.code, "CONNECTION_REVOKED");
    assert.equal((await rotate(owner, hook.id, { expectedVersion: after.version })).body.error.code, "CONNECTION_REVOKED");
  });

  await t.test("AC-INT-002 one audit entry per change, with the member and no secret", async () => {
    const { rows } = await admin.query(
      "select action, actor_membership_id, changes from audit_logs where entity_type = 'integration' and workspace_id = $1 order by occurred_at",
      [ws.id],
    );
    const forHook = rows.filter((row) => row.action !== "integration.connected" || row.changes.displayName === "Website enquiry form");
    assert.deepEqual(forHook.map((row) => row.action), ["integration.connected", "integration.secret-rotated", "integration.secret-rotated", "integration.renamed"]);
    assert.deepEqual(forHook[0].changes, { provider: "custom-webhook", displayName: "Website enquiry form", status: "ACTIVE" });
    assert.equal(forHook[0].actor_membership_id, ws.memberships[1]);
    assert.deepEqual(forHook[3].changes, { displayName: { old: "Website enquiry form", new: "Website form" } });
    assert.ok(!JSON.stringify(rows).includes("whsec_"));
  });

  await t.test("the credentials take part in key rotation, across workspaces", async () => {
    const counts = await app.get(SecretVault).rewrapAll();
    const stored = (await admin.query("select count(*)::int as n from integration_credentials")).rows[0].n;
    assert.deepEqual(counts["integrations.credentials"], { 1: stored });
  });
});
