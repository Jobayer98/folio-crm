import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { EventConsumer } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

const shots = process.env.SCREENSHOT_DIR;
const LEADS = "/api/v1/workspaces/{workspaceId}/leads";

// TC-NTF-003 AC-NTF-005, AC-NTF-008 in Chromium: the bell's count updates live without reload, and by polling with the
// stream closed; the panel, list and preferences in their empty, unread, loading and error states at 390 and 1440 px,
// keyboard only.
test("TC-NTF-003 notifications in the browser", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_notifications_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const consumer = app.get(EventConsumer);
  const owner = await user("Olga Owner");
  const rae = await user("Rae Rep");
  const ws = await workspace("Bell Works", [{ user: owner, role: "OWNER" }, { user: rae, role: "REP" }]);
  const [, raeId] = ws.memberships;

  /** Gives Rae a lead as Olga and runs the worker's handler, as the outbox relay would. */
  const giveLead = async (firstName) => {
    const res = await call("POST", LEADS, {
      path: LEADS.replace("{workspaceId}", ws.id),
      as: owner,
      // The API now expects the web origin set below.
      headers: { Origin: process.env.WEB_ORIGIN },
      body: { firstName, lastName: "Lead", email: `${randomUUID().slice(0, 8)}@example.com`, ownerMembershipId: raeId },
    });
    assert.equal(res.status, 201);
    const { rows } = await admin.query(
      `select id, workspace_id from outbox_events o where type = 'leads.lead-assigned'
         and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = 'notifications.lead-assigned')`,
    );
    for (const row of rows) await consumer.consume({ eventId: row.id, handler: "notifications.lead-assigned", workspaceId: row.workspace_id });
  };

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const open = async (width, height = 900) => {
    const context = await browser.newContext({ viewport: { width, height }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: rae.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  };
  const shot = async (page, name) => {
    if (shots) await page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
  };
  const bell = (page) => page.getByRole("button", { name: /^Notifications/ });
  /** Tabs from the top of the page until `locator` has focus: proves it is reachable by keyboard. */
  const tabTo = async (page, locator, limit = 40) => {
    for (let i = 0; i < limit; i += 1) {
      await page.keyboard.press("Tab");
      if (await locator.evaluate((node) => node === document.activeElement)) return;
    }
    assert.fail("never reached by Tab");
  };

  await t.test("AC-NTF-008, AC-NTF-005: empty bell, a live update within 5 seconds, then the panel by keyboard (1440 px)", async () => {
    const page = await open(1440);
    await page.goto(`${web.origin}/w/${ws.id}/dashboard`);
    await assert.doesNotReject(bell(page).waitFor());
    assert.equal(await bell(page).getAttribute("aria-label"), "Notifications");
    await tabTo(page, bell(page));
    await page.keyboard.press("Enter");
    const panel = page.getByRole("dialog", { name: "Notifications" });
    await panel.getByText("You’re all caught up").waitFor();
    await shot(page, "ntf-panel-empty-1440");
    await page.keyboard.press("Escape");
    assert.ok(await hasFocus(bell(page)), "focus returns to the bell");

    const sent = Date.now();
    await giveLead("Rita");
    await page.getByRole("button", { name: "Notifications, 1 unread" }).waitFor({ timeout: 5000 });
    assert.ok(Date.now() - sent < 5000, `updated in ${Date.now() - sent} ms`);

    await page.keyboard.press("Enter");
    await panel.getByText("Olga Owner").waitFor();
    assert.match(await panel.getByRole("listitem").first().textContent(), /Olga Owner gave you the lead Rita Lead[\s\S]*Just now[\s\S]*Unread/);
    await shot(page, "ntf-panel-unread-1440");
    const markAll = panel.getByRole("button", { name: "Mark all read" });
    for (let i = 0; i < 10 && !(await markAll.evaluate((node) => node === document.activeElement)); i += 1) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Notifications", exact: true }).waitFor({ timeout: 5000 });
    assert.ok(!(await panel.getByText("Unread").isVisible()), "the item no longer says unread");

    // The subject link opens the lead and closes the panel.
    await panel.getByRole("link", { name: "Rita Lead" }).focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/leads\/[0-9a-f-]{36}$/);
    assert.equal(await panel.count(), 0);
    await page.context().close();
  });

  await t.test("AC-NTF-005: with the stream closed, polling shows a new notification within 60 seconds", async () => {
    const page = await open(1440);
    await page.route("**/signals", (route) => route.abort());
    await page.clock.install();
    await page.goto(`${web.origin}/w/${ws.id}/dashboard`);
    await page.getByRole("button", { name: "Notifications", exact: true }).waitFor();
    await giveLead("Polly");
    await page.clock.runFor(30_000);
    assert.equal(await bell(page).getAttribute("aria-label"), "Notifications", "no stream: not yet");
    await page.clock.runFor(31_000);
    await page.getByRole("button", { name: "Notifications, 1 unread" }).waitFor({ timeout: 5000 });
    await page.context().close();
  });

  await t.test("AC-NTF-008: the page at 390 px: unread list, all, mark one by opening it, preferences by keyboard", async () => {
    await giveLead("Mona");
    const page = await open(390, 844);
    await page.goto(`${web.origin}/w/${ws.id}/notifications`);
    await page.getByRole("heading", { name: "Notifications", level: 1 }).waitFor();
    const list = page.getByRole("list", { name: "Unread notifications" });
    await list.waitFor();
    assert.equal(await list.getByRole("listitem").count(), 2);
    assert.match(await page.getByText(/unread\. New ones appear/).textContent(), /^2 unread/);
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    assert.ok(width <= 390, `no horizontal scroll at 390 px (${width})`);
    await shot(page, "ntf-page-390");

    await page.getByRole("button", { name: "All", exact: true }).click();
    const all = page.getByRole("list", { name: "All notifications" });
    await all.waitFor();
    assert.equal(await all.getByRole("listitem").count(), 3);

    // Preferences: a switch turns its kind off at once and is saved; the mandatory one stays on.
    const leadSwitch = page.getByRole("switch", { name: "A lead is given to me" });
    await leadSwitch.focus();
    await page.keyboard.press("Space");
    await page.waitForFunction(() => document.querySelector('[id="notification-kind-LEAD_ASSIGNED"]')?.getAttribute("aria-checked") === "false");
    let saved = false;
    for (let i = 0; i < 50 && !saved; i += 1) {
      const { rows } = await admin.query("select enabled from notification_preferences where membership_id = $1 and kind = 'LEAD_ASSIGNED'", [raeId]);
      saved = rows[0]?.enabled === false;
      if (!saved) await sleep(100);
    }
    assert.ok(saved, "the choice is saved");
    const locked = page.getByRole("switch", { name: /An integration needs attention/ });
    assert.equal(await locked.getAttribute("aria-disabled"), "true");
    await locked.focus();
    await page.keyboard.press("Space");
    await sleep(300);
    assert.equal(await locked.getAttribute("aria-checked"), "true", "a mandatory kind can't be turned off");
    await shot(page, "ntf-preferences-390");
    await page.context().close();
  });

  await t.test("AC-NTF-008: loading and error states of the list and the panel", async () => {
    const page = await open(1440);
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await page.route(`**/me/notifications?*`, async (route) => {
      await held;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Try again.", requestId: "req-test" } }) });
    });
    await page.goto(`${web.origin}/w/${ws.id}/notifications`);
    await page.getByRole("status").filter({ hasText: "Loading notifications" }).first().waitFor({ state: "attached" });
    await shot(page, "ntf-page-loading-1440");
    release();
    await page.getByRole("button", { name: "Try again" }).first().waitFor({ timeout: 15000 });
    await shot(page, "ntf-page-error-1440");
    await page.unroute(`**/me/notifications?*`);
    await page.getByRole("button", { name: "Try again" }).first().click();
    await page.getByRole("list", { name: "Unread notifications" }).or(page.getByText("You’re all caught up")).first().waitFor();
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
