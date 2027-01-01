import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { TicketClosing } from "../dist/support/closing.js";
import { T, mailOf, startTickets } from "./ticket-stack.mjs";

// Tickets that follow their conversation: mail comes in through the mailbox sync and the inbound ledger, as in the
// worker, and answers go out through Sending.
test("TC-SUP-002 tickets and their conversations", async (t) => {
  const stack = await startTickets(t, "folio_ticket_conversations_test");
  const { admin, app, people, members, ws, teams, one, contact, ask, ok, refused, read, change, row, count, consumer, waiting, adminSession, redisCommand } = stack;
  const { Olive, Rae, Otto, Sol, Otis } = people;
  const mail = mailOf(stack);
  const { connect, inbox, letter, receive, fetchMail, conversationOf, answer, ticketsOf, events } = mail;
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const sales = await connect("sales");
  const help = await connect("help");
  await inbox("Sales", sales, ["Rae", "Otto"]);
  const helpInbox = await inbox("Help", help, ["Rae"]);
  const rita = await contact("Rita", members.Rae);
  const closing = app.get(TicketClosing);
  const fromConversation = (as, conversationId, body = {}) => ask(as, "POST", T.fromConversation, { values: { conversationId }, body });
  /** A new conversation with Rita in the sales inbox; `again` writes in it. */
  const conversation = async (subject) => {
    const first = letter(sales, "rita@client.test", { subject });
    await receive(sales, first);
    const id = await conversationOf(first);
    const next = (fields = {}) => letter(sales, "rita@client.test", { subject: `Re: ${subject}`, inReplyTo: first.rfcMessageId, ...fields });
    return { id, next, again: (fields) => receive(sales, next(fields)) };
  };
  /** That with a ticket of Rae's, in one of the statuses. */
  const ticketIn = async (subject, status) => {
    const made = await conversation(subject);
    const ticket = ok(await fromConversation(Rae, made.id, { assigneeMembershipId: members.Rae, teamId: teams.north, priority: "URGENT", category: "GENERAL" }), 201);
    for (const step of { OPEN: [], PENDING: ["PENDING"], RESOLVED: ["RESOLVED"], CLOSED: ["RESOLVED", "CLOSED"] }[status]) ok(await change(Rae, ticket.id, { status: step }));
    return { ...made, ticket };
  };
  const pastWait = (ticketId) => admin.query("update tickets set resolved_at = now() - interval '7 days 1 second' where id = $1", [ticketId]);

  await t.test("AC-SUP-002 members creating one at once get one ticket, and later calls the same", async () => {
    const { id } = await conversation("Lamp is broken");
    const answers = await Promise.all([Olive, Rae, Olive, Rae, Olive, Rae].map((as) => fromConversation(as, id)));
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 200, 200, 200, 200, 201], JSON.stringify(answers.map(({ body }) => body.error)));
    const ids = new Set(answers.map(({ body }) => body.data.id));
    assert.equal(ids.size, 1);
    assert.equal((await ticketsOf(id)).length, 1);
    const seen = answers[0].body.data;
    assert.deepEqual([seen.subject, seen.requester.id, seen.status, seen.conversation.id], ["Lamp is broken", rita, "NEW", id]);
    const later = await fromConversation(Rae, id, { subject: "Another" });
    assert.deepEqual([later.status, later.body.data.id, later.body.data.subject], [200, [...ids][0], "Lamp is broken"]);
    await assert.rejects(
      admin.query("insert into tickets (workspace_id, number, subject, requester_contact_id, conversation_id) values ($1, 901, 'Second', $2, $3)", [ws.id, rita, id]),
      /tickets_open_conversation/,
      "the database holds to one as well",
    );
  });

  await t.test("AC-SUP-008 a conversation or ticket the caller cannot see is not given away", async () => {
    const { id } = await conversation("Hidden from Sol");
    refused(await fromConversation(Sol, id), 404, "NOT_FOUND");
    refused(await fromConversation(Otis, id), 404, "NOT_FOUND");
    ok(await fromConversation(Rae, id), 201);
    // Otto reads the inbox, but sees neither Rita nor the ticket about her.
    const answer = await fromConversation(Otto, id);
    refused(answer, 409, "CONVERSATION_HAS_TICKET");
    assert.equal((await ticketsOf(id)).length, 1);
  });

  await t.test("AC-SUP-001 a conversation without a linked contact needs a requester", async () => {
    const stranger = letter(sales, "nobody@stranger.test", { subject: "Who am I" });
    await receive(sales, stranger);
    const id = await conversationOf(stranger);
    const answer = await fromConversation(Rae, id);
    refused(answer, 400, "INVALID_INPUT");
    assert.match(JSON.stringify(answer.body), /requesterContactId/);
    assert.equal(ok(await fromConversation(Rae, id, { requesterContactId: rita }), 201).requester.id, rita);
  });

  await t.test("AC-SUP-003 a member's answer from Folio opens a NEW ticket and is its first response, once", async () => {
    const { id } = await conversation("Answer me");
    const ticket = ok(await fromConversation(Olive, id), 201);
    assert.equal(ticket.firstRespondedAt, null);
    await answer(Rae, sales, id, "rita@client.test");
    const first = await row(ticket.id);
    assert.equal(first.status, "OPEN");
    assert.ok(first.first_responded_at);
    assert.deepEqual(await events(ticket.id), [["CREATED", null, "NEW", "MEMBER"], ["STATUS_CHANGED", "NEW", "OPEN", "MEMBER"]]);
    assert.equal((await one("select actor_membership_id as id from ticket_events where ticket_id = $1 and type = 'STATUS_CHANGED'", [ticket.id])).id, members.Rae);
    await answer(Rae, sales, id, "rita@client.test");
    const second = await row(ticket.id);
    assert.deepEqual([second.first_responded_at, second.version], [first.first_responded_at, first.version], "the second answer changes nothing");
  });

  await t.test("AC-SUP-003 an answer written in the mailbox itself counts too, an internal note does not", async () => {
    const { id, next } = await conversation("Answered elsewhere");
    const ticket = ok(await fromConversation(Olive, id), 201);
    ok(await ask(Rae, "POST", "/api/v1/workspaces/{workspaceId}/conversations/{conversationId}/notes", { values: { conversationId: id }, body: { body: "Looks like the fuse." } }), 201);
    assert.equal((await row(ticket.id)).status, "NEW");
    await receive(sales, next({ from: { address: sales.address }, to: [{ address: "rita@client.test" }], sent: true }));
    const after = await row(ticket.id);
    assert.equal(after.status, "OPEN");
    assert.ok(after.first_responded_at);
    assert.deepEqual((await events(ticket.id)).at(-1), ["STATUS_CHANGED", "NEW", "OPEN", "SYSTEM"]);
  });

  for (const status of ["PENDING", "RESOLVED"]) {
    await t.test(`AC-SUP-004 the customer's reply opens a ${status} ticket again`, async () => {
      const { id, ticket, again } = await ticketIn(`Was ${status}`, status);
      await again();
      const after = await row(ticket.id);
      assert.deepEqual([after.status, after.resolved_at, after.closed_at], ["OPEN", null, null]);
      assert.deepEqual((await events(ticket.id)).at(-1), ["STATUS_CHANGED", status, "OPEN", "CUSTOMER"]);
      assert.equal((await ticketsOf(id)).length, 1);
      const audited = await one("select actor_type, changes from audit_logs where entity_id = $1 and action = 'ticket.status-changed' order by occurred_at desc limit 1", [ticket.id]);
      assert.deepEqual([audited.actor_type, audited.changes.status], ["SYSTEM", { old: status, new: "OPEN" }]);
      // An open ticket stays as it is.
      await again();
      assert.equal((await row(ticket.id)).version, after.version);
    });
  }

  await t.test("AC-SUP-003 after CLOSED a message makes a new ticket linked to the old one, which stays closed", async () => {
    const { id, ticket, again, next } = await ticketIn("Closed for good", "CLOSED");
    const closed = await row(ticket.id);
    // Two letters in one go: the first makes the ticket, the second finds it.
    await receive(sales, next(), next());
    assert.deepEqual(await row(ticket.id), closed);
    const [, successor, ...more] = await ticketsOf(id);
    assert.equal(more.length, 0);
    assert.deepEqual(
      [successor.previous_ticket_id, successor.requester_contact_id, successor.subject, successor.category, successor.team_id, successor.priority, successor.assignee_membership_id, successor.status],
      [ticket.id, rita, "Closed for good", "GENERAL", teams.north, "NORMAL", members.Rae, "OPEN"],
    );
    assert.deepEqual(await events(successor.id), [["CREATED", null, "OPEN", "CUSTOMER"], ["ASSIGNED", null, members.Rae, "CUSTOMER"]]);
    assert.deepEqual((await read(Rae, successor.id)).ticket.previousTicket, { id: ticket.id, number: ticket.number });
    // Closed as well, it has a successor of its own, linked to the latest.
    ok(await change(Rae, successor.id, { status: "RESOLVED" }));
    ok(await change(Rae, successor.id, { status: "CLOSED" }));
    await again();
    const third = (await ticketsOf(id))[2];
    assert.equal(third.previous_ticket_id, successor.id);
  });

  await t.test("BR-SUP-007 a successor has no assignee when the old one has left", async () => {
    const { id, ticket, again } = await ticketIn("Old hand left", "CLOSED");
    await admin.query("update tickets set assignee_membership_id = $2 where id = $1", [ticket.id, members.Gus]);
    await again();
    const successor = (await ticketsOf(id))[1];
    assert.deepEqual([successor.assignee_membership_id, successor.status, successor.previous_ticket_id], [null, "NEW", ticket.id]);
  });

  await t.test("AC-SUP-003 a member's new ticket on a conversation with a closed one is linked as well", async () => {
    const { id, ticket } = await ticketIn("By hand again", "CLOSED");
    const made = await fromConversation(Rae, id, { subject: "Second round" });
    assert.equal(ok(made, 201).previousTicket.id, ticket.id);
    assert.equal((await ticketsOf(id)).length, 2);
  });

  await t.test("TC-SUP-002 the same delivery twice, or the mailbox read again, changes nothing", async () => {
    const { id, ticket, next } = await ticketIn("Delivered twice", "CLOSED");
    await fetchMail(sales, next());
    const event = await one("select id from outbox_events o where type = 'platform.inbound-received' and not exists (select 1 from processed_events p where p.event_id = o.id)");
    const consume = () => consumer.consume({ eventId: event.id, handler: "platform.inbound-process", workspaceId: ws.id });
    await Promise.all([consume(), consume()]);
    await consume();
    await admin.query("update channel_sync_states set cursor = null where channel_account_id = $1", [sales.id]);
    await receive(sales);
    assert.deepEqual((await ticketsOf(id)).map((each) => each.previous_ticket_id), [null, ticket.id]);
  });

  await t.test("AC-SUP-004 the reply that comes first keeps the ticket, and the close job leaves it alone", async () => {
    const { id, ticket, next } = await ticketIn("Reply first", "RESOLVED");
    await pastWait(ticket.id);
    // Holds the targets' lock, so that the reply stops right after it locked the ticket.
    const gate = await adminSession();
    await gate.query("begin");
    await gate.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`support:sla:${ws.id}`]);
    const reply = receive(sales, next());
    await waiting(1);
    await closing.round();
    assert.equal((await row(ticket.id)).status, "RESOLVED", "a ticket being changed waits for the next round");
    await gate.query("commit");
    await reply;
    await closing.round();
    assert.deepEqual((await ticketsOf(id)).map((each) => each.status), ["OPEN"]);
  });

  await t.test("AC-SUP-004 the close that comes first stays, and the reply gets a linked ticket", async () => {
    const { id, ticket, next } = await ticketIn("Close first", "RESOLVED");
    await pastWait(ticket.id);
    const gate = await adminSession();
    await gate.query("begin");
    await gate.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [`support:sla:${ws.id}`]);
    const round = closing.round();
    await waiting(1);
    const reply = receive(sales, next());
    await waiting(2);
    await gate.query("commit");
    await Promise.all([round, reply]);
    const found = await ticketsOf(id);
    assert.deepEqual(found.map((each) => [each.status, each.previous_ticket_id]), [["CLOSED", null], ["OPEN", ticket.id]]);
    assert.deepEqual((await events(ticket.id)).at(-1), ["STATUS_CHANGED", "RESOLVED", "CLOSED", "SYSTEM"]);
  });

  await t.test("AC-SUP-004 TC-SUP-002 close jobs at once close each ticket once", async () => {
    const made = [];
    for (const subject of ["Batch one", "Batch two", "Batch three"]) made.push((await ticketIn(subject, "RESOLVED")).ticket.id);
    for (const id of made) await pastWait(id);
    await Promise.all([closing.round(), closing.round(), closing.round()]);
    for (const id of made) assert.equal((await events(id)).filter(([, , to]) => to === "CLOSED").length, 1);
    assert.equal(await count("select count(*) from audit_logs where action = 'ticket.status-changed' and entity_id = any($1) and changes->'status'->>'new' = 'CLOSED'", [made]), 3);
  });

  const settings = (as, method, body, inboxId = helpInbox) => ask(as, method, T.inboxTickets, { values: { inboxId }, ...(body ? { body } : {}) });
  await t.test("BR-SUP-006 the support inbox's setting: who may, versions and audit", async () => {
    assert.deepEqual(ok(await settings(Olive, "GET")), { enabled: false, defaultPriority: "NORMAL", teamId: null, version: 0 });
    const wanted = { expectedVersion: 0, enabled: true, defaultPriority: "HIGH", teamId: teams.north };
    for (const as of [Rae, people.Mina]) refused(await settings(as, "PUT", wanted), 403, "FORBIDDEN");
    refused(await settings(Otis, "GET"), 404, "NOT_FOUND");
    refused(await settings(Olive, "PUT", { ...wanted, teamId: ws.id }), 400, "INVALID_INPUT");
    const before = letter(help, "rita@client.test", { subject: "Before the setting" });
    await receive(help, before);
    const saves = await Promise.all([settings(Olive, "PUT", wanted), settings(Olive, "PUT", { ...wanted, defaultPriority: "LOW" })]);
    assert.deepEqual(saves.map(({ status }) => status).sort(), [200, 409]);
    const won = saves.find(({ status }) => status === 200).body.data;
    if (won.defaultPriority !== "HIGH") ok(await settings(Olive, "PUT", { ...wanted, expectedVersion: 1 }));
    assert.ok((await count("select count(*) from audit_logs where action = 'inbox.ticket-settings-changed' and entity_id = $1", [helpInbox])) >= 1);
    assert.deepEqual(await ticketsOf(await conversationOf(before)), [], "mail from before gets none");
  });

  await t.test("AC-SUP-002 BR-SUP-006 a support inbox makes one ticket for each new conversation", async () => {
    const first = letter(help, "rita@client.test", { subject: "Help with the lamp" });
    await receive(help, first);
    const id = await conversationOf(first);
    const [ticket, ...more] = await ticketsOf(id);
    assert.equal(more.length, 0);
    assert.deepEqual([ticket.subject, ticket.priority, ticket.team_id, ticket.requester_contact_id, ticket.status, ticket.assignee_membership_id], ["Help with the lamp", "HIGH", teams.north, rita, "NEW", null]);
    assert.deepEqual(await events(ticket.id), [["CREATED", null, "NEW", "SYSTEM"]]);
    await receive(help, letter(help, "rita@client.test", { subject: "Re: Help with the lamp", inReplyTo: first.rfcMessageId }));
    assert.equal((await ticketsOf(id)).length, 1);
    const byHand = await fromConversation(Rae, id, { subject: "By hand" });
    assert.deepEqual([byHand.status, byHand.body.data.id], [200, ticket.id], "a member gets the inbox's ticket");
  });

  await t.test("BR-SUP-006 mail from a stranger gets its ticket once a contact is linked, and mail without a subject a name", async () => {
    const stranger = letter(help, "new@stranger.test", { subject: "" });
    await receive(help, stranger);
    const id = await conversationOf(stranger);
    assert.deepEqual(await ticketsOf(id), []);
    const link = () => ask(Rae, "POST", "/api/v1/workspaces/{workspaceId}/conversations/{conversationId}/links", { values: { conversationId: id }, body: { recordType: "CONTACT", recordId: rita } });
    await Promise.all([link(), link()]);
    const [ticket, ...more] = await ticketsOf(id);
    assert.deepEqual([ticket?.subject, ticket?.requester_contact_id, more.length], ["(no subject)", rita, 0]);
  });

  await t.test("BR-SUP-007 in a round robin inbox the ticket goes to the conversation's assignee, and is open", async () => {
    const shop = await connect("shop");
    const shopInbox = await inbox("Shop", shop, ["Otto"], "ROUND_ROBIN");
    ok(await settings(Olive, "PUT", { expectedVersion: 0, enabled: true, defaultPriority: "NORMAL", teamId: null }, shopInbox));
    const first = letter(shop, "rita@client.test", { subject: "In turn" });
    await receive(shop, first);
    const [ticket] = await ticketsOf(await conversationOf(first));
    assert.deepEqual([ticket.assignee_membership_id, ticket.status], [members.Otto, "OPEN"]);
  });

  await t.test("TC-SUP-002 without the Support module no ticket is made, existing ones go on, and the API is closed", async () => {
    const { ticket, again } = await ticketIn("While closed", "PENDING");
    const ended = await ticketIn("Closed before", "CLOSED");
    await admin.query("insert into platform_modules (key, availability, version) values ('support', 'PLANNED', 1)");
    try {
      await again();
      assert.equal((await row(ticket.id)).status, "OPEN");
      await ended.again();
      assert.equal((await ticketsOf(ended.id)).length, 1, "no successor");
      const first = letter(help, "rita@client.test", { subject: "Nobody listens" });
      await receive(help, first);
      assert.deepEqual(await ticketsOf(await conversationOf(first)), []);
      assert.ok([402, 403, 404].includes((await ask(Olive, "GET", T.tickets)).status));
    } finally {
      await admin.query("delete from platform_modules where key = 'support'");
    }
  });

  await t.test("TC-SUP-002 a deleted team leaves its ticket where it is", async () => {
    const { id, ticket } = await ticketIn("Outlives its team", "OPEN");
    const temporary = await stack.team("Temporary", []);
    ok(await change(Olive, ticket.id, { teamId: temporary }));
    await admin.query("delete from teams where id = $1", [temporary]);
    const after = await row(ticket.id);
    assert.deepEqual([after.team_id, after.workspace_id, after.conversation_id], [null, ws.id, id]);
    assert.ok((await read(Olive, ticket.id)).events.some((event) => event.toName === "Deleted team"));
  });

});
