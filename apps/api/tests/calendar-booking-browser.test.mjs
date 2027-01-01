import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { at, everyDay, intro, letters } from "./calendar-stack.mjs";
import { held, startScreens, tabTo, unavailable } from "./calendar-screens.mjs";
import { focusWithin, hasFocus } from "./ui-ready.mjs";

const ordinal = (day) => `${day}${[11, 12, 13].includes(day) ? "th" : (["th", "st", "nd", "rd"][day % 10] ?? "th")}`;
const part = (time, options) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options }).format(time);
/** A day as the small calendar names it. */
const named = (time) => `${part(time, { weekday: "long" })}, ${part(time, { month: "long" })} ${ordinal(time.getUTCDate())}, ${time.getUTCFullYear()}`;
/** "Wed 6 Jan 2027", as Folio writes a day. */
const dateOf = (time) => `${part(time, { weekday: "short" })} ${time.getUTCDate()} ${part(time, { month: "short" })} ${time.getUTCFullYear()}`;

// TC-CAL-005, AC-CAL-013: the pages a visitor opens, in Chromium, with the keyboard, at 390 and 1440 px.
test("TC-CAL-005 booking a meeting in the browser", async (t) => {
  const screens = await startScreens(t, "folio_booking_browser", { mail: true });
  const { admin, user, workspace, mail, ok, one, count, team, setHours, savePage, form, book, clearLimits, web, open, looksRight, errors } = screens;
  const [olga, rae, gil] = [await user("Olga Owner"), await user("Rae Rep"), await user("Gil Gone")];
  const { id, memberships } = await workspace("Fernhill", [{ user: olga, role: "OWNER" }, { user: rae, role: "REP" }, { user: gil, role: "REP" }]);
  const [olgaId, raeId] = memberships;
  await setHours(id, rae);
  const page = await savePage(id, rae, {
    slug: "rae",
    meetingTypes: [
      { ...intro, location: "12 Mill Lane, Leeds", questions: [{ key: "companyName", required: false }, { key: "phone", required: false }, { key: "topic", required: true }] },
      { name: "Yearly review", durationMinutes: 60, horizonDays: 90 },
    ],
  });
  const single = await savePage(id, olga, { slug: "olga" });
  await setHours(id, olga);
  const address = ({ ids }) => `${web.origin}/book/${ids.workspaceSlug}/${ids.pageSlug}`;
  const meetingAt = (time) => one("select * from meetings where workspace_id = $1 and starts_at = $2 and status = 'SCHEDULED'", [id, time]);
  const heading = (at, name) => at.getByRole("heading", { level: 1, name });
  const free = (at) => at.getByRole("region", { name: "Free times" });
  /** Turns the small calendar to the month of a day and returns the day's button. */
  const dayIn = async (at, time) => {
    await free(at).and(at.locator("[aria-busy=false]")).waitFor();
    const month = `${part(time, { month: "long" })} ${time.getUTCFullYear()}`;
    for (let turn = 0; turn < 4 && (await at.getByRole("grid", { name: month }).count()) === 0; turn += 1) {
      const next = at.getByRole("button", { name: "Go to the Next Month" });
      await tabTo(at, next);
      await at.keyboard.press("Enter");
      await free(at).and(at.locator("[aria-busy=false]")).waitFor();
    }
    return at.getByRole("button", { name: named(time) });
  };
  /** Chooses a time the way somebody without a mouse does. */
  const choose = async (at, time) => {
    const day = await dayIn(at, time);
    await day.and(at.locator(":enabled")).waitFor();
    await day.focus();
    await at.keyboard.press("Enter");
    await free(at).getByRole("heading", { name: dateOf(time) }).waitFor();
    const start = free(at).getByRole("button", { name: clock(time), exact: true });
    await tabTo(at, start);
    await at.keyboard.press("Enter");
  };
  const clock = (time) => part(time, { hour: "numeric", minute: "2-digit" }).replace(/\s/g, " ");
  const fill = async (at, label, text) => {
    await tabTo(at, at.getByLabel(label, { exact: true }));
    await at.keyboard.type(text);
  };
  t.beforeEach(clearLimits);

  await t.test("AC-CAL-013 REQ-CAL-007 a visitor books with the keyboard alone, its mistakes named at their fields", async () => {
    const visitor = await open(null);
    const release = await held(visitor, "**/slots?*");
    await visitor.goto(address(page));
    await heading(visitor, "Book a meeting").waitFor();
    await looksRight(visitor, "book-types");
    await tabTo(visitor, visitor.getByRole("button", { name: /Intro call/ }));
    await visitor.keyboard.press("Enter");
    assert.ok(await hasFocus(heading(visitor, "Intro call")), "the focus follows the step");
    await visitor.getByText("Loading free times").waitFor();
    assert.equal(await visitor.getByText(/No free times/).count(), 0, "not empty before it is known");
    await looksRight(visitor, "book-loading");
    await release();
    await free(visitor).and(visitor.locator("[aria-busy=false]")).waitFor();
    await looksRight(visitor, "book-times");
    const time = at(3, 10);
    await choose(visitor, time);
    assert.ok(await hasFocus(heading(visitor, "Intro call")));
    await visitor.getByText(`${dateOf(time)}, 10:00 AM to 10:30 AM UTC`).waitFor();
    await looksRight(visitor, "book-form");
    const submit = visitor.getByRole("button", { name: "Book the meeting" });
    await tabTo(visitor, submit);
    await visitor.keyboard.press("Enter");
    const first = visitor.getByLabel("First name", { exact: true });
    assert.ok(await hasFocus(first));
    assert.equal(await visitor.locator("[aria-invalid=true]").count(), 4, "three of who it is, and the required question");
    await looksRight(visitor, "book-errors");
    await visitor.keyboard.type("Vera");
    await fill(visitor, "Last name", "Visitor");
    await fill(visitor, "Email", "vera@");
    await fill(visitor, "What would you like to cover?", "Cold storage in spring.");
    await tabTo(visitor, submit);
    await visitor.keyboard.press("Enter");
    const email = visitor.getByLabel("Email", { exact: true });
    assert.ok(await hasFocus(email));
    await visitor.keyboard.press("Control+A");
    await visitor.keyboard.type("vera@visitors.test");
    await visitor.keyboard.press("Enter");
    await heading(visitor, "You're booked").waitFor();
    assert.ok(await hasFocus(heading(visitor, "You're booked")));
    for (const text of ["Intro call with Rae Rep", `${dateOf(time)}, 10:00 AM to 10:30 AM UTC`, "12 Mill Lane, Leeds"]) await visitor.getByText(text, { exact: true }).waitFor();
    await looksRight(visitor, "book-done");
    const meeting = await meetingAt(time);
    assert.equal(meeting.organizer_membership_id, raeId);
    assert.ok(meeting.notes.includes("Cold storage in spring."));
    assert.equal(await count("select count(*) from leads where workspace_id = $1 and email = 'vera@visitors.test'", [id]), 1);
    await visitor.context().close();
  });

  await t.test("AC-CAL-008 AC-CAL-013 a time taken meanwhile: the visitor hears it, chooses another and keeps what they typed", async () => {
    const visitor = await open(null, { width: 390 });
    await visitor.goto(address(single));
    await heading(visitor, "Intro call").waitFor();
    assert.equal(await visitor.getByRole("button", { name: "Choose another meeting" }).count(), 0, "with one type there is nothing to choose");
    const [taken, other] = [at(4, 9), at(4, 9, 30)];
    await choose(visitor, taken);
    await fill(visitor, "First name", "Tom");
    await fill(visitor, "Last name", "Late");
    await fill(visitor, "Email", "tom@visitors.test");
    ok(await book(single, form(single, taken)), 201);
    await visitor.keyboard.press("Enter");
    await visitor.getByRole("alert").getByText("Someone just took this time. Choose another one.").waitFor();
    assert.ok(await hasFocus(heading(visitor, "Intro call")));
    await free(visitor).getByRole("heading", { name: dateOf(taken) }).waitFor();
    assert.equal(await free(visitor).getByRole("button", { name: "9:00 AM", exact: true }).count(), 0);
    await looksRight(visitor, "book-taken");
    await choose(visitor, other);
    assert.equal(await visitor.getByText(/Someone just took/).count(), 0);
    assert.equal(await visitor.getByLabel("Email", { exact: true }).inputValue(), "tom@visitors.test");
    // Without an answer nothing is lost either.
    await visitor.route("**/bookings", (route) => route.abort(), { times: 1 });
    const submit = visitor.getByRole("button", { name: "Book the meeting" });
    await tabTo(visitor, submit);
    await visitor.keyboard.press("Enter");
    await visitor.getByRole("alert").getByText("Check your connection and try again.").waitFor();
    await looksRight(visitor, "book-offline");
    await tabTo(visitor, submit);
    await visitor.keyboard.press("Enter");
    await heading(visitor, "You're booked").waitFor();
    assert.equal(await count("select count(*) from meetings where workspace_id = $1 and starts_at = $2", [id, other]), 1);
    await visitor.context().close();
  });

  await t.test("AC-CAL-013 the visitor's own zone is used and can be changed; going back opens the day chosen before", async () => {
    const abroad = await open(null, { zone: "America/New_York" });
    await abroad.goto(address(single));
    await abroad.getByLabel("Time zone").waitFor();
    assert.equal(await abroad.getByLabel("Time zone").inputValue(), "America/New_York");
    await abroad.context().close();
    const visitor = await open(null);
    await visitor.goto(address(single));
    const zone = visitor.getByLabel("Time zone");
    await zone.waitFor();
    await zone.selectOption("Asia/Tokyo");
    // The hours begin at 8:00 UTC, which is 5:00 PM in Tokyo.
    await (await dayIn(visitor, at(5, 0))).press("Enter");
    await free(visitor).getByRole("button", { name: "5:00 PM", exact: true }).waitFor();
    assert.equal(await free(visitor).getByRole("button", { name: "4:30 PM", exact: true }).count(), 0);
    await zone.selectOption("UTC");
    const time = at(5, 11);
    await choose(visitor, time);
    await visitor.getByRole("button", { name: "Change the time" }).press("Enter");
    assert.ok(await hasFocus(heading(visitor, "Intro call")));
    await free(visitor).getByRole("heading", { name: dateOf(time) }).waitFor();
    await visitor.context().close();
  });

  await t.test("AC-CAL-013 free times that fail to load are tried again; a month without any offers the next", async () => {
    const visitor = await open(null);
    await visitor.route("**/slots?*", (route) => route.fulfill(unavailable()));
    await visitor.goto(address(single));
    await visitor.getByRole("button", { name: "Try again" }).waitFor();
    assert.equal(await visitor.getByText(/No free times/).count(), 0);
    await looksRight(visitor, "book-slots-failed");
    await visitor.unroute("**/slots?*");
    await visitor.getByRole("button", { name: "Try again" }).press("Enter");
    await free(visitor).getByRole("heading").waitFor();
    assert.ok(await focusWithin(free(visitor)));
    await admin.query("delete from availability where membership_id = $1", [olgaId]);
    await visitor.reload();
    await visitor.getByText(/No free times in/).waitFor();
    await looksRight(visitor, "book-none-free");
    const next = visitor.getByRole("button", { name: "Show the next month" });
    // A horizon of 30 days reaches the next month from most days, and ends within this one from a few.
    if (await next.count()) {
      const shown = await visitor.getByRole("grid").getAttribute("aria-label");
      await next.press("Enter");
      await visitor.waitForFunction((before) => document.querySelector("[role=grid]")?.getAttribute("aria-label") !== before, shown);
      assert.ok(await focusWithin(free(visitor)));
    }
    await setHours(id, olga, everyDay);
    await visitor.context().close();
  });

  await t.test("AC-CAL-012 AC-CAL-013 a closed page, one that closes meanwhile, a wrong address and a server that is down", async () => {
    const team1 = await team(id, "Advisers", [[olgaId, true], [raeId]]);
    const shared = await savePage(id, olga, { teamId: team1, slug: "advisers" });
    const visitor = await open(null);
    await visitor.goto(address(shared));
    await choose(visitor, at(6, 9));
    const closed = await savePage(id, olga, { teamId: team1, slug: "advisers", active: false, expectedVersion: shared.version });
    await fill(visitor, "First name", "Cleo");
    await fill(visitor, "Last name", "Closed");
    await fill(visitor, "Email", "cleo@visitors.test");
    await visitor.keyboard.press("Enter");
    await visitor.getByRole("alert").getByText("This page is not taking bookings right now.").waitFor();
    await looksRight(visitor, "book-closed-meanwhile");
    await visitor.goto(address(closed));
    await heading(visitor, "Not taking bookings").waitFor();
    assert.equal(await visitor.getByRole("button").count(), 0);
    await looksRight(visitor, "book-closed");
    await visitor.goto(`${web.origin}/book/${page.ids.workspaceSlug}/nobody`);
    await heading(visitor, "Booking page not found").waitFor();
    await looksRight(visitor, "book-not-found");
    await visitor.goto(`${web.origin}/book/manage/${"x".repeat(43)}`);
    await visitor.getByRole("heading", { level: 1 }).waitFor();
    await looksRight(visitor, "manage-not-found");
    await visitor.context().close();
  });

  /** Books a time through the API and returns the link from the email. */
  const booked = async (time) => {
    const body = form(page, time, { timeZone: "UTC", answers: { topic: "Prices" } });
    ok(await book(page, body), 201);
    const [letter] = await letters(mail, body.email, 1);
    return { ...(await meetingAt(time)), link: `${web.origin}/book/manage/${letter.token}` };
  };

  await t.test("AC-CAL-011 AC-CAL-013 a visitor moves their meeting with the keyboard, also when the new time was just taken", async () => {
    const meeting = await booked(at(7, 10));
    const visitor = await open(null);
    await visitor.goto(meeting.link);
    await heading(visitor, "Your meeting").waitFor();
    await looksRight(visitor, "manage");
    await tabTo(visitor, visitor.getByRole("button", { name: "Change the time" }));
    await visitor.keyboard.press("Enter");
    assert.ok(await hasFocus(heading(visitor, "Choose a new time")));
    await free(visitor).getByRole("heading", { name: dateOf(at(7, 10)) }).waitFor();
    await looksRight(visitor, "manage-times");
    const [taken, other] = [at(7, 14), at(7, 15)];
    await choose(visitor, taken);
    assert.ok(await hasFocus(heading(visitor, "Move your meeting?")));
    await looksRight(visitor, "manage-move");
    ok(await book(page, form(page, taken, { answers: { topic: "Mine" } })), 201);
    const move = visitor.getByRole("button", { name: "Move the meeting" });
    await tabTo(visitor, move);
    await visitor.keyboard.press("Enter");
    await visitor.getByRole("alert").getByText("Someone just took this time. Choose another one.").waitFor();
    assert.ok(await hasFocus(heading(visitor, "Choose a new time")));
    await looksRight(visitor, "manage-taken");
    await choose(visitor, other);
    await tabTo(visitor, move);
    await visitor.keyboard.press("Enter");
    await heading(visitor, "Your meeting was moved").waitFor();
    assert.ok(await hasFocus(heading(visitor, "Your meeting was moved")));
    await visitor.getByText(`${dateOf(other)}, 3:00 PM to 3:30 PM UTC`).waitFor();
    await looksRight(visitor, "manage-moved");
    assert.deepEqual((await one("select starts_at from meetings where id = $1", [meeting.id])).starts_at, other);
    await visitor.context().close();
  });

  await t.test("AC-CAL-011 AC-CAL-013 canceling asks first, survives a failure, and the link then leads to nothing", async () => {
    const meeting = await booked(at(8, 10));
    const visitor = await open(null, { width: 390 });
    await visitor.goto(meeting.link);
    const cancel = visitor.getByRole("main").getByRole("button", { name: "Cancel the meeting" });
    await tabTo(visitor, cancel);
    await visitor.keyboard.press("Enter");
    const ask = visitor.getByRole("alertdialog");
    assert.ok(await hasFocus(ask.getByRole("button", { name: "Keep it" })));
    await looksRight(visitor, "manage-cancel");
    await visitor.keyboard.press("Enter");
    await ask.waitFor({ state: "detached" });
    assert.ok(await hasFocus(cancel));
    await visitor.keyboard.press("Enter");
    await visitor.route("**/cancel", (route) => route.fulfill(unavailable()), { times: 1 });
    await ask.getByRole("button", { name: "Cancel the meeting" }).press("Enter");
    await ask.getByRole("alert").waitFor();
    await looksRight(visitor, "manage-cancel-failed");
    await ask.getByRole("button", { name: "Cancel the meeting" }).press("Enter");
    await heading(visitor, "Your meeting is canceled").waitFor();
    assert.ok(await hasFocus(heading(visitor, "Your meeting is canceled")));
    await looksRight(visitor, "manage-canceled");
    assert.equal((await one("select status from meetings where id = $1", [meeting.id])).status, "CANCELED");
    await visitor.reload();
    await visitor.getByRole("heading", { level: 1, name: /not found|no longer/i }).waitFor();
    await visitor.context().close();
  });

  await t.test("AC-CAL-011 once the page is closed a booked meeting can still be canceled, and not moved", async () => {
    const meeting = await booked(at(9, 10));
    await savePage(id, rae, { slug: "rae", active: false, expectedVersion: page.version, meetingTypes: page.types });
    const visitor = await open(null);
    await visitor.goto(meeting.link);
    await visitor.getByText("To move it to another time, contact Fernhill.").waitFor();
    assert.equal(await visitor.getByRole("button", { name: "Change the time" }).count(), 0);
    await visitor.getByRole("button", { name: "Cancel the meeting" }).waitFor();
    await looksRight(visitor, "manage-closed");
    await visitor.context().close();
  });

  assert.deepEqual(errors, []);
});
