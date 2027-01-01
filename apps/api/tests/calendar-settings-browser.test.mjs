import "reflect-metadata";
import assert from "node:assert/strict";
import { test } from "node:test";
import { GrantRefused } from "../dist/integrations/public.js";
import { W, at, until } from "./calendar-stack.mjs";
import { held, startScreens, tabTo, unavailable } from "./calendar-screens.mjs";
import { pick } from "./controls.mjs";
import { drawLate, focusWithin, hasFocus } from "./ui-ready.mjs";

// TC-CAL-005, AC-CAL-013: the tabs "Connected calendars" and "Booking pages", in Chromium, with the keyboard, at 390 and 1440 px.
test("TC-CAL-005 linked calendars and booking pages in the browser", async (t) => {
  const screens = await startScreens(t, "folio_calendar_settings_browser");
  const { user, workspace, send, ok, one, team, setHours, savePage, clearLimits, account, consent, web, open, looksRight, errors } = screens;
  const [sam, riya] = [await user("Sam Lee"), await user("Riya Patel")];
  const { id, memberships } = await workspace("Fernhill", [{ user: sam, role: "OWNER" }, { user: riya, role: "REP" }]);
  const [samId, riyaId] = memberships;
  await team(id, "Sales", [[samId, true], [riyaId]]);
  const tab = (name) => `${web.origin}/w/${id}/calendar?tab=${name}`;
  const schedule = async (title, startsAt, endsAt) => ok(await send("POST", `${W}/meetings`, { ids: { workspaceId: id }, as: riya, body: { title, startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), timeZone: "UTC" } }), 201);
  const links = async () => ok(await send("GET", `${W}/calendar-connections`, { ids: { workspaceId: id }, as: riya }));
  t.beforeEach(clearLimits);

  const page = await open(riya);
  await drawLate(page);
  const dialog = page.getByRole("dialog");
  const ask = page.getByRole("alertdialog");
  /** Two syncs of a new link can meet, and then the second waits half a minute for its turn. */
  const upToDate = () => page.getByText("Up to date", { exact: true }).waitFor({ timeout: 90_000 });
  const toast = (text, on = page) => on.getByRole("status").getByText(text).waitFor();

  await t.test("AC-CAL-013 REQ-CAL-005 no calendar yet; a refusal at the provider is told; then one is connected with the keyboard", async () => {
    const release = await held(page, "**/calendar-connections");
    await page.goto(tab("connected"));
    await page.getByText("Loading connected calendars").waitFor();
    assert.equal(await page.getByText("No calendar connected").count(), 0);
    await looksRight(page, "connected-loading");
    await release();
    await page.getByRole("heading", { name: "No calendar connected" }).waitFor();
    await looksRight(page, "connected-empty");
    const connect = page.getByRole("button", { name: "Connect a calendar with Fake Calendar" });
    consent.code = null;
    await tabTo(page, connect);
    await page.keyboard.press("Enter");
    await page.getByRole("alert").getByText("Access was not granted at the provider, so nothing was connected.").waitFor();
    await page.getByRole("heading", { name: "No calendar connected" }).waitFor();
    assert.equal(await page.getByRole("tab", { name: "Connected calendars" }).getAttribute("aria-selected"), "true");
    await looksRight(page, "connected-refused");
    await page.getByRole("button", { name: "Dismiss" }).press("Enter");
    await page.getByText("Not connected", { exact: true }).waitFor({ state: "detached" });
    assert.ok(await hasFocus(page.getByRole("tab", { name: "Connected calendars" })), "the button went with the message");

    await page.route("**/calendar-connections/connect", (route) => route.fulfill(unavailable()), { times: 1 });
    await connect.press("Enter");
    await page.getByRole("alert").getByText(/Reference:/).waitFor();
    await looksRight(page, "connected-failed");

    consent.code = "riya";
    account("riya").busy = [{ startsAt: at(9, 13), endsAt: at(9, 15) }];
    await schedule("Already planned", at(9, 9), at(9, 10));
    await connect.press("Enter");
    await toast("Calendar connected.");
    await page.getByText("riya@calendar.test", { exact: true }).waitFor();
    await upToDate();
    assert.equal(new URL(page.url()).searchParams.has("connected"), false);
    await looksRight(page, "connected-linked");
    assert.equal(account("riya").events.size, 1);
  });

  await t.test("AC-CAL-006 the busy times of the linked calendar are shown to its member, without what they are", async () => {
    await page.goto(`${web.origin}/w/${id}/calendar?date=${at(9, 0).toISOString().slice(0, 10)}&view=day`);
    await page.getByRole("button", { name: /Already planned/ }).first().waitFor();
    await page.locator("main").getByText(/^Busy/).first().waitFor();
    await looksRight(page, "calendar-outside-busy");
  });

  await t.test("AC-CAL-013 with several providers a dialog asks which; a failure is told in it, and Escape gives the focus back", async () => {
    await page.route("**/calendar-connections", async (route) => {
      const answer = await route.fetch();
      const body = await answer.json();
      await route.fulfill({ response: answer, json: { ...body, providers: [...body.providers, { code: "other", name: "Another Calendar" }] } });
    });
    await page.goto(tab("connected"));
    const another = page.getByRole("button", { name: "Connect another calendar" });
    await tabTo(page, another);
    await page.keyboard.press("Enter");
    assert.ok(await focusWithin(dialog));
    await looksRight(page, "connected-choose");
    await page.route("**/calendar-connections/connect", (route) => route.fulfill(unavailable()), { times: 1 });
    await tabTo(page, dialog.getByRole("button", { name: "Continue" }));
    await page.keyboard.press("Enter");
    await dialog.getByRole("alert").waitFor();
    await looksRight(page, "connected-choose-failed");
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.ok(await hasFocus(another));
    await page.unroute("**/calendar-connections");
  });

  await t.test("AC-CAL-014 access that ended is said, and given again from the same place", async () => {
    account("riya").refuse = () => {
      throw new GrantRefused("Ended.");
    };
    await schedule("One more", at(9, 11), at(9, 12));
    await until("the link needs its member", async () => (await links())[0].health === "NEEDS_REAUTH", 90_000);
    await page.goto(tab("connected"));
    await page.getByText("Folio no longer has access. Reconnect to go on.").waitFor();
    await looksRight(page, "connected-reconnect");
    account("riya").refuse = () => {};
    const reconnect = page.getByRole("button", { name: "Reconnect riya@calendar.test" });
    await tabTo(page, reconnect);
    await page.keyboard.press("Enter");
    await upToDate();
    assert.equal(await reconnect.count(), 0);
  });

  await t.test("AC-CAL-006 disconnecting asks first, survives a failure and gives the focus a place", async () => {
    await page.goto(tab("connected"));
    const disconnect = page.getByRole("button", { name: "Disconnect riya@calendar.test" });
    await tabTo(page, disconnect);
    await page.keyboard.press("Enter");
    assert.ok(await hasFocus(ask.getByRole("button", { name: "Cancel" })));
    await looksRight(page, "connected-disconnect");
    await page.keyboard.press("Escape");
    await ask.waitFor({ state: "detached" });
    assert.ok(await hasFocus(disconnect));
    await page.keyboard.press("Enter");
    await page.route("**/disconnect", (route) => route.fulfill(unavailable()), { times: 1 });
    await ask.getByRole("button", { name: "Disconnect" }).press("Enter");
    await ask.getByRole("alert").waitFor();
    await ask.getByRole("button", { name: "Disconnect" }).press("Enter");
    await toast("riya@calendar.test was disconnected.");
    await page.getByRole("heading", { name: "No calendar connected" }).waitFor();
    assert.ok(await hasFocus(page.getByRole("tab", { name: "Connected calendars" })));
    assert.deepEqual(await links(), []);
  });

  await t.test("AC-CAL-013 the linked calendars that fail to load are asked for again", async () => {
    await page.route("**/calendar-connections", (route) => route.fulfill(unavailable()));
    await page.goto(tab("connected"));
    await page.getByRole("button", { name: "Try again" }).waitFor();
    assert.equal(await page.getByText("No calendar connected").count(), 0);
    await looksRight(page, "connected-error");
    await page.unroute("**/calendar-connections");
    await page.getByRole("button", { name: "Try again" }).press("Enter");
    await page.getByRole("heading", { name: "No calendar connected" }).waitFor();
  });

  await t.test("AC-CAL-013 REQ-CAL-007 a member publishes their booking page with the keyboard, its mistakes named at their fields", async () => {
    const release = await held(page, "**/booking-pages");
    await page.goto(tab("booking"));
    await page.getByText("Loading booking pages").waitFor();
    await looksRight(page, "pages-loading");
    await release();
    const create = page.getByRole("button", { name: "Create booking page: Your page" });
    await create.waitFor();
    assert.equal(await page.getByRole("heading", { name: "Sales" }).count(), 0, "a team's page is for who leads it");
    await looksRight(page, "pages-empty");
    await tabTo(page, create);
    await page.keyboard.press("Enter");
    assert.ok(await hasFocus(page.getByRole("heading", { name: "New booking page" })));
    await looksRight(page, "pages-form");
    const slug = page.getByLabel("Page address", { exact: true });
    assert.equal(await slug.inputValue(), "riya-patel");
    await tabTo(page, slug);
    await page.keyboard.press("Control+A");
    await page.keyboard.type("Riya Patel!");
    await page.keyboard.press("Enter");
    await page.getByText("Use lowercase letters, digits and single hyphens.").waitFor();
    assert.ok(await hasFocus(slug));
    await page.getByText("Enter a name.").waitFor();
    await looksRight(page, "pages-form-errors");
    await page.keyboard.press("Control+A");
    await page.keyboard.type("riya");
    await tabTo(page, page.getByLabel("Name", { exact: true }));
    await page.keyboard.type("Intro call");
    await tabTo(page, page.getByRole("button", { name: "Add a meeting type" }));
    await page.keyboard.press("Enter");
    const second = page.getByRole("group", { name: "Meeting type 2" });
    assert.ok(await hasFocus(second.getByLabel("Name", { exact: true })));
    await page.keyboard.type("intro call");
    await tabTo(page, second.getByLabel("Length in minutes"));
    await page.keyboard.press("Control+A");
    await page.keyboard.type("10");
    await page.keyboard.press("Enter");
    await second.getByText("Another meeting type has this name.").waitFor();
    await second.getByText("Enter a length in minutes from 15 to 240.").waitFor();
    assert.ok(await hasFocus(second.getByLabel("Name", { exact: true })));
    await looksRight(page, "pages-form-two-types");
    await tabTo(page, second.getByRole("button", { name: /^Remove/ }));
    await page.keyboard.press("Enter");
    await second.waitFor({ state: "detached" });
    assert.ok(await hasFocus(page.getByRole("button", { name: "Add a meeting type" })));
    await page.route("**/booking-pages", (route) => (route.request().method() === "PUT" ? route.fulfill(unavailable()) : route.fallback()), { times: 1 });
    const save = page.getByRole("button", { name: "Save and publish" });
    await tabTo(page, save);
    await page.keyboard.press("Enter");
    await page.getByRole("alert").getByText(/Reference:/).waitFor();
    assert.equal(await slug.inputValue(), "riya");
    await looksRight(page, "pages-form-failed");
    await save.press("Enter");
    await toast("Booking page published.");
    const edit = page.getByRole("button", { name: "Edit booking page: Your page" });
    assert.ok(await hasFocus(edit), "back where it began");
    assert.match(await page.getByLabel("Link to share", { exact: true }).inputValue(), /\/book\/fernhill\/riya$/);
    await page.getByText("You have not set working hours, so the page has no free times.").waitFor();
    await looksRight(page, "pages-published");
    await page.getByRole("button", { name: "Set working hours" }).press("Enter");
    await page.getByRole("switch", { name: "Available on Monday" }).waitFor();
    assert.ok(await hasFocus(page.getByRole("tab", { name: "Working hours" })));
    await setHours(id, riya);
  });

  await t.test("AC-CAL-012 AC-CAL-013 a page is closed again; one that changed meanwhile is not overwritten; an address is given out once", async () => {
    await page.goto(tab("booking"));
    const edit = page.getByRole("button", { name: "Edit booking page: Your page" });
    await edit.press("Enter");
    const now = await one("select * from booking_pages where workspace_id = $1", [id]);
    await savePage(id, riya, { slug: "riya", expectedVersion: now.version, meetingTypes: [{ id: now.meeting_types[0].id, name: "First call", durationMinutes: 45, horizonDays: 30 }] });
    const save = page.getByRole("button", { name: "Save and publish" });
    await save.press("Enter");
    await page.getByRole("alert").getByText(/This page changed since you opened it/).waitFor();
    await looksRight(page, "pages-conflict");
    await page.getByRole("button", { name: "Cancel" }).press("Enter");
    assert.ok(await hasFocus(edit));
    await page.getByText("First call, 45 min").waitFor();
    await page.keyboard.press("Enter");
    const published = page.getByRole("switch", { name: /Published/ });
    await tabTo(page, published);
    await page.keyboard.press("Space");
    await tabTo(page, page.getByRole("button", { name: "Save", exact: true }));
    await page.keyboard.press("Enter");
    await toast("Booking page saved. It is not published.");
    await page.getByText("Not published", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("Link to share", { exact: true }).count(), 0);
    await looksRight(page, "pages-closed");

    const owner = await open(sam);
    await owner.goto(tab("booking"));
    await owner.getByRole("button", { name: "Create booking page: Sales" }).press("Enter");
    await owner.getByRole("heading", { name: "New booking page: Sales" }).waitFor();
    await owner.getByLabel("Page address", { exact: true }).fill("riya");
    await owner.getByLabel("Name", { exact: true }).fill("Consultation with one of our senior warehouse planning advisers, on site or by phone");
    await pick(owner, owner.getByRole("combobox", { name: "Phone" }), "Required");
    await owner.getByRole("button", { name: "Save and publish" }).press("Enter");
    await owner.getByText("Another page of this workspace has this address.").waitFor();
    assert.ok(await hasFocus(owner.getByLabel("Page address", { exact: true })));
    await owner.getByLabel("Page address", { exact: true }).fill("sales");
    await owner.getByRole("button", { name: "Save and publish" }).press("Enter");
    await toast("Booking page published.", owner);
    await looksRight(owner, "pages-team");
    await owner.context().close();
  });

  await t.test("AC-CAL-013 booking pages that fail to load are asked for again", async () => {
    await page.route("**/booking-pages", (route) => route.fulfill(unavailable()));
    await page.goto(tab("booking"));
    await page.getByRole("button", { name: "Try again" }).waitFor();
    await looksRight(page, "pages-error");
    await page.unroute("**/booking-pages");
    await page.getByRole("button", { name: "Try again" }).press("Enter");
    await page.getByRole("button", { name: "Edit booking page: Your page" }).waitFor();
  });

  assert.deepEqual(errors, []);
});
