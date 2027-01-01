import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { WorkerRuntime } from "../dist/platform/public.js";
import { calendarOn } from "./calendar-stack.mjs";
import { fakeCalendar } from "./fake-calendar.mjs";
import { freePort } from "./free-port.mjs";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";

const shots = process.env.SCREENSHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

/** An answer as the API gives it when it, or what it needs, is down. */
export const unavailable = () => ({
  status: 503,
  contentType: "application/json",
  body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId: randomUUID() } }),
});

/** Goes on with Tab until the element has the focus: whoever has no mouse can get there. */
export async function tabTo(page, locator, { back = false, limit = 90 } = {}) {
  for (let step = 0; step < limit; step += 1) {
    if (await locator.evaluate((node) => node === document.activeElement)) return;
    await page.keyboard.press(back ? "Shift+Tab" : "Tab");
  }
  assert.fail(`The keyboard does not reach ${locator}`);
}

/** Holds the answers to an address back until `release` is called. */
export async function held(page, address) {
  let release;
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(address, async (route) => {
    await wait;
    await route.fallback().catch(() => {});
  });
  return async () => {
    release();
    await page.unroute(address);
  };
}

/** What the browser tests of Calendar share: the stack with a fake calendar provider, its jobs, the web app and Chromium. */
export async function startScreens(t, database, { mail = false } = {}) {
  Object.assign(process.env, { SECRET_KEYS: `1:${randomBytes(32).toString("base64")}`, SECRET_KEY_CURRENT: "1", WORKER_HEALTH_PORT: "0" });
  const fake = fakeCalendar();
  const stack = await startStack(t, database, { mail });
  const app = await createApp(fake.TestRoot);
  await app.listen(await freePort(), "127.0.0.1");
  stack.cleanup.push(() => app.close());
  const base = await app.getUrl();
  const web = await startWeb(new URL(base).port);
  stack.cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  // The worker's own process knows no fake provider, so its work is done here.
  await app.get(WorkerRuntime).start({ relayIntervalMs: 50, retryBaseMs: 50 });
  const call = await client(base);
  const calendar = await calendarOn({ stack, app, base, http: (method, template, options) => call(method, template, { ...options, headers: { Origin: web.origin, ...options?.headers } }) });

  const browser = await chromium.launch();
  stack.cleanup.push(() => browser.close());
  const errors = [];
  /** What the fake provider's consent page does: sends back with this code, or with a refusal when there is none. */
  const consent = { code: null };
  /** A page of `who`, or of a visitor without an account. */
  const open = async (who, { width = 1440, height = width < 768 ? 844 : 900, zone = "UTC" } = {}) => {
    const context = await browser.newContext({ viewport: { width, height }, locale: "en-GB", timezoneId: zone, reducedMotion: "reduce" });
    if (who) await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    await context.route("https://auth.calendar.test/**", (route) => {
      const state = new URL(route.request().url()).searchParams.get("state");
      const back = new URL(`${web.origin}/api/v1/oauth/fake-calendar/callback`);
      back.search = new URLSearchParams(consent.code ? { state, code: consent.code } : { state, error: "access_denied" }).toString();
      return route.fulfill({ status: 302, headers: { Location: back.toString() } });
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`${page.url()}: ${error}`));
    return page;
  };
  /** No sideways scrolling on a phone and on a desktop, and a picture of each when asked for. */
  const looksRight = async (page, name) => {
    const before = page.viewportSize();
    for (const [width, height] of [[390, 844], [1440, 900]]) {
      await page.setViewportSize({ width, height });
      const wide = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      assert.ok((await wide()) <= 0, `${name} is ${await wide()} px too wide at ${width} px`);
      // A dialog covers the window, not the page.
      if (shots) await page.screenshot({ path: `${shots}/${name}-${width}.png`, fullPage: (await page.locator("[role=dialog], [role=alertdialog]").count()) === 0 });
    }
    await page.setViewportSize(before);
  };
  return { ...calendar, ...fake, web, open, looksRight, errors, consent };
}
