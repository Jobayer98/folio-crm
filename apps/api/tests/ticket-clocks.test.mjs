import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { TicketClosing } from "../dist/support/closing.js";
import { TicketTargets } from "../dist/support/targets.js";
import { suspend } from "./stack.mjs";
import { T, mailOf, startTickets } from "./ticket-stack.mjs";

const W = "/api/v1/workspaces/{workspaceId}";
const week = (startMinute, endMinute) => [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute, endMinute }));
const iso = (value) => value && new Date(value).toISOString();

// Targets in business hours on a real database whose clock the test sets. The workspace is in Berlin and works Monday to
// Friday, 9 to 17; every moment is written in UTC and was worked out by hand (Berlin is an hour ahead in winter, two in
// summer, and changed on Sunday 29 March 2026).
test("TC-SUP-003 targets, business hours, warnings and closing", async (t) => {
  const stack = await startTickets(t, "folio_ticket_clocks_test", { clock: true });
  const { admin, app, people, members, ws, teams, one, contact, ask, ok, refused, create, read, change, row, list, count, consume, setClock, adminSession, waiting, redisCommand } = stack;
  const { Olive, Ada, Mina, Rae, Sol } = people;
  const { connect, inbox, letter, receive, conversationOf } = mailOf(stack);
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const targets = app.get(TicketTargets);
  const closing = app.get(TicketClosing);
  await admin.query("update workspaces set timezone = 'Europe/Berlin'");
  const rita = await contact("Rita", members.Rae);

  // A conversation for the answers, from before the clock is set.
  const sales = await connect("sales");
  await inbox("Sales", sales, ["Rae"]);
  const first = letter(sales, "rita@client.test", { subject: "Lamp" });
  await receive(sales, first);
  const conversationId = await conversationOf(first);
  const from = (sent) => receive(sales, letter(sales, sent ? sales.address : "rita@client.test", { inReplyTo: first.rfcMessageId, sent, to: [{ address: sent ? "rita@client.test" : sales.address }] }));

  const settings = async () => ok(await ask(Olive, "GET", T.settings));
  const saveTargets = async (as, values, expectedVersion) =>
    ask(as, "PUT", T.targets, {
      body: {
        expectedVersion: expectedVersion ?? (await settings()).policy.version,
        targets: Object.entries(values).map(([priority, [firstResponseMinutes, resolutionMinutes]]) => ({ priority, firstResponseMinutes, resolutionMinutes })),
      },
    });
  const saveHours = async (as, days, holidays = [], expectedVersion) => ask(as, "PUT", T.hours, { body: { expectedVersion: expectedVersion ?? (await settings()).businessHours.version, days, holidays } });
  const reworked = () => consume("support.business-hours-changed", "support.hours-changed");
  const usual = { LOW: [null, null], NORMAL: [120, 240], HIGH: [null, 480], URGENT: [60, 120] };
  const ticketAt = async (moment, body = {}) => {
    await setClock(moment);
    return create(Olive, { subject: `At ${moment}`, requesterContactId: rita, ...body });
  };
  const due = (ticket) => [ticket.firstResponse?.dueAt ?? null, ticket.resolution?.dueAt ?? null];
  /** What was told about a ticket: kind and member, in order. */
  const told = async (ticketId) => {
    const names = Object.fromEntries(Object.entries(members).map(([name, id]) => [id, name]));
    const { rows } = await admin.query("select kind, recipient_membership_id as id, item_count from notifications where subject_id = $1", [ticketId]);
    return rows.map((each) => `${each.kind} ${names[each.id]} ${each.item_count}`).sort();
  };
  const missed = async (ticketId) => (await admin.query(`select "to", actor_kind from ticket_events where ticket_id = $1 and type = 'TARGET_MISSED' order by position`, [ticketId])).rows.map((event) => [event.to, event.actor_kind]);

  await t.test("AC-SUP-011 only Owners and Admins read and change targets and hours", async () => {
    await setClock("2026-03-02T08:00:00Z");
    for (const as of [Mina, Rae, Sol]) {
      refused(await ask(as, "GET", T.settings), 403, "FORBIDDEN");
      refused(await saveTargets(as, usual, 0), 403, "FORBIDDEN");
      refused(await saveHours(as, week(540, 1020), [], 0), 403, "FORBIDDEN");
    }
    assert.equal(await count("select count(*) from sla_policies"), 0);
    assert.deepEqual(await settings(), {
      policy: { version: 0, targets: ["LOW", "NORMAL", "HIGH", "URGENT"].map((priority) => ({ priority, firstResponseMinutes: null, resolutionMinutes: null })) },
      businessHours: { version: 0, days: [], holidays: [] },
      timezone: "Europe/Berlin",
    });
    ok(await saveTargets(Ada, usual));
    const without = await ticketAt("2026-03-02T09:00:00Z");
    assert.deepEqual([without.firstResponse, without.resolution], [null, null], "nothing counts without business hours");
    ok(await saveHours(Olive, week(540, 1020)));
    await reworked();
  });

  await t.test("TC-SUP-003 settings: a stale version, wrong values, the same values again, and the audit log", async () => {
    refused(await saveTargets(Olive, usual, 0), 409, "VERSION_CONFLICT");
    refused(await saveHours(Olive, week(540, 1020), [], 0), 409, "VERSION_CONFLICT");
    for (const values of [{ ...usual, LOW: [0, null] }, { ...usual, LOW: [null, 60_001] }, { ...usual, LOW: [1.5, null] }, { LOW: [1, 1] }]) refused(await saveTargets(Olive, values), 400, "INVALID_INPUT");
    for (const [days, holidays] of [[[], []], [[...week(540, 1020), { weekday: 1, startMinute: 0, endMinute: 60 }], []], [[{ weekday: 1, startMinute: 600, endMinute: 600 }], []], [week(540, 1020), ["2026-02-30"]], [week(540, 1020), ["2026-05-01", "2026-05-01"]]]) {
      refused(await saveHours(Olive, days, holidays), 400, "INVALID_INPUT");
    }
    const before = await settings();
    ok(await saveTargets(Olive, usual));
    ok(await saveHours(Olive, week(540, 1020)));
    assert.deepEqual(await settings(), before);
    assert.equal(await count("select count(*) from audit_logs where action = 'sla.changed'"), 2, "one for each save that changed something");
    const races = await Promise.all([saveTargets(Olive, { ...usual, LOW: [5, 5] }, 1), saveTargets(Ada, { ...usual, LOW: [6, 6] }, 1)]);
    assert.deepEqual(races.map(({ status }) => status).sort(), [200, 409]);
    ok(await saveTargets(Olive, usual));
  });

  await t.test("AC-SUP-005 due times over a night and a weekend", async () => {
    const thursday = await ticketAt("2026-06-11T14:00:00Z");
    assert.deepEqual(due(thursday), ["2026-06-12T08:00:00.000Z", "2026-06-12T10:00:00.000Z"]);
    const stored = await row(thursday.id);
    assert.deepEqual([iso(stored.first_response_warn_at), iso(stored.resolution_warn_at), iso(stored.next_alert_at)], ["2026-06-12T07:36:00.000Z", "2026-06-12T09:12:00.000Z", "2026-06-12T07:36:00.000Z"]);
    assert.equal(due(await ticketAt("2026-06-12T14:00:00Z"))[1], "2026-06-15T10:00:00.000Z", "Friday 16:00 to Monday 12:00");
    assert.equal(due(await ticketAt("2026-06-13T12:00:00Z"))[1], "2026-06-15T11:00:00.000Z", "a Saturday counts from Monday 9:00");
    assert.deepEqual(due(await ticketAt("2026-06-11T14:00:00Z", { priority: "HIGH" })), [null, "2026-06-12T14:00:00.000Z"], "no first response target");
  });

  await t.test("AC-SUP-005 a closed day is skipped, and the clock change keeps the office's clock time", async () => {
    ok(await saveHours(Olive, week(540, 1020), ["2026-06-15"]));
    assert.equal(due(await ticketAt("2026-06-12T14:00:00Z"))[1], "2026-06-16T10:00:00.000Z");
    assert.equal(due(await ticketAt("2026-03-27T15:00:00Z"))[1], "2026-03-30T10:00:00.000Z", "Friday 16:00 to Monday 12:00, an hour shorter");
    // Open on the Sunday itself from 1:00 to 5:00: three hours pass, and the fourth is Monday's first.
    ok(await saveHours(Olive, [...week(540, 1020), { weekday: 7, startMinute: 60, endMinute: 300 }]));
    assert.equal(due(await ticketAt("2026-03-29T00:00:00Z"))[1], "2026-03-30T08:00:00.000Z");
    // In autumn the same four clock hours last five.
    assert.equal(due(await ticketAt("2026-10-24T23:00:00Z", { priority: "HIGH" }))[1], "2026-10-26T11:00:00.000Z");
    ok(await saveHours(Olive, week(540, 1020)));
    await reworked();
    await admin.query("update tickets set next_alert_at = null, first_response_due_at = null, first_response_warn_at = null, resolution_due_at = null, resolution_warn_at = null, first_response_running_since = null, resolution_running_since = null, status = 'CLOSED', resolved_at = now(), closed_at = now()");
  });

  await t.test("AC-SUP-006 the resolution clock rests in PENDING, over a night, and stops when solved", async () => {
    const { id } = await ticketAt("2026-06-15T07:00:00Z", { assigneeMembershipId: members.Rae });
    await setClock("2026-06-15T09:00:00Z");
    const paused = ok(await change(Rae, id, { status: "PENDING" }));
    assert.deepEqual(paused.resolution, { state: "PAUSED", targetMinutes: 240, usedSeconds: 7200, dueAt: null, breachedAt: null });
    assert.equal(paused.firstResponse.state, "RUNNING", "nobody has answered yet");
    await setClock("2026-06-16T08:00:00Z");
    assert.equal((await read(Rae, id)).ticket.resolution.usedSeconds, 7200);
    const open = ok(await change(Rae, id, { status: "OPEN" }));
    assert.equal(open.resolution.dueAt, "2026-06-16T10:00:00.000Z");
    await setClock("2026-06-16T09:30:00Z");
    assert.equal((await read(Rae, id)).ticket.resolution.usedSeconds, 12_600);
    const solved = ok(await change(Rae, id, { status: "RESOLVED" })).resolution;
    assert.deepEqual(solved, { state: "STOPPED", targetMinutes: 240, usedSeconds: 12_600, dueAt: null, breachedAt: null });
  });

  await t.test("AC-SUP-006 TM-181 clients cannot set a clock", async () => {
    const { id } = await ticketAt("2026-06-17T07:00:00Z");
    const before = await row(id);
    for (const body of [{ resolutionDueAt: "2030-01-01T00:00:00Z" }, { resolution: { usedSeconds: 0 } }, { firstRespondedAt: "2026-06-17T07:00:00Z" }, { resolution_breached_at: null }, { createdAt: "2020-01-01T00:00:00Z" }]) {
      refused(await change(Olive, id, body), 400, "INVALID_INPUT");
      refused(await ask(Olive, "POST", T.tickets, { body: { subject: "x", requesterContactId: rita, ...body } }), 400, "INVALID_INPUT");
    }
    assert.deepEqual(await row(id), before);
  });

  await t.test("AC-SUP-006 the first response runs in PENDING until the answer; the customer's reply goes on with the time left", async () => {
    await setClock("2026-06-22T07:00:00Z");
    const { id } = ok(await ask(Rae, "POST", T.fromConversation, { values: { conversationId }, body: { assigneeMembershipId: members.Rae } }), 201);
    await setClock("2026-06-22T07:30:00Z");
    ok(await change(Rae, id, { status: "PENDING" }));
    await setClock("2026-06-22T08:00:00Z");
    await from(true);
    const answered = (await read(Rae, id)).ticket;
    assert.deepEqual([answered.status, answered.firstRespondedAt], ["PENDING", "2026-06-22T08:00:00.000Z"]);
    assert.deepEqual(answered.firstResponse, { state: "STOPPED", targetMinutes: 120, usedSeconds: 3600, dueAt: null, breachedAt: null });
    await setClock("2026-06-22T08:30:00Z");
    ok(await change(Rae, id, { status: "RESOLVED" }));
    await setClock("2026-06-23T08:00:00Z");
    await from(false);
    const again = (await read(Rae, id)).ticket;
    assert.deepEqual([again.status, again.resolution.usedSeconds, again.resolution.dueAt, again.firstResponse.state], ["OPEN", 1800, "2026-06-23T11:30:00.000Z", "STOPPED"]);
    ok(await change(Rae, id, { status: "RESOLVED" }));
    ok(await change(Rae, id, { status: "CLOSED" }));
  });

  await t.test("AC-SUP-007 at 80% and at the miss the assignee and the team's manager hear once, also with the job run twice at once", async () => {
    const { id } = await ticketAt("2026-06-24T07:00:00Z", { assigneeMembershipId: members.Rae, teamId: teams.north });
    const rounds = () => Promise.all([targets.round(), targets.round(), targets.round()]);
    await setClock("2026-06-24T08:35:59.999Z");
    await rounds();
    assert.deepEqual(await told(id), []);
    await setClock("2026-06-24T08:36:00Z");
    await rounds();
    const warning = ["SLA_WARNING Mina 1", "SLA_WARNING Rae 1"];
    assert.deepEqual(await told(id), warning);
    await rounds();
    assert.deepEqual(await told(id), warning);
    await setClock("2026-06-24T08:59:59.999Z");
    await rounds();
    assert.deepEqual(await told(id), warning);
    await setClock("2026-06-24T09:00:00Z");
    assert.equal((await read(Rae, id)).ticket.firstResponse.breachedAt, "2026-06-24T09:00:00.000Z", "shown before the job comes");
    await rounds();
    await rounds();
    const breach = ["SLA_BREACHED Mina 1", "SLA_BREACHED Rae 1"];
    assert.deepEqual(await told(id), [...breach, ...warning]);
    assert.equal(iso((await row(id)).first_response_breached_at), "2026-06-24T09:00:00.000Z");
    assert.deepEqual(await missed(id), [["FIRST_RESPONSE", "SYSTEM"]]);
    // The other clock has a warning of its own: 192 of its 240 minutes.
    await setClock("2026-06-24T10:12:00Z");
    await rounds();
    assert.equal(await count("select count(*) from notifications where subject_id = $1 and kind = 'SLA_WARNING'", [id]), 4);

    const mine = ok(await ask(Rae, "GET", `${W}/me/notifications`)).filter((entry) => entry.subject.id === id);
    assert.equal(mine.length, 3);
    assert.match(JSON.stringify(mine[0].subject), /T-\d+ At 2026-06-24/);

    await setClock("2026-06-24T10:30:00Z");
    const solved = ok(await change(Rae, id, { status: "RESOLVED" }));
    assert.deepEqual([solved.firstResponse.breachedAt, solved.resolution.breachedAt], ["2026-06-24T09:00:00.000Z", null]);
    await setClock("2026-06-25T10:00:00Z");
    await rounds();
    assert.equal((await told(id)).length, 6, "a solved ticket is missed no more");
    ok(await change(Rae, id, { status: "CLOSED" }));
    assert.equal((await read(Rae, id)).ticket.firstResponse.breachedAt, "2026-06-24T09:00:00.000Z", "the miss outlives the solution");
  });

  await t.test("AC-SUP-007 who hears: one notice for a manager who has the ticket, none for who left, turned it off, or nobody", async () => {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, true)", [ws.id, teams.north, members.Gus]);
    const both = await ticketAt("2026-06-29T07:00:00Z", { assigneeMembershipId: members.Mina, teamId: teams.north, priority: "HIGH" });
    const nobody = await create(Olive, { subject: "Nobody's", requesterContactId: rita, priority: "HIGH" });
    const quiet = await create(Olive, { subject: "Quiet", requesterContactId: rita, priority: "HIGH", assigneeMembershipId: members.Rae });
    await admin.query("insert into notification_preferences (workspace_id, membership_id, kind, enabled) values ($1, $2, 'SLA_WARNING', false)", [ws.id, members.Rae]);
    // 384 of 480 minutes: 15:24.
    await setClock("2026-06-29T13:24:00Z");
    await targets.round();
    assert.deepEqual([await told(both.id), await told(nobody.id), await told(quiet.id)], [["SLA_WARNING Mina 1"], [], []]);
    // Both moments had passed before anybody looked: only the miss is news, and it happened at 17:00.
    const late = await ticketAt("2026-06-30T07:00:00Z", { assigneeMembershipId: members.Sol, priority: "URGENT" });
    await setClock("2026-07-01T09:00:00Z");
    await targets.round();
    assert.deepEqual(await told(late.id), ["SLA_BREACHED Sol 1", "SLA_BREACHED Sol 1"]);
    const stored = await row(late.id);
    assert.deepEqual([iso(stored.first_response_breached_at), iso(stored.resolution_breached_at), stored.first_response_warned_at], ["2026-06-30T08:00:00.000Z", "2026-06-30T09:00:00.000Z", null]);
    assert.equal(iso((await row(nobody.id)).resolution_breached_at), "2026-06-29T15:00:00.000Z", "recorded although nobody heard");
    await admin.query("delete from notification_preferences");
    await admin.query("delete from team_members where membership_id = $1", [members.Gus]);
  });

  await t.test("BR-SUP-004 a miss the solution ends before the job looks is recorded without a notice", async () => {
    const { id } = await ticketAt("2026-07-02T07:00:00Z", { assigneeMembershipId: members.Rae, priority: "URGENT" });
    await setClock("2026-07-02T09:30:00Z");
    ok(await change(Rae, id, { status: "RESOLVED" }));
    await targets.round();
    assert.deepEqual([await told(id), await missed(id)], [[], [["FIRST_RESPONSE", "SYSTEM"], ["RESOLUTION", "SYSTEM"]]]);
    assert.equal(iso((await row(id)).resolution_breached_at), "2026-07-02T09:00:00.000Z");
  });

  await t.test("BR-SUP-004 TM-181 the database keeps a recorded miss and warning, whoever writes", async () => {
    const { id } = await ticketAt("2026-07-03T07:00:00Z", { assigneeMembershipId: members.Rae, priority: "URGENT" });
    await setClock("2026-07-03T07:48:00Z");
    await targets.round();
    await setClock("2026-07-03T09:00:00Z");
    await targets.round();
    for (const column of ["first_response_breached_at", "resolution_breached_at", "first_response_warned_at"]) {
      for (const value of ["null", "now()"]) {
        await assert.rejects(admin.query(`update tickets set ${column} = ${value} where id = $1`, [id]), (error) => error.code === "23514" && error.constraint === "tickets_clock_history", `${column} = ${value}`);
      }
    }
    await admin.query("update tickets set subject = 'Something else' where id = $1", [id]);
    // A priority without targets takes the targets away, never the misses.
    const moved = ok(await change(Rae, id, { priority: "LOW" }));
    assert.deepEqual([moved.firstResponse, moved.resolution], [null, null]);
    const stored = await row(id);
    assert.ok(stored.first_response_breached_at && stored.resolution_breached_at);
    assert.equal(stored.next_alert_at, null);
    await setClock("2026-07-03T09:30:00Z");
    const back = ok(await change(Rae, id, { priority: "NORMAL" }));
    assert.equal(back.resolution.breachedAt, "2026-07-03T09:00:00.000Z");
    await targets.round();
    assert.equal((await told(id)).filter((entry) => entry.startsWith("SLA_BREACHED")).length, 2, "no second notice for a target already missed");
  });

  await t.test("BR-SUP-003 another priority counts its targets from the start, and new targets leave open tickets alone", async () => {
    const { id } = await ticketAt("2026-07-06T07:00:00Z");
    await setClock("2026-07-06T07:30:00Z");
    assert.deepEqual(due(ok(await change(Olive, id, { priority: "URGENT" }))), ["2026-07-06T08:00:00.000Z", "2026-07-06T09:00:00.000Z"]);
    ok(await saveTargets(Olive, { ...usual, URGENT: [30, 60] }));
    assert.deepEqual(due((await read(Olive, id)).ticket), ["2026-07-06T08:00:00.000Z", "2026-07-06T09:00:00.000Z"]);
    assert.deepEqual(due(await create(Olive, { subject: "Newer", requesterContactId: rita, priority: "URGENT" })), ["2026-07-06T08:00:00.000Z", "2026-07-06T08:30:00.000Z"]);
    ok(await saveTargets(Olive, usual));
  });

  await t.test("BR-SUP-003 new hours and a new time zone move open tickets, and leave paused and closed ones", async () => {
    const open = await ticketAt("2026-07-13T07:00:00Z", { assigneeMembershipId: members.Rae });
    const paused = await create(Olive, { subject: "Paused", requesterContactId: rita, assigneeMembershipId: members.Rae });
    await setClock("2026-07-13T08:00:00Z");
    ok(await change(Rae, paused.id, { status: "PENDING" }));
    assert.deepEqual(due(open), ["2026-07-13T09:00:00.000Z", "2026-07-13T11:00:00.000Z"]);
    // Open from 12 to 17 now: the morning never counted.
    ok(await saveHours(Olive, week(720, 1020)));
    // Before the change reaches the ticket, its old due time passes; the job already goes by the new hours.
    await setClock("2026-07-13T09:00:00Z");
    await targets.round();
    assert.deepEqual([await told(open.id), await missed(open.id)], [[], []]);
    await reworked();
    const moved = ["2026-07-13T12:00:00.000Z", "2026-07-13T14:00:00.000Z"];
    assert.deepEqual(due((await read(Rae, open.id)).ticket), moved);
    assert.deepEqual(due((await read(Rae, paused.id)).ticket), [moved[0], null]);
    assert.equal((await read(Rae, paused.id)).ticket.resolution.usedSeconds, 3600, "time already counted stays");
    const stored = await row(open.id);
    assert.deepEqual([iso(stored.first_response_warn_at), iso(stored.next_alert_at)], ["2026-07-13T11:36:00.000Z", "2026-07-13T11:36:00.000Z"]);

    const { version } = await one("select version from workspaces where id = $1", [ws.id]);
    ok(await ask(Olive, "PATCH", W, { body: { expectedVersion: version, timezone: "America/New_York" } }));
    assert.equal(await consume("tenancy.workspace-timezone-changed", "support.timezone-changed"), 1);
    assert.deepEqual(due((await read(Rae, open.id)).ticket), ["2026-07-13T18:00:00.000Z", "2026-07-13T20:00:00.000Z"]);
    ok(await ask(Olive, "PATCH", W, { body: { expectedVersion: version + 1, timezone: "Europe/Berlin" } }));
    await consume("tenancy.workspace-timezone-changed", "support.timezone-changed");
    ok(await saveHours(Olive, week(540, 1020)));
    await reworked();
    assert.deepEqual(due((await read(Rae, open.id)).ticket), ["2026-07-13T09:00:00.000Z", "2026-07-13T11:00:00.000Z"]);
  });

  await t.test("BR-SUP-003 a ticket made while the hours change ends up with the new ones", async () => {
    await setClock("2026-07-20T07:00:00Z");
    const gate = await adminSession();
    await gate.query("begin");
    // A ticket's first history entry waits here, after its due time was worked out by the old hours.
    await gate.query("lock table ticket_events in exclusive mode");
    const making = create(Olive, { subject: "In between", requesterContactId: rita });
    await waiting(1);
    const saving = saveHours(Olive, week(720, 1020));
    await waiting(2);
    await gate.query("commit");
    const made = await making;
    assert.equal(due(made)[0], "2026-07-20T09:00:00.000Z");
    ok(await saving);
    await reworked();
    assert.equal(due((await read(Olive, made.id)).ticket)[0], "2026-07-20T12:00:00.000Z");
    ok(await saveHours(Olive, week(540, 1020)));
    await reworked();
  });

  await t.test("AC-SUP-009 time left: what was missed, then the least time, then those without a running target", async () => {
    await admin.query("update tickets set status = 'CLOSED', resolved_at = now(), closed_at = now(), first_response_running_since = null, resolution_running_since = null, first_response_due_at = null, resolution_due_at = null, first_response_warn_at = null, resolution_warn_at = null, next_alert_at = null where status <> 'CLOSED'");
    const plain = await ticketAt("2026-07-27T07:00:00Z", { priority: "LOW", subject: "No target" });
    const normal = await ticketAt("2026-07-27T07:10:00Z", { subject: "Normal" });
    const urgent = await ticketAt("2026-07-27T08:00:00Z", { priority: "URGENT", subject: "Urgent" });
    const high = await ticketAt("2026-07-27T08:20:00Z", { priority: "HIGH", subject: "High" });
    const pending = await ticketAt("2026-07-27T08:30:00Z", { priority: "HIGH", subject: "Paused", assigneeMembershipId: members.Rae });
    ok(await change(Rae, pending.id, { status: "PENDING" }));
    await setClock("2026-07-27T09:05:00Z");
    // Due: urgent 11:00 (passed), normal 11:10, high 16:20 plus the eighth hour on Tuesday.
    const order = [urgent, normal, high, pending, plain].map(({ id }) => id);
    assert.deepEqual((await list(Olive, "?sort=timeLeft")).data.map(({ id }) => id), order);
    const paged = [];
    let cursor = "";
    do {
      const page = await list(Olive, `?sort=timeLeft&limit=1${cursor}`);
      assert.equal(page.total, 5);
      paged.push(...page.data.map(({ id }) => id));
      cursor = page.nextCursor ? `&cursor=${page.nextCursor}` : "";
    } while (cursor);
    assert.deepEqual(paged, order);
  });

  await t.test("AC-SUP-004 a RESOLVED ticket closes at seven days to the moment, not before", async () => {
    const { id } = await ticketAt("2026-08-03T08:00:00Z", { assigneeMembershipId: members.Rae });
    await setClock("2026-08-03T09:00:00.123Z");
    const solved = ok(await change(Rae, id, { status: "RESOLVED" }));
    assert.equal(solved.closesAt, "2026-08-10T09:00:00.123Z");
    await setClock("2026-08-10T09:00:00.122Z");
    await closing.round();
    assert.equal((await row(id)).status, "RESOLVED");
    await setClock("2026-08-10T09:00:00.123Z");
    await closing.round();
    const closed = await row(id);
    assert.deepEqual([closed.status, iso(closed.closed_at), iso(closed.resolved_at)], ["CLOSED", "2026-08-10T09:00:00.123Z", "2026-08-03T09:00:00.123Z"]);
  });

  await t.test("BR-SUP-004 while the workspace is suspended a miss is recorded and nobody is told", async () => {
    const { id } = await ticketAt("2026-08-12T07:00:00Z", { assigneeMembershipId: members.Rae, priority: "URGENT" });
    await suspend(admin, ws.id);
    await setClock("2026-08-12T10:00:00Z");
    await targets.round();
    assert.deepEqual([await told(id), (await missed(id)).length], [[], 2]);
  });
});
