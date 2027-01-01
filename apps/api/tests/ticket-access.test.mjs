import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { T, startTickets } from "./ticket-stack.mjs";

const tables = ["tickets", "ticket_events", "ticket_number_sequences", "ticket_inboxes", "sla_policies", "business_hours"];

// Who sees and changes which ticket, what may be stored, and how numbers are given, on a real database as the app's role.
test("TC-SUP-002 tickets: visibility, input, numbers and history", async (t) => {
  const stack = await startTickets(t, "folio_ticket_access_test");
  const { admin, appRole, people, members, ws, other, teams, one, contact, ask, ok, refused, create, read, change, row, list, count, redisCommand } = stack;
  const { Olive, Ada, Mina, Max, Rae, Otto, Sol, Gus, Otis } = people;
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const raes = await contact("Rita Rae", members.Rae);
  const ottos = await contact("Oscar Otto", members.Otto);
  const foreign = await contact("Fay Foreign", other.memberships[0], { workspaceId: other.id });

  // One ticket for each way to see one. Who should is worked out from BR-SUP-005, by hand.
  const byContact = await create(Olive, { subject: "Seen through the contact", requesterContactId: raes });
  const byTeam = await create(Olive, { subject: "Seen through the team", requesterContactId: ottos, teamId: teams.north });
  const byAssignee = await create(Olive, { subject: "Seen by the assignee", requesterContactId: ottos, assigneeMembershipId: members.Sol });
  const byNobodyElse = await create(Olive, { subject: "Seen through Otto's contact", requesterContactId: ottos });
  const all = [byContact, byTeam, byAssignee, byNobodyElse];
  const sight = {
    Olive: all,
    Ada: all,
    Mina: [byContact, byTeam],
    Rae: [byContact, byTeam],
    Max: [byTeam, byAssignee, byNobodyElse],
    Otto: [byTeam, byAssignee, byNobodyElse],
    Sol: [byAssignee],
  };
  const idsOf = (entries) => entries.map(({ id }) => id).sort();

  await t.test("AC-SUP-008 each role finds exactly its tickets in the list, the total and by ID", async () => {
    for (const [name, seen] of Object.entries(sight)) {
      const found = await list(people[name], "?status=ALL");
      assert.deepEqual(idsOf(found.data), idsOf(seen), name);
      assert.equal(found.total, seen.length, `${name}'s total`);
      const page = await list(people[name], "?status=ALL&limit=1");
      assert.deepEqual([page.data.length, page.total], [1, seen.length], `${name}'s total says nothing of hidden tickets`);
      for (const ticket of all) {
        const answer = await ask(people[name], "GET", T.ticket, { values: { ticketId: ticket.id } });
        if (seen.includes(ticket)) assert.equal(ok(answer).ticket.id, ticket.id);
        else refused(answer, 404, "NOT_FOUND");
      }
    }
  });

  await t.test("AC-SUP-008 filters, sorts and a hidden ticket's change give nothing away", async () => {
    for (const query of [`?assignee=${members.Sol}`, "?sort=timeLeft", "?sort=priority", "?sort=oldest", "?priority=NORMAL", "?assignee=unassigned"]) {
      const found = await list(Mina, query);
      assert.ok(found.data.every(({ id }) => idsOf(sight.Mina).includes(id)), query);
      assert.equal(found.total, found.data.length, query);
    }
    assert.equal((await list(Mina, `?assignee=${members.Sol}`)).total, 0);
    assert.equal((await list(Mina, `?teamId=${teams.south}`)).total, 0);
    assert.equal((await list(Sol, "?teamId=mine")).total, 0, "a member of no team has no team's tickets");
    const before = await row(byNobodyElse.id);
    refused(await change(Mina, byNobodyElse.id, { priority: "URGENT" }), 404, "NOT_FOUND");
    // The version is checked only for those who see the ticket.
    refused(await ask(Mina, "PATCH", T.ticket, { values: { ticketId: byNobodyElse.id }, body: { expectedVersion: 99, priority: "URGENT" } }), 404, "NOT_FOUND");
    assert.deepEqual(await row(byNobodyElse.id), before);
  });

  await t.test("AC-SUP-008 a requester the reader cannot see has no name", async () => {
    const seen = (await read(Rae, byTeam.id)).ticket;
    assert.deepEqual(seen.requester, { id: ottos, name: null, restricted: true });
    assert.equal((await read(Otto, byTeam.id)).ticket.requester.restricted, false);
    assert.equal((await read(Sol, byAssignee.id)).ticket.requester.name, null);
  });

  await t.test("AC-SUP-008 the view follows a change of team, assignee and contact at once", async () => {
    const moving = await create(Olive, { subject: "On the move", requesterContactId: ottos });
    const sees = async (who) => (await ask(who, "GET", T.ticket, { values: { ticketId: moving.id } })).status;
    assert.equal(await sees(Rae), 404);
    ok(await change(Olive, moving.id, { assigneeMembershipId: members.Rae }));
    assert.deepEqual([await sees(Rae), await sees(Mina)], [200, 404], "the assignee's manager is on no team of it");
    // Rae may give away what she sees, and the answer still shows it.
    assert.equal(ok(await change(Rae, moving.id, { assigneeMembershipId: members.Sol })).assignee.membershipId, members.Sol);
    assert.deepEqual([await sees(Rae), await sees(Sol)], [404, 200]);
    ok(await change(Olive, moving.id, { teamId: teams.north }));
    assert.deepEqual([await sees(Rae), await sees(Mina)], [200, 200]);
    await admin.query("delete from team_members where membership_id = $1 and team_id = $2", [members.Rae, teams.north]);
    assert.equal(await sees(Rae), 404, "who leaves the team loses its tickets");
    await admin.query("insert into team_members (workspace_id, team_id, membership_id) values ($1, $2, $3)", [ws.id, teams.north, members.Rae]);
  });

  await t.test("AC-SUP-008 strangers, members who left and another workspace get nothing", async () => {
    refused(await ask(undefined, "GET", T.tickets), 401, "UNAUTHORIZED");
    refused(await ask(Gus, "GET", T.tickets), 404, "NOT_FOUND");
    refused(await ask(Otis, "GET", T.ticket, { values: { ticketId: byContact.id } }), 404, "NOT_FOUND");
    // The ticket's ID in a workspace of the caller's own.
    const own = { workspaceId: other.id };
    refused(await ask(Otis, "GET", T.ticket, { values: { ...own, ticketId: byContact.id } }), 404, "NOT_FOUND");
    refused(await ask(Otis, "PATCH", T.ticket, { values: { ...own, ticketId: byContact.id }, body: { expectedVersion: 1, subject: "Mine" } }), 404, "NOT_FOUND");
    const empty = await ask(Otis, "GET", T.tickets, { values: own, query: "?status=ALL" });
    assert.deepEqual([empty.body.data, empty.body.total], [[], 0]);
    for (const body of [{ requesterContactId: raes }, { requesterContactId: foreign, teamId: teams.north }, { requesterContactId: foreign, assigneeMembershipId: members.Rae }]) {
      const answer = await ask(Otis, "POST", T.tickets, { values: own, body: { subject: "Across", ...body } });
      assert.ok([400, 404].includes(answer.status), JSON.stringify(answer.body));
    }
    assert.equal(await count("select count(*) from tickets where workspace_id = $1", [other.id]), 0);
  });

  await t.test("AC-SUP-001 a ticket without a requester, subject or known priority is refused by field", async () => {
    const good = { subject: "Broken lamp", requesterContactId: raes };
    const before = await count("select count(*) from tickets");
    for (const [body, field] of [
      [{ subject: "Broken lamp" }, "requesterContactId"],
      [{ ...good, requesterContactId: null }, "requesterContactId"],
      [{ requesterContactId: raes }, "subject"],
      [{ ...good, subject: "   " }, "subject"],
      [{ ...good, subject: "x".repeat(201) }, "subject"],
      [{ ...good, subject: "two\nlines" }, "subject"],
      [{ ...good, priority: "HUGE" }, "priority"],
      [{ ...good, category: "NO_SUCH" }, "category"],
      [{ ...good, teamId: randomUUID() }, "teamId"],
    ]) {
      const answer = await ask(Olive, "POST", T.tickets, { body });
      refused(answer, 400, "INVALID_INPUT");
      assert.ok(answer.body.error.fieldErrors?.[field] ?? answer.body.error.details?.[field], `${field}: ${JSON.stringify(answer.body)}`);
    }
    // BR-SUP-007: nobody inactive.
    assert.equal((await ask(Olive, "POST", T.tickets, { body: { ...good, assigneeMembershipId: members.Gus } })).status, 400);
    refused(await ask(Rae, "POST", T.tickets, { body: { ...good, requesterContactId: ottos } }), 404, "NOT_FOUND");
    await admin.query("update contacts set archived_at = now() where id = $1", [raes]);
    refused(await ask(Olive, "POST", T.tickets, { body: good }), 409, "CONTACT_ARCHIVED");
    await admin.query("update contacts set archived_at = null where id = $1", [raes]);
    assert.equal(await count("select count(*) from tickets"), before, "nothing was stored");
    const longest = await create(Rae, { subject: "\u{1F4A1}".repeat(200), requesterContactId: raes, category: "GENERAL" });
    assert.deepEqual([longest.priority, longest.status, longest.category], ["NORMAL", "NEW", "GENERAL"]);
  });

  await t.test("AC-SUP-003 each allowed change is kept with its history, audit entry and event, and no other is made", async () => {
    const ticket = await create(Olive, { subject: "Through every status", requesterContactId: raes });
    const move = (status) => change(Rae, ticket.id, { status });
    for (const status of ["OPEN", "PENDING", "RESOLVED", "CLOSED"]) refused(await move(status), 409, "INVALID_TRANSITION");
    assert.equal(ok(await change(Rae, ticket.id, { assigneeMembershipId: members.Rae })).status, "OPEN", "taking it opens it");
    for (const status of ["NEW", "CLOSED"]) refused(await move(status), 409, "INVALID_TRANSITION");
    ok(await move("PENDING"));
    ok(await move("OPEN"));
    ok(await move("PENDING"));
    const resolved = ok(await move("RESOLVED"));
    assert.equal(new Date(resolved.closesAt) - new Date(resolved.resolvedAt), 7 * 86_400_000);
    for (const status of ["OPEN", "PENDING", "NEW"]) refused(await move(status), 409, "INVALID_TRANSITION");
    const closed = ok(await move("CLOSED"));
    assert.ok(closed.closedAt);
    for (const body of [{ status: "OPEN" }, { subject: "Again" }, { assigneeMembershipId: null }, { priority: "LOW" }]) refused(await change(Olive, ticket.id, body), 409, "TICKET_CLOSED");
    const { events } = await read(Rae, ticket.id);
    assert.deepEqual(
      events.reverse().map(({ type, from, to, actorKind, actorName }) => [type, from, to, actorKind, actorName]),
      [
        ["CREATED", null, "NEW", "MEMBER", "Olive"],
        ["ASSIGNED", null, members.Rae, "MEMBER", "Rae"],
        ["STATUS_CHANGED", "NEW", "OPEN", "MEMBER", "Rae"],
        ["STATUS_CHANGED", "OPEN", "PENDING", "MEMBER", "Rae"],
        ["STATUS_CHANGED", "PENDING", "OPEN", "MEMBER", "Rae"],
        ["STATUS_CHANGED", "OPEN", "PENDING", "MEMBER", "Rae"],
        ["STATUS_CHANGED", "PENDING", "RESOLVED", "MEMBER", "Rae"],
        ["STATUS_CHANGED", "RESOLVED", "CLOSED", "MEMBER", "Rae"],
      ],
    );
    const audited = (await admin.query("select action, count(*)::int as n from audit_logs where entity_id = $1 group by action order by action", [ticket.id])).rows.map((entry) => [entry.action, entry.n]);
    assert.deepEqual(audited, [["ticket.assigned", 1], ["ticket.created", 1], ["ticket.status-changed", 6]]);
    assert.equal(await count("select count(*) from outbox_events where type = 'support.ticket-status-changed' and payload->>'ticketId' = $1", [ticket.id]), 6);
  });

  await t.test("AC-SUP-003 two members changing one version: one wins, the other is told", async () => {
    const ticket = await create(Olive, { subject: "Contested", requesterContactId: raes });
    const send = (as, priority) => ask(as, "PATCH", T.ticket, { values: { ticketId: ticket.id }, body: { expectedVersion: 1, priority } });
    const answers = await Promise.all([send(Rae, "HIGH"), send(Olive, "URGENT"), send(Ada, "LOW")]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409, 409]);
    assert.ok(answers.filter(({ status }) => status === 409).every(({ body }) => body.error.code === "VERSION_CONFLICT"));
    assert.equal((await row(ticket.id)).version, 2);
    assert.equal(await count("select count(*) from ticket_events where ticket_id = $1", [ticket.id]), 2);
  });

  await t.test("BR-SUP-001 TC-SUP-002 tickets made at once get numbers without a gap or a double, each workspace its own", async () => {
    const highest = async (workspaceId) => (await one("select coalesce(max(number), 0) as n from tickets where workspace_id = $1", [workspaceId])).n;
    const start = await highest(ws.id);
    assert.equal(start, await count("select count(*) from tickets where workspace_id = $1", [ws.id]), "no gap so far, refusals included");
    // One in four fails after it took its number: the number goes to the next ticket.
    await admin.query(`create function refuse_ticket() returns trigger language plpgsql as $$ begin if new.subject = 'Fails' then raise exception 'for the test'; end if; return new; end $$;
      create trigger refuse_ticket after insert on tickets for each row execute function refuse_ticket()`);
    const made = await Promise.all(
      Array.from({ length: 24 }, (_, index) => ask(index % 2 ? Rae : Olive, "POST", T.tickets, { body: { subject: index % 4 === 3 ? "Fails" : `At once ${index}`, requesterContactId: raes } })),
    );
    const elsewhere = await Promise.all(Array.from({ length: 3 }, () => ask(Otis, "POST", T.tickets, { values: { workspaceId: other.id }, body: { subject: "Elsewhere", requesterContactId: foreign } })));
    await admin.query("drop trigger refuse_ticket on tickets; drop function refuse_ticket()");
    const numbers = (answers) => answers.filter(({ status }) => status === 201).map(({ body }) => Number(body.data.number.slice(2))).sort((a, b) => a - b);
    assert.deepEqual(numbers(made), Array.from({ length: 18 }, (_, index) => start + 1 + index));
    assert.deepEqual(numbers(elsewhere), [1, 2, 3]);
  });

  const as = async (settings, query, params, role = appRole) => {
    await role.query("begin");
    try {
      for (const [name, value] of Object.entries(settings)) await role.query("select set_config($1, $2, true)", [name, value]);
      return await role.query(query, params);
    } finally {
      await role.query("rollback");
    }
  };

  await t.test("AC-SUP-008 TM-180 row security keeps each table to its workspace, whatever the query asks", async () => {
    for (const workspaceId of [ws.id, other.id]) {
      await admin.query("insert into sla_policies (workspace_id, priority) values ($1, 'LOW')", [workspaceId]);
      await admin.query(`insert into business_hours (workspace_id, days, holidays) values ($1, '[{"weekday":1,"startMinute":540,"endMinute":1020}]', '[]')`, [workspaceId]);
      const inbox = await one("insert into inboxes (workspace_id, name) values ($1, 'Help') returning id", [workspaceId]);
      await admin.query("insert into ticket_inboxes (workspace_id, inbox_id, enabled) values ($1, $2, false)", [workspaceId, inbox.id]);
    }
    for (const table of tables) {
      const seen = async (settings) => (await as(settings, `select distinct workspace_id from ${table}`)).rows.map((entry) => entry.workspace_id);
      assert.deepEqual(await seen({}), [], `${table} without a workspace`);
      assert.deepEqual(await seen({ "app.workspace_id": ws.id }), [ws.id], table);
      assert.deepEqual(await seen({ "app.workspace_id": other.id }), [other.id], table);
      assert.deepEqual(await seen({ "app.workspace_id": randomUUID() }), [], table);
    }
    const inOther = { "app.workspace_id": other.id };
    assert.equal((await as(inOther, "update tickets set subject = 'Taken' where workspace_id = $1", [ws.id])).rowCount, 0);
    await assert.rejects(as(inOther, "insert into tickets (workspace_id, number, subject, requester_contact_id) values ($1, 900, 'Across', $2)", [ws.id, raes]), /row-level security/);
    await assert.rejects(as(inOther, "update tickets set workspace_id = $1", [ws.id]), /row-level security/);
    await assert.rejects(as(inOther, "insert into ticket_events (workspace_id, ticket_id, position, type, actor_kind) values ($1, $2, 99, 'CREATED', 'SYSTEM')", [ws.id, byContact.id]), /row-level security/);
  });

  await t.test("TC-SUP-002 a ticket refers only to records of its own workspace, also when written directly", async () => {
    for (const [column, value] of [["requester_contact_id", foreign], ["assignee_membership_id", other.memberships[0]], ["previous_ticket_id", (await one("select id from tickets where workspace_id = $1", [other.id])).id]]) {
      await assert.rejects(admin.query(`update tickets set ${column} = $2 where id = $1`, [byContact.id, value]), (error) => error.code === "23503", column);
    }
  });

  await t.test("TC-SUP-002 the app closes tickets but never deletes one, and only adds to the history", async () => {
    const here = { "app.workspace_id": ws.id };
    for (const query of [
      "delete from tickets",
      "delete from ticket_events",
      "update ticket_events set at = now()",
      "delete from ticket_number_sequences",
      "delete from sla_policies",
      "delete from business_hours",
      ...tables.map((table) => `truncate ${table}`),
    ]) await assert.rejects(as(here, query), (error) => error.code === "42501", query);
    const { rows } = await admin.query("select t as name from unnest($1::text[]) t where has_table_privilege('folio_operator', t, 'SELECT, INSERT, UPDATE, DELETE') or has_table_privilege('folio_relay', t, 'SELECT, INSERT, UPDATE, DELETE')", [tables]);
    assert.deepEqual(rows, [], "the console and the relay have no way to a ticket");
  });

  await t.test("TC-SUP-002 each job sees across workspaces only the tickets it is for, and changes none there", async () => {
    await admin.query("update tickets set status = 'RESOLVED', resolved_at = now(), resolution_running_since = null, first_response_running_since = null where id = $1", [byNobodyElse.id]);
    await admin.query("update tickets set next_alert_at = now() - interval '1 minute' where id = $1", [byTeam.id]);
    await admin.query("update tickets set next_alert_at = now() + interval '1 hour' where id = $1", [byAssignee.id]);
    const ids = async (job) => (await as({ "app.system_job": job }, "select id from tickets")).rows.map(({ id }) => id);
    assert.deepEqual(await ids("ticket-close"), [byNobodyElse.id]);
    assert.deepEqual(await ids("ticket-sla"), [byTeam.id]);
    assert.deepEqual(await ids("purge-expired"), []);
    for (const job of ["ticket-close", "ticket-sla"]) {
      assert.equal((await as({ "app.system_job": job }, "update tickets set subject = 'By the job'")).rowCount, 0);
      assert.equal((await as({ "app.system_job": job }, "select 1 from ticket_events")).rowCount, 0);
    }
  });
});
