import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { test } from "node:test";
import { Inject, Injectable, Module } from "@nestjs/common";
import { drizzle } from "drizzle-orm/node-postgres";
import { ApiModule, createApp } from "../dist/app.js";
import { ConversationLinks } from "../dist/communication/conversations.js";
import { MailboxAdapters } from "../dist/communication/adapters.js";
import { ledgerId } from "../dist/communication/mail.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { IntegrationsModule } from "../dist/integrations/module.js";
import { GrantRefused, ProviderUnavailable } from "../dist/integrations/ports.js";
import { IntegrationProviders } from "../dist/integrations/registry.js";
import { Database, ErasurePurgers, EventConsumer, Participants } from "../dist/platform/public.js";
import { resolveActor } from "../dist/tenancy/public.js";
import { client, reactivate, startStack, suspend } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  accounts: `${W}/channel-accounts`,
  connect: `${W}/channel-accounts/connect`,
  account: `${W}/channel-accounts/{accountId}`,
  pause: `${W}/channel-accounts/{accountId}/pause`,
  resume: `${W}/channel-accounts/{accountId}/resume`,
  inboxes: `${W}/inboxes`,
  members: `${W}/inboxes/{inboxId}/members`,
  channels: `${W}/inboxes/{inboxId}/channels`,
  links: `${W}/conversations/{conversationId}/links`,
  link: `${W}/conversations/{conversationId}/links/{linkId}`,
  contacts: `${W}/contacts`,
  companies: `${W}/companies`,
  leads: `${W}/leads`,
  conversation: `${W}/conversations/{conversationId}`,
};
const SECRET = "mail-webhook-secret";

// The provider's mailboxes, as the test writes them: address → messages, oldest first. A cursor is the count read.
const mailboxes = new Map();
const failures = [];
const issued = [];
const box = (address) => {
  if (!mailboxes.has(address)) mailboxes.set(address, []);
  return mailboxes.get(address);
};
const adapter = {
  authorizer: {
    pkce: true,
    authorizationUrl: ({ state }) => new URL(`https://auth.mail.test/authorize?state=${state}`),
    async exchange({ code }) {
      issued.push(code);
      return { accessToken: `access-${code}`, refreshToken: `refresh-${code}`, scopes: ["mail.read"] };
    },
    async revoke() {},
    async account() {
      const code = issued.at(-1);
      return { id: code, name: `Mailbox ${code}`, address: `${code}@lanternbay.test` };
    },
  },
  verifier: { verify: (raw, headers, secrets) => secrets.some((secret) => createHmac("sha256", secret).update(raw).digest("hex") === headers["x-mail-signature"]) },
  parser: {
    notices: (raw) =>
      JSON.parse(raw.toString()).changes.map((change) => ({
        kind: "mailbox-changed",
        externalAccountId: change.account,
        externalObjectId: change.id,
        occurredAt: new Date().toISOString(),
        payload: change,
      })),
  },
};
const inbound = {
  calls: [],
  async changes(token, mailbox, cursor, since) {
    inbound.calls.push({ token, address: mailbox.address, cursor, since });
    const failure = failures.shift();
    if (failure === "unavailable") throw new ProviderUnavailable("down");
    if (failure === "refused") throw new GrantRefused("revoked");
    const all = box(mailbox.address);
    const from = cursor === null ? 0 : Number(cursor);
    const page = all.slice(from, from + 2);
    return { messages: page, cursor: String(from + page.length), more: from + page.length < all.length };
  },
};
class TestProviders {
  constructor(providers, participants) {
    this.providers = providers;
    this.participants = participants;
  }
  onModuleInit() {
    this.providers.register(
      {
        code: "fakemail",
        name: "Fakemail",
        category: "MAILBOX",
        authKind: "OAUTH2",
        intake: "PER_APP",
        capabilities: [],
        allowedHosts: ["auth.mail.test"],
        scopes: ["mail.read"],
        appConfig: ["FAKEMAIL_APP_ID"],
        ceilingByCapability: {},
        webhookSecretVar: "FAKEMAIL_WEBHOOK_SECRET",
        verification: { notePath: "apps/api/tests/communication-inbound.test.mjs", verifiedOn: "2026-12-22" },
      },
      adapter,
    );
    this.participants.register(MailboxAdapters, { name: "fakemail", impl: { inbound } });
  }
}
Injectable()(TestProviders);
Inject(IntegrationProviders)(TestProviders, undefined, 0);
Inject(Participants)(TestProviders, undefined, 1);
class TestRoot {}
Module({ imports: [ApiModule, IntegrationsModule], providers: [TestProviders] })(TestRoot);

let sequence = 0;
/** One email as the adapter returns it. */
const mail = (fields) => {
  sequence += 1;
  return {
    externalId: `m-${sequence}`,
    rfcMessageId: `<msg-${sequence}@mail.test>`,
    from: { address: "someone@elsewhere.test" },
    to: [],
    cc: [],
    subject: `Message ${sequence}`,
    sentAt: new Date(Date.UTC(2026, 11, 1, 9, sequence)).toISOString(),
    text: `Body ${sequence}`,
    sent: false,
    ...fields,
  };
};

// TC-COM-002 (AC-COM-003 to 007, 019): resolution, threading, links, the unmatched list and sync state, with a fake
// mailbox adapter and the inbound ledger.
test("TC-COM-002 inbound mail", async (t) => {
  const { admin, user, workspace, count, cleanup } = await startStack(t, "folio_communication_inbound_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.FAKEMAIL_APP_ID = "fake-app";
  process.env.FAKEMAIL_WEBHOOK_SECRET = SECRET;
  const app = await createApp(TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const consumer = app.get(EventConsumer);
  const sync = app.get(MailboxSync);
  // Which accounts were asked to sync; the request still goes to the queue as in production.
  const requested = [];
  const request = sync.request.bind(sync);
  sync.request = (workspaceId, accountId) => {
    requested.push(accountId);
    return request(workspaceId, accountId);
  };

  const owner = await user("Olga Owner");
  const rae = await user("Rae Rep");
  const ravi = await user("Ravi Rep");
  const outsider = await user("Otis Out");
  const ws = await workspace("Lantern Bay", [
    { user: owner, role: "OWNER" },
    { user: rae, role: "REP" },
    { user: ravi, role: "REP" },
  ]);
  const elsewhere = await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [, raeId] = ws.memberships;
  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const actorOf = (who) => app.get(Database).run({ workspaceId: ws.id }, (tx) => resolveActor(tx, { userId: who.id, workspaceId: ws.id }));

  const connect = async (as, kind, code, workspaceId = ws.id) => {
    const started = ok(await call("POST", T.connect, { path: path(T.connect, { workspaceId }), as, body: { provider: "fakemail", kind } }));
    const state = new URL(started.authorizationUrl).searchParams.get("state");
    await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams({ state, code })}`, { redirect: "manual", headers: { Cookie: as.cookie } });
    const listed = ok(await call("GET", T.accounts, { path: path(T.accounts, { workspaceId }), as }));
    return listed.find((entry) => entry.address === `${code}@lanternbay.test`);
  };
  /** Every ledger row waiting for processing, processed as the worker would. */
  const processLedger = async () => {
    const { rows } = await admin.query(
      `select id, workspace_id from outbox_events o where type = 'platform.inbound-received'
         and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = 'platform.inbound-process') order by occurred_at, id`,
    );
    for (const row of rows) await consumer.consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
  };
  const run = async (account) => {
    await sync.sync({ workspaceId: ws.id, accountId: account.id });
    await processLedger();
  };
  const conversationsOf = async (account) => (await admin.query("select * from conversations where channel_account_id = $1 order by created_at, id", [account.id])).rows;
  const messagesOf = async (conversationId) => (await admin.query("select * from messages where conversation_id = $1 order by sent_at", [conversationId])).rows;

  const shared = await connect(owner, "SHARED", "sales");
  const personal = await connect(rae, "PERSONAL", "rae");
  const theirs = await connect(outsider, "PERSONAL", "otis", elsewhere.id);
  assert.deepEqual(requested, [shared.id, personal.id, theirs.id], "connecting a mailbox asks for its first sync");
  const fresh = ok(await call("GET", T.account, { path: path(T.account, { accountId: shared.id }), as: owner }));
  assert.deepEqual(fresh.sync, { lastSuccessAt: null, lastErrorCode: null, lagSeconds: null }, "nothing read yet");
  const jo = ok(await call("POST", T.contacts, { path: path(T.contacts), as: owner, body: { firstName: "Jo", lastName: "Known", email: "Jo@Known.test" } }), 201);
  const lee = ok(await call("POST", T.leads, { path: path(T.leads), as: owner, body: { firstName: "Lee", lastName: "Lead", email: "lee@prospect.test" } }), 201);
  // Rae sees her own records only, and her mailbox matches only those.
  const pat = ok(await call("POST", T.contacts, { path: path(T.contacts), as: rae, body: { firstName: "Pat", lastName: "Rae's", email: "pat@client.test" } }), 201);
  const lia = ok(await call("POST", T.leads, { path: path(T.leads), as: rae, body: { firstName: "Lia", lastName: "Rae's", email: "lia@prospect.test" } }), 201);
  const knownCo = ok(await call("POST", T.companies, { path: path(T.companies), as: owner, body: { name: "Known Co", domain: "known.test" } }), 201);
  const inbox = ok(await call("POST", T.inboxes, { path: path(T.inboxes), as: owner, body: { name: "Sales" } }), 201);
  const fed = ok(await call("PUT", T.channels, { path: path(T.channels, { inboxId: inbox.id }), as: owner, body: { expectedVersion: inbox.version, channelAccountIds: [shared.id] } }));
  ok(await call("PUT", T.members, { path: path(T.members, { inboxId: inbox.id }), as: owner, body: { expectedVersion: fed.version, membershipIds: [raeId] } }));

  let first;
  await t.test("AC-COM-003: a known sender's message is stored once, linked to the contact; again changes nothing", async () => {
    first = mail({ from: { address: "JO@known.test", name: "Jo Known" }, to: [{ address: "sales@lanternbay.test" }], threadId: "t-1" });
    box("sales@lanternbay.test").push(first);
    await run(shared);
    const [conversation, ...more] = await conversationsOf(shared);
    assert.equal(more.length, 0);
    assert.deepEqual([conversation.matched, conversation.status, conversation.inbox_id, conversation.subject], [true, "OPEN", inbox.id, first.subject]);
    const [message] = await messagesOf(conversation.id);
    assert.deepEqual(
      [message.direction, message.visibility, message.from_address, message.from_name, message.body_text, message.body_html, message.rfc_message_id],
      ["INBOUND", "EXTERNAL", "jo@known.test", "Jo Known", first.text, null, first.rfcMessageId.slice(1, -1)],
    );
    const links = (await admin.query("select contact_id, lead_id, company_id, origin from conversation_links where conversation_id = $1", [conversation.id])).rows;
    assert.deepEqual(links, [{ contact_id: jo.id, lead_id: null, company_id: null, origin: "AUTO" }]);
    const people = (await admin.query("select address, role from conversation_participants where conversation_id = $1 order by address", [conversation.id])).rows;
    assert.deepEqual(people, [{ address: "jo@known.test", role: "FROM" }, { address: "sales@lanternbay.test", role: "TO" }]);
    // The whole window read again, as a reconciliation does: the same message is not stored twice.
    await admin.query("update channel_sync_states set next_reconcile_at = now() - interval '1 minute' where channel_account_id = $1", [shared.id]);
    await run(shared);
    assert.equal(await count("select count(*) from messages where channel_account_id = $1", [shared.id]), 1);
    assert.equal(await count("select count(*) from inbound_deliveries where source = 'communication.mail' and target_id = $1", [shared.id]), 1);
    assert.equal(inbound.calls.at(-1).cursor, null, "a reconciliation reads from the start of the window");
    assert.ok(Date.now() - inbound.calls.at(-1).since.getTime() >= 29 * 86_400_000, "the window is 30 days");
  });

  await t.test("a first read longer than one run goes on where it stopped, and ends", async () => {
    const state = async () => (await admin.query("select cursor, next_reconcile_at from channel_sync_states where channel_account_id = $1", [shared.id])).rows[0];
    const all = box("sales@lanternbay.test");
    const kept = [...all];
    // The adapter reads two a page and a run twenty pages: 45 more messages need two runs.
    for (let i = 0; i < 45; i += 1) all.push(mail({ from: { address: "bulk@known.test" }, to: [{ address: "sales@lanternbay.test" }], threadId: "t-bulk" }));
    await admin.query("update channel_sync_states set next_reconcile_at = now() - interval '1 minute' where channel_account_id = $1", [shared.id]);
    await run(shared);
    assert.deepEqual([(await state()).cursor, (await state()).next_reconcile_at], ["40", null], "unfinished");
    await run(shared);
    assert.equal((await state()).cursor, String(all.length));
    assert.ok((await state()).next_reconcile_at > new Date(), "finished: the next one is a day away");
    assert.equal(await count("select count(*) from messages where from_address = 'bulk@known.test'"), 45);
    // Leave the mailbox as the next cases expect it.
    await admin.query("delete from conversations where external_thread_id = 't-bulk'");
    all.splice(0, all.length, ...kept);
    await admin.query("update channel_sync_states set cursor = $2 where channel_account_id = $1", [shared.id, String(kept.length)]);
  });

  await t.test("AC-COM-004: a personal mailbox's private mail leaves nothing but an empty ledger row", async () => {
    const before = await count("select count(*) from conversations where channel_account_id = $1", [personal.id]);
    const privateMail = mail({ from: { address: "friend@private.test" }, to: [{ address: "rae@lanternbay.test" }], text: "Dinner on Friday?" });
    box("rae@lanternbay.test").push(privateMail);
    await run(personal);
    assert.equal(await count("select count(*) from conversations where channel_account_id = $1", [personal.id]), before);
    assert.equal(await count("select count(*) from messages where channel_account_id = $1", [personal.id]), 0);
    assert.equal(await count("select count(*) from conversation_participants where address = 'friend@private.test'"), 0);
    const { rows: [row] } = await admin.query("select status, error_code, payload from inbound_deliveries where source = 'communication.mail' and target_id = $1", [personal.id]);
    assert.deepEqual([row.status, row.error_code, row.payload], ["REJECTED", "DISCARDED_PRIVATE", null]);
    const { rows: written } = await admin.query("select count(*)::int as n from inbound_deliveries where position('Dinner' in convert_from(coalesce(payload, ''), 'UTF8')) > 0");
    assert.equal(written[0].n, 0, "the private body was never written");

    // Mail the owner sent to a known contact is kept, as outbound.
    const sentMail = mail({ from: { address: "rae@lanternbay.test" }, to: [{ address: "pat@client.test" }], sent: true });
    box("rae@lanternbay.test").push(sentMail);
    await run(personal);
    const [conversation] = await conversationsOf(personal);
    assert.deepEqual([conversation.matched, conversation.inbox_id], [true, null]);
    assert.equal((await messagesOf(conversation.id))[0].direction, "OUTBOUND");

    // Matched when read, private when stored (the contact archived in between): refused, and the payload deleted at once.
    const raced = mail({ from: { address: "lia@prospect.test" }, to: [{ address: "rae@lanternbay.test" }], text: "Raced body" });
    box("rae@lanternbay.test").push(raced);
    await sync.sync({ workspaceId: ws.id, accountId: personal.id });
    const { rows: [waiting] } = await admin.query("select id, payload from inbound_deliveries where status = 'RECEIVED' and target_id = $1", [personal.id]);
    assert.ok(waiting.payload.length > 0, "a matched message is written with its body");
    await admin.query("update leads set archived_at = now() where id = $1", [lia.id]);
    await processLedger();
    const { rows: [done] } = await admin.query("select status, error_code, payload from inbound_deliveries where id = $1", [waiting.id]);
    assert.deepEqual([done.status, done.error_code, done.payload], ["REJECTED", "DISCARDED_PRIVATE", null]);
    await admin.query("update leads set archived_at = null where id = $1", [lia.id]);
  });

  await t.test("AC-COM-005: an unknown sender to a shared mailbox lands in the unmatched list; a forged notice stores nothing", async () => {
    box("sales@lanternbay.test").push(mail({ from: { address: "new@stranger.test" }, to: [{ address: "sales@lanternbay.test" }] }));
    await run(shared);
    const unmatched = (await conversationsOf(shared)).filter((row) => !row.matched);
    assert.equal(unmatched.length, 1);
    assert.equal(await count("select count(*) from conversation_links where conversation_id = $1", [unmatched[0].id]), 0);

    const notice = JSON.stringify({ changes: [{ account: "sales", id: "n-1", subject: "Injected", from: "evil@attacker.test" }] });
    const sign = (body) => createHmac("sha256", SECRET).update(body).digest("hex");
    const forged = await fetch(`${base}/hooks/p/fakemail`, { method: "POST", headers: { "Content-Type": "application/json", "X-Mail-Signature": "0".repeat(64) }, body: notice });
    assert.equal(forged.status, 404);
    assert.equal(await count("select count(*) from inbound_deliveries where source = 'hook.fakemail'"), 0);
    const real = await fetch(`${base}/hooks/p/fakemail`, { method: "POST", headers: { "Content-Type": "application/json", "X-Mail-Signature": sign(notice) }, body: notice });
    assert.equal(real.status, 200);
    await processLedger();
    const { rows: [event] } = await admin.query("select id from outbox_events where type = 'integrations.delivery-received' order by occurred_at desc limit 1");
    assert.ok(event, "the notice is handed to the mailbox consumer");
    // Acquisition shares the event and leaves a mailbox notice alone.
    await consumer.consume({ eventId: event.id, handler: "acquisition.lead-capture", workspaceId: ws.id });
    assert.equal((await admin.query("select status from inbound_deliveries where source = 'hook.fakemail'")).rows[0].status, "RECEIVED");
    requested.length = 0;
    await consumer.consume({ eventId: event.id, handler: "communication.mailbox-notice", workspaceId: ws.id });
    assert.equal((await admin.query("select status from inbound_deliveries where source = 'hook.fakemail'")).rows[0].status, "PROCESSED");
    assert.deepEqual(requested, [shared.id], "the notice asks for a sync of the mailbox it names");
    assert.equal(await count("select count(*) from messages where subject = 'Injected' or from_address = 'evil@attacker.test'"), 0, "nothing is taken from a notice");
  });

  await t.test("AC-COM-006: replies join their conversation by headers or thread ID; anything else starts a new one", async () => {
    const [threaded] = await conversationsOf(shared);
    const byReplyTo = mail({ from: { address: "sales@lanternbay.test" }, to: [{ address: "jo@known.test" }], inReplyTo: first.rfcMessageId, sent: true });
    const byReferences = mail({ from: { address: "jo@known.test" }, to: [{ address: "sales@lanternbay.test" }], references: ["<unknown@x>", byReplyTo.rfcMessageId] });
    const byThread = mail({ from: { address: "jo@known.test" }, to: [{ address: "sales@lanternbay.test" }], threadId: "t-1" });
    const unrelated = mail({ from: { address: "jo@known.test" }, to: [{ address: "sales@lanternbay.test" }], threadId: "t-2" });
    box("sales@lanternbay.test").push(byReplyTo, byReferences, byThread, unrelated);
    await admin.query("update conversations set status = 'CLOSED' where id = $1", [threaded.id]);
    await run(shared);
    const messages = await messagesOf(threaded.id);
    assert.deepEqual(messages.map((row) => row.external_message_id), [first.externalId, byReplyTo.externalId, byReferences.externalId, byThread.externalId]);
    assert.equal((await conversationsOf(shared)).find((row) => row.id === threaded.id).status, "OPEN", "new inbound mail reopens it");
    assert.equal(await count("select count(*) from messages where external_message_id = $1", [unrelated.externalId]), 1);
    const newOne = (await admin.query("select conversation_id from messages where external_message_id = $1", [unrelated.externalId])).rows[0].conversation_id;
    assert.notEqual(newOne, threaded.id);
    // The same Message-ID on another account does not join this one's thread.
    const crossed = mail({ from: { address: "pat@client.test" }, to: [{ address: "rae@lanternbay.test" }], inReplyTo: first.rfcMessageId });
    box("rae@lanternbay.test").push(crossed);
    await run(personal);
    assert.equal(await count("select count(*) from messages where external_message_id = $1", [crossed.externalId]), 1);
    const personalOnes = await conversationsOf(personal);
    assert.ok(personalOnes.every((row) => row.id !== threaded.id));
  });

  await t.test("AC-COM-006: a thread stays one conversation when its messages are processed together or backwards", async () => {
    const pending = async () => (await admin.query("select id, workspace_id from outbox_events o where type = 'platform.inbound-received' and not exists (select 1 from processed_events p where p.event_id = o.id) order by occurred_at, id")).rows;
    const handle = (row) => consumer.consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
    const to = [{ address: "sales@lanternbay.test" }];
    const ofThread = async (mails) => (await admin.query("select distinct conversation_id from messages where external_message_id = any($1)", [mails.map((entry) => entry.externalId)])).rows.length;
    const together = Array.from({ length: 6 }, () => mail({ from: { address: "jo@known.test" }, to, threadId: "t-together" }));
    box("sales@lanternbay.test").push(...together);
    await sync.sync({ workspaceId: ws.id, accountId: shared.id });
    await Promise.all((await pending()).map(handle));
    assert.equal(await ofThread(together), 1, "at once");
    const question = mail({ from: { address: "jo@known.test" }, to });
    const answer = mail({ from: { address: "jo@known.test" }, to, inReplyTo: question.rfcMessageId });
    box("sales@lanternbay.test").push(question, answer);
    await sync.sync({ workspaceId: ws.id, accountId: shared.id });
    for (const row of (await pending()).reverse()) await handle(row);
    assert.equal(await ofThread([question, answer]), 1, "the answer first");
  });

  await t.test("AC-COM-007: matched people are linked; a company by domain is only suggested; manual links need sight of both", async () => {
    box("sales@lanternbay.test").push(mail({ from: { address: "jo@known.test" }, to: [{ address: "sales@lanternbay.test" }], cc: [{ address: "lee@prospect.test" }], threadId: "t-3" }));
    await run(shared);
    const conversation = (await admin.query("select c.* from conversations c join messages m on m.conversation_id = c.id where c.external_thread_id = 't-3' limit 1")).rows[0];
    const linked = (await admin.query("select contact_id, lead_id, company_id from conversation_links where conversation_id = $1 order by contact_id nulls last", [conversation.id])).rows;
    assert.deepEqual(linked, [{ contact_id: jo.id, lead_id: null, company_id: null }, { contact_id: null, lead_id: lee.id, company_id: null }]);
    assert.deepEqual(await app.get(ConversationLinks).suggestedCompanies(await actorOf(owner), conversation.id), [knownCo.id]);

    const linksPath = path(T.links, { conversationId: conversation.id });
    const made = ok(await call("POST", T.links, { path: linksPath, as: owner, body: { recordType: "COMPANY", recordId: knownCo.id } }), 201);
    assert.deepEqual([made.recordType, made.recordId, made.origin], ["COMPANY", knownCo.id, "MANUAL"]);
    const again = ok(await call("POST", T.links, { path: linksPath, as: owner, body: { recordType: "COMPANY", recordId: knownCo.id } }));
    assert.equal(again.id, made.id);
    assert.deepEqual(await app.get(ConversationLinks).suggestedCompanies(await actorOf(owner), conversation.id), [], "a linked company is no longer suggested");

    // Rae is in the inbox, so she sees the conversation, but not the Owner's contact: 404 as if it did not exist.
    const hidden = await call("POST", T.links, { path: linksPath, as: rae, body: { recordType: "CONTACT", recordId: jo.id } });
    assert.equal(hidden.status, 404);
    // Ravi is in no inbox and sees no linked record: the conversation itself is 404 to him.
    const raviContact = ok(await call("POST", T.contacts, { path: path(T.contacts), as: ravi, body: { firstName: "Ravi's", lastName: "Contact", email: "rc@x.test" } }), 201);
    assert.equal((await call("POST", T.links, { path: linksPath, as: ravi, body: { recordType: "CONTACT", recordId: raviContact.id } })).status, 404);
    for (const body of [{ recordType: "DEAL", recordId: jo.id }, { recordType: "CONTACT" }, { recordType: "CONTACT", recordId: "x" }, { recordType: "CONTACT", recordId: jo.id, extra: 1 }]) {
      assert.equal((await call("POST", T.links, { path: linksPath, as: owner, body })).status, 400, JSON.stringify(body));
    }

    // Linking an unmatched conversation takes it out of the unmatched list.
    const [stray] = (await conversationsOf(shared)).filter((row) => !row.matched);
    ok(await call("POST", T.links, { path: path(T.links, { conversationId: stray.id }), as: rae, body: { recordType: "LEAD", recordId: (await call("POST", T.leads, { path: path(T.leads), as: rae, body: { firstName: "New", lastName: "Stranger", email: "new@stranger.test" } })).body.data.id } }), 201);
    assert.equal((await admin.query("select matched from conversations where id = $1", [stray.id])).rows[0].matched, true);

    assert.equal((await call("DELETE", T.link, { path: path(T.link, { conversationId: conversation.id, linkId: made.id }), as: owner })).status, 204);
    assert.equal((await call("DELETE", T.link, { path: path(T.link, { conversationId: conversation.id, linkId: made.id }), as: owner })).status, 404);
    const audited = (await admin.query("select action, changes from audit_logs where entity_id = $1 order by occurred_at", [conversation.id])).rows;
    assert.deepEqual(audited.map((row) => row.action), ["conversation.linked", "conversation.unlinked"]);
    assert.deepEqual(audited[0].changes, { recordType: "COMPANY", recordId: knownCo.id });
  });

  const linksOf = async (conversationId) => (await admin.query("select contact_id, lead_id, origin from conversation_links where conversation_id = $1 order by created_at, id", [conversationId])).rows;
  const read = (as, conversationId) => call("GET", T.conversation, { path: path(T.conversation, { conversationId }), as });
  const conversationOf = async (message) => (await admin.query("select conversation_id from messages where external_message_id = $1", [message.externalId])).rows[0]?.conversation_id;
  const create = async (as, template, body) => ok(await call("POST", template, { path: path(template), as, body }), 201);

  await t.test("AC-COM-033: a personal mailbox matches only records its owner can see; anything else stays private", async () => {
    // Jo and Lee are the Owner's; Rae cannot see them. Received and sent mail alike.
    const hidden = [
      mail({ from: { address: "jo@known.test" }, to: [{ address: "rae@lanternbay.test" }], text: "Hidden one" }),
      mail({ from: { address: "rae@lanternbay.test" }, to: [{ address: "lee@prospect.test" }], text: "Hidden two", sent: true }),
    ];
    // Pat is hers: kept and linked to Pat, and not to Jo, who is copied in.
    const seen = mail({ from: { address: "pat@client.test" }, to: [{ address: "rae@lanternbay.test" }], cc: [{ address: "jo@known.test" }] });
    box("rae@lanternbay.test").push(...hidden, seen);
    await run(personal);
    for (const message of hidden) {
      assert.equal(await conversationOf(message), undefined);
      const { rows: [row] } = await admin.query("select status, error_code, payload from inbound_deliveries where external_id = $1", [ledgerId(personal.id, message.externalId)]);
      assert.deepEqual([row.status, row.error_code, row.payload], ["REJECTED", "DISCARDED_PRIVATE", null]);
    }
    const kept = await conversationOf(seen);
    assert.deepEqual(await linksOf(kept), [{ contact_id: pat.id, lead_id: null, origin: "AUTO" }]);
    assert.equal((await read(owner, kept)).status, 200, "the Owner sees every contact, so also Pat's conversations");
    assert.equal((await read(ravi, kept)).status, 404);

    // A mailbox whose owner is no longer active matches nobody.
    const late = mail({ from: { address: "pat@client.test" }, to: [{ address: "rae@lanternbay.test" }] });
    box("rae@lanternbay.test").push(late);
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = $1", [raeId]);
    await run(personal);
    await admin.query("update workspace_memberships set status = 'ACTIVE', deactivated_at = null where id = $1", [raeId]);
    assert.equal(await conversationOf(late), undefined);
  });

  await t.test("AC-COM-034: a record made later does not open an existing conversation; its readers get a suggestion", async () => {
    const letter = (fields = {}) => mail({ from: { address: "pat@client.test" }, to: [{ address: "rae@lanternbay.test" }], cc: [{ address: "john@acme.test" }], threadId: "t-private", ...fields });
    const opening = letter({ text: "Between us" });
    box("rae@lanternbay.test").push(opening);
    await run(personal);
    const thread = await conversationOf(opening);
    // Ravi makes a contact with John's address, and the thread goes on: he still sees nothing of it.
    const john = await create(ravi, T.contacts, { firstName: "John", lastName: "Acme", email: "john@acme.test" });
    const next = letter({ from: { address: "john@acme.test" }, cc: [{ address: "pat@client.test" }] });
    box("rae@lanternbay.test").push(next);
    await run(personal);
    assert.equal(await conversationOf(next), thread, "the reply is kept in its thread");
    assert.deepEqual(await linksOf(thread), [{ contact_id: pat.id, lead_id: null, origin: "AUTO" }]);
    assert.equal((await read(ravi, thread)).status, 404);
    // Rae, who reads it, is told nothing of a contact she cannot see, but the Owner sees both and may link it.
    assert.deepEqual(ok(await read(rae, thread)).suggestedPeople, []);
    assert.deepEqual(ok(await read(owner, thread)).suggestedPeople, [{ recordType: "CONTACT", id: john.id, name: "John Acme" }]);
    // A record of her own is suggested to her; linked by hand, it is suggested no longer.
    const lead = await create(rae, T.leads, { firstName: "John", lastName: "Lead", email: "john@acme.test" });
    assert.deepEqual(ok(await read(rae, thread)).suggestedPeople, [{ recordType: "LEAD", id: lead.id, name: "John Lead" }]);
    const linksPath = path(T.links, { conversationId: thread });
    assert.equal((await call("POST", T.links, { path: linksPath, as: rae, body: { recordType: "CONTACT", recordId: john.id } })).status, 404);
    ok(await call("POST", T.links, { path: linksPath, as: rae, body: { recordType: "LEAD", recordId: lead.id } }), 201);
    assert.deepEqual(ok(await read(rae, thread)).suggestedPeople, []);
    // An archived record is not suggested.
    await admin.query("update contacts set archived_at = now() where id = $1", [john.id]);
    assert.deepEqual(ok(await read(owner, thread)).suggestedPeople, []);
    await admin.query("update contacts set archived_at = null where id = $1", [john.id]);
  });

  await t.test("AC-COM-034: a shared mailbox's conversation is not linked later either, but a new one is; an unlinked record stays unlinked", async () => {
    const letter = (threadId) => mail({ from: { address: "kim@later.test" }, to: [{ address: "sales@lanternbay.test" }], threadId });
    const opening = letter("t-kim-1");
    box("sales@lanternbay.test").push(opening);
    await run(shared);
    const thread = await conversationOf(opening);
    const kim = await create(ravi, T.contacts, { firstName: "Kim", lastName: "Later", email: "kim@later.test" });
    const [again, anew] = [letter("t-kim-1"), letter("t-kim-2")];
    box("sales@lanternbay.test").push(again, anew);
    await run(shared);
    assert.equal(await conversationOf(again), thread);
    assert.deepEqual(await linksOf(thread), []);
    const before = ok(await read(owner, thread));
    assert.deepEqual([before.matched, before.suggestedPeople.map((person) => person.id)], [false, [kim.id]]);
    assert.equal((await read(ravi, thread)).status, 404);
    // A conversation that starts after the contact exists is linked by itself.
    const fresh = await conversationOf(anew);
    assert.deepEqual(await linksOf(fresh), [{ contact_id: kim.id, lead_id: null, origin: "AUTO" }]);
    const opened = ok(await read(ravi, fresh));
    assert.deepEqual(opened.suggestedPeople, []);
    // Unlinked by a member, the next message does not link it again.
    assert.equal((await call("DELETE", T.link, { path: path(T.link, { conversationId: fresh, linkId: opened.links[0].id }), as: owner })).status, 204);
    box("sales@lanternbay.test").push(letter("t-kim-2"));
    await run(shared);
    assert.deepEqual(await linksOf(fresh), []);
    assert.equal((await read(ravi, fresh)).status, 404);
  });

  await t.test("AC-COM-019: an outage shows the error and lag, and sync resumes from its cursor; a revoked grant needs reauthorizing", async () => {
    const before = await count("select count(*) from messages where channel_account_id = $1", [shared.id]);
    const { rows: [state] } = await admin.query("select cursor from channel_sync_states where channel_account_id = $1", [shared.id]);
    failures.push("unavailable");
    box("sales@lanternbay.test").push(mail({ from: { address: "jo@known.test" }, to: [{ address: "sales@lanternbay.test" }] }), mail({ from: { address: "jo@known.test" }, to: [{ address: "sales@lanternbay.test" }] }));
    await run(shared);
    const failing = ok(await call("GET", T.account, { path: path(T.account, { accountId: shared.id }), as: owner }));
    assert.equal(failing.sync.lastErrorCode, "PROVIDER_UNAVAILABLE");
    assert.ok(failing.sync.lagSeconds >= 0);
    assert.equal(failing.connection.lastErrorCode, "SYNC_FAILED");
    assert.equal((await admin.query("select cursor from channel_sync_states where channel_account_id = $1", [shared.id])).rows[0].cursor, state.cursor, "the cursor stays");
    await run(shared);
    assert.equal(inbound.calls.at(-1).cursor !== null, true);
    assert.equal(await count("select count(*) from messages where channel_account_id = $1", [shared.id]), before + 2, "both messages, once each");
    const recovered = ok(await call("GET", T.account, { path: path(T.account, { accountId: shared.id }), as: owner }));
    assert.deepEqual([recovered.sync.lastErrorCode, recovered.sync.lagSeconds], [null, 0]);
    assert.ok(recovered.sync.lastSuccessAt);

    failures.push("refused");
    await run(personal);
    const { rows: [connection] } = await admin.query("select c.status, c.status_reason from integration_connections c join channel_accounts a on a.connection_id = c.id where a.id = $1", [personal.id]);
    assert.deepEqual([connection.status, connection.status_reason], ["NEEDS_REAUTH", "REFRESH_REFUSED"]);
    const mine = ok(await call("GET", T.account, { path: path(T.account, { accountId: personal.id }), as: rae }));
    assert.equal(mine.sync.lastErrorCode, "GRANT_REFUSED");
    // A mailbox needing reauthorization is not read again until it is.
    const calls = inbound.calls.length;
    await run(personal);
    assert.equal(inbound.calls.length, calls);
  });

  await t.test("bounds: long bodies are cut and marked, control characters dropped, unusable messages skipped", async () => {
    const long = mail({ from: { address: "jo@known.test" }, to: [{ address: "sales@lanternbay.test" }], subject: `Hi\u0007 ${"s".repeat(600)}`, text: `${"é".repeat(120_000)}\u0000end` });
    const noSender = mail({ from: { address: "not an address" }, to: [{ address: "sales@lanternbay.test" }] });
    box("sales@lanternbay.test").push(long, noSender);
    await run(shared);
    const { rows: [kept] } = await admin.query("select subject, truncated, octet_length(body_text) as bytes, body_text from messages where external_message_id = $1", [long.externalId]);
    assert.equal(kept.truncated, true);
    assert.ok(kept.bytes <= 196_608);
    assert.ok(!kept.body_text.includes("\u0000") && !kept.body_text.endsWith("\uFFFD"));
    assert.equal(Array.from(kept.subject).length, 500);
    assert.ok(!kept.subject.includes("\u0007"));
    assert.equal(await count("select count(*) from messages where external_message_id = $1", [noSender.externalId]), 0);

    // 500 recipients with long names and a body of escaped characters pass the ledger's 256 KiB as JSON: the text is cut
    // and the names dropped, so the message is still kept and the sync does not stop.
    const crowd = (list) => Array.from({ length: 250 }, (_, i) => ({ address: `${list}${i}@crowd.test`, name: "𝄞".repeat(200) }));
    const huge = mail({ from: { address: "jo@known.test" }, to: crowd("to"), cc: crowd("cc"), text: '"\\'.repeat(90_000) });
    const after = mail({ from: { address: "jo@known.test" }, to: [{ address: "sales@lanternbay.test" }] });
    box("sales@lanternbay.test").push(huge, after);
    await run(shared);
    const { rows: [big] } = await admin.query(
      "select truncated, octet_length(body_text) as bytes, cardinality(to_addresses) as tos, cardinality(cc_addresses) as ccs from messages where external_message_id = $1",
      [huge.externalId],
    );
    assert.deepEqual([big.truncated, big.tos, big.ccs], [true, 250, 250]);
    assert.ok(big.bytes > 0 && big.bytes < 180_000);
    const { rows: [delivery] } = await admin.query("select octet_length(payload) as bytes from inbound_deliveries where external_id = $1", [ledgerId(shared.id, huge.externalId)]);
    assert.ok(delivery.bytes <= 262_144);
    assert.equal(await count("select count(*) from conversation_participants where address like '%@crowd.test' and display_name is not null"), 0);
    assert.equal(await count("select count(*) from messages where external_message_id = $1", [after.externalId]), 1, "the next message is read too");
  });

  await t.test("a paused mailbox is not read; the poll asks for every active one in every workspace", async () => {
    const account = ok(await call("GET", T.account, { path: path(T.account, { accountId: shared.id }), as: owner }));
    const paused = ok(await call("POST", T.pause, { path: path(T.pause, { accountId: shared.id }), as: owner, body: { expectedVersion: account.version } }));
    const calls = inbound.calls.length;
    await run(shared);
    assert.equal(inbound.calls.length, calls);
    requested.length = 0;
    await sync.poll();
    assert.deepEqual(requested.sort(), [personal.id, theirs.id].sort());
    requested.length = 0;
    ok(await call("POST", T.resume, { path: path(T.resume, { accountId: shared.id }), as: owner, body: { expectedVersion: paused.version } }));
    assert.deepEqual(requested, [shared.id], "resuming asks for a sync");
  });

  await t.test("AC-OPS-028: a suspended workspace has no mail read", async () => {
    await suspend(admin, ws.id);
    const calls = inbound.calls.length;
    await run(shared);
    assert.equal(inbound.calls.length, calls);
    await reactivate(admin, ws.id);
    await run(shared);
    assert.ok(inbound.calls.length > calls, "and has again once it is open");
  });

  await t.test("a workspace that waits for its erasure has no mail read", async () => {
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days' where id = $1", [ws.id]);
    const calls = inbound.calls.length;
    await run(shared);
    assert.equal(inbound.calls.length, calls);
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null where id = $1", [ws.id]);
    await run(shared);
    assert.ok(inbound.calls.length > calls, "and has again once that is called off");
  });

  await t.test("tenancy: another workspace sees no conversation and links none", async () => {
    const [conversation] = await conversationsOf(shared);
    const there = await call("POST", T.links, { path: path(T.links, { conversationId: conversation.id }), as: outsider, body: { recordType: "CONTACT", recordId: jo.id } });
    assert.equal(there.status, 404);
  });

  await t.test("erasure removes every conversation, message, link and sync state", async () => {
    const purger = app.get(Participants).find(ErasurePurgers, "communication.workspace");
    const db = drizzle(admin);
    let removed;
    do {
      removed = await db.transaction((tx) => purger.purge(tx, ws.id, 5));
      assert.ok(removed <= 5);
    } while (removed > 0);
    for (const table of ["messages", "conversation_links", "conversation_participants", "conversations", "channel_sync_states", "channel_accounts"]) {
      assert.equal(await count(`select count(*) from ${table} where workspace_id = $1`, [ws.id]), 0, table);
    }
  });
});
