import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { ReminderDelivery } from "../dist/calendar/reminder-delivery.js";
import { JobQueues } from "../dist/platform/public.js";
import { startWorker } from "../dist/worker.js";
import { HOUR, W, at, letters, stamp, startCalendar, until, written } from "./calendar-stack.mjs";
import { reactivate, suspend } from "./stack.mjs";

// TC-CAL-002 through the queue, the worker and a real mailbox: reminders and the invited customer's emails.
test("TC-CAL-002 reminders and the customer's emails", async (t) => {
  const calendar = await startCalendar(t, "folio_meeting_mail_test", { mail: true });
  const { admin, user, workspace, count, mail, cleanup, send, ok, refused, rows, one, clearLimits } = calendar;
  const worker = await startWorker({ relayIntervalMs: 50, retryBaseMs: 50 });
  cleanup.push(() => worker.close());
  const [olga, rae, otto, ravi] = [await user("Olga"), await user("Rae"), await user("Otto"), await user("Ravi")];
  const { id, memberships } = await workspace("Fernhill", [{ user: olga, role: "OWNER" }, { user: rae, role: "REP" }, { user: otto, role: "REP" }, { user: ravi, role: "REP" }]);
  const [olgaId, raeId, ottoId, raviId] = memberships;
  t.beforeEach(clearLimits);

  const create = async (path, body) => ok(await send("POST", `${W}/${path}`, { ids: { workspaceId: id }, as: olga, body }), 201);
  const attempt = (fields = {}, as = olga) => send("POST", `${W}/meetings`, { ids: { workspaceId: id }, as, body: { title: "Review", startsAt: at(3, 9).toISOString(), endsAt: at(3, 10).toISOString(), timeZone: "UTC", ...fields } });
  const schedule = async (fields, as) => ok(await attempt(fields, as), 201);
  const patch = (meeting, fields) => send("PATCH", `${W}/meetings/{meetingId}`, { ids: { workspaceId: id, meetingId: meeting.id }, as: olga, body: { expectedVersion: meeting.version, ...fields } });
  const change = async (meeting, fields) => ok(await patch(meeting, fields));
  const finish = async (meeting, outcome) => ok(await send("POST", `${W}/meetings/{meetingId}/outcome`, { ids: { workspaceId: id, meetingId: meeting.id }, as: olga, body: { expectedVersion: meeting.version, outcome } }));
  const stored = (meeting) => one("select * from meetings where id = $1", [meeting.id]);
  const told = async (meeting) => (await rows("select recipient_membership_id as who from notifications where kind = 'MEETING_REMINDER' and subject_id = $1", [meeting.id])).map(({ who }) => who).sort();
  const jobOf = (meeting, generation = 1) => worker.get(JobQueues).queue("jobs").getJob(`meeting.${meeting.id}.${generation}`);
  const settled = () => until("every email is dealt with", async () => (await count("select count(*) from outbox_events o where type = 'calendar.customer-mail-requested' and not exists (select 1 from processed_events p where p.event_id = o.id)")) === 0);
  /** Puts the reminder a second into the past and lets its waiting job run now. */
  const fire = async (meeting, generation = 1) => {
    const job = await until("the reminder's job waits", () => jobOf(meeting, generation));
    await admin.query("update meetings set remind_at = now() - interval '1 second' where id = $1", [meeting.id]);
    await job.promote();
    await until("the job ended", async () => ["completed", "failed"].includes(await job.getState()));
  };

  await t.test("AC-CAL-005 fifteen minutes before, each member attendee gets one notification, and no email", async () => {
    const meeting = await schedule({ title: "Stand-up", attendeeMembershipIds: [raeId, ottoId] });
    const row = await stored(meeting);
    assert.deepEqual([row.reminder_minutes, row.remind_at], [15, at(3, 8, 45)]);
    const job = await until("the reminder's job waits", () => jobOf(meeting));
    assert.ok(Math.abs(job.timestamp + job.delay - at(3, 8, 45).getTime()) < 1_000, "at its time");
    assert.deepEqual(await told(meeting), []);
    await fire(meeting);
    assert.deepEqual(await told(meeting), [raeId, ottoId].sort(), "the organizer who does not attend hears nothing");
    assert.ok((await stored(meeting)).reminder_done_at);
    const delivery = worker.get(ReminderDelivery);
    const data = { meetingId: meeting.id, workspaceId: id, generation: 1 };
    await Promise.all([delivery.deliver(data), delivery.deliver(data)]);
    assert.equal((await told(meeting)).length, 2, "a job that runs again tells nobody twice");
    const list = ok(await send("GET", `${W}/me/notifications`, { ids: { workspaceId: id }, as: rae }));
    assert.ok(JSON.stringify(list).includes("Stand-up") && JSON.stringify(list).includes(`/calendar?meeting=${meeting.id}`));
    assert.equal((await mail.messages(rae.email)).length, 0);
  });

  await t.test("AC-CAL-005 a canceled meeting, one that is over and one of a suspended workspace remind nobody", async () => {
    const canceled = await schedule();
    await finish(canceled, "CANCELED");
    await fire(canceled);
    const past = await schedule();
    await until("the reminder's job waits", () => jobOf(past));
    await admin.query("update meetings set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' where id = $1", [past.id]);
    await fire(past);
    assert.ok((await stored(past)).reminder_done_at, "it is not looked at again");
    const waiting = await schedule();
    await until("the reminder's job waits", () => jobOf(waiting));
    await suspend(admin, id);
    await fire(waiting);
    await reactivate(admin, id);
    for (const meeting of [canceled, past, waiting]) assert.deepEqual(await told(meeting), []);
    // Once the workspace is open again the reminder is found, as long as the meeting still runs.
    await admin.query("update meetings set remind_at = now() - interval '10 minutes' where id = $1", [waiting.id]);
    await worker.get(ReminderDelivery).reconcile();
    await until("the reminder comes after all", async () => (await told(waiting)).length === 1);
  });

  await t.test("TC-CAL-002 BR-CAL-004 a moved meeting is reminded of again; the earlier job does nothing; a member may turn the kind off", async () => {
    const meeting = await schedule({ attendeeMembershipIds: [raeId, raviId], reminderMinutes: 60 });
    await fire(meeting);
    assert.equal((await told(meeting)).length, 2);
    ok(await send("PUT", `${W}/me/notification-preferences`, { ids: { workspaceId: id }, as: ravi, body: { preferences: [{ kind: "MEETING_REMINDER", enabled: false }] } }));
    const moved = await change(meeting, { startsAt: at(4, 9).toISOString(), endsAt: at(4, 10).toISOString() });
    const row = await stored(meeting);
    assert.deepEqual([row.remind_at, row.reminder_generation, row.reminder_done_at], [at(4, 8), 2, null]);
    await worker.get(ReminderDelivery).deliver({ meetingId: meeting.id, workspaceId: id, generation: 1 });
    assert.equal((await told(meeting)).length, 2);
    await fire(moved, 2);
    assert.deepEqual(await told(meeting), [raeId, raeId, raviId].sort());
  });

  const email = "Priya@Shah.test";
  const contact = await create("contacts", { firstName: "Priya", lastName: "Shah", email, ownerMembershipId: olgaId });
  const target = { type: "contact", id: contact.id };

  await t.test("TC-CAL-002 BR-CAL-011 the invited customer gets the invitation, a change and the cancellation, each with its calendar file", async () => {
    const meeting = await schedule({ title: "Quote; walkthrough, part 1", location: "12 Mill Lane", notes: "Margin is 40%", target, attendeeMembershipIds: [raeId], inviteCustomer: true });
    const [invited] = await letters(mail, email, 1);
    assert.equal(invited.subject, "Meeting with Fernhill: Quote; walkthrough, part 1");
    for (const part of ["Fernhill invites you to a meeting.", `When: ${written(at(3, 9))}`, "Where: 12 Mill Lane"]) assert.ok(invited.text.includes(part), part);
    assert.deepEqual([invited.file.name, invited.token], ["meeting.ics", undefined]);
    for (const line of [`UID:${meeting.id}`, `DTSTART:${stamp(at(3, 9))}`, `DTEND:${stamp(at(3, 10))}`, "SEQUENCE:0", "STATUS:CONFIRMED", "SUMMARY:Quote\\; walkthrough\\, part 1", "LOCATION:12 Mill Lane"]) assert.ok(invited.ics.includes(line), line);
    assert.ok(!invited.ics.some((line) => /^(METHOD|ORGANIZER|ATTENDEE)/.test(line)), "it asks for no reply");

    // Notes and attendees are the workspace's own, so a change of them is no news.
    const quiet = await change(meeting, { notes: "Margin is 30%", attendeeMembershipIds: [raeId, ottoId] });
    await settled();
    assert.equal((await mail.messages(email)).length, 1);
    const moved = await change(quiet, { startsAt: at(3, 11).toISOString(), endsAt: at(3, 12).toISOString(), location: null });
    const [, changed] = await letters(mail, email, 2);
    assert.equal(changed.subject, "Changed: Quote; walkthrough, part 1 with Fernhill");
    assert.ok(changed.text.includes(`When: ${written(at(3, 11))}`) && changed.text.includes("Where: No place given"));
    assert.ok(changed.ics.includes("SEQUENCE:1") && changed.ics.includes(`DTSTART:${stamp(at(3, 11))}`) && !changed.ics.some((line) => line.startsWith("LOCATION")));
    await finish(moved, "CANCELED");
    const all = await letters(mail, email, 3);
    assert.equal(all[2].subject, "Canceled: Quote; walkthrough, part 1 with Fernhill");
    assert.ok(all[2].ics.includes("SEQUENCE:2") && all[2].ics.includes("STATUS:CANCELLED"));
    for (const { text, html, ics } of all) assert.ok(!/Margin|Rae|Otto|Olga|\/w\//.test(`${text}${html}${ics.join("")}`), "nothing of the workspace's own");
  });

  await t.test("TC-CAL-002 BR-CAL-011 an invitation added later; none without an address, without a record or for a meeting that is over", async () => {
    const lead = await create("leads", { lastName: "Lindt", email: "leo@lindt.test", ownerMembershipId: raeId });
    const meeting = await schedule({ target: { type: "lead", id: lead.id } });
    const invited = await change(meeting, { inviteCustomer: true });
    assert.deepEqual(invited.customer, { name: "Lindt", email: "leo@lindt.test" });
    await letters(mail, "leo@lindt.test", 1);
    const silent = await create("leads", { lastName: "Silent", phone: "+442079460018", ownerMembershipId: raeId });
    const before = await count("select count(*) from outbox_events where type = 'calendar.customer-mail-requested'");
    refused(await attempt({ target: { type: "lead", id: silent.id }, inviteCustomer: true }), 400, "INVALID_INPUT");
    refused(await attempt({ inviteCustomer: true }), 400, "INVALID_INPUT");
    const past = { startsAt: new Date(Date.now() - 2 * HOUR).toISOString(), endsAt: new Date(Date.now() - HOUR).toISOString() };
    refused(await attempt({ ...past, target, inviteCustomer: true }), 400, "INVALID_INPUT");
    assert.ok([400, 404].includes((await attempt({ target, inviteCustomer: true }, ravi)).status), "a contact Ravi cannot see");
    assert.equal(await count("select count(*) from outbox_events where type = 'calendar.customer-mail-requested'"), before);
  });

  await t.test("TC-CAL-002 BR-CAL-011 of two changes in a row only the newest is sent, and a suspended workspace sends nothing", async () => {
    const other = await create("contacts", { lastName: "Nash", email: "nash@nash.test", ownerMembershipId: olgaId });
    const meeting = await schedule({ target: { type: "contact", id: other.id }, inviteCustomer: true });
    await letters(mail, "nash@nash.test", 1);
    await suspend(admin, id);
    await admin.query("insert into outbox_events (type, version, payload, workspace_id, actor_kind) values ('calendar.customer-mail-requested', 1, $1, $2, 'SYSTEM')", [{ meetingId: meeting.id, kind: "INVITED", sequence: 0 }, id]);
    await settled();
    await reactivate(admin, id);
    await admin.query("update meeting_attendees set invite_sequence = 5 where meeting_id = $1 and email is not null", [meeting.id]);
    await admin.query("insert into outbox_events (type, version, payload, workspace_id, actor_kind) values ('calendar.customer-mail-requested', 1, $1, $2, 'SYSTEM')", [{ meetingId: meeting.id, kind: "CHANGED", sequence: 4 }, id]);
    await settled();
    assert.equal((await mail.messages("nash@nash.test")).length, 1);
  });

  await t.test("TC-CAL-002 BR-CAL-011 fifty emails to customers an hour for a member, and the change is not saved when they are used up", async () => {
    const meeting = await schedule({ target, inviteCustomer: true });
    await calendar.redisCommand("SET", `calendar:customer-mail:member:${olgaId}`, "50", "EX", "600");
    refused(await attempt({ target, inviteCustomer: true }), 429, "RATE_LIMITED");
    refused(await patch(meeting, { title: "Renamed" }), 429, "RATE_LIMITED");
    assert.equal((await stored(meeting)).title, "Review");
    ok(await patch(meeting, { notes: "Only for us" }));
  });
});
