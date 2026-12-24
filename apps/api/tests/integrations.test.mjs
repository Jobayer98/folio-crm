import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { Inject, Module } from "@nestjs/common";
import { ApiModule, createApp } from "../dist/app.js";
import { IntegrationsModule } from "../dist/integrations/module.js";
import { IntegrationProviders } from "../dist/integrations/public.js";
import { principalCan } from "../dist/tenancy/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const T = {
  providers: "/api/v1/workspaces/{workspaceId}/integrations/providers",
  connections: "/api/v1/workspaces/{workspaceId}/integrations/connections",
  connection: "/api/v1/workspaces/{workspaceId}/integrations/connections/{connectionId}",
};
const oauthProvider = {
  code: "test-oauth",
  name: "Test OAuth",
  category: "LEAD_SOURCE",
  authKind: "OAUTH2",
  intake: "PER_APP",
  capabilities: ["discovery", "fetch"],
  allowedHosts: ["api.test-oauth.example"],
  scopes: ["leads"],
  appConfig: ["TEST_OAUTH_CLIENT_ID", "TEST_OAUTH_CLIENT_SECRET"],
  ceilingByCapability: { "lead-source": ["leads.create", "leads.assign"] },
  verification: { notePath: "docs/integrations/providers/test-oauth.md", verifiedOn: "2026-12-20" },
  webhookSecretVar: "TEST_OAUTH_WEBHOOK_SECRET",
};
// Listing needs no provider calls: an adapter that refuses everything is enough here.
const refuse = () => {
  throw new Error("not used in this test");
};
const oauthAdapter = {
  authorizer: { pkce: true, authorizationUrl: refuse, exchange: refuse, account: refuse },
  verifier: { verify: () => false },
  parser: { notices: () => [] },
};
/** What registering an incomplete provider threw, per case, for the start-up rules. */
const refusals = {};

// A test root that registers a second provider which needs server credentials, as an OAuth adapter will.
class TestProviders {
  constructor(providers) {
    this.providers = providers;
  }
  onModuleInit() {
    this.providers.register(oauthProvider, oauthAdapter);
    // An OAuth provider without its authorizer, or a per-provider intake without its verifier, stops the start-up.
    for (const [name, descriptor, adapter] of [
      ["no authorizer", { ...oauthProvider, code: "no-authorizer" }, {}],
      ["no verifier", { ...oauthProvider, code: "no-verifier" }, { authorizer: oauthAdapter.authorizer, parser: oauthAdapter.parser }],
      ["no secret variable", { ...oauthProvider, code: "no-secret", webhookSecretVar: undefined }, oauthAdapter],
    ]) {
      try {
        this.providers.register(descriptor, adapter);
      } catch (error) {
        refusals[name] = error.message;
      }
    }
  }
}
Inject(IntegrationProviders)(TestProviders, undefined, 0);
Module({ imports: [ApiModule, IntegrationsModule] })(TestProviders);

// TC-INT-001 (permissions, non-delegable, list and detail) and the listing side of AC-INT-003. Every response is
// validated against the bundled contract by the client.
test("TC-INT-001 Integrations: providers, connections and permissions", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_integrations_test");
  delete process.env.TEST_OAUTH_CLIENT_ID;
  delete process.env.TEST_OAUTH_CLIENT_SECRET;
  const app = await createApp(TestProviders);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const path = (template, values) => template.replace(/\{(\w+)\}/g, (_, key) => values[key]);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const former = await user("Fern Former");
  const ws = await workspace("Hooks Co", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" },
    { user: former, role: "ADMIN", status: "DEACTIVATED" },
  ]);
  const [ownerId, , , , formerId] = ws.memberships;
  const other = await workspace("Elsewhere Ltd", [{ user: owner, role: "OWNER" }]);

  let created = 0;
  const seed = async (workspaceId, createdBy, { provider = "custom-webhook", status = "ACTIVE", name = "Website form", reason = null } = {}) => {
    const publicId = provider === "custom-webhook" ? randomBytes(16).toString("base64url") : null;
    created += 1;
    const { rows: [row] } = await admin.query(
      `insert into integration_connections (workspace_id, provider, display_name, intake_public_id, intake_public_id_hash, status,
         status_reason, ceiling, created_by_membership_id, revoked_at, created_at, external_account_id, external_account_name, granted_scopes)
       values ($1, $2, $3, $4, $5, $6, $7, '{leads.create,leads.assign}', $8, $9, now() - make_interval(mins => $10::int), $11, $12, $13)
       returning id, intake_public_id`,
      [
        workspaceId, provider, name, publicId, publicId ? createHash("sha256").update(publicId).digest() : null, status, reason, createdBy,
        status === "REVOKED" ? new Date() : null, 100 - created,
        provider === "custom-webhook" ? null : "acct-1", provider === "custom-webhook" ? null : "Main account", provider === "custom-webhook" ? "{}" : "{leads}",
      ],
    );
    // A sealed credential beside it: nothing about it may ever appear in a response.
    await admin.query(
      `insert into integration_credentials (workspace_id, connection_id, purpose, key_version, wrapped_key, nonce, ciphertext)
       values ($1, $2, 'webhook.signing-secret', 1, $3, $4, $5)`,
      [workspaceId, row.id, randomBytes(40), randomBytes(12), Buffer.from("SECRET-MARKER-should-never-leave")],
    );
    return row;
  };
  const website = await seed(ws.id, ownerId, { name: "Website form" });
  const broken = await seed(ws.id, ownerId, { name: "Booking tool", status: "ERROR", reason: "PROVIDER_ERRORS" });
  const reauth = await seed(ws.id, formerId, { provider: "test-oauth", name: "Ad account", status: "NEEDS_REAUTH", reason: "REFRESH_REFUSED" });
  const revoked = await seed(ws.id, ownerId, { name: "Old form", status: "REVOKED" });
  const foreign = await seed(other.id, other.memberships[0], { name: "Not yours" });

  const get = (as, template, values = {}, query = "") => call("GET", template, { path: `${path(template, { workspaceId: ws.id, ...values })}${query}`, as });
  const ids = (res) => res.body.data.map((row) => row.id);

  await t.test("a provider missing its adapter parts is refused at start-up", () => {
    assert.deepEqual(Object.keys(refusals).sort(), ["no authorizer", "no secret variable", "no verifier"]);
    assert.match(refusals["no authorizer"], /has no authorizer/);
    assert.match(refusals["no verifier"], /has no webhook verifier/);
  });

  await t.test("AC-INT-001 Managers and Reps get 403 on every operation", async () => {
    for (const as of [manager, rep]) {
      for (const [template, values] of [[T.providers], [T.connections], [T.connection, { connectionId: website.id }]]) {
        const res = await get(as, template, values);
        assert.equal(res.status, 403, `${as.name} ${template}`);
        assert.equal(res.body.error.code, "FORBIDDEN");
      }
    }
  });

  await t.test("AC-INT-001 an integration or automation principal can never hold integrations permissions", () => {
    for (const kind of ["INTEGRATION", "AUTOMATION"]) {
      const principal = { kind, workspaceId: ws.id, id: randomUUID(), ceiling: new Set(["integrations.read", "integrations.manage"]), visibility: "WORKSPACE", label: "x" };
      assert.equal(principalCan(principal, "integrations.read"), false);
      assert.equal(principalCan(principal, "integrations.manage"), false);
    }
  });

  await t.test("AC-INT-003 only providers with their server credentials configured are listed, with counts", async () => {
    for (const as of [owner, adminUser]) {
      const res = await get(as, T.providers);
      assert.equal(res.status, 200);
      assert.deepEqual(res.body.data, [{
        code: "custom-webhook", name: "Custom webhook", category: "LEAD_SOURCE", authKind: "SHARED_SECRET", capabilities: [],
        connectionCount: 2, attentionCount: 1,
      }]);
    }
    // Half the credentials is still not configured.
    process.env.TEST_OAUTH_CLIENT_ID = "client";
    assert.deepEqual((await get(owner, T.providers)).body.data.map((p) => p.code), ["custom-webhook"]);
    process.env.TEST_OAUTH_CLIENT_SECRET = "  ";
    assert.equal((await get(owner, T.providers)).body.data.length, 1, "blank counts as missing");
    process.env.TEST_OAUTH_CLIENT_SECRET = "secret";
    const both = await get(owner, T.providers);
    assert.deepEqual(both.body.data.map((p) => [p.code, p.connectionCount, p.attentionCount]), [["custom-webhook", 2, 1], ["test-oauth", 1, 1]]);
    delete process.env.TEST_OAUTH_CLIENT_ID;
    delete process.env.TEST_OAUTH_CLIENT_SECRET;
  });

  await t.test("lists the workspace's connections newest first, filtered and paged, without credentials", async () => {
    const all = await get(adminUser, T.connections);
    assert.equal(all.status, 200);
    assert.deepEqual(ids(all), [revoked.id, reauth.id, broken.id, website.id]);
    assert.equal(all.body.nextCursor, null);
    const text = JSON.stringify(all.body);
    assert.ok(!text.includes("SECRET-MARKER") && !text.includes(website.intake_public_id), "no credential or intake ID in the list");
    // A connection whose provider is no longer offered keeps its name.
    assert.equal(all.body.data.find((row) => row.id === reauth.id).providerName, "Test OAuth");

    const pages = [];
    let cursor = "";
    do {
      const res = await get(owner, T.connections, {}, `?limit=1${cursor ? `&cursor=${cursor}` : ""}`);
      assert.equal(res.status, 200);
      pages.push(...ids(res));
      cursor = res.body.nextCursor ?? "";
    } while (cursor);
    assert.deepEqual(pages, ids(all));

    assert.deepEqual(ids(await get(owner, T.connections, {}, "?status=ERROR")), [broken.id]);
    assert.deepEqual(ids(await get(owner, T.connections, {}, "?provider=test-oauth")), [reauth.id]);
    assert.deepEqual(ids(await get(owner, T.connections, {}, "?provider=custom-webhook&status=REVOKED")), [revoked.id]);
    assert.deepEqual(ids(await get(owner, T.connections, {}, "?provider=nobody")), []);

    // A cursor belongs to its workspace and filters.
    const first = await get(owner, T.connections, {}, "?limit=1");
    assert.equal((await get(owner, T.connections, {}, `?status=ERROR&cursor=${first.body.nextCursor}`)).status, 400);
    for (const query of ["?limit=0", "?limit=101", "?limit=x", "?status=active", "?provider=Custom_Webhook", "?cursor=", "?cursor=garbage", "?extra=1"]) {
      const res = await get(owner, T.connections, {}, query);
      assert.equal(res.status, 400, query);
    }
  });

  await t.test("shows one connection with its intake path and creator, never a secret", async () => {
    const res = await get(owner, T.connection, { connectionId: website.id });
    assert.equal(res.status, 200);
    const data = res.body.data;
    assert.equal(data.intakePath, `/hooks/c/${website.intake_public_id}`);
    assert.deepEqual(data.createdBy, { membershipId: ownerId, name: "Olga Owner" });
    assert.deepEqual(data.ceiling, ["leads.create", "leads.assign"]);
    assert.equal(data.authKind, "SHARED_SECRET");
    assert.ok(!JSON.stringify(res.body).includes("SECRET-MARKER"));

    // BR-INT-007: a connection survives its creator, who is still named.
    const byFormer = await get(adminUser, T.connection, { connectionId: reauth.id });
    assert.equal(byFormer.body.data.createdBy.name, "Fern Former");
    assert.equal(byFormer.body.data.authKind, "OAUTH2");
    assert.equal(byFormer.body.data.intakePath, null);
    assert.deepEqual(byFormer.body.data.grantedScopes, ["leads"]);

    // A revoked connection shows no address any more.
    const old = await get(owner, T.connection, { connectionId: revoked.id });
    assert.equal(old.body.data.intakePath, null);
    assert.ok(old.body.data.revokedAt);
  });

  await t.test("another workspace's connection, an unknown one and a bad ID", async () => {
    assert.equal((await get(owner, T.connection, { connectionId: foreign.id })).status, 404);
    assert.equal((await get(owner, T.connection, { connectionId: randomUUID() })).status, 404);
    assert.equal((await get(owner, T.connection, { connectionId: "not-a-uuid" })).status, 400);
    // The owner of both workspaces sees the other one only from inside it.
    const there = await call("GET", T.connection, { path: path(T.connection, { workspaceId: other.id, connectionId: foreign.id }), as: owner });
    assert.equal(there.status, 200);
    assert.equal((await call("GET", T.connections, { path: path(T.connections, { workspaceId: other.id }), as: owner })).body.data.length, 1);
  });

  await t.test("the registry refuses a provider without a verification note or with a bad code", async () => {
    const providers = app.get(IntegrationProviders);
    assert.throws(() => providers.register({ ...oauthProvider, code: "late" }, oauthAdapter), /after start-up/);
    // Validation runs before registration, so these fail for their own reason even now.
    assert.throws(() => providers.register({ ...oauthProvider, code: "Bad_Code" }), /Invalid provider code/);
    assert.throws(() => providers.register({ ...oauthProvider, verification: { notePath: "", verifiedOn: "2026-12-20" } }), /verification note/);
    assert.throws(() => providers.register({ ...oauthProvider, verification: { notePath: "x.md", verifiedOn: "soon" } }), /verification note/);
  });

  await t.test("the database refuses rows the rules forbid", async () => {
    const bad = [
      ["status", "update integration_connections set status = 'PAUSED' where id = $1"],
      ["revoked_at without REVOKED", "update integration_connections set revoked_at = now() where id = $1"],
      ["blank name", "update integration_connections set display_name = ' x' where id = $1"],
      ["intake pair", "update integration_connections set intake_public_id_hash = null where id = $1"],
      ["scope", "update integration_connections set scope = 'PERSONAL' where id = $1"],
    ];
    for (const [label, statement] of bad) {
      await assert.rejects(admin.query(statement, [website.id]), (error) => error.code === "23514", label);
    }
    // BR-INT-005: one active route per external account across workspaces.
    const route = (workspaceId, connectionId) =>
      admin.query(
        `insert into integration_account_routes (provider, external_account_id, route_key_hash, workspace_id, connection_id)
         values ('test-oauth', 'acct-9', $1, $2, $3)`,
        [createHash("sha256").update("test-oauth|acct-9").digest(), workspaceId, connectionId],
      );
    await route(ws.id, reauth.id);
    await assert.rejects(route(other.id, foreign.id), (error) => error.code === "23505");
  });
});
