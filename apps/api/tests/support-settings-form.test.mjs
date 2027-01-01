import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import { saveBusinessHoursInput, saveSlaPolicyInput } from "@folio/contracts/tickets";

// The web app's own decisions, run without a browser: what is typed becomes what is saved, and how a target reads.
const ts = createRequire(import.meta.url)("typescript");
const urlOf = (path, imports = {}) => {
  const source = readFileSync(new URL(`../../web/${path}`, import.meta.url), "utf8");
  let { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  for (const [name, url] of Object.entries({ "@folio/contracts/tickets": import.meta.resolve("@folio/contracts/tickets"), ...imports })) outputText = outputText.replaceAll(`"${name}"`, `"${url}"`);
  return `data:text/javascript,${encodeURIComponent(outputText)}`;
};
const { dayFieldId, hoursBody, hoursDraft, targetFieldId, targetsBody, targetsDraft, toggleDay, withHoliday } = await import(urlOf("features/tickets/support-draft.ts", { "../../lib/clock": urlOf("lib/clock.ts") }));
const { listTarget, targetWords, usedPercent } = await import(urlOf("features/tickets/target-words.ts"));

const unset = {
  policy: { version: 0, targets: ["LOW", "NORMAL", "HIGH", "URGENT"].map((priority) => ({ priority, firstResponseMinutes: null, resolutionMinutes: null })) },
  businessHours: { version: 0, days: [], holidays: [] },
  timezone: "UTC",
};

test("TC-SUP-004 targets go from the form to the server and back unchanged", () => {
  const draft = targetsDraft(unset);
  assert.deepEqual(draft.map(({ priority }) => priority), ["URGENT", "HIGH", "NORMAL", "LOW"]);
  assert.ok(draft.every(({ firstResponse, resolution }) => firstResponse === "" && resolution === ""), "no value is suggested");
  const { body } = targetsBody(draft.map((row) => (row.priority === "URGENT" ? { ...row, firstResponse: " 2h ", resolution: "8 h 30 min" } : row)), 0);
  assert.equal(saveSlaPolicyInput.safeParse(body).success, true);
  assert.deepEqual(body.targets[0], { priority: "URGENT", firstResponseMinutes: 120, resolutionMinutes: 510 });
  const again = targetsDraft({ ...unset, policy: { version: 1, targets: [...body.targets].reverse() } });
  assert.deepEqual([again[0].firstResponse, again[0].resolution], ["2 h", "8 h 30 min"]);
});

test("TC-SUP-004 a target that can't be read is marked where it was typed", () => {
  const draft = targetsDraft(unset);
  for (const text of ["4", "soon", "0 h", "1001 h", "2 days"]) {
    const result = targetsBody([{ ...draft[0], resolution: text }, ...draft.slice(1)], 3);
    assert.deepEqual(Object.keys(result.problems), [targetFieldId("URGENT", "resolution")], text);
  }
});

test("TC-SUP-004 hours go from the form to the server and back unchanged, around the clock too", () => {
  const { days, holidays } = hoursDraft(unset);
  assert.ok(days.length === 7 && days.every((day) => !day.open && day.from === "" && day.to === ""), "no hours are suggested");
  let draft = toggleDay(days, 1, true).map((day) => (day.weekday === 1 ? { ...day, from: "9:00 AM", to: "17:30" } : day));
  draft = toggleDay(draft, 3, true);
  assert.deepEqual([draft[2].from, draft[2].to], ["9:00 AM", "17:30"], "a further day starts with the hours before it");
  draft = toggleDay(draft, 7, true).map((day) => (day.weekday === 7 ? { ...day, from: "12:00 AM", to: "12:00 AM" } : day));
  const { body } = hoursBody({ days: draft, holidays }, 0);
  assert.deepEqual(saveBusinessHoursInput.parse(body).days, [
    { weekday: 1, startMinute: 540, endMinute: 1050 },
    { weekday: 3, startMinute: 540, endMinute: 1050 },
    { weekday: 7, startMinute: 0, endMinute: 1440 },
  ]);
  const shown = hoursDraft({ ...unset, businessHours: { version: 1, days: body.days, holidays: [] } }).days;
  assert.deepEqual([shown[0].from, shown[0].to, shown[6].from, shown[6].to], ["9:00 AM", "5:30 PM", "12:00 AM", "12:00 AM"]);
  assert.equal(shown[1].open, false);
});

test("TC-SUP-004 hours that can't be saved are marked", () => {
  const { days } = hoursDraft(unset);
  const problems = (change) => Object.keys(hoursBody({ days: days.map((day) => (day.weekday === 2 ? { ...day, open: true, from: "9:00 AM", to: "5:00 PM", ...change } : day)), holidays: [] }, 0).problems ?? {});
  assert.deepEqual(problems({}), []);
  assert.deepEqual(problems({ from: "" }), [dayFieldId(2, "from")]);
  assert.deepEqual(problems({ to: "late" }), [dayFieldId(2, "to")]);
  assert.deepEqual(problems({ to: "9:00 AM" }), [dayFieldId(2, "to")]);
  assert.deepEqual(problems({ open: false }), [dayFieldId(1, "open")], "at least one day");
});

test("TC-SUP-004 closed days are real, listed once and in order", () => {
  assert.deepEqual(withHoliday(["2027-12-25"], " 2027-01-01 ", 200), { holidays: ["2027-01-01", "2027-12-25"] });
  for (const text of ["", "2027-02-30", "25 Dec", "2027-1-1"]) assert.match(withHoliday([], text, 200).problem, /YYYY-MM-DD/, text);
  assert.match(withHoliday(["2027-12-25"], "2027-12-25", 200).problem, /already/);
  assert.match(withHoliday(["2027-12-25"], "2027-12-26", 1).problem, /at most 1 /);
});

const clock = { state: "RUNNING", targetMinutes: 120, usedSeconds: 3600, dueAt: "2027-01-18T12:00:00.000Z", breachedAt: null };

test("TC-SUP-004 a target in words: left, pressing, paused, met and missed", () => {
  assert.deepEqual(targetWords(clock), { tone: "neutral", text: "1 h left" });
  assert.equal(targetWords({ ...clock, usedSeconds: 5759 }).tone, "neutral");
  assert.deepEqual(targetWords({ ...clock, usedSeconds: 5760 }), { tone: "warning", text: "24 min left" });
  assert.equal(targetWords({ ...clock, usedSeconds: 7199 }).text, "1 min left");
  assert.deepEqual(targetWords({ ...clock, state: "PAUSED", dueAt: null }), { tone: "neutral", text: "Paused, 1 h left" });
  assert.deepEqual(targetWords({ ...clock, state: "STOPPED" }), { tone: "success", text: "Met" });
  assert.equal(targetWords({ ...clock, state: "STOPPED" }, true).text, "Solved without a reply");
  for (const state of ["RUNNING", "PAUSED", "STOPPED"]) assert.deepEqual(targetWords({ ...clock, state, breachedAt: clock.dueAt }), { tone: "danger", text: "Missed" }, "a miss is never covered up");
  assert.deepEqual([usedPercent(clock), usedPercent({ ...clock, usedSeconds: 99_999 })], [50, 100]);
});

test("TC-SUP-004 the list shows the target that matters most", () => {
  const ticket = { firstRespondedAt: null, firstResponse: clock, resolution: { ...clock, targetMinutes: 480, dueAt: "2027-01-18T18:00:00.000Z" } };
  assert.equal(listTarget(ticket).text, "Reply: 1 h left");
  assert.equal(listTarget({ ...ticket, resolution: { ...ticket.resolution, dueAt: "2027-01-18T11:00:00.000Z" } }).text, "Solution: 7 h left");
  assert.deepEqual(listTarget({ ...ticket, firstResponse: { ...clock, state: "STOPPED", breachedAt: clock.dueAt } }), { tone: "danger", text: "Reply: missed" });
  assert.equal(listTarget({ ...ticket, firstRespondedAt: "x", firstResponse: { ...clock, state: "STOPPED" }, resolution: { ...ticket.resolution, state: "PAUSED", dueAt: null } }).text, "Solution: paused, 7 h left");
  assert.equal(listTarget({ ...ticket, firstResponse: null, resolution: { ...ticket.resolution, state: "STOPPED" } }).text, "Met");
  assert.equal(listTarget({ ...ticket, firstResponse: null, resolution: null }), null);
});
