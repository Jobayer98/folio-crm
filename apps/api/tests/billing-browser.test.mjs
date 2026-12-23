import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startBilling } from "./billing-stack.mjs";
import { startWeb } from "./web-server.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-BIL-003 in Chromium (AC-BIL-007, AC-BIL-010): a refusal of the plan is explained where it happens.
test("TC-BIL-003 plan refusals in Chromium", async (t) => {
  const { app, user, workspace, choose, lock, pay, cleanup } = await startBilling(t, "folio_billing_ui_test");
  const owner = await user("Olga Owner");
  const ws = await workspace("Paused Co", [{ user: owner, role: "OWNER" }]);
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  // Commands check the browser's Origin against the configured web origin.
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
  await context.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const dialog = page.getByRole("dialog");
  const snap = async (name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const newKey = async (name) => {
    await page.goto(`${web.origin}/w/${ws.id}/settings/api-keys`);
    await page.getByRole("button", { name: "New key" }).click();
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("button", { name: "Create key" }).click();
  };

  await t.test("AC-BIL-010 a locked workspace opens, and a change says why it is refused", async () => {
    await lock(ws.id);
    await newKey("Late key");
    await dialog.getByText(/read-only until its subscription is paid/).waitFor();
    assert.equal(await dialog.getByLabel("Name").inputValue(), "Late key", "what was typed is kept");
    await snap("billing-locked-1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await snap("billing-locked-390");
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    await page.setViewportSize({ width: 1440, height: 900 });
  });

  await t.test("after payment the same button works, until the plan has no room", async () => {
    await pay(ws.id);
    await choose(ws.id, "starter");
    for (const name of ["First", "Second"]) {
      await newKey(name);
      await dialog.getByRole("heading", { name: "Store this key now" }).waitFor();
    }
    await newKey("Third");
    await dialog.getByText(/Your plan has no room for more of these/).waitFor();
    await snap("billing-plan-limit-1440");
  });

  await t.test("AC-BIL-007 an invitation past the last seat is explained", async () => {
    await choose(ws.id, "starter", 1);
    await page.goto(`${web.origin}/w/${ws.id}/settings/members`);
    await page.getByRole("button", { name: "Invite member" }).click();
    await dialog.getByLabel("Email").fill("one.more@example.test");
    await dialog.getByRole("button", { name: "Send invitation" }).click();
    await page.getByText(/Every seat of your plan is taken/).waitFor();
    await snap("billing-seats-1440");
  });

  await t.test("the audit log names what happened to the subscription", async () => {
    await page.goto(`${web.origin}/w/${ws.id}/settings/audit`);
    await page.getByText("Changed the plan").first().waitFor();
    await snap("billing-audit-1440");
  });
  assert.deepEqual(errors, []);
});
