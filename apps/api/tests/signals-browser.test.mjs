import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { Database, SignalHub, Signals } from "../dist/platform/public.js";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// TC-PLT-021 AC-PLT-053, AC-PLT-054 in Chromium, through the web proxy: one stream per page that stays open across
// navigation, frames delivered at once (not buffered), a signal makes the page refetch, and after the server drops the
// stream the browser reconnects with Last-Event-ID and refetches (resync).
test("TC-PLT-021 the signal stream in the browser", async (t) => {
  const { user, workspace, cleanup } = await startStack(t, "folio_signals_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const hub = app.get(SignalHub);
  const signals = app.get(Signals);
  const database = app.get(Database);
  const owner = await user("Olga Owner");
  const ws = await workspace("Live Lane", [{ user: owner, role: "OWNER" }]);
  const [ownerId] = ws.memberships;

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
  await context.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const listRequests = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === `/api/v1/workspaces/${ws.id}/exports` && request.method() === "GET") listRequests.push(Date.now());
  });
  const streamHeaders = [];
  page.on("request", (request) => {
    // allHeaders, not headers: the provisional set leaves out Last-Event-ID.
    if (new URL(request.url()).pathname.endsWith("/signals")) streamHeaders.push(request.allHeaders());
  });
  const waitFor = async (check, ms = 10000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await check()) return true;
      await sleep(50);
    }
    return false;
  };
  const publish = () => database.run({ workspaceId: ws.id }, async () => signals.publish(ws.id, [ownerId], { topic: "export" }));

  await t.test("AC-PLT-053: a signal reaches the page through the proxy at once and the page refetches", async () => {
    await page.goto(`${web.origin}/w/${ws.id}/dashboard`);
    assert.ok(await waitFor(() => hub.size === 1), "the page opens one stream");
    await page.goto(`${web.origin}/w/${ws.id}/exports`);
    await page.getByRole("heading", { level: 1 }).first().waitFor();
    assert.ok(await waitFor(async () => listRequests.length > 0));
    await sleep(500);
    assert.equal(hub.size, 1, "navigating keeps one stream");
    const before = listRequests.length;
    const sent = Date.now();
    await publish();
    assert.ok(await waitFor(() => listRequests.length > before, 3000), "the exports list is fetched again");
    assert.ok(listRequests.at(-1) - sent < 2000, `delivered in ${listRequests.at(-1) - sent} ms`);
  });

  await t.test("AC-PLT-054: after the server drops the stream the browser reconnects with Last-Event-ID and refetches", async () => {
    const before = listRequests.length;
    const opens = streamHeaders.length;
    hub.beforeApplicationShutdown();
    assert.equal(hub.size, 0);
    assert.ok(await waitFor(() => hub.size === 1, 15000), "the browser reconnects");
    assert.ok(streamHeaders.length > opens);
    assert.ok((await streamHeaders.at(-1))["last-event-id"], "with the last event ID");
    assert.ok(await waitFor(() => listRequests.length > before, 5000), "the resync refetches the list");
  });

  await t.test("closing the page closes its stream", async () => {
    await page.close();
    assert.ok(await waitFor(() => hub.size === 0, 5000));
  });

  assert.deepEqual(errors, []);
});
