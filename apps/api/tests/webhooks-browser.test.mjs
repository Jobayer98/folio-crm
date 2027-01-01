import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { SafeHttp } from "../dist/platform/public.js";
import { pick } from "./controls.mjs";
import { freePort } from "./free-port.mjs";
import { startStack } from "./stack.mjs";
import { focusWithin, hasFocus, settled } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";

// Set SCREENSHOT_DIR to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.SCREENSHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

// TC-INT-014 Browser: Settings → Webhooks from the empty state to deletion: required fields, an address that is refused,
// the secret once, a test that fails, the log with every result, pause and resume, and who may not see it. Creating works
// with the keyboard alone at 390 and 1440 px. Covers AC-INT-028, AC-INT-032 and AC-INT-033.
test("TC-INT-014 webhooks in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_webhooks_ui_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  // No message leaves this computer: every address is found, and the receiver's answer is set here.
  const http = app.get(SafeHttp);
  http.assertAllowed = async () => undefined;
  let answer = 200;
  http.request = async () => ({ status: answer, headers: {}, body: Buffer.alloc(0) });

  const [owner, rep] = [await user("Olga Owner"), await user("Rae Rep")];
  const ws = await workspace("Hooks Co", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const problems = [];
  const open = async (who, width = 1440) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    return page;
  };
  const address = `${web.origin}/w/${ws.id}/settings/webhooks`;
  const everyWidth = async (page, name) => {
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page.locator("body"));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (shots) await page.screenshot({ path: join(shots, `webhooks-${name}-${width}.png`), fullPage: true });
      assert.ok(over <= 0, `${name} is ${over}px too wide at ${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };
  const tabTo = async (page, target) => {
    for (let n = 0; n < 60; n += 1) {
      if (await target.evaluate((node) => node === document.activeElement).catch(() => false)) return;
      await page.keyboard.press("Tab");
    }
    assert.fail(`the keyboard never reaches ${target}`);
  };
  const dialog = (page) => page.getByRole("dialog");
  const table = (page, name) => page.getByRole("table", { name, exact: true });

  await t.test("AC-INT-033 loading, a failure that can be tried again, and no webhook yet", async () => {
    const page = await open(owner);
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route("**/api/v1/**/webhooks", async (route) => {
      await held;
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "x", requestId: "req-hooks-1" } }) });
    });
    await page.goto(address);
    await page.getByText("Loading webhooks").waitFor({ state: "attached" });
    assert.equal(await page.getByText("No webhooks yet").count(), 0, "never shown as empty while loading");
    release();
    await page.getByText("req-hooks-1").waitFor();
    await page.unroute("**/api/v1/**/webhooks");
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("heading", { name: "No webhooks yet" }).waitFor();
    await everyWidth(page, "empty");
    await page.context().close();
  });

  for (const width of [390, 1440]) {
    await t.test(`AC-INT-033 a webhook is made with the keyboard alone at ${width} px, and its secret is shown once`, async () => {
      const page = await open(owner, width);
      const url = `https://hooks.example.test/keyboard-${width}`;
      await page.goto(address);
      const add = page.getByRole("button", { name: "New webhook" });
      await add.waitFor();
      await tabTo(page, add);
      await page.keyboard.press("Enter");
      assert.ok(await focusWithin(dialog(page)));
      const create = dialog(page).getByRole("button", { name: "Create webhook" });
      await tabTo(page, create);
      await page.keyboard.press("Enter");
      await dialog(page).getByText("Enter the address.").waitFor();
      await dialog(page).getByText("Choose at least one event.").waitFor();
      if (shots) await page.screenshot({ path: join(shots, `webhooks-errors-${width}.png`) });
      const field = dialog(page).getByRole("textbox", { name: /HTTPS address/ });
      await tabTo(page, field);
      await page.keyboard.type("http://hooks.example.test/a");
      await tabTo(page, dialog(page).getByRole("checkbox", { name: /Deal won/ }));
      await page.keyboard.press("Space");
      await tabTo(page, create);
      await page.keyboard.press("Enter");
      await dialog(page).getByText("Use an address that starts with https://.").waitFor();
      await tabTo(page, field);
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.type(url);
      await page.keyboard.press("Enter");

      await page.getByRole("dialog", { name: "Store the signing secret now" }).waitFor();
      const secret = await dialog(page).locator("#webhook-secret").inputValue();
      assert.match(secret, /^whsec_/);
      await page.keyboard.press("Escape");
      assert.equal(await dialog(page).count(), 1, "stays until the secret is stored");
      if (shots) await page.screenshot({ path: join(shots, `webhooks-secret-${width}.png`) });
      await tabTo(page, dialog(page).getByRole("checkbox", { name: "I have stored the secret somewhere safe" }));
      await page.keyboard.press("Space");
      await tabTo(page, dialog(page).getByRole("button", { name: "Done" }));
      await page.keyboard.press("Enter");
      await dialog(page).waitFor({ state: "detached" });
      await table(page, "Webhooks").getByText(url).waitFor();
      assert.equal((await page.content()).includes(secret), false, "gone with the window");
      await page.context().close();
    });
  }

  await t.test("AC-INT-033 the log's loading view promises no pages, and a log that fails is asked for again", async () => {
    const page = await open(owner);
    const log = /\/webhooks\/[0-9a-f-]+\/deliveries/;
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(log, async (route) => {
      await held;
      await route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "x", requestId: "req-log-1" } }) });
    });
    await page.goto(address);
    const region = page.locator('[aria-busy="true"]').filter({ has: page.getByText("Loading deliveries") });
    await region.locator("table").waitFor();
    assert.equal(await region.getByText("Rows per page").count(), 0);
    const part = page.getByRole("region", { name: "Deliveries" });
    assert.equal(await part.getByText("Nothing sent yet").count(), 0, "never shown as empty while loading");
    await everyWidth(page, "log-loading");
    release();
    await page.getByText("req-log-1").waitFor();
    await everyWidth(page, "log-failed");
    await page.unroute(log);
    await part.getByRole("button", { name: "Try again" }).click();
    await part.getByText("Nothing sent yet").waitFor();
    await page.context().close();
  });

  await t.test("a test that fails says why, and the log shows each result", async () => {
    const page = await open(owner);
    await page.goto(address);
    const row = table(page, "Webhooks").getByRole("row").filter({ hasText: "keyboard-1440" });
    answer = 410;
    await row.getByRole("button", { name: /^Test / }).click();
    await page.getByText("The address did not accept it (HTTP 410).").waitFor();
    answer = 200;
    await row.getByRole("button", { name: /^Test / }).click();
    await page.getByText(/^Test delivered to hooks\.example\.test in /).waitFor();
    assert.equal(await page.getByText(/^The test to hooks/).count(), 0, "the old failure is gone");
    const log = table(page, "Deliveries");
    await log.getByText("Failed").waitFor();
    await log.getByText("Delivered").waitFor();
    await everyWidth(page, "log");
    await pick(page, page.getByRole("combobox", { name: "Result" }), "Failed");
    await log.getByText("Delivered").waitFor({ state: "detached" });
    await log.getByText("Failed").waitFor();
    assert.equal(await log.locator("tbody tr").count(), 1);
    await pick(page, page.getByRole("combobox", { name: "Result" }), "Waiting");
    await page.getByText("No deliveries with this result").waitFor();
    await page.context().close();
  });

  await t.test("AC-INT-032 a paused webhook says so and can be resumed; an edit made elsewhere is not overwritten", async () => {
    await admin.query("update webhook_subscriptions set status = 'PAUSED', paused_at = now(), failure_count = 50, version = version + 1 where url like '%keyboard-1440'");
    const page = await open(owner);
    await page.goto(address);
    await page.getByText("The webhook to hooks.example.test is paused").waitFor();
    await everyWidth(page, "paused");
    await page.getByRole("button", { name: "Resume" }).click();
    await page.getByText("Webhook to hooks.example.test resumed").waitFor();
    await page.getByText("The webhook to hooks.example.test is paused").waitFor({ state: "detached" });

    const row = table(page, "Webhooks").getByRole("row").filter({ hasText: "keyboard-1440" });
    const menu = row.getByRole("button", { name: /^Actions for / });
    await menu.click();
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    await dialog(page).getByRole("checkbox", { name: /Deal lost/ }).click();
    await admin.query("update webhook_subscriptions set version = version + 1 where url like '%keyboard-1440'");
    await dialog(page).getByRole("button", { name: "Save" }).click();
    await dialog(page).getByText(/Someone changed this webhook while you were editing/).waitFor();
    await dialog(page).getByRole("button", { name: "Cancel" }).click();
    assert.ok(await hasFocus(menu), "the focus returns to the menu");
    await page.reload();
    await menu.click();
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    await dialog(page).getByRole("checkbox", { name: /Deal lost/ }).click();
    await dialog(page).getByRole("button", { name: "Save" }).click();
    await row.getByText("Deal won, Deal lost").waitFor();

    // The list answers first and the log of the other webhook later: the row, and its window with it, is gone before all is read again.
    await pick(page, page.getByRole("combobox", { name: "Webhook" }), "hooks.example.test/keyboard-390");
    await menu.click();
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    let release;
    const held = new Promise((resolve) => (release = resolve));
    const log = /\/webhooks\/[0-9a-f-]+\/deliveries/;
    await page.route(log, (route) => held.then(() => route.continue().catch(() => {})));
    await page.getByRole("button", { name: "Delete webhook" }).click();
    await page.getByRole("alertdialog").waitFor({ state: "detached" });
    release();
    await page.getByText("Webhook to hooks.example.test deleted").waitFor();
    await row.waitFor({ state: "detached" });
    await page.unroute(log);
    assert.equal((await admin.query("select count(*)::int as n from webhook_subscriptions")).rows[0].n, 1);
    await page.context().close();
  });

  await t.test("AC-INT-028 a Rep finds neither the page nor its link", async () => {
    const page = await open(rep);
    const asked = [];
    page.on("request", (request) => /\/webhooks/.test(request.url()) && request.url().includes("/api/") && asked.push(request.url()));
    await page.goto(address);
    await page.getByRole("heading", { level: 1 }).first().waitFor();
    await page.getByRole("link", { name: "Webhooks" }).waitFor({ state: "detached" });
    assert.equal(await page.getByRole("button", { name: "New webhook" }).count(), 0);
    assert.deepEqual(asked, []);
    await page.context().close();
  });

  assert.deepEqual(problems, []);
});
