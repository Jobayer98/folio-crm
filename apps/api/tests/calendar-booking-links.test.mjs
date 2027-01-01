import "reflect-metadata";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { startWorker } from "../dist/worker.js";
import { LINK, MINUTE, W, at, intro, letters, stamp, startCalendar, until, written } from "./calendar-stack.mjs";
import { origin } from "./stack.mjs";

const sha256 = (value) => createHash("sha256").update(value).digest();

// TC-CAL-004 from the confirmation email on: the visitor's private link, through the worker and a real mailbox.
test("TC-CAL-004 a visitor's private link", async (t) => {
  const calendar = await startCalendar(t, "folio_booking_links_test", { mail: true });
  const { admin, user, workspace, count, mail, cleanup, send, ok, refused, rows, one, setHours, savePage, form, book, slots, together, clearLimits } = calendar;
  const worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 50 });
  cleanup.push(() => worker.close());
  const [olga, rae] = [await user("Olga Owner"), await user("Rae Rep")];
  const { id, memberships } = await workspace("Fernhill", [{ user: olga, role: "OWNER" }, { user: rae, role: "REP" }]);
  const raeId = memberships[1];
  await setHours(id, rae);
  const page = await savePage(id, rae, { slug: "rae", meetingTypes: [{ ...intro, location: "12 Mill Lane, Leeds", questions: [{ key: "topic", required: false }] }] });
  t.beforeEach(clearLimits);

  /** Books a time and returns the meeting with the link from the email. */
  const booked = async (time, change = {}) => {
    const body = form(page, time, { timeZone: "UTC", ...change });
    ok(await book(page, body), 201);
    const meeting = await one("select * from meetings where workspace_id = $1 and starts_at = $2 and status = 'SCHEDULED'", [id, time]);
    const [letter] = await letters(mail, body.email, 1);
    return { id: meeting.id, email: body.email, token: letter.token, letter };
  };
  const stored = ({ id: meetingId }) => one("select * from meetings where id = $1", [meetingId]);
  const ask = (method, path, token, body, options = {}) => send(method, `${LINK}${path}`, { ids: { token }, ...(body ? { body } : {}), ...options });
  const see = (token) => ask("GET", "", token);
  const move = (token, time, options) => ask("POST", "/reschedule", token, { startsAt: time.toISOString(), timeZone: "UTC" }, options);
  const cancel = (token, options) => ask("POST", "/cancel", token, undefined, options);
  const audits = async ({ id: meetingId }) => (await rows("select action from audit_logs where entity_id = $1 order by occurred_at, id", [meetingId])).map(({ action }) => action);
  /** All that was asked to be sent has been handled. */
  const settled = () => until("every email is dealt with", async () => (await count("select count(*) from outbox_events o where type = 'calendar.customer-mail-requested' and not exists (select 1 from processed_events p where p.event_id = o.id)")) === 0);

  await t.test("AC-CAL-011 the confirmation has the time, the place, a calendar file and the link, and no notes", async () => {
    const time = at(3, 10);
    const { id: meetingId, token, letter } = await booked(time, { answers: { topic: "Something private" } });
    assert.equal(letter.subject, "Booked: Intro call with Fernhill");
    for (const part of ["Intro call", `When: ${written(time)}`, "Where: 12 Mill Lane, Leeds", `${origin}/book/manage/${token}`]) assert.ok(letter.text.includes(part), `${part} in ${letter.text}`);
    assert.ok(!`${letter.text}${letter.html}${letter.ics}`.includes("Something private"));
    assert.equal(letter.file.name, "meeting.ics");
    assert.match(letter.file.type, /^text\/calendar/);
    for (const line of ["BEGIN:VCALENDAR", `UID:${meetingId}`, `DTSTART:${stamp(time)}`, `DTEND:${stamp(at(3, 10, 30))}`, "SEQUENCE:0", "STATUS:CONFIRMED", "SUMMARY:Intro call", "LOCATION:12 Mill Lane\\, Leeds", "END:VCALENDAR"]) assert.ok(letter.ics.includes(line), `${line} in ${letter.ics.join("|")}`);

    const links = await rows("select * from booking_links where meeting_id = $1", [meetingId]);
    assert.deepEqual(links.map((link) => link.token_hash), [sha256(token)], "only its hash is kept");
    for (const table of ["outbox_events", "audit_logs", "processed_events", "meetings"]) assert.equal(await count(`select count(*) from ${table} r where r::text like $1`, [`%${token}%`]), 0, table);

    const answer = await see(token);
    assert.deepEqual(ok(answer), { workspaceName: "Fernhill", title: "Intro call", hostName: "Rae Rep", startsAt: time.toISOString(), endsAt: at(3, 10, 30).toISOString(), timeZone: "UTC", location: "12 Mill Lane, Leeds", canReschedule: true, canCancel: true });
    assert.deepEqual([answer.headers.get("x-robots-tag"), answer.headers.get("cache-control"), answer.headers.get("set-cookie")], ["noindex, nofollow", "no-store", null]);
  });

  await t.test("AC-CAL-011 moving keeps the member and frees the old time; a new link comes and the earlier one goes on", async () => {
    const booking = await booked(at(4, 10));
    const before = await stored(booking);
    assert.ok(ok(await ask("GET", "/slots", booking.token)).slots.includes(at(4, 10).toISOString()), "its own time does not stand in its way");
    const moved = ok(await move(booking.token, at(4, 10, 30)));
    assert.deepEqual([moved.startsAt, moved.endsAt, moved.hostName], [at(4, 10, 30).toISOString(), at(4, 11).toISOString(), "Rae Rep"]);
    const after = await stored(booking);
    assert.deepEqual([after.organizer_membership_id, after.version, after.reminder_generation, after.remind_at], [raeId, 2, before.reminder_generation + 1, at(4, 10, 15)]);
    assert.deepEqual(await audits(booking), ["meeting.scheduled", "meeting.rescheduled"]);
    assert.ok((await slots(page, at(4, 0))).includes(at(4, 10).toISOString()));

    const [, second] = await letters(mail, booking.email, 2);
    assert.ok(second.text.includes(written(at(4, 10, 30))));
    for (const line of [`UID:${booking.id}`, `DTSTART:${stamp(at(4, 10, 30))}`, "SEQUENCE:1"]) assert.ok(second.ics.includes(line), line);
    assert.ok(second.token && second.token !== booking.token);
    for (const token of [booking.token, second.token]) assert.equal(ok(await see(token)).startsAt, at(4, 10, 30).toISOString());

    // The time it has already changes nothing and sends nothing.
    ok(await move(second.token, at(4, 10, 30)));
    assert.equal((await stored(booking)).version, 2);
    await settled();
    assert.equal((await mail.messages(booking.email)).length, 2);
  });

  await t.test("AC-CAL-011 a time that is taken, outside the hours or malformed moves nothing", async () => {
    const [booking, neighbour] = [await booked(at(5, 9)), await booked(at(5, 11))];
    for (const time of [at(5, 11), at(5, 7), at(5, 9, 10), at(40, 9), at(-1, 9)]) refused(await move(booking.token, time), 409, "SLOT_TAKEN");
    for (const body of [{}, { startsAt: at(5, 12).toISOString() }, { startsAt: "soon", timeZone: "UTC" }, { startsAt: at(5, 12).toISOString(), timeZone: "Nowhere" }, { startsAt: at(5, 12).toISOString(), timeZone: "UTC", meetingId: neighbour.id }]) {
      await clearLimits();
      refused(await ask("POST", "/reschedule", booking.token, body), 400, "INVALID_INPUT");
    }
    await clearLimits();
    assert.equal((await move(booking.token, at(5, 12), { headers: { Origin: "https://elsewhere.test" } })).status, 404);
    assert.equal((await cancel(booking.token, { headers: { Origin: "https://elsewhere.test" } })).status, 404);
    for (const one of [booking, neighbour]) assert.equal((await stored(one)).version, 1);
  });

  await t.test("AC-CAL-008 AC-CAL-011 a visitor who moves and one who books the same time at once: one gets it", async () => {
    const booking = await booked(at(6, 9));
    const time = at(6, 14);
    const answers = await together([raeId], [() => move(booking.token, time), () => book(page, form(page, time))]);
    const [moving, booking2] = answers.map(({ status }) => status);
    assert.ok((moving === 200 && booking2 === 409) || (moving === 409 && booking2 === 201), `${moving} ${booking2}`);
    refused(answers.find(({ status }) => status === 409), 409, "SLOT_TAKEN");
    assert.equal(await count("select count(*) from meetings where workspace_id = $1 and starts_at = $2", [id, time]), 1);
  });

  await t.test("AC-CAL-011 a link opens its own meeting only", async () => {
    const [mine, theirs] = [await booked(at(7, 9)), await booked(at(7, 11))];
    assert.equal(ok(await see(mine.token)).startsAt, at(7, 9).toISOString());
    assert.equal((await cancel(mine.token)).status, 204);
    assert.deepEqual([(await stored(mine)).status, (await stored(theirs)).status], ["CANCELED", "SCHEDULED"]);
    assert.equal(ok(await see(theirs.token)).startsAt, at(7, 11).toISOString());
    for (const token of ["x".repeat(43), mine.token.slice(1), `${mine.token}A`, mine.id]) assert.equal((await see(token)).status, 404, token);
  });

  await t.test("AC-CAL-011 canceling works once, also when it is sent twice at the same moment, and frees the time", async () => {
    const booking = await booked(at(8, 9));
    const answers = await Promise.all([cancel(booking.token), cancel(booking.token)]);
    assert.deepEqual(answers.map(({ status }) => status).sort(), [204, 404]);
    for (const answer of [await cancel(booking.token), await see(booking.token), await ask("GET", "/slots", booking.token), await move(booking.token, at(8, 11))]) assert.equal(answer.status, 404);
    assert.deepEqual(await audits(booking), ["meeting.scheduled", "meeting.canceled"]);
    assert.ok((await slots(page, at(8, 0))).includes(at(8, 9).toISOString()));
    const [, letter] = await letters(mail, booking.email, 2);
    assert.equal(letter.subject, "Canceled: Intro call with Fernhill");
    assert.ok(letter.text.includes("You canceled your meeting with Fernhill.") && letter.text.includes(written(at(8, 9))));
    for (const line of [`UID:${booking.id}`, "SEQUENCE:1", "STATUS:CANCELLED"]) assert.ok(letter.ics.includes(line), line);
    assert.equal(letter.token, undefined);
    await settled();
    assert.equal((await mail.messages(booking.email)).length, 2);
  });

  await t.test("AC-CAL-011 the link stops working when the meeting starts", async () => {
    const booking = await booked(at(9, 9));
    await admin.query("update meetings set starts_at = now() - interval '1 second', ends_at = now() + interval '20 minutes' where id = $1", [booking.id]);
    for (const answer of [await see(booking.token), await ask("GET", "/slots", booking.token), await move(booking.token, at(9, 11)), await cancel(booking.token)]) refused(answer, 404, "NOT_FOUND");
    assert.deepEqual([(await stored(booking)).status, (await stored(booking)).version], ["SCHEDULED", 1]);
  });

  await t.test("AC-CAL-011 what the member does to a booked meeting reaches the visitor, and their link follows", async () => {
    const booking = await booked(at(10, 9));
    const change = (body) => send("PATCH", `${W}/meetings/{meetingId}`, { ids: { workspaceId: id, meetingId: booking.id }, as: rae, body });
    ok(await change({ expectedVersion: 1, startsAt: at(10, 12).toISOString(), endsAt: new Date(at(10, 12).getTime() + 45 * MINUTE).toISOString() }));
    assert.equal(ok(await see(booking.token)).startsAt, at(10, 12).toISOString());
    const [, changed] = await letters(mail, booking.email, 2);
    assert.equal(changed.subject, "Changed: Intro call with Fernhill");
    assert.ok(changed.ics.includes(`DTEND:${stamp(at(10, 12, 45))}`));
    const moved = ok(await move(booking.token, at(10, 14)));
    assert.equal(moved.endsAt, at(10, 14, 45).toISOString(), "it keeps the length it was given");
    await letters(mail, booking.email, 3);
    ok(await send("POST", `${W}/meetings/{meetingId}/outcome`, { ids: { workspaceId: id, meetingId: booking.id }, as: rae, body: { expectedVersion: 3, outcome: "CANCELED" } }));
    assert.equal((await see(booking.token)).status, 404);
    const last = (await letters(mail, booking.email, 4)).at(-1);
    assert.ok(last.text.includes("Fernhill canceled your meeting."));
    assert.ok(last.ics.includes("STATUS:CANCELLED") && last.ics.includes("SEQUENCE:3"));
  });

  await t.test("AC-CAL-009 a booking is moved ten times an hour at most", async () => {
    const booking = await booked(at(11, 9));
    await calendar.redisCommand("SET", `calendar:booking:change:${booking.id}`, "10", "EX", "600");
    refused(await move(booking.token, at(11, 11)), 429, "RATE_LIMITED");
    assert.equal((await stored(booking)).version, 1);
    assert.equal((await cancel(booking.token)).status, 204, "it can still be canceled");
  });
});
