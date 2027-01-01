import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { onOption } from "./controls.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const unavailable = (requestId) => ({
  status: 503,
  contentType: "application/json",
  body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId } }),
});

/**
 * The web app in Chromium for the application of `startTickets`, and the steps its screens are worked with. Everything a
 * person does goes through the keyboard; each step waits for the focus before a key is pressed.
 */
export async function ticketPages({ base, ws, cleanup }, name = "tickets") {
  const web = await startWeb(new URL(base).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];

  const open = async (t, who, width = 1440) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    t.after(() => context.close());
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  };
  const at = (path) => `${web.origin}/w/${ws.id}${path}`;
  const snap = async (page, picture, options = { fullPage: true }) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}-${picture}.png`), ...options });
  };
  /** Neither the page nor an open dialog is wider than what holds it. */
  const fits = async (page) => {
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "nothing is wider than the screen");
    assert.ok(await page.evaluate(() => [...document.querySelectorAll('[role="dialog"]')].every((node) => node.scrollWidth <= node.clientWidth)), "nothing is wider than its dialog");
  };
  /** Holds the answers for an address back until the returned function is called. */
  const hold = async (page, url, method = "GET") => {
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await page.route(url, async (route) => {
      if (route.request().method() === method) await held;
      await route.continue();
    });
    return release;
  };
  /** Fails every request of a method for an address until the returned function is called. */
  const fail = async (page, url, requestId, method = "GET") => {
    await page.route(url, (route) => (route.request().method() === method ? route.fulfill(unavailable(requestId)) : route.continue()));
    return () => page.unroute(url);
  };
  const until = async (read, wanted) => {
    const limit = Date.now() + 15_000;
    let last = await read();
    while (JSON.stringify(last) !== JSON.stringify(wanted) && Date.now() < limit) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      last = await read();
    }
    assert.deepEqual(last, wanted);
  };
  const tabTo = async (page, locator, limit = 80) => {
    for (let i = 0; i < limit; i += 1) {
      await page.keyboard.press("Tab");
      if (await locator.evaluate((node) => node === document.activeElement)) return;
    }
    assert.fail("never reached by Tab");
  };
  const press = async (page, locator, key = "Enter") => {
    await locator.focus();
    assert.ok(await hasFocus(locator));
    await page.keyboard.press(key);
  };
  /** Replaces what a field holds. */
  const type = async (page, field, text) => {
    await field.focus();
    assert.ok(await hasFocus(field));
    await page.keyboard.press("Control+A");
    await page.keyboard.type(text);
  };
  /** Chooses in a select by keyboard alone. */
  const pick = async (page, trigger, option) => {
    await press(page, trigger);
    await onOption(page);
    await page.keyboard.press("Home");
    const texts = await page.getByRole("listbox").getByRole("option").allTextContents();
    const index = texts.indexOf(option);
    assert.ok(index >= 0, `${option} is one of ${texts}`);
    await onOption(page, texts[0]);
    for (let i = 1; i <= index; i += 1) {
      await page.keyboard.press("ArrowDown");
      await onOption(page, texts[i]);
    }
    await page.keyboard.press("Enter");
    await page.getByRole("listbox").waitFor({ state: "detached" });
    // The list gives the focus back a moment after it is gone; a key pressed before that would be lost.
    assert.ok(await hasFocus(trigger), "the focus is back at the field");
  };
  /** Chooses in a field with a search by keyboard alone. */
  const search = async (page, scope, label, text) => {
    const button = scope.getByRole("button", { name: label, exact: true });
    await press(page, button);
    const box = page.getByRole("combobox", { name: `${label}: search` });
    assert.ok(await hasFocus(box));
    await page.keyboard.type(text.source.slice(1));
    const wanted = page.getByRole("option", { name: text });
    await wanted.waitFor();
    // Other options may hold the same word; the arrow keys go to the one meant.
    await until(async () => {
      const marked = await box.getAttribute("aria-activedescendant");
      if (marked && marked === (await wanted.getAttribute("id"))) return true;
      await page.keyboard.press("ArrowDown");
      return false;
    }, true);
    await page.keyboard.press("Enter");
    await box.waitFor({ state: "detached" });
    assert.ok(await hasFocus(button), "the focus comes back to the field");
  };
  const select = (scope, label) => scope.getByRole("combobox", { name: label, exact: true });
  const toast = (page, text) => page.getByRole("status").filter({ hasText: text }).waitFor();
  /** The queue as shown at this width: a table, or a list on a phone. */
  const queue = (page) => page.locator('section[aria-label="Tickets"], ul[aria-label="Tickets"]').filter({ visible: true });
  const subjects = (page) => queue(page).locator("a.record-link").allTextContents();

  return { web, errors, open, at, snap, fits, hold, fail, until, tabTo, press, type, pick, search, select, toast, queue, subjects };
}
