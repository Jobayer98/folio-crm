import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { W, at, letters } from "./calendar-stack.mjs";
import { held, startScreens, tabTo, unavailable } from "./calendar-screens.mjs";
import { onOption, pick } from "./controls.mjs";
import { focusWithin, hasFocus } from "./ui-ready.mjs";

const dayOf = (time) => time.toISOString().slice(0, 10);
const named = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" });
/** A day as the calendar's headings name it. */
const long = (time) => named.format(time).replace(",", "");

// TC-CAL-005, AC-CAL-013: the calendar, its dialogs and working hours in Chromium, with the keyboard, at 390 and 1440 px.
test("TC-CAL-005 the calendar in the browser", async (t) => {
  const screens = await startScreens(t, "folio_calendar_browser", { mail: true });
  const { admin, user, workspace, mail, send, ok, one, rows, count, team, clearLimits, web, open, looksRight, errors } = screens;
  const [sam, riya, omar, vic, nora] = [await user("Sam Lee"), await user("Riya Patel"), await user("Omar Haddad"), await user("Vic Viewer"), await user("Nora None")];
  const { id, memberships } = await workspace("Fernhill", [{ user: sam, role: "OWNER" }, { user: riya, role: "REP" }, { user: omar, role: "REP" }, { user: vic, role: "REP" }, { user: nora, role: "REP" }]);
  const [samId, riyaId, omarId, vicId, noraId] = memberships;
  await team(id, "Sales", [[samId, true], [riyaId], [omarId]]);
  const create = async (as, path, body) => ok(await send("POST", `${W}/${path}`, { ids: { workspaceId: id }, as, body }), 201);
  for (const [member, name, grants] of [[vicId, "Reader", ["meetings.read"]], [noraId, "Nothing", []]]) {
    const role = await create(sam, "roles", { name, grants: ["members.read", "workspace.settings.read", ...grants].map((permission) => ({ permission, scope: null })) });
    await admin.query("update workspace_memberships set role = 'CUSTOM', custom_role_id = $2 where id = $1", [member, role.roleId]);
  }
  const lead = await create(riya, "leads", { firstName: "Ines", lastName: "Carvalho", email: "ines@atlas.test" });
  const schedule = (as, title, startsAt, endsAt, more = {}) => create(as, "meetings", { title, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), timeZone: "UTC", ...more });
  const change = async (as, meeting, fields) => ok(await send("PATCH", `${W}/meetings/{meetingId}`, { ids: { workspaceId: id, meetingId: meeting.id }, as, body: { expectedVersion: meeting.version, ...fields } }));
  const finish = async (as, meeting, outcome) => ok(await send("POST", `${W}/meetings/{meetingId}/outcome`, { ids: { workspaceId: id, meetingId: meeting.id }, as, body: { expectedVersion: meeting.version, outcome } }));
  const stored = (title) => one("select * from meetings where workspace_id = $1 and title = $2", [id, title]);
  // The Wednesday of next week or the one after: all of its week is ahead.
  const wed = 7 + ((3 - new Date().getUTCDay() + 7) % 7);
  const calendar = `${web.origin}/w/${id}/calendar`;
  const week = `${calendar}?date=${dayOf(at(wed, 0))}`;
  t.beforeEach(clearLimits);

  const page = await open(riya);
  const dialog = page.getByRole("dialog");
  const field = (label) => page.getByLabel(label, { exact: true });
  const newMeeting = page.getByRole("button", { name: "New meeting" }).first();
  const toast = (text) => page.getByRole("status").getByText(text).waitFor();

  await t.test("AC-CAL-013 before the answer a skeleton, then the empty week, which offers a first meeting", async () => {
    const release = await held(page, "**/meetings?*");
    await page.goto(week);
    await page.getByText("Loading calendar").waitFor();
    assert.equal(await page.getByText("No meetings this week").count(), 0, "not empty before it is known");
    await looksRight(page, "calendar-loading");
    await release();
    await page.getByRole("heading", { name: "No meetings this week" }).waitFor();
    await looksRight(page, "calendar-empty");
  });

  await t.test("AC-CAL-013 REQ-CAL-001 a meeting is planned with the keyboard alone, its mistakes named at their fields", async () => {
    await tabTo(page, newMeeting);
    await page.keyboard.press("Enter");
    const title = field("Title");
    assert.ok(await hasFocus(title));
    await looksRight(page, "meeting-new");
    await page.keyboard.press("Enter");
    await dialog.getByText("Enter a title.").waitFor();
    assert.ok(await hasFocus(title));
    await page.keyboard.type("Kick-off with Atlas Freight");
    await tabTo(page, field("Date"));
    assert.equal(await field("Date").inputValue(), dayOf(at(wed, 0)), "the day on screen");
    await tabTo(page, field("Start"));
    await page.keyboard.press("Control+A");
    await page.keyboard.type("10am");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Control+A");
    await page.keyboard.type("9:30");
    await page.keyboard.press("Enter");
    await dialog.getByText("Enter a time, such as 9:00 AM.").waitFor();
    assert.ok(await hasFocus(field("Start")));
    await page.keyboard.press("Control+A");
    await page.keyboard.type("10:00 AM");
    await page.keyboard.press("Enter");
    // 9:30 would be on the next day, over 23 hours later; it was most likely meant to be the same one.
    await dialog.getByText("The end must be after the start.").waitFor();
    assert.ok(await hasFocus(field("End")));
    await looksRight(page, "meeting-errors");
    await page.keyboard.press("Control+A");
    await page.keyboard.type("11:00 AM");
    await tabTo(page, page.getByLabel("Location or link"));
    await page.keyboard.type("https://meet.example.com/atlas");
    await tabTo(page, dialog.getByRole("combobox", { name: "About" }));
    await page.keyboard.press("Enter");
    await onOption(page);
    await page.keyboard.type("Lead");
    await onOption(page, "Lead");
    await page.keyboard.press("Enter");
    const leadButton = dialog.getByRole("button", { name: "Lead", exact: true });
    await tabTo(page, leadButton);
    await page.keyboard.press("Enter");
    assert.ok(await hasFocus(page.getByRole("combobox", { name: "Lead: search" })));
    await page.keyboard.type("Ines");
    await page.getByRole("option", { name: /Ines Carvalho/ }).waitFor();
    await page.keyboard.press("Enter");
    assert.ok(await hasFocus(leadButton));
    await tabTo(page, dialog.getByRole("checkbox", { name: "Email an invitation to the customer" }));
    await page.keyboard.press("Space");
    const add = dialog.getByRole("button", { name: "Add a team member" });
    await tabTo(page, add);
    await page.keyboard.press("Enter");
    assert.ok(await hasFocus(page.getByRole("combobox", { name: "Add a team member: search" })));
    await page.keyboard.type("Omar");
    await page.keyboard.press("Enter");
    await dialog.getByRole("button", { name: "Remove Omar Haddad" }).waitFor();
    assert.ok(await hasFocus(add));
    await tabTo(page, page.getByLabel("Notes"));
    await page.keyboard.type("Ask about cold storage.");
    await looksRight(page, "meeting-filled");
    await tabTo(page, dialog.getByRole("button", { name: "Schedule" }));
    await page.keyboard.press("Enter");
    await toast("Meeting scheduled.");
    await dialog.waitFor({ state: "detached" });
    assert.ok(await hasFocus(newMeeting), "back where it began");
    const saved = await stored("Kick-off with Atlas Freight");
    assert.deepEqual([saved.starts_at, saved.ends_at, saved.lead_id, saved.notes, saved.organizer_membership_id], [at(wed, 10), at(wed, 11), lead.id, "Ask about cold storage.", riyaId]);
    assert.deepEqual((await rows("select membership_id from meeting_attendees where meeting_id = $1 and membership_id is not null", [saved.id])).map((row) => row.membership_id).sort(), [riyaId, omarId].sort());
    await letters(mail, "ines@atlas.test", 1);
  });

  await t.test("AC-CAL-013 what was typed is kept when saving fails, and thrown away only on purpose", async () => {
    await newMeeting.click();
    await field("Title").fill("Offline");
    await page.route("**/meetings", (route) => route.fulfill(unavailable()));
    await dialog.getByRole("button", { name: "Schedule" }).click();
    const alert = dialog.getByRole("alert");
    await alert.getByText(/Reference:/).waitFor();
    assert.ok(await alert.evaluate((node) => {
      const [box, frame] = [node.getBoundingClientRect(), node.closest("[role=dialog]").getBoundingClientRect()];
      return box.top >= frame.top && box.bottom <= frame.bottom;
    }), "the message is in sight");
    assert.equal(await field("Title").inputValue(), "Offline");
    assert.ok(await focusWithin(dialog));
    await looksRight(page, "meeting-failed");
    await page.unroute("**/meetings");
    await page.keyboard.press("Escape");
    const ask = page.getByRole("alertdialog");
    await ask.getByText("Discard your changes?").waitFor();
    await ask.getByRole("button", { name: "Discard changes" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.ok(await hasFocus(newMeeting));
    assert.equal(await stored("Offline"), undefined);
  });

  const wide = "Yearly planning with everybody from procurement, logistics and the warehouse in Rotterdam";
  const review = await schedule(riya, "Design review", at(wed, 10, 30), at(wed, 11, 30), { location: "Room 2" });
  await schedule(riya, wide, at(wed, 10, 45), at(wed, 12));
  await schedule(riya, "Quick call", at(wed + 1, 14), at(wed + 1, 14, 15));
  await schedule(riya, "Night shift handover", at(wed + 1, 23), at(wed + 2, 1));
  const dropped = await schedule(riya, "Budget round", at(wed + 2, 13), at(wed + 2, 14));
  await finish(riya, dropped, "CANCELED");
  await schedule(omar, "Secret supplier call", at(wed - 1, 11), at(wed - 1, 12));
  const column = (time) => page.getByRole("region", { name: long(time) });
  const block = (title) => page.locator("main").getByRole("button", { name: title });

  await t.test("AC-CAL-013 REQ-CAL-002 the week shows each meeting at its time, side by side where they meet", async () => {
    await page.goto(week);
    await block("Design review").first().waitFor();
    const box = async (title) => (await block(title).first().boundingBox());
    const [first, second, third, short] = [await box("Kick-off"), await box("Design review"), await box("Yearly planning"), await box("Quick call")];
    // An hour is 3.5rem high, and a block 2 px less than its time.
    assert.ok(Math.abs(first.height - 54) < 1.5 && Math.abs(second.y - first.y - 28) < 1.5 && Math.abs(third.y - first.y - 42) < 1.5);
    assert.ok(first.x + first.width <= second.x && second.x + second.width <= third.x, "no block hides another");
    assert.ok(short.height >= 20, "its first line can be read");
    assert.equal(await column(at(wed + 1, 0)).getByRole("button", { name: /Night shift/ }).count(), 1);
    assert.equal(await column(at(wed + 2, 0)).getByRole("button", { name: /Night shift/ }).count(), 1, "also on the day it ends");
    await column(at(wed + 2, 0)).getByRole("button", { name: /Budget round ?, canceled/ }).waitFor();
    assert.equal(await page.getByText("Secret supplier call").count(), 0);
    await looksRight(page, "calendar-week");
  });

  await t.test("AC-CAL-013 day and month views, and the way from one day to the next with the keyboard", async () => {
    await tabTo(page, page.getByRole("button", { name: `${long(at(wed, 0))}: show this day` }));
    await page.keyboard.press("Enter");
    await page.waitForURL(/view=day/);
    await block("Design review").first().waitFor();
    await page.getByRole("button", { name: "Day", exact: true, pressed: true }).waitFor();
    await looksRight(page, "calendar-day");
    await page.getByRole("button", { name: "Next day" }).focus();
    await page.keyboard.press("Enter");
    await block("Quick call").first().waitFor();
    for (let n = 0; n < 5; n += 1) await schedule(riya, `Site visit ${n + 1}`, at(wed, 13 + n), at(wed, 14 + n));
    await page.goto(`${week}&view=month`);
    await page.getByRole("button", { name: `5 more on ${long(at(wed, 0))}` }).waitFor();
    await looksRight(page, "calendar-month");
    await page.getByRole("button", { name: `5 more on ${long(at(wed, 0))}` }).press("Enter");
    await block("Site visit 5").first().waitFor();
    await page.getByRole("button", { name: "Today" }).press("Enter");
    await page.waitForURL((url) => !url.searchParams.has("date"));
  });

  await t.test("AC-CAL-002 a colleague's and a team's calendar show what the reader may not see as busy", async () => {
    await page.goto(week);
    const whose = page.getByRole("combobox", { name: "Whose calendar" });
    await pick(page, whose, "Omar Haddad");
    const tuesday = column(at(wed - 1, 0));
    await tuesday.getByText("Busy, Omar Haddad").waitFor();
    assert.equal(await page.getByText("Secret supplier call").count(), 0);
    await looksRight(page, "calendar-busy");
    const owner = await open(sam);
    await owner.goto(week);
    await pick(owner, owner.getByRole("combobox", { name: "Whose calendar" }), "Sales (team)");
    // Sam sees the lead, and so the meeting about it; the others are only busy times.
    await owner.getByRole("button", { name: /Kick-off/ }).first().waitFor();
    await owner.locator("main").getByText("Busy, Riya Patel").first().waitFor();
    assert.equal(await owner.getByText("Design review").count(), 0);
    await looksRight(owner, "calendar-team");
    await owner.context().close();
  });

  await t.test("AC-CAL-003 a meeting that someone else changed meanwhile: the newer version is shown and then saved", async () => {
    await page.goto(week);
    const opener = block("Design review").first();
    await tabTo(page, opener);
    await page.keyboard.press("Enter");
    await dialog.getByText("Room 2").waitFor();
    assert.ok(await focusWithin(dialog));
    await looksRight(page, "meeting-details");
    await tabTo(page, dialog.getByRole("button", { name: "Edit" }));
    await page.keyboard.press("Enter");
    const location = page.getByLabel("Location or link");
    await location.fill("Room 9");
    await change(riya, review, { location: "Room 7" });
    await dialog.getByRole("button", { name: "Save meeting" }).press("Enter");
    await dialog.getByText("Someone changed this meeting in the meantime. The latest version is shown.").waitFor();
    await page.waitForFunction(() => document.getElementById("meeting-location")?.value === "Room 7");
    await looksRight(page, "meeting-conflict");
    await location.fill("Room 9");
    await location.press("Enter");
    await toast("Meeting saved.");
    await dialog.getByText("Room 9").waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.ok(await hasFocus(opener), "back at the meeting");
    assert.equal((await stored("Design review")).location, "Room 9");
  });

  await t.test("AC-CAL-013 canceling asks first, and the focus finds its way back", async () => {
    const opener = block("Quick call").first();
    await opener.focus();
    await page.keyboard.press("Enter");
    await tabTo(page, dialog.getByRole("button", { name: "Cancel meeting…" }));
    await page.keyboard.press("Enter");
    const ask = page.getByRole("alertdialog");
    assert.ok(await hasFocus(ask.getByRole("button", { name: "Keep meeting" })));
    await looksRight(page, "meeting-cancel");
    await page.route("**/outcome", (route) => route.fulfill(unavailable()), { times: 1 });
    await ask.getByRole("button", { name: "Cancel meeting" }).press("Enter");
    await ask.getByRole("alert").waitFor();
    await ask.getByRole("button", { name: "Cancel meeting" }).press("Enter");
    await toast("Meeting canceled.");
    await ask.waitFor({ state: "detached" });
    await block(/Quick call ?, canceled/).first().waitFor();
    assert.ok(await hasFocus(opener));
    assert.equal((await stored("Quick call")).status, "CANCELED");
  });

  await t.test("AC-CAL-004 meetings that are over wait for an outcome; a completed one is logged on its lead", async () => {
    await schedule(riya, "Call about the offer", at(-1, 9), at(-1, 10), { target: { type: "lead", id: lead.id } });
    await schedule(riya, "Warehouse tour", at(-2, 9), at(-2, 10));
    await page.goto(calendar);
    const waiting = page.getByRole("region", { name: "Needs an outcome" });
    await waiting.waitFor();
    await looksRight(page, "outcomes");
    const done = waiting.getByRole("button", { name: "Completed: Call about the offer" });
    await page.route("**/outcome", (route) => route.fulfill(unavailable()), { times: 1 });
    await tabTo(page, done);
    await page.keyboard.press("Enter");
    await waiting.getByRole("alert").getByText(/Reference:/).waitFor();
    await done.press("Enter");
    await toast("Meeting marked as completed.");
    await done.waitFor({ state: "detached" });
    assert.ok(await hasFocus(waiting.getByRole("heading")), "on to the next one");
    assert.equal(await count("select count(*) from activities where lead_id = $1 and type = 'MEETING'", [lead.id]), 1);
    // The other one from its details, where the question is asked too.
    await waiting.getByRole("button", { name: "Warehouse tour", exact: true }).press("Enter");
    await dialog.getByRole("heading", { name: "How did it go?" }).waitFor();
    await looksRight(page, "meeting-over");
    const seen = await stored("Warehouse tour");
    await finish(riya, seen, "COMPLETED");
    await dialog.getByRole("button", { name: "No-show" }).press("Enter");
    await dialog.getByText("This meeting was already completed, missed or canceled. The latest version is shown.").waitFor();
    assert.ok(await focusWithin(dialog));
    await looksRight(page, "meeting-refused");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await waiting.waitFor({ state: "detached" });
    assert.ok(await hasFocus(page.getByRole("tab", { name: "Calendar", exact: true })), "what had the focus is gone");
  });

  await t.test("AC-CAL-013 a failed load says so and is tried again; a failed refresh keeps what is shown", async () => {
    const other = await open(riya);
    await other.route("**/meetings?*", (route) => route.fulfill(unavailable()));
    await other.goto(week);
    await other.getByRole("button", { name: "Try again" }).first().waitFor();
    assert.equal(await other.getByText(/No meetings/).count(), 0);
    await looksRight(other, "calendar-error");
    await other.unroute("**/meetings?*");
    // The week and the list of outcomes each ask for themselves.
    await other.getByRole("button", { name: "Try again" }).first().press("Enter");
    await other.getByRole("button", { name: /Design review/ }).first().waitFor();
    await other.route("**/meetings?*", (route) => route.fulfill(unavailable()));
    // As when the reader comes back to the tab.
    await other.evaluate(() => window.dispatchEvent(new Event("visibilitychange")));
    await other.getByText("Could not refresh. Showing what was loaded earlier.").waitFor();
    assert.ok(await other.getByRole("button", { name: /Design review/ }).first().isVisible());
    await looksRight(other, "calendar-stale");
    await other.context().close();
  });

  await t.test("BR-CAL-009 who only reads gets no commands; who may not read finds no page; a hidden meeting is not told apart", async () => {
    const reader = await open(vic);
    await reader.goto(week);
    await reader.getByRole("heading", { name: "No meetings this week" }).waitFor();
    assert.equal(await reader.getByRole("button", { name: "New meeting" }).count(), 0);
    assert.equal(await reader.getByRole("tab", { name: "Booking pages" }).count(), 0);
    await looksRight(reader, "calendar-reader");
    await reader.goto(`${week}&meeting=${review.id}`);
    await reader.getByRole("dialog").getByText("This meeting, or the record it is about, is no longer available to you.").waitFor();
    await looksRight(reader, "meeting-hidden");
    await reader.goto(`${calendar}?tab=hours`);
    await reader.getByRole("switch", { name: "Available on Monday" }).waitFor();
    assert.ok(await reader.getByRole("switch", { name: "Available on Monday" }).isDisabled());
    await reader.getByText("Your role in this workspace can't change your working hours.").waitFor();
    await looksRight(reader, "hours-reader");
    await reader.goto(`${calendar}?tab=connected`);
    await reader.getByText(/can't connect a calendar|No calendar provider/).waitFor();
    await reader.context().close();
    const nobody = await open(nora);
    await nobody.goto(week);
    await nobody.getByRole("heading", { name: "Page not found" }).waitFor();
    await looksRight(nobody, "calendar-forbidden");
    await nobody.context().close();
  });

  await t.test("REQ-CAL-006 working hours with the keyboard: a day, a break, a wrong time and a failed save", async () => {
    await page.goto(calendar);
    await page.getByRole("tab", { name: "Calendar", exact: true }).focus();
    const release = await held(page, "**/availability");
    await page.keyboard.press("ArrowRight");
    await page.getByText("Loading working hours").waitFor();
    await looksRight(page, "hours-loading");
    await release();
    const monday = page.getByRole("switch", { name: "Available on Monday" });
    await monday.waitFor();
    assert.ok(await hasFocus(page.getByRole("tab", { name: "Working hours" })));
    await looksRight(page, "hours-empty");
    await tabTo(page, monday);
    await page.keyboard.press("Space");
    await tabTo(page, page.getByLabel("Monday, to"));
    await page.keyboard.press("Control+A");
    await page.keyboard.type("12:00 PM");
    await tabTo(page, page.getByRole("button", { name: "Add a time on Monday" }));
    await page.keyboard.press("Enter");
    const second = page.getByLabel("Monday, from, time 2");
    assert.ok(await hasFocus(second), "ready for the second time");
    await page.keyboard.type("11:00 AM");
    await page.keyboard.press("Tab");
    await page.keyboard.type("5:00 PM");
    await page.keyboard.press("Enter");
    const alert = page.getByRole("alert").filter({ hasText: /./ });
    await alert.first().waitFor();
    assert.ok(await hasFocus(page.getByLabel("Monday, from, time 1")));
    await looksRight(page, "hours-wrong");
    await second.fill("1:00 PM");
    await page.route("**/availability", (route) => route.fulfill(unavailable()), { times: 1 });
    const save = page.getByRole("button", { name: "Save working hours" });
    await save.press("Enter");
    await page.getByRole("alert").getByText(/Reference:/).waitFor();
    assert.equal(await second.inputValue(), "1:00 PM");
    await save.press("Enter");
    await toast("Working hours saved.");
    assert.deepEqual(await rows("select weekday, start_minute, end_minute from availability where membership_id = $1 order by start_minute", [riyaId]), [
      { weekday: 1, start_minute: 540, end_minute: 720 }, { weekday: 1, start_minute: 780, end_minute: 1020 },
    ]);
    await looksRight(page, "hours-saved");
    await page.getByRole("button", { name: "Remove time 2 of Monday" }).press("Enter");
    assert.ok(await hasFocus(page.getByLabel("Monday, from")), "at the time that is left");
    const failing = await open(riya);
    await failing.route("**/availability", (route) => route.fulfill(unavailable()));
    await failing.goto(`${calendar}?tab=hours`);
    await failing.getByRole("button", { name: "Try again" }).waitFor();
    await failing.unroute("**/availability");
    await failing.getByRole("button", { name: "Try again" }).press("Enter");
    await failing.getByLabel("Monday, from, time 1").waitFor();
    await failing.context().close();
  });

  assert.deepEqual(errors, []);
});
