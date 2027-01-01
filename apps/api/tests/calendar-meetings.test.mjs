import "reflect-metadata";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { Merges } from "../dist/customers/merges.js";
import { HOUR, MINUTE, W, at, startCalendar } from "./calendar-stack.mjs";

// TC-CAL-002 against a real database: what a meeting takes, who sees it, lost updates and outcomes.
test("TC-CAL-002 meetings", async (t) => {
  const calendar = await startCalendar(t, "folio_meetings_test");
  const { admin, user, workspace, count, send, ok, refused, rows, one, team, clearLimits } = calendar;
  const people = {};
  for (const name of ["Olga", "Max", "Rae", "Otto", "Ravi", "Gone", "Otis"]) people[name] = await user(name);
  const { Olga, Max, Rae, Otto, Ravi, Otis } = people;
  const { id, memberships } = await workspace("Fernhill", [
    { user: Olga, role: "OWNER" }, { user: Max, role: "MANAGER" }, { user: Rae, role: "REP" }, { user: Otto, role: "REP" }, { user: Ravi, role: "REP" },
    { user: people.Gone, role: "REP", status: "DEACTIVATED" },
  ]);
  const [olga, max, rae, otto, ravi, gone] = memberships;
  const other = await workspace("Harbour", [{ user: Otis, role: "OWNER" }]);
  const sales = await team(id, "Sales", [[max, true], [rae], [otto]]);
  t.beforeEach(clearLimits);

  const create = (path, body) => send("POST", `${W}/${path}`, { ids: { workspaceId: id }, as: Olga, body });
  const contact = ok(await create("contacts", { firstName: "Priya", lastName: "Shah", email: "Priya@Shah.test", ownerMembershipId: olga }), 201);
  const lead = ok(await create("leads", { lastName: "Lindt", email: "leo@lindt.test", ownerMembershipId: rae }), 201);
  const pipeline = (await one("insert into pipelines (workspace_id, name) values ($1, 'Report') returning id", [id])).id;
  const stage = (await one("insert into pipeline_stages (workspace_id, pipeline_id, name, category, probability, position) values ($1, $2, 'Open', 'OPEN', 10, 1) returning id", [id, pipeline])).id;
  const deal = (await one("insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order) values ($1, $2, $3, 'Annual contract', 100, $4, 1024) returning id", [id, pipeline, stage, rae])).id;
  await admin.query("insert into deal_contacts (workspace_id, deal_id, contact_id, is_primary) values ($1, $2, $3, true)", [id, deal, contact.id]);

  const body = (change = {}) => ({ title: "Quarterly review", startsAt: at(3, 9).toISOString(), endsAt: at(3, 10).toISOString(), timeZone: "Europe/Paris", ...change });
  const schedule = (as, change = {}, options = {}) => send("POST", `${W}/meetings`, { ids: { workspaceId: id }, as, body: body(change), ...options });
  const made = async (as, change) => ok(await schedule(as, change), 201);
  const get = (as, meetingId, workspaceId = id) => send("GET", `${W}/meetings/{meetingId}`, { ids: { workspaceId, meetingId }, as });
  const change = (as, meeting, fields) => send("PATCH", `${W}/meetings/{meetingId}`, { ids: { workspaceId: id, meetingId: meeting.id }, as, body: { expectedVersion: meeting.version, ...fields } });
  const finish = (as, meeting, outcome, expectedVersion = meeting.version) => send("POST", `${W}/meetings/{meetingId}/outcome`, { ids: { workspaceId: id, meetingId: meeting.id }, as, body: { expectedVersion, outcome } });
  const list = (as, query, workspaceId = id) => send("GET", `${W}/meetings`, { ids: { workspaceId }, as, query: `?${new URLSearchParams(query)}` });
  const range = (from, to) => ({ from: from.toISOString(), to: to.toISOString() });
  const audits = async (meetingId) => (await rows("select action from audit_logs where entity_id = $1 order by occurred_at, id", [meetingId])).map(({ action }) => action);
  /** Moves a meeting into the past, as time does. */
  const over = (meeting) => admin.query("update meetings set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = $1", [meeting.id]);

  await t.test("AC-CAL-001 a wrong meeting is refused with the field, and nothing is stored", async () => {
    const end = (minutes) => ({ endsAt: new Date(at(3, 9).getTime() + minutes * MINUTE).toISOString() });
    for (const [field, fields] of [
      ["endsAt", end(-60)], ["endsAt", end(0)], ["endsAt", end(4)], ["endsAt", end(12 * 60 + 1)], ["startsAt", { startsAt: undefined }], ["endsAt", { endsAt: "later" }],
      ["title", { title: "" }], ["title", { title: " " }], ["title", { title: "x".repeat(201) }], ["title", { title: undefined }],
      ["timeZone", { timeZone: "Mars/Base" }], ["timeZone", { timeZone: undefined }], ["location", { location: "x".repeat(501) }], ["notes", { notes: "x".repeat(5001) }],
      ["attendeeMembershipIds", { attendeeMembershipIds: [] }], ["attendeeMembershipIds", { attendeeMembershipIds: Array.from({ length: 21 }, () => randomUUID()) }], ["attendeeMembershipIds", { attendeeMembershipIds: [rae, rae] }],
      ["target", { target: [{ type: "lead", id: lead.id }, { type: "deal", id: deal }] }], ["reminderMinutes", { reminderMinutes: 10 }], ["inviteCustomer", { inviteCustomer: true }],
    ]) {
      const answer = await schedule(Olga, fields);
      refused(answer, 400, "INVALID_INPUT");
      assert.ok(Object.keys(answer.body.error.details).some((key) => key.split(".")[0] === field), `${field} in ${JSON.stringify(answer.body.error.details)}`);
    }
    assert.equal((await schedule(Olga, { leadId: lead.id, dealId: deal })).status, 400, "two records have no way in");
    assert.equal((await schedule(Olga, { attendeeMembershipIds: [olga, gone] })).status, 400, "a member who left");
    assert.equal((await schedule(Olga, { attendeeMembershipIds: [other.memberships[0]] })).status, 400, "another workspace's member");
    assert.ok([400, 404].includes((await schedule(Ravi, { target: { type: "contact", id: contact.id } })).status), "a record the caller cannot see");
    assert.equal(await count("select count(*) from meetings"), 0);
    assert.equal(await count("select count(*) from meeting_attendees"), 0);
  });

  await t.test("AC-CAL-001 the limits themselves are taken: 5 minutes, 12 hours, 20 attendees, the longest texts", async () => {
    const extra = [];
    for (let n = 0; n < 20; n += 1) {
      const person = await user(`Extra ${n}`);
      extra.push((await one("insert into workspace_memberships (workspace_id, user_id, role, status) values ($1, $2, 'REP', 'ACTIVE') returning id", [id, person.id])).id);
    }
    const short = await made(Olga, { startsAt: at(20, 9).toISOString(), endsAt: at(20, 9, 5).toISOString() });
    assert.deepEqual([short.organizerMembershipId, short.attendees.map(({ membershipId }) => membershipId), short.reminderMinutes, short.status, short.version], [olga, [olga], 15, "SCHEDULED", 1]);
    const long = await made(Olga, { startsAt: at(20, 9).toISOString(), endsAt: at(20, 21).toISOString(), title: "x".repeat(200), location: "y".repeat(500), notes: "z".repeat(5000), attendeeMembershipIds: extra, reminderMinutes: 0 });
    assert.deepEqual([long.title.length, long.location.length, long.notes.length, long.attendees.length], [200, 500, 5000, 20]);
    await admin.query("update workspace_memberships set status = 'DEACTIVATED', deactivated_at = now() where id = any($1)", [extra]);
  });

  await t.test("AC-CAL-002 attendees, the organizer and who can see the deal see the meeting; the others only Busy", async () => {
    const meeting = await made(Olga, { title: "Pricing", notes: "Discount 20%", location: "Room 2", target: { type: "deal", id: deal }, attendeeMembershipIds: [otto], inviteCustomer: true });
    const day = range(at(3, 0), at(4, 0));
    const asked = { ...day, memberIds: otto };
    const seen = async (as) => ok(await get(as, meeting.id));
    assert.deepEqual([(await seen(Olga)).targetName, (await seen(Olga)).customer], ["Annual contract", { name: "Priya Shah", email: "Priya@Shah.test" }]);
    // Rae owns the deal and not its contact.
    assert.deepEqual([(await seen(Rae)).targetName, (await seen(Rae)).customer, (await seen(Rae)).notes], ["Annual contract", { name: null, email: null }, "Discount 20%"]);
    // Otto attends and sees neither.
    const attendee = await seen(Otto);
    assert.deepEqual([attendee.title, attendee.targetName, attendee.customer], ["Pricing", null, null]);
    assert.equal((await seen(Max)).targetName, "Annual contract", "the manager of the deal's owner");

    refused(await get(Ravi, meeting.id), 404, "NOT_FOUND");
    refused(await change(Ravi, meeting, { title: "Mine" }), 404, "NOT_FOUND");
    refused(await finish(Ravi, meeting, "CANCELED"), 404, "NOT_FOUND");
    const busy = [{ membershipId: otto, startsAt: at(3, 9).toISOString(), endsAt: at(3, 10).toISOString() }];
    for (const query of [asked, { ...day, teamId: sales }]) {
      const answer = await list(Ravi, query);
      assert.deepEqual([ok(answer), answer.body.busy, answer.body.truncated], [[], busy, false]);
      assert.ok(!/Pricing|Discount|Room 2|Priya|Annual|Olga/.test(JSON.stringify(answer.body)));
    }
    for (const as of [Olga, Rae, Otto, Max]) {
      const answer = await list(as, asked);
      assert.deepEqual([ok(answer).map(({ title }) => title), answer.body.busy], [["Pricing"], []], as.name);
    }
    assert.deepEqual(ok(await list(Ravi, day)), [], "without members it is the caller's own calendar");

    ok(await finish(Otto, meeting, "CANCELED"));
    const answer = await list(Ravi, asked);
    assert.deepEqual([ok(answer), answer.body.busy], [[], []], "a canceled meeting is not busy");
  });

  await t.test("AC-CAL-002 another workspace sees and changes nothing", async () => {
    const meeting = await made(Rae);
    const query = { ...range(at(3, 0), at(4, 0)) };
    assert.equal((await get(Otis, meeting.id)).status, 404);
    assert.equal((await get(Otis, meeting.id, other.id)).status, 404);
    assert.equal((await list(Otis, query)).status, 404);
    assert.deepEqual(ok(await list(Otis, query, other.id)), []);
    const foreign = await list(Otis, { ...query, memberIds: rae }, other.id);
    assert.ok(foreign.status >= 400 || (foreign.body.data.length === 0 && foreign.body.busy.length === 0));
    assert.equal((await list(Otis, { ...query, teamId: sales }, other.id)).status, 404);
    for (const [method, path, sent] of [["PATCH", "", { expectedVersion: 1, title: "x" }], ["POST", "/outcome", { expectedVersion: 1, outcome: "CANCELED" }]]) {
      assert.equal((await send(method, `${W}/meetings/{meetingId}${path}`, { ids: { workspaceId: other.id, meetingId: meeting.id }, as: Otis, body: sent })).status, 404);
    }
    assert.equal((await send("GET", `${W}/meetings/{meetingId}`, { ids: { workspaceId: id, meetingId: meeting.id } })).status, 401);
    assert.equal((await one("select version from meetings where id = $1", [meeting.id])).version, 1);
  });

  await t.test("AC-CAL-002 the list takes what touches the time asked about, and at most 45 days", async () => {
    await made(Ravi, { title: "Before", startsAt: at(40, 8).toISOString(), endsAt: at(40, 9).toISOString() });
    await made(Ravi, { title: "Into", startsAt: at(40, 8, 30).toISOString(), endsAt: at(40, 9, 30).toISOString() });
    await made(Ravi, { title: "From", startsAt: at(40, 10).toISOString(), endsAt: at(40, 11).toISOString() });
    await made(Ravi, { title: "Long", startsAt: at(39, 21, 30).toISOString(), endsAt: at(40, 9, 30).toISOString() });
    assert.deepEqual(ok(await list(Ravi, range(at(40, 9), at(40, 10)))).map(({ title }) => title), ["Long", "Into"]);
    assert.equal((await list(Ravi, range(at(0, 0), at(45, 0)))).status, 200);
    for (const query of [range(at(0, 0), at(46, 0)), range(at(2, 0), at(2, 0)), { from: at(0, 0).toISOString() }, { ...range(at(0, 0), at(1, 0)), memberIds: rae, teamId: sales }, { ...range(at(0, 0), at(1, 0)), memberIds: "x" }]) {
      assert.equal((await send("GET", `${W}/meetings`, { ids: { workspaceId: id }, as: Ravi, query: `?${new URLSearchParams(query)}` })).status, 400, JSON.stringify(query));
    }
  });

  await t.test("AC-CAL-003 two members move one meeting at once: one wins, the other gets the current version", async () => {
    const meeting = await made(Rae, { attendeeMembershipIds: [rae, otto] });
    const to = (hour) => ({ startsAt: at(5, hour).toISOString(), endsAt: at(5, hour + 1).toISOString() });
    const answers = await Promise.all([change(Rae, meeting, to(9)), change(Otto, meeting, to(14))]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 409]);
    const [won, lost] = [answers.find(({ status }) => status === 200), answers.find(({ status }) => status === 409)];
    refused(lost, 409, "VERSION_CONFLICT");
    assert.equal(lost.body.error.details.currentVersion, "2");
    const stored = await one("select * from meetings where id = $1", [meeting.id]);
    assert.deepEqual([stored.version, stored.starts_at.toISOString()], [2, won.body.data.startsAt]);
    assert.deepEqual(await audits(meeting.id), ["meeting.scheduled", "meeting.rescheduled"]);
    refused(await finish(Rae, meeting, "CANCELED"), 409, "VERSION_CONFLICT");
    ok(await change(Otto, won.body.data, to(14)));
  });

  await t.test("TC-CAL-002 BR-CAL-001 a change keeps what it does not name, and attendees come and go", async () => {
    const meeting = await made(Rae, { notes: "Bring numbers", location: "Room 2", target: { type: "lead", id: lead.id } });
    const changed = ok(await change(Rae, meeting, { title: "Review 2", location: null, attendeeMembershipIds: [otto] }));
    assert.deepEqual([changed.title, changed.location, changed.notes, changed.attendees.map(({ name }) => name), changed.startsAt, changed.version], ["Review 2", null, "Bring numbers", ["Otto"], meeting.startsAt, 2]);
    assert.equal(ok(await change(Rae, changed, { title: "Review 2" })).version, 2, "nothing changed is no new version");
    for (const fields of [{}, { startsAt: at(5, 9).toISOString() }, { target: { type: "deal", id: deal } }, { inviteCustomer: false }, { attendeeMembershipIds: [] }]) assert.equal((await change(Rae, changed, fields)).status, 400, JSON.stringify(fields));
    const entry = (await rows("select changes from audit_logs where entity_id = $1 and action = 'meeting.updated'", [meeting.id]))[0].changes;
    assert.deepEqual([entry.addedMembershipIds, entry.removedMembershipIds], [[otto], [rae]]);
    ok(await change(Rae, changed, { notes: "Secret plan" }));
    assert.ok(!JSON.stringify(await rows("select changes from audit_logs where entity_id = $1", [meeting.id])).includes("Secret plan"));
  });

  await t.test("AC-CAL-004 a completed meeting is one activity on its record, also when it is said twice at once", async () => {
    const meeting = await made(Rae, { title: "Kick-off", notes: "Agreed on terms", target: { type: "lead", id: lead.id } });
    for (const outcome of ["COMPLETED", "NO_SHOW"]) refused(await finish(Rae, meeting, outcome), 409, "MEETING_NOT_OVER");
    await over(meeting);
    const answers = await Promise.all([1, 2, 3].map(() => finish(Rae, meeting, "COMPLETED")));
    assert.deepEqual(answers.map(({ status }) => status), [200, 200, 200]);
    assert.ok(answers.every(({ body: { data } }) => data.status === "COMPLETED" && data.version === 2));
    assert.equal(ok(await finish(Rae, meeting, "COMPLETED", 1)).version, 2, "marking again changes nothing, whatever the version");
    const logged = await rows("select * from activities where lead_id = $1", [lead.id]);
    assert.equal(logged.length, 1);
    const { starts_at: startsAt } = await one("select starts_at from meetings where id = $1", [meeting.id]);
    assert.deepEqual([logged[0].type, logged[0].subject, logged[0].description, logged[0].occurred_at, logged[0].author_membership_id], ["MEETING", "Kick-off", "Agreed on terms", startsAt, rae]);
    assert.deepEqual(await audits(meeting.id), ["meeting.scheduled", "meeting.completed"]);
    for (const outcome of ["NO_SHOW", "CANCELED"]) refused(await finish(Rae, meeting, outcome, 2), 409, "INVALID_TRANSITION");
    refused(await change(Rae, { ...meeting, version: 2 }, { title: "Later" }), 409, "INVALID_TRANSITION");
    const timeline = ok(await send("GET", `${W}/timeline`, { ids: { workspaceId: id }, as: Rae, query: `?targetType=lead&targetId=${lead.id}` }));
    assert.ok(JSON.stringify(timeline).includes("Kick-off"));
  });

  await t.test("TC-CAL-002 BR-CAL-003 no-show, canceled and a meeting about nobody log nothing; an attendee who cannot see the record completes it", async () => {
    const before = await count("select count(*) from activities");
    const missed = await made(Rae, { target: { type: "lead", id: lead.id } });
    await over(missed);
    assert.equal(ok(await finish(Rae, missed, "NO_SHOW")).status, "NO_SHOW");
    const canceled = await made(Rae, { target: { type: "lead", id: lead.id } });
    assert.equal(ok(await finish(Rae, canceled, "CANCELED")).status, "CANCELED", "before it began");
    const own = await made(Rae);
    await over(own);
    ok(await finish(Rae, own, "COMPLETED"));
    assert.equal(await count("select count(*) from activities"), before);

    const shared = await made(Rae, { title: "Handover", target: { type: "lead", id: lead.id }, attendeeMembershipIds: [ravi] });
    await over(shared);
    const done = ok(await finish(Ravi, shared, "COMPLETED"));
    assert.deepEqual([done.status, done.targetName], ["COMPLETED", null]);
    assert.equal((await one("select author_membership_id from activities where subject = 'Handover'")).author_membership_id, ravi);
  });

  await t.test("TC-CAL-002 BR-CAL-012 working hours are the member's own, a whole week at a time", async () => {
    const hours = (as, sent) => send(sent ? "PUT" : "GET", `${W}/members/me/availability`, { ids: { workspaceId: id }, as, ...(sent ? { body: sent } : {}) });
    assert.deepEqual(ok(await hours(Max)), { timeZone: "UTC", hours: [] }, "none until the member sets them");
    const week = { timeZone: "Asia/Dhaka", hours: [{ weekday: 1, startMinute: 540, endMinute: 720 }, { weekday: 1, startMinute: 780, endMinute: 1440 }, { weekday: 7, startMinute: 0, endMinute: 60 }] };
    assert.deepEqual(ok(await hours(Max, week)), week);
    assert.deepEqual(ok(await hours(Rae)), { timeZone: "UTC", hours: [] });
    const wrong = (stretches) => hours(Max, { timeZone: "UTC", hours: stretches.map(([weekday, startMinute, endMinute]) => ({ weekday, startMinute, endMinute })) });
    for (const stretches of [[[1, 60, 60]], [[1, 60, 120], [1, 90, 180]], [[1, 60, 120], [1, 120, 180]], [[8, 0, 60]], [[1, 0, 1441]], [0, 1, 2, 3, 4].map((n) => [1, n * 100, n * 100 + 50])]) assert.equal((await wrong(stretches)).status, 400, JSON.stringify(stretches));
    assert.deepEqual(ok(await hours(Max)), week);
    const [one, two] = [{ timeZone: "UTC", hours: [{ weekday: 2, startMinute: 0, endMinute: 60 }] }, { timeZone: "Europe/Paris", hours: [{ weekday: 2, startMinute: 0, endMinute: 60 }, { weekday: 3, startMinute: 0, endMinute: 60 }] }];
    const both = await Promise.all([hours(Max, one), hours(Max, two)]);
    assert.deepEqual(both.map(({ status }) => status), [200, 200]);
    const left = ok(await hours(Max));
    assert.ok([one, two].some((sent) => JSON.stringify(sent) === JSON.stringify(left)), "never a mix of two weeks");
    assert.deepEqual(ok(await hours(Max, { timeZone: "UTC", hours: [] })).hours, []);
  });

  await t.test("TC-CAL-002 BR-CAL-009 a team's booking page is its leaders'; a page of one's own is everybody's", async () => {
    const pages = (as, sent) => send(sent ? "PUT" : "GET", `${W}/booking-pages`, { ids: { workspaceId: id }, as, ...(sent ? { body: { active: true, meetingTypes: [{ name: "Call", durationMinutes: 30, horizonDays: 10 }], ...sent } } : {}) });
    refused(await pages(Rae, { slug: "sales", teamId: sales }), 403, "FORBIDDEN");
    const ours = ok(await pages(Max, { slug: "sales", teamId: sales }));
    const support = await team(id, "Support", [[ravi]]);
    refused(await pages(Max, { slug: "support", teamId: support }), 403, "FORBIDDEN");
    assert.equal((await pages(Otis, { slug: "x", teamId: sales })).status, 404);
    const mine = ok(await pages(Rae, { slug: "rae" }));
    refused(await pages(Otto, { slug: "rae" }), 409, "ADDRESS_TAKEN");
    refused(await pages(Rae, { slug: "rae-2" }), 409, "VERSION_CONFLICT");
    const saves = await Promise.all([pages(Rae, { slug: "rae-2", expectedVersion: 1 }), pages(Rae, { slug: "rae-3", expectedVersion: 1 })]);
    assert.deepEqual(saves.map(({ status }) => status).sort(), [200, 409]);
    const listed = await pages(Rae);
    assert.deepEqual([ok(listed).map((page) => page.id), listed.body.teams], [[mine.id], []]);
    assert.deepEqual(ok(await pages(Max)).map((page) => page.id), [ours.id]);
    assert.ok(ok(await pages(Olga)).some((page) => page.id === ours.id));
    // Two members make their first page at once: one address for the workspace, no error.
    const [a, b] = [await user("A"), await user("B")];
    const fresh = await workspace("Fernhill", [{ user: a, role: "OWNER" }, { user: b, role: "ADMIN" }]);
    const first = await Promise.all([a, b].map((as, n) => send("PUT", `${W}/booking-pages`, { ids: { workspaceId: fresh.id }, as, body: { slug: `p${n}`, active: true, meetingTypes: [{ name: "Call", durationMinutes: 30, horizonDays: 10 }] } })));
    const addresses = new Set(first.map((answer) => new URL(ok(answer).url).pathname.split("/")[2]));
    assert.equal(addresses.size, 1);
    assert.match([...addresses][0], /^fernhill-[a-z0-9]{6}$/, "the name alone belongs to the other Fernhill");
  });

  await t.test("TC-CAL-002 BR-CAL-002 merging contacts moves their meetings to the one that stays", async () => {
    const double = ok(await create("contacts", { lastName: "Shah", email: "p.shah@shah.test", ownerMembershipId: olga }), 201);
    const meeting = await made(Olga, { target: { type: "contact", id: double.id }, startsAt: at(6, 9).toISOString(), endsAt: new Date(at(6, 9).getTime() + HOUR).toISOString() });
    const merges = calendar.app.get(Merges);
    const job = ok(await send("POST", `${W}/contacts/merge`, { ids: { workspaceId: id }, as: Olga, headers: { "Idempotency-Key": randomUUID().replaceAll("-", "") }, body: { survivorId: contact.id, loserId: double.id, resolution: {}, expectedVersions: { survivor: contact.version, loser: double.version } } }), 202);
    await merges.run({ workspaceId: id, jobId: job.id });
    const seen = ok(await get(Olga, meeting.id));
    assert.deepEqual([seen.target, seen.targetName], [{ type: "contact", id: contact.id }, "Priya Shah"]);
    ok(await send("POST", `${W}/merges/{jobId}/undo`, { ids: { workspaceId: id, jobId: job.id }, as: Olga }));
    assert.equal(ok(await get(Olga, meeting.id)).target.id, double.id, "and back when the merge is undone");
  });
});
