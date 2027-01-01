import assert from "node:assert/strict";
import { test } from "node:test";
import { bookingLimits } from "@folio/contracts/booking";
import { REFRESH_SECONDS, busyWindow, calendarHealth, dayStart, pushStep, retryDelayMs, storedBusy, watchDue } from "../dist/calendar/sync-rules.js";

const DAY = 86_400_000;
const at = (time) => new Date(`2027-03-01T${time}:00Z`);
const now = at("08:00");
const window = { from: now, to: at("20:00") };
const span = (from, to, eventId) => ({ startsAt: at(from), endsAt: at(to), ...(eventId ? { eventId } : {}) });
const times = (blocks) => blocks.map(({ startsAt, endsAt }) => `${startsAt.toISOString().slice(11, 16)}-${endsAt.toISOString().slice(11, 16)}`);
const store = (spans, own = []) => times(storedBusy(spans, new Set(own), window));

test("TC-CAL-003 AC-CAL-006 BR-CAL-005 busy times are kept as far ahead as a booking page offers times, and a day more", () => {
  const { from, to } = busyWindow(now);
  assert.equal((to - from) / DAY, 91);
  // A time offered on the last day, between two syncs, is known to its end with the free time after it.
  const lastStart = now.getTime() + REFRESH_SECONDS * 1000 + bookingLimits.horizonDays * DAY;
  assert.ok(to.getTime() > lastStart + (bookingLimits.maxMinutes + bookingLimits.buffer) * 60_000);
});

test("TC-CAL-003 AC-CAL-006 only times are stored, whatever else a provider sends", () => {
  const [block] = storedBusy([{ ...span("09:00", "10:00", "e-1"), subject: "Dentist", summary: "Dentist" }], new Set(), window);
  assert.deepEqual(Object.keys(block).sort(), ["endsAt", "startsAt"]);
});

test("TC-CAL-003 busy times are cut to the window, sorted, and joined where they overlap or touch", () => {
  assert.deepEqual(store([span("12:00", "13:00"), span("09:00", "10:00"), span("10:00", "10:30"), span("09:15", "09:20")]), ["09:00-10:30", "12:00-13:00"]);
  assert.deepEqual(store([span("07:00", "09:00"), span("19:00", "21:00")]), ["08:00-09:00", "19:00-20:00"]);
  assert.deepEqual(store([span("06:00", "08:00"), span("20:00", "21:00")]), [], "a time that only touches the window is outside it");
  assert.deepEqual(store([span("10:00", "10:30"), span("10:31", "11:00")]), ["10:00-10:30", "10:31-11:00"], "a minute apart stays apart");
});

test("TC-CAL-003 empty, reversed and unreadable times are left out", () => {
  assert.deepEqual(store([span("10:00", "10:00"), span("12:00", "11:00"), { startsAt: new Date("x"), endsAt: at("12:00") }, { startsAt: at("11:00"), endsAt: new Date("x") }]), []);
  assert.deepEqual(store([]), []);
});

test("TC-CAL-003 Folio's own events are not outside busy time", () => {
  assert.deepEqual(store([span("09:00", "10:00", "mine"), span("11:00", "12:00", "theirs"), span("13:00", "14:00")], ["mine"]), ["11:00-12:00", "13:00-14:00"]);
});

test("TC-CAL-003 AC-CAL-006 what a linked calendar needs for a meeting", () => {
  const meeting = { status: "SCHEDULED", endsAt: at("10:00"), version: 3 };
  const canceled = { ...meeting, status: "CANCELED" };
  const over = { ...meeting, endsAt: now };
  const synced = { externalId: "e", meetingVersion: 3 };
  const unanswered = { externalId: null, meetingVersion: 0 };
  const refused = { externalId: null, meetingVersion: 3 };
  for (const [what, args, step] of [
    ["a new meeting", [meeting, true, null], "create"],
    ["one that ends this moment", [over, true, null], "none"],
    ["a canceled one never written", [canceled, true, null], "none"],
    ["someone else's", [meeting, false, null], "none"],
    ["one already there", [meeting, true, synced], "none"],
    ["one that changed", [meeting, true, { externalId: "e", meetingVersion: 2 }], "update"],
    ["one whose record was merged after it was over", [over, true, { externalId: "e", meetingVersion: 2 }], "update"],
    ["a canceled one", [canceled, true, synced], "remove"],
    ["one the member no longer attends", [meeting, false, synced], "remove"],
    ["an attempt without an answer", [meeting, true, unanswered], "create"],
    ["an attempt without an answer, canceled since", [canceled, true, unanswered], "clear"],
    ["an attempt without an answer, left since", [meeting, false, unanswered], "clear"],
    ["a refused one", [meeting, true, refused], "none"],
    ["a refused one that changed", [{ ...meeting, version: 4 }, true, refused], "create"],
    ["a refused one, canceled since", [canceled, true, refused], "forget"],
  ])
    assert.equal(pushStep(...args, now), step, what);
});

test("TC-CAL-003 AC-CAL-014 failed syncs wait longer each time, up to the regular refresh", () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 1000].map((failures) => retryDelayMs(failures) / 60_000), [1, 2, 4, 8, 15, 15, 15]);
  assert.equal(retryDelayMs(0), 60_000);
});

test("TC-CAL-003 notices are asked for a day before they end", () => {
  const day = 86_400_000;
  assert.equal(watchDue(null, now), true);
  assert.equal(watchDue(new Date(now.getTime() + day), now), true);
  assert.equal(watchDue(new Date(now.getTime() + day + 1), now), false);
  assert.equal(watchDue(new Date(now.getTime() - 1), now), true);
});

test("TC-CAL-003 AC-CAL-014 how a linked calendar is doing", () => {
  const good = { lastSuccessAt: now, failures: 0 };
  assert.equal(calendarHealth({ lastSuccessAt: null, failures: 0 }, "ACTIVE"), "CONNECTING");
  assert.equal(calendarHealth(good, "ACTIVE"), "OK");
  assert.equal(calendarHealth({ ...good, failures: 1 }, "ACTIVE"), "DELAYED");
  assert.equal(calendarHealth({ ...good, failures: 9 }, "ERROR"), "DELAYED");
  assert.equal(calendarHealth(good, "NEEDS_REAUTH"), "NEEDS_REAUTH");
  assert.equal(calendarHealth(good, "SUSPENDED"), "SUSPENDED");
  assert.equal(calendarHealth(good, undefined), "SUSPENDED");
});

test("TC-CAL-003 an all-day event starts at midnight where its owner is", () => {
  assert.equal(dayStart("2027-01-15", "UTC").toISOString(), "2027-01-15T00:00:00.000Z");
  assert.equal(dayStart("2027-01-15", "America/New_York").toISOString(), "2027-01-15T05:00:00.000Z");
  assert.equal(dayStart("2027-07-15", "America/New_York").toISOString(), "2027-07-15T04:00:00.000Z");
  assert.equal(dayStart("2027-01-15", "Pacific/Kiritimati").toISOString(), "2027-01-14T10:00:00.000Z");
  assert.equal(dayStart("2027-03-14", "America/New_York").toISOString(), "2027-03-14T05:00:00.000Z", "the day the clocks go forward");
  assert.equal(dayStart("2027-11-07", "America/New_York").toISOString(), "2027-11-07T04:00:00.000Z", "the day they go back");
});
