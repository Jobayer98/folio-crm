import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { drizzle } from "drizzle-orm/node-postgres";
import { createApp } from "../dist/app.js";
import { MailboxSync } from "../dist/communication/sync.js";
import { Merges } from "../dist/customers/merges.js";
import { ErasurePurgers, EventConsumer, Participants, Signals } from "../dist/platform/public.js";
import { FAKEMAIL_SECRET, fakeMailbox } from "./fake-mailbox.mjs";
import { client, startStack } from "./stack.mjs";
import { freePort } from "./free-port.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const C = `${W}/conversations/{conversationId}`;
const T = {
  connect: `${W}/channel-accounts/connect`,
  accounts: `${W}/channel-accounts`,
  inboxes: `${W}/inboxes`,
  inbox: `${W}/inboxes/{inboxId}`,
  members: `${W}/inboxes/{inboxId}/members`,
  channels: `${W}/inboxes/{inboxId}/channels`,
  list: `${W}/conversations`,
  counts: `${W}/conversations/counts`,
  one: C,
  messages: `${C}/messages`,
  assign: `${C}/assign`,
  status: `${C}/status`,
  notes: `${C}/notes`,
  createLead: `${C}/create-lead`,
  links: `${C}/links`,
  link: `${C}/links/{linkId}`,
  contacts: `${W}/contacts`,
  leads: `${W}/leads`,
  roles: `${W}/roles`,
  membership: `${W}/memberships/{membershipId}`,
};

// TC-COM-003 (AC-COM-008, 009), TC-COM-004 (AC-COM-010), TC-COM-005 notes part (AC-COM-013) and TC-COM-009 lead part
// (AC-COM-012): the conversation scope in lists, counts, search and reads; assignment, round robin, status, history,
// events and notifications; internal notes; a lead from a conversation.
test("TC-COM-003, TC-COM-004 conversations", async (t) => {
  const { admin, user, workspace, count, cleanup } = await startStack(t, "folio_communication_conversations_test");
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
  const consumer = app.get(EventConsumer);
  const sync = app.get(MailboxSync);
  // Signals published, as Redis would carry them after commit.
  const signals = [];
  const signalHub = app.get(Signals);
  const publish = signalHub.publish.bind(signalHub);
  signalHub.publish = (workspaceId, recipients, signal) => {
    signals.push({ recipients: [...recipients].sort(), ...signal });
    return publish(workspaceId, recipients, signal);
  };

  const owner = await user("Olga Owner");
  const rae = await user("Rae Rep");
  const tom = await user("Tom Rep");
  const ravi = await user("Ravi Rep");
  const cleo = await user("Cleo Custom");
  const gone = await user("Gus Gone");
  const outsider = await user("Otis Out");
  const ws = await workspace("Lantern Bay", [
    { user: owner, role: "OWNER" },
    { user: rae, role: "REP" },
    { user: tom, role: "REP" },
    { user: ravi, role: "REP" },
    { user: cleo, role: "REP" },
    { user: gone, role: "REP" },
  ]);
  await workspace("Elsewhere", [{ user: outsider, role: "OWNER" }]);
  const [ownerId, raeId, tomId, raviId, cleoId, goneId] = ws.memberships;
  const path = (template, values = {}) => Object.entries({ workspaceId: ws.id, ...values }).reduce((p, [k, v]) => p.replace(`{${k}}`, v), template);
  const ok = (res, status = 200) => {
    assert.equal(res.status, status, JSON.stringify(res.body));
    return res.body?.data;
  };
  const get = (as, conversationId) => call("GET", T.one, { path: path(T.one, { conversationId }), as });
  const list = async (as, query = "") => {
    const res = await call("GET", T.list, { path: `${path(T.list)}${query}`, as });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body;
  };
  const ids = async (as, query = "") => (await list(as, query)).data.map((item) => item.id).sort();
  const counts = async (as, query = "") => ok(await call("GET", T.counts, { path: `${path(T.counts)}${query}`, as }));
  const post = (as, template, conversationId, body) => call("POST", template, { path: path(template, { conversationId }), as, body });
  const drain = async () => {
    for (const [type, handler] of [
      ["platform.inbound-received", "platform.inbound-process"],
      ["communication.conversation-assigned", "notifications.conversation-assigned"],
      ["communication.message-received", "notifications.conversation-reply"],
    ]) {
      const { rows } = await admin.query(
        `select id, workspace_id from outbox_events o where type = $1
           and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = $2) order by occurred_at, id`,
        [type, handler],
      );
      for (const row of rows) await consumer.consume({ eventId: row.id, handler, workspaceId: row.workspace_id });
    }
  };
  const connect = async (as, kind, code) => {
    const started = ok(await call("POST", T.connect, { path: path(T.connect), as, body: { provider: "fakemail", kind } }));
    const state = new URL(started.authorizationUrl).searchParams.get("state");
    await fetch(`${base}/api/v1/oauth/fakemail/callback?${new URLSearchParams({ state, code })}`, { redirect: "manual", headers: { Cookie: as.cookie } });
    return ok(await call("GET", T.accounts, { path: path(T.accounts), as })).find((entry) => entry.address === `${code}@lanternbay.test`);
  };
  /** Puts messages in a mailbox and runs what the worker would: the sync, the ledger and the notifications. */
  const receive = async (account, ...messages) => {
    fake.box(account.address).push(...messages);
    await sync.sync({ workspaceId: ws.id, accountId: account.id });
    await drain();
  };
  const conversationOf = async (message) =>
    (await admin.query("select conversation_id from messages where external_message_id = $1", [message.externalId])).rows[0]?.conversation_id;

  const shared = await connect(owner, "SHARED", "sales");
  const personal = await connect(rae, "PERSONAL", "rae");
  const inbox = ok(await call("POST", T.inboxes, { path: path(T.inboxes), as: owner, body: { name: "Sales", assignmentStrategy: "ROUND_ROBIN" } }), 201);
  const fed = ok(await call("PUT", T.channels, { path: path(T.channels, { inboxId: inbox.id }), as: owner, body: { expectedVersion: inbox.version, channelAccountIds: [shared.id] } }));
  ok(await call("PUT", T.members, { path: path(T.members, { inboxId: inbox.id }), as: owner, body: { expectedVersion: fed.version, membershipIds: [raeId, tomId, goneId] } }));
  // Gus leaves: still listed in the inbox, never assigned.
  const goneRow = (await admin.query("select version from workspace_memberships where id = $1", [goneId])).rows[0];
  ok(await call("PATCH", T.membership, { path: path(T.membership, { membershipId: goneId }), as: owner, body: { expectedVersion: goneRow.version, status: "DEACTIVATED" } }));
  const ravisContact = ok(await call("POST", T.contacts, { path: path(T.contacts), as: ravi, body: { firstName: "Rita", lastName: "Ravi's", email: "rita@client.test" } }), 201);
  const ownersLead = ok(await call("POST", T.leads, { path: path(T.leads), as: owner, body: { firstName: "Lou", lastName: "Owner's", email: "lou@prospect.test" } }), 201);
  const ravisLead = ok(await call("POST", T.leads, { path: path(T.leads), as: ravi, body: { firstName: "Lee", lastName: "Ravi's", email: "lee@prospect.test" } }), 201);
  const order = [raeId, tomId].sort();

  const stranger = fake.mail({ from: { address: "new@stranger.test", name: "Nina New" }, to: [{ address: shared.address }], subject: "Wholesale prices?", text: "Hello, could you send your wholesale price list?" });
  const second = fake.mail({ from: { address: "other@stranger.test" }, to: [{ address: shared.address }], subject: "Delivery times" });
  let first;
  let next;

  await t.test("AC-COM-010: round robin gives conversations arriving together to different members, in order", async () => {
    fake.box(shared.address).push(stranger, second);
    await sync.sync({ workspaceId: ws.id, accountId: shared.id });
    const { rows } = await admin.query(
      "select o.id, o.workspace_id from outbox_events o where o.type = 'platform.inbound-received' and not exists (select 1 from processed_events p where p.event_id = o.id)",
    );
    assert.equal(rows.length, 2);
    // Both deliveries processed at once: the inbox row lock puts them in turn.
    await Promise.all(rows.map((row) => consumer.consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id })));
    await drain();
    first = await conversationOf(stranger);
    next = await conversationOf(second);
    const assignees = (await admin.query("select assignee_membership_id as a from conversations where id = any($1) order by last_message_at", [[first, next]])).rows.map((row) => row.a);
    assert.deepEqual([...assignees].sort(), order, "one each, never the deactivated member");
    const third = fake.mail({ from: { address: "third@stranger.test" }, to: [{ address: shared.address }] });
    await receive(shared, third);
    const cursorMember = (await admin.query("select round_robin_cursor from inboxes where id = $1", [inbox.id])).rows[0].round_robin_cursor;
    const thirdAssignee = (await admin.query("select assignee_membership_id as a from conversations where id = $1", [await conversationOf(third)])).rows[0].a;
    assert.equal(thirdAssignee, cursorMember);
    assert.equal(thirdAssignee, order[0], "the turn comes back to the first");
    const history = (await admin.query("select actor_kind, actor_id, from_membership_id from conversation_assignments where conversation_id = $1", [first])).rows;
    assert.deepEqual(history.map((row) => [row.actor_kind, row.actor_id, row.from_membership_id]), [["SYSTEM", null, null]]);
    // Each assignee is told once; the first message of a new conversation is no separate "reply" notification.
    assert.equal(await count("select count(*) from notifications where kind = 'CONVERSATION_ASSIGNED' and subject_id = $1", [first]), 1);
    assert.equal(await count("select count(*) from notifications where kind = 'CONVERSATION_REPLY'"), 0);
    assert.ok(signals.some((signal) => signal.topic === "conversation" && signal.ids.includes(first) && signal.recipients.includes(raeId) && signal.recipients.includes(tomId)));
  });

  await t.test("AC-COM-008: someone outside the inbox, seeing no linked record, finds the conversation nowhere", async () => {
    assert.ok((await ids(rae)).includes(first));
    assert.ok((await ids(owner)).includes(first), "Owners see every shared mailbox's conversations");
    assert.deepEqual(await ids(ravi), []);
    assert.deepEqual(await counts(ravi), { mine: 0, unassigned: 0, unmatched: 0, open: 0 });
    assert.deepEqual(await ids(ravi, "?q=Wholesale"), []);
    assert.deepEqual(await ids(rae, "?q=wholesale"), [first], "search matches the subject");
    assert.deepEqual(await ids(rae, "?q=NINA"), [first], "and the participants' names");
    assert.deepEqual(await ids(rae, "?q=100%25"), [], "LIKE wildcards are searched for literally");
    for (const [method, template, body] of [
      ["GET", T.one],
      ["GET", `${T.messages}?before=x`],
      ["POST", T.notes, { body: "Hidden?" }],
      ["POST", T.assign, { expectedVersion: 1, assigneeMembershipId: null }],
      ["POST", T.status, { expectedVersion: 1, status: "CLOSED" }],
      ["POST", T.links, { recordType: "CONTACT", recordId: ravisContact.id }],
    ]) {
      const [route, query = ""] = template.split("?");
      const res = await call(method, route, { path: `${path(route, { conversationId: first })}${query ? `?${query}` : ""}`, as: ravi, ...(body ? { body } : {}) });
      assert.equal(res.status, method === "GET" && query ? 400 : 404, `${method} ${template}: ${JSON.stringify(res.body)}`);
    }
    assert.equal((await get(outsider, first)).status, 404, "another workspace");
    // Linked to Ravi's own contact, it becomes visible to him through the link: read and note, but not work it.
    ok(await post(owner, T.links, first, { recordType: "CONTACT", recordId: ravisContact.id }), 201);
    assert.deepEqual(await ids(ravi), [first]);
    const seen = ok(await get(ravi, first));
    assert.equal(seen.canWork, false);
    assert.deepEqual(seen.assignees, []);
    ok(await post(ravi, T.notes, first, { body: "I know this customer." }), 201);
    assert.equal((await post(ravi, T.status, first, { expectedVersion: seen.version, status: "CLOSED" })).status, 403);
    assert.equal((await post(ravi, T.assign, first, { expectedVersion: seen.version, assigneeMembershipId: raviId })).status, 403);
    assert.deepEqual(await ids(ravi, `?recordType=CONTACT&recordId=${ravisContact.id}`), [first]);
    assert.equal((await call("GET", T.list, { path: `${path(T.list)}?recordType=LEAD&recordId=${ownersLead.id}`, as: ravi })).status, 404, "a record he cannot see");
  });

  await t.test("AC-COM-009: a personal mailbox's conversation is its owner's, and others see it only through links", async () => {
    const fromLead = fake.mail({ from: { address: "lee@prospect.test" }, to: [{ address: personal.address }], subject: "About the quote" });
    const fromOwnersLead = fake.mail({ from: { address: "lou@prospect.test" }, to: [{ address: personal.address }], subject: "Lou's question" });
    // Both leads are Rae's when the mail arrives, since a personal mailbox matches only what its owner can see. Then
    // they go to Ravi and the Owner, and the links stay.
    const giveTo = (leadId, membershipId) => admin.query("update leads set owner_membership_id = $2 where id = $1", [leadId, membershipId]);
    for (const lead of [ravisLead, ownersLead]) await giveTo(lead.id, raeId);
    await receive(personal, fromLead, fromOwnersLead);
    await giveTo(ravisLead.id, raviId);
    await giveTo(ownersLead.id, ownerId);
    const viaRavi = await conversationOf(fromLead);
    const viaOwner = await conversationOf(fromOwnersLead);
    assert.ok((await ids(rae)).includes(viaRavi) && (await ids(rae)).includes(viaOwner), "the mailbox's owner sees both");
    assert.ok((await ids(ravi)).includes(viaRavi), "Ravi sees the one linked to his lead");
    assert.deepEqual(await ids(ravi, `?recordType=LEAD&recordId=${ravisLead.id}`), [viaRavi], "and finds it from the lead");
    assert.ok(!(await ids(ravi)).includes(viaOwner));
    assert.equal((await get(tom, viaRavi)).status, 404, "Tom sees neither lead");
    assert.ok((await ids(owner)).includes(viaOwner), "the Owner sees it through the lead, not through the mailbox");
    const detail = ok(await get(rae, viaOwner));
    assert.equal(detail.canWork, true);
    assert.deepEqual(detail.assignees.map((entry) => entry.membershipId), [raeId], "only its owner may be assigned");
    const [link] = detail.links;
    assert.equal(link.name, null, "Rae cannot see the Owner's lead: the link is unnamed");
    assert.equal((await call("DELETE", T.link, { path: path(T.link, { conversationId: viaOwner, linkId: link.id }), as: rae })).status, 204);
    assert.equal((await get(owner, viaOwner)).status, 404, "an Owner without a link does not see a member's personal mail");
    assert.ok(!(await ids(owner)).includes(viaOwner));
    assert.equal((await get(rae, viaOwner)).status, 200);
  });

  await t.test("AC-COM-022: a contact merge moves its conversations to the survivor, once each, and undo puts them back", async () => {
    const contact = async (firstName, email) => ok(await call("POST", T.contacts, { path: path(T.contacts), as: ravi, body: { firstName, lastName: "Merge", email } }), 201);
    const [survivor, loser] = [await contact("Sue", "sue@merge.test"), await contact("Lou", "lou@merge.test")];
    const letter = (address, cc = []) => fake.mail({ from: { address }, to: [{ address: shared.address }], cc: cc.map((entry) => ({ address: entry })) });
    const [only, both] = [letter("lou@merge.test"), letter("sue@merge.test", ["lou@merge.test"])];
    await receive(shared, only, both);
    const [onlyId, bothId] = [await conversationOf(only), await conversationOf(both)];
    const linked = async () => (await admin.query("select conversation_id as c, contact_id as k, origin from conversation_links where contact_id = any($1) order by 1, 2", [[survivor.id, loser.id]])).rows;
    const before = await linked();
    assert.equal(before.length, 3);
    const merge = async (as, rest, body) => call("POST", `${W}${rest}`, { path: `/api/v1/workspaces/${ws.id}${rest}`, as, body, headers: { "Idempotency-Key": `m-${Math.random().toString(36).slice(2)}` } });
    const pair = { survivorId: survivor.id, loserId: loser.id };
    const preview = ok(await merge(owner, "/contacts/merge/preview", pair));
    assert.equal(preview.counts.find((entry) => entry.participant === "communication.contact-conversations").count, 2);
    const job = (await merge(owner, "/contacts/merge", { ...pair, resolution: {}, expectedVersions: { survivor: survivor.version, loser: loser.version } }));
    assert.ok([200, 201, 202].includes(job.status), JSON.stringify(job.body));
    const jobId = job.body.data.id;
    await app.get(Merges).run({ workspaceId: ws.id, jobId });
    assert.deepEqual((await linked()).map((row) => [row.c, row.k]), [onlyId, bothId].sort().map((id) => [id, survivor.id]), "one link each");
    const undone = await call("POST", `${W}/merges/{jobId}/undo`, { path: `/api/v1/workspaces/${ws.id}/merges/${jobId}/undo`, as: owner });
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.deepEqual(await linked(), before);
  });

  await t.test("AC-COM-010: assignment checks, history, audit, conflicts and notifications; status and reopening", async () => {
    const before = ok(await get(rae, first));
    const current = before.assignee.membershipId;
    const other = current === raeId ? tomId : raeId;
    for (const [assignee, why] of [[raviId, "not in the inbox"], [goneId, "deactivated"], [ownerId, "not in the inbox"]]) {
      const refused = await post(rae, T.assign, first, { expectedVersion: before.version, assigneeMembershipId: assignee });
      assert.equal(refused.status, 400, why);
      assert.equal(refused.body.error.code, "ASSIGNEE_NOT_ALLOWED");
    }
    for (const body of [{ expectedVersion: before.version }, { expectedVersion: before.version, assigneeMembershipId: "nobody" }, { expectedVersion: 0, assigneeMembershipId: null }, { expectedVersion: before.version, assigneeMembershipId: null, extra: 1 }]) {
      assert.equal((await post(rae, T.assign, first, body)).status, 400, JSON.stringify(body));
    }
    signals.length = 0;
    const moved = ok(await post(rae, T.assign, first, { expectedVersion: before.version, assigneeMembershipId: other }));
    assert.equal(moved.assignee.membershipId, other);
    assert.equal(moved.version, before.version + 1);
    assert.deepEqual([moved.history[0].from.membershipId, moved.history[0].to.membershipId, moved.history[0].actor.membershipId], [current, other, raeId]);
    assert.equal(moved.history.at(-1).actor, null, "the round robin's assignment, made by nobody");
    assert.equal((await post(tom, T.assign, first, { expectedVersion: before.version, assigneeMembershipId: null })).status, 409, "a stale version");
    const audited = (await admin.query("select changes from audit_logs where action = 'conversation.assigned' and entity_id = $1", [first])).rows;
    assert.deepEqual(audited.map((row) => row.changes), [{ from: current, to: other }]);
    await drain();
    // Rae assigning herself is not news to her; anyone else assigned is told.
    const told = (await admin.query("select recipient_membership_id as r from notifications where kind = 'CONVERSATION_ASSIGNED' and subject_id = $1 order by created_at", [first])).rows.map((row) => row.r);
    assert.equal(told.at(-1), other === raeId ? current : other);
    assert.ok(signals.some((signal) => signal.ids.includes(first) && signal.recipients.includes(other)));
    // The same assignee again: nothing changes.
    const same = ok(await post(rae, T.assign, first, { expectedVersion: moved.version, assigneeMembershipId: other }));
    assert.equal(same.version, moved.version);
    const unassigned = ok(await post(owner, T.assign, first, { expectedVersion: moved.version, assigneeMembershipId: null }));
    assert.equal(unassigned.assignee, null);
    assert.deepEqual((await list(rae, "?assignee=none&status=OPEN,PENDING")).data.map((item) => item.id).includes(first), true);

    const closed = ok(await post(tom, T.status, first, { expectedVersion: unassigned.version, status: "CLOSED" }));
    assert.equal(closed.status, "CLOSED");
    assert.ok(!(await ids(rae, "?status=OPEN,PENDING")).includes(first));
    assert.ok((await ids(rae, "?status=CLOSED")).includes(first));
    assert.equal((await post(tom, T.status, first, { expectedVersion: closed.version, status: "DONE" })).status, 400);
    assert.deepEqual((await admin.query("select changes from audit_logs where action = 'conversation.status-changed' and entity_id = $1", [first])).rows.map((row) => row.changes), [{ from: "OPEN", to: "CLOSED" }]);
    const reassigned = ok(await post(tom, T.assign, first, { expectedVersion: closed.version, assigneeMembershipId: tomId }));
    // A reply reopens it and tells its assignee.
    await receive(shared, fake.mail({ from: { address: "new@stranger.test" }, to: [{ address: shared.address }], inReplyTo: stranger.rfcMessageId }));
    const reopened = ok(await get(tom, first));
    assert.equal(reopened.status, "OPEN");
    assert.ok(reopened.version > reassigned.version);
    assert.equal(await count("select count(*) from notifications where kind = 'CONVERSATION_REPLY' and recipient_membership_id = $1 and subject_id = $2", [tomId, first]), 1);
  });

  await t.test("lists: filters, counts, keyset pages, previews and bad parameters", async () => {
    const page1 = await list(rae, "?limit=2");
    assert.equal(page1.data.length, 2);
    assert.ok(page1.nextCursor);
    const page2 = await list(rae, `?limit=2&cursor=${page1.nextCursor}`);
    const all = await ids(rae, "?limit=50");
    assert.deepEqual([...page1.data, ...page2.data].map((item) => item.id).every((id) => all.includes(id)), true);
    assert.equal(new Set([...page1.data, ...page2.data].map((item) => item.id)).size, 4, "no repeats across pages");
    assert.equal((await call("GET", T.list, { path: `${path(T.list)}?limit=2&q=x&cursor=${page1.nextCursor}`, as: rae })).status, 400, "a cursor is bound to its filter");
    const item = (await list(rae, `?q=Wholesale`)).data[0];
    const latest = (await admin.query("select body_text from messages where conversation_id = $1 and visibility = 'EXTERNAL' order by sent_at desc limit 1", [first])).rows[0].body_text;
    assert.equal(item.preview, latest, "the latest email, here the reply");
    assert.deepEqual(item.correspondent, { address: "new@stranger.test", name: "Nina New" });
    assert.deepEqual(item.inbox, { id: inbox.id, name: "Sales" });
    assert.deepEqual(item.links.map((link) => link.recordType), [], "Rae cannot see Ravi's contact, so it is not listed");
    assert.deepEqual((await list(owner, "?q=Wholesale")).data[0].links.map((link) => link.name), ["Rita Ravi's"]);
    const mine = await counts(tom);
    assert.equal(mine.mine, (await ids(tom, "?assignee=me&status=OPEN,PENDING")).length);
    assert.equal((await counts(rae, `?inboxId=${inbox.id}`)).unmatched, (await ids(rae, `?inboxId=${inbox.id}&matched=false&status=OPEN,PENDING`)).length);
    const personalOnly = (await list(rae, `?accountId=${personal.id}`)).data;
    assert.ok(personalOnly.length >= 2 && personalOnly.every((entry) => entry.account.id === personal.id && entry.account.kind === "PERSONAL"));
    for (const query of ["?status=DONE", "?status=OPEN,", "?assignee=someone", "?matched=yes", "?limit=0", "?limit=51", "?recordType=CONTACT", `?recordId=${ravisContact.id}`, "?q=", `?q=${"x".repeat(101)}`, "?cursor=abc", "?extra=1", "?inboxId=nope"]) {
      assert.equal((await call("GET", T.list, { path: `${path(T.list)}${query}`, as: rae })).status, 400, query);
    }
    assert.equal((await call("GET", T.counts, { path: `${path(T.counts)}?status=OPEN`, as: rae })).status, 400);
  });

  await t.test("AC-COM-013: internal notes are stored without any sending state, and can never hold one", async () => {
    for (const body of [{ body: "" }, { body: "   " }, { body: "x".repeat(10_001) }, { body: "bell\u0007" }, { body: "ok", extra: 1 }, {}]) {
      assert.equal((await post(rae, T.notes, first, body)).status, 400, JSON.stringify(body).slice(0, 40));
    }
    const note = ok(await post(rae, T.notes, first, { body: "  Check stock first.\nThen reply.  " }), 201);
    assert.deepEqual([note.visibility, note.status, note.from, note.author.membershipId, note.text], ["INTERNAL", null, null, raeId, "Check stock first.\nThen reply."]);
    const row = (await admin.query("select direction, status, external_message_id, to_addresses from messages where id = $1", [note.id])).rows[0];
    assert.deepEqual([row.status, row.external_message_id, row.to_addresses], [null, null, []]);
    // Even written directly, an internal row cannot be queued for sending or carry a provider ID.
    await assert.rejects(admin.query("update messages set status = 'QUEUED' where id = $1", [note.id]), /messages_status|messages_internal_note/);
    await assert.rejects(admin.query("update messages set author_membership_id = null where id = $1", [note.id]), /messages_internal_note/);
    const detail = ok(await get(tom, first));
    assert.ok(detail.messages.some((message) => message.id === note.id && message.author.name === "Rae Rep"));
    assert.ok(!(await list(rae, "?q=Wholesale")).data[0].preview.includes("Check stock"), "a note is never the preview");
  });

  await t.test("messages page back in steps of 50, oldest first", async () => {
    for (let i = 0; i < 52; i += 1) ok(await post(tom, T.notes, next, { body: `Note ${i}` }), 201);
    const detail = ok(await get(tom, next));
    assert.equal(detail.messages.length, 50);
    assert.equal(detail.messages.at(-1).text, "Note 51");
    assert.ok(detail.messagesBefore);
    const earlier = ok(await call("GET", T.messages, { path: `${path(T.messages, { conversationId: next })}?before=${detail.messagesBefore}`, as: tom }));
    assert.equal(earlier.length, 3, "the email and the first two notes");
    assert.equal(earlier[0].visibility, "EXTERNAL");
    const page = await call("GET", T.messages, { path: `${path(T.messages, { conversationId: next })}?before=${detail.messagesBefore}`, as: tom });
    assert.equal(page.body.before, null);
    assert.equal((await call("GET", T.messages, { path: `${path(T.messages, { conversationId: first })}?before=${detail.messagesBefore}`, as: tom })).status, 400, "a cursor of another conversation");
  });

  await t.test("AC-COM-012: a lead from an unmatched conversation, under every Leads rule, as the member", async () => {
    const unmatched = (await list(rae, "?matched=false&status=OPEN,PENDING")).data.find((item) => item.id === next);
    assert.ok(unmatched);
    const invalid = await post(rae, T.createLead, next, { firstName: "Nobody" });
    assert.equal(invalid.status, 400, "a last name and an email or phone are required");
    assert.equal(await count("select count(*) from conversation_links where conversation_id = $1", [next]), 0);
    const made = ok(await post(rae, T.createLead, next, { firstName: "Oscar", lastName: "Other", email: "other@stranger.test" }), 201);
    const lead = (await admin.query("select owner_membership_id, email from leads where id = $1", [made.leadId])).rows[0];
    assert.deepEqual([lead.owner_membership_id, lead.email], [raeId, "other@stranger.test"]);
    assert.deepEqual([made.link.recordType, made.link.recordId, made.link.origin], ["LEAD", made.leadId, "MANUAL"]);
    assert.equal(ok(await get(rae, next)).matched, true);
    assert.deepEqual((await admin.query("select action from audit_logs where entity_id = any($1) and action in ('lead.created', 'conversation.linked') order by action", [[made.leadId, next]])).rows.map((row) => row.action), ["conversation.linked", "lead.created"]);
    // Without leads.create: 403, and nothing is created.
    const role = ok(
      await call("POST", T.roles, {
        path: path(T.roles),
        as: owner,
        body: { name: "Reader", grants: [{ permission: "conversations.read", scope: null }, { permission: "members.read", scope: null }, { permission: "workspace.settings.read", scope: null }] },
      }),
      201,
    );
    const cleoRow = (await admin.query("select version from workspace_memberships where id = $1", [cleoId])).rows[0];
    ok(await call("PATCH", T.membership, { path: path(T.membership, { membershipId: cleoId }), as: owner, body: { expectedVersion: cleoRow.version, role: "CUSTOM", customRoleId: role.roleId } }));
    ok(await call("PUT", T.members, { path: path(T.members, { inboxId: inbox.id }), as: owner, body: { expectedVersion: (await admin.query("select version from inboxes where id = $1", [inbox.id])).rows[0].version, membershipIds: [raeId, tomId, cleoId] } }));
    const leads = await count("select count(*) from leads where workspace_id = $1", [ws.id]);
    const refused = await post(cleo, T.createLead, first, { firstName: "Nina", lastName: "New", email: "new@stranger.test" });
    assert.equal(refused.status, 403);
    assert.equal(await count("select count(*) from leads where workspace_id = $1", [ws.id]), leads);
  });

  await t.test("erasure removes assignments with the conversations", async () => {
    const purger = app.get(Participants).find(ErasurePurgers, "communication.workspace");
    const db = drizzle(admin);
    let removed;
    do {
      removed = await db.transaction((tx) => purger.purge(tx, ws.id, 25));
    } while (removed > 0);
    for (const table of ["conversation_assignments", "messages", "conversations"]) {
      assert.equal(await count(`select count(*) from ${table} where workspace_id = $1`, [ws.id]), 0, table);
    }
  });
});
