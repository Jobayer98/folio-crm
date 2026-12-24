import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { Inject, Injectable, Module } from "@nestjs/common";
import { drizzle } from "drizzle-orm/node-postgres";
import { ApiModule, createApp } from "../dist/app.js";
import { Credentials } from "../dist/integrations/credentials.js";
import { IntegrationsErasure } from "../dist/integrations/erasure.js";
import { IntegrationsModule } from "../dist/integrations/module.js";
import { ConnectionHealth, Deliveries, SyncRuns } from "../dist/integrations/public.js";
import { IntegrationProviders } from "../dist/integrations/registry.js";
import { Database, ErasurePurgers, EventConsumer, EventHandlers, Participants } from "../dist/platform/public.js";
import { checkAdapter } from "./adapter-contract.mjs";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  create: "/api/v1/workspaces/{workspaceId}/integrations/connections/webhook",
  connection: "/api/v1/workspaces/{workspaceId}/integrations/connections/{connectionId}",
  deliveries: "/api/v1/workspaces/{workspaceId}/integrations/connections/{connectionId}/deliveries",
  replay: "/api/v1/workspaces/{workspaceId}/integrations/connections/{connectionId}/deliveries/{deliveryId}/replay",
};
const sign = (secret, timestamp, body) => `v1=${createHmac("sha256", Buffer.from(secret, "utf8")).update(`${timestamp}.${body}`).digest("hex")}`;

// A stand-in for Acquisition whose outcome the test sets per delivery.
let outcome = { status: "PROCESSED" };
const handled = [];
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
        handled.push(event.payload.deliveryId);
        await this.deliveries.completeDelivery(tx, event.payload.deliveryId, outcome);
      },
    });
  }
}
Injectable()(TestConsumer);
Inject(Deliveries)(TestConsumer, undefined, 0);
Inject(EventHandlers)(TestConsumer, undefined, 1);

// An OAuth provider for the erasure case: revocation is recorded, and refused for one token.
const revoked = [];
const fakeDescriptor = {
  code: "fakebook",
  name: "Fakebook",
  category: "LEAD_SOURCE",
  authKind: "OAUTH2",
  intake: "PER_APP",
  capabilities: ["subscriptions"],
  allowedHosts: ["auth.fake.test", "*.fake.test"],
  scopes: ["pages.read"],
  appConfig: ["FAKE_APP_ID"],
  ceilingByCapability: { "lead-source": ["leads.create"] },
  verification: { notePath: "apps/api/tests/integrations-health.test.mjs", verifiedOn: "2026-12-22" },
  webhookSecretVar: "FAKE_WEBHOOK_SECRET",
};
const fakeAdapter = {
  authorizer: {
    pkce: true,
    authorizationUrl: ({ state, codeChallenge, redirectUri, scopes }) => {
      const url = new URL("https://auth.fake.test/authorize");
      url.search = new URLSearchParams({ state, code_challenge: codeChallenge, redirect_uri: redirectUri, scope: scopes.join(" ") }).toString();
      return url;
    },
    exchange: async () => ({ accessToken: "a", scopes: [] }),
    account: async () => ({ id: "1", name: "One" }),
    async revoke({ accessToken }) {
      revoked.push(accessToken);
      if (accessToken === "refuse-me") throw new Error("provider down");
    },
  },
  verifier: {
    verify: (raw, headers, secrets) => secrets.some((secret) => createHmac("sha256", secret).update(raw).digest("hex") === headers["x-fake-signature"]),
    handshake: (query, token) => (query.token === token ? (query.challenge ?? null) : null),
  },
  parser: {
    notices: (raw) =>
      JSON.parse(raw.toString()).entries.map((entry) => ({ kind: "submission", externalAccountId: entry.account, externalObjectId: entry.id, occurredAt: new Date(0).toISOString() })),
  },
  subscriptions: {
    subscribe: async () => undefined,
    async unsubscribe(token) {
      revoked.push(`unsubscribe:${token}`);
    },
  },
};
class TestProvider {
  constructor(providers) {
    this.providers = providers;
  }
  onModuleInit() {
    this.providers.register(fakeDescriptor, fakeAdapter);
  }
}
Injectable()(TestProvider);
Inject(IntegrationProviders)(TestProvider, undefined, 0);
class TestRoot {}
Module({ imports: [ApiModule, IntegrationsModule], providers: [TestConsumer, TestProvider] })(TestRoot);

// TC-INT-006 (replay), TC-INT-007 (health, erasure), TC-INT-008 (port contract). Covers AC-INT-015, AC-INT-018,
// AC-INT-019 and AC-INT-020.
test("TC-INT-007 Integrations health, deliveries, replay, sync runs and erasure", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_integrations_health_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.FAKE_APP_ID = "fake-app";
  process.env.FAKE_WEBHOOK_SECRET = "fake-secret";
  const app = await createApp(TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const consumer = app.get(EventConsumer);
  const database = app.get(Database);
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const rep = await user("Rae Rep");
  const ws = await workspace("Health Co", [{ user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: rep, role: "REP" }]);
  const other = await workspace("Other Ltd", [{ user: owner, role: "OWNER" }]);

  const createHook = async (workspaceId = ws.id, as = owner) => {
    const res = await call("POST", T.create, { path: path(T.create, { workspaceId }), as, body: { displayName: `Form ${randomUUID().slice(0, 6)}` }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 201);
    return { id: res.body.data.connection.id, intakePath: res.body.data.connection.intakePath, secret: res.body.data.signingSecret };
  };
  const deliver = async (hook, id = randomUUID()) => {
    const body = JSON.stringify({ name: "Jo", email: "jo@example.com" });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const res = await fetch(`${base}${hook.intakePath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Folio-Timestamp": timestamp, "Folio-Signature": sign(hook.secret, timestamp, body), "Folio-Delivery-Id": id },
      body,
    });
    assert.equal(res.status, 200);
  };
  /** Runs the steps the worker would: the ledger's processor, then the consumer. */
  const drain = async () => {
    for (const [type, handler] of [["platform.inbound-received", "platform.inbound-process"], ["integrations.delivery-received", "test.lead-capture"]]) {
      const { rows } = await admin.query(
        `select o.id, o.workspace_id from outbox_events o where o.type = $1
           and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2)`,
        [type, handler],
      );
      for (const row of rows) await consumer.consume({ eventId: row.id, handler, workspaceId: row.workspace_id });
    }
  };
  const get = (connectionId, as = owner) => call("GET", T.connection, { path: path(T.connection, { workspaceId: ws.id, connectionId }), as });
  const list = (connectionId, query = "", as = owner) =>
    call("GET", T.deliveries, { path: `${path(T.deliveries, { workspaceId: ws.id, connectionId })}${query}`, as });
  const replay = (connectionId, deliveryId, as = adminUser) => call("POST", T.replay, { path: path(T.replay, { workspaceId: ws.id, connectionId, deliveryId }), as });
  const auditActions = async (id) => (await admin.query("select action, actor_type from audit_logs where entity_id = $1 order by occurred_at, id", [id])).rows;

  const hook = await createHook();

  await t.test("AC-INT-015 five failures in a row move the connection to ERROR; the next success brings it back", async () => {
    outcome = { status: "FAILED", errorCode: "PROCESSING_FAILED" };
    for (let i = 0; i < 4; i += 1) await deliver(hook);
    await drain();
    let detail = (await get(hook.id)).body.data;
    assert.equal(detail.status, "ACTIVE", "four failures are not enough");
    assert.equal(detail.lastErrorCode, "PROCESSING_FAILED");
    await deliver(hook);
    await drain();
    detail = (await get(hook.id)).body.data;
    assert.equal(detail.status, "ERROR");
    assert.equal(detail.statusReason, "PROCESSING_FAILED");
    assert.ok(detail.lastErrorAt);
    // More failures change nothing further.
    await deliver(hook);
    await drain();
    assert.equal((await get(hook.id)).body.data.version, detail.version);

    outcome = { status: "PROCESSED" };
    await deliver(hook);
    await drain();
    detail = (await get(hook.id)).body.data;
    assert.equal(detail.status, "ACTIVE");
    assert.equal(detail.statusReason, null);
    assert.ok(detail.lastSuccessAt);
    const changes = (await auditActions(hook.id)).filter((row) => row.action === "integration.status-changed");
    assert.deepEqual(changes.map((row) => row.actor_type), ["SYSTEM", "SYSTEM"], "into ERROR and back, by the system");
    assert.equal((await admin.query("select consecutive_failures from integration_connections where id = $1", [hook.id])).rows[0].consecutive_failures, 0);
  });

  await t.test("a success resets the count, a rejection does not count, and other statuses stay", async () => {
    const health = app.get(ConnectionHealth);
    const second = await createHook();
    for (let i = 0; i < 4; i += 1) await health.recordFailure(ws.id, second.id, "PROVIDER_ERRORS");
    await health.recordSuccess(ws.id, second.id);
    for (let i = 0; i < 4; i += 1) await health.recordFailure(ws.id, second.id, "PROVIDER_ERRORS");
    assert.equal((await get(second.id)).body.data.status, "ACTIVE", "4, success, 4: never 5 in a row");
    outcome = { status: "REJECTED", errorCode: "INVALID_PAYLOAD" };
    await deliver(second);
    await drain();
    assert.equal((await get(second.id)).body.data.status, "ACTIVE", "a rejected payload is not the connection's failure");
    // Five failures counted at once still move it once.
    await Promise.all(Array.from({ length: 5 }, () => health.recordFailure(ws.id, second.id, "PROVIDER_ERRORS")));
    assert.equal((await get(second.id)).body.data.status, "ERROR");
    await admin.query("update integration_connections set status = 'NEEDS_REAUTH', status_reason = 'REFRESH_REFUSED' where id = $1", [second.id]);
    await health.recordSuccess(ws.id, second.id);
    for (let i = 0; i < 6; i += 1) await health.recordFailure(ws.id, second.id, "PROVIDER_ERRORS");
    assert.equal((await get(second.id)).body.data.status, "NEEDS_REAUTH", "only ACTIVE and ERROR move");
    outcome = { status: "PROCESSED" };
  });

  await t.test("the connection shows the last 24 hours' counts", async () => {
    const counts = (await get(hook.id)).body.data.last24Hours;
    assert.deepEqual(counts, { received: 7, processed: 1, rejected: 0, failed: 6 });
  });

  await t.test("deliveries are listed newest first, filtered and paged, never with their content", async () => {
    const all = await list(hook.id);
    assert.equal(all.status, 200);
    assert.equal(all.body.data.length, 7);
    const times = all.body.data.map((row) => Date.parse(row.receivedAt));
    assert.deepEqual(times, [...times].sort((a, b) => b - a));
    assert.ok(!JSON.stringify(all.body).includes("jo@example.com"), "no payload");
    assert.deepEqual(Object.keys(all.body.data[0]).sort(), ["attempts", "errorCode", "id", "receivedAt", "status"]);
    const failed = await list(hook.id, "?status=FAILED");
    assert.equal(failed.body.data.length, 6);
    assert.ok(failed.body.data.every((row) => row.status === "FAILED" && row.errorCode === "PROCESSING_FAILED"));
    // Pages of 2 add up to the whole list.
    const seen = [];
    let cursor = null;
    do {
      const page = await list(hook.id, `?limit=2${cursor ? `&cursor=${cursor}` : ""}`);
      assert.ok(page.body.data.length <= 2);
      seen.push(...page.body.data.map((row) => row.id));
      cursor = page.body.nextCursor;
    } while (cursor);
    assert.deepEqual(seen, all.body.data.map((row) => row.id));
    const firstPage = await list(hook.id, "?limit=2");
    assert.equal((await list(hook.id, `?status=FAILED&cursor=${firstPage.body.nextCursor}`)).status, 400, "a cursor of another filter");
    const sibling = await createHook();
    assert.equal((await list(sibling.id, `?cursor=${firstPage.body.nextCursor}`)).status, 400, "a cursor of another connection");
    for (const query of ["?status=DONE", "?limit=0", "?limit=101", "?limit=1.5", "?cursor=", "?cursor=abc", "?extra=1"]) {
      assert.equal((await list(hook.id, query)).status, 400, query);
    }
    assert.equal((await list(hook.id, "", rep)).status, 403);
    assert.equal((await list(randomUUID())).status, 404);
  });

  await t.test("AC-INT-018 an Admin retries a failed delivery: processed once more and audited", async () => {
    const [failed] = (await list(hook.id, "?status=FAILED&limit=1")).body.data;
    const before = handled.filter((id) => id === failed.id).length;
    outcome = { status: "PROCESSED" };
    const res = await replay(hook.id, failed.id);
    assert.equal(res.status, 202);
    assert.equal(res.body.data.status, "RECEIVED");
    assert.equal(res.body.data.errorCode, null);
    await drain();
    assert.equal(handled.filter((id) => id === failed.id).length, before + 1, "the consumer saw it once more");
    const [row] = (await admin.query("select status, attempts from inbound_deliveries where id = $1", [failed.id])).rows;
    assert.equal(row.status, "PROCESSED");
    assert.equal(row.attempts, failed.attempts + 1);
    const audited = (await auditActions(hook.id)).filter((entry) => entry.action === "integration.delivery-replayed");
    assert.equal(audited.length, 1);
    assert.equal(audited[0].actor_type, "MEMBER");

    // Anything but FAILED is 409; a second retry of the same one too.
    const again = await replay(hook.id, failed.id);
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "DELIVERY_NOT_REPLAYABLE");
    const [expired] = (await list(hook.id, "?status=FAILED&limit=1")).body.data;
    await admin.query("update inbound_deliveries set payload = null where id = $1", [expired.id]);
    assert.equal((await replay(hook.id, expired.id)).status, 409, "content no longer kept");
  });

  await t.test("replay: permission, another connection's delivery and bad IDs", async () => {
    const [failed] = (await list(hook.id, "?status=FAILED&limit=1")).body.data;
    assert.equal((await replay(hook.id, failed.id, rep)).status, 403);
    const second = await createHook();
    assert.equal((await replay(second.id, failed.id)).status, 404, "the delivery belongs to another connection");
    assert.equal((await replay(hook.id, randomUUID())).status, 404);
    assert.equal((await call("POST", T.replay, { path: `${path(T.replay, { workspaceId: ws.id, connectionId: hook.id, deliveryId: failed.id })}?x=1`, as: adminUser })).status, 400);
    assert.equal((await call("POST", T.replay, { path: path(T.replay, { workspaceId: ws.id, connectionId: hook.id, deliveryId: "nope" }), as: adminUser, contract: false })).status, 400);
    assert.equal((await admin.query("select status from inbound_deliveries where id = $1", [failed.id])).rows[0].status, "FAILED", "nothing changed");
  });

  await t.test("sync runs: one of a kind at a time, counted, ended once", async () => {
    const runs = app.get(SyncRuns);
    const member = { kind: "MEMBER", id: ws.memberships[0] };
    const run = await runs.start(ws.id, hook.id, "BACKFILL", member);
    await assert.rejects(runs.start(ws.id, hook.id, "BACKFILL", member), (error) => error.getStatus() === 409 && error.getResponse().error.code === "SYNC_RUN_ACTIVE");
    const reconcile = await runs.start(ws.id, hook.id, "RECONCILE", { kind: "SYSTEM" });
    assert.ok(reconcile);
    assert.equal(await runs.progress(ws.id, run, { received: 3, duplicates: 1, failed: 0 }, { page: "abc" }), true);
    assert.equal(await runs.progress(ws.id, run, { received: 2, duplicates: 0, failed: 1 }, { page: "def" }), true);
    assert.throws(() => runs.progress(ws.id, run, { received: -1, duplicates: 0, failed: 0 }), RangeError);
    assert.throws(() => runs.progress(ws.id, run, { received: 0, duplicates: 0, failed: 0 }, { big: "x".repeat(5000) }), RangeError);
    assert.equal(await runs.finish(ws.id, run, { status: "COMPLETED" }), true);
    assert.equal(await runs.finish(ws.id, run, { status: "FAILED", errorCode: "LATE" }), false, "ended once");
    assert.equal(await runs.progress(ws.id, run, { received: 1, duplicates: 0, failed: 0 }), false);
    const [row] = (await admin.query("select status, received, duplicates, failed, cursor, finished_at from integration_sync_runs where id = $1", [run])).rows;
    assert.deepEqual([row.status, row.received, row.duplicates, row.failed, row.cursor.page], ["COMPLETED", 5, 1, 1, "def"]);
    assert.ok(row.finished_at);
    // A new backfill may start once the last one ended; none on a revoked or another workspace's connection.
    assert.ok(await runs.start(ws.id, hook.id, "BACKFILL", member));
    const gone = await createHook();
    await admin.query("update integration_connections set status = 'REVOKED', revoked_at = now() where id = $1", [gone.id]);
    await assert.rejects(runs.start(ws.id, gone.id, "BACKFILL", member), (error) => error.getStatus() === 409);
    await assert.rejects(runs.start(other.id, hook.id, "BACKFILL", member), (error) => error.getStatus() === 404);
  });

  await t.test("AC-INT-019 the port contract suite passes against the fake adapter, and public.ts names no provider", async (s) => {
    const raw = Buffer.from(JSON.stringify({ entries: [{ account: "111", id: "lead-1" }] }));
    await checkAdapter(s, {
      descriptor: fakeDescriptor,
      adapter: fakeAdapter,
      fixtures: { delivery: { raw, headers: { "x-fake-signature": createHmac("sha256", "fake-secret").update(raw).digest("hex") }, secret: "fake-secret" }, verifyToken: "t" },
    });
    const source = readFileSync(new URL("../src/integrations/public.ts", import.meta.url), "utf8");
    assert.ok(!/from "\.\/providers\//.test(source), "no provider module is re-exported");
    assert.ok(!/fakebook|meta|google|microsoft|tiktok|linkedin/i.test(source), "no provider name");
  });

  await t.test("AC-INT-020 erasure removes every integration row and attempts revocation, even when it fails", async () => {
    const credentials = app.get(Credentials);
    const doomed = await workspace("Doomed Co", [{ user: owner, role: "OWNER" }]);
    const keep = await createHook(other.id);
    const doomedHook = await createHook(doomed.id);
    const oauth = [];
    for (const token of ["fine-token", "refuse-me"]) {
      const { rows: [row] } = await admin.query(
        `insert into integration_connections (workspace_id, provider, display_name, external_account_id, ceiling, created_by_membership_id, grant_id)
         values ($1, 'fakebook', $2, $3, '{leads.create}', $4, gen_random_uuid()) returning id`,
        [doomed.id, `Page ${token}`, `acct-${token}`, doomed.memberships[0]],
      );
      oauth.push(row.id);
      await database.run({ workspaceId: doomed.id }, (tx) => credentials.put(tx, doomed.id, row.id, "oauth.access", Buffer.from(token), null));
      await admin.query(
        `insert into integration_account_routes (provider, external_account_id, route_key_hash, workspace_id, connection_id)
         values ('fakebook', $1, $4, $2, $3)`,
        [`acct-${token}`, doomed.id, row.id, createHash("sha256").update(`fakebook|acct-${token}`).digest()],
      );
    }
    await app.get(SyncRuns).start(doomed.id, doomedHook.id, "BACKFILL", { kind: "SYSTEM" });
    await admin.query(
      `insert into integration_oauth_states (workspace_id, membership_id, session_hash, provider, state_hash, expires_at)
       values ($1, $2, sha256('s'), 'fakebook', sha256('t'), now() + interval '10 minutes')`,
      [doomed.id, doomed.memberships[0]],
    );
    const purger = app.get(Participants).find(ErasurePurgers, "integrations.workspace");
    assert.ok(purger, "registered for the erasure runner");
    await purger.prepare(doomed.id);
    assert.ok(revoked.includes("fine-token") && revoked.includes("refuse-me"), "revocation attempted for each connection");
    assert.ok(revoked.includes("unsubscribe:fine-token"));

    // The runner's transaction; batches of 3 until nothing is left.
    const db = drizzle(admin);
    let removed = 0;
    for (let round = 0; round < 20; round += 1) {
      const batch = await db.transaction((tx) => purger.purge(tx, doomed.id, 3));
      assert.ok(batch <= 3);
      removed += batch;
      if (batch === 0) break;
    }
    assert.ok(removed >= 9);
    for (const table of ["integration_connections", "integration_credentials", "integration_account_routes", "integration_oauth_states", "integration_sync_runs"]) {
      assert.equal((await admin.query(`select count(*)::int as n from ${table} where workspace_id = $1`, [doomed.id])).rows[0].n, 0, table);
    }
    assert.equal((await admin.query("select count(*)::int as n from integration_connections where id = $1", [keep.id])).rows[0].n, 1, "another workspace is untouched");
    assert.ok((await admin.query("select count(*)::int as n from integration_connections where workspace_id = $1", [ws.id])).rows[0].n > 0);
    assert.ok(app.get(IntegrationsErasure));
  });
});
