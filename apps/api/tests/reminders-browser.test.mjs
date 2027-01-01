import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const zone = "America/New_York";
/** A date-and-time field's text on the workspace's 12-hour clock, whole minutes. */
const typed = (date) => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: zone, hour12: true, year: "numeric", month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  );
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute} ${p.dayPeriod}`;
};
const inHours = (n) => new Date(Math.floor((Date.now() + n * 3_600_000) / 60_000) * 60_000);

// TC-ENG-008 Browser, for the reminder part: reminders added with a new task and from its details, the limit of five,
// times refused in place with nothing sent, moving and removing, reassigning, a partly saved edit, the states shown in
// the details, and no sideways scroll from 320 to 1440 px.
test("TC-ENG-008 task reminders in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_reminders_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [, repId] = ws.memberships;
  await admin.query("update workspaces set timezone = $2 where id = $1", [ws.id, zone]);
  const company = await call("POST", "/api/v1/workspaces/{workspaceId}/companies", {
    path: `/api/v1/workspaces/${ws.id}/companies`,
    as: owner,
    body: { name: "Brightside Bakery", ownerMembershipId: repId },
  });
  assert.equal(company.status, 201);
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const stored = async () => (await admin.query("select * from reminders where workspace_id = $1 order by remind_at", [ws.id])).rows;
  const scheduled = async () => (await stored()).filter((r) => r.status === "SCHEDULED").map((r) => r.remind_at.getTime());

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
  await context.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  // A timeout says only what was missing; what the page showed instead is the evidence.
  cleanup.push(async () => {
    if (t.error) console.error(`On screen at ${page.url()}:\n${await page.locator("main").textContent().catch(() => "(page closed)")}`);
  });
  const snap = async (name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`) });
  };
  const toast = (text) => page.getByRole("status").getByText(text).waitFor();

  // A new task with reminders, from the company's page.
  await page.goto(`${web.origin}/w/${ws.id}/companies/${company.body.data.id}`);
  await page.getByRole("region", { name: "Tasks" }).getByRole("button", { name: "Add task" }).first().click();
  let dialog = page.getByRole("dialog", { name: "New task" });
  await dialog.getByLabel(/^Title/).fill("Call back");
  const due = inHours(48);
  await dialog.getByLabel(/^Due/).fill(typed(due));
  const add = dialog.getByRole("button", { name: "Add reminder" });
  const group = dialog.getByRole("group", { name: "Reminders" });
  await group.getByText(/^Up to 5\. Sent by email to the assignee at these times \((EST|EDT)\)\.$/).waitFor();
  await add.click();
  assert.equal(await dialog.getByLabel("Reminder 1", { exact: true }).inputValue(), typed(new Date(due.getTime() - 3_600_000)), "an hour before it is due");

  // Times that cannot work are refused in place, and nothing is sent.
  const first = dialog.getByLabel("Reminder 1", { exact: true });
  await first.fill(typed(inHours(-2)));
  await dialog.getByRole("button", { name: "Add task" }).click();
  await group.getByText("Choose a time at least 1 minute from now.").waitFor();
  assert.equal(await hasFocus(first), true, "focus on the reminder");
  await first.fill(typed(inHours(24 * 400)));
  await dialog.getByRole("button", { name: "Add task" }).click();
  await group.getByText("Choose a time within the next year.").waitFor();
  await first.fill("");
  await dialog.getByRole("button", { name: "Add task" }).click();
  await group.getByText("Enter a date and time for the reminder.").waitFor();
  assert.equal(Number((await admin.query("select count(*) from tasks")).rows[0].count), 0);

  // Five at most; removing one makes room.
  for (let n = 0; n < 4; n += 1) await add.click();
  assert.equal(await add.getAttribute("aria-disabled"), "true");
  // Force past Playwright's own disabled check: a click at the limit must do nothing.
  await add.click({ force: true });
  assert.equal(await group.getByRole("textbox").count(), 5);
  assert.equal(await dialog.getByLabel("Reminder 3", { exact: true }).inputValue(), typed(new Date(due.getTime() - 2 * 3_600_000)), "each suggestion is a different time");
  for (const width of [320, 375, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
    assert.ok(overflow <= 0, `the dialog overflows by ${overflow}px at ${width}px`);
    if (width === 375 || width === 1440) {
      await group.scrollIntoViewIfNeeded();
      await snap(`reminders-dialog-${width}`);
    }
  }
  for (let n = 0; n < 3; n += 1) await dialog.getByRole("button", { name: "Remove reminder 3" }).click();
  const times = [inHours(5), inHours(6)];
  await first.fill(typed(times[0]));
  await dialog.getByLabel("Reminder 2", { exact: true }).fill(typed(times[1]));
  await dialog.getByRole("button", { name: "Add task" }).click();
  await toast("Task added.");
  assert.deepEqual(await scheduled(), times.map((time) => time.getTime()), "read on the workspace clock");

  // Edit: move one, remove one, add one, with a field change; everything is saved in one press.
  const editTask = async () => {
    await page.getByRole("region", { name: "Tasks" }).getByRole("button", { name: /^Call back/ }).click();
    dialog = page.getByRole("dialog", { name: "Edit task" });
    await dialog.getByLabel("Reminder 1", { exact: true }).waitFor();
  };
  await editTask();
  assert.equal(await dialog.getByLabel("Reminder 1", { exact: true }).inputValue(), typed(times[0]));
  const moved = inHours(7);
  const extra = inHours(8);
  await dialog.getByLabel("Reminder 1", { exact: true }).fill(typed(moved));
  await dialog.getByRole("button", { name: "Remove reminder 2" }).click();
  await dialog.getByRole("button", { name: "Add reminder" }).click();
  await dialog.getByLabel("Reminder 2", { exact: true }).fill(typed(extra));
  await dialog.getByLabel(/^Title/).fill("Call back today");
  await dialog.getByRole("button", { name: "Save task" }).click();
  await toast("Task saved.");
  assert.deepEqual(await scheduled(), [moved.getTime(), extra.getTime()]);
  assert.deepEqual((await stored()).map((r) => [r.status, r.generation]).sort(), [["CANCELLED", 1], ["SCHEDULED", 1], ["SCHEDULED", 2]]);
  assert.equal((await admin.query("select title from tasks")).rows[0].title, "Call back today");

  // A failure after the first step says what happened and shows the latest version.
  await editTask();
  await dialog.getByLabel(/^Title/).fill("Call back tomorrow");
  await dialog.getByRole("button", { name: "Add reminder" }).click();
  await page.route("**/tasks/*/reminders", (route) =>
    route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "LIMIT_REACHED", message: "x", requestId: "req-rem-0001" } }) }), { times: 1 });
  await dialog.getByRole("button", { name: "Save task" }).click();
  await dialog.getByText("Some of your changes were saved. This task already has 5 scheduled reminders. The latest version is shown.").waitFor();
  assert.equal(await dialog.getByLabel(/^Title/).inputValue(), "Call back tomorrow");
  await dialog.getByLabel("Reminder 2", { exact: true }).waitFor();
  assert.equal(await dialog.getByRole("group", { name: "Reminders" }).getByRole("textbox").count(), 2, "only what is saved");

  // Another assignee: the scheduled reminders go, and the dialog says so before saving.
  await dialog.locator("#task-assignee").click();
  await page.getByRole("option", { name: /Rae Rep/ }).click();
  await dialog.getByText("Changing the assignee cancels the reminders already scheduled. Add reminders for the new assignee here.").waitFor();
  assert.equal(await dialog.getByRole("group", { name: "Reminders" }).getByRole("textbox").count(), 0);
  await dialog.getByRole("button", { name: "Add reminder" }).click();
  const forRae = inHours(9);
  await dialog.getByLabel("Reminder 1", { exact: true }).fill(typed(forRae));
  await dialog.getByRole("button", { name: "Save task" }).click();
  // The dialog closes once saved; the toast text may still be the previous save's.
  await dialog.waitFor({ state: "detached" });
  assert.deepEqual(await scheduled(), [forRae.getTime()]);
  assert.equal((await stored()).filter((r) => r.cancel_reason === "reassigned").length, 2);

  // Every state in the details, as delivery will leave them; members' own removals are not listed.
  await context.addCookies([{ name: "folio_access", value: rep.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  await admin.query(
    `insert into reminders (workspace_id, task_id, remind_at, status, sent_at, cancel_reason)
     select $1::uuid, id, now() - interval '3 hours', 'SENT', now(), null from tasks union all
     select $1::uuid, id, now() - interval '2 hours', 'FAILED', null, null from tasks union all
     select $1::uuid, id, now() - interval '1 hours', 'CANCELLED', null, 'target_not_visible' from tasks`,
    [ws.id],
  );
  await page.goto(`${web.origin}/w/${ws.id}/tasks`);
  const aside = page.getByRole("complementary", { name: "Selected task" });
  for (const text of ["Sent", "Failed", "The email could not be delivered.", "Not sent", "The assignee can't see the record.", "Scheduled"]) {
    await aside.getByText(text, { exact: true }).waitFor();
  }
  assert.equal(await aside.getByRole("listitem").count(), 4);
  // The small primary button keeps its light label.
  const complete = aside.getByRole("button", { name: "Complete" });
  assert.notEqual(await complete.evaluate((el) => getComputedStyle(el).color), await aside.evaluate((el) => getComputedStyle(el).color));
  await snap("reminders-details-1440");
  await page.setViewportSize({ width: 320, height: 800 });
  await page.getByRole("button", { name: "Call back tomorrow", exact: true }).click();
  await page.getByRole("dialog", { name: "Call back tomorrow" }).getByText("Not sent", { exact: true }).waitFor();
  assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0);
  await snap("reminders-details-320");

  // A finished task offers no reminders.
  await page.getByRole("dialog").getByRole("button", { name: "Complete" }).click();
  await toast("Task completed.");
  assert.deepEqual(await scheduled(), []);

  assert.deepEqual(errors, [], "no page errors");
});
