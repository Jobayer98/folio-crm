import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";
import { settled } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [390, 768, 1024, 1440];
const typed = (hours) => new Date(Date.now() + hours * 3_600_000).toISOString().slice(0, 16);

// TC-OPS-016 and TC-OPS-020 in Chromium: the console's pages, and the banner in the CRM. Rules are tested in operator-announcements.
test("TC-OPS-020 announcements in the platform admin and in the CRM", async (t) => {
  const { app, admin, adminOrigin, operator, user, workspace, liftLimits, cleanup } = await startConsole(t, "folio_operator_announcements_ui_test", { web: true });
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  async function open(cookies) {
    const context = await chrome.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    await context.addCookies(cookies);
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    return page;
  }
  const console_ = (who) => open([...who.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
  const crm = (who) => open([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  const go = (page, path) => page.goto(adminOrigin + path);
  const row = (page, name) => page.locator("tbody tr").filter({ hasText: name });
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const field = (page, name) => page.getByRole("textbox", { name });
  const pick = (page, name) => page.getByRole("radio", { name });
  const dialogOf = (page) => page.getByRole("dialog");
  const picture = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  async function everyWidth(page, name) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page.locator("main"));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      await picture(page, `${name}-${width}`);
      assert.ok(over <= 0, `${name} is ${over}px too wide at ${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  const lena = await operator("Operations Admin", "Lena Hartmann");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  const biller = await operator("Billing Admin", "Bea Billing");
  const ann = await user("Ann Owner");
  const north = await workspace("Northwind Studio", [{ user: ann, role: "OWNER" }]);
  const south = await workspace("Southwind Retail", [{ user: ann, role: "OWNER" }]);
  await sellPlan(admin, { code: "growth", name: "Growth", price: 2900 });
  await subscribeTo(admin, north.id, "growth", "ACTIVE", { period: `${typed(500)}:00Z` });
  const page = await console_(lena);

  await t.test("an empty list says what it is for, and the way in is there", async () => {
    await go(page, "/overview");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Announcements" }).click();
    await page.getByText("No announcements yet").waitFor();
    await page.getByRole("link", { name: "New announcement" }).first().click();
    await page.waitForURL(/\/announcements\/new$/);
    await page.getByRole("heading", { name: "New announcement" }).waitFor();
  });

  await t.test("the form names what is missing, counts whom it reaches and shows the banner", async () => {
    await button(page, "Save draft").click();
    assert.equal(await field(page, /^Title/).getAttribute("aria-invalid"), "true");
    assert.equal(await field(page, /^Message/).getAttribute("aria-invalid"), "true");
    assert.equal(await field(page, /^Title/).evaluate((node) => node === document.activeElement), true);
    await page.getByText("Reaches 2 businesses now.").waitFor();
    await pick(page, /^By plan/).check();
    await page.getByText("Nobody is chosen yet.").waitFor();
    await page.getByRole("checkbox", { name: "Growth" }).check();
    await page.getByText("Reaches 1 business now.").waitFor();
    await pick(page, /^At a set time/).check();
    await page.getByLabel(/^From/).fill(typed(-2));
    await field(page, /^Title/).fill("Planned maintenance");
    await field(page, /^Message/).fill("Folio is <b>read-only</b> on Sunday from 02:00 to 03:00 UTC.");
    await button(page, "Save draft").click();
    await page.getByText("Choose a time in the future.").waitFor();
    await everyWidth(page, "announcement-form");
    await page.getByLabel(/^Until/).fill(typed(60));
    await pick(page, /^Critical/).check();
    await page.getByText("A critical message has no end.").waitFor();
    assert.equal(await page.getByLabel(/^Until/).count(), 0);
    await pick(page, /^Important/).check();
    await page.getByLabel(/^From/).fill(typed(48));
  });

  await t.test("leaving with something unsaved asks first", async () => {
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Businesses" }).click();
    await dialogOf(page).getByText("Leave without saving?").waitFor();
    await dialogOf(page).getByRole("button", { name: "Cancel" }).click();
  });

  await t.test("AC-OPS-082 scheduling, then editing makes it a draft again", async () => {
    await button(page, "Review and publish").click();
    const dialog = dialogOf(page);
    await dialog.getByText("Schedule this announcement?").waitFor();
    await dialog.getByText("Members of 1 business see it.").waitFor();
    await picture(page, "announcement-schedule");
    await dialog.getByRole("button", { name: "Schedule" }).click();
    await page.getByText("Announcement scheduled", { exact: true }).waitFor();
    await page.waitForURL(/\/announcements\/[0-9a-f-]{36}$/);
    await page.locator("main").getByText("Scheduled", { exact: true }).first().waitFor();
    await everyWidth(page, "announcement");
    await liftLimits();
    await page.getByRole("link", { name: "Edit" }).click();
    await page.getByText("This announcement is scheduled.").waitFor();
    assert.equal(await field(page, /^Title/).inputValue(), "Planned maintenance");
    await field(page, /^Title/).fill("Maintenance on Sunday");
    await button(page, "Save draft").click();
    await page.getByText("Nobody sees it until it is published.").waitFor();
    await page.getByRole("heading", { name: "Maintenance on Sunday" }).waitFor();
    await page.locator("main").getByText("Draft", { exact: true }).first().waitFor();
  });

  await t.test("someone else was faster: what was typed stays until the latest is loaded", async () => {
    await page.getByRole("link", { name: "Edit" }).click();
    await field(page, /^Title/).fill("Mine");
    await admin.query("update announcements set version = version + 1, title = 'Theirs'");
    await button(page, "Save draft").click();
    await page.getByText("Someone else changed this announcement meanwhile.").waitFor();
    assert.equal(await field(page, /^Title/).inputValue(), "Mine");
    await button(page, "Load the latest").click();
    await page.getByText("Someone else changed this announcement meanwhile.").waitFor({ state: "detached" });
    assert.equal(await field(page, /^Title/).inputValue(), "Theirs");
  });

  await t.test("a save that fails keeps the text", async () => {
    await page.route("**/operator/announcements/*", (route) => (route.request().method() === "PUT" ? route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-ann-1" } }) }) : route.continue()));
    await field(page, /^Title/).fill("Kept");
    await button(page, "Save draft").click();
    await page.getByText("req-ann-1").waitFor();
    assert.equal(await field(page, /^Title/).inputValue(), "Kept");
    await page.unroute("**/operator/announcements/*");
  });

  await t.test("AC-OPS-081 for one chosen business: it is in that business's CRM and not in the other", async () => {
    await liftLimits();
    await go(page, "/announcements/new");
    await field(page, /^Title/).fill("The shared inbox is here");
    await field(page, /^Message/).fill("Connect a mailbox and <b>answer</b> together.");
    await pick(page, /^Chosen businesses/).check();
    await page.getByLabel("Find a business").fill("zzz");
    await page.getByText("No active business matches.").waitFor();
    await page.getByLabel("Find a business").fill("north");
    await page.getByRole("checkbox", { name: "Northwind Studio" }).check();
    await button(page, "Remove Northwind Studio").waitFor();
    await picture(page, "announcement-businesses");
    await button(page, "Review and publish").click();
    await dialogOf(page).getByText("Publish this announcement now?").waitFor();
    await dialogOf(page).getByRole("button", { name: "Publish now" }).click();
    await page.getByText("Announcement published", { exact: true }).waitFor();
    await page.waitForURL(/\/announcements\/[0-9a-f-]{36}$/);
    assert.equal(await page.getByRole("link", { name: "Edit" }).count(), 0, "a published one is not edited");
    await go(page, `${new URL(page.url()).pathname}/edit`);
    await page.getByText("This announcement is published").waitFor();
  });

  const banner = (on) => on.getByRole("region", { name: "Message from Folio" });
  const home = (ws) => `${web.origin}/w/${ws.id}`;
  let member;
  await t.test("AC-OPS-083 a member sees plain text, closes it, and it stays closed", async () => {
    member = await crm(ann);
    await member.goto(home(north));
    await banner(member).getByText("Connect a mailbox and <b>answer</b> together.").waitFor();
    assert.equal(await banner(member).locator("b").count(), 0, "markup is text");
    await everyWidth(member, "crm-info");
    await member.route("**/announcements/*/dismiss", (route) => route.abort(), { times: 1 });
    await member.getByRole("button", { name: "Close this message" }).click();
    await banner(member).getByText("This message could not be closed. Try again.").waitFor();
    await member.getByRole("button", { name: "Close this message" }).click();
    await banner(member).waitFor({ state: "detached" });
    const answered = member.waitForResponse((res) => res.url().endsWith("/me/announcements"));
    await member.reload();
    assert.deepEqual((await (await answered).json()).data, []);
    await settled(member.locator("main"));
    assert.equal(await banner(member).count(), 0);
    const other = member.waitForResponse((res) => res.url().endsWith(`/${south.id}/me/announcements`));
    await member.goto(home(south));
    assert.deepEqual((await (await other).json()).data, []);
  });

  await t.test("one at a time, the most important first; a critical one has no way to close it", async () => {
    await liftLimits();
    const publish = async (fields) => {
      const made = await lena.call("POST", "announcements", { body: { message: "Please read this.", audience: "ALL", audienceIds: [], startsAt: null, endsAt: null, ...fields } });
      const { id, version } = made.body.data;
      const done = await lena.call("POST", "announcements/{announcementId}/publish", { path: `announcements/${id}/publish`, body: { version, timing: "NOW" } });
      assert.equal(done.status, 200);
      return id;
    };
    await publish({ title: "Critical one", priority: "CRITICAL" });
    await publish({ title: "Later info", priority: "INFO" });
    await publish({ title: "W".repeat(70), message: "w".repeat(240), priority: "IMPORTANT" });
    await member.goto(home(north));
    await banner(member).getByText("Critical one").waitFor();
    assert.equal(await banner(member).count(), 1);
    assert.equal(await member.getByRole("button", { name: "Close this message" }).count(), 0);
    await picture(member, "crm-critical");
  });

  await t.test("AC-OPS-082 archiving takes it out of the CRM", async () => {
    await go(page, "/announcements");
    await row(page, "Critical one").waitFor();
    await everyWidth(page, "announcements");
    const until = await page.getByRole("columnheader", { name: "Until" }).boundingBox();
    assert.ok(until.x + until.width <= 1440, "a long message leaves the other columns in view");
    await row(page, "Critical one").getByRole("button").last().click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await dialogOf(page).getByText("It disappears from the CRM for everyone.").waitFor();
    await picture(page, "announcement-archive");
    await dialogOf(page).getByRole("button", { name: "Archive" }).click();
    await page.getByText("Announcement archived", { exact: true }).waitFor();
    await row(page, "Critical one").getByText("Archived", { exact: true }).waitFor();
    await member.reload();
    await banner(member).getByText("W".repeat(70), { exact: true }).waitFor();
    assert.equal(await member.getByRole("button", { name: "Close this message" }).count(), 0, "an important one stays too");
    await everyWidth(member, "crm-important");
  });

  await t.test("a CRM that can't read the messages works without them", async () => {
    await member.route("**/me/announcements", (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
    await member.reload();
    await member.locator("main").getByRole("heading").first().waitFor();
    assert.equal(await banner(member).count(), 0);
    await member.unroute("**/me/announcements");
  });

  await t.test("a viewer reads and changes nothing; a role without the permission has no way in", async () => {
    const reader = await console_(viewer);
    await go(reader, "/announcements");
    await row(reader, "Later info").getByRole("link").click();
    await reader.getByRole("heading", { name: "Later info" }).waitFor();
    for (const name of ["Archive", "Publish now", "Schedule"]) assert.equal(await button(reader, name).count(), 0, name);
    await go(reader, "/announcements/new");
    await reader.getByRole("heading", { name: "Access denied" }).waitFor();
    await go(reader, "/announcements/00000000-0000-4000-8000-000000000000");
    await reader.getByRole("heading", { name: "Announcement not found" }).waitFor();
    const other = await console_(biller);
    await go(other, "/announcements");
    await other.getByRole("heading", { name: "Access denied" }).waitFor();
    assert.equal(await other.getByRole("link", { name: "Announcements" }).count(), 0);
  });

  await t.test("a list that does not load can be tried again", async () => {
    const other = await console_(lena);
    await other.route("**/operator/announcements*", (route) => route.abort());
    await go(other, "/announcements");
    await other.getByRole("heading", { name: "This did not load" }).waitFor();
    await other.unroute("**/operator/announcements*");
    await button(other, "Try again").click();
    await row(other, "Later info").waitFor();
  });

  assert.deepEqual(problems, []);
});
