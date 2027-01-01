import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";

// The web app's booking arithmetic, without a browser or a build. A contract is the only thing these files import.
const load = async (path) => {
  const source = stripTypeScriptTypes(await readFile(new URL(`../../web/features/${path}`, import.meta.url), "utf8"));
  const resolved = source.replace(/from "(@folio\/contracts\/[a-z-]+)"/g, (_all, name) => `from "${import.meta.resolve(name)}"`);
  return import(`data:text/javascript;base64,${Buffer.from(resolved).toString("base64")}`);
};
const { byDay, clockOf, dateOf, dateOfDay, dayOf, dayOfDate, monthStart, periodOf } = await load("public-booking/times.ts");
const { draftOf, newType, readDraft } = await load("calendar/booking-form.ts");
const DAY = 86_400_000;
const zones = ["America/New_York", "Europe/London", "Australia/Lord_Howe", "UTC", "Pacific/Kiritimati", "Pacific/Pago_Pago", "Africa/Cairo"];

test("TC-CAL-005 a visitor sees each time in the zone they chose", () => {
  const start = "2027-01-12T04:30:00.000Z";
  assert.deepEqual([dayOf(start, "America/New_York"), dayOf(start, "Asia/Tokyo")], ["2027-01-11", "2027-01-12"]);
  assert.equal(clockOf(start, "America/New_York"), "11:30 PM");
  assert.equal(dateOf(start, "America/New_York"), "Mon 11 Jan 2027");
  assert.equal(periodOf("2027-01-12T14:00:00Z", "2027-01-12T14:30:00Z", "America/New_York"), "Tue 12 Jan 2027, 9:00 AM to 9:30 AM EST");
  assert.match(periodOf("2027-07-12T14:00:00Z", "2027-07-12T14:30:00Z", "America/New_York"), /EDT$/);
});

test("TC-CAL-005 one request holds the whole month, in every zone and across clock changes", () => {
  for (const zone of zones) {
    for (let number = 1; number <= 12; number += 1) {
      const month = `2027-${String(number).padStart(2, "0")}`;
      const start = monthStart(month, zone);
      assert.equal(dayOf(start, zone), `${month}-01`, `${zone} ${month}`);
      assert.equal(dayOf(new Date(Date.parse(start) - 1).toISOString(), zone).startsWith(month), false, `${zone} ${month} begins there`);
      assert.equal(dayOf(new Date(Date.parse(start) + 32 * DAY).toISOString(), zone).startsWith(month), false, `${zone} ${month} ends within 32 days`);
    }
  }
});

test("TC-CAL-005 times are listed under their day, and the next month's are left for it", () => {
  const slots = ["2027-01-31T15:00:00Z", "2027-01-31T15:30:00Z", "2027-02-01T04:30:00Z", "2027-02-01T05:30:00Z"];
  const days = byDay(slots, "America/New_York", "2027-01");
  assert.deepEqual([...days], [["2027-01-31", slots.slice(0, 3)]]);
  assert.equal(byDay([], "UTC", "2027-01").size, 0);
  for (const day of ["2027-01-01", "2027-03-14", "2027-12-31"]) assert.equal(dayOfDate(dateOfDay(day)), day);
});

const filled = (changes = {}) => ({ ...newType(), name: "Intro call", ...changes });
const errorsOf = (draft, page = { teamId: null }) => readDraft(draft, page).errors;

test("TC-CAL-005 a booking page's form names the field to correct", () => {
  assert.deepEqual(Object.keys(errorsOf({ slug: "", active: true, types: [newType()] })).sort(), ["meetingTypes.0.name", "slug"]);
  for (const minutes of ["", "14", "241", "30.5", "-30", "3O", "1e2"]) {
    assert.deepEqual(Object.keys(errorsOf({ slug: "a", active: true, types: [filled({ minutes })] })), ["meetingTypes.0.durationMinutes"], minutes);
  }
  assert.deepEqual(Object.keys(errorsOf({ slug: "a", active: true, types: [filled(), filled({ name: "Other", notice: "" })] })), ["meetingTypes.1.noticeHours"]);
  assert.deepEqual(Object.keys(errorsOf({ slug: "a", active: true, types: [filled(), filled()] })), ["meetingTypes.1.name"], "two of one name");
});

test("TC-CAL-005 a page opened and saved unchanged is sent as it was", () => {
  const type = { id: "00000000-0000-4000-8000-000000000001", name: "Intro call", durationMinutes: 45, bufferBeforeMinutes: 5, bufferAfterMinutes: 10, noticeHours: 24, horizonDays: 60, location: "https://meet.test/x", questions: [{ key: "phone", required: true }, { key: "topic", required: false }] };
  const page = { slug: "intro", active: false, meetingTypes: [type] };
  const teamId = "00000000-0000-4000-8000-000000000002";
  assert.deepEqual(readDraft(draftOf(page, "Ada"), { teamId, version: 3 }).input, { ...page, teamId, expectedVersion: 3 });
  const fresh = draftOf(undefined, "Ada Byron");
  assert.deepEqual([fresh.slug, fresh.types.length], ["ada-byron", 1]);
  const { input } = readDraft({ ...fresh, types: [filled({ location: "" })] }, { teamId: null });
  assert.equal(input.meetingTypes[0].location, null);
  assert.ok(!("teamId" in input) && !("expectedVersion" in input) && !("id" in input.meetingTypes[0]));
});
