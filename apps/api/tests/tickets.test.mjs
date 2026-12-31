import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createConversationTicketInput,
  createTicketInput,
  listTicketsQuery,
  saveInboxTicketSettingsInput,
  ticketStatuses,
  ticketTransitions,
  updateTicketInput,
} from "@folio/contracts/tickets";
import { contacts } from "@folio/database/schema/customers";
import { PgDialect, QueryBuilder } from "drizzle-orm/pg-core";
import { tellObservers } from "../dist/communication/observers.js";
import { askingContact } from "../dist/communication/references.js";
import { publicTicket } from "../dist/public-api/views.js";
import { decodeCursor, encodeCursor, fingerprint } from "../dist/support/cursor.js";
import {
  AUTO_CLOSE_DAYS,
  afterAssignment,
  afterCustomerMessage,
  afterMemberReply,
  canMove,
  changesBetween,
  closesAt,
  planChange,
  startsTicket,
  subjectFrom,
  ticketNumber,
} from "../dist/support/rules.js";
import { visibleTo } from "../dist/support/scope.js";
import { can } from "../dist/tenancy/permissions.js";

const ID = "3c2b1a0f-9e8d-4c7b-8a6f-5e4d3c2b1a0f";
const OTHER = "7b6a5f4e-3d2c-4b1a-9f8e-7d6c5b4a3f2e";
const WS = "11111111-1111-4111-8111-111111111111";
const refusedFields = (schema, value) => {
  const result = schema.safeParse(value);
  return result.success ? [] : [...new Set(result.error.issues.map((issue) => String(issue.path[0] ?? "body")))];
};

test("AC-SUP-001 a ticket needs a subject and a requester, and a known priority", () => {
  const valid = { subject: "Liners arrived torn", requesterContactId: ID };
  assert.deepEqual(createTicketInput.parse({ ...valid, subject: "  Liners arrived torn " }), valid);
  assert.deepEqual(refusedFields(createTicketInput, {}).sort(), ["requesterContactId", "subject"]);
  assert.deepEqual(refusedFields(createTicketInput, { subject: valid.subject }), ["requesterContactId"]);
  for (const subject of ["", "   ", "x".repeat(201), "two\nlines", "bad\u0000", null, 7]) assert.deepEqual(refusedFields(createTicketInput, { ...valid, subject }), ["subject"], JSON.stringify(subject));
  assert.equal(createTicketInput.safeParse({ ...valid, subject: "😀".repeat(200) }).success, true, "200 characters, however wide");
  for (const priority of ["", "urgent", "CRITICAL", null]) assert.deepEqual(refusedFields(createTicketInput, { ...valid, priority }), ["priority"]);
  for (const requesterContactId of ["", "nobody", null]) assert.deepEqual(refusedFields(createTicketInput, { ...valid, requesterContactId }), ["requesterContactId"]);
  assert.deepEqual(refusedFields(createTicketInput, { ...valid, category: "lower case" }), ["category"]);
  for (const extra of ["status", "number", "firstRespondedAt", "conversationId", "workspaceId"]) assert.equal(createTicketInput.safeParse({ ...valid, [extra]: "x" }).success, false, `${extra} is the server's`);
});

test("AC-SUP-002 from a conversation everything may be left out, but nothing may be wrong", () => {
  assert.deepEqual(createConversationTicketInput.parse({}), {});
  assert.deepEqual(refusedFields(createConversationTicketInput, { subject: " " }), ["subject"]);
  assert.deepEqual(refusedFields(createConversationTicketInput, { requesterContactId: null }), ["requesterContactId"]);
  assert.equal(createConversationTicketInput.safeParse([]).success, false);
});

test("TC-SUP-002 a change needs the loaded version and at least one field", () => {
  assert.deepEqual(refusedFields(updateTicketInput, { expectedVersion: 1 }), ["body"]);
  for (const expectedVersion of [undefined, 0, -1, 1.5, "1", 2147483648]) assert.deepEqual(refusedFields(updateTicketInput, { expectedVersion, status: "OPEN" }), ["expectedVersion"], String(expectedVersion));
  assert.deepEqual(refusedFields(updateTicketInput, { expectedVersion: 1, status: "REOPENED" }), ["status"]);
  assert.deepEqual(updateTicketInput.parse({ expectedVersion: 2147483647, assigneeMembershipId: null, teamId: null }), { expectedVersion: 2147483647, assigneeMembershipId: null, teamId: null });
  assert.equal(updateTicketInput.safeParse({ expectedVersion: 1, requesterContactId: ID }).success, false, "the requester stays");
});

test("TC-SUP-002 the list's filters are closed", () => {
  assert.deepEqual(listTicketsQuery.parse({ limit: "100", assignee: "mine-or-unassigned", teamId: "mine", status: "ALL", sort: "priority" }), { limit: 100, assignee: "mine-or-unassigned", teamId: "mine", status: "ALL", sort: "priority" });
  assert.equal(listTicketsQuery.parse({ assignee: ID.toUpperCase() }).assignee, ID);
  for (const query of [{ limit: "0" }, { limit: "101" }, { limit: "1e1" }, { status: "open" }, { sort: "timeleft" }, { assignee: "everyone" }, { teamId: "me" }, { conversationId: "x" }, { priority: ["LOW", "HIGH"] }, { cursor: "" }, { page: "1" }]) {
    assert.equal(listTicketsQuery.safeParse(query).success, false, JSON.stringify(query));
  }
});

test("TC-SUP-002 an inbox setting is saved as a whole", () => {
  const valid = { expectedVersion: 0, enabled: true, defaultPriority: "HIGH", teamId: null };
  assert.deepEqual(saveInboxTicketSettingsInput.parse(valid), valid);
  assert.deepEqual(refusedFields(saveInboxTicketSettingsInput, {}).sort(), ["defaultPriority", "enabled", "expectedVersion", "teamId"]);
  for (const [field, value] of [["enabled", "true"], ["defaultPriority", "MEDIUM"], ["teamId", "team"], ["expectedVersion", -1]]) assert.deepEqual(refusedFields(saveInboxTicketSettingsInput, { ...valid, [field]: value }), [field]);
});

test("AC-SUP-003 exactly the listed changes are made by hand", () => {
  const allowed = new Set(["OPEN>PENDING", "PENDING>OPEN", "OPEN>RESOLVED", "PENDING>RESOLVED", "RESOLVED>CLOSED"]);
  for (const from of ticketStatuses) for (const to of ticketStatuses) assert.equal(canMove(from, to), allowed.has(`${from}>${to}`), `${from} -> ${to}`);
  assert.deepEqual(ticketTransitions.CLOSED, []);
});

const ticket = { subject: "Torn", status: "NEW", priority: "NORMAL", category: null, assigneeMembershipId: null, teamId: null };

test("AC-SUP-003 a change is planned with its history", () => {
  assert.deepEqual(planChange(ticket, { assigneeMembershipId: ID }), {
    next: { ...ticket, assigneeMembershipId: ID, status: "OPEN" },
    events: [{ type: "ASSIGNED", from: null, to: ID }, { type: "STATUS_CHANGED", from: "NEW", to: "OPEN" }],
  });
  const both = planChange(ticket, { assigneeMembershipId: ID, status: "RESOLVED" });
  assert.equal(both.next.status, "RESOLVED", "taken and solved at once");
  assert.deepEqual(both.events.at(-1), { type: "STATUS_CHANGED", from: "NEW", to: "RESOLVED" });
  assert.equal(planChange(ticket, { assigneeMembershipId: ID, status: "NEW" }).next.status, "OPEN", "the status it was loaded with is no wish");
  assert.equal(planChange({ ...ticket, status: "PENDING", assigneeMembershipId: ID }, { assigneeMembershipId: OTHER }).next.status, "PENDING", "handing over keeps the status");
  assert.equal(planChange({ ...ticket, status: "OPEN", assigneeMembershipId: ID }, { assigneeMembershipId: null }).next.status, "OPEN");
  assert.deepEqual(planChange({ ...ticket, category: "BILLING", teamId: OTHER }, { subject: "New", priority: "LOW", category: null, teamId: null }).events.map(({ type }) => type), ["SUBJECT_CHANGED", "PRIORITY_CHANGED", "CATEGORY_CHANGED", "TEAM_CHANGED"]);
  assert.deepEqual(planChange(ticket, { ...ticket }), { next: ticket, events: [] }, "equal values change nothing");
});

test("AC-SUP-003 forbidden changes are refused, and a closed ticket takes none", () => {
  for (const status of ["OPEN", "PENDING", "RESOLVED", "CLOSED"]) assert.deepEqual(planChange(ticket, { status }), { refused: "INVALID_TRANSITION" }, `NEW -> ${status}`);
  assert.deepEqual(planChange({ ...ticket, status: "RESOLVED" }, { status: "OPEN" }), { refused: "INVALID_TRANSITION" });
  assert.deepEqual(planChange({ ...ticket, status: "OPEN" }, { status: "CLOSED" }), { refused: "INVALID_TRANSITION" });
  const closed = { ...ticket, status: "CLOSED" };
  for (const change of [{ status: "OPEN" }, { status: "RESOLVED" }, { assigneeMembershipId: ID }, { subject: "Other" }, { priority: "HIGH" }, { teamId: ID }]) assert.deepEqual(planChange(closed, change), { refused: "TICKET_CLOSED" }, JSON.stringify(change));
  assert.deepEqual(planChange(closed, { status: "CLOSED", subject: "Torn" }), { next: closed, events: [] });
});

test("AC-SUP-003, AC-SUP-004 what assignment, a reply and the customer do in every status", () => {
  const table = (rule) => Object.fromEntries(ticketStatuses.map((status) => [status, rule(status)]));
  const same = table((status) => status);
  assert.deepEqual(table(afterMemberReply), { ...same, NEW: "OPEN" });
  assert.deepEqual(table((status) => afterAssignment(status, ID)), { ...same, NEW: "OPEN" });
  assert.deepEqual(table((status) => afterAssignment(status, null)), same);
  assert.deepEqual(table(afterCustomerMessage), { ...same, PENDING: "OPEN", RESOLVED: "OPEN", CLOSED: "FOLLOW_UP" });
});

test("AC-SUP-004 a resolved ticket closes after seven days", () => {
  assert.equal(AUTO_CLOSE_DAYS, 7);
  assert.equal(closesAt(new Date("2026-12-28T10:00:00.000Z")).toISOString(), "2027-01-04T10:00:00.000Z");
});

test("AC-SUP-002 the subject a conversation gives", () => {
  assert.equal(subjectFrom("  Re:\tTorn \r\n liners "), "Re: Torn liners");
  for (const nothing of ["", " \n\t", "\u0000\u0007"]) assert.equal(subjectFrom(nothing), null);
  assert.equal(Array.from(subjectFrom("😀".repeat(500))).length, 200);
  assert.equal(subjectFrom(`${"a".repeat(199)} b`), "a".repeat(199), "a cut never ends in a space");
  for (const text of ["😀".repeat(500), `${"a".repeat(199)} b`]) assert.equal(createTicketInput.safeParse({ subject: subjectFrom(text), requesterContactId: ID }).success, true, "always a valid subject");
});

test("AC-SUP-002 the requester is the linked contact who wrote, not somebody in copy", () => {
  assert.equal(askingContact([OTHER, ID], [ID]), ID, "the copied contact's link comes first by chance");
  assert.equal(askingContact([ID, OTHER], [ID]), ID);
  assert.equal(askingContact([OTHER], [ID]), OTHER, "a writer who is not linked is not made the requester");
  assert.equal(askingContact([OTHER, ID], []), OTHER, "an unknown address: whom the conversation was linked to first");
  assert.equal(askingContact([], [ID]), null);
});

test("AC-SUP-002 a support inbox leaves the mail from before alone", () => {
  const at = (hour) => new Date(Date.UTC(2026, 11, 31, hour));
  const times = { enabledAt: at(10), accountSince: at(8), receivedAt: at(11) };
  assert.equal(startsTicket(times), true);
  assert.equal(startsTicket({ ...times, receivedAt: at(10) }), true, "from the moment it is on");
  assert.equal(startsTicket({ ...times, receivedAt: at(9) }), false, "written before the setting");
  assert.equal(startsTicket({ ...times, accountSince: at(12) }), false, "history of a mailbox connected later");
  assert.equal(startsTicket({ ...times, enabledAt: null }), false);
  assert.equal(startsTicket({ ...times, receivedAt: null }), false, "nobody wrote yet");
});

test("AC-SUP-008 the ticket scope: assignee, team, visible contact, and everything for administrators", () => {
  const dialect = new PgDialect();
  const contactIds = new QueryBuilder().select({ id: contacts.id }).from(contacts);
  const render = (reader) => dialect.sqlToQuery(visibleTo({ administrator: false, membershipId: ID, teamIds: [], contactIds, ...reader }));
  const alone = render({});
  assert.match(alone.sql, /"tickets"\."assignee_membership_id" = \$1 or "tickets"\."requester_contact_id" in \(select "id" from "contacts"\)/);
  assert.doesNotMatch(alone.sql, /team_id/, "no team, no team condition");
  assert.deepEqual(alone.params, [ID]);
  const inTeam = render({ teamIds: [OTHER] });
  assert.match(inTeam.sql, /^\(.* or "tickets"\."team_id" in \(\$2\) or .*\)$/, "alternatives, kept together when more is asked");
  assert.deepEqual(inTeam.params, [ID, OTHER]);
  assert.equal(render({ administrator: true }).sql, "true");
});

test("AC-SUP-008 every role reads and changes tickets, unless the module is closed or a custom role lacks it", () => {
  for (const role of ["OWNER", "ADMIN", "MANAGER", "REP"]) {
    for (const permission of ["tickets.read", "tickets.write"]) {
      assert.equal(can({ role }, permission), true);
      assert.equal(can({ role, closed: new Map([["support", "PLAN"]]) }, permission), false, `${role} without the module`);
    }
  }
  const reader = { role: "CUSTOM", grants: new Map([["tickets.read", null]]) };
  assert.deepEqual([can(reader, "tickets.read"), can(reader, "tickets.write")], [true, false]);
});

test("AC-SUP-008 a cursor continues only its own list", () => {
  const filter = fingerprint({ status: "ACTIVE", sort: "newest" });
  const position = { rank: 3, at: "2026-12-31T10:00:00.123456Z", id: ID };
  const cursor = encodeCursor(WS, filter, position);
  assert.deepEqual(decodeCursor(cursor, WS, filter), position);
  const forged = (change) => Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(cursor, "base64url")), ...change })).toString("base64url");
  const refused = (value, workspace = WS, by = filter) => assert.throws(() => decodeCursor(value, workspace, by), (error) => error.getStatus() === 400);
  refused(cursor, OTHER);
  refused(cursor, WS, fingerprint({ status: "ALL", sort: "newest" }));
  for (const change of [{ r: 4 }, { r: -1 }, { r: 1.5 }, { r: "3" }, { t: "2026-02-30T10:00:00.000000Z" }, { t: "now" }, { i: "1; drop" }, { i: null }]) refused(forged(change));
  for (const text of ["", "%%%", Buffer.from("null").toString("base64url"), Buffer.from("[]").toString("base64url")]) refused(text);
});

test("TC-SUP-002 numbers, and what differs between two states", () => {
  assert.equal(ticketNumber(1), "T-1");
  assert.equal(ticketNumber(1042), "T-1042");
  assert.deepEqual(changesBetween(ticket, ticket), []);
});

test("TC-SUP-002 a webhook shows a ticket's published fields only", () => {
  const stored = { id: ID, number: "T-1", subject: "Torn", status: "NEW", priority: "LOW", category: null, requesterContactId: OTHER, companyId: null, assigneeMembershipId: null, teamId: null, version: 1, createdAt: "a", updatedAt: "b" };
  assert.deepEqual(publicTicket({ ...stored, conversationId: ID, workspaceId: WS }), stored);
});

test("TC-SUP-002 every observer of a conversation is told, in order, and a failure is not swallowed", async () => {
  const told = [];
  const participants = { list: () => ["a", "b"].map((name) => ({ name, impl: { onInboundMessage: async (_tx, message) => void told.push([name, message.conversationId]) } })) };
  await tellObservers(participants, (observer) => observer.onInboundMessage({}, { workspaceId: WS, conversationId: ID }));
  assert.deepEqual(told, [["a", ID], ["b", ID]]);
  await assert.rejects(tellObservers(participants, async () => Promise.reject(new Error("no"))), /no/);
});
