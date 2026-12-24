import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { Inject, Injectable, Module } from "@nestjs/common";
import { ApiModule, createApp } from "../dist/app.js";
import { Disconnections } from "../dist/integrations/disconnect.js";
import { IntegrationsModule } from "../dist/integrations/module.js";
import { AccessTokens, ConnectionPrincipals, GrantRefused, ProviderUnavailable } from "../dist/integrations/public.js";
import { IntegrationProviders } from "../dist/integrations/registry.js";
import { Database, Purges, SecretVault } from "../dist/platform/public.js";
import { client, origin, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  start: "/api/v1/workspaces/{workspaceId}/integrations/connections/oauth",
  connection: "/api/v1/workspaces/{workspaceId}/integrations/connections/{connectionId}",
  reauthorize: "/api/v1/workspaces/{workspaceId}/integrations/connections/{connectionId}/reauthorize",
  disconnect: "/api/v1/workspaces/{workspaceId}/integrations/connections/{connectionId}/disconnect",
};

// A provider that exists only in this test: OAuth with PKCE, per-provider intake, refresh, revocation and
// subscriptions, with every call recorded and every failure switchable.
const fake = {
  calls: [],
  exchangeDown: false,
  refreshRefused: false,
  refreshDelay: 0,
  onRefresh: null,
  revokeFails: false,
  serial: 0,
};
const sha256 = (value) => createHash("sha256").update(value).digest();
const signBody = (body) => createHmac("sha256", process.env.FAKE_WEBHOOK_SECRET).update(body).digest("hex");
const adapter = {
  authorizer: {
    pkce: true,
    authorizationUrl({ state, codeChallenge, redirectUri, scopes }) {
      const url = new URL("https://auth.fake.test/authorize");
      url.search = new URLSearchParams({ state, code_challenge: codeChallenge, redirect_uri: redirectUri, scope: scopes.join(" ") }).toString();
      return url;
    },
    async exchange({ code, codeVerifier, redirectUri }) {
      fake.calls.push({ kind: "exchange", code, codeVerifier, redirectUri });
      if (fake.exchangeDown) throw new ProviderUnavailable("down");
      fake.serial += 1;
      // A token close to expiry, so the first use refreshes it.
      return { accessToken: `access-${fake.serial}`, refreshToken: `refresh-${fake.serial}`, expiresAt: new Date(Date.now() + 60_000), scopes: ["pages.read"] };
    },
    async refresh(refreshToken) {
      fake.calls.push({ kind: "refresh", refreshToken });
      if (fake.refreshDelay) await new Promise((resolve) => setTimeout(resolve, fake.refreshDelay));
      if (fake.onRefresh) await fake.onRefresh();
      if (fake.refreshRefused) throw new GrantRefused("refused");
      fake.serial += 1;
      return { accessToken: `access-${fake.serial}`, refreshToken: `refresh-${fake.serial}`, expiresAt: new Date(Date.now() + 3_600_000), scopes: ["pages.read"] };
    },
    async revoke(tokens) {
      fake.calls.push({ kind: "revoke", ...tokens });
      if (fake.revokeFails) throw new ProviderUnavailable("down");
    },
    // The code names the account the member chose at the provider.
    async account() {
      const code = fake.calls.findLast((call) => call.kind === "exchange").code;
      return { id: code.replace(/^acct-/, ""), name: `Page ${code}` };
    },
  },
  verifier: {
    verify: (raw, headers, secrets) =>
      secrets.some((secret) => createHmac("sha256", secret).update(raw).digest("hex") === headers["x-fake-signature"]),
    handshake: (query, token) => (query.mode === "subscribe" && query.token === token ? (query.challenge ?? null) : null),
  },
  parser: {
    notices: (raw) =>
      JSON.parse(raw.toString()).entries.map((entry) => ({
        kind: "submission",
        externalAccountId: entry.account,
        externalObjectId: entry.id,
        occurredAt: new Date().toISOString(),
        payload: { name: entry.name },
      })),
  },
  subscriptions: {
    async subscribe() {},
    async unsubscribe(accessToken, accountId) {
      fake.calls.push({ kind: "unsubscribe", accessToken, accountId });
    },
  },
};
class TestProvider {
  constructor(providers) {
    this.providers = providers;
  }
  onModuleInit() {
    this.providers.register(
      {
        code: "fakebook",
        name: "Fakebook",
        category: "LEAD_SOURCE",
        authKind: "OAUTH2",
        intake: "PER_APP",
        capabilities: ["subscriptions"],
        allowedHosts: ["auth.fake.test"],
        scopes: ["pages.read"],
        appConfig: ["FAKE_APP_ID"],
        ceilingByCapability: { "lead-source": ["leads.create", "leads.assign"] },
        verification: { notePath: "apps/api/tests/integrations-oauth.test.mjs", verifiedOn: "2026-12-22" },
        webhookSecretVar: "FAKE_WEBHOOK_SECRET",
        verifyTokenVar: "FAKE_VERIFY_TOKEN",
      },
      adapter,
    );
  }
}
Injectable()(TestProvider);
Inject(IntegrationProviders)(TestProvider, undefined, 0);
class TestRoot {}
Module({ imports: [ApiModule, IntegrationsModule], providers: [TestProvider] })(TestRoot);

// TC-INT-002 (OAuth connect), TC-INT-004 (refresh), TC-INT-005 (disconnect) and the routing side of TC-INT-007.
// Covers AC-INT-004, AC-INT-005, AC-INT-006, AC-INT-008, AC-INT-011 to AC-INT-014 and AC-INT-016.
test("TC-INT-002 OAuth connections: state, PKCE, routing, refresh, reauthorize and disconnect", async (t) => {
  const { admin, user, workspace, cleanup, redisCommand } = await startStack(t, "folio_oauth_test");
  // Start windows and revocation tries live in Redis; a step that needs a fresh budget clears them.
  const resetLimits = () => redisCommand("FLUSHDB");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.FAKE_APP_ID = "fake-app";
  process.env.FAKE_WEBHOOK_SECRET = randomBytes(32).toString("hex");
  process.env.FAKE_VERIFY_TOKEN = "verify-me";
  const app = await createApp(TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const database = app.get(Database);
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const rep = await user("Rae Rep");
  const ws = await workspace("Pages Co", [{ user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: rep, role: "REP" }]);
  const rival = await workspace("Rival Ltd", [{ user: owner, role: "OWNER" }]);

  const start = (as, provider = "fakebook", workspaceId = ws.id) =>
    call("POST", T.start, { path: path(T.start, { workspaceId }), as, body: { provider } });
  const params = (res) => new URL(res.body.data.authorizationUrl).searchParams;
  /** The provider's return, without following the redirect. */
  const callback = async (as, query, provider = "fakebook") => {
    const res = await fetch(`${base}/api/v1/oauth/${provider}/callback?${new URLSearchParams(query)}`, {
      redirect: "manual",
      headers: as ? { Cookie: as.cookie } : {},
    });
    return { status: res.status, location: res.headers.get("location"), cache: res.headers.get("cache-control") };
  };
  const connect = async (as, account, workspaceId = ws.id) => {
    const started = await start(as, "fakebook", workspaceId);
    assert.equal(started.status, 200);
    return callback(as, { state: params(started).get("state"), code: `acct-${account}` });
  };
  const get = (as, connectionId) => call("GET", T.connection, { path: path(T.connection, { workspaceId: ws.id, connectionId }), as });
  const listPath = `/w/${ws.id}/settings/integrations`;
  /** A second sign-in of the same person: another session family. */
  const otherSession = async (person) => {
    const access = randomBytes(32).toString("base64url");
    await admin.query(
      `insert into auth_sessions (user_id, family_id, access_hash, refresh_hash, expires_at)
       values ($1, $2, $3, $4, now() + interval '30 days')`,
      [person.id, randomUUID(), sha256(access).toString("hex"), sha256(randomUUID()).toString("hex")],
    );
    return { ...person, cookie: `folio_access=${access}` };
  };
  const auditOf = async (id) =>
    (await admin.query("select action, actor_type from audit_logs where entity_id = $1 order by occurred_at, id", [id])).rows;

  let page;
  await t.test("AC-INT-004 an Admin connects through the provider with PKCE and a fixed return address", async () => {
    const started = await start(adminUser);
    assert.equal(started.status, 200);
    const query = params(started);
    assert.equal(query.get("redirect_uri"), `${origin}/api/v1/oauth/fakebook/callback`);
    assert.match(query.get("state"), /^[A-Za-z0-9_-]{43}$/);
    const expires = new Date(started.body.data.expiresAt).getTime() - Date.now();
    assert.ok(expires > 9 * 60_000 && expires <= 10 * 60_000, "the state lives 10 minutes");
    // Only the state's hash is stored.
    const stored = JSON.stringify((await admin.query("select * from integration_oauth_states")).rows);
    assert.ok(!stored.includes(query.get("state")));

    const back = await callback(adminUser, { state: query.get("state"), code: "acct-111", redirect_uri: "https://evil.test/" });
    assert.equal(back.status, 303);
    assert.equal(back.cache, "no-store");
    assert.match(back.location, new RegExp(`^${listPath}/[0-9a-f-]{36}$`), "a fixed Folio path, whatever the query says");
    page = back.location.split("/").at(-1);
    const exchange = fake.calls.findLast((entry) => entry.kind === "exchange");
    assert.equal(sha256(exchange.codeVerifier).toString("base64url"), query.get("code_challenge"), "PKCE verifier matches the challenge");
    assert.equal(exchange.redirectUri, `${origin}/api/v1/oauth/fakebook/callback`);

    const detail = await get(owner, page);
    assert.equal(detail.status, 200);
    assert.equal(detail.body.data.status, "ACTIVE");
    assert.equal(detail.body.data.externalAccountId, "111");
    assert.deepEqual(detail.body.data.grantedScopes, ["pages.read"]);
    assert.deepEqual(detail.body.data.ceiling, ["leads.create", "leads.assign"]);
    assert.ok(!JSON.stringify(detail.body).includes("access-") && !JSON.stringify(detail.body).includes("refresh-"));
    const sealed = JSON.stringify((await admin.query("select * from integration_credentials where connection_id = $1", [page])).rows);
    assert.ok(!sealed.includes("access-") && !sealed.includes("refresh-"), "tokens are sealed");
    assert.deepEqual(
      (await admin.query("select purpose from integration_credentials where connection_id = $1 order by purpose", [page])).rows.map((row) => row.purpose),
      ["oauth.access", "oauth.refresh"],
    );
    const [route] = (await admin.query("select status, workspace_id from integration_account_routes where connection_id = $1", [page])).rows;
    assert.equal(route.status, "ACTIVE");
    assert.deepEqual((await auditOf(page)).map((row) => row.action), ["integration.connected"]);
    const audited = JSON.stringify((await admin.query("select * from audit_logs where entity_id = $1", [page])).rows);
    assert.ok(!audited.includes("access-"));
  });

  await t.test("AC-INT-005 a state is single use, short lived and bound to the member and session", async () => {
    const reuse = await start(adminUser);
    const state = params(reuse).get("state");
    // Another person, or the same person in another sign-in, cannot spend it, and trying spends it.
    assert.equal((await callback(owner, { state, code: "acct-500" })).location, "/workspaces?error=OAUTH_STATE_INVALID");
    assert.equal((await callback(adminUser, { state, code: "acct-500" })).location, "/workspaces?error=OAUTH_STATE_INVALID", "spent");

    const session = await start(adminUser);
    const elsewhere = await otherSession(adminUser);
    assert.equal(
      (await callback(elsewhere, { state: params(session).get("state"), code: "acct-500" })).location,
      "/workspaces?error=OAUTH_STATE_INVALID",
    );

    const expired = await start(adminUser);
    await admin.query("update integration_oauth_states set created_at = now() - interval '11 minutes', expires_at = now() - interval '1 second' where consumed_at is null");
    assert.equal((await callback(adminUser, { state: params(expired).get("state"), code: "acct-500" })).location, "/workspaces?error=OAUTH_STATE_INVALID");

    const crossed = await start(adminUser);
    assert.equal(
      (await callback(adminUser, { state: params(crossed).get("state"), code: "acct-500" }, "other-provider")).location,
      "/workspaces?error=OAUTH_STATE_INVALID",
      "a state works only for its own provider",
    );
    for (const query of [{}, { state: "x".repeat(600), code: "acct-500" }, { state: "unknown", code: "acct-500" }]) {
      assert.equal((await callback(adminUser, query)).location, "/workspaces?error=OAUTH_STATE_INVALID");
    }
    assert.equal((await callback(null, { state: "unknown" })).status, 401, "the return needs a signed-in member");

    // A member who lost the role between start and return is refused.
    const demoted = await start(adminUser);
    await admin.query("update workspace_memberships set role = 'REP' where id = $1", [ws.memberships[1]]);
    assert.equal((await callback(adminUser, { state: params(demoted).get("state"), code: "acct-500" })).location, `${listPath}?error=OAUTH_STATE_INVALID`);
    await admin.query("update workspace_memberships set role = 'ADMIN' where id = $1", [ws.memberships[1]]);
    assert.equal((await admin.query("select count(*)::int as n from integration_connections where external_account_id = '500'")).rows[0].n, 0);
  });

  await t.test("the daily purge removes states a day after they expire", async () => {
    const before = (await admin.query("select count(*)::int as n from integration_oauth_states")).rows[0].n;
    await admin.query(
      "update integration_oauth_states set created_at = now() - interval '2 days', expires_at = now() - interval '25 hours' where id = (select id from integration_oauth_states order by created_at limit 1)",
    );
    await app.get(Purges).run();
    assert.equal((await admin.query("select count(*)::int as n from integration_oauth_states")).rows[0].n, before - 1);
  });

  await t.test("denied consent and provider failures return to the list with a code", async () => {
    const denied = await start(adminUser);
    assert.equal((await callback(adminUser, { state: params(denied).get("state"), error: "access_denied" })).location, `${listPath}?error=OAUTH_DENIED`);
    const noCode = await start(adminUser);
    assert.equal((await callback(adminUser, { state: params(noCode).get("state") })).location, `${listPath}?error=OAUTH_DENIED`);
    fake.exchangeDown = true;
    const down = await start(adminUser);
    assert.equal((await callback(adminUser, { state: params(down).get("state"), code: "acct-600" })).location, `${listPath}?error=PROVIDER_UNAVAILABLE`);
    fake.exchangeDown = false;
  });

  await t.test("starting: permission, provider availability, body rules and the rate limit", async () => {
    assert.equal((await start(rep)).status, 403);
    for (const provider of ["nope", "custom-webhook"]) {
      const res = await start(adminUser, provider);
      assert.equal(res.status, 400, provider);
      assert.equal(res.body.error.code, "PROVIDER_NOT_AVAILABLE");
    }
    delete process.env.FAKE_APP_ID;
    assert.equal((await start(adminUser)).status, 400, "a provider without its server registration is not offered");
    process.env.FAKE_APP_ID = "fake-app";
    for (const body of [{}, { provider: "" }, { provider: "Fake Book" }, { provider: "x".repeat(51) }, { provider: "fakebook", extra: 1 }]) {
      assert.equal((await call("POST", T.start, { path: path(T.start, { workspaceId: ws.id }), as: adminUser, body })).status, 400, JSON.stringify(body));
    }
    // Ten starts per member per 10 minutes.
    let last;
    for (let i = 0; i < 11; i += 1) last = await start(owner);
    assert.equal(last.status, 429);
  });

  await t.test("AC-INT-006 an account connects to one workspace at a time", async () => {
    await resetLimits();
    const rivalAdmin = await user("Rita Rival");
    await admin.query("insert into workspace_memberships (workspace_id, user_id, role, status) values ($1, $2, 'ADMIN', 'ACTIVE')", [rival.id, rivalAdmin.id]);
    const back = await connect(rivalAdmin, "111", rival.id);
    assert.equal(back.location, `/w/${rival.id}/settings/integrations?error=EXTERNAL_ACCOUNT_IN_USE`);
    assert.equal((await admin.query("select count(*)::int as n from integration_connections where workspace_id = $1", [rival.id])).rows[0].n, 0, "nothing half made");
  });

  await t.test("AC-INT-011 AC-INT-016 per-provider intake routes each notice by its account", async () => {
    const body = JSON.stringify({ entries: [{ account: "111", id: "lead-1", name: "Jo" }, { account: "999", id: "lead-2", name: "Al" }] });
    const sent = await fetch(`${base}/hooks/p/fakebook`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fake-Signature": signBody(body) }, body });
    assert.equal(sent.status, 200);
    const rows = (await admin.query("select workspace_id, target_id, status, error_code, external_id from inbound_deliveries where source = 'hook.fakebook' order by external_id")).rows;
    assert.equal(rows.length, 2);
    assert.deepEqual([rows[0].workspace_id, rows[0].target_id, rows[0].external_id], [ws.id, page, "lead-1"]);
    assert.deepEqual([rows[1].workspace_id, rows[1].status, rows[1].error_code], [null, "REJECTED", "ROUTE_NOT_FOUND"]);

    const bad = await fetch(`${base}/hooks/p/fakebook`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fake-Signature": "0".repeat(64) }, body });
    assert.equal(bad.status, 404);
    const unknown = await fetch(`${base}/hooks/p/unknown`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fake-Signature": signBody(body) }, body });
    assert.equal(unknown.status, 404);
    assert.equal((await admin.query("select count(*)::int as n from inbound_deliveries where source = 'hook.fakebook'")).rows[0].n, 2);

    const ok = await fetch(`${base}/hooks/p/fakebook?mode=subscribe&token=verify-me&challenge=abc123`);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), "abc123");
    assert.equal((await fetch(`${base}/hooks/p/fakebook?mode=subscribe&token=wrong&challenge=abc123`)).status, 404);
  });

  await t.test("AC-INT-012 a token close to expiry is refreshed once, however many calls need it", async () => {
    const tokens = app.get(AccessTokens);
    fake.refreshDelay = 200;
    const before = fake.calls.filter((entry) => entry.kind === "refresh").length;
    const results = await Promise.all(Array.from({ length: 5 }, () => tokens.access(ws.id, page)));
    fake.refreshDelay = 0;
    assert.equal(fake.calls.filter((entry) => entry.kind === "refresh").length - before, 1, "single flight");
    assert.equal(new Set(results).size, 1);
    assert.match(results[0], /^access-\d+$/);
    assert.equal(await tokens.access(ws.id, page), results[0], "a fresh token is used as stored");
  });

  await t.test("a refresh that lost the race does not overwrite the newer tokens", async () => {
    const tokens = app.get(AccessTokens);
    const vault = app.get(SecretVault);
    const open = async () => {
      const [row] = (await admin.query("select * from integration_credentials where connection_id = $1 and purpose = 'oauth.access'", [page])).rows;
      return vault.open({ workspaceId: ws.id, purpose: "oauth.access", recordId: page }, { keyVersion: row.key_version, wrappedKey: row.wrapped_key, nonce: row.nonce, ciphertext: row.ciphertext }).toString();
    };
    await admin.query("update integration_credentials set expires_at = now() where connection_id = $1 and purpose = 'oauth.access'", [page]);
    const stored = await open();
    // Someone else writes while the provider is answering.
    fake.onRefresh = () => admin.query("update integration_credentials set updated_at = clock_timestamp() where connection_id = $1 and purpose = 'oauth.access'", [page]);
    await tokens.access(ws.id, page);
    fake.onRefresh = null;
    assert.equal(await open(), stored, "the other writer's tokens stand");
  });

  await t.test("AC-INT-013 a refused refresh moves the connection to NEEDS_REAUTH", async () => {
    const tokens = app.get(AccessTokens);
    await admin.query("update integration_credentials set expires_at = now() where connection_id = $1 and purpose = 'oauth.access'", [page]);
    fake.refreshRefused = true;
    await assert.rejects(tokens.access(ws.id, page), (error) => error.getStatus() === 409 && error.getResponse().error.code === "CONNECTION_INACTIVE");
    fake.refreshRefused = false;
    const detail = (await get(owner, page)).body.data;
    assert.equal(detail.status, "NEEDS_REAUTH");
    assert.equal(detail.statusReason, "REFRESH_REFUSED");
    assert.deepEqual((await auditOf(page)).at(-1), { action: "integration.status-changed", actor_type: "SYSTEM" });
    await assert.rejects(tokens.access(ws.id, page), (error) => error.getStatus() === 409, "no calls while it needs reauthorizing");
  });

  await t.test("AC-INT-014 reauthorizing restores the connection for the same account only", async () => {
    await resetLimits();
    const version = (await get(owner, page)).body.data.version;
    const reauthorize = (as, body) => call("POST", T.reauthorize, { path: path(T.reauthorize, { workspaceId: ws.id, connectionId: page }), as, body });
    assert.equal((await reauthorize(adminUser, { expectedVersion: version + 1 })).status, 409);
    assert.equal((await reauthorize(rep, { expectedVersion: version })).status, 403);
    assert.equal((await reauthorize(adminUser, {})).status, 400);

    const wrong = await reauthorize(adminUser, { expectedVersion: version });
    assert.equal(wrong.status, 200);
    assert.equal((await callback(adminUser, { state: params(wrong).get("state"), code: "acct-222" })).location, `${listPath}?error=ACCOUNT_MISMATCH`);
    assert.equal((await get(owner, page)).body.data.status, "NEEDS_REAUTH");

    const right = await reauthorize(adminUser, { expectedVersion: version });
    assert.equal((await callback(adminUser, { state: params(right).get("state"), code: "acct-111" })).location, `${listPath}/${page}`);
    const detail = (await get(owner, page)).body.data;
    assert.equal(detail.status, "ACTIVE");
    assert.equal(detail.statusReason, null);
    assert.equal(detail.version, version + 1);
    assert.equal((await auditOf(page)).at(-1).action, "integration.reauthorized");
  });

  await t.test("the connection acts as a principal within its frozen ceiling and sees nothing", async () => {
    const principals = app.get(ConnectionPrincipals);
    const principal = await database.run({ workspaceId: ws.id }, (tx) => principals.principalFor(tx, ws.id, page));
    assert.equal(principal.kind, "INTEGRATION");
    assert.equal(principal.visibility, "NONE");
    assert.deepEqual([...principal.ceiling].sort(), ["leads.assign", "leads.create"]);
    assert.equal(principal.label, "Page acct-111");
    await assert.rejects(
      database.run({ workspaceId: rival.id }, (tx) => principals.principalFor(tx, rival.id, page)),
      (error) => error.getStatus() === 403,
      "another workspace cannot act as it",
    );
  });

  await t.test("AC-INT-008 disconnecting stops intake at once, then revokes and deletes the tokens", async () => {
    const version = (await get(owner, page)).body.data.version;
    const disconnect = (as, connectionId, body) => call("POST", T.disconnect, { path: path(T.disconnect, { workspaceId: ws.id, connectionId }), as, body });
    assert.equal((await disconnect(rep, page, { expectedVersion: version })).status, 403);
    assert.equal((await disconnect(adminUser, page, { expectedVersion: version + 1 })).status, 409);
    assert.equal((await disconnect(adminUser, randomUUID(), { expectedVersion: 1 })).status, 404);
    const res = await disconnect(adminUser, page, { expectedVersion: version });
    assert.equal(res.status, 200);
    assert.equal(res.body.data.status, "REVOKED");
    assert.ok(res.body.data.revokedAt);
    const again = await disconnect(adminUser, page, { expectedVersion: version + 1 });
    assert.equal(again.status, 409);
    assert.equal(again.body.error.code, "CONNECTION_REVOKED");
    assert.equal((await admin.query("select status from integration_account_routes where connection_id = $1", [page])).rows[0].status, "RELEASED");
    assert.equal((await auditOf(page)).at(-1).action, "integration.disconnected");

    // Intake stops: the next notice for the account has no route.
    const body = JSON.stringify({ entries: [{ account: "111", id: "lead-3", name: "Kim" }] });
    assert.equal((await fetch(`${base}/hooks/p/fakebook`, { method: "POST", headers: { "Content-Type": "application/json", "X-Fake-Signature": signBody(body) }, body })).status, 200);
    const [late] = (await admin.query("select workspace_id, status, error_code from inbound_deliveries where external_id = 'lead-3'")).rows;
    assert.deepEqual([late.workspace_id, late.status, late.error_code], [null, "REJECTED", "ROUTE_NOT_FOUND"]);
    // No provider calls through a revoked connection, and it can no longer act.
    await assert.rejects(app.get(AccessTokens).access(ws.id, page), (error) => error.getStatus() === 409);
    await assert.rejects(database.run({ workspaceId: ws.id }, (tx) => app.get(ConnectionPrincipals).principalFor(tx, ws.id, page)), (error) => error.getStatus() === 403);

    // The revocation job: unsubscribe, revoke the grant, delete the tokens.
    const before = fake.calls.length;
    await app.get(Disconnections).revoke({ workspaceId: ws.id, connectionId: page });
    const made = fake.calls.slice(before).map((entry) => entry.kind);
    assert.deepEqual(made, ["unsubscribe", "revoke"]);
    assert.equal((await admin.query("select count(*)::int as n from integration_credentials where connection_id = $1", [page])).rows[0].n, 0);
    // Records the connection made stay; the account is free for another workspace now.
    const rivalAdmin = await user("Rob Rival");
    await admin.query("insert into workspace_memberships (workspace_id, user_id, role, status) values ($1, $2, 'ADMIN', 'ACTIVE')", [rival.id, rivalAdmin.id]);
    assert.match((await connect(rivalAdmin, "111", rival.id)).location, new RegExp(`^/w/${rival.id}/settings/integrations/[0-9a-f-]{36}$`));
  });

  await t.test("a revocation that keeps failing deletes the tokens after five tries", async () => {
    await resetLimits();
    const back = await connect(adminUser, "333");
    const id = back.location.split("/").at(-1);
    const version = (await get(owner, id)).body.data.version;
    assert.equal((await call("POST", T.disconnect, { path: path(T.disconnect, { workspaceId: ws.id, connectionId: id }), as: owner, body: { expectedVersion: version } })).status, 200);
    fake.revokeFails = true;
    const disconnections = app.get(Disconnections);
    for (let i = 0; i < 4; i += 1) await assert.rejects(disconnections.revoke({ workspaceId: ws.id, connectionId: id }));
    assert.equal((await admin.query("select count(*)::int as n from integration_credentials where connection_id = $1", [id])).rows[0].n, 2, "kept while retrying");
    await disconnections.revoke({ workspaceId: ws.id, connectionId: id });
    fake.revokeFails = false;
    assert.equal((await admin.query("select count(*)::int as n from integration_credentials where connection_id = $1", [id])).rows[0].n, 0);
  });
});
