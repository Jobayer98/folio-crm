import assert from "node:assert/strict";
import { test } from "node:test";
import { ZoneClock, anyoneFree, collides, freeStarts, isFreeAt } from "../dist/calendar/slots.js";

const MINUTE = 60_000;
const at = (iso) => Date.parse(iso);
const weekdays = [1, 2, 3, 4, 5, 6, 7];
const hours = (startMinute, endMinute, days = weekdays) => days.map((weekday) => ({ weekday, startMinute, endMinute }));
const host = (timeZone, stretches, taken = []) => ({ timeZone, hours: stretches, taken });
const busy = (from, to, bufferBefore = 0, bufferAfter = 0) => ({ startsAt: at(from), endsAt: at(to), bufferBefore, bufferAfter });
const rules = (changes = {}) => ({ durationMinutes: 30, bufferBeforeMinutes: 0, bufferAfterMinutes: 0, noticeHours: 0, horizonDays: 90, ...changes });
const range = (from, to, now = from) => ({ from: at(from), to: at(to), now: at(now) });
const clock = (starts) => starts.map((start) => new Date(start).toISOString().slice(11, 16));
const iso = (starts) => starts.map((start) => new Date(start).toISOString().slice(0, 16));
// A Tuesday, a day of working hours from 9 to 11 in UTC.
const day = range("2027-01-12T00:00Z", "2027-01-13T00:00Z");
const nineToEleven = (...taken) => host("UTC", hours(540, 660), taken);

test("TC-CAL-001 AC-CAL-007 free times fill the working hours and end with them", () => {
  assert.deepEqual(clock(freeStarts(nineToEleven(), rules(), day)), ["09:00", "09:30", "10:00", "10:30"]);
  assert.deepEqual(clock(freeStarts(nineToEleven(), rules({ durationMinutes: 45 }), day)), ["09:00", "09:30", "10:00"], "the last one would run over");
  assert.deepEqual(clock(freeStarts(nineToEleven(), rules({ durationMinutes: 120 }), day)), ["09:00"]);
  assert.deepEqual(freeStarts(nineToEleven(), rules({ durationMinutes: 121 }), day), []);
  assert.equal(freeStarts(nineToEleven(), rules({ durationMinutes: 15 }), day).length, 8);
  assert.equal(freeStarts(nineToEleven(), rules({ durationMinutes: 5 }), day).length, 8, "a meeting made shorter lists no more starts");
});

test("TC-CAL-001 AC-CAL-007 no working hours, or none that day, is no free time", () => {
  assert.deepEqual(freeStarts(host("UTC", []), rules(), day), []);
  assert.deepEqual(freeStarts(host("UTC", hours(540, 660, [1, 3])), rules(), day), [], "2027-01-12 is a Tuesday");
  assert.equal(freeStarts(host("UTC", hours(540, 660, [2])), rules(), day).length, 4);
  assert.deepEqual(clock(freeStarts(host("UTC", [...hours(540, 600), ...hours(1380, 1440)]), rules(), day)), ["09:00", "09:30", "23:00", "23:30"], "two stretches, one to midnight");
});

test("TC-CAL-001 AC-CAL-007 what is busy is left out, and what only touches is not", () => {
  assert.deepEqual(clock(freeStarts(nineToEleven(busy("2027-01-12T09:30Z", "2027-01-12T10:00Z")), rules(), day)), ["09:00", "10:00", "10:30"]);
  assert.deepEqual(clock(freeStarts(nineToEleven(busy("2027-01-12T09:59Z", "2027-01-12T10:01Z")), rules(), day)), ["09:00", "10:30"], "a minute is enough");
  assert.deepEqual(freeStarts(nineToEleven(busy("2027-01-11T00:00Z", "2027-01-14T00:00Z")), rules(), day), [], "days away");
});

test("TC-CAL-001 AC-CAL-007 free time around a meeting is kept on both sides, and shared", () => {
  const taken = ["2027-01-12T10:00Z", "2027-01-12T10:30Z"];
  const starts = (changes, before = 0, after = 0) => clock(freeStarts(nineToEleven(busy(...taken, before, after)), rules(changes), day));
  assert.deepEqual(starts({}), ["09:00", "09:30", "10:30"]);
  assert.deepEqual(starts({ bufferAfterMinutes: 1 }), ["09:00", "10:30"], "its own time after");
  assert.deepEqual(starts({ bufferBeforeMinutes: 1 }), ["09:00", "09:30"], "its own time before");
  assert.deepEqual(starts({}, 15, 15), ["09:00"], "the time the other meeting keeps");
  const next = { startsAt: at("2027-01-12T10:15Z"), endsAt: at("2027-01-12T10:45Z"), bufferBefore: 15, bufferAfter: 0 };
  const nine15 = at("2027-01-12T09:30Z");
  assert.equal(collides(nine15, rules({ bufferAfterMinutes: 15 }), next), false, "15 minutes after and 15 before are the same 15 minutes");
  assert.equal(collides(nine15, rules({ bufferAfterMinutes: 16 }), next), true);
});

test("TC-CAL-001 AC-CAL-007 notice and horizon bound what is offered, to the minute", () => {
  const two = range("2027-01-12T00:00Z", "2027-01-14T00:00Z", "2027-01-12T08:00Z");
  assert.equal(iso(freeStarts(nineToEleven(), rules({ noticeHours: 1 }), two))[0], "2027-01-12T09:00", "exactly the notice is enough");
  assert.equal(iso(freeStarts(nineToEleven(), rules({ noticeHours: 2 }), two))[0], "2027-01-12T10:00");
  assert.equal(iso(freeStarts(nineToEleven(), rules({ noticeHours: 24 }), two))[0], "2027-01-13T09:00");
  const week = { ...range("2027-01-12T00:00Z", "2027-01-19T00:00Z"), now: at("2027-01-12T09:30Z") };
  assert.equal(iso(freeStarts(nineToEleven(), rules({ horizonDays: 1 }), week)).at(-1), "2027-01-13T09:30", "the horizon itself is still offered");
  assert.deepEqual(freeStarts(nineToEleven(), rules({ noticeHours: 336, horizonDays: 1 }), week), [], "more notice than horizon leaves nothing");
  assert.deepEqual(freeStarts(nineToEleven(), rules(), { ...week, now: at("2027-02-01T00:00Z") }), [], "nothing in the past");
});

test("TC-CAL-001 AC-CAL-007 working hours keep their wall clock when clocks change", () => {
  const newYork = host("America/New_York", hours(540, 570, [6, 7, 1]));
  // Forward on 14 March 2027, back on 7 November 2027.
  assert.deepEqual(iso(freeStarts(newYork, rules(), range("2027-03-13T00:00Z", "2027-03-16T00:00Z"))), ["2027-03-13T14:00", "2027-03-14T13:00", "2027-03-15T13:00"]);
  assert.deepEqual(iso(freeStarts(newYork, rules(), range("2027-11-06T00:00Z", "2027-11-09T00:00Z"))), ["2027-11-06T13:00", "2027-11-07T14:00", "2027-11-08T14:00"]);
});

test("TC-CAL-001 AC-CAL-007 an hour that is skipped or happens twice is never outside working hours", () => {
  const night = host("America/New_York", hours(60, 240, [7]));
  // 1:00 to 4:00 is two hours when 2:00 to 3:00 is skipped.
  const spring = freeStarts(night, rules(), range("2027-03-14T00:00Z", "2027-03-15T00:00Z"));
  assert.deepEqual([spring.length, iso(spring)[0], iso(spring).at(-1)], [4, "2027-03-14T06:00", "2027-03-14T07:30"]);
  const only = freeStarts(host("America/New_York", hours(120, 180, [7])), rules(), range("2027-03-14T00:00Z", "2027-03-15T00:00Z"));
  assert.deepEqual(only, [], "working hours that do not exist that day");
  const autumn = freeStarts(night, rules(), range("2027-11-07T00:00Z", "2027-11-08T00:00Z"));
  assert.equal(new Set(autumn).size, autumn.length);
  assert.equal(iso(autumn).at(-1), "2027-11-07T08:30", "ends at 4:00 EST");
});

test("TC-CAL-001 a zone's clock is read right at its edges", () => {
  const half = new ZoneClock("Australia/Lord_Howe");
  assert.equal(half.offsetAt(at("2027-07-01T00:00Z")) / MINUTE, 630);
  assert.equal(half.offsetAt(at("2027-01-01T00:00Z")) / MINUTE, 660);
  const twice = new ZoneClock("America/New_York").instantsOf(at("2027-11-07T01:30Z"));
  assert.deepEqual(iso([twice.first, twice.last]), ["2027-11-07T05:30", "2027-11-07T06:30"]);
  const never = new ZoneClock("America/New_York").instantsOf(at("2027-03-14T02:30Z"));
  assert.deepEqual(iso([never.first, never.last]), ["2027-03-14T07:00", "2027-03-14T07:00"], "the moment the clock jumps");
  assert.equal(iso([new ZoneClock("Pacific/Kiritimati").dayOf(at("2027-01-11T10:00Z"))])[0], "2027-01-12T00:00");
});

test("TC-CAL-001 AC-CAL-007 a time that is offered is found again when it is checked alone", () => {
  for (const zone of ["America/New_York", "Australia/Lord_Howe", "Asia/Kathmandu"]) {
    const one = host(zone, hours(547, 1033), [busy("2027-03-16T15:00Z", "2027-03-16T16:10Z", 10, 5)]);
    for (const length of [15, 25, 50, 240]) {
      const wanted = rules({ durationMinutes: length, noticeHours: 5, bufferAfterMinutes: 10 });
      const asked = range("2027-03-12T03:17Z", "2027-03-19T00:00Z");
      const offered = freeStarts(one, wanted, asked);
      assert.ok(offered.length > 0);
      assert.ok(offered.every((start) => isFreeAt(one, wanted, start, asked.now)), `${zone} ${length}`);
      assert.equal(isFreeAt(one, wanted, offered[0] + MINUTE, asked.now), false, "no other time is accepted");
    }
  }
});

test("TC-CAL-001 TC-CAL-004 AC-CAL-008 a time is gone once it is booked", () => {
  const start = at("2027-01-12T09:30Z");
  assert.equal(isFreeAt(nineToEleven(), rules(), start, day.now), true);
  assert.equal(isFreeAt(nineToEleven(busy("2027-01-12T09:30Z", "2027-01-12T10:00Z")), rules(), start, day.now), false);
});

test("TC-CAL-001 AC-CAL-007 a team's times are those when anyone is free, without saying who", () => {
  const first = nineToEleven(busy("2027-01-12T09:00Z", "2027-01-12T10:00Z"));
  const second = nineToEleven(busy("2027-01-12T09:30Z", "2027-01-12T11:00Z"));
  const found = anyoneFree([first, second], rules(), day);
  assert.deepEqual(clock(found), ["09:00", "10:00", "10:30"]);
  assert.ok(found.every((start) => typeof start === "number"), "only times");
  assert.deepEqual(anyoneFree([], rules(), day), []);
});
