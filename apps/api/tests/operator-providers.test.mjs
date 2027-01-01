import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { BillingProvider } from "../dist/billing/provider.js";
import { Gmail } from "../dist/communication/adapters/email/gmail.js";
import { Microsoft365 } from "../dist/communication/adapters/email/microsoft.js";
import { Sending } from "../dist/communication/sending.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { AccessTokens } from "../dist/integrations/public.js";
import { ProviderSettings, SecretVault, logTo } from "../dist/platform/public.js";
import { STRIPE_KEY, STRIPE_WEBHOOK_SECRET, fakeStripe } from "./fake-stripe.mjs";
import { fakeHttp } from "./mailbox-contract.mjs";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan } from "./plan-rows.mjs";
import { client } from "./stack.mjs";

const REASON = "Agreed with the security team";
const W = "/api/v1/workspaces/{workspaceId}";
const SCOPES = "https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send";
const SERVER = { id: "server-app.googleusercontent.test", secret: "GOCSPX-server-secret-SRV1" };

/** Google and Microsoft as far as Folio's own registration goes: which ID and secret they accept now. */
function fakeOffice() {
  const accepted = new Map([[SERVER.id, SERVER.secret]]);
  const messages = [];
  /** Requests for a token in Folio's normal work, each with the client that made it. */
  const used = [];
  const http = fakeHttp(({ method, url, headers, body }) => {
    if (url.pathname.endsWith("/token")) {
      const form = new URLSearchParams(body);
      if (accepted.get(form.get("client_id")) !== form.get("client_secret")) return { status: 401, json: { error: "invalid_client", error_description: `No client ${form.get("client_id")}` } };
      if (form.get("refresh_token") === "folio-credential-check") return { status: 400, json: { error: "invalid_grant" } };
      used.push(form.get("client_id"));
      return { json: { access_token: "token", expires_in: 3599, scope: SCOPES, ...(form.has("code") ? { refresh_token: "refresh" } : {}) } };
    }
    if (url.hostname === "www.googleapis.com") return { json: { keys: [] } };
    assert.equal(headers.Authorization, "Bearer token");
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    if (path === "/profile") return { json: { emailAddress: "sales@lanternbay.test", historyId: String(1000 + messages.length) } };
    if (path === "/messages" && method === "GET") return { json: { messages: messages.map(({ id }) => ({ id, threadId: id })) } };
    if (path === "/history") {
      const from = Number(url.searchParams.get("startHistoryId")) - 1000;
      return { json: { history: messages.slice(from).map(({ id }, index) => ({ id: String(1001 + from + index), messagesAdded: [{ message: { id } }] })), historyId: String(1000 + messages.length) } };
    }
    if (path === "/messages/send") return { json: { id: "sent-1", threadId: "sent-1" } };
    const found = messages.find(({ id }) => path === `/messages/${id}`);
    if (found) return { json: found };
    throw new Error(`Folio asked something new: ${method} ${url}`);
  });
  const receive = (subject) => {
    const id = `g${messages.length + 1}`;
    const headers = Object.entries({ From: "Mei <mei@harborline.test>", To: "sales@lanternbay.test", Subject: subject, "Message-Id": `<${id}@harborline.test>` }).map(([name, value]) => ({ name, value }));
    messages.push({ id, threadId: id, labelIds: ["INBOX"], internalDate: String(Date.now()), payload: { mimeType: "text/plain", headers, body: { data: Buffer.from("Body").toString("base64url") } } });
  };
  return { http, accepted, used, receive };
}

// TC-OPS-015: outside providers, their secrets and the switch, against the real API and database.
test("TC-OPS-015 integration providers", async (t) => {
  const settings = { GOOGLE_CLIENT_ID: SERVER.id, GOOGLE_CLIENT_SECRET: SERVER.secret, GMAIL_PUSH_AUDIENCE: "https://crm.example.test/hooks/p/gmail", GMAIL_PUSH_SERVICE_ACCOUNT: "push@folio.test", STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET };
  Object.assign(process.env, settings);
  for (const name of ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET", "MICROSOFT_PUSH_SECRET"]) delete process.env[name];
  const lines = [];
  logTo({ write: (line) => void lines.push(line) });
  t.after(() => {
    logTo(process.stdout);
    for (const name of Object.keys(settings)) delete process.env[name];
  });
  const stack = await startConsole(t, "folio_operator_providers_test", {
    beforeApp: ({ admin }) => sellPlan(admin, { code: "team", name: "Team", price: 2000, currency: "USD", entitlements: { seats: 9 }, isDefault: true }),
  });
  const { app, admin, appRole, operator, entries, user, workspace, redisCommand } = stack;
  const office = fakeOffice();
  app.get(Gmail).http = office.http;
  app.get(Microsoft365).http = office.http;
  const stripe = fakeStripe();
  app.get(BillingProvider).http = stripe.http;
  const base = await app.getUrl();
  const crm = await client(base);
  const manager = await operator("Operations Admin", "Mona Manager");
  const viewer = await operator("Read-only Admin");
  const biller = await operator("Billing Admin");
  const olga = await user("Olga Owner");
  const ws = await workspace("Lantern Bay", [{ user: olga, role: "OWNER" }]);

  /** Every answer of the console, to look for secrets in at the end. */
  const answers = [];
  let calls = 0;
  const send = async (who, method, rest = "", provider = "gmail", body = undefined, query = "") => {
    calls += 1;
    if (calls % 20 === 0) await redisCommand("FLUSHALL");
    const res = await who.call(method, `providers${provider ? "/{provider}" : ""}${rest}`, { path: `providers${provider ? `/${provider}` : ""}${rest}${query}`, body });
    answers.push(res.text);
    return res;
  };
  const good = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body.data;
  };
  const refused = (res, status, code) => {
    assert.deepEqual([res.status, res.body?.error?.code], [status, code], JSON.stringify(res.body));
    return res.body.error;
  };
  const get = async (code = "gmail") => good(await send(viewer, "GET", "", code));
  const listed = async (code) => good(await send(viewer, "GET", "", "")).find((each) => each.code === code);
  const post = async (rest, code, body, who = manager) => send(who, "POST", rest, code, { version: body.version ?? (await get(code)).version, reason: REASON, ...body });
  const configure = (body, code = "gmail", who = manager) => post("/configure", code, body, who);
  const rotate = (body, code = "gmail", who = manager) => post("/rotate-secret", code, body, who);
  const enable = (enabled, body = {}, code = "gmail", who = manager) => post("/enabled", code, { enabled, ...body }, who);
  const ask = async (method, rest, { body, status = 200, values = {}, headers = {} } = {}) => {
    const path = Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), `${W}${rest}`);
    const res = await crm(method, `${W}${rest}`, { path, as: olga, ...(body ? { body } : {}), headers });
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body;
  };
  const stored = async (code = "gmail") => (await admin.query("select * from platform_providers where provider = $1", [code])).rows[0];
  const secrets = [SERVER.secret, STRIPE_KEY, STRIPE_WEBHOOK_SECRET];
  const secretOf = (end) => {
    const secret = `GOCSPX-${randomUUID()}-${end}`;
    secrets.push(secret);
    return secret;
  };

  await t.test("the list shows every adapter, its state and health; nothing changed is version 0", async () => {
    const list = good(await send(viewer, "GET", "", ""));
    assert.deepEqual(list.map(({ code, category, status }) => [code, category, status]), [["email", "EMAIL", "UNKNOWN"], ["gmail", "MAILBOX", "READY"], ["google-calendar", "CALENDAR", "NOT_SET_UP"], ["microsoft", "MAILBOX", "NOT_SET_UP"], ["microsoft-calendar", "CALENDAR", "NOT_SET_UP"], ["stripe", "PAYMENTS", "READY"]]);
    assert.deepEqual(await listed("gmail"), { code: "gmail", name: "Gmail", category: "MAILBOX", status: "READY", connections: { active: 0, failing: 0, needsReauth: 0 }, webhooks: { received: 0, failed: 0, lastReceivedAt: null }, connectedBusinesses: 0, lastSuccessAt: null });
    assert.deepEqual([(await listed("stripe")).connections, (await listed("stripe")).connectedBusinesses, (await listed("email")).webhooks], [null, null, null]);
    const gmail = await get();
    assert.deepEqual([gmail.version, gmail.source, gmail.clientId, gmail.secret, gmail.enabled, gmail.editable, gmail.switchable, gmail.testable], [0, "SERVER", SERVER.id, { lastFour: "SRV1", replacedAt: null }, true, "APP", true, true]);
    assert.match(gmail.callbackUrl, /^http.*\/api\/v1\/oauth\/gmail\/callback$/);
    assert.match(gmail.webhook.url, /\/hooks\/p\/gmail$/);
    const billing = await get("stripe");
    assert.deepEqual([billing.editable, billing.switchable, billing.callbackUrl, billing.webhook.signingSecret], ["SECRET", false, null, { lastFour: STRIPE_WEBHOOK_SECRET.slice(-4) }]);
    const email = await get("email");
    assert.deepEqual([email.editable, email.testable, email.source, email.secret, email.webhook], ["NONE", false, null, null, null]);
  });

  await t.test("the list follows measurements of the email service", async () => {
    const measure = (state) => admin.query("insert into health_samples (component, state, checked_at) values ('email', $1, now())", [state]);
    await measure("OPERATIONAL");
    assert.equal((await listed("email")).status, "READY");
    assert.ok((await listed("email")).lastSuccessAt);
    await admin.query("delete from health_samples where component = 'email'");
    await measure("DOWN");
    assert.deepEqual([(await listed("email")).status, (await listed("email")).lastSuccessAt], ["FAILING", null]);
  });

  await t.test("who may see and who may change", async () => {
    for (const rest of ["", "/deliveries", "/connections", "/logs"]) {
      assert.equal((await send(viewer, "GET", rest)).status, 200, rest);
      refused(await send(biller, "GET", rest), 403, "OPERATOR_FORBIDDEN");
      refused(await send(viewer, "GET", rest, "nobody"), 404, "NOT_FOUND");
      refused(await send(viewer, "GET", rest, "No-Such"), 404, "NOT_FOUND");
    }
    const all = [["/test", undefined], ["/configure", { version: 0, clientId: "a", clientSecret: secretOf("NOPE"), reason: REASON }], ["/rotate-secret", { version: 0, secret: secretOf("NOPE"), reason: REASON }], ["/enabled", { version: 0, enabled: false, reason: REASON }]];
    for (const [rest, body] of all) {
      refused(await send(viewer, "POST", rest, "gmail", body), 403, "OPERATOR_FORBIDDEN");
      refused(await send(manager, "POST", rest, "nobody", body), 404, "NOT_FOUND");
    }
    assert.equal(await stored(), undefined);
  });

  await t.test("every field is checked, and what was typed as a secret is not repeated", async () => {
    const typed = `short \n ${"x".repeat(20)}`;
    const wrong = [
      [configure, { clientId: "", clientSecret: secretOf("AAAA") }, "clientId"],
      [configure, { clientId: "with space", clientSecret: secretOf("AAAA") }, "clientId"],
      [configure, { clientId: "a".repeat(256), clientSecret: secretOf("AAAA") }, "clientId"],
      [configure, { clientId: "id", clientSecret: "" }, "clientSecret"],
      [configure, { clientId: "id", clientSecret: typed }, "clientSecret"],
      [configure, { clientId: "id", clientSecret: "x".repeat(513) }, "clientSecret"],
      [configure, { clientId: "id", clientSecret: secretOf("AAAA"), reason: "short" }, "reason"],
      [configure, { clientId: "id", clientSecret: secretOf("AAAA"), version: -1 }, "version"],
      [rotate, { secret: "1234567" }, "secret"],
      [rotate, {}, "secret"],
      [rotate, { secret: secretOf("AAAA"), clientId: "id" }, null],
      [enable, "yes", "enabled"],
    ];
    for (const [action, body, field] of wrong) {
      const { details } = refused(await action(body), 400, "INVALID_INPUT");
      if (field) assert.ok(details[field], `${field}: ${JSON.stringify(details)}`);
      assert.ok(!JSON.stringify(details).includes("xxxx"));
    }
    assert.equal(await stored(), undefined);
  });

  await t.test("a test asks the provider and keeps the result without changing the version", async () => {
    const passed = good(await send(manager, "POST", "/test"));
    assert.deepEqual([passed.ok, passed.code, passed.message], [true, null, null]);
    let gmail = await get();
    assert.deepEqual([gmail.version, gmail.status, gmail.testCode, gmail.source], [0, "READY", null, "SERVER"]);
    assert.ok(gmail.testedAt && (await listed("gmail")).lastSuccessAt);
    office.http.fail.push({ when: /token/, status: 503 });
    assert.deepEqual([good(await send(manager, "POST", "/test"))].map(({ ok, code }) => [ok, code]), [[false, "UNEXPECTED_ANSWER"]]);
    office.http.fail.push({ when: /token/, code: "TIMEOUT" });
    assert.equal(good(await send(manager, "POST", "/test")).code, "UNREACHABLE");
    gmail = await get();
    assert.deepEqual([gmail.version, gmail.status, gmail.testCode], [0, "FAILING", "UNREACHABLE"]);
    good(await send(manager, "POST", "/test"));
    assert.equal((await get()).status, "READY");
    refused(await send(manager, "POST", "/test", "microsoft"), 409, "PROVIDER_NOT_SET_UP");
    refused(await send(manager, "POST", "/test", "email"), 409, "PROVIDER_NOT_SET_UP");
    assert.deepEqual(office.used, [], "a test is no sign-in");
  });

  // A business connects its mailbox while the server's own registration is in use.
  const connect = async (code = "good") => {
    const started = (await ask("POST", "/channel-accounts/connect", { body: { provider: "gmail", kind: "PERSONAL" } })).data;
    const url = new URL(started.authorizationUrl);
    const back = await fetch(`${base}/api/v1/oauth/gmail/callback?${new URLSearchParams({ state: url.searchParams.get("state"), code })}`, { redirect: "manual", headers: { Cookie: olga.cookie } });
    return { clientId: url.searchParams.get("client_id"), location: back.headers.get("location") };
  };
  assert.equal((await connect()).clientId, SERVER.id);
  const [account] = (await ask("GET", "/channel-accounts")).data;
  const { rows: [{ id: connectionId }] } = await admin.query("select id from integration_connections");
  await ask("POST", "/contacts", { body: { firstName: "Mei", lastName: "Tanaka", email: "mei@harborline.test" }, status: 201 });
  const sync = () => app.get(MailboxSync).sync({ workspaceId: ws.id, accountId: account.id });
  const position = async () => (await admin.query("select cursor, last_error_code, next_reconcile_at from channel_sync_states")).rows[0];

  await t.test("AC-OPS-074 a new secret that fails the test leaves the old one in use", async () => {
    const bad = secretOf("BAD1");
    const error = refused(await rotate({ secret: bad }), 409, "PROVIDER_TEST_FAILED");
    assert.match(error.message, /refused these credentials.*Nothing was changed/);
    refused(await configure({ clientId: "other-app", clientSecret: bad }), 409, "PROVIDER_TEST_FAILED");
    office.http.fail.push({ when: /token/, code: "CIRCUIT_OPEN" });
    refused(await rotate({ secret: SERVER.secret }), 409, "PROVIDER_TEST_FAILED");
    const gmail = await get();
    assert.deepEqual([gmail.version, gmail.source, gmail.clientId, gmail.secret.lastFour, gmail.status], [0, "SERVER", SERVER.id, "SRV1", "READY"]);
    assert.equal(good(await send(manager, "POST", "/test")).ok, true, "the old one still works");
    const failures = await entries("action in ('provider.rotate-secret', 'provider.configure')");
    assert.deepEqual(failures.map(({ result, details }) => [result, details.test, details.errorCode]), [["FAILURE", "CREDENTIALS_REFUSED", "PROVIDER_TEST_FAILED"], ["FAILURE", "CREDENTIALS_REFUSED", "PROVIDER_TEST_FAILED"], ["FAILURE", "UNREACHABLE", "PROVIDER_TEST_FAILED"]]);
  });

  await t.test("a new secret is used at once, sealed, and shown by its last four characters", async () => {
    const next = secretOf("NEW2");
    office.accepted.set(SERVER.id, next);
    const gmail = good(await rotate({ secret: `  ${next} ` }));
    assert.deepEqual([gmail.version, gmail.source, gmail.clientId, gmail.secret.lastFour, gmail.testCode], [1, "CONSOLE", SERVER.id, "NEW2", null]);
    assert.ok(gmail.secret.replacedAt);
    const row = await stored();
    assert.equal(row.client_id, SERVER.id, "a stored secret keeps the ID it belongs to");
    for (const column of [row.ciphertext, row.wrapped_key]) assert.ok(!column.includes(next));
    // The connection of before goes on: its next token is asked with the new secret.
    await admin.query("update integration_credentials set expires_at = now() where purpose = 'oauth.access'");
    assert.equal(await app.get(AccessTokens).access(ws.id, connectionId), "token");
    assert.deepEqual(office.used, [SERVER.id, SERVER.id]);
    refused(await rotate({ secret: next, version: 0 }), 409, "VERSION_CONFLICT");
    // Two people at once: one wins, the other hears of it.
    const both = await Promise.all([rotate({ secret: next, version: 1 }), rotate({ secret: next, version: 1 })]);
    assert.deepEqual(both.map(({ status }) => status).sort(), [200, 409]);
    assert.equal((await get()).version, 2);
  });

  await t.test("the sealed secret survives a new vault key and cannot be opened elsewhere", async () => {
    const vault = app.get(SecretVault);
    const first = vault.secrets.current;
    vault.secrets.current = 2;
    try {
      const { id, wrapped_key: before } = await stored();
      await vault.rewrapAll();
      const row = await stored();
      assert.deepEqual([row.key_version, row.version, row.id], [2, 3, id]);
      assert.ok(!row.wrapped_key.equals(before));
      assert.equal((await app.get(ProviderSettings).app("gmail")).secret.slice(-4), "NEW2");
      const sealed = { keyVersion: row.key_version, wrappedKey: row.wrapped_key, nonce: row.nonce, ciphertext: row.ciphertext };
      assert.throws(() => vault.open({ workspaceId: ws.id, purpose: "platform.provider-secret", recordId: id }, sealed));
    } finally {
      vault.secrets.current = first;
    }
  });

  await t.test("a provider without server settings is set up here, and another client ID replaces both", async () => {
    refused(await rotate({ secret: secretOf("MSFT") }, "microsoft"), 409, "PROVIDER_NOT_SET_UP");
    assert.deepEqual((await ask("GET", "/channel-accounts/providers")).data.map(({ code }) => code), ["gmail"]);
    const secret = secretOf("MSF1");
    office.accepted.set("microsoft-app", secret);
    const microsoft = good(await configure({ clientId: "microsoft-app", clientSecret: secret }, "microsoft"));
    assert.deepEqual([microsoft.status, microsoft.source, microsoft.clientId, microsoft.version], ["READY", "CONSOLE", "microsoft-app", 1]);
    assert.deepEqual((await ask("GET", "/channel-accounts/providers")).data.map(({ code }) => code), ["gmail", "microsoft"], "offered at once");
    const own = secretOf("OWN3");
    office.accepted.set("second-app", own);
    assert.equal(good(await configure({ clientId: "second-app", clientSecret: own })).clientId, "second-app");
    const { rows } = await admin.query("select before, after from operator_audit_logs where action = 'provider.configure' and result = 'SUCCESS' and resource_id = 'gmail'");
    assert.deepEqual(rows, [{ before: { clientId: SERVER.id }, after: { clientId: "second-app", clientSecret: "changed", lastFour: "OWN3" } }]);
    // A secret too short to show a part of.
    office.accepted.set("short-app", "tiny-key-1");
    assert.deepEqual(good(await configure({ clientId: "short-app", clientSecret: "tiny-key-1" }, "microsoft")).secret.lastFour, null);
  });

  await t.test("Stripe: only the key, of the same account and mode", async () => {
    refused(await configure({ clientId: "x", clientSecret: secretOf("STR0") }, "stripe"), 409, "PROVIDER_NOT_EDITABLE");
    refused(await enable(false, {}, "stripe"), 409, "PROVIDER_NOT_SWITCHABLE");
    refused(await enable(false, {}, "email"), 409, "PROVIDER_NOT_SWITCHABLE");
    refused(await rotate({ secret: secretOf("EML0") }, "email"), 409, "PROVIDER_NOT_EDITABLE");
    assert.equal(good(await send(manager, "POST", "/test", "stripe")).ok, true, "no price yet: any list will do");
    // The letter before the last four is no hex digit: a random id in a log line can never end like the key.
    // Put together here, so that the secret scan does not take the made-up keys for real ones.
    const [next, live] = ["rk_test", "sk_live"].map((kind) => `${kind}_folioReplacedX9999`);
    secrets.push(next, live);
    const failing = async (secret, words) => assert.match(refused(await rotate({ secret }, "stripe"), 409, "PROVIDER_TEST_FAILED").message, words);
    await failing(live, /another mode/);
    await failing("not-a-stripe-key", /not a secret or restricted key/);
    await failing(next, /refused these credentials/);
    stripe.keys.add(next);
    await admin.query("alter table billing_plan_versions disable trigger user");
    await admin.query("update billing_plan_versions set monthly_price_id = 'price_team', prices_live = false");
    await admin.query("alter table billing_plan_versions enable trigger user");
    await failing(next, /another Stripe account/);
    stripe.prices.set("price_team", { id: "price_team", object: "price" });
    stripe.http.fail.push({ when: /prices/, status: 403 });
    await failing(next, /may not read prices/);
    assert.equal(await stored("stripe").then((row) => row.ciphertext), null);
    assert.equal(good(await rotate({ secret: next }, "stripe")).secret.lastFour, "9999");
    stripe.keys.delete(STRIPE_KEY);
    await app.get(BillingProvider).createCustomer(ws.id, null);
    assert.equal(stripe.http.requests.at(-1).headers.Authorization, `Bearer ${next}`, "billing uses it at once");
    assert.deepEqual([(await get("stripe")).clientId, (await stored("stripe")).client_id], [null, null]);
  });

  await t.test("AC-OPS-075 switched off: no sign-in, no sync, no sending, no webhook; on again, the same connection goes on", async () => {
    office.receive("Before");
    await sync();
    const before = await position();
    assert.deepEqual([before.last_error_code, Boolean(before.cursor)], [null, true]);
    const hook = () => fetch(`${base}/hooks/p/microsoft?validationToken=abc`, { method: "POST", headers: { "Content-Type": "text/plain; charset=utf-8" } });
    const connectionRow = async () => (await admin.query("select status, granted_scopes, external_account_id from integration_connections").catch(() => admin.query("select status from integration_connections"))).rows;
    const kept = await connectionRow();

    refused(await enable(true), 409, "NOTHING_CHANGED");
    const off = good(await enable(false));
    assert.deepEqual([off.enabled, off.status, off.source, off.secret.lastFour], [false, "DISABLED", "CONSOLE", "OWN3"]);
    office.receive("While off");
    const asked = office.http.requests.length;
    await sync();
    const during = await position();
    assert.deepEqual([during.last_error_code, during.cursor], ["PROVIDER_DISABLED", before.cursor]);
    await assert.rejects(app.get(AccessTokens).access(ws.id, connectionId), (error) => error.getResponse().error.code === "PROVIDER_DISABLED");
    const body = { fromAccountId: account.id, to: ["mei@harborline.test"], subject: "Hello", body: "Hi" };
    const key = { "Idempotency-Key": randomUUID() };
    assert.equal((await ask("POST", "/conversations", { body, status: 409, headers: key })).error.code, "PROVIDER_DISABLED");
    assert.deepEqual((await ask("GET", "/channel-accounts/providers")).data.map(({ code }) => code), ["microsoft"]);
    await ask("POST", "/channel-accounts/connect", { body: { provider: "gmail", kind: "PERSONAL" }, status: 400 });
    const [shown] = (await ask("GET", "/channel-accounts")).data;
    assert.deepEqual([shown.status, shown.sync.lastErrorCode], ["ACTIVE", "PROVIDER_DISABLED"]);
    assert.equal(office.http.requests.length, asked, "the provider heard nothing");
    assert.deepEqual(await connectionRow(), kept, "the connection is untouched");
    assert.equal(good(await send(manager, "POST", "/test")).ok, true, "its credentials can still be tested");

    good(await enable(true));
    await sync();
    const after = await position();
    assert.equal(after.last_error_code, null);
    assert.notEqual(after.cursor, before.cursor);
    assert.ok(office.http.requests.some(({ url }) => url.pathname.endsWith("/messages/g2")), "what came meanwhile is read");
    assert.deepEqual(await connectionRow(), kept);

    // Off after an email was queued: it fails with a reason of its own and can be sent again.
    const { data } = await ask("POST", "/conversations", { body, status: 202, headers: { "Idempotency-Key": randomUUID() } });
    good(await enable(false));
    await app.get(Sending).send({ workspaceId: ws.id, messageId: data.message.id });
    const state = async () => (await admin.query("select status, failure_code from messages where id = $1", [data.message.id])).rows[0];
    assert.deepEqual(await state(), { status: "FAILED", failure_code: "PROVIDER_DISABLED" });
    good(await enable(true));
    await ask("POST", "/messages/{messageId}/retry", { values: { messageId: data.message.id }, status: 202 });
    await app.get(Sending).send({ workspaceId: ws.id, messageId: data.message.id });
    assert.equal((await state()).status, "SENT");

    process.env.MICROSOFT_PUSH_URL = "https://crm.example.test/hooks/p/microsoft";
    process.env.MICROSOFT_PUSH_SECRET = "push-secret";
    t.after(() => {
      delete process.env.MICROSOFT_PUSH_URL;
      delete process.env.MICROSOFT_PUSH_SECRET;
    });
    const answered = await hook();
    assert.deepEqual([answered.status, await answered.text()], [200, "abc"]);
    good(await enable(false, {}, "microsoft"));
    assert.equal((await hook()).status, 404);
    good(await enable(true, {}, "microsoft"));
    assert.equal((await hook()).status, 200);
  });

  await t.test("a sign-in that began before the switch ends without a connection", async () => {
    const started = (await ask("POST", "/channel-accounts/connect", { body: { provider: "gmail", kind: "PERSONAL" } })).data;
    good(await enable(false));
    const state = new URL(started.authorizationUrl).searchParams.get("state");
    const back = await fetch(`${base}/api/v1/oauth/gmail/callback?${new URLSearchParams({ state, code: "good" })}`, { redirect: "manual", headers: { Cookie: olga.cookie } });
    assert.match(back.headers.get("location"), /error=PROVIDER_UNAVAILABLE/);
    good(await enable(true));
  });

  await t.test("AC-OPS-076 connections, deliveries and logs: business, state and codes only", async () => {
    await admin.query("update integration_connections set status = 'ERROR', last_error_at = now(), last_error_code = 'SYNC_FAILED'");
    const connections = (await send(viewer, "GET", "/connections")).body;
    assert.deepEqual([connections.total, connections.more], [1, false]);
    const [connection] = connections.data;
    assert.deepEqual([connection.business, connection.scope, connection.status, connection.lastErrorCode], [{ id: ws.id, name: "Lantern Bay" }, "PERSONAL", "ERROR", "SYNC_FAILED"]);
    for (const [query, found] of [["?status=ACTIVE", 0], ["?status=ACTIVE,ERROR", 1], ["?search=lantern", 1], ["?search=%25", 0], ["?page=2", 0]]) assert.equal((await send(viewer, "GET", "/connections", "gmail", undefined, query)).body.data.length, found, query);
    refused(await send(viewer, "GET", "/connections", "gmail", undefined, "?status=BROKEN"), 400, "INVALID_INPUT");
    assert.deepEqual([(await listed("gmail")).connections, (await listed("gmail")).connectedBusinesses], [{ active: 0, failing: 1, needsReauth: 0 }, 1]);

    await admin.query(`insert into inbound_deliveries (workspace_id, source, target_id, external_id, payload, payload_expires_at, status, error_code, processed_at)
      values ($1, 'hook.gmail', $2, 'secret-external-id', 'private words', now() + interval '1 day', 'FAILED', 'PROCESSING_FAILED', now())`, [ws.id, connectionId]);
    const deliveries = (await send(viewer, "GET", "/deliveries")).body;
    assert.deepEqual(deliveries.data.map(({ source, status, errorCode, business }) => [source, status, errorCode, business.name]), [["hook.gmail", "FAILED", "PROCESSING_FAILED", "Lantern Bay"]]);
    assert.equal((await listed("gmail")).webhooks.failed, 1);
    assert.deepEqual((await send(viewer, "GET", "/deliveries", "email")).body, { data: [], total: 0, more: false });

    const logs = (await send(viewer, "GET", "/logs")).body;
    const failure = logs.data.find(({ event }) => event === "connection.fail");
    assert.deepEqual([failure.result, failure.errorCode, failure.businessName, failure.operatorName], ["FAILURE", "SYNC_FAILED", "Lantern Bay", null]);
    const switched = logs.data.find(({ event }) => event === "provider.disable");
    assert.deepEqual([switched.result, switched.operatorName, switched.reason, switched.errorCode], ["SUCCESS", "Mona Manager", REASON, null]);
    assert.ok(logs.data.some(({ event, errorCode }) => event === "provider.rotate-secret" && errorCode === "CREDENTIALS_REFUSED"));
    assert.deepEqual(logs.data.map(({ occurredAt }) => occurredAt), logs.data.map(({ occurredAt }) => occurredAt).sort().reverse());
    const second = (await send(viewer, "GET", "/logs", "gmail", undefined, "?limit=1&page=2")).body;
    assert.deepEqual([second.data[0].id, second.total], [logs.data[1].id, logs.total]);
    assert.ok(!JSON.stringify([connections, deliveries, logs]).match(/private words|secret-external-id|sales@lanternbay/));
  });

  await t.test("AC-OPS-073 no answer, log line, log entry or readable column holds a secret", async () => {
    const { rows } = await admin.query("select * from operator_audit_logs");
    const row = JSON.stringify((await admin.query("select client_id, last_four, test_code from platform_providers")).rows);
    const everything = { answers: answers.join("\n"), lines: lines.join("\n"), entries: JSON.stringify(rows), row };
    assert.ok(everything.answers.includes("OWN3") && rows.length > 10);
    for (const secret of [...secrets, "tiny-key-1"]) for (const [where, text] of Object.entries(everything)) assert.ok(!text.includes(secret.slice(-5)), `${where} has more than the last four characters of ${secret.slice(-4)}`);
    // The console's own role cannot read what it stored, and the application's cannot change it.
    const denied = async (role, statement) => {
      const own = await admin.query(`set role ${role}`).then(() => admin.query(statement)).then(() => null, (error) => error.code);
      await admin.query("reset role");
      return own;
    };
    for (const column of ["ciphertext", "wrapped_key", "nonce", "key_version"]) assert.equal(await denied("folio_operator", `select ${column} from platform_providers`), "42501", column);
    for (const statement of ["update platform_providers set enabled = false", "update platform_providers set client_id = 'x'", "delete from platform_providers", "insert into platform_providers (provider) values ('x')"]) assert.equal(await denied("folio_app", statement), "42501", statement);
    assert.equal(await denied("folio_operator", "delete from platform_providers"), "42501");
    assert.ok(appRole);
  });
});
