import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// AC-INT-022 in Chromium: Settings → API keys. Who sees it, the empty, failed and filled states, creating a key with
// its secret shown once, revoking, keyboard use and 390 px and 1440 px.
test("AC-INT-022 API keys page in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_api_keys_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const ws = await workspace("Keys Co", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  // Commands check the browser's Origin against the configured web origin.
  process.env.WEB_ORIGIN = web.origin;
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
  const address = `${web.origin}/w/${ws.id}/settings/api-keys`;
  const api = `**/api/v1/workspaces/${ws.id}/api-keys**`;
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

  await t.test("a Rep sees no tab, and the address shows not found", async () => {
    const page = await open(rep);
    await page.goto(address);
    await page.getByRole("heading", { name: "Page not found" }).waitFor();
    assert.equal(await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "API keys" }).count(), 0);
    await page.context().close();
  });

  const page = await open(owner);
  const dialog = page.getByRole("dialog");
  let secret;

  await t.test("empty, then a create-only key by keyboard, its secret shown once", async () => {
    await page.goto(address);
    await page.getByRole("heading", { name: "No API keys" }).waitFor();
    await snap(page, "api-keys-empty-1440");
    await page.getByRole("button", { name: "New key" }).focus();
    await page.keyboard.press("Enter");
    await dialog.getByRole("heading", { name: "New API key" }).waitFor();
    // Nothing is sent without a name or without anything the key may do.
    await dialog.getByRole("checkbox", { name: "Create leads" }).click();
    await dialog.getByRole("button", { name: "Create key" }).click();
    await dialog.getByText("Enter a name.").waitFor();
    await dialog.getByText("Choose at least one thing the key may do.").waitFor();
    assert.equal(await dialog.getByRole("checkbox", { name: "Give leads to a member" }).isDisabled(), true);
    await snap(page, "api-keys-errors-1440");
    await dialog.getByRole("checkbox", { name: "Create leads" }).press("Space");
    await dialog.getByText("This key can only create.").waitFor();
    await dialog.getByLabel("Name").fill("Booking system");
    await snap(page, "api-keys-create-1440");
    await dialog.getByLabel("Name").press("Enter");
    await dialog.getByRole("heading", { name: "Store this key now" }).waitFor();
    secret = await dialog.getByLabel("API key", { exact: true }).inputValue();
    assert.match(secret, /^fk_[A-Za-z0-9]{8}_[A-Za-z0-9_-]{43}$/);
    await snap(page, "api-keys-secret-1440");
    // It cannot be closed by accident before the key is stored.
    await page.keyboard.press("Escape");
    assert.equal(await dialog.getByRole("heading", { name: "Store this key now" }).count(), 1);
    assert.equal(await dialog.getByRole("button", { name: "Done" }).isDisabled(), true);
    await dialog.getByRole("checkbox", { name: /I have stored the key/ }).click();
    await dialog.getByRole("button", { name: "Done" }).click();
    await page.getByText("Booking system created").waitFor();
    const row = page.getByRole("row", { name: /Booking system/ });
    await row.getByText("Leads: create", { exact: true }).waitFor();
    await row.getByText("Never").waitFor();
    assert.ok(!(await page.content()).includes(secret.slice(12)), "the secret is gone from the page");
  });

  await t.test("updating includes reading; the server's refusal stays in the dialog", async () => {
    await page.getByRole("button", { name: "New key" }).click();
    await dialog.getByLabel("Name").fill("Reporting tool");
    await dialog.getByRole("checkbox", { name: "Update contacts" }).click();
    const read = dialog.getByRole("checkbox", { name: "Read contacts" });
    assert.equal(await read.isChecked(), true);
    assert.equal(await read.isDisabled(), true);
    await dialog.getByText("Reading covers every record of that kind in the workspace.").waitFor();
    await page.route(api, (route) =>
      route.request().method() === "POST"
        ? route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "KEY_LIMIT", message: "A workspace can have 20 active keys. Revoke one you no longer use.", requestId: "req-limit" } }) })
        : route.continue(),
    );
    await dialog.getByRole("button", { name: "Create key" }).click();
    await dialog.getByText(/20 active keys/).waitFor();
    assert.equal(await dialog.getByLabel("Name").inputValue(), "Reporting tool");
    await page.unroute(api);
    await dialog.getByRole("button", { name: "Create key" }).click();
    await dialog.getByRole("heading", { name: "Store this key now" }).waitFor();
    await dialog.getByRole("checkbox", { name: /I have stored the key/ }).click();
    await dialog.getByRole("button", { name: "Done" }).click();
    const row = page.getByRole("row", { name: /Reporting tool/ });
    await row.getByText("Leads: create. Contacts: read, update").waitFor();
    await row.getByText("Yes", { exact: true }).waitFor();
  });

  await t.test("a key about to expire is announced; expired and revoked keys are marked", async () => {
    await admin.query("update api_keys set created_at = now() - interval '80 days', expires_at = now() + interval '5 days' where name = 'Reporting tool'");
    await admin.query(
      `insert into api_keys (workspace_id, name, prefix, secret_hash, ceiling, visibility, created_by_membership_id, created_at, expires_at)
       values ($1, 'Old importer', 'OldKey12', sha256('x'), '{companies.create}', 'NONE', $2, now() - interval '40 days', now() - interval '10 days')`,
      [ws.id, ws.memberships[0]],
    );
    await page.reload();
    await page.getByText(/^Reporting tool expires on/).waitFor();
    await page.getByRole("row", { name: /Reporting tool/ }).getByText("Expires soon").waitFor();
    const old = page.getByRole("row", { name: /Old importer/ });
    await old.getByText("Expired", { exact: true }).waitFor();
    assert.equal(await old.getByRole("button").count(), 0);

    await page.getByRole("button", { name: "Revoke Booking system" }).click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByText("stops working at once").waitFor();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    assert.equal((await admin.query("select 1 from api_keys where revoked_at is not null")).rowCount, 0);
    await page.getByRole("button", { name: "Revoke Booking system" }).click();
    await confirm.getByRole("button", { name: "Revoke key" }).click();
    await page.getByText("Booking system revoked").waitFor();
    await page.getByRole("row", { name: /Booking system/ }).getByText("Revoked", { exact: true }).waitFor();
    await snap(page, "api-keys-filled-1440");
    assert.ok(await fits(page));
  });

  await t.test("the audit log names both changes", async () => {
    await page.goto(`${web.origin}/w/${ws.id}/settings/audit`);
    await page.getByText("Revoked an API key").first().waitFor();
    await page.getByText("Created an API key").first().waitFor();
  });

  await t.test("a failed load offers a retry", async () => {
    await page.route(api, (route) => route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: "INVALID_INPUT", message: "Invalid input.", requestId: "req-keys" } }) }));
    await page.goto(address);
    await page.getByText("req-keys").waitFor();
    assert.equal(await page.getByRole("heading", { name: "No API keys" }).count(), 0);
    await page.unroute(api);
    await page.getByRole("button", { name: /try again|retry/i }).click();
    await page.getByRole("row", { name: /Reporting tool/ }).waitFor();
    await page.context().close();
  });

  await t.test("390 px: the list and the dialog fit", async () => {
    const small = await open(owner, 390);
    await small.goto(address);
    await small.getByRole("row", { name: /Reporting tool/ }).waitFor();
    assert.ok(await fits(small));
    await snap(small, "api-keys-filled-390");
    await small.getByRole("button", { name: "New key" }).click();
    await small.getByRole("dialog").getByLabel("Name").waitFor();
    assert.ok(await fits(small));
    await snap(small, "api-keys-create-390");
    await small.context().close();
  });

  assert.deepEqual(errors, []);
});
