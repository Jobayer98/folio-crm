import assert from "node:assert/strict";
import { test } from "node:test";
import { createTicketInput, formatMinutes, parseMinutes, saveBusinessHoursInput, saveSlaPolicyInput, ticketStatuses, updateTicketInput } from "@folio/contracts/tickets";
import { BusinessCalendar } from "../dist/support/business-time.js";
import { clockView, clocksOf, columnsOf, isTold, moveClocks, nextAlert, reschedule, runs, startClocks, takeAlerts } from "../dist/support/clocks.js";
import { hoursChanges, targetChanges } from "../dist/support/sla-changes.js";
import { can, permissions } from "../dist/tenancy/permissions.js";

const days = (weekdays, start = 9, end = 17) => weekdays.map((weekday) => ({ weekday, startMinute: start * 60, endMinute: end * 60 }));
const office = { days: days([1, 2, 3, 4, 5]), holidays: [], timezone: "America/New_York" };
const calendar = (change = {}) => new BusinessCalendar({ ...office, ...change });
const at = (text) => new Date(text);
const H = 3600;
/** The due time of `hours` from `from`, as an instant. */
const due = (hours, from, change) => calendar(change).after(at(from), hours * H)?.toISOString();

test("AC-SUP-005 a 4-hour target from Friday 16:00 is due Monday 12:00", () => {
  // 15 January 2027 is a Friday; New York is 5 hours behind UTC.
  assert.equal(due(4, "2027-01-15T16:00:00-05:00"), at("2027-01-18T12:00:00-05:00").toISOString());
  assert.equal(calendar().secondsBetween(at("2027-01-15T16:00:00-05:00"), at("2027-01-18T12:00:00-05:00")), 4 * H);
});

test("AC-SUP-005 holidays are skipped, one after the other too", () => {
  assert.equal(due(4, "2027-01-15T16:00:00-05:00", { holidays: ["2027-01-18"] }), at("2027-01-19T12:00:00-05:00").toISOString());
  assert.equal(due(4, "2027-01-15T16:00:00-05:00", { holidays: ["2027-01-18", "2027-01-19"] }), at("2027-01-20T12:00:00-05:00").toISOString());
  assert.equal(due(1, "2027-01-15T10:00:00-05:00", { holidays: ["2027-01-15"] }), at("2027-01-18T10:00:00-05:00").toISOString(), "made on a holiday");
  assert.equal(due(4, "2027-01-15T16:00:00-05:00", { holidays: ["2027-01-16"] }), at("2027-01-18T12:00:00-05:00").toISOString(), "a holiday on a closed day changes nothing");
});

test("AC-SUP-005 the clocks change over the weekend, and the due time keeps its clock time", () => {
  assert.equal(due(4, "2027-03-12T16:00:00-05:00"), at("2027-03-15T12:00:00-04:00").toISOString(), "spring forward");
  assert.equal(due(4, "2027-11-05T16:00:00-04:00"), at("2027-11-08T12:00:00-05:00").toISOString(), "fall back");
});

test("AC-SUP-005 on the day the clocks change, what really passes counts", () => {
  const always = { days: days([1, 2, 3, 4, 5, 6, 7], 0, 24) };
  const length = (day, next) => calendar(always).secondsBetween(at(day), at(next));
  assert.equal(length("2027-03-14T00:00:00-05:00", "2027-03-15T00:00:00-04:00"), 23 * H);
  assert.equal(length("2027-11-07T00:00:00-04:00", "2027-11-08T00:00:00-05:00"), 25 * H);
  assert.equal(length("2027-01-15T00:00:00-05:00", "2027-01-16T00:00:00-05:00"), 24 * H);
  assert.equal(due(24, "2027-03-13T12:00:00-05:00", always), at("2027-03-14T13:00:00-04:00").toISOString());
  // 02:30 does not exist on 14 March: the day opens at 03:30.
  const early = { days: [{ weekday: 7, startMinute: 150, endMinute: 600 }] };
  assert.equal(due(1, "2027-03-14T00:00:00-05:00", early), at("2027-03-14T04:30:00-04:00").toISOString());
  // 01:30 comes twice on 7 November: the day opens at the first.
  const twice = { days: [{ weekday: 7, startMinute: 90, endMinute: 600 }] };
  assert.equal(due(1, "2027-11-07T00:00:00-04:00", twice), at("2027-11-07T01:30:00-05:00").toISOString());
});

test("AC-SUP-005 the day is the workspace's, whatever the day is in UTC", () => {
  const tokyo = { timezone: "Asia/Tokyo" };
  // Monday 09:00 in Tokyo is Monday 00:00 UTC; Sunday 23:59 UTC is Monday 08:59 there.
  assert.equal(due(1, "2027-01-17T23:59:00Z", tokyo), "2027-01-18T01:00:00.000Z");
  const auckland = { timezone: "Pacific/Auckland" };
  assert.equal(due(8, "2027-01-17T12:00:00Z", auckland), "2027-01-18T04:00:00.000Z");
  assert.equal(due(1, "2027-01-18T00:00:00Z", { timezone: "Asia/Kathmandu" }), "2027-01-18T04:15:00.000Z", "a quarter-hour offset");
});

test("TC-SUP-001 edges: before opening, at closing, after closing, exact fits and nothing to wait for", () => {
  const friday = (time) => `2027-01-15T${time}:00-05:00`;
  assert.equal(due(1, friday("06:00")), at(friday("10:00")).toISOString());
  assert.equal(due(8, friday("09:00")), at(friday("17:00")).toISOString(), "a full day ends at closing, not at the next opening");
  assert.equal(due(1, friday("17:00")), at("2027-01-18T10:00:00-05:00").toISOString());
  assert.equal(due(1, friday("23:30")), at("2027-01-18T10:00:00-05:00").toISOString());
  for (const nothing of [0, -5]) assert.equal(due(nothing, friday("06:00")), at(friday("06:00")).toISOString());
  const { secondsBetween } = { secondsBetween: (from, to) => calendar().secondsBetween(at(from), at(to)) };
  assert.equal(secondsBetween(friday("17:00"), "2027-01-18T09:00:00-05:00"), 0, "the weekend");
  assert.equal(secondsBetween(friday("12:00"), friday("10:00")), 0, "backwards");
  assert.equal(secondsBetween(friday("06:00"), "2027-01-18T23:00:00-05:00"), 16 * H);
});

test("TC-SUP-001 different hours per day, and hours too short to ever reach a target", () => {
  const uneven = { days: [...days([1], 9, 12), ...days([3], 13, 24)] };
  assert.equal(due(4, "2027-01-18T10:00:00-05:00", uneven), at("2027-01-20T15:00:00-05:00").toISOString());
  assert.equal(calendar({ days: [{ weekday: 1, startMinute: 0, endMinute: 1 }] }).after(at("2027-01-18T10:00:00Z"), 60_000 * 60), null);
  assert.equal(calendar().after(at("2027-01-18T10:00:00Z"), 60_000 * 60) instanceof Date, true, "the longest target fits normal hours");
});

const targets = { NORMAL: { FIRST_RESPONSE: 60, RESOLUTION: 240 }, URGENT: { FIRST_RESPONSE: 30, RESOLUTION: 120 }, LOW: { FIRST_RESPONSE: null, RESOLUTION: 480 } };
const monday = (time) => at(`2027-01-18T${time}:00-05:00`);
const rules = (time, change = {}) => ({ now: monday(time), calendar: calendar(), targets, ...change });
const open = { status: "OPEN", priority: "NORMAL", answered: false };
const started = (time = "10:00", state = open, change = {}) => startClocks(state, rules(time, change));
const iso = (date) => date?.toISOString() ?? null;

test("TC-SUP-001 a new ticket starts both clocks with its priority's targets", () => {
  const clocks = started();
  assert.deepEqual([clocks.FIRST_RESPONSE.targetMinutes, iso(clocks.FIRST_RESPONSE.dueAt), iso(clocks.FIRST_RESPONSE.warnAt)], [60, iso(monday("11:00")), iso(monday("10:48"))]);
  assert.deepEqual([clocks.RESOLUTION.targetMinutes, iso(clocks.RESOLUTION.dueAt), iso(clocks.RESOLUTION.warnAt)], [240, iso(monday("14:00")), iso(monday("13:12"))]);
  assert.equal(iso(nextAlert(clocks)), iso(monday("10:48")));
  const low = started("10:00", { ...open, priority: "LOW" });
  assert.equal(low.FIRST_RESPONSE.targetMinutes, null);
  assert.equal(low.FIRST_RESPONSE.dueAt, null, "no target, never due");
  assert.equal(iso(nextAlert(low)), iso(low.RESOLUTION.warnAt));
});

test("TC-SUP-001 without business hours, or without a policy, nothing is ever due", () => {
  for (const change of [{ calendar: null }, { targets: {} }]) {
    const clocks = started("10:00", open, change);
    assert.deepEqual([clocks.FIRST_RESPONSE.targetMinutes, clocks.RESOLUTION.targetMinutes, nextAlert(clocks)], [null, null, null]);
    assert.equal(clockView("RESOLUTION", clocks.RESOLUTION, "OPEN", rules("12:00", change)), null);
  }
});

test("AC-SUP-006 which clock runs in which status", () => {
  const running = (answered) => Object.fromEntries(ticketStatuses.map((status) => [status, ["FIRST_RESPONSE", "RESOLUTION"].filter((target) => runs(target, { status, answered }))]));
  assert.deepEqual(running(false), { NEW: ["FIRST_RESPONSE", "RESOLUTION"], OPEN: ["FIRST_RESPONSE", "RESOLUTION"], PENDING: ["FIRST_RESPONSE"], RESOLVED: [], CLOSED: [] });
  assert.deepEqual(running(true), { NEW: ["RESOLUTION"], OPEN: ["RESOLUTION"], PENDING: [], RESOLVED: [], CLOSED: [] });
});

test("AC-SUP-006 the resolution clock rests in PENDING and goes on with what it had used", () => {
  const answered = { ...open, answered: true };
  const first = moveClocks(started("10:00"), open, answered, rules("10:30")).clocks;
  assert.deepEqual([first.FIRST_RESPONSE.usedSeconds, first.FIRST_RESPONSE.runningSince, first.FIRST_RESPONSE.dueAt], [1800, null, null], "stopped by the reply");
  assert.equal(iso(first.RESOLUTION.dueAt), iso(monday("14:00")), "the reply leaves the other alone");
  const waiting = { ...answered, status: "PENDING" };
  const paused = moveClocks(first, answered, waiting, rules("11:00")).clocks;
  assert.deepEqual([paused.RESOLUTION.usedSeconds, paused.RESOLUTION.runningSince, paused.RESOLUTION.dueAt, nextAlert(paused)], [H, null, null, null]);
  const resumed = moveClocks(paused, waiting, answered, rules("15:00")).clocks;
  // Three hours left: two today and one tomorrow.
  assert.equal(iso(resumed.RESOLUTION.dueAt), iso(at("2027-01-19T10:00:00-05:00")));
  const view = (clocks, status, time) => clockView("RESOLUTION", clocks.RESOLUTION, status, rules(time));
  assert.deepEqual(view(paused, "PENDING", "14:00"), { state: "PAUSED", targetMinutes: 240, usedSeconds: H, dueAt: null, breachedAt: null });
  assert.equal(view(resumed, "OPEN", "15:30").usedSeconds, 1.5 * H);
  assert.equal(clockView("FIRST_RESPONSE", paused.FIRST_RESPONSE, "PENDING", rules("14:00")).state, "STOPPED", "answered is not waiting");
});

test("AC-SUP-006 clients cannot set a clock", () => {
  const create = { subject: "Torn", requesterContactId: "3c2b1a0f-9e8d-4c7b-8a6f-5e4d3c2b1a0f" };
  const fields = Object.keys(columnsOf(started()));
  assert.equal(fields.length, 15);
  for (const field of [...fields, "firstResponse", "resolution", "firstRespondedAt", "resolvedAt", "breaches"]) {
    assert.equal(createTicketInput.safeParse({ ...create, [field]: null }).success, false, field);
    assert.equal(updateTicketInput.safeParse({ expectedVersion: 1, status: "OPEN", [field]: null }).success, false, field);
  }
});

test("TC-SUP-001 resolving stops both clocks, and the customer's reply starts the resolution again", () => {
  const resolved = { ...open, status: "RESOLVED" };
  const stopped = moveClocks(started("10:00"), open, resolved, rules("10:30"));
  assert.deepEqual([stopped.missed, nextAlert(stopped.clocks)], [[], null], "a ticket solved without a reply is no missed reply");
  const again = moveClocks(stopped.clocks, resolved, open, rules("16:00")).clocks;
  assert.deepEqual([again.RESOLUTION.usedSeconds, iso(again.RESOLUTION.runningSince)], [1800, iso(monday("16:00"))]);
  assert.equal(iso(again.FIRST_RESPONSE.dueAt), iso(monday("16:30")), "and the reply is awaited again");
});

test("TC-SUP-001 another priority brings its own targets, counted from the start", () => {
  const urgent = { ...open, priority: "URGENT" };
  const raised = moveClocks(started("10:00"), open, urgent, rules("10:10"));
  assert.deepEqual([iso(raised.clocks.FIRST_RESPONSE.dueAt), iso(raised.clocks.RESOLUTION.dueAt), raised.missed], [iso(monday("10:30")), iso(monday("12:00")), []]);
  const late = moveClocks(started("10:00"), open, urgent, rules("10:40"));
  assert.deepEqual(late.missed, [], "the new target is for the next round to judge");
  assert.deepEqual(takeAlerts(late.clocks, monday("10:40")).alerts.map(({ target, kind }) => [target, kind]), [["FIRST_RESPONSE", "BREACH"]]);
  const answered = { ...open, answered: true };
  const given = moveClocks(started("10:00"), open, answered, rules("10:40")).clocks;
  assert.equal(moveClocks(given, answered, { ...answered, priority: "URGENT" }, rules("10:50")).clocks.FIRST_RESPONSE.targetMinutes, 60, "a reply already given is judged by what it was promised");
  const none = moveClocks(started("10:00"), open, { ...open, priority: "HIGH" }, rules("10:10")).clocks;
  assert.deepEqual([none.RESOLUTION.targetMinutes, none.RESOLUTION.dueAt, nextAlert(none)], [null, null, null], "a priority without a target");
});

test("AC-SUP-007 a paused ticket that has used more than its new priority allows is missed, also once it is solved", () => {
  const answered = { ...open, answered: true };
  const waiting = { ...answered, status: "PENDING" };
  const pausedAt = (time) => moveClocks(started("10:00", answered), answered, waiting, rules(time)).clocks;
  const urgent = { ...waiting, priority: "URGENT" };
  const late = moveClocks(pausedAt("13:00"), waiting, urgent, rules("14:00"));
  assert.deepEqual([late.missed, iso(late.clocks.RESOLUTION.breachedAt), nextAlert(late.clocks)], [["RESOLUTION"], iso(monday("14:00")), null]);
  const solved = moveClocks(late.clocks, urgent, { ...urgent, status: "RESOLVED" }, rules("15:00"));
  assert.deepEqual([solved.missed, iso(solved.clocks.RESOLUTION.breachedAt)], [[], iso(monday("14:00"))], "recorded once");
  assert.deepEqual(moveClocks(pausedAt("12:00"), waiting, urgent, rules("14:00")).missed, ["RESOLUTION"], "exactly used up");
  const inTime = moveClocks(pausedAt("11:59"), waiting, urgent, rules("14:00"));
  assert.deepEqual([inTime.missed, inTime.clocks.RESOLUTION.breachedAt, inTime.clocks.RESOLUTION.targetMinutes], [[], null, 120]);
  assert.deepEqual(moveClocks(pausedAt("13:00"), waiting, { ...waiting, priority: "HIGH" }, rules("14:00")).missed, [], "a priority without a target");
});

test("TC-SUP-001 a solved ticket keeps the target it was solved under", () => {
  const answered = { ...open, answered: true };
  const urgent = { ...answered, status: "RESOLVED", priority: "URGENT" };
  const together = moveClocks(started("10:00", answered), answered, urgent, rules("13:00"));
  assert.deepEqual([together.clocks.RESOLUTION.targetMinutes, together.clocks.RESOLUTION.usedSeconds, together.missed], [240, 3 * H, []], "solved and raised in one change");
  const resolved = { ...answered, status: "RESOLVED" };
  const solved = moveClocks(started("10:00", answered), answered, resolved, rules("13:00")).clocks;
  assert.deepEqual(moveClocks(solved, resolved, urgent, rules("14:00")), { clocks: solved, missed: [] }, "raised afterwards");
});

test("TC-SUP-001 a change that touches no clock leaves them as they are", () => {
  const clocks = started();
  const same = moveClocks(clocks, open, { ...open }, rules("12:00"));
  assert.deepEqual(same, { clocks, missed: [] }, "a target that passed is left for the round, which also tells about it");
});

test("AC-SUP-007 one warning at 80 percent and one notice at the breach", () => {
  const clocks = { ...started("10:00"), FIRST_RESPONSE: started("10:00", { ...open, answered: true }).FIRST_RESPONSE };
  const look = (from, time) => takeAlerts(from, monday(time));
  assert.deepEqual(look(clocks, "13:11").alerts, [], "a minute early");
  const warned = look(clocks, "13:12");
  assert.deepEqual(warned.alerts, [{ target: "RESOLUTION", kind: "WARNING", at: monday("13:12") }], "at 80 percent exactly");
  assert.equal(iso(nextAlert(warned.clocks)), iso(monday("14:00")));
  assert.deepEqual(look(warned.clocks, "13:30").alerts, [], "once");
  const missed = look(warned.clocks, "14:00");
  assert.deepEqual(missed.alerts, [{ target: "RESOLUTION", kind: "BREACH", at: monday("14:00") }]);
  assert.equal(nextAlert(missed.clocks), null);
  assert.deepEqual(look(missed.clocks, "16:00").alerts, [], "once");
  const late = look(clocks, "15:00");
  assert.deepEqual(late.alerts.map(({ kind }) => kind), ["BREACH"], "no warning about what is over");
  assert.equal(iso(late.clocks.RESOLUTION.breachedAt), iso(monday("14:00")), "missed when it was due, not when it was noticed");
});

test("AC-SUP-007 both targets at once give a notice each", () => {
  assert.deepEqual(takeAlerts(started("10:00"), monday("16:00")).alerts.map(({ target, kind }) => `${target} ${kind}`), ["FIRST_RESPONSE BREACH", "RESOLUTION BREACH"]);
});

test("AC-SUP-007 a breach outlives the resolution, a reopening and another priority", () => {
  const breached = takeAlerts(started("10:00"), monday("15:00")).clocks;
  const resolved = { ...open, status: "RESOLVED" };
  const solved = moveClocks(breached, open, resolved, rules("15:30"));
  assert.deepEqual([iso(solved.clocks.RESOLUTION.breachedAt), solved.missed], [iso(monday("14:00")), []]);
  assert.equal(clockView("RESOLUTION", solved.clocks.RESOLUTION, "RESOLVED", rules("16:00")).breachedAt, iso(monday("14:00")));
  const reopened = moveClocks(solved.clocks, resolved, { ...open, priority: "LOW" }, rules("16:00")).clocks;
  assert.equal(iso(reopened.RESOLUTION.breachedAt), iso(monday("14:00")));
  assert.deepEqual(takeAlerts(reopened, at("2027-03-01T12:00:00Z")).alerts, [], "and nobody hears of it again");
});

test("AC-SUP-007 a target missed just before the reply is recorded with the reply", () => {
  const late = moveClocks(started("10:00"), open, { ...open, answered: true }, rules("11:01"));
  assert.deepEqual([late.missed, iso(late.clocks.FIRST_RESPONSE.breachedAt)], [["FIRST_RESPONSE"], iso(monday("11:00"))]);
  const inTime = moveClocks(started("10:00"), open, { ...open, answered: true }, rules("10:59"));
  assert.deepEqual([inTime.missed, inTime.clocks.FIRST_RESPONSE.breachedAt], [[], null]);
});

test("TC-SUP-003 a target that has just passed shows as missed before the round has come", () => {
  const view = (time) => clockView("FIRST_RESPONSE", started("10:00").FIRST_RESPONSE, "OPEN", rules(time));
  assert.equal(view("10:59").breachedAt, null);
  assert.deepEqual(view("11:30"), { state: "RUNNING", targetMinutes: 60, usedSeconds: 1.5 * H, dueAt: iso(monday("11:00")), breachedAt: iso(monday("11:00")) });
});

test("TC-SUP-001 new hours move the due time from when the clock last started, and repeating changes nothing", () => {
  const clocks = started("10:00");
  const moved = reschedule(clocks, calendar({ holidays: ["2027-01-18"] }));
  assert.equal(iso(moved.RESOLUTION.dueAt), iso(at("2027-01-19T13:00:00-05:00")));
  assert.deepEqual(reschedule(moved, calendar({ holidays: ["2027-01-18"] })), moved);
  assert.deepEqual(reschedule(clocks, calendar()), clocks);
  const breached = takeAlerts(clocks, monday("15:00")).clocks;
  assert.equal(iso(reschedule(breached, calendar({ holidays: ["2027-01-18"] })).RESOLUTION.breachedAt), iso(monday("14:00")), "a breach stays");
});

test("TC-SUP-001 the clocks survive being stored", () => {
  const clocks = takeAlerts(started("10:00"), monday("10:50")).clocks;
  assert.deepEqual(clocksOf(columnsOf(clocks)), clocks);
  assert.equal(iso(columnsOf(clocks).nextAlertAt), iso(monday("11:00")));
});

test("TC-SUP-003 nobody hears of what came while the workspace was closed", () => {
  const workspace = { suspended: false, reactivatedAt: null, open: true };
  const moment = monday("12:00");
  assert.equal(isTold(moment, workspace), true);
  assert.equal(isTold(moment, { ...workspace, suspended: true }), false);
  assert.equal(isTold(moment, { ...workspace, open: false }), false);
  assert.equal(isTold(moment, { ...workspace, reactivatedAt: monday("12:01") }), false);
  assert.equal(isTold(moment, { ...workspace, reactivatedAt: moment }), true);
});

const refused = (schema, value) => {
  const result = schema.safeParse(value);
  return result.success ? [] : [...new Set(result.error.issues.map((issue) => String(issue.path[0] ?? "body")))];
};

test("TC-SUP-003 targets are saved for every priority, each within its limits", () => {
  const list = ["LOW", "NORMAL", "HIGH", "URGENT"].map((priority) => ({ priority, firstResponseMinutes: 60, resolutionMinutes: null }));
  assert.deepEqual(saveSlaPolicyInput.parse({ expectedVersion: 0, targets: list }).targets, list);
  assert.deepEqual(refused(saveSlaPolicyInput, {}).sort(), ["expectedVersion", "targets"]);
  for (const targets of [[], list.slice(1), [...list, list[0]], [list[0], list[0], list[2], list[3]]]) assert.deepEqual(refused(saveSlaPolicyInput, { expectedVersion: 0, targets }), ["targets"]);
  for (const minutes of [0, -1, 1.5, 60_001, "60", undefined, Number.NaN]) assert.deepEqual(refused(saveSlaPolicyInput, { expectedVersion: 0, targets: [{ ...list[0], firstResponseMinutes: minutes }, ...list.slice(1)] }), ["targets"], String(minutes));
  assert.deepEqual(refused(saveSlaPolicyInput, { expectedVersion: 0, targets: [{ ...list[0], firstResponseMinutes: 60_000 }, ...list.slice(1)] }), []);
  assert.deepEqual(refused(saveSlaPolicyInput, { expectedVersion: -1, targets: list }), ["expectedVersion"]);
});

test("TC-SUP-003 business hours: at least one day, real times and real dates", () => {
  const day = { weekday: 1, startMinute: 540, endMinute: 1020 };
  const parsed = saveBusinessHoursInput.parse({ expectedVersion: 0, days: [{ ...day, weekday: 5 }, day], holidays: ["2027-12-25", "2027-01-01"] });
  assert.deepEqual([parsed.days.map(({ weekday }) => weekday), parsed.holidays], [[1, 5], ["2027-01-01", "2027-12-25"]], "stored in order");
  const save = (change) => refused(saveBusinessHoursInput, { expectedVersion: 0, days: [day], holidays: [], ...change });
  assert.deepEqual(refused(saveBusinessHoursInput, {}).sort(), ["days", "expectedVersion", "holidays"]);
  for (const wrong of [[], [day, day], [{ ...day, weekday: 0 }], [{ ...day, weekday: 8 }], [{ ...day, startMinute: -1 }], [{ ...day, endMinute: 1441 }], [{ ...day, endMinute: 540 }], [{ ...day, endMinute: 539 }], [{ ...day, startMinute: 540.5 }], [{ ...day, open: true }]]) assert.deepEqual(save({ days: wrong }), ["days"], JSON.stringify(wrong));
  assert.deepEqual(save({ days: [{ ...day, startMinute: 0, endMinute: 1440 }] }), [], "around the clock");
  for (const wrong of [["2027-02-30"], ["25.12.2027"], ["2027-12-25", "2027-12-25"], [null], "2027-12-25"]) assert.deepEqual(save({ holidays: wrong }), ["holidays"], JSON.stringify(wrong));
  const many = Array.from({ length: 201 }, (_, index) => new Date(Date.UTC(2027, 0, 1 + index)).toISOString().slice(0, 10));
  assert.deepEqual([save({ holidays: many }), save({ holidays: many.slice(1) })], [["holidays"], []]);
  assert.deepEqual(save({ timezone: "UTC" }), ["body"], "the time zone is the workspace's");
});

test("TC-SUP-003 the audit log names each target and the days added or removed", () => {
  const list = [{ priority: "LOW", firstResponseMinutes: null, resolutionMinutes: 480 }, { priority: "URGENT", firstResponseMinutes: 30, resolutionMinutes: 120 }];
  assert.equal(targetChanges(list, structuredClone(list)), null);
  assert.deepEqual(targetChanges(list, [list[0], { priority: "URGENT", firstResponseMinutes: 15, resolutionMinutes: null }]), {
    urgentFirstResponseMinutes: { old: 30, new: 15 },
    urgentResolutionMinutes: { old: 120, new: null },
  });
  const hours = { days: days([1, 2]), holidays: ["2027-01-01"] };
  assert.equal(hoursChanges(hours, structuredClone(hours)), null);
  assert.deepEqual(hoursChanges({ days: [], holidays: [] }, { days: days([7], 0, 24), holidays: [] }), { businessHours: { old: null, new: "Sun 00:00-24:00" } });
  assert.deepEqual(hoursChanges(hours, { ...hours, holidays: ["2027-12-25"] }), { holidays: { old: "2027-01-01", new: "2027-12-25" } });
});

test("TC-SUP-003 only Owners and Admins set targets, and only with the module", () => {
  assert.ok(permissions.includes("sla.manage"));
  assert.deepEqual(["OWNER", "ADMIN", "MANAGER", "REP"].map((role) => can({ role }, "sla.manage")), [true, true, false, false]);
  assert.equal(can({ role: "OWNER", closed: new Map([["support", "PLAN"]]) }, "sla.manage"), false);
  assert.equal(can({ role: "CUSTOM", grants: new Map([["tickets.write", null]]) }, "sla.manage"), false);
});

test("TC-SUP-004 durations as they are typed and shown", () => {
  for (const [text, minutes] of [["4 h", 240], ["4h", 240], ["1 h 30 min", 90], ["1h30m", 90], ["90 min", 90], ["90m", 90], ["2 hours", 120], [" 45 MIN ", 45], ["0 h", 0]]) assert.equal(parseMinutes(text), minutes, text);
  for (const text of ["", " ", "4", "h", "-4 h", "1.5 h", "4 days", "4 h 5", "soon", "1 h 2 h"]) assert.equal(parseMinutes(text), null, text);
  for (const [minutes, text] of [[1, "1 min"], [60, "1 h"], [90, "1 h 30 min"], [0, "0 min"], [60_000, "1000 h"]]) assert.equal(formatMinutes(minutes), text);
  for (let minutes = 1; minutes <= 60_000; minutes += 7) assert.equal(parseMinutes(formatMinutes(minutes)), minutes);
});
