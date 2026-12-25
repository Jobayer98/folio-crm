import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { SendRefused } from "../dist/communication/adapters.js";
import { Sending, recordDelivery } from "../dist/communication/sending.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { GrantRefused, ProviderUnavailable } from "../dist/integrations/public.js";
import { Database, EventConsumer, Jobs } from "../dist/platform/public.js";
import { FAKEMAIL_SECRET, fakeMailbox } from "./fake-mailbox.mjs";
import { client, reactivate, startStack, suspend } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  connect: `${W}/channel-accounts/connect`,
  accounts: `${W}/channel-accounts`,
  sending: `${W}/channel-accounts/sending`,
  pause: `${W}/channel-accounts/{accountId}/pause`,
  resume: `${W}/channel-accounts/{accountId}/resume`,
  inboxes: `${W}/inboxes`,
  members: `${W}/inboxes/{inboxId}/members`,
  channels: `${W}/inboxes/{inboxId}/channels`,
  list: `${W}/conversations`,
  one: `${W}/conversations/{conversationId}`,
  reply: `${W}/conversations/{conversationId}/messages`,
  notes: `${W}/conversations/{conversationId}/notes`,
  retry: `${W}/messages/{messageId}/retry`,
  templates: `${W}/message-templates`,
  template: `${W}/message-templates/{templateId}`,
  render: `${W}/message-templates/{templateId}/render`,
  contacts: `${W}/contacts`,
  companies: `${W}/companies`,
  leads: `${W}/leads`,
};

// TC-COM-005 (AC-COM-011, 013, 015) and TC-COM-006 template part (AC-COM-014): who may send from where, one send per
// key, failures and retry, the sent copy, status that only moves forward, and templates with their merge fields.
test("TC-COM-005, TC-COM-006 sending and templates", async (t) => {
  const { admin, user, workspace, count, cleanup } = await startStack(t, "folio_communication_sending_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.FAKEMAIL_APP_ID = "fake-app";
  process.env.FAKEMAIL_WEBHOOK_SECRET = FAKEMAIL_SECRET;
  const fake = fakeMailbox();
  const app = await createApp(fake.TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const call = await client(base);
  const sender = app.get(Sending);
  const sync = app.get(MailboxSync);
  const consumer = app.get(EventConsumer);

  const owner = await user("Olga Owner");
  const rae = await user("Rae Rep");
  const tom = await user("Tom Rep");
  const max = await user("Max Manager");
  const outsider = await user("Otis Out");
  const ws = await workspace("Lantern Bay", [
    { user: owner, role: "OWNER" },
    { user: rae, role: "REP" },
    { user: tom, role: "REP" },
    { user: max, role: "MANAGER" },
  ]);
  await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [, raeId] = ws.memberships;
  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const drain = async () => {
    const { rows } = await admin.query("select id, workspace_id from outbox_events o where type = 'platform.inbound-received' and not exists (select 1 from processed_events p where p.event_id = o.id)");
    for (const row of rows) await consumer.consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
  };
  const receive = async (account, ...mails) => {
    fake.box(account.address).push(...mails);
    await sync.sync({ workspaceId: ws.id, accountId: account.id });
    await drain();
  };
  const connect = async (as, kind, code) => {
    const started = ok(await call("POST", T.connect, { path: path(T.connect), as, body: { provider: "fakemail", kind } }));
    const state = new URL(started.authorizationUrl).searchParams.get("state");
    await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams({ state, code })}`, { redirect: "manual", headers: { Cookie: as.cookie } });
    return ok(await call("GET", T.accounts, { path: path(T.accounts), as })).find((entry) => entry.address === `${code}@lanternbay.test`);
  };
  const post = (as, template, values, body, key = randomUUID()) =>
    call("POST", template, { path: path(template, values), as, ...(body ? { body } : {}), ...(key ? { headers: { "Idempotency-Key": key } } : {}) });
  const row = async (id) => (await admin.query("select status, failure_code, external_message_id, rfc_message_id from messages where id = $1", [id])).rows[0];
  const send = (messageId) => sender.send({ workspaceId: ws.id, messageId });
  const { calls } = fake.outbound;

  const shared = await connect(owner, "SHARED", "sales");
  const other = await connect(owner, "SHARED", "billing");
  const personal = await connect(rae, "PERSONAL", "rae");
  const inbox = ok(await call("POST", T.inboxes, { path: path(T.inboxes), as: owner, body: { name: "Sales" } }), 201);
  const fed = ok(await call("PUT", T.channels, { path: path(T.channels, { inboxId: inbox.id }), as: owner, body: { expectedVersion: inbox.version, channelAccountIds: [shared.id] } }));
  ok(await call("PUT", T.members, { path: path(T.members, { inboxId: inbox.id }), as: owner, body: { expectedVersion: fed.version, membershipIds: [raeId] } }));
  const company = ok(await call("POST", T.companies, { path: path(T.companies), as: rae, body: { name: "Harborline Freight" } }), 201);
  const mei = ok(await call("POST", T.contacts, { path: path(T.contacts), as: rae, body: { firstName: "Mei", lastName: "Tanaka", email: "mei@harborline.test", companyId: company.id } }), 201);
  const asked = fake.mail({ from: { address: "mei@harborline.test", name: "Mei Tanaka" }, to: [{ address: shared.address }], subject: "Liner sizes", threadId: "t-1" });
  await receive(shared, asked);
  const conversationId = (await admin.query("select conversation_id as id from messages where external_message_id = $1", [asked.externalId])).rows[0].id;
  const body = { fromAccountId: shared.id, to: ["mei@harborline.test"], body: "Yes, 40 cm and 60 cm." };

  await t.test("AC-COM-011: only an own mailbox, or a shared one of the sender's inbox, sends", async () => {
    const addresses = async (as) => ok(await call("GET", T.sending, { path: path(T.sending), as })).map((entry) => entry.address);
    assert.deepEqual(await addresses(rae), [personal.address, shared.address]);
    assert.deepEqual(await addresses(owner), [], "managing inboxes is not belonging to one");
    for (const [as, fromAccountId, why] of [[rae, other.id, "a shared mailbox of no inbox of hers"], [owner, personal.id, "another member's mailbox"], [owner, shared.id, "an inbox the Owner is not in"], [rae, randomUUID(), "no mailbox at all"]]) {
      const refused = await post(as, T.reply, { conversationId }, { ...body, fromAccountId });
      assert.equal(refused.status, 403, why);
    }
    assert.equal((await post(tom, T.reply, { conversationId }, body)).status, 404, "outside the conversation's scope");
    assert.equal((await post(outsider, T.reply, { conversationId }, body)).status, 404);
    assert.equal(await count("select count(*) from messages where status is not null"), 0, "nothing was queued");
    const paused = ok(await call("POST", T.pause, { path: path(T.pause, { accountId: shared.id }), as: owner, body: { expectedVersion: shared.version } }));
    const inactive = await post(rae, T.reply, { conversationId }, body);
    assert.deepEqual([inactive.status, inactive.body.error.code], [409, "ACCOUNT_INACTIVE"]);
    ok(await call("POST", T.resume, { path: path(T.resume, { accountId: shared.id }), as: owner, body: { expectedVersion: paused.version } }));
  });

  await t.test("the request is checked: recipients, text, subject and key", async () => {
    const many = Array.from({ length: 51 }, (_, i) => `p${i}@x.test`);
    for (const [change, why] of [
      [{ to: [] }, "no recipient"],
      [{ to: ["not-an-address"] }, "a bad address"],
      [{ to: ["a@x.test\r\nBcc: b@x.test"] }, "a header in an address"],
      [{ to: many }, "51 people"],
      [{ to: many.slice(0, 30), cc: many.slice(30) }, "51 people over both"],
      [{ to: ["a@x.test"], cc: ["A@x.test"] }, "one person twice"],
      [{ body: "   " }, "no text"],
      [{ body: "x".repeat(50_001) }, "too long"],
      [{ body: "bell\u0007" }, "a control character"],
      [{ subject: "two\nlines" }, "a line break in the subject"],
      [{ visibility: "INTERNAL" }, "an unknown field"],
    ]) {
      assert.equal((await post(rae, T.reply, { conversationId }, { ...body, ...change })).status, 400, why);
    }
    assert.equal((await post(rae, T.reply, { conversationId }, body, null)).body.error.code, "IDEMPOTENCY_KEY_REQUIRED");
    assert.equal((await post(rae, T.list, {}, body)).status, 400, "a new email needs a subject");
    assert.equal((await post(rae, T.list, {}, { ...body, subject: "Hi", recordType: "CONTACT" })).status, 400, "a record needs its ID");
    assert.equal(await count("select count(*) from messages where status is not null"), 0);
  });

  let sentId;
  await t.test("AC-COM-015: one key sends one email, in its thread, and the copy in Sent is the same message", async () => {
    const key = randomUUID();
    const [first, again] = await Promise.all([post(rae, T.reply, { conversationId }, body, key), post(rae, T.reply, { conversationId }, body, key)]);
    const queued = ok(first, 202);
    assert.equal(ok(again, 202).message.id, queued.message.id);
    assert.equal((await post(rae, T.reply, { conversationId }, { ...body, body: "Something else" }, key)).body.error.code, "IDEMPOTENCY_CONFLICT");
    sentId = queued.message.id;
    assert.deepEqual([queued.message.status, queued.message.subject, queued.message.author.name], ["QUEUED", "Re: Liner sizes", "Rae Rep"]);
    await Promise.all([send(sentId), send(sentId)]);
    assert.equal(calls.length, 1, "two runs of the job send once");
    const [{ mail, token }] = calls;
    assert.equal(token, "access-sales");
    assert.deepEqual([mail.key, mail.retry, mail.threadId, mail.to, mail.text], [sentId, false, "t-1", ["mei@harborline.test"], body.body]);
    const asking = asked.rfcMessageId.replace(/[<>]/g, "");
    assert.deepEqual([mail.inReplyTo, mail.references], [asking, [asking]]);
    assert.equal((await row(sentId)).status, "SENT");
    await send(sentId);
    assert.equal(calls.length, 1, "a sent email is not sent again");
    // The mailbox's Sent folder brings it back, and a customer answers it.
    const { rfc_message_id: rfc, external_message_id: externalId } = await row(sentId);
    await receive(
      shared,
      fake.mail({ externalId, rfcMessageId: `<${rfc}>`, from: { address: shared.address }, to: [{ address: "mei@harborline.test" }], sent: true, threadId: "t-1" }),
      fake.mail({ from: { address: "mei@harborline.test" }, to: [{ address: shared.address }], inReplyTo: `<${rfc}>`, subject: "Re: Liner sizes" }),
    );
    assert.equal(await count("select count(*) from messages where conversation_id = $1", [conversationId]), 3, "asked, answered, thanked");
    const audits = (await admin.query("select changes from audit_logs where action = 'message.sent'")).rows;
    assert.deepEqual(audits.map((entry) => entry.changes), [{ messageId: sentId, recipients: 1 }], "IDs and a count, no address");
  });

  await t.test("a copy that a sync reads before the send is recorded does not stay twice", async () => {
    const queued = ok(await post(rae, T.reply, { conversationId }, { ...body, body: "Early copy" }), 202).message;
    fake.outbound.next = async (mail) => {
      const externalId = `sent-${mail.key}`;
      // One provider keeps Folio's Message-ID, another replaces it.
      await receive(shared, fake.mail({ externalId, rfcMessageId: "<replaced@provider.test>", from: { address: shared.address }, to: [{ address: "mei@harborline.test" }], sent: true, threadId: "t-1" }));
      return { externalId };
    };
    await send(queued.id);
    assert.equal((await row(queued.id)).status, "SENT");
    assert.equal(await count("select count(*) from messages where external_message_id = $1", [`sent-${queued.id}`]), 1);
  });

  await t.test("AC-COM-015: a failure stays on the message with its reason, and Retry sends it once", async () => {
    const failures = [
      [new ProviderUnavailable("down"), "PROVIDER_UNAVAILABLE"],
      [new SendRefused("no"), "REFUSED"],
      [new Error("boom"), "SEND_FAILED"],
    ];
    const queued = ok(await post(rae, T.reply, { conversationId }, { ...body, body: "Try me" }), 202).message;
    assert.equal((await post(rae, T.retry, { messageId: queued.id }, null, null)).body.error.code, "MESSAGE_NOT_FAILED", "it has not failed yet");
    for (const [error, code] of failures) {
      fake.outbound.next = () => Promise.reject(error);
      await send(queued.id);
      assert.deepEqual([(await row(queued.id)).status, (await row(queued.id)).failure_code], ["FAILED", code]);
      const seen = async (as) => ok(await call("GET", T.one, { path: path(T.one, { conversationId }), as })).messages.find((message) => message.id === queued.id);
      assert.deepEqual([(await seen(rae)).failureCode, (await seen(rae)).canRetry, (await seen(owner)).canRetry], [code, true, true]);
      const retried = await Promise.all([1, 2].map(() => post(rae, T.retry, { messageId: queued.id }, null, null)));
      assert.deepEqual(retried.map((res) => res.status).sort(), [202, 409], "two clicks retry once");
    }
    assert.equal((await post(tom, T.retry, { messageId: queued.id }, null, null)).status, 404);
    const before = calls.length;
    await Promise.all([send(queued.id), send(queued.id)]);
    assert.equal(calls.length, before + 1);
    assert.equal(calls.at(-1).mail.retry, true, "the provider is asked first whether an earlier attempt arrived");
    assert.equal(calls.at(-1).mail.key, queued.id);
    const events = (await admin.query("select event, code from message_delivery_events where message_id = $1 order by at", [queued.id])).rows;
    assert.deepEqual(events.map((entry) => entry.code ?? entry.event), ["PROVIDER_UNAVAILABLE", "REFUSED", "SEND_FAILED", "SENT"]);
  });

  await t.test("AC-OPS-039: an email whose job staff cancelled fails with that reason, is not sent, and can be retried", async () => {
    const { id } = ok(await post(rae, T.reply, { conversationId }, body), 202).message;
    const before = calls.length;
    const cancel = () => app.get(Database).run({ workspaceId: ws.id }, (tx) => app.get(Jobs).handlers.get("communication.mail-send").cancel(tx, { workspaceId: ws.id, messageId: id }));
    await cancel();
    assert.deepEqual([(await row(id)).status, (await row(id)).failure_code], ["FAILED", "SEND_CANCELLED"]);
    await send(id);
    assert.equal(calls.length, before, "a job that comes late sends nothing");
    ok(await post(rae, T.retry, { messageId: id }, null, null), 202);
    await send(id);
    assert.equal(calls.length, before + 1);
    await cancel();
    assert.equal((await row(id)).status, "SENT", "what was sent stays sent");
  });

  await t.test("the status only moves forward: a late SENT changes nothing, a bounce fails an undelivered email", async () => {
    const tell = async (id, event) => {
      await recordDelivery(drizzle(admin), ws.id, id, event);
      return (await row(id)).status;
    };
    assert.equal(await tell(sentId, "DELIVERED"), "DELIVERED");
    assert.equal(await tell(sentId, "SENT"), "DELIVERED");
    assert.equal(await tell(sentId, "BOUNCED"), "DELIVERED");
    const queued = ok(await post(rae, T.reply, { conversationId }, { ...body, body: "Bounce me" }), 202).message;
    await send(queued.id);
    assert.equal(await tell(queued.id, "BOUNCED"), "FAILED");
    assert.equal(await tell(queued.id, "DELIVERED"), "FAILED");
    assert.equal((await post(rae, T.retry, { messageId: queued.id }, null, null)).status, 409, "it reached the provider already");
  });

  await t.test("AC-COM-013: the send job refuses an internal note, even one queued directly", async () => {
    const note = ok(await post(rae, T.notes, { conversationId }, { body: "Never leaves Folio" }, null), 201);
    const before = calls.length;
    await send(note.id);
    assert.equal(calls.length, before);
    assert.equal((await row(note.id)).status, null);
    await assert.rejects(admin.query("update messages set status = 'QUEUED' where id = $1", [note.id]), /messages_(status|internal_note)/);
  });

  await t.test("what changed since it was queued counts: a sender who left the inbox, a revoked grant", async () => {
    const queued = ok(await post(rae, T.reply, { conversationId }, { ...body, body: "Too late" }), 202).message;
    await admin.query("delete from inbox_members where membership_id = $1", [raeId]);
    const before = calls.length;
    await send(queued.id);
    assert.deepEqual([(await row(queued.id)).failure_code, calls.length], ["NOT_ALLOWED", before]);
    await admin.query("insert into inbox_members (workspace_id, inbox_id, membership_id) values ($1, $2, $3)", [ws.id, inbox.id, raeId]);
  });

  await t.test("a lost job and an attempt that died are asked for again; a fresh one is left alone", async () => {
    const make = async (text) => ok(await post(rae, T.reply, { conversationId }, { ...body, body: text }), 202).message.id;
    const [lost, died, fresh] = [await make("lost"), await make("died"), await make("fresh")];
    await admin.query("update messages set created_at = now() - interval '2 minutes' where id = $1", [lost]);
    await admin.query("update messages set status = 'SENDING', attempted_at = now() - interval '6 minutes' where id = $1", [died]);
    await admin.query("update messages set status = 'SENDING', attempted_at = now() where id = $1", [fresh]);
    const asked = [];
    const { request } = sender;
    sender.request = async (data) => void asked.push(data.messageId);
    await sender.sweep();
    sender.request = request;
    assert.deepEqual(asked.sort(), [lost, died].sort());
    const before = calls.length;
    await send(fresh);
    assert.equal(calls.length, before, "another worker holds it");
    await send(died);
    assert.equal(calls.at(-1).mail.retry, true);
    assert.equal((await row(died)).status, "SENT");
    await send(lost);
  });

  await t.test("a workspace that waits for its erasure sends nothing until that is called off", async () => {
    const { id } = ok(await post(rae, T.reply, { conversationId }, { ...body, body: "Held" }), 202).message;
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() + interval '30 days' where id = $1", [ws.id]);
    const before = calls.length;
    await send(id);
    assert.equal(calls.length, before);
    assert.equal((await row(id)).status, "QUEUED");
    await admin.query("update workspaces set status = 'ACTIVE', erasure_requested_at = null, erasure_due_at = null where id = $1", [ws.id]);
    await send(id);
    assert.equal((await row(id)).status, "SENT");
  });

  await t.test("AC-OPS-030: a suspended workspace sends nothing; what waited is not sent late, and can be sent again by hand", async () => {
    const write = async (text) => ok(await post(rae, T.reply, { conversationId }, { ...body, body: text }), 202).message.id;
    const waiting = await write("Before the suspension");
    await suspend(admin, ws.id);
    const before = calls.length;
    await send(waiting);
    assert.deepEqual([calls.length, (await row(waiting)).status], [before, "QUEUED"]);
    await reactivate(admin, ws.id);
    await send(waiting);
    await send(waiting);
    assert.deepEqual([calls.length, (await row(waiting)).status, (await row(waiting)).failure_code], [before, "FAILED", "WORKSPACE_SUSPENDED"]);
    ok(await post(rae, T.retry, { messageId: waiting }, undefined, null), 202);
    await send(waiting);
    assert.deepEqual([calls.length, (await row(waiting)).status], [before + 1, "SENT"], "its author decided to send it");
    const fresh = await write("After it");
    await send(fresh);
    assert.equal((await row(fresh)).status, "SENT");
    await admin.query("update workspaces set reactivated_at = null where id = $1", [ws.id]);
  });

  await t.test("a new email starts a conversation with its sender, its record and the people it names", async () => {
    const input = { fromAccountId: personal.id, to: ["someone@new.test", "mei@harborline.test"], subject: "Trade fair", body: "Shall we meet?" };
    assert.equal((await post(rae, T.list, {}, { ...input, recordType: "CONTACT", recordId: randomUUID() })).status, 404);
    const started = ok(await post(rae, T.list, {}, { ...input, recordType: "COMPANY", recordId: company.id }), 202);
    const made = ok(await call("GET", T.one, { path: path(T.one, { conversationId: started.conversationId }), as: rae }));
    assert.deepEqual([made.subject, made.matched, made.assignee.membershipId], ["Trade fair", true, raeId]);
    assert.deepEqual(made.links.map((link) => [link.recordType, link.origin, link.name]).sort(), [["COMPANY", "MANUAL", "Harborline Freight"], ["CONTACT", "AUTO", "Mei Tanaka"]]);
    await send(started.message.id);
    assert.deepEqual([calls.at(-1).token, calls.at(-1).mail.threadId, calls.at(-1).mail.inReplyTo], ["access-rae", undefined, undefined]);
  });

  await t.test("AC-COM-033: a new email from a personal mailbox is linked by itself only to records its sender can see", async () => {
    const hidden = ok(await call("POST", T.contacts, { path: path(T.contacts), as: owner, body: { firstName: "Zoe", lastName: "Hidden", email: "zoe@hidden.test" } }), 201);
    const linked = async (fromAccountId) => {
      const { conversationId } = ok(await post(rae, T.list, {}, { fromAccountId, to: ["zoe@hidden.test", "mei@harborline.test"], subject: "Hello", body: "Hello" }), 202);
      return (await admin.query("select contact_id from conversation_links where conversation_id = $1", [conversationId])).rows.map((entry) => entry.contact_id).sort();
    };
    assert.deepEqual(await linked(personal.id), [mei.id]);
    assert.deepEqual(await linked(shared.id), [mei.id, hidden.id].sort(), "a shared mailbox matches every record");
  });

  await t.test("a refused grant marks the connection for reauthorization", async () => {
    const queued = ok(await post(rae, T.list, {}, { fromAccountId: personal.id, to: ["mei@harborline.test"], subject: "Hi", body: "Hello" }), 202).message;
    fake.outbound.next = () => Promise.reject(new GrantRefused("revoked"));
    await send(queued.id);
    assert.equal((await row(queued.id)).failure_code, "GRANT_REFUSED");
    assert.equal(await count("select count(*) from integration_connections where status = 'NEEDS_REAUTH'"), 1);
  });

  await t.test("AC-COM-014: templates: fields, what is missing, and who may share", async () => {
    const create = (as, input) => call("POST", T.templates, { path: path(T.templates), as, body: input });
    const render = (as, templateId, input) => call("POST", T.render, { path: path(T.render, { templateId }), as, body: input });
    const text = { name: "Samples", subject: "Samples, {{contact.firstName}}", body: "Hi {{ contact.fullName }} at {{company.name}},\n{{lead.firstName}}{{deal.title}}\n{{member.fullName}}, {{workspace.name}}" };
    assert.equal((await create(rae, { ...text, visibility: "SHARED" })).status, 403);
    for (const bad of [{ ...text }, { ...text, visibility: "PERSONAL", name: " " }, { ...text, visibility: "PERSONAL", body: "" }, { ...text, visibility: "PERSONAL", subject: "x".repeat(201) }, { ...text, visibility: "PERSONAL", body: "x".repeat(20_001) }]) {
      assert.equal((await create(rae, bad)).status, 400);
    }
    const own = ok(await create(rae, { ...text, visibility: "PERSONAL" }), 201);
    const filled = ok(await render(rae, own.id, { contactId: mei.id }));
    assert.deepEqual(filled, { subject: "Samples, Mei", body: "Hi Mei Tanaka at Harborline Freight,\n\nRae Rep, Lantern Bay", missing: ["lead.firstName", "deal.title"] });
    assert.ok(ok(await render(rae, own.id, {})).missing.includes("contact.firstName"));
    // A value is text: it adds no line, and a field inside it is not filled.
    await admin.query("update contacts set first_name = 'A{{member.email}}' where id = $1", [mei.id]);
    assert.equal(ok(await render(rae, own.id, { contactId: mei.id })).subject, "Samples, A{{member.email}}");
    assert.equal((await render(max, own.id, {})).status, 404, "another member's own template");
    const shared = ok(await create(max, { ...text, name: "Shared", visibility: "SHARED" }), 201);
    assert.equal((await render(tom, shared.id, { contactId: mei.id })).status, 404, "a contact Tom cannot see");
    const listed = async (as) => ok(await call("GET", T.templates, { path: path(T.templates), as })).map((entry) => [entry.name, entry.canEdit]);
    assert.deepEqual(await listed(rae), [["Samples", true], ["Shared", false]]);
    assert.deepEqual(await listed(max), [["Shared", true]]);
    const change = (as, templateId, input) => call("PATCH", T.template, { path: path(T.template, { templateId }), as, body: input });
    assert.equal((await change(rae, own.id, { expectedVersion: 1, visibility: "SHARED" })).status, 403, "sharing needs the permission");
    assert.equal((await change(rae, shared.id, { expectedVersion: 1, name: "Mine" })).status, 403);
    assert.equal((await change(rae, own.id, { expectedVersion: 1 })).status, 400);
    assert.equal(ok(await change(rae, own.id, { expectedVersion: 1, name: "Renamed" })).version, 2);
    assert.equal((await change(rae, own.id, { expectedVersion: 1, name: "Late" })).status, 409);
    const remove = (as, templateId) => call("DELETE", T.template, { path: path(T.template, { templateId }), as });
    assert.equal((await remove(rae, shared.id)).status, 403);
    assert.equal((await remove(rae, own.id)).status, 204);
    assert.equal((await remove(rae, own.id)).status, 404);
  });
});
