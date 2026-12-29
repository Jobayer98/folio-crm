import assert from "node:assert/strict";
import { createSign, generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { createApp } from "../dist/app.js";
import { Gmail } from "../dist/communication/adapters/email/gmail.js";
import { decodeWords, encodeWords, parseAddresses, parseSender, textOfHtml } from "../dist/communication/adapters/email/mime.js";
import { Sending } from "../dist/communication/sending.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { GrantRefused, ProviderUnavailable } from "../dist/integrations/public.js";
import { EventConsumer } from "../dist/platform/public.js";
import { fakeHttp, mailboxContract, readMail } from "./mailbox-contract.mjs";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const READ = "https://www.googleapis.com/auth/gmail.readonly";
const SEND = "https://www.googleapis.com/auth/gmail.send";
const PUSHER = "push@folio.iam.gserviceaccount.com";
const AUDIENCE = "https://crm.example.test/hooks/p/gmail";
/** Folio's registration at the provider, as `IntegrationProviders` gives it. */
const registered = { app: async () => ({ clientId: "client", clientSecret: "secret" }) };
const configure = () =>
  Object.assign(process.env, { GOOGLE_CLIENT_ID: "client", GOOGLE_CLIENT_SECRET: "secret", GMAIL_PUBSUB_TOPIC: "projects/folio/topics/gmail", GMAIL_PUSH_SERVICE_ACCOUNT: PUSHER, GMAIL_PUSH_AUDIENCE: AUDIENCE });

/** Gmail's API as docs/integrations/providers/gmail.md describes it, in memory. */
function fakeGmail(address = "sales@lanternbay.test") {
  const stored = [];
  const outbox = [];
  const contents = new Map();
  const signing = generateKeyPairSync("rsa", { modulusLength: 2048 });
  let sequence = 1000;
  let oldest = 0;
  const b64 = (value) => Buffer.from(value).toString("base64url");
  const person = ({ address: at, name }) => (name ? `${/^[\x20-\x7e]*$/.test(name) ? `"${name}"` : `=?UTF-8?B?${Buffer.from(name).toString("base64")}?=`} <${at}>` : at);
  const add = ({ at = Date.now(), thread, from = { address: "someone@elsewhere.test" }, to = [{ address }], cc = [], subject = "Hello", text = "Body", html, messageId, inReplyTo, folder = "INBOX", files = [] } = {}) => {
    sequence += 7;
    const id = `g${sequence}`;
    const parts = [
      ...(text === null ? [] : [{ mimeType: "text/plain", filename: "", headers: [{ name: "Content-Type", value: "text/plain; charset=UTF-8" }], body: { data: b64(text) } }]),
      ...(html ? [{ mimeType: "text/html", filename: "", body: { data: b64(html) } }] : []),
      { mimeType: "text/plain", filename: "notes.txt", body: { attachmentId: "a1" } },
      ...files.map(({ name, type, content, shown }, index) => ({
        partId: String(index + 2),
        mimeType: type,
        filename: name,
        headers: shown ? [{ name: "Content-ID", value: `<${shown}>` }] : [],
        body: { attachmentId: `file-${index}`, size: content.length },
      })),
    ];
    contents.set(id, files.map((file) => file.content));
    const headers = Object.entries({
      From: person(from),
      To: to.map(person).join(", "),
      ...(cc.length ? { Cc: cc.map(person).join(", ") } : {}),
      Subject: subject,
      "Message-Id": messageId ?? `<${id}@mail.test>`,
      ...(inReplyTo ? { "In-Reply-To": inReplyTo, References: inReplyTo } : {}),
    }).map(([name, value]) => ({ name, value }));
    stored.push({ id, threadId: thread ?? `t-${id}`, labelIds: [folder], internalDate: String(at), history: sequence, payload: { mimeType: "multipart/mixed", headers, parts } });
    return id;
  };
  const page = (rows, url) => {
    const size = Number(url.searchParams.get("maxResults"));
    const start = Number(url.searchParams.get("pageToken") ?? 0);
    return { rows: rows.slice(start, start + size), next: start + size < rows.length ? { nextPageToken: String(start + size) } : {} };
  };
  const raw = (bytes) => {
    const { headers, text, files } = readMail(bytes);
    const people = (name) => parseAddresses(headers.get(name)).map((entry) => entry.address);
    return { to: people("to"), cc: people("cc"), bcc: people("bcc"), subject: decodeWords(headers.get("subject")), messageId: headers.get("message-id"), inReplyTo: headers.get("in-reply-to"), text, files, longestLine: Math.max(...bytes.toString("latin1").split("\r\n").map((line) => line.length)) };
  };
  let reads = 0;
  const http = fakeHttp(({ method, url, headers, body, bytes }) => {
    const path = url.pathname.replace("/gmail/v1/users/me", "");
    if (url.hostname === "www.googleapis.com") return { json: { keys: [{ ...signing.publicKey.export({ format: "jwk" }), kid: "k1", alg: "RS256" }] } };
    if (url.hostname === "oauth2.googleapis.com") {
      const form = new URLSearchParams(body);
      if (path === "/revoke") return {};
      assert.deepEqual([form.get("client_id"), form.get("client_secret")], ["client", "secret"]);
      if (form.get("code") === "expired" || form.get("refresh_token") === "revoked") return { status: 400, json: { error: "invalid_grant" } };
      return { json: { access_token: "token", expires_in: 3599, scope: form.get("code") === "unticked" ? READ : `${READ} ${SEND}`, ...(form.has("code") ? { refresh_token: "refresh" } : {}) } };
    }
    assert.equal(headers.Authorization, "Bearer token");
    if (path === "/profile") return { json: { emailAddress: "Sales@LanternBay.test", historyId: String(sequence) } };
    if (path === "/watch" || path === "/stop") return { json: { expiration: "1" } };
    if (path === "/messages" && method === "GET") {
      const q = url.searchParams.get("q");
      const wanted = /rfc822msgid:(\S+)/.exec(q)?.[1];
      if (wanted) return { json: { messages: outbox.filter((mail) => mail.messageId === `<${wanted}>`).map(({ id }) => ({ id, threadId: `t-${id}` })) } };
      const after = Number(/after:(\d+)/.exec(q)[1]) * 1000;
      const rows = stored.filter((message) => Number(message.internalDate) >= after && !["SPAM", "TRASH"].includes(message.labelIds[0])).sort((a, b) => b.internalDate - a.internalDate || b.history - a.history);
      const { rows: shown, next } = page(rows, url);
      return { json: { messages: shown.map(({ id, threadId }) => ({ id, threadId })), ...next } };
    }
    if (path === "/history") {
      const from = Number(url.searchParams.get("startHistoryId"));
      if (from < oldest) return { status: 404 };
      const { rows, next } = page(stored.filter((message) => message.history > from), url);
      return { json: { history: rows.map((message) => ({ id: String(message.history), messagesAdded: [{ message: { id: message.id } }] })), ...next, historyId: String(sequence) } };
    }
    const deliver = (email, threadId) => {
      const id = `s${outbox.length + 1}`;
      outbox.push({ id, threadId, ...raw(email) });
      return { json: { id, threadId: threadId ?? `t-${id}` } };
    };
    if (path === "/messages/send") {
      const { raw: text, threadId } = JSON.parse(body);
      return deliver(Buffer.from(text, "base64url"), threadId);
    }
    if (path === "/upload/messages/send" || url.pathname === "/upload/gmail/v1/users/me/messages/send") {
      assert.equal(url.searchParams.get("uploadType"), "multipart");
      const boundary = /^multipart\/related; boundary="([^"]+)"$/.exec(headers["Content-Type"])[1];
      const [, json, email, end] = bytes.toString("latin1").split(`--${boundary}`);
      assert.equal(end, "--\r\n");
      const inner = (part, type) => {
        const head = `\r\nContent-Type: ${type}\r\n\r\n`;
        assert.ok(part.startsWith(head), part.slice(0, 80));
        return Buffer.from(part.slice(head.length, -2), "latin1");
      };
      return deliver(inner(email, "message/rfc822"), JSON.parse(inner(json, "application/json; charset=UTF-8").toString()).threadId);
    }
    // The ID of an attachment is good only for the read that gave it.
    const file = /^\/messages\/([^/]+)\/attachments\/file-(\d+)-(\d+)$/.exec(path);
    if (file) return Number(file[3]) === reads ? { json: { data: contents.get(file[1])[Number(file[2])].toString("base64url") } } : { status: 400 };
    const message = stored.find(({ id }) => path === `/messages/${id}`);
    if (!message) return { status: 404 };
    reads += 1;
    const fresh = (part) => (part.partId ? { ...part, body: { ...part.body, attachmentId: `${part.body.attachmentId}-${reads}` } } : part);
    if (url.searchParams.get("format") === "full") return { json: { ...message, payload: { ...message.payload, parts: message.payload.parts.map(fresh) } } };
    return { json: url.searchParams.get("format") === "metadata" ? { ...message, payload: { headers: message.payload.headers } } : message };
  });
  /** A Pub/Sub push as Google signs it; `change` alters the claims, `key` and `kid` the signature. */
  const push = (change = {}, { key = signing.privateKey, kid = "k1", alg = "RS256" } = {}) => {
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: "https://accounts.google.com", aud: AUDIENCE, email: PUSHER, email_verified: true, iat: now, exp: now + 3600, ...change };
    const head = `${b64(JSON.stringify({ alg, kid, typ: "JWT" }))}.${b64(JSON.stringify(claims))}`;
    return `Bearer ${head}.${createSign("RSA-SHA256").update(head).sign(key).toString("base64url")}`;
  };
  return {
    http,
    mailbox: { address },
    add,
    push,
    sent: () => outbox,
    expire: () => {
      oldest = sequence + 1;
      sequence += 2;
    },
    remove: (id) => stored.splice(stored.findIndex((message) => message.id === id), 1),
    routes: { read: /^GET .*\/(history|messages|profile)/, list: /\/messages\?/, send: /^POST .*\/messages\/send/, file: /\/attachments\// },
  };
}

test("MIME helpers: addresses, encoded words and HTML", () => {
  assert.deepEqual(parseAddresses('"Tanaka, Mei" <Mei@X.test>, ops@x.test (on call, nights); Team: a@x.test, "Q\\"t" <q@x.test>, nobody'), [
    { address: "mei@x.test", name: "Tanaka, Mei" },
    { address: "ops@x.test" },
    { address: "a@x.test" },
    { address: "q@x.test", name: 'Q"t' },
  ]);
  assert.deepEqual(parseAddresses(undefined), []);
  // A quoted part can be made to read like someone else's address. It is a name at most, never the sender.
  assert.deepEqual(parseAddresses('"Boss <known@contact.test>" <real@evil.test>'), [{ address: "real@evil.test", name: "Boss <known@contact.test>" }]);
  for (const sender of ['"<known@contact.test>"@evil.test', 'Mei <"<known@contact.test>"@evil.test>', '"known@contact.test"@evil.test', "<known@contact.test@evil.test>", '"known@contact.test"', "<>", '""@evil.test']) {
    assert.deepEqual(parseAddresses(sender), [], sender);
    assert.equal(parseSender(`${sender}, known@contact.test`), undefined, "the next one is not the sender instead");
  }
  assert.deepEqual(parseSender("Mei <Mei@X.test>, ops@x.test"), { address: "mei@x.test", name: "Mei" });
  for (const text of ["Plain", "Größe ".repeat(30).trim(), "日本語の件名", "=?odd?="]) assert.equal(decodeWords(encodeWords(text).replace(/\r\n /g, " ")), text);
  assert.ok(encodeWords("ü".repeat(200)).split("\r\n").every((line) => line.trim().length <= 75));
  assert.equal(encodeWords("a\r\nBcc: x@y.test"), "a Bcc: x@y.test");
  assert.equal(decodeWords("=?ISO-8859-1?Q?Gr=FC=DFe_an?= =?utf-8?B?IGRpY2g=?="), "Grüße an dich");
  assert.equal(textOfHtml("<ul><li>One</li><li>Two</li></ul>&lt;b&gt;&#x110000;&#0;"), "- One\n- Two\n<b>");
  assert.equal(textOfHtml("2 < 3 <!-- no --><P>a</P>b<br/>c<STYLE>x</style >d"), "2 < 3 a\nb\ncd");
  const started = Date.now();
  textOfHtml("<".repeat(500_000));
  textOfHtml("<style>".repeat(50_000));
  textOfHtml("<!--".repeat(200_000));
  textOfHtml("<a ".repeat(300_000));
  textOfHtml("&nbsp;".repeat(160_000));
  textOfHtml(" ".repeat(1_000_000));
  parseAddresses('"<('.repeat(100_000));
  decodeWords("=?".repeat(200_000));
  assert.ok(Date.now() - started < 3000, "hostile HTML stays quick");
});

// TC-COM-007 (AC-COM-016): the Gmail adapter against the port's contract and a fake of Gmail's API.
test("TC-COM-007 AC-COM-016 Gmail adapter", async (t) => {
  configure();
  const provider = fakeGmail();
  const gmail = new Gmail(registered, null, provider.http);
  const { authorizer, verifier, parser, subscriptions } = gmail.provider;

  await mailboxContract(t, { adapter: { inbound: gmail, outbound: gmail }, provider });

  await t.test("sign-in asks for offline access with PKCE; a permission left out is refused", async () => {
    const url = await authorizer.authorizationUrl({ state: "s", codeChallenge: "c", redirectUri: "https://crm.example.test/cb", scopes: [READ, SEND] });
    assert.equal(`${url.origin}${url.pathname}`, "https://accounts.google.com/o/oauth2/v2/auth");
    const asked = Object.fromEntries(url.searchParams);
    assert.deepEqual([asked.access_type, asked.prompt, asked.code_challenge, asked.code_challenge_method, asked.scope], ["offline", "consent", "c", "S256", `${READ} ${SEND}`]);
    const granted = await authorizer.exchange({ code: "good", codeVerifier: "v", redirectUri: "https://crm.example.test/cb" });
    assert.deepEqual([granted.accessToken, granted.refreshToken, granted.scopes], ["token", "refresh", [READ, SEND]]);
    assert.ok(granted.expiresAt.getTime() > Date.now() + 3_000_000);
    assert.deepEqual(await authorizer.account(granted), { id: "sales@lanternbay.test", name: "sales@lanternbay.test", address: "sales@lanternbay.test" });
    await assert.rejects(authorizer.exchange({ code: "unticked", redirectUri: "x" }), GrantRefused);
    await assert.rejects(authorizer.exchange({ code: "expired", redirectUri: "x" }), GrantRefused);
    await assert.rejects(authorizer.refresh("revoked"), GrantRefused);
    provider.http.fail.push({ when: /\/token/, status: 500 });
    await assert.rejects(authorizer.refresh("refresh"), ProviderUnavailable);
    await authorizer.revoke({ accessToken: "token", refreshToken: "refresh" });
    assert.equal(provider.http.requests.at(-1).body, "token=refresh");
  });

  await t.test("a rate reason in a 403 slows down; any other 403 means the access is gone", async () => {
    const answer = (reason) => ({ error: { code: 403, errors: [{ reason }] } });
    const read = () => gmail.changes("token", provider.mailbox, null, new Date());
    provider.http.fail.push({ when: /\/profile/, status: 403, json: answer("userRateLimitExceeded") });
    await assert.rejects(read(), { name: "Error", constructor: (await import("../dist/integrations/public.js")).ProviderThrottled });
    provider.http.fail.push({ when: /\/profile/, status: 403, json: answer("domainPolicy") });
    await assert.rejects(read(), GrantRefused);
  });

  await t.test("a message deleted meanwhile is skipped, and a huge one is kept without its text", async () => {
    const { cursor } = await gmail.changes("token", provider.mailbox, provider.cursor, new Date());
    const gone = provider.add({ subject: "Gone" });
    const huge = provider.add({ subject: "Huge" });
    provider.http.fail.push({ when: new RegExp(`/messages/${gone}`), status: 404 }, { when: new RegExp(`/messages/${huge}`), code: "RESPONSE_TOO_LARGE" });
    const { messages } = await gmail.changes("token", provider.mailbox, cursor, new Date());
    assert.deepEqual(messages.map((message) => [message.externalId, message.subject, message.text]), [[huge, "Huge", ""]]);
  });

  await t.test("push: only Google's signature for this service account and audience counts", async () => {
    const verify = (authorization) => verifier.verify(Buffer.from("{}"), { authorization }, [Buffer.from(PUSHER)]);
    assert.equal(await verify(provider.push()), true);
    const thief = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    const now = Math.floor(Date.now() / 1000);
    for (const [token, why] of [
      [undefined, "no token"],
      ["Bearer x.y.z", "not a token"],
      [provider.push({}, { key: thief }), "another key"],
      [provider.push({}, { kid: "unknown" }), "an unknown key"],
      [provider.push({}, { alg: "none" }), "no algorithm"],
      [provider.push({ aud: "https://other.test" }), "another audience"],
      [provider.push({ email: "other@folio.iam.gserviceaccount.com" }), "another service account"],
      [provider.push({ email_verified: false }), "an unverified email"],
      [provider.push({ iss: "https://evil.test" }), "another issuer"],
      [provider.push({ exp: now - 120 }), "expired"],
      [provider.push({ exp: undefined }), "no expiry"],
    ]) {
      assert.equal(await verify(token), false, why);
    }
    const asked = provider.http.requests.filter(({ url }) => url.pathname === "/oauth2/v3/certs").length;
    assert.equal(asked, 1, "unknown keys do not ask Google each time");
    delete process.env.GMAIL_PUSH_AUDIENCE;
    assert.equal(await verify(provider.push()), false, "push that is not set up answers nobody");
    configure();
    const push = (data) => Buffer.from(JSON.stringify({ message: { messageId: "p1", data: Buffer.from(JSON.stringify(data)).toString("base64") } }));
    const [notice] = parser.notices(push({ emailAddress: "Sales@LanternBay.test", historyId: "9" }));
    assert.deepEqual([notice.kind, notice.externalAccountId, notice.externalObjectId, "payload" in notice], ["mailbox-changed", "sales@lanternbay.test", "p1", false]);
    for (const bad of [push({}), Buffer.from("nope"), Buffer.from("{}")]) assert.deepEqual(parser.notices(bad), []);
  });

  await t.test("push notices are asked for and stopped only when a topic is set", async () => {
    await subscriptions.subscribe("token", "sales@lanternbay.test");
    assert.deepEqual(JSON.parse(provider.http.requests.at(-1).body), { topicName: "projects/folio/topics/gmail" });
    await subscriptions.unsubscribe("token", "sales@lanternbay.test");
    const count = provider.http.requests.length;
    delete process.env.GMAIL_PUBSUB_TOPIC;
    await subscriptions.subscribe("token", "x");
    await subscriptions.unsubscribe("token", "x");
    assert.equal(provider.http.requests.length, count);
    configure();
  });
});

test("Gmail in the app: connect, first sync, push, reply", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_gmail_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  configure();
  cleanup.push(() => {
    for (const name of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GMAIL_PUBSUB_TOPIC", "GMAIL_PUSH_SERVICE_ACCOUNT", "GMAIL_PUSH_AUDIENCE"]) delete process.env[name];
  });
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const provider = fakeGmail();
  app.get(Gmail).http = provider.http;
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
  assert.deepEqual(await send("GET", "/channel-accounts/providers"), [{ code: "gmail", name: "Gmail" }]);
  const started = await send("POST", "/channel-accounts/connect", { provider: "gmail", kind: "PERSONAL" });
  const state = new URL(started.authorizationUrl).searchParams.get("state");
  await fetch(`${base}/api/v1/oauth/gmail/callback?${new URLSearchParams({ state, code: "good" })}`, { redirect: "manual", headers: { Cookie: rae.cookie } });
  const [account] = await send("GET", "/channel-accounts");
  assert.equal(account.address, "sales@lanternbay.test");
  await send("POST", "/contacts", { firstName: "Mei", lastName: "Tanaka", email: "mei@harborline.test" }, 201);
  provider.add({ from: { address: "mei@harborline.test", name: "Mei" }, subject: "Liner sizes", thread: "t-1", messageId: "<ask@harborline.test>" });
  provider.add({ from: { address: "doctor@private.test" }, subject: "Your results" });
  const sync = app.get(MailboxSync);
  await sync.sync({ workspaceId: ws.id, accountId: account.id });
  assert.ok(provider.http.requests.some(({ url }) => url.pathname.endsWith("/watch")), "the first sync asks for push notices");
  const consumer = app.get(EventConsumer);
  const drain = async (type, handler) => {
    const { rows } = await admin.query("select id, workspace_id from outbox_events o where type = $1 and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2)", [type, handler]);
    for (const row of rows) await consumer.consume({ eventId: row.id, handler, workspaceId: row.workspace_id });
    return rows.length;
  };
  await drain("platform.inbound-received", "platform.inbound-process");
  const { data: list } = (await call("GET", `${W}/conversations`, { path: `/api/v1/workspaces/${ws.id}/conversations`, as: rae })).body;
  assert.deepEqual(list.map((item) => item.subject), ["Liner sizes"], "private mail is not kept");
  assert.equal((await admin.query("select count(*)::int as n from inbound_deliveries where convert_from(payload, 'UTF8') like '%results%'").catch(() => ({ rows: [{ n: 0 }] }))).rows[0].n, 0);

  // A push: refused when forged, stored and routed to this mailbox when Google signed it.
  const body = JSON.stringify({ message: { messageId: "p-1", data: Buffer.from(JSON.stringify({ emailAddress: "sales@lanternbay.test", historyId: "1" })).toString("base64") } });
  const push = (authorization) => fetch(`${base}/hooks/p/gmail`, { method: "POST", headers: { "Content-Type": "application/json", ...(authorization ? { Authorization: authorization } : {}) }, body });
  assert.equal((await push()).status, 404);
  assert.equal((await push(provider.push({ aud: "https://other.test" }))).status, 404);
  const accepted = await push(provider.push());
  assert.ok([200, 201, 202, 204].includes(accepted.status), `Pub/Sub counts ${accepted.status} as received`);
  const requested = [];
  sync.request = async (_workspace, accountId) => void requested.push(accountId);
  await drain("platform.inbound-received", "platform.inbound-process");
  await drain("integrations.delivery-received", "communication.mailbox-notice");
  assert.deepEqual(requested, [account.id]);

  const { message } = await send("POST", "/conversations/{conversationId}/messages", { fromAccountId: account.id, to: ["mei@harborline.test"], body: "40 cm" }, 202, { conversationId: list[0].id }, { "Idempotency-Key": randomUUID() });
  await app.get(Sending).send({ workspaceId: ws.id, messageId: message.id });
  const [sent] = provider.sent();
  assert.deepEqual([sent.threadId, sent.inReplyTo, sent.subject, sent.messageId], ["t-1", "<ask@harborline.test>", "Re: Liner sizes", `<${message.id}@lanternbay.test>`]);
  assert.equal((await admin.query("select status from messages where id = $1", [message.id])).rows[0].status, "SENT");
});
