import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { hashPassword } from "../dist/auth/password.js";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";
import { drawLate, hasFocus } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const PASSWORD = "correct horse battery staple";

// TC-TEN-006 Browser: Settings → Erase workspace, the cancel page and the switcher. UI side of AC-TEN-053–056.
test("TC-TEN-006 erase and cancel a workspace in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_erasure_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const hash = await hashPassword(PASSWORD);
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  await admin.query("update users set password_hash = $1 where id = any($2)", [hash, [owner.id, rep.id]]);
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const other = await workspace("Harbour Goods", [{ user: owner, role: "OWNER" }]);
  const status = async () => (await admin.query("select status from workspaces where id = $1", [ws.id])).rows[0].status;

  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(who, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const noSideScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  await t.test("AC-TEN-054 a Rep has no erase tab and the page refuses", async () => {
    const page = await open(rep);
    await page.goto(`${web.origin}/w/${ws.id}/settings`);
    const nav = page.getByRole("navigation", { name: "Settings" });
    await nav.getByRole("link", { name: "General" }).waitFor();
    assert.equal(await nav.getByRole("link", { name: "Erase workspace" }).count(), 0);
    await page.goto(`${web.origin}/w/${ws.id}/settings/erase`);
    await page.getByText("Only an Owner can erase this workspace.").waitFor();
    assert.equal(await page.getByRole("button", { name: "Erase workspace" }).count(), 0);
    await page.context().close();
  });

  await t.test("AC-TEN-053 the Owner confirms with password and exact name", async () => {
    const page = await open(owner);
    await drawLate(page);
    await page.goto(`${web.origin}/w/${ws.id}/settings`);
    await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Erase workspace" }).click();
    await page.getByRole("heading", { name: "Erase Northwind Studio" }).waitFor();
    // With the page's timers slowed down, the title comes one drawing step after the heading.
    await page.waitForFunction(() => document.title === "Erase workspace · Folio CRM");
    const submit = page.getByRole("button", { name: "Erase workspace" });
    assert.equal(await submit.isDisabled(), true, "off until the name matches");
    await page.getByLabel("Type the workspace name to confirm").fill("northwind studio");
    assert.equal(await submit.isDisabled(), true, "case counts");
    await page.getByLabel("Type the workspace name to confirm").fill("Northwind Studio");
    await snap(page, "erase-form-1440");
    // An empty password is caught before the request.
    await submit.click();
    await page.getByText("Enter your password.").waitFor();
    // A wrong password is refused by the server and changes nothing.
    await page.getByLabel("Your password", { exact: true }).fill("not my password");
    await submit.click();
    await page.getByText("Check your password and the workspace name.").waitFor();
    assert.ok(await hasFocus(page.getByLabel("Your password", { exact: true })), "the refused field has the focus");
    assert.equal(await status(), "ACTIVE");
    await page.getByLabel("Your password", { exact: true }).fill(PASSWORD);
    await submit.click();
    await page.waitForURL(`${web.origin}/workspaces/${ws.id}/erasure`);
    await page.getByRole("heading", { name: "Erasure requested" }).waitFor();
    await page.getByText(/Erasure starts on/).waitFor();
    assert.equal(await status(), "ERASURE_REQUESTED");
    await snap(page, "erasure-pending-1440");
    await page.context().close();
  });

  await t.test("AC-TEN-056 the Owner reaches the cancel page from the list and the switcher", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/workspaces`);
    // One workspace can still be opened, so the entry goes straight there.
    await page.waitForURL(`${web.origin}/w/${other.id}**`);
    await page.getByRole("button", { name: /Current workspace: Harbour Goods/ }).click();
    const pending = page.getByRole("menuitem", { name: /Northwind Studio/ });
    await pending.getByText("Erasure scheduled").waitFor();
    await pending.click();
    await page.waitForURL(`${web.origin}/workspaces/${ws.id}/erasure`);
    await page.getByRole("button", { name: "Cancel erasure" }).waitFor();
    await page.context().close();
  });

  await t.test("the cancel page fits a 320 px screen", async () => {
    const page = await open(owner, 320);
    await page.goto(`${web.origin}/workspaces/${ws.id}/erasure`);
    await page.getByRole("button", { name: "Cancel erasure" }).waitFor();
    assert.ok(await noSideScroll(page));
    await snap(page, "erasure-pending-320");
    await page.context().close();
  });

  await t.test("AC-TEN-055 cancelling returns the Owner to the workspace", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/workspaces/${ws.id}/erasure`);
    await page.getByRole("button", { name: "Cancel erasure" }).click();
    await page.waitForURL(`${web.origin}/w/${ws.id}**`);
    assert.equal(await status(), "ACTIVE");
    // The page now has nothing to cancel.
    await page.goto(`${web.origin}/workspaces/${ws.id}/erasure`);
    await page.getByRole("heading", { name: "Nothing to cancel" }).waitFor();
    await page.context().close();
  });

  await t.test("the erase form fits a 320 px screen", async () => {
    const page = await open(owner, 320);
    await page.goto(`${web.origin}/w/${ws.id}/settings/erase`);
    await page.getByRole("heading", { name: "Erase Northwind Studio" }).waitFor();
    assert.ok(await noSideScroll(page));
    await snap(page, "erase-form-320");
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
