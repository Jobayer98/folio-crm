import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { HOUR, PAGE, W, at, everyDay, intro, startCalendar, until } from "./calendar-stack.mjs";

// TC-CAL-004 against a real database: who gets a time that several want, and what one form makes.
test("TC-CAL-004 booking a time", async (t) => {
  const calendar = await startCalendar(t, "folio_booking_test");
  const { user, workspace, count, send, ok, refused, rows, one, setHours, savePage, team, form, book, slots, meetingsOf, together, clearLimits } = calendar;
  const people = {};
  for (const name of ["Olga", "Rae", "Otto", "Ravi"]) people[name] = await user(`${name} Host`);
  const { id, memberships } = await workspace("Fernhill Café", [
    { user: people.Olga, role: "OWNER" },
    { user: people.Rae, role: "REP" },
    { user: people.Otto, role: "REP" },
    { user: people.Ravi, role: "REP" },
  ]);
  const [, rae, otto, ravi] = memberships;
  for (const who of [people.Rae, people.Otto]) await setHours(id, who);
  const page = await savePage(id, people.Rae, { slug: "rae" });
  const sales = await team(id, "Sales", [[rae], [otto]]);
  const teamPage = await savePage(id, people.Olga, { slug: "sales", teamId: sales });
  t.beforeEach(clearLimits);
  const statuses = (answers) => answers.map(({ status }) => status).sort();
  const total = () => count("select count(*) from meetings where workspace_id = $1", [id]);

  await t.test("AC-CAL-008 two visitors want one time at once: one meeting, the other is told it is taken", async () => {
    assert.deepEqual(page.ids, { workspaceSlug: "fernhill-cafe", pageSlug: "rae" });
    const time = at(3, 10);
    assert.ok((await slots(page, at(3, 0))).includes(time.toISOString()));
    const answers = await together([rae], [form(page, time), form(page, time)].map((body) => () => book(page, body)));
    assert.deepEqual(statuses(answers), [201, 409]);
    refused(answers.find(({ status }) => status === 409), 409, "SLOT_TAKEN");
    const made = await meetingsOf(id);
    assert.equal(made.length, 1);
    assert.deepEqual([made[0].starts_at, made[0].ends_at, made[0].organizer_membership_id, made[0].status], [time, new Date(time.getTime() + HOUR / 2), rae, "SCHEDULED"]);
    assert.equal(await count("select count(*) from leads where workspace_id = $1", [id]), 1, "who got nothing is no lead");
    assert.equal(await count("select count(*) from outbox_events where type = 'calendar.customer-mail-requested'"), 1, "and gets no email");
    assert.ok(!(await slots(page, at(3, 0))).includes(time.toISOString()));
  });

  await t.test("AC-CAL-008 on a team's page one member is free: one meeting, the other is told it is taken", async () => {
    const before = await total();
    const time = at(3, 10);
    const answers = await together([rae, otto], [form(teamPage, time), form(teamPage, time)].map((body) => () => book(teamPage, body)));
    assert.deepEqual(statuses(answers), [201, 409]);
    refused(answers.find(({ status }) => status === 409), 409, "SLOT_TAKEN");
    assert.equal(await total(), before + 1);
    assert.equal((await meetingsOf(id)).at(-1).organizer_membership_id, otto, "Rae has the meeting of before");
  });

  await t.test("AC-CAL-008 on a team's page with two members free, three visitors at once get two meetings with different members", async () => {
    const time = at(4, 9);
    const answers = await together([rae, otto], [1, 2, 3].map(() => () => book(teamPage, form(teamPage, time))));
    assert.deepEqual(statuses(answers), [201, 201, 409]);
    const hosts = await rows("select organizer_membership_id as host from meetings where workspace_id = $1 and starts_at = $2", [id, time]);
    assert.deepEqual(hosts.map(({ host }) => host).sort(), [rae, otto].sort());
  });

  await t.test("AC-CAL-008 a member's own page and their team's page never give the member two meetings at one time", async () => {
    const time = at(5, 9);
    await setHours(id, people.Otto, { timeZone: "UTC", hours: [] });
    const answers = await together([rae], [() => book(page, form(page, time)), () => book(teamPage, form(teamPage, time))]);
    assert.deepEqual(statuses(answers), [201, 409]);
    assert.equal(await count("select count(*) from meetings where workspace_id = $1 and starts_at = $2", [id, time]), 1);
    await setHours(id, people.Otto);
  });

  const waiting = (wanted) => until(`${wanted} requests wait for a lock`, async () => (await count("select count(*) from pg_locks where locktype = 'advisory' and not granted")) >= wanted);
  /** Two requests that want the same members: the first is in line before the second is sent. */
  const inTurn = (hosts, first, second) => together(hosts, [first, () => waiting(1).then(second)]);
  const plan = (as, startsAt, change = {}) =>
    send("POST", `${W}/meetings`, { ids: { workspaceId: id }, as, body: { title: "By hand", startsAt: startsAt.toISOString(), endsAt: new Date(startsAt.getTime() + HOUR).toISOString(), timeZone: "UTC", ...change } });
  const alter = (as, { id: meetingId, version }, change) => send("PATCH", `${W}/meetings/{meetingId}`, { ids: { workspaceId: id, meetingId }, as, body: { expectedVersion: version, ...change } });
  const during = (time) => count("select count(*) from meetings where workspace_id = $1 and starts_at <= $2 and ends_at > $2", [id, time]);

  await t.test("AC-CAL-008 a meeting a member plans by hand and a visitor's booking never take one time at once", async () => {
    const time = at(20, 9);
    const answers = await inTurn([rae], () => plan(people.Rae, time), () => book(page, form(page, time)));
    assert.equal(answers[0].status, 201);
    refused(answers[1], 409, "SLOT_TAKEN");
    assert.equal(await during(time), 1);
  });

  await t.test("AC-CAL-008 nor does a meeting that is moved there, or one the member is added to", async () => {
    const [moved, joined] = [at(21, 9), at(21, 13)];
    const own = ok(await plan(people.Rae, at(21, 16)), 201);
    const to = { startsAt: moved.toISOString(), endsAt: new Date(moved.getTime() + HOUR).toISOString() };
    const first = await inTurn([rae], () => alter(people.Rae, own, to), () => book(page, form(page, moved)));
    assert.equal(first[0].status, 200);
    refused(first[1], 409, "SLOT_TAKEN");

    const ottos = ok(await plan(people.Otto, joined), 201);
    const second = await inTurn([rae], () => alter(people.Otto, ottos, { attendeeMembershipIds: [otto, rae] }), () => book(page, form(page, joined)));
    assert.equal(second[0].status, 200);
    refused(second[1], 409, "SLOT_TAKEN");
    assert.deepEqual([await during(moved), await during(joined)], [1, 1]);
  });

  await t.test("BR-CAL-001 a member may still plan over their own meetings, and two who plan for each other both succeed", async () => {
    const time = at(22, 9);
    const answers = await inTurn([rae], () => book(page, form(page, time)), () => plan(people.Rae, time));
    assert.deepEqual(answers.map(({ status }) => status), [201, 201]);
    const both = await together([rae, otto], [[rae, otto], [otto, rae]].map((attendeeMembershipIds, turn) => () => plan(turn ? people.Otto : people.Rae, time, { attendeeMembershipIds })));
    assert.deepEqual(statuses(both), [201, 201]);
    assert.equal(await during(time), 4);
  });

  await t.test("AC-CAL-008 BR-CAL-007 on a team's page the visitor gets whoever did not just plan something", async () => {
    for (const [hour, planner, other] of [[9, "Rae", otto], [11, "Otto", rae]]) {
      const time = at(23, hour);
      const [planned, booked] = await inTurn([rae, otto], () => plan(people[planner], time), () => book(teamPage, form(teamPage, time)));
      assert.deepEqual([planned.status, booked.status], [201, 201]);
      const { host } = await one("select organizer_membership_id as host from meetings where workspace_id = $1 and starts_at = $2 and booking_page_id is not null", [id, time]);
      assert.equal(host, other, `${planner} has no time then`);
    }
  });

  await t.test("AC-CAL-003 AC-CAL-008 two moves of one meeting and a visitor at once: one move counts, and the visitor is told", async () => {
    const [here, there] = [at(24, 9), at(24, 13)];
    const own = ok(await plan(people.Rae, at(24, 16)), 201);
    const to = (time) => ({ startsAt: time.toISOString(), endsAt: new Date(time.getTime() + HOUR).toISOString() });
    const [won, late, visitor] = await together([rae], [() => alter(people.Rae, own, to(here)), () => waiting(1).then(() => alter(people.Rae, own, to(there))), () => waiting(2).then(() => book(page, form(page, here)))]);
    assert.equal(won.status, 200);
    refused(late, 409, "VERSION_CONFLICT");
    refused(visitor, 409, "SLOT_TAKEN");
    assert.deepEqual([await during(here), await during(there), await during(at(24, 16))], [1, 0, 0]);
    ok(await book(page, form(page, there)), 201);
  });

  await t.test("AC-CAL-002 BR-CAL-007 only a change that takes time waits for it; who is refused is told at once", async () => {
    const own = ok(await plan(people.Rae, at(25, 9)), 201);
    const stranger = await user("Sten Elsewhere");
    await workspace("Harbour", [{ user: stranger, role: "OWNER" }]);
    const later = { startsAt: at(25, 12).toISOString(), endsAt: at(25, 13).toISOString() };
    const before = await total();
    const holder = await calendar.adminSession();
    for (const member of [rae, otto]) await holder.query("select pg_advisory_lock(hashtextextended($1, 0))", [`calendar:booking:${member}`]);
    const atOnce = (request) => Promise.race([request, new Promise((resolve) => setTimeout(resolve, 15_000, { status: "waits for the member's time" }).unref())]);
    try {
      refused(await atOnce(alter(stranger, own, later)), 404, "NOT_FOUND");
      refused(await atOnce(plan(stranger, at(25, 12))), 404, "NOT_FOUND");
      refused(await atOnce(alter(people.Otto, own, later)), 404, "NOT_FOUND");
      refused(await atOnce(alter(people.Rae, { ...own, version: own.version + 1 }, later)), 409, "VERSION_CONFLICT");
      refused(await atOnce(alter(people.Rae, own, { startsAt: later.startsAt })), 400, "INVALID_INPUT");
      refused(await atOnce(plan(people.Rae, at(25, 12), { endsAt: at(25, 11).toISOString() })), 400, "INVALID_INPUT");
      const unknown = await atOnce(plan(people.Rae, at(25, 12), { attendeeMembershipIds: [rae, "00000000-0000-4000-8000-000000000000"] }));
      assert.ok(unknown.status >= 400 && unknown.status < 500, JSON.stringify(unknown));
      const renamed = ok(await atOnce(alter(people.Rae, own, { title: "Renamed" })));
      assert.deepEqual([renamed.title, renamed.startsAt], ["Renamed", at(25, 9).toISOString()]);
    } finally {
      await holder.query("select pg_advisory_unlock_all()");
    }
    assert.equal(await total(), before);
  });

  await t.test("AC-CAL-008 BR-CAL-007 who leaves a meeting, or whose meeting moves away, is free for visitors again", async () => {
    const time = at(26, 9);
    const offered = async () => (await slots(page, at(26, 0))).includes(time.toISOString());
    const both = ok(await plan(people.Otto, time, { attendeeMembershipIds: [otto, rae] }), 201);
    assert.equal(await offered(), false);
    ok(await alter(people.Otto, both, { attendeeMembershipIds: [otto] }));
    assert.equal(await offered(), true);
    const own = ok(await plan(people.Rae, time), 201);
    assert.equal(await offered(), false);
    ok(await alter(people.Rae, own, { startsAt: at(26, 14).toISOString(), endsAt: at(26, 15).toISOString() }));
    ok(await book(page, form(page, time)), 201);
  });

  await t.test("AC-CAL-008 a form sent again after the member planned over the booking is still that one booking", async () => {
    const time = at(27, 9);
    const body = form(page, time);
    const first = ok(await book(page, body), 201);
    ok(await plan(people.Rae, time), 201);
    assert.deepEqual(ok(await book(page, body), 201), first);
    refused(await book(page, form(page, time)), 409, "SLOT_TAKEN");
    assert.equal(await during(time), 2);
  });

  await t.test("AC-CAL-008 a crowd of members and visitors who want the same hours: nobody fails, and no two visitors share a member's time", async () => {
    const own = ok(await plan(people.Rae, at(28, 16), { attendeeMembershipIds: [rae, otto] }), 201);
    const both = [[rae, otto], [otto, rae]];
    const requests = [9, 10].flatMap((hour) => [
      ...both.map((attendeeMembershipIds, turn) => () => plan(turn ? people.Otto : people.Rae, at(28, hour), { attendeeMembershipIds })),
      () => book(page, form(page, at(28, hour))),
      () => book(teamPage, form(teamPage, at(28, hour))),
      () => book(teamPage, form(teamPage, at(28, hour, 30))),
      () => alter(people.Otto, own, { startsAt: at(28, hour).toISOString(), endsAt: at(28, hour + 1).toISOString() }),
    ]);
    const answers = await Promise.all(requests.map((request) => request()));
    for (const { status, body } of answers) assert.ok([200, 201, 409].includes(status), JSON.stringify(body));
    assert.equal(answers.filter(({ status }) => status === 200).length, 1, "one of the two moves counts");
    const shared = await rows(
      "select a.id from meetings a join meetings b on a.organizer_membership_id = b.organizer_membership_id and a.id < b.id and a.starts_at < b.ends_at and b.starts_at < a.ends_at where a.workspace_id = $1 and a.booking_page_id is not null and b.booking_page_id is not null and a.status = 'SCHEDULED' and b.status = 'SCHEDULED'",
      [id],
    );
    assert.deepEqual(shared, []);
  });

  await t.test("AC-CAL-008 BR-CAL-006 members take turns: the one whose last booking is longest ago comes next", async () => {
    const hosts = [];
    for (const hour of [9, 10, 11, 12]) {
      ok(await book(teamPage, form(teamPage, at(6, hour))), 201);
      hosts.push((await meetingsOf(id)).at(-1).organizer_membership_id);
    }
    assert.notEqual(hosts[0], hosts[1]);
    assert.deepEqual(hosts.slice(2), hosts.slice(0, 2));
  });

  await t.test("AC-CAL-008 the same form sent twice is one booking, one after the other and at the same moment", async () => {
    const before = await total();
    const body = form(page, at(7, 9));
    const first = ok(await book(page, body), 201);
    assert.deepEqual(ok(await book(page, body), 201), first, "answered alike");
    assert.deepEqual(first, { title: "Intro call", hostName: "Rae Host", startsAt: at(7, 9).toISOString(), endsAt: at(7, 9, 30).toISOString(), timeZone: "Europe/Paris", location: null, email: body.email });
    assert.equal(await total(), before + 1);

    const again = form(page, at(7, 10));
    const answers = await together([rae], [1, 2, 3].map(() => () => book(page, again)));
    assert.deepEqual(statuses(answers), [201, 201, 201]);
    assert.deepEqual(answers[1].body, answers[0].body);
    assert.equal(await total(), before + 2);
    const { id: meetingId } = (await meetingsOf(id)).at(-1);
    assert.equal(await count("select count(*) from outbox_events where type = 'calendar.customer-mail-requested' and payload->>'meetingId' = $1", [meetingId]), 1);
    assert.equal(await count("select count(*) from leads where email = $1", [again.email]), 1);

    await calendar.admin.query("update meetings set status = 'CANCELED' where id = $1", [meetingId]);
    refused(await book(page, again), 400, "BOOKING_REFUSED");
  });

  await t.test("TC-CAL-004 BR-CAL-006 buffers keep the time around a booked meeting free, and the longer of two counts", async () => {
    await setHours(id, people.Ravi);
    const spaced = await savePage(id, people.Ravi, { slug: "ravi", meetingTypes: [{ ...intro, bufferBeforeMinutes: 15, bufferAfterMinutes: 30 }, { ...intro, name: "Long call", durationMinutes: 60 }] });
    ok(await book(spaced, form(spaced, at(3, 10))), 201);
    const day = (await slots(spaced, at(3, 0))).filter((slot) => slot < at(4, 0).toISOString());
    // The meeting is 10:00 to 10:30: 30 minutes stay free after it, and before it the 30 the earlier one wants after itself.
    const clock = (slot) => slot.slice(11, 16);
    assert.deepEqual(day.map(clock).slice(0, 5), ["08:00", "08:30", "09:00", "11:00", "11:30"]);
    const long = (await slots(spaced, at(3, 0), spaced.types[1].id)).filter((slot) => slot < at(4, 0).toISOString());
    // It wants no time itself, so the booked meeting's 15 minutes before and 30 after decide.
    assert.deepEqual(long.map(clock).slice(0, 4), ["08:00", "08:30", "11:00", "11:30"]);
    assert.deepEqual(long.map(clock).at(-1), "17:00", "a meeting ends within working hours");
  });

  await t.test("AC-CAL-007 busy times of a linked calendar and a colleague's meeting take a time; nothing says what it is", async () => {
    const connection = await one("insert into integration_connections (workspace_id, provider, display_name, ceiling, created_by_membership_id, scope, owner_membership_id) values ($1, 'google-calendar', 'Own', '{}', $2, 'PERSONAL', $2) returning id", [id, rae]);
    const link = await one("insert into calendar_links (workspace_id, membership_id, connection_id, provider, address) values ($1, $2, $3, 'google-calendar', 'rae@calendar.test') returning id", [id, rae, connection.id]);
    await calendar.admin.query("insert into busy_blocks (workspace_id, link_id, membership_id, starts_at, ends_at) values ($1, $2, $3, $4, $5)", [id, link.id, rae, at(8, 9, 10), at(8, 9, 50)]);
    ok(await send("POST", `${W}/meetings`, { ids: { workspaceId: id }, as: people.Otto, body: { title: "Secret review", startsAt: at(8, 11).toISOString(), endsAt: at(8, 12).toISOString(), timeZone: "UTC", attendeeMembershipIds: [otto, rae] } }), 201);
    const answer = await send("GET", `${PAGE}/slots`, { ids: page.ids, query: `?type=${page.types[0].id}&from=${at(8, 0).toISOString()}` });
    const day = ok(answer).slots.filter((slot) => slot < at(9, 0).toISOString()).map((slot) => slot.slice(11, 16));
    assert.deepEqual(day.slice(0, 7), ["08:00", "08:30", "10:00", "10:30", "12:00", "12:30", "13:00"]);
    assert.deepEqual(Object.keys(answer.body.data).sort(), ["from", "slots", "to"]);
    refused(await book(page, form(page, at(8, 9))), 409, "SLOT_TAKEN");
    refused(await book(page, form(page, at(8, 11, 30))), 409, "SLOT_TAKEN");
    await calendar.admin.query("delete from busy_blocks");
  });

  await t.test("AC-CAL-007 notice, horizon, working hours and the grid hold for a time that is sent without having been offered", async () => {
    const strict = await savePage(id, people.Rae, { slug: "rae", expectedVersion: page.version, meetingTypes: [{ ...intro, id: page.types[0].id, noticeHours: 72, horizonDays: 10 }] });
    assert.equal(strict.types[0].id, page.types[0].id);
    for (const [why, time] of [["the notice", at(2, 10)], ["the horizon", at(12, 10)], ["before hours", at(6, 7)], ["ends after hours", at(6, 18)], ["the grid", at(6, 13, 10)], ["the past", at(-1, 10)]]) {
      const answer = await book(strict, form(strict, time));
      assert.deepEqual([why, answer.status, answer.body.error.code], [why, 409, "SLOT_TAKEN"]);
    }
    const offered = await slots(strict, at(0, 0));
    assert.ok(offered.length > 0 && offered.every((slot) => Date.parse(slot) >= Date.now() + 71 * HOUR && Date.parse(slot) <= Date.now() + 241 * HOUR));
    await savePage(id, people.Rae, { slug: "rae", expectedVersion: strict.version, meetingTypes: [{ ...intro, id: page.types[0].id }] });
  });

  await t.test("AC-CAL-009 what a program sends makes no meeting", async () => {
    const before = [await total(), await count("select count(*) from leads")];
    const time = at(9, 9);
    const good = form(page, time);
    const forged = `${good.token.slice(0, -1)}${good.token.endsWith("A") ? "B" : "A"}`;
    for (const change of [{ website: "https://spam.test" }, { token: calendar.token(page, 1_000) }, { token: calendar.token(page, 25 * HOUR) }, { token: forged }, { token: "" }, { token: calendar.token(teamPage) }]) {
      refused(await book(page, { ...good, ...change }), 400, "BOOKING_REFUSED");
    }
    for (const change of [{ email: "" }, { email: "no" }, { firstName: " " }, { lastName: "" }, { startsAt: "soon" }, { timeZone: "Mars/Base" }, { typeId: "x" }, { extra: 1 }, { lastName: undefined }, { email: undefined }]) {
      await clearLimits();
      const answer = await book(page, { ...good, ...change });
      assert.deepEqual([answer.status, answer.body.error.code], [400, "INVALID_INPUT"], JSON.stringify(change));
    }
    await clearLimits();
    assert.equal((await book(page, { ...good, typeId: teamPage.types[0].id })).status, 400, "another page's type");
    assert.equal((await book(page, good, { headers: { Origin: "https://elsewhere.test" } })).status, 404, "another site's script is not told that the page exists");
    assert.equal((await book(page, good, { headers: { "Content-Type": "text/plain" } })).status, 415);
    assert.equal((await book(page, { ...good, website: "x".repeat(20_000) })).status, 413);
    assert.deepEqual([await total(), await count("select count(*) from leads")], before);
  });

  await t.test("AC-CAL-009 limits: ten a minute by address, five an hour by email, fifty an hour by page", async () => {
    const before = await total();
    const answers = [];
    for (let sent = 0; sent < 11; sent += 1) answers.push((await book(page, { ...form(page, at(9, 9)), website: "x" })).status);
    assert.deepEqual(answers, [...Array(10).fill(400), 429]);

    const email = "often@visitors.test";
    // A time that is not free is not counted.
    await clearLimits();
    for (let sent = 0; sent < 6; sent += 1) refused(await book(page, form(page, at(9, 7), { email })), 409, "SLOT_TAKEN");
    const clearAddress = () => calendar.redisCommand("EVAL", "for _, key in ipairs(redis.call('keys', 'public:*')) do redis.call('del', key) end return 1", "0");
    await clearAddress();
    for (let hour = 9; hour < 14; hour += 1) ok(await book(page, form(page, at(9, hour), { email: hour % 2 ? email : email.toUpperCase() })), 201);
    refused(await book(page, form(page, at(9, 14), { email })), 429, "RATE_LIMITED");
    assert.equal(await total(), before + 5);

    await calendar.redisCommand("SET", `calendar:booking:page:${page.id}`, "50", "EX", "600");
    await clearAddress();
    const late = await book(page, form(page, at(9, 15)));
    refused(late, 429, "RATE_LIMITED");
    assert.ok(Number(late.headers.get("retry-after")) > 0);
    assert.equal(await total(), before + 5);
  });

  await t.test("AC-CAL-007 a day on which the clocks change: working hours are the wall clock's", async () => {
    // New York goes from 2:00 to 3:00 on 14 March 2027 and back on 7 November 2027. Only the rule can be read from here,
    // so the next change is looked up, and its Sunday has hours from 1:00 to 5:00.
    const offset = (time) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", timeZoneName: "longOffset" }).format(time).match(/GMT-(\d\d)/)[1]);
    let day = 2;
    while (day < 88 && offset(at(day, 12)) === offset(at(day - 1, 12))) day += 1;
    if (day >= 88) return t.diagnostic("No clock change within a page's horizon today; TC-CAL-001 covers it with fixed dates.");
    const weekday = at(day, 12).getUTCDay() || 7;
    await setHours(id, people.Ravi, { timeZone: "America/New_York", hours: [{ weekday, startMinute: 60, endMinute: 300 }] });
    const { version } = (await one("select version from booking_pages where owner_membership_id = $1", [ravi]));
    const wide = await savePage(id, people.Ravi, { slug: "ravi", expectedVersion: version, meetingTypes: [{ ...intro, durationMinutes: 60, horizonDays: 90 }] });
    const found = (await slots(wide, at(day, 0))).filter((slot) => slot < at(day + 1, 0).toISOString());
    // Forward: 1:00 EST is 6:00Z and 5:00 EDT 9:00Z, so three hours. Back: an hour that comes twice counts once.
    const spring = offset(at(day, 12)) === 4;
    assert.deepEqual([found[0], found.at(-1)].map((slot) => slot.slice(11, 16)), spring ? ["06:00", "08:00"] : ["06:00", "09:00"]);
    await setHours(id, people.Ravi, everyDay);
  });
});
