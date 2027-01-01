import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { GUARDS_METADATA, MODULE_METADATA, PATH_METADATA } from "@nestjs/common/constants.js";
import {
  createMeetingInput,
  listMeetingsQuery,
  meetingOutcomeInput,
  meetingTimeProblem,
  setAvailabilityInput,
  updateMeetingInput,
  workingHoursProblem,
} from "@folio/contracts/calendar";
import { validateEntry } from "../dist/audit/append.js";
import { meetingIcs } from "../dist/calendar/ics.js";
import { canceledEmail, changedEmail, invitationEmail, readCustomerMail } from "../dist/calendar/invitation-mail.js";
import { CalendarModule } from "../dist/calendar/module.js";
import {
  attendeeChanges,
  busyTimes,
  customerHears,
  movedReminder,
  outcomeStep,
  remindAt,
  reminderStep,
  seesMeeting,
  shownCustomer,
  targetColumns,
  targetOf,
  timeTakenOf,
} from "../dist/calendar/rules.js";
import { PublicEndpointGuard } from "../dist/platform/public-endpoint.js";
import { renderSystemEmail, systemEmailIssues } from "../dist/platform/system-emails.js";
import { permissions } from "../dist/tenancy/permissions.js";
import { declaredCommandQuery, declaredPermissions } from "../dist/tenancy/pipeline.js";

const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const at = (time) => new Date(`2027-01-12T${time}:00Z`);
const base = { title: "Quote walkthrough", startsAt: "2027-01-12T14:00:00Z", endsAt: "2027-01-12T14:45:00Z", timeZone: "America/New_York" };
/** The fields a refused body names, or null when it is accepted. */
const refused = (schema, body) => {
  const result = schema.safeParse(body);
  return result.success ? null : [...new Set(result.error.issues.map((issue) => String(issue.path[0] ?? issue.keys?.[0] ?? "")))].sort();
};
const create = (changes = {}) => refused(createMeetingInput, { ...base, ...changes });

test("TC-CAL-002 AC-CAL-001 a meeting lasts 5 minutes to 12 hours, and the end is after the start", () => {
  const start = at("08:00");
  const after = (minutes) => meetingTimeProblem(start, new Date(start.getTime() + minutes * 60_000));
  assert.match(after(-1), /after the start/);
  assert.match(after(0), /after the start/);
  assert.match(after(4.99), /at least 5 minutes/);
  assert.equal(after(5), null);
  assert.equal(after(720), null);
  assert.match(after(720.01), /at most 12 hours/);
  assert.deepEqual(create({ endsAt: "2027-01-12T13:00:00Z" }), ["endsAt"]);
  assert.deepEqual(create({ endsAt: "2027-01-13T02:00:01Z" }), ["endsAt"]);
  // Written with offsets, these are 30 minutes apart although the clock reads earlier.
  assert.equal(create({ startsAt: "2027-01-12T14:00:00+02:00", endsAt: "2027-01-12T12:30:00Z" }), null);
  // Spring forward in New York on 14 March 2027: 1:30 to 3:30 on the wall is one hour.
  assert.equal(create({ startsAt: "2027-03-14T01:30:00-05:00", endsAt: "2027-03-14T03:30:00-04:00" }), null);
});

test("TC-CAL-002 AC-CAL-001 each field is checked and named", () => {
  assert.equal(create(), null);
  assert.deepEqual(refused(createMeetingInput, {}), ["endsAt", "startsAt", "timeZone", "title"], "an empty meeting is refused");
  assert.deepEqual(create({ title: "   " }), ["title"]);
  assert.equal(create({ title: "x".repeat(200) }), null);
  assert.deepEqual(create({ title: "x".repeat(201) }), ["title"]);
  assert.deepEqual(create({ title: "a\nb" }), ["title"]);
  assert.deepEqual(create({ startsAt: "tomorrow" }), ["startsAt"]);
  assert.deepEqual(create({ startsAt: "2027-01-12T14:00:00" }), ["startsAt"], "a time without an offset names no instant");
  assert.deepEqual(create({ timeZone: "Mars/Olympus" }), ["timeZone"]);
  assert.equal(create({ location: "x".repeat(500), notes: "x".repeat(5000) }), null);
  assert.deepEqual(create({ location: "x".repeat(501), notes: "x".repeat(5001) }), ["location", "notes"]);
  for (const minutes of [0, 5, 15, 30, 60]) assert.equal(create({ reminderMinutes: minutes }), null, String(minutes));
  for (const minutes of [-5, 1, 10, 61, "15", null]) assert.deepEqual(create({ reminderMinutes: minutes }), ["reminderMinutes"], String(minutes));
  assert.deepEqual(create({ status: "COMPLETED" }), ["status"], "a caller cannot set what the server decides");
  assert.deepEqual(create({ organizerMembershipId: id(1) }), ["organizerMembershipId"]);
});

test("TC-CAL-002 AC-CAL-001 1 to 20 different attendees and at most one record", () => {
  const people = (count) => Array.from({ length: count }, (_, place) => id(place + 1));
  assert.equal(create({ attendeeMembershipIds: people(1) }), null);
  assert.equal(create({ attendeeMembershipIds: people(20) }), null);
  assert.deepEqual(create({ attendeeMembershipIds: people(21) }), ["attendeeMembershipIds"]);
  assert.deepEqual(create({ attendeeMembershipIds: [] }), ["attendeeMembershipIds"]);
  assert.deepEqual(create({ attendeeMembershipIds: ["abcdef00-0000-4000-8000-000000000001", "ABCDEF00-0000-4000-8000-000000000001"] }), ["attendeeMembershipIds"], "one member twice");
  assert.equal(create({ target: { type: "deal", id: id(9) } }), null);
  assert.deepEqual(create({ target: [{ type: "deal", id: id(9) }, { type: "lead", id: id(8) }] }), ["target"], "two records");
  assert.deepEqual(create({ target: { type: "company", id: id(9) } }), ["target"]);
  assert.deepEqual(create({ target: { type: "deal", id: id(9), leadId: id(8) } }), ["target"]);
  assert.deepEqual(create({ inviteCustomer: true }), ["inviteCustomer"], "nobody to invite without a record");
  assert.equal(create({ inviteCustomer: true, target: { type: "lead", id: id(9) } }), null);
});

test("TC-CAL-002 a change needs a version, a field and both ends of a new time", () => {
  const update = (body) => refused(updateMeetingInput, body);
  assert.deepEqual(update({ expectedVersion: 1 }), [""]);
  assert.deepEqual(update({ title: "New" }), ["expectedVersion"]);
  assert.equal(update({ expectedVersion: 1, title: "New" }), null);
  assert.deepEqual(update({ expectedVersion: 1, startsAt: base.startsAt }), ["endsAt"]);
  assert.deepEqual(update({ expectedVersion: 1, endsAt: base.endsAt }), ["startsAt"]);
  assert.deepEqual(update({ expectedVersion: 1, startsAt: base.endsAt, endsAt: base.startsAt }), ["endsAt"]);
  assert.deepEqual(update({ expectedVersion: 1, title: "New", target: { type: "deal", id: id(1) } }), ["target"], "the record stays");
  assert.deepEqual(update({ expectedVersion: 1, inviteCustomer: false }), ["inviteCustomer"], "an invitation is not taken back");
  assert.equal(update({ expectedVersion: 1, location: null }), null);
  assert.deepEqual(refused(meetingOutcomeInput, { expectedVersion: 1, outcome: "SCHEDULED" }), ["outcome"], "nothing leads back");
});

test("TC-CAL-002 a calendar request covers up to 45 days of members or a team", () => {
  const list = (query) => refused(listMeetingsQuery, { from: "2027-01-01T00:00:00Z", to: "2027-01-08T00:00:00Z", ...query });
  assert.equal(list({}), null);
  assert.equal(list({ to: "2027-02-15T00:00:00Z" }), null, "45 days");
  assert.deepEqual(list({ to: "2027-02-15T00:00:01Z" }), ["to"]);
  assert.deepEqual(list({ to: "2027-01-01T00:00:00Z" }), ["to"]);
  const members = (count) => Array.from({ length: count }, (_, place) => id(place + 1)).join(",");
  assert.equal(list({ memberIds: members(20) }), null);
  assert.deepEqual(list({ memberIds: members(21) }), ["memberIds"]);
  assert.deepEqual(list({ memberIds: "" }), ["memberIds"]);
  assert.deepEqual(list({ memberIds: members(1), teamId: id(3) }), ["teamId"]);
  assert.deepEqual(list({ workspaceId: id(3) }), ["workspaceId"]);
});

test("TC-CAL-002 AC-CAL-002 attendees, the organizer and who sees the record see a meeting; for others it is busy time", () => {
  const meeting = { organizerMembershipId: id(1), attendees: [id(2), id(3)] };
  assert.ok(seesMeeting(id(2), meeting, false), "an attendee");
  assert.ok(seesMeeting(id(1), meeting, false), "the organizer");
  assert.ok(seesMeeting(id(9), meeting, true), "a member who sees the deal");
  assert.equal(seesMeeting(id(9), meeting, false), false);

  const hidden = { status: "SCHEDULED", startsAt: at("14:00"), endsAt: at("15:00"), attendees: [id(2), id(3)], title: "Secret", notes: "x" };
  assert.deepEqual(busyTimes(hidden, new Set([id(2)])), [{ membershipId: id(2), startsAt: "2027-01-12T14:00:00.000Z", endsAt: "2027-01-12T15:00:00.000Z" }]);
  assert.equal(busyTimes(hidden, new Set([id(2), id(3)])).length, 2);
  assert.deepEqual(busyTimes(hidden, new Set([id(9)])), [], "who else attends is not told");
  assert.deepEqual(busyTimes({ ...hidden, status: "CANCELED" }, new Set([id(2)])), []);
});

test("TC-CAL-002 AC-CAL-002 the invited customer is told only to who sees the record and, for a deal, the contact", () => {
  const customer = { id: id(4), name: "Dana Reyes", email: "dana@customer.test", sequence: 2 };
  const full = { name: "Dana Reyes", email: "dana@customer.test" };
  const nobody = new Set();
  const known = new Set([customer.email]);
  for (const type of ["lead", "contact"]) {
    assert.deepEqual(shownCustomer(customer, { type, id: id(5) }, { seesRecord: true, addresses: nobody }), full, `${type}: the record is the customer`);
    assert.equal(shownCustomer(customer, { type, id: id(5) }, { seesRecord: false, addresses: nobody }), null, type);
  }
  const deal = { type: "deal", id: id(5) };
  assert.deepEqual(shownCustomer(customer, deal, { seesRecord: true, addresses: known }), full);
  assert.deepEqual(shownCustomer(customer, deal, { seesRecord: true, addresses: nobody }), { name: null, email: null }, "the deal's contact is hidden from this reader");
  assert.equal(shownCustomer(customer, deal, { seesRecord: false, addresses: known }), null, "an attendee who cannot see the deal");
  assert.equal(shownCustomer(null, deal, { seesRecord: true, addresses: known }), null);
});

test("TC-CAL-002 a time outside the years the database reads is refused, not an error of the server", () => {
  assert.deepEqual(create({ startsAt: "9999-12-31T23:00:00-12:00", endsAt: "9999-12-31T23:30:00-12:00" }), ["endsAt", "startsAt"]);
  const list = (from, to) => refused(listMeetingsQuery, { from, to });
  assert.deepEqual(list("0000-01-01T00:00:00Z", "0000-01-02T00:00:00Z"), ["from", "to"]);
  assert.deepEqual(list("9999-12-30T00:00:00Z", "9999-12-31T23:59:00-12:00"), ["to"]);
  assert.equal(list("1999-12-27T00:00:00Z", "2000-02-07T00:00:00Z"), null, "the month view of January 2000");
});

test("TC-CAL-002 a meeting holds one record, or none", () => {
  for (const type of ["lead", "contact", "deal"]) {
    const columns = targetColumns({ type, id: id(5) });
    assert.equal(Object.values(columns).filter(Boolean).length, 1);
    assert.deepEqual(targetOf(columns), { type, id: id(5) });
  }
  assert.equal(targetOf(targetColumns(undefined)), null);
});

test("TC-CAL-002 AC-CAL-004 a scheduled meeting ends once; the same outcome again changes nothing", () => {
  const over = { status: "SCHEDULED", endsAt: at("15:00") };
  const now = at("15:00");
  for (const outcome of ["COMPLETED", "NO_SHOW", "CANCELED"]) {
    assert.equal(outcomeStep(over, outcome, now), "set");
    for (const status of ["COMPLETED", "NO_SHOW", "CANCELED"]) {
      assert.equal(outcomeStep({ ...over, status }, outcome, now), status === outcome ? "same" : "closed", `${status} -> ${outcome}`);
    }
  }
  const before = new Date(now.getTime() - 1);
  assert.equal(outcomeStep(over, "COMPLETED", before), "not-over");
  assert.equal(outcomeStep(over, "NO_SHOW", before), "not-over");
  assert.equal(outcomeStep(over, "CANCELED", before), "set");
});

test("TC-CAL-002 AC-CAL-005 the reminder is planned before the start, and again when the meeting moves", () => {
  const now = at("10:00");
  assert.deepEqual(remindAt(at("14:00"), 15, now), at("13:45"));
  assert.deepEqual(remindAt(at("14:00"), 0, now), at("14:00"));
  assert.deepEqual(remindAt(at("10:05"), 15, now), at("09:50"), "already due, so it goes out at once");
  assert.equal(remindAt(at("10:00"), 15, now), null, "it has begun");

  const planned = { startsAt: at("14:00"), reminderMinutes: 15, remindAt: at("13:45"), reminderGeneration: 3, reminderDoneAt: null };
  assert.equal(movedReminder(planned, { startsAt: at("14:00"), reminderMinutes: 15 }, now), null);
  assert.deepEqual(movedReminder(planned, { startsAt: at("16:00"), reminderMinutes: 15 }, now), { remindAt: at("15:45"), reminderGeneration: 4, reminderDoneAt: null });
  assert.deepEqual(movedReminder(planned, { startsAt: at("14:00"), reminderMinutes: 60 }, now).remindAt, at("13:00"));
  assert.deepEqual(movedReminder(planned, { startsAt: at("09:00"), reminderMinutes: 15 }, now), { remindAt: null, reminderGeneration: 4, reminderDoneAt: null }, "moved into the past");
  const reminded = { ...planned, reminderDoneAt: at("13:45") };
  assert.equal(movedReminder(reminded, { startsAt: at("14:00"), reminderMinutes: 5 }, at("13:46")), null, "one reminder per start");
  assert.deepEqual(movedReminder(reminded, { startsAt: at("16:00"), reminderMinutes: 15 }, at("13:46")), { remindAt: at("15:45"), reminderGeneration: 4, reminderDoneAt: null });
});

test("TC-CAL-002 AC-CAL-005 a reminder goes out once, in time, and never for a canceled or moved meeting", () => {
  const meeting = { status: "SCHEDULED", startsAt: at("14:00"), endsAt: at("15:00"), reminderMinutes: 15, remindAt: at("13:45"), reminderGeneration: 2, reminderDoneAt: null };
  const job = { generation: 2, now: at("13:45"), open: true };
  assert.equal(reminderStep(meeting, job), "send");
  assert.equal(reminderStep(meeting, { ...job, now: new Date(at("13:45").getTime() - 1) }), "early");
  assert.equal(reminderStep({ ...meeting, reminderDoneAt: at("13:45") }, job), "drop", "a job that runs twice");
  assert.equal(reminderStep(meeting, { ...job, generation: 1 }), "drop", "a job of the time before");
  for (const status of ["CANCELED", "COMPLETED", "NO_SHOW"]) assert.equal(reminderStep({ ...meeting, status }, job), "drop", status);
  assert.equal(reminderStep({ ...meeting, remindAt: null }, job), "drop");
  assert.equal(reminderStep(meeting, { ...job, now: at("14:59") }), "send", "late, while it still runs");
  assert.equal(reminderStep(meeting, { ...job, now: at("15:00") }), "settle", "nobody needs it once it is over");
  assert.equal(reminderStep(meeting, { ...job, open: false }), "wait", "a closed workspace");
  assert.equal(reminderStep(meeting, { ...job, open: false, now: at("15:00") }), "settle");
});

test("TC-CAL-002 an invited customer hears of the title, time and place only", () => {
  const before = { title: "Visit", startsAt: at("14:00"), endsAt: at("15:00"), timeZone: "UTC", location: null };
  assert.equal(customerHears(before, { ...before, notes: "internal", startsAt: new Date(before.startsAt) }), false);
  for (const change of [{ title: "Call" }, { startsAt: at("14:05") }, { endsAt: at("15:05") }, { timeZone: "Europe/London" }, { location: "Room 2" }]) {
    assert.equal(customerHears(before, { ...before, ...change }), true, Object.keys(change)[0]);
  }
  assert.deepEqual(attendeeChanges([id(1), id(2)], [id(2), id(3)]), { added: [id(3)], removed: [id(1)] });
});

test("TC-CAL-004 BR-CAL-007 whose time a change of a meeting takes", () => {
  const [a, b, c] = [id(1), id(2), id(3)];
  const time = { startsAt: "2027-01-12T14:00:00Z", endsAt: "2027-01-12T14:45:00Z" };
  for (const [what, input, expected] of [
    ["a new title", { title: "Plan" }, []],
    ["a new time", time, [a, b]],
    ["someone who joins", { attendeeMembershipIds: [a, b, c] }, [c]],
    ["someone who leaves", { attendeeMembershipIds: [a] }, []],
    ["a new time for other attendees", { ...time, attendeeMembershipIds: [b, c] }, [b, c]],
  ]) {
    assert.deepEqual(timeTakenOf([a, b], input), expected, what);
  }
});

test("TC-CAL-002 the calendar file keeps its lines whatever the title says", () => {
  const meeting = {
    id: id(7), title: "Visit; budget, plan\\B\r\nATTENDEE:mailto:x@example.test", startsAt: at("14:00"), endsAt: at("14:45"),
    location: null, canceled: false, sequence: 0, changedAt: at("09:00"),
  };
  const file = meetingIcs(meeting);
  const lines = file.split("\r\n");
  assert.equal(lines.at(-1), "");
  assert.equal(lines.filter((line) => line.startsWith("ATTENDEE")).length, 0, "a title adds no property");
  for (const line of [`UID:${id(7)}`, "DTSTART:20270112T140000Z", "DTEND:20270112T144500Z", "DTSTAMP:20270112T090000Z", "SEQUENCE:0", "STATUS:CONFIRMED"]) assert.ok(lines.includes(line), line);
  const unfolded = file.replaceAll("\r\n ", "");
  assert.ok(unfolded.includes(String.raw`SUMMARY:Visit\; budget\, plan\\B\nATTENDEE:mailto:x@example.test`));
  assert.ok(!/LOCATION|ORGANIZER|METHOD/.test(file));

  const long = meetingIcs({ ...meeting, title: "Größe 😀 ".repeat(20).trim(), location: "https://meet.example.test/a,b", canceled: true, sequence: 3 });
  for (const line of long.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
  assert.ok(!long.includes("\uFFFD"));
  assert.ok(long.replaceAll("\r\n ", "").includes("Größe 😀 ".repeat(20).trim()), "characters stay whole");
  assert.ok(long.includes("STATUS:CANCELLED") && long.includes("SEQUENCE:3"));
});

test("TC-CAL-002 the customer's emails are complete and their events are checked", () => {
  const values = { "workspace.name": "Northwind", "meeting.title": "Visit <b>now</b>", "meeting.time": "Tue 12 Jan 2027, 9:00 AM EST", "meeting.place": "12 Mill Lane" };
  for (const email of [invitationEmail, changedEmail, canceledEmail]) {
    assert.deepEqual(systemEmailIssues(email, email), [], email.key);
    const { subject, text, html } = renderSystemEmail(email, values, email);
    assert.ok(subject.includes("Northwind") && text.includes("9:00 AM EST"), email.key);
    assert.ok(!html.includes("<b>now</b>"), "a title is text, never markup");
    assert.ok(!text.includes("{{"));
  }
  const mail = { meetingId: id(1), kind: "INVITED", sequence: 0 };
  assert.deepEqual(readCustomerMail(mail), mail);
  for (const wrong of [null, {}, { ...mail, meetingId: "1" }, { ...mail, kind: "SPAM" }, { ...mail, sequence: "0" }, { ...mail, sequence: 0.5 }]) assert.equal(readCustomerMail(wrong), null);
});

test("TC-CAL-002 working hours are up to four separate stretches a day", () => {
  const day = (...stretches) => stretches.map(([startMinute, endMinute]) => ({ weekday: 1, startMinute, endMinute }));
  assert.equal(workingHoursProblem([]), null);
  assert.equal(workingHoursProblem(day([0, 1440])), null, "a whole day");
  assert.match(workingHoursProblem(day([540, 540])), /after its start/);
  assert.match(workingHoursProblem(day([540, 720], [700, 900])), /overlap/);
  assert.match(workingHoursProblem(day([540, 720], [720, 900])), /touch/);
  assert.equal(workingHoursProblem(day([780, 1020], [540, 720])), null, "in any order");
  assert.equal(workingHoursProblem([...day([540, 720]), { weekday: 2, startMinute: 600, endMinute: 900 }]), null, "days do not meet");
  assert.match(workingHoursProblem(day([0, 60], [120, 180], [240, 300], [360, 420], [480, 540])), /up to 4/);

  const week = (hours, timeZone = "Europe/Berlin") => refused(setAvailabilityInput, { timeZone, hours });
  assert.equal(week([]), null, "no working hours");
  assert.equal(week(day([540, 1020])), null);
  assert.deepEqual(week(day([540, 1441])), ["hours"]);
  assert.deepEqual(week([{ weekday: 0, startMinute: 0, endMinute: 60 }]), ["hours"]);
  assert.deepEqual(week([{ weekday: 8, startMinute: 0, endMinute: 60 }]), ["hours"]);
  assert.deepEqual(week(day([0.5, 60])), ["hours"]);
  assert.deepEqual(week([], "Nowhere"), ["timeZone"]);
  assert.deepEqual(refused(setAvailabilityInput, { timeZone: "UTC", hours: [], membershipId: id(1) }), ["membershipId"], "never another member's");
});

test("TC-CAL-002 every Calendar route runs the workspace pipeline with its permission", () => {
  const declared = [];
  const open = [];
  for (const controller of Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, CalendarModule)) {
    // A visitor has no workspace session: each of these routes must have the public guard instead.
    if (Reflect.getMetadata(PATH_METADATA, controller).startsWith("public/")) {
      for (const name of Object.getOwnPropertyNames(controller.prototype)) {
        const handler = controller.prototype[name];
        if (name === "constructor" || typeof Reflect.getMetadata(PATH_METADATA, handler) !== "string") continue;
        assert.deepEqual(Reflect.getMetadata(GUARDS_METADATA, handler), [PublicEndpointGuard], name);
        open.push(name);
      }
      continue;
    }
    assert.match(Reflect.getMetadata(PATH_METADATA, controller), /:workspaceId/);
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name];
      if (name === "constructor" || typeof handler !== "function" || typeof Reflect.getMetadata(PATH_METADATA, handler) !== "string") continue;
      const needed = declaredPermissions(handler);
      for (const permission of needed) assert.ok(permissions.includes(permission), permission);
      assert.deepEqual(declaredCommandQuery(handler), [], name);
      declared.push(`${name}:${needed.join("|")}`);
    }
  }
  assert.deepEqual(declared.sort(), [
    "create:meetings.write", "disconnect:meetings.read", "get:meetings.read", "list:booking-pages.manage", "list:meetings.read", "list:meetings.read", "outcome:meetings.write", "readHours:meetings.read",
    "reauthorize:meetings.write", "save:booking-pages.manage", "setHours:meetings.write", "start:meetings.write", "update:meetings.write",
  ]);
  assert.deepEqual(open.sort(), ["book", "cancel", "reschedule", "show", "show", "slots", "slots"]);
  for (const action of ["scheduled", "rescheduled", "updated", "completed", "no-show", "canceled"]) {
    assert.doesNotThrow(() => validateEntry({ action: `meeting.${action}`, entityType: "meeting", entityId: id(1), changes: { attendeeMembershipIds: Array.from({ length: 20 }, (_, n) => id(n)) } }));
  }
});
