import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { Inject, Injectable, Module } from "@nestjs/common";
import { drizzle } from "drizzle-orm/node-postgres";
import { ApiModule, createApp } from "../dist/app.js";
import { IntegrationsModule } from "../dist/integrations/module.js";
import { IntegrationProviders } from "../dist/integrations/registry.js";
import { ErasurePurgers, EventConsumer, Participants } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  accounts: `${W}/channel-accounts`,
  providers: `${W}/channel-accounts/providers`,
  connect: `${W}/channel-accounts/connect`,
  account: `${W}/channel-accounts/{accountId}`,
  pause: `${W}/channel-accounts/{accountId}/pause`,
  resume: `${W}/channel-accounts/{accountId}/resume`,
  disconnect: `${W}/channel-accounts/{accountId}/disconnect`,
  inboxes: `${W}/inboxes`,
  inbox: `${W}/inboxes/{inboxId}`,
  members: `${W}/inboxes/{inboxId}/members`,
  channels: `${W}/inboxes/{inboxId}/channels`,
  connections: `${W}/integrations/connections`,
  intDisconnect: `${W}/integrations/connections/{connectionId}/disconnect`,
  membership: `${W}/memberships/{membershipId}`,
};

// A mailbox provider that exists only in this test. The code names the mailbox the member chose; "nomail" gives
// no address, which Folio refuses.
const issued = [];
const mailAdapter = {
  authorizer: {
    pkce: true,
    authorizationUrl({ state }) {
      return new URL(`https://auth.mail.test/authorize?state=${state}`);
    },
    async exchange({ code }) {
      issued.push(code);
      return { accessToken: `access-${code}`, refreshToken: `refresh-${code}`, scopes: ["mail.read"] };
    },
    async revoke() {},
    async account() {
      const code = issued.at(-1);
      return code === "nomail" ? { id: code, name: "No address" } : { id: code, name: `Mailbox ${code}`, address: ` ${code.toUpperCase()}@Example.COM ` };
    },
  },
};
const leadAdapter = { authorizer: { ...mailAdapter.authorizer } };
const descriptor = (code, category) => ({
  code,
  name: code === "fakemail" ? "Fakemail" : "Fakeleads",
  category,
  authKind: "OAUTH2",
  intake: "NONE",
  capabilities: [],
  allowedHosts: ["auth.mail.test"],
  scopes: ["mail.read"],
  appConfig: ["FAKEMAIL_APP_ID"],
  ceilingByCapability: {},
  verification: { notePath: "apps/api/tests/communication-accounts.test.mjs", verifiedOn: "2026-12-22" },
});
class TestProviders {
  constructor(providers) {
    this.providers = providers;
  }
  onModuleInit() {
    this.providers.register(descriptor("fakemail", "MAILBOX"), mailAdapter);
    this.providers.register(descriptor("fakeleads", "LEAD_SOURCE"), leadAdapter);
  }
}
Injectable()(TestProviders);
Inject(IntegrationProviders)(TestProviders, undefined, 0);
class TestRoot {}
Module({ imports: [ApiModule, IntegrationsModule], providers: [TestProviders] })(TestRoot);

// TC-COM-001 (AC-COM-001, AC-COM-002) and TC-INT-012 (AC-INT-027): personal and shared mailboxes, who sees and manages
// them, pause and disconnect, the deactivated owner, inboxes with members and mailboxes, tenancy and erasure.
test("TC-COM-001, TC-INT-012 mailboxes and inboxes", async (t) => {
  const { admin, user, workspace, count, cleanup } = await startStack(t, "folio_communication_accounts_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.FAKEMAIL_APP_ID = "fake-app";
  const app = await createApp(TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const consumer = app.get(EventConsumer);

  const owner = await user("Olga Owner");
  const adminUser = await user("Ada Admin");
  const manager = await user("Max Manager");
  const rae = await user("Rae Rep");
  const ravi = await user("Ravi Rep");
  const outsider = await user("Otis Out");
  const ws = await workspace("Mail Co", [
    { user: owner, role: "OWNER" },
    { user: adminUser, role: "ADMIN" },
    { user: manager, role: "MANAGER" },
    { user: rae, role: "REP" },
    { user: ravi, role: "REP" },
  ]);
  const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [ownerId, adminId, managerId, raeId, raviId] = ws.memberships;

  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
  const callback = async (as, query) => {
    const res = await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams(query)}`, { redirect: "manual", headers: { Cookie: as.cookie } });
    return res.headers.get("location");
  };
  const start = (as, body, workspaceId = ws.id) => call("POST", T.connect, { path: path(T.connect, { workspaceId }), as, body });
  /** Connects a mailbox all the way and returns where the member lands. */
  const connect = async (as, kind, code) => {
    const started = await start(as, { provider: "fakemail", kind });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    return callback(as, { state: new URL(started.body.data.authorizationUrl).searchParams.get("state"), code });
  };
  const accounts = (as) => call("GET", T.accounts, { path: path(T.accounts), as });
  const account = (as, accountId) => call("GET", T.account, { path: path(T.account, { accountId }), as });
  const act = (as, template, accountId, expectedVersion) => call("POST", template, { path: path(template, { accountId }), as, body: { expectedVersion } });
  const audited = (action) => count("select count(*) from audit_logs where workspace_id = $1 and action = $2", [ws.id, action]);

  let raeAccount;
  let shared;

  await t.test("mailbox providers: only configured MAILBOX providers are offered", async () => {
    const listed = await call("GET", T.providers, { path: path(T.providers), as: rae });
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.data, [{ code: "fakemail", name: "Fakemail" }]);
  });

  await t.test("AC-COM-001: any member connects their own mailbox; a Manager or Rep can't connect a shared one", async () => {
    const landed = await connect(rae, "PERSONAL", "rae");
    const { rows: [connection] } = await admin.query("select * from integration_connections where workspace_id = $1 and external_account_id = 'rae'", [ws.id]);
    assert.equal(landed, `/w/${ws.id}/mailbox?connected=${connection.id}`);
    assert.equal(connection.scope, "PERSONAL");
    assert.equal(connection.owner_membership_id, raeId);
    const mine = await accounts(rae);
    assert.equal(mine.status, 200);
    assert.equal(mine.body.data.length, 1);
    raeAccount = mine.body.data[0];
    assert.equal(raeAccount.kind, "PERSONAL");
    assert.equal(raeAccount.address, "rae@example.com", "stored trimmed and lower case");
    assert.deepEqual(raeAccount.owner, { membershipId: raeId, name: "Rae Rep" });
    assert.equal(raeAccount.status, "ACTIVE");
    assert.equal(raeAccount.connection.status, "ACTIVE");
    assert.equal(raeAccount.inboxId, null);
    assert.equal(raeAccount.providerName, "Fakemail");
    assert.equal(await audited("channel-account.connected"), 1);

    for (const as of [rae, manager]) {
      const refused = await start(as, { provider: "fakemail", kind: "SHARED" });
      assert.equal(refused.status, 403, "only Owners and Admins connect shared mailboxes");
    }
    const sharedLanding = await connect(adminUser, "SHARED", "sales");
    assert.match(sharedLanding, new RegExp(`^/w/${ws.id}/settings/inboxes\\?connected=`));
    shared = (await accounts(adminUser)).body.data.find((entry) => entry.kind === "SHARED");
    assert.equal(shared.address, "sales@example.com");
    assert.equal(shared.owner, null);

    for (const [body, code] of [
      [{ provider: "fakeleads", kind: "PERSONAL" }, "PROVIDER_NOT_AVAILABLE"],
      [{ provider: "nothing", kind: "PERSONAL" }, "PROVIDER_NOT_AVAILABLE"],
      [{ provider: "fakemail", kind: "OTHER" }, "INVALID_INPUT"],
      [{ provider: "fakemail" }, "INVALID_INPUT"],
      [{ provider: "fakemail", kind: "PERSONAL", extra: 1 }, "INVALID_INPUT"],
      [{ provider: "Fake Mail", kind: "PERSONAL" }, "INVALID_INPUT"],
    ]) {
      const res = await start(rae, body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.error.code, code);
    }
    // A mailbox without an address can't be matched or sent from: nothing is created.
    const before = await count("select count(*) from integration_connections where workspace_id = $1", [ws.id]);
    assert.equal(await connect(ravi, "PERSONAL", "nomail"), `/w/${ws.id}/mailbox?error=PROVIDER_UNAVAILABLE`);
    assert.equal(await count("select count(*) from integration_connections where workspace_id = $1", [ws.id]), before);
  });

  await t.test("AC-INT-027: a personal mailbox is its owner's; Owners and Admins see and disconnect its connection", async () => {
    assert.deepEqual((await accounts(ravi)).body.data, [], "another Rep sees none of it");
    for (const as of [ravi, manager, adminUser, owner]) assert.equal((await account(as, raeAccount.id)).status, 404, "not listed here to others");
    const sharedIds = (await accounts(owner)).body.data.map((entry) => entry.id);
    assert.ok(sharedIds.includes(shared.id) && !sharedIds.includes(raeAccount.id), "Owners see shared mailboxes, not others' own");
    assert.equal((await account(rae, shared.id)).status, 404, "a Rep never sees a shared mailbox here");
    // Integrations lists every connection, personal ones marked, to Owners and Admins only.
    const listed = await call("GET", T.connections, { path: path(T.connections), as: adminUser });
    const personal = listed.body.data.find((entry) => entry.externalAccountName === "Mailbox rae");
    assert.equal(personal.scope, "PERSONAL");
    assert.equal(personal.createdBy.membershipId, raeId);
    for (const as of [rae, manager]) assert.equal((await call("GET", T.connections, { path: path(T.connections), as })).status, 403);
  });

  await t.test("pause, resume and disconnect: by the owner, versioned; others get 404", async () => {
    const paused = await act(rae, T.pause, raeAccount.id, raeAccount.version);
    assert.equal(paused.status, 200);
    assert.equal(paused.body.data.status, "PAUSED");
    const again = await act(rae, T.pause, raeAccount.id, paused.body.data.version);
    assert.equal(again.body.data.version, paused.body.data.version, "pausing a paused mailbox changes nothing");
    assert.equal((await act(rae, T.resume, raeAccount.id, raeAccount.version)).status, 409, "stale version");
    for (const as of [ravi, adminUser]) assert.equal((await act(as, T.pause, raeAccount.id, paused.body.data.version)).status, 404);
    const resumed = await act(rae, T.resume, raeAccount.id, paused.body.data.version);
    assert.equal(resumed.body.data.status, "ACTIVE");
    raeAccount = resumed.body.data;

    assert.equal((await act(rae, T.pause, shared.id, shared.version)).status, 404, "a Rep can't touch a shared mailbox");
    const sharedPaused = await act(adminUser, T.pause, shared.id, shared.version);
    assert.equal(sharedPaused.body.data.status, "PAUSED");
    shared = (await act(owner, T.resume, shared.id, sharedPaused.body.data.version)).body.data;
    for (const body of [{}, { expectedVersion: 0 }, { expectedVersion: "1" }, { expectedVersion: 1, extra: 1 }]) {
      assert.equal((await call("POST", T.pause, { path: path(T.pause, { accountId: raeAccount.id }), as: rae, body })).status, 400);
    }
    assert.equal((await call("POST", T.pause, { path: path(T.pause, { accountId: "not-an-id" }), as: rae, body: { expectedVersion: 1 } })).status, 400);
  });

  let inbox;

  await t.test("AC-COM-002: only Owners and Admins create and change inboxes; names are unique", async () => {
    for (const as of [manager, rae]) {
      assert.equal((await call("POST", T.inboxes, { path: path(T.inboxes), as, body: { name: "Sales" } })).status, 403);
    }
    const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'North') returning id", [ws.id]);
    const created = await call("POST", T.inboxes, { path: path(T.inboxes), as: adminUser, body: { name: "  Sales  ", teamId: team.id, assignmentStrategy: "ROUND_ROBIN" } });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    inbox = created.body.data;
    assert.equal(inbox.name, "Sales");
    assert.deepEqual(inbox.team, { id: team.id, name: "North" });
    assert.equal(inbox.assignmentStrategy, "ROUND_ROBIN");
    assert.deepEqual([inbox.members, inbox.channels], [[], []]);
    assert.equal((await call("POST", T.inboxes, { path: path(T.inboxes), as: owner, body: { name: "SALES" } })).body.error.code, "DUPLICATE_NAME");
    const otherTeam = await call("POST", T.inboxes, { path: path(T.inboxes), as: owner, body: { name: "Support", teamId: randomUUID() } });
    assert.equal(otherTeam.body.error.code, "TEAM_NOT_FOUND");
    for (const body of [{}, { name: "" }, { name: "x".repeat(61) }, { name: "a\u0007b" }, { name: "Ok", assignmentStrategy: "RANDOM" }, { name: "Ok", extra: 1 }]) {
      assert.equal((await call("POST", T.inboxes, { path: path(T.inboxes), as: owner, body })).status, 400, JSON.stringify(body));
    }
    for (const as of [manager, rae]) {
      assert.equal((await call("PATCH", T.inbox, { path: path(T.inbox, { inboxId: inbox.id }), as, body: { expectedVersion: inbox.version, name: "X" } })).status, 403);
      assert.equal((await call("PUT", T.members, { path: path(T.members, { inboxId: inbox.id }), as, body: { expectedVersion: inbox.version, membershipIds: [] } })).status, 403);
      assert.equal((await call("DELETE", T.inbox, { path: path(T.inbox, { inboxId: inbox.id }), as })).status, 403);
    }
    const renamed = await call("PATCH", T.inbox, { path: path(T.inbox, { inboxId: inbox.id }), as: owner, body: { expectedVersion: inbox.version, name: "Sales desk", teamId: null } });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.data.team, null);
    assert.equal((await call("PATCH", T.inbox, { path: path(T.inbox, { inboxId: inbox.id }), as: owner, body: { expectedVersion: inbox.version, name: "Again" } })).status, 409);
    assert.equal((await call("PATCH", T.inbox, { path: path(T.inbox, { inboxId: inbox.id }), as: owner, body: { expectedVersion: renamed.body.data.version } })).status, 400, "no change given");
    inbox = renamed.body.data;
  });

  await t.test("AC-COM-002: members are active; a mailbox feeds one inbox; another member's own mailbox can't be added", async () => {
    const members = (body, as = adminUser, id = inbox.id) => call("PUT", T.members, { path: path(T.members, { inboxId: id }), as, body });
    const set = await members({ expectedVersion: inbox.version, membershipIds: [raeId, raviId.toUpperCase()] });
    assert.equal(set.status, 200, JSON.stringify(set.body));
    assert.deepEqual(set.body.data.members.map((entry) => entry.name), ["Rae Rep", "Ravi Rep"]);
    assert.equal(await audited("inbox.member-added"), 2);
    for (const ids of [[elsewhere.memberships[0]], [randomUUID()], [raeId, raeId]]) {
      assert.equal((await members({ expectedVersion: set.body.data.version, membershipIds: ids })).status, 400, JSON.stringify(ids));
    }
    inbox = (await members({ expectedVersion: set.body.data.version, membershipIds: [raeId] })).body.data;
    assert.equal(await audited("inbox.member-removed"), 1);
    // Members see the inboxes they belong to; others none.
    assert.deepEqual((await call("GET", T.inboxes, { path: path(T.inboxes), as: rae })).body.data.map((entry) => entry.id), [inbox.id]);
    assert.deepEqual((await call("GET", T.inboxes, { path: path(T.inboxes), as: ravi })).body.data, []);

    const channels = (ids, as = adminUser, target = inbox) => call("PUT", T.channels, { path: path(T.channels, { inboxId: target.id }), as, body: { expectedVersion: target.version, channelAccountIds: ids } });
    const fed = await channels([shared.id]);
    assert.equal(fed.status, 200, JSON.stringify(fed.body));
    assert.deepEqual(fed.body.data.channels.map((entry) => entry.address), ["sales@example.com"]);
    inbox = fed.body.data;
    assert.equal((await account(adminUser, shared.id)).body.data.inboxId, inbox.id);
    const second = (await call("POST", T.inboxes, { path: path(T.inboxes), as: adminUser, body: { name: "Support" } })).body.data;
    const taken = await channels([shared.id], adminUser, second);
    assert.equal(taken.status, 409);
    assert.equal(taken.body.error.code, "ACCOUNT_IN_USE");
    assert.equal((await channels([raeAccount.id], adminUser, second)).body.error.code, "ACCOUNT_NOT_FOUND", "Rae's own mailbox is hers to add");
    // An Admin's own mailbox may feed an inbox by their choice.
    await connect(adminUser, "PERSONAL", "ada");
    const ada = (await accounts(adminUser)).body.data.find((entry) => entry.kind === "PERSONAL");
    const own = await channels([ada.id], adminUser, second);
    assert.equal(own.status, 200);
    assert.equal(own.body.data.channels[0].kind, "PERSONAL");

    // Two inboxes taking the same free mailbox at once: one wins.
    await connect(owner, "SHARED", "help");
    const help = (await accounts(owner)).body.data.find((entry) => entry.address === "help@example.com");
    const third = (await call("POST", T.inboxes, { path: path(T.inboxes), as: owner, body: { name: "Help" } })).body.data;
    const fourth = (await call("POST", T.inboxes, { path: path(T.inboxes), as: owner, body: { name: "Help 2" } })).body.data;
    const raced = await Promise.all([channels([help.id], owner, third), channels([help.id], owner, fourth)]);
    assert.deepEqual(raced.map((res) => res.status).sort(), [200, 409]);
  });

  await t.test("disconnecting a mailbox stops it and frees its inbox; the account stays listed as disconnected", async () => {
    const before = (await account(adminUser, shared.id)).body.data;
    const done = await act(adminUser, T.disconnect, shared.id, before.version);
    assert.equal(done.status, 200);
    assert.equal(done.body.data.status, "DISCONNECTED");
    assert.equal(done.body.data.connection.status, "REVOKED");
    assert.equal(done.body.data.inboxId, null);
    assert.equal(await audited("channel-account.disconnected"), 1);
    assert.equal((await act(adminUser, T.disconnect, shared.id, done.body.data.version)).body.error.code, "ACCOUNT_DISCONNECTED");
    assert.equal((await act(adminUser, T.resume, shared.id, done.body.data.version)).body.error.code, "ACCOUNT_DISCONNECTED");
    const current = (await call("GET", T.inboxes, { path: path(T.inboxes), as: adminUser })).body.data.find((entry) => entry.id === inbox.id);
    assert.deepEqual(current.channels, []);
    const back = await call("PUT", T.channels, { path: path(T.channels, { inboxId: inbox.id }), as: adminUser, body: { expectedVersion: current.version, channelAccountIds: [shared.id] } });
    assert.equal(back.body.error.code, "ACCOUNT_DISCONNECTED");
    // An Admin disconnecting a member's own mailbox from Integrations marks it too.
    const connection = (await call("GET", T.connections, { path: path(T.connections), as: adminUser })).body.data.find((entry) => entry.externalAccountName === "Mailbox ada");
    const viaIntegrations = await call("POST", T.intDisconnect, { path: path(T.intDisconnect, { connectionId: connection.id }), as: owner, body: { expectedVersion: connection.version } });
    assert.equal(viaIntegrations.status, 200);
    assert.equal((await accounts(adminUser)).body.data.find((entry) => entry.kind === "PERSONAL").status, "DISCONNECTED");
  });

  await t.test("AC-INT-027, BR-COM-001: a deactivated owner's mailboxes are disconnected, and they leave their inboxes", async () => {
    const membership = await call("GET", "/api/v1/workspaces/{workspaceId}/memberships", { path: path("/api/v1/workspaces/{workspaceId}/memberships"), as: owner });
    const raeRow = membership.body.data.find((entry) => entry.membershipId === raeId);
    const deactivated = await call("PATCH", T.membership, { path: path(T.membership, { membershipId: raeId }), as: owner, body: { expectedVersion: raeRow.version, status: "DEACTIVATED" } });
    assert.equal(deactivated.status, 200, JSON.stringify(deactivated.body));
    const { rows: [event] } = await admin.query("select id from outbox_events where type = 'tenancy.membership-deactivated' and payload->>'membershipId' = $1", [raeId]);
    assert.ok(event, "the deactivation is announced");
    await consumer.consume({ eventId: event.id, handler: "integrations.personal-disconnect", workspaceId: ws.id });
    const { rows: [state] } = await admin.query(
      "select a.status, c.status as connection, (select count(*) from inbox_members m where m.membership_id = a.owner_membership_id) as rows from channel_accounts a join integration_connections c on c.id = a.connection_id where a.id = $1",
      [raeAccount.id],
    );
    assert.deepEqual([state.status, state.connection], ["DISCONNECTED", "REVOKED"]);
    const { rows: [entry] } = await admin.query("select actor_type from audit_logs where action = 'channel-account.disconnected' and entity_id = $1", [raeAccount.id]);
    assert.equal(entry.actor_type, "SYSTEM");
    // Her inbox row stays for a later return, but she is not listed while deactivated.
    assert.equal(Number(state.rows), 1);
    const listed = (await call("GET", T.inboxes, { path: path(T.inboxes), as: adminUser })).body.data.find((row) => row.id === inbox.id);
    assert.deepEqual(listed.members, []);
    // A second delivery of the event changes nothing.
    await admin.query("delete from processed_events where event_id = $1", [event.id]);
    await consumer.consume({ eventId: event.id, handler: "integrations.personal-disconnect", workspaceId: ws.id });
    assert.equal(await audited("channel-account.disconnected"), 3);
  });

  await t.test("tenancy: another workspace's member sees nothing and changes nothing", async () => {
    for (const [method, template, values, body] of [
      ["GET", T.accounts, {}],
      ["GET", T.account, { accountId: shared.id }],
      ["GET", T.inboxes, {}],
      ["PATCH", T.inbox, { inboxId: inbox.id }, { expectedVersion: inbox.version, name: "Mine" }],
      ["DELETE", T.inbox, { inboxId: inbox.id }],
    ]) {
      assert.equal((await call(method, template, { path: path(template, values), as: outsider, body })).status, 404, `${method} ${template}`);
    }
    // Through their own workspace, the IDs simply don't exist.
    assert.equal((await account(outsider, shared.id).then(() => call("GET", T.account, { path: path(T.account, { workspaceId: elsewhere.id, accountId: shared.id }), as: outsider }))).status, 404);
    const theirs = await call("PATCH", T.inbox, { path: path(T.inbox, { workspaceId: elsewhere.id, inboxId: inbox.id }), as: outsider, body: { expectedVersion: inbox.version, name: "Mine" } });
    assert.equal(theirs.status, 404);
    assert.equal(await count("select count(*) from inboxes where name = 'Mine'"), 0);
  });

  await t.test("a deleted team leaves its inboxes without one; a deleted inbox frees its mailboxes", async () => {
    const { rows: [team] } = await admin.query("insert into teams (workspace_id, name) values ($1, 'Gone') returning id", [ws.id]);
    const withTeam = (await call("POST", T.inboxes, { path: path(T.inboxes), as: owner, body: { name: "Teamed", teamId: team.id } })).body.data;
    await admin.query("delete from teams where id = $1", [team.id]);
    assert.equal((await call("GET", T.inboxes, { path: path(T.inboxes), as: owner })).body.data.find((row) => row.id === withTeam.id).team, null);
    const removed = await call("DELETE", T.inbox, { path: path(T.inbox, { inboxId: withTeam.id }), as: owner });
    assert.equal(removed.status, 204);
    assert.equal((await call("DELETE", T.inbox, { path: path(T.inbox, { inboxId: withTeam.id }), as: owner })).status, 404);
    assert.equal(await audited("inbox.deleted"), 1);
  });

  await t.test("erasure removes every inbox and mailbox account of the workspace, before Integrations' rows", async () => {
    assert.deepEqual(app.get(Participants).find(ErasurePurgers, "integrations.workspace").after, ["acquisition.workspace", "communication.workspace", "calendar.workspace"]);
    const purger = app.get(Participants).find(ErasurePurgers, "communication.workspace");
    const db = drizzle(admin);
    let removed;
    do {
      removed = await db.transaction((tx) => purger.purge(tx, ws.id, 2));
      assert.ok(removed <= 2);
    } while (removed > 0);
    for (const table of ["channel_accounts", "inboxes", "inbox_members", "inbox_channels"]) {
      assert.equal(await count(`select count(*) from ${table} where workspace_id = $1`, [ws.id]), 0, table);
    }
  });

  void ownerId;
  void adminId;
  void managerId;
});
