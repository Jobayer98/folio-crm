import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Merges } from "../dist/customers/merges.js";
import { WorkspaceErasure } from "../dist/platform/public.js";
import { T, startTickets } from "./ticket-stack.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const tables = ["ticket_events", "tickets", "ticket_number_sequences", "ticket_inboxes", "sla_policies", "business_hours"];

// What happens to tickets when their contact is merged and when their workspace is erased.
test("TC-SUP-002 tickets in merges and erasures", async (t) => {
  const stack = await startTickets(t, "folio_ticket_records_test");
  const { admin, app, people, members, ws, other, one, contact, ask, ok, refused, create, read, change, row, count, redisCommand } = stack;
  const { Olive, Rae, Otto, Otis } = people;
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const merges = app.get(Merges);

  const pair = async (table, survivorId, loserId) => {
    const version = async (id) => (await one(`select version from ${table} where id = $1`, [id])).version;
    return { survivorId, loserId, resolution: {}, expectedVersions: { survivor: await version(survivorId), loser: await version(loserId) } };
  };
  const merge = async (kind, survivorId, loserId) => {
    const job = ok(await ask(Olive, "POST", `${W}/${kind}/merge`, { body: await pair(kind, survivorId, loserId), headers: { "Idempotency-Key": randomUUID() } }), 202);
    await merges.run({ workspaceId: ws.id, jobId: job.id });
    const done = ok(await ask(Olive, "GET", `${W}/merges/{jobId}`, { values: { jobId: job.id } }));
    assert.equal(done.status, "COMPLETED");
    return done;
  };
  const undo = (jobId) => ask(Olive, "POST", `${W}/merges/{jobId}/undo`, { values: { jobId } });

  await t.test("BR-SUP-009 a contact merge moves its tickets, closed and missed ones too, and undo puts them back", async () => {
    const [kept, gone] = [await contact("Kept", members.Otto), await contact("Gone", members.Rae)];
    const open = await create(Olive, { subject: "Open", requesterContactId: gone });
    const closed = await create(Olive, { subject: "Closed", requesterContactId: gone, assigneeMembershipId: members.Olive });
    for (const status of ["RESOLVED", "CLOSED"]) ok(await change(Olive, closed.id, { status }));
    await admin.query("update tickets set first_response_breached_at = created_at, first_response_warned_at = created_at where id = $1", [closed.id]);
    const own = await create(Olive, { subject: "The survivor's own", requesterContactId: kept });
    const requesters = async () => Object.fromEntries(await Promise.all([open, closed, own].map(async ({ id, subject }) => [subject, (await row(id)).requester_contact_id])));

    const preview = ok(await ask(Olive, "POST", `${W}/contacts/merge/preview`, { body: { survivorId: kept, loserId: gone } }));
    assert.equal(preview.counts.find((entry) => entry.participant === "support.requesters").count, 2);
    const job = await merge("contacts", kept, gone);
    assert.equal(job.counts.find((entry) => entry.participant === "support.requesters").moved, 2);
    assert.deepEqual(await requesters(), { Open: kept, Closed: kept, "The survivor's own": kept });
    // Who sees the ticket follows the contact: Otto has the survivor.
    assert.equal((await read(Otto, open.id)).ticket.requester.name, "Kept");
    refused(await ask(Rae, "GET", T.ticket, { values: { ticketId: open.id } }), 404, "NOT_FOUND");
    assert.ok((await row(closed.id)).first_response_breached_at);

    ok(await undo(job.id));
    assert.deepEqual(await requesters(), { Open: gone, Closed: gone, "The survivor's own": kept });
    assert.equal((await read(Rae, open.id)).ticket.requester.name, "Gone");
    refused(await ask(Otto, "GET", T.ticket, { values: { ticketId: open.id } }), 404, "NOT_FOUND");
  });

  await t.test("BR-SUP-009 a ticket changed after the merge keeps it from being undone", async () => {
    const [kept, gone] = [await contact("Kept again", members.Rae), await contact("Gone again", members.Rae)];
    const ticket = await create(Rae, { subject: "Worked on", requesterContactId: gone });
    const job = await merge("contacts", kept, gone);
    ok(await change(Rae, ticket.id, { priority: "HIGH" }));
    refused(await undo(job.id), 409, "MERGE_UNDO_CONFLICT");
    assert.equal((await row(ticket.id)).requester_contact_id, kept);
    // The merged contact is archived, so no ticket can be made for it any more.
    refused(await ask(Rae, "POST", T.tickets, { body: { subject: "Too late", requesterContactId: gone } }), 409, "CONTACT_ARCHIVED");
  });

  await t.test("BR-SUP-009 a company merge moves the company of its tickets, and undo puts it back", async () => {
    const company = async (name) => (await one("insert into companies (workspace_id, name, owner_membership_id) values ($1, $2, $3) returning id", [ws.id, name, members.Rae])).id;
    const [kept, gone] = [await company("Atlas"), await company("Atlas Ltd")];
    const buyer = await contact("Buyer", members.Rae, { companyId: gone });
    const ticket = await create(Rae, { subject: "For the company", requesterContactId: buyer });
    assert.equal(ticket.company.id, gone);
    const job = await merge("companies", kept, gone);
    assert.equal((await read(Rae, ticket.id)).ticket.company.name, "Atlas");
    ok(await undo(job.id));
    assert.equal((await row(ticket.id)).company_id, gone);
  });

  await t.test("BR-SUP-009 erasing the workspace removes its tickets, history, numbers and settings, and nobody else's", async () => {
    const foreign = await contact("Fay", other.memberships[0], { workspaceId: other.id });
    const fill = async (as, workspaceId, contactId) => {
      const values = { workspaceId };
      const made = ok(await ask(as, "POST", T.tickets, { values, body: { subject: "To be erased", requesterContactId: contactId } }), 201);
      // A successor, so the order of deletion matters.
      await admin.query("insert into tickets (workspace_id, number, subject, requester_contact_id, previous_ticket_id) select workspace_id, 9000, 'Next', requester_contact_id, id from tickets where id = $1", [made.id]);
      const targets = ["LOW", "NORMAL", "HIGH", "URGENT"].map((priority) => ({ priority, firstResponseMinutes: 60, resolutionMinutes: null }));
      ok(await ask(as, "PUT", T.targets, { values, body: { expectedVersion: 0, targets } }));
      ok(await ask(as, "PUT", T.hours, { values, body: { expectedVersion: 0, days: [{ weekday: 1, startMinute: 540, endMinute: 1020 }], holidays: [] } }));
      const inbox = await one("insert into inboxes (workspace_id, name) values ($1, 'Help') returning id", [workspaceId]);
      ok(await ask(as, "PUT", T.inboxTickets, { values: { workspaceId, inboxId: inbox.id }, body: { expectedVersion: 0, enabled: true, defaultPriority: "LOW", teamId: null } }));
    };
    await fill(Olive, ws.id, await contact("Last", members.Rae));
    await fill(Otis, other.id, foreign);
    const left = async (workspaceId) => Object.fromEntries(await Promise.all(tables.map(async (table) => [table, await count(`select count(*) from ${table} where workspace_id = $1`, [workspaceId])])));
    const before = await left(other.id);
    assert.ok([...Object.values(before), ...Object.values(await left(ws.id))].every((rows) => rows > 0));
    await admin.query("update workspaces set status = 'ERASURE_REQUESTED', erasure_requested_at = now(), erasure_due_at = now() where id = $1", [ws.id]);
    await app.get(WorkspaceErasure).erase(ws.id);
    assert.deepEqual(await left(ws.id), Object.fromEntries(tables.map((table) => [table, 0])));
    assert.equal(await count("select count(*) from workspaces where id = $1", [ws.id]), 0);
    assert.deepEqual(await left(other.id), before);
  });
});
