import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { Microsoft365 } from "../dist/communication/adapters/email/microsoft.js";
import { decodeWords, parseAddresses } from "../dist/communication/adapters/email/mime.js";
import { Sending } from "../dist/communication/sending.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { GrantRefused, ProviderUnavailable } from "../dist/integrations/public.js";
import { EventConsumer } from "../dist/platform/public.js";
import { fakeHttp, mailboxContract, readMail } from "./mailbox-contract.mjs";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const PUSH_URL = "https://crm.example.test/hooks/p/microsoft";
const names = ["MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET", "MICROSOFT_PUSH_URL", "MICROSOFT_PUSH_SECRET"];
/** Folio's registration at the provider, as `IntegrationProviders` gives it. */
const registered = { app: async () => ({ clientId: "client", clientSecret: "secret" }) };
const configure = () => Object.assign(process.env, { MICROSOFT_CLIENT_ID: "client", MICROSOFT_CLIENT_SECRET: "secret", MICROSOFT_PUSH_URL: PUSH_URL, MICROSOFT_PUSH_SECRET: "push-secret" });
const USER = "11111111-aaaa-4bbb-8ccc-222222222222";

/** Outlook mail in Microsoft Graph as docs/integrations/providers/microsoft.md describes it, in memory. */
function fakeGraph(address = "sales@lanternbay.test") {
  const stored = [];
  const outbox = [];
  const subscriptions = [];
  const contents = new Map();
  let sequence = 0;
  let last = 0;
  const wire = (entry) => ({ emailAddress: { address: entry.address, name: entry.name ?? entry.address } });
  const add = ({ at, thread, from = { address: "someone@elsewhere.test" }, to = [{ address }], cc = [], subject = "Hello", text = "Body", html, messageId, inReplyTo, headers = [], folder = "INBOX", files = [] } = {}) => {
    sequence += 1;
    const id = `AAMk-${sequence}-${"x".repeat(100)}`;
    last = at ?? Math.max(Date.now(), last);
    contents.set(id, files);
    stored.push({
      id,
      conversationId: thread ?? `c-${sequence}`,
      internetMessageId: messageId ?? `<m-${sequence}@mail.test>`,
      internetMessageHeaders: [...headers, ...(inReplyTo ? [{ name: "In-Reply-To", value: inReplyTo }, { name: "References", value: inReplyTo }] : [])],
      subject,
      from: wire(from),
      toRecipients: to.map(wire),
      ccRecipients: cc.map(wire),
      receivedDateTime: new Date(last).toISOString(),
      isDraft: folder === "DRAFT",
      hasAttachments: files.some((file) => !file.shown),
      parentFolderId: { INBOX: "f-rule-folder", SENT: "f-sentitems", DRAFT: "f-drafts", SPAM: "f-junkemail" }[folder],
      body: text === null || html ? { contentType: "html", content: html } : { contentType: "text", content: text },
    });
    return id;
  };
  const http = fakeHttp(({ method, url, headers, body }) => {
    if (url.hostname === "login.microsoftonline.com") {
      const form = new URLSearchParams(body);
      assert.deepEqual([form.get("client_id"), form.get("client_secret")], ["client", "secret"]);
      if (form.get("code") === "expired" || form.get("refresh_token") === "revoked") return { status: 400, json: { error: "invalid_grant" } };
      const read = form.get("code") === "unticked" ? [] : ["https://graph.microsoft.com/Mail.Read"];
      return { json: { access_token: "token", expires_in: 3599, refresh_token: `refresh-${++sequence}`, scope: ["User.Read", ...read, "Mail.Send"].join(" ") } };
    }
    assert.equal(headers.Authorization, "Bearer token");
    const path = url.pathname.replace("/v1.0", "");
    if (path === "/me") return { json: { id: USER.toUpperCase(), mail: "Sales@LanternBay.test", userPrincipalName: "sales@tenant.onmicrosoft.com" } };
    if (path.startsWith("/me/mailFolders/")) {
      const name = path.split("/").at(-1);
      return name === "conversationhistory" ? { status: 404 } : { json: { id: `f-${name}` } };
    }
    if (path === "/me/sendMail") {
      assert.equal(headers["Content-Type"], "text/plain");
      const bytes = Buffer.from(body, "base64");
      const { headers: values, text, files } = readMail(bytes);
      const list = (name) => parseAddresses(values.get(name)).map((entry) => entry.address);
      const mail = { id: `AAMk-s${outbox.length + 1}`, to: list("to"), cc: list("cc"), bcc: list("bcc"), subject: decodeWords(values.get("subject")), messageId: values.get("message-id"), inReplyTo: values.get("in-reply-to"), text, files, longestLine: Math.max(...bytes.toString("latin1").split("\r\n").map((line) => line.length)) };
      outbox.push(mail);
      return { status: 202 };
    }
    if (path === "/subscriptions" && method === "GET") return { json: { value: subscriptions } };
    if (path === "/subscriptions") {
      subscriptions.push({ id: `sub-${subscriptions.length + 1}`, ...JSON.parse(body) });
      return { status: 201, json: subscriptions.at(-1) };
    }
    if (path.startsWith("/subscriptions/")) {
      const at = subscriptions.findIndex((entry) => path.endsWith(entry.id));
      if (method === "DELETE") subscriptions.splice(at, 1);
      else Object.assign(subscriptions[at], JSON.parse(body));
      return { status: method === "DELETE" ? 204 : 200 };
    }
    assert.equal(headers.Prefer, 'IdType="ImmutableId"');
    const inside = /^\/me\/messages\/([^/]+)\/attachments(?:\/file-(\d+)\/\$value)?$/.exec(path);
    if (inside) {
      const files = contents.get(decodeURIComponent(inside[1]));
      if (!files) return { status: 404 };
      if (inside[2] === undefined) return { json: { value: files.map(({ name, content, shown }, index) => ({ id: `file-${index}`, name, size: content.length, isInline: Boolean(shown) })) } };
      const file = files[Number(inside[2])];
      return file.link ? { status: 405 } : { raw: file.content };
    }
    if (path.includes("/attachments/")) return { status: 404 };
    assert.equal(path, "/me/messages");
    const filter = url.searchParams.get("$filter");
    const wanted = /^internetMessageId eq '(.*)'$/.exec(filter)?.[1];
    if (wanted) return { json: { value: http.lagging ? [] : outbox.filter((mail) => mail.messageId === wanted).map(({ id }) => ({ id, conversationId: "c-sent", isDraft: false })) } };
    const from = /^receivedDateTime ge (.*)$/.exec(filter)[1];
    const fields = url.searchParams.get("$select").split(",");
    const rows = stored.filter((row) => row.receivedDateTime >= from).sort((a, b) => a.receivedDateTime.localeCompare(b.receivedDateTime)).slice(0, Number(url.searchParams.get("$top")));
    return { json: { value: rows.map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => fields.includes(name)))) } };
  });
  return {
    http,
    mailbox: { address },
    add,
    subscriptions,
    sent: () => outbox,
    // Reading by time has no position that Microsoft can forget; a lost cursor starts the window again.
    expire() {
      this.cursor = null;
    },
    routes: { read: /^GET .*\/me\/messages\?/, list: /\/me\/messages\?/, send: /^POST .*\/sendMail/, file: /\/\$value$/ },
  };
}

const notice = (change = {}) => ({ subscriptionId: "sub-1", clientState: "push-secret", changeType: "created", resource: `Users/${USER}@tenant/Messages/m1`, resourceData: { "@odata.etag": "e1" }, ...change });
const batch = (...value) => Buffer.from(JSON.stringify({ value }));

// TC-COM-007 (AC-COM-017): the Microsoft 365 adapter against the port's contract and a fake of Graph's API.
test("TC-COM-007 AC-COM-017 Microsoft 365 adapter", async (t) => {
  configure();
  const provider = fakeGraph();
  const microsoft = new Microsoft365(registered, null, provider.http);
  const { authorizer, verifier, parser, subscriptions } = microsoft.provider;

  await mailboxContract(t, { adapter: { inbound: microsoft, outbound: microsoft }, provider });

  await t.test("many messages received at the same moment are all read, once", async () => {
    const own = fakeGraph();
    const reader = new Microsoft365(registered, null, own.http);
    const at = Date.now() - 1000;
    const ids = Array.from({ length: 130 }, () => own.add({ at }));
    const seen = [];
    let cursor = null;
    let more = true;
    for (let page = 0; more && page < 30; page += 1) {
      const changes = await reader.changes("token", own.mailbox, cursor, new Date(at - 5000));
      seen.push(...changes.messages.map((message) => message.externalId));
      ({ cursor, more } = changes);
      assert.ok(Buffer.byteLength(cursor) <= 2048);
    }
    assert.equal(more, false);
    assert.deepEqual(seen.sort(), ids.sort());
  });

  await t.test("AC-COM-022 a link to a file elsewhere has no content; files of an email deleted meanwhile are none", async () => {
    const own = fakeGraph();
    const reader = new Microsoft365(registered, null, own.http);
    const id = own.add({ files: [{ name: "Shared.docx", content: Buffer.from("x"), link: true }] });
    const [file] = await reader.attachments("token", own.mailbox, id);
    assert.equal(await reader.attachment("token", own.mailbox, id, file.externalId), null);
    assert.deepEqual(await reader.attachments("token", own.mailbox, "gone"), []);
    own.http.fail.push({ when: /attachments/, status: 500 });
    await assert.rejects(reader.attachments("token", own.mailbox, id), ProviderUnavailable);
  });

  await t.test("mail from outside in the mailbox's own name does not count as sent", async () => {
    const own = { address: provider.mailbox.address };
    const start = await microsoft.changes("token", provider.mailbox, null, new Date());
    const ids = {
      forged: provider.add({ from: own, headers: [{ name: "Received", value: "from evil.test" }] }),
      judged: provider.add({ from: own, headers: [{ name: "authentication-results", value: "spf=fail" }] }),
      moved: provider.add({ from: own }),
      sent: provider.add({ from: own, folder: "SENT" }),
    };
    const { messages } = await microsoft.changes("token", provider.mailbox, start.cursor, new Date());
    const sent = (id) => messages.find((message) => message.externalId === id)?.sent;
    assert.deepEqual(Object.values(ids).map(sent), [false, false, true, true]);
  });

  await t.test("a quiet mailbox keeps its place, and a late message within ten minutes is found", async () => {
    const own = fakeGraph();
    const reader = new Microsoft365(registered, null, own.http);
    const read = (cursor) => reader.changes("token", own.mailbox, cursor, new Date(Date.now() - 3_600_000));
    own.add({ at: Date.now() - 1000 });
    let { cursor } = await read(null);
    const place = cursor;
    for (let i = 0; i < 5; i += 1) {
      const idle = await read(cursor);
      assert.deepEqual([idle.messages, idle.cursor], [[], place]);
      ({ cursor } = idle);
    }
    const late = own.add({ at: Date.now() - 300_000 });
    assert.deepEqual((await read(cursor)).messages.map((message) => message.externalId), [late]);
  });

  await t.test("sign-in with PKCE; a permission left out is refused; the newest refresh token is kept", async () => {
    const url = await authorizer.authorizationUrl({ state: "s", codeChallenge: "c", redirectUri: "https://crm.example.test/cb", scopes: ["offline_access", "Mail.Read"] });
    assert.equal(`${url.origin}${url.pathname}`, "https://login.microsoftonline.com/common/oauth2/v2.0/authorize");
    assert.deepEqual(["code_challenge", "code_challenge_method", "scope", "prompt"].map((name) => url.searchParams.get(name)), ["c", "S256", "offline_access Mail.Read", "select_account"]);
    const granted = await authorizer.exchange({ code: "good", codeVerifier: "v", redirectUri: "x" });
    assert.deepEqual(granted.scopes, ["User.Read", "Mail.Read", "Mail.Send"]);
    assert.deepEqual(await authorizer.account(granted), { id: USER, name: "sales@lanternbay.test", address: "sales@lanternbay.test" });
    assert.notEqual((await authorizer.refresh(granted.refreshToken)).refreshToken, granted.refreshToken);
    await assert.rejects(authorizer.exchange({ code: "unticked", redirectUri: "x" }), GrantRefused);
    await assert.rejects(authorizer.refresh("revoked"), GrantRefused);
    provider.http.fail.push({ when: /\/token/, status: 500 });
    await assert.rejects(authorizer.refresh("refresh"), ProviderUnavailable);
    assert.equal(authorizer.revoke, undefined, "Microsoft documents none");
  });

  await t.test("an email not yet in Sent Items is still sent, without an ID; a huge page is read without bodies", async () => {
    provider.http.lagging = true;
    const mail = { key: "k", rfcMessageId: "late@lanternbay.test", retry: false, from: provider.mailbox, to: ["mei@harborline.test"], cc: [], subject: "S", text: "T" };
    assert.deepEqual(await microsoft.send("token", mail), {});
    provider.http.lagging = false;
    provider.http.fail.push({ when: /internetMessageId/, status: 503 });
    assert.deepEqual(await microsoft.send("token", { ...mail, rfcMessageId: "later@lanternbay.test" }), {}, "a failed look-up is not a failed send");
    const own = fakeGraph();
    own.http.fail.push({ when: /receivedDateTime/, code: "RESPONSE_TOO_LARGE" });
    own.add({ subject: "Huge", text: "x" });
    const { messages } = await new Microsoft365(registered, null, own.http).changes("token", own.mailbox, null, new Date(Date.now() - 60_000));
    assert.deepEqual([messages.at(-1).subject, messages.at(-1).text], ["Huge", ""]);
  });

  await t.test("push: every notice carries the secret; the validation answers only when push is set up", () => {
    const verify = (raw, secret = "push-secret") => verifier.verify(raw, {}, [Buffer.from(secret)]);
    assert.equal(verify(batch(notice(), notice())), true);
    for (const [raw, why] of [
      [batch(notice(), notice({ clientState: "wrong" })), "one of two is forged"],
      [batch(notice({ clientState: undefined })), "no secret"],
      [batch(notice({ clientState: ["push-secret"] })), "not text"],
      [batch(), "nothing in it"],
      [batch(null), "null"],
      [Buffer.from("{}"), "no list"],
      [Buffer.from("nope"), "not JSON"],
    ]) {
      assert.equal(verify(raw), false, why);
    }
    assert.equal(verify(batch(notice({ clientState: "" })), ""), false, "an empty secret opens nothing");
    const found = parser.notices(batch(notice(), notice({ resource: "groups/x/messages/1" }), notice({ resourceData: { "@odata.etag": "e2" } })));
    assert.deepEqual(found.map((entry) => [entry.kind, entry.externalAccountId, "payload" in entry]), [["mailbox-changed", USER, false], ["mailbox-changed", USER, false]]);
    assert.notEqual(found[0].externalObjectId, found[1].externalObjectId);
    assert.equal(verifier.validate({ validationToken: "abc" }), "abc");
    assert.equal(verifier.validate({}), null);
    delete process.env.MICROSOFT_PUSH_URL;
    assert.equal(verifier.validate({ validationToken: "abc" }), null);
    configure();
  });

  await t.test("one subscription is made, renewed, and removed", async () => {
    await subscriptions.subscribe("token", USER);
    const [made] = provider.subscriptions;
    assert.deepEqual([made.resource, made.notificationUrl, made.clientState, made.changeType], ["/me/messages", PUSH_URL, "push-secret", "created"]);
    const lasts = Date.parse(made.expirationDateTime) - Date.now();
    assert.ok(lasts > 5 * 86_400_000 && lasts < 7 * 86_400_000);
    made.expirationDateTime = "soon";
    await subscriptions.subscribe("token", USER);
    assert.equal(provider.subscriptions.length, 1);
    assert.notEqual(provider.subscriptions[0].expirationDateTime, "soon");
    provider.subscriptions.push({ id: "other", notificationUrl: "https://other.test" });
    await subscriptions.unsubscribe("token", USER);
    assert.deepEqual(provider.subscriptions.map((entry) => entry.id), ["other"], "another app's stays");
  });
});

test("Microsoft 365 in the app: connect, sync, validation and push, a send whose ID comes later", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_microsoft_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  configure();
  cleanup.push(() => {
    for (const name of names) delete process.env[name];
  });
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const provider = fakeGraph();
  app.get(Microsoft365).http = provider.http;
  const base = await app.getUrl();
  const call = await client(base);
  const rae = await user("Rae Rep");
  const ws = await workspace("Lantern Bay", [{ user: rae, role: "OWNER" }]);
  const W = "/api/v1/workspaces/{workspaceId}";
  const send = async (method, rest, body, status = 200, values = {}, headers = {}) => {
    const path = Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), `${W}${rest}`);
    const res = await call(method, `${W}${rest}`, { path, as: rae, ...(body ? { body } : {}), headers });
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const started = await send("POST", "/channel-accounts/connect", { provider: "microsoft", kind: "PERSONAL" });
  const state = new URL(started.authorizationUrl).searchParams.get("state");
  await fetch(`${base}/api/v1/oauth/microsoft/callback?${new URLSearchParams({ state, code: "good" })}`, { redirect: "manual", headers: { Cookie: rae.cookie } });
  const [account] = await send("GET", "/channel-accounts");
  assert.deepEqual([account.address, account.providerName], ["sales@lanternbay.test", "Microsoft 365"]);
  await send("POST", "/contacts", { firstName: "Mei", lastName: "Tanaka", email: "mei@harborline.test" }, 201);
  provider.add({ from: { address: "mei@harborline.test", name: "Mei" }, subject: "Liner sizes", thread: "c-1", messageId: "<ask@harborline.test>" });
  const sync = app.get(MailboxSync);
  const consumer = app.get(EventConsumer);
  const drain = async (type, handler) => {
    const { rows } = await admin.query("select id, workspace_id from outbox_events o where type = $1 and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2)", [type, handler]);
    for (const row of rows) await consumer.consume({ eventId: row.id, handler, workspaceId: row.workspace_id });
  };
  const read = async () => {
    await sync.sync({ workspaceId: ws.id, accountId: account.id });
    await drain("platform.inbound-received", "platform.inbound-process");
  };
  await read();
  assert.equal(provider.subscriptions.length, 1);
  const { data: [conversation] } = (await call("GET", `${W}/conversations`, { path: `/api/v1/workspaces/${ws.id}/conversations`, as: rae })).body;
  assert.equal(conversation.subject, "Liner sizes");

  const hook = `${base}/hooks/p/microsoft`;
  const validation = await fetch(`${hook}?validationToken=${encodeURIComponent("Validation: <b>42</b> +/")}`, { method: "POST", headers: { "Content-Type": "text/plain; charset=utf-8" } });
  assert.deepEqual([validation.status, await validation.text()], [200, "Validation: <b>42</b> +/"]);
  assert.match(validation.headers.get("content-type"), /^text\/plain/);
  assert.equal(validation.headers.get("x-content-type-options"), "nosniff");
  const push = (raw, query = "") => fetch(`${hook}${query}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: raw });
  assert.equal((await push(batch(notice({ clientState: "wrong" })))).status, 404);
  assert.equal((await push(batch(notice({ clientState: "wrong" })), "?validationToken=x")).status, 404, "a token does not open the door for a body");
  assert.equal((await fetch(`${hook.replace("microsoft", "gmail")}?validationToken=x`, { method: "POST", headers: { "Content-Type": "text/plain" } })).status, 404);
  assert.equal((await push(batch(notice()))).status, 200);
  const requested = [];
  sync.request = async (_workspace, accountId) => void requested.push(accountId);
  await drain("platform.inbound-received", "platform.inbound-process");
  await drain("integrations.delivery-received", "communication.mailbox-notice");
  assert.deepEqual(requested, [account.id]);

  provider.http.lagging = true;
  const { message } = await send("POST", "/conversations/{conversationId}/messages", { fromAccountId: account.id, to: ["mei@harborline.test"], body: "40 cm" }, 202, { conversationId: conversation.id }, { "Idempotency-Key": randomUUID() });
  await app.get(Sending).send({ workspaceId: ws.id, messageId: message.id });
  const row = async () => (await admin.query("select status, external_message_id from messages where id = $1", [message.id])).rows[0];
  assert.deepEqual(await row(), { status: "SENT", external_message_id: null });
  // The copy in Sent Items arrives with the next sync and joins the same message.
  const copy = provider.add({ folder: "SENT", from: { address: account.address }, to: [{ address: "mei@harborline.test" }], subject: "Re: Liner sizes", thread: "c-1", messageId: `<${message.id}@lanternbay.test>` });
  await read();
  assert.deepEqual(await row(), { status: "SENT", external_message_id: copy });
  assert.equal((await admin.query("select count(*)::int as n from messages where conversation_id = $1", [conversation.id])).rows[0].n, 2);
});
