import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { calendarHealths } from "@folio/contracts/calendar";

// The web app's calendar arithmetic. These files import nothing, so they run here without a browser or a build.
const load = async (path) => {
  const source = await readFile(new URL(`../../web/features/${path}`, import.meta.url), "utf8");
  return import(`data:text/javascript;base64,${Buffer.from(stripTypeScriptTypes(source)).toString("base64")}`);
};
const { addDays, addMinutes, daysOf, endWall, hoursShown, lanes, rangeTitle, readDay, readView, readWhose, step, stretchOn, suggestedStart, timeEdited, weekdayOf } = await load("calendar/range.ts");
const { fromZonedInput, toZonedInput } = await load("engagement/time.ts");
const { webAddress } = await load("calendar/web-address.ts");
const { linkState } = await load("calendar/link-state.ts");

test("TC-CAL-005 AC-CAL-013 the views show whole weeks from Monday", () => {
  assert.equal(weekdayOf("2026-12-14"), 1);
  assert.equal(weekdayOf("2026-12-20"), 7);
  assert.deepEqual(daysOf("day", "2026-12-16"), ["2026-12-16"]);
  const week = daysOf("week", "2026-12-20");
  assert.deepEqual([week.length, week[0], week[6]], [7, "2026-12-14", "2026-12-20"]);
  const lengths = { "2027-02-10": 28, "2026-12-16": 35, "2027-05-31": 42 };
  for (const [day, count] of Object.entries(lengths)) {
    const days = daysOf("month", day);
    assert.equal(days.length, count, day);
    assert.equal(weekdayOf(days[0]), 1);
    assert.ok(days.includes(`${day.slice(0, 7)}-01`) && days.includes(day));
  }
  assert.equal(addDays("2028-02-28", 1), "2028-02-29");
});

test("TC-CAL-005 no view asks for more than 45 days, also when clocks change", () => {
  for (const zone of ["America/New_York", "Europe/London", "Australia/Lord_Howe", "UTC", "Pacific/Kiritimati"]) {
    for (let month = 1; month <= 12; month += 1) {
      const days = daysOf("month", `2027-${String(month).padStart(2, "0")}-15`);
      const from = fromZonedInput(`${days[0]}T00:00`, zone);
      const to = fromZonedInput(`${addDays(days.at(-1), 1)}T00:00`, zone);
      assert.ok(Date.parse(to) - Date.parse(from) <= 45 * 86_400_000, `${zone} ${month}`);
      assert.equal(toZonedInput(new Date(from), zone), `${days[0]}T00:00`);
    }
  }
});

test("TC-CAL-005 steps and titles", () => {
  assert.equal(step("day", "2026-12-31", 1), "2027-01-01");
  assert.equal(step("week", "2026-12-28", 1), "2027-01-04");
  assert.equal(step("month", "2027-01-31", 1), "2027-02-28");
  assert.equal(step("month", "2027-01-15", -1), "2026-12-15");
  assert.equal(rangeTitle("week", "2026-12-16"), "14 to 20 December 2026");
  assert.equal(rangeTitle("week", "2026-12-01"), "30 November to 6 December 2026");
  assert.equal(rangeTitle("week", "2026-12-31"), "28 December 2026 to 3 January 2027");
  assert.equal(rangeTitle("month", "2026-12-31"), "December 2026");
  assert.equal(rangeTitle("day", "2026-12-16"), "Wed 16 December 2026");
});

test("TC-CAL-005 an address with nonsense shows today, this week and one's own calendar", () => {
  const today = "2026-12-16";
  assert.equal(readDay("2027-01-02", today), "2027-01-02");
  for (const wrong of [null, "", "2027-02-30", "2027-13-01", "1999-12-31", "2027-1-2", "x"]) assert.equal(readDay(wrong, today), today, String(wrong));
  assert.equal(readView("month"), "month");
  assert.equal(readView("year"), "week");
  const id = "00000000-0000-4000-8000-000000000001";
  assert.deepEqual(readWhose(`team:${id}`), { kind: "team", id });
  assert.deepEqual(readWhose(`member:${id}`), { kind: "member", id });
  for (const wrong of [null, "me", `role:${id}`, "team:1", `team:${id}&from=x`]) assert.deepEqual(readWhose(wrong), { kind: "me" });
});

test("TC-CAL-005 a meeting lies on each day it touches", () => {
  const on = (day, start, end) => stretchOn(day, start, end);
  assert.deepEqual(on("2026-12-16", "2026-12-16T09:00", "2026-12-16T10:30"), { start: 540, end: 630 });
  assert.equal(on("2026-12-15", "2026-12-16T09:00", "2026-12-16T10:30"), null);
  assert.deepEqual(on("2026-12-16", "2026-12-16T22:00", "2026-12-17T01:00"), { start: 1320, end: 1440 });
  assert.deepEqual(on("2026-12-17", "2026-12-16T22:00", "2026-12-17T01:00"), { start: 0, end: 60 });
  assert.equal(on("2026-12-17", "2026-12-16T22:00", "2026-12-17T00:00"), null, "it ends as the day begins");
  assert.deepEqual(on("2026-11-01", "2026-11-01T01:45", "2026-11-01T01:15"), { start: 105, end: 105 }, "clocks went back");
});

test("TC-CAL-005 meetings at the same time stand side by side", () => {
  const placed = lanes([{ key: "a", start: 540, end: 600 }, { key: "b", start: 570, end: 630 }, { key: "c", start: 600, end: 660 }, { key: "d", start: 700, end: 760 }]);
  const of = Object.fromEntries(placed.map(({ key, lane, lanes: count }) => [key, [lane, count]]));
  assert.deepEqual(of, { a: [0, 2], b: [1, 2], c: [0, 2], d: [0, 1] });
  assert.deepEqual(lanes([{ start: 540, end: 545 }, { start: 550, end: 555 }]).map(({ lane }) => lane), [0, 1], "short ones are drawn 30 minutes high");
  assert.deepEqual(lanes([]), []);
  assert.deepEqual(hoursShown([]), { from: 8, to: 18 });
  assert.deepEqual(hoursShown([{ start: 390, end: 450 }, { start: 1410, end: 1440 }]), { from: 6, to: 24 });
});

test("TC-CAL-005 a new meeting starts at the next hour today and at 9:00 on a later day", () => {
  assert.deepEqual(suggestedStart("2026-12-16", "2026-12-16T09:20"), { date: "2026-12-16", time: "10:00" });
  assert.deepEqual(suggestedStart("2026-12-16", "2026-12-16T23:20"), { date: "2026-12-17", time: "09:00" });
  assert.deepEqual(suggestedStart("2026-12-20", "2026-12-16T09:20"), { date: "2026-12-20", time: "09:00" });
  assert.deepEqual(suggestedStart("2026-12-01", "2026-12-16T09:20"), { date: "2026-12-16", time: "10:00" }, "never in the past");
  assert.equal(addMinutes("23:45", 30), "00:15");
  assert.equal(endWall("2026-12-31", "23:00", "01:00"), "2027-01-01T01:00");
  assert.equal(endWall("2026-12-31", "09:00", "09:30"), "2026-12-31T09:30");
});

test("TC-CAL-005 a meeting keeps its instant when only other fields are edited", () => {
  // Clocks go back in New York on 1 November 2026, so 1:30 AM comes twice; the form shows both the same.
  const second = "2026-11-01T06:30:00.000Z";
  const wall = toZonedInput(new Date(second), "America/New_York");
  assert.equal(wall, "2026-11-01T01:30");
  assert.notEqual(fromZonedInput(wall, "America/New_York"), second, "reading the form back would move it");
  const fields = { title: "Visit", date: "2026-11-01", start: "1:30 AM", end: "2:00 AM", timeZone: "America/New_York" };
  assert.equal(timeEdited(fields, { ...fields, title: "Call" }), false);
  for (const change of [{ date: "2026-11-02" }, { start: "1:45 AM" }, { end: "2:15 AM" }, { timeZone: "Europe/London" }]) assert.equal(timeEdited(fields, { ...fields, ...change }), true, Object.keys(change)[0]);
});

test("TC-CAL-005 only web addresses become links", () => {
  assert.equal(webAddress("https://meet.example.test/abc"), "https://meet.example.test/abc");
  for (const text of ["javascript:alert(1)", "data:text/html,x", "12 Mill Lane", "https://", "see https://x.test", "https://a.test b", "//evil.test"]) assert.equal(webAddress(text), null, text);
});

test("TC-CAL-003 AC-CAL-014 a linked calendar says how it is doing, and what the member can do", () => {
  const state = (health, lastErrorCode = null) => linkState({ health, lastErrorCode });
  const labels = calendarHealths.map((health) => state(health).label);
  assert.equal(new Set(labels).size, calendarHealths.length, "every state has words of its own");
  assert.equal(state("OK").detail, null);
  assert.match(state("DELAYED", "PROVIDER_UNAVAILABLE").detail, /keeps trying/);
  assert.match(state("DELAYED", "PROVIDER_DISABLED").detail, /switched this provider off/);
  assert.match(state("NEEDS_REAUTH", "GRANT_REFUSED").detail, /Reconnect/);
  assert.equal(state("OK", "EVENT_REFUSED").label, "Partly synced");
  assert.equal(state("NEEDS_REAUTH", "EVENT_REFUSED").label, "Reconnect needed", "the larger problem comes first");
  assert.equal(state("LATER").label, "Unknown", "a state this page does not know yet breaks nothing");
});
