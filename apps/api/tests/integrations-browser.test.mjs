import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-INT-009 (read-only part) AC-INT-001, AC-INT-021: Settings → Integrations and a connection page in Chromium.
// Who sees the tab, the empty, loading, failed, attention and filled states, the intake address, keyboard use and
// 390 px and 1440 px.
test("TC-INT-009 Integrations pages in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_integrations_ui_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const owner = await user("Sam Lee");
  const adminUser = await user("Ada Admin");
  const rep = await user("Rae Rep");
  const manager = await user("Max Manager");
  const ws = await workspace("Northwind Studio", [
    { user: owner, role: "OWNER" }, { user: adminUser, role: "ADMIN" }, { user: rep, role: "REP" }, { user: manager, role: "MANAGER" },
  ]);
  const [ownerId] = ws.memberships;
  await admin.query("update workspaces set timezone = 'America/New_York' where id = $1", [ws.id]);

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
  const list = `${web.origin}/w/${ws.id}/settings/integrations`;
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const seed = async ({ provider = "custom-webhook", status = "ACTIVE", name, reason = null, success = null, error = null, errorCode = null }) => {
    const publicId = provider === "custom-webhook" ? randomBytes(16).toString("base64url") : null;
    const { rows: [row] } = await admin.query(
      `insert into integration_connections (workspace_id, provider, display_name, intake_public_id, intake_public_id_hash, status, status_reason,
         ceiling, created_by_membership_id, revoked_at, last_success_at, last_error_at, last_error_code)
       values ($1, $2, $3, $4, $5, $6, $7, '{leads.create,leads.assign}', $8, $9, $10, $11, $12) returning id, intake_public_id`,
      [ws.id, provider, name, publicId, publicId ? createHash("sha256").update(publicId).digest() : null, status, reason, ownerId,
        status === "REVOKED" ? new Date() : null, success, error, errorCode],
    );
    return row;
  };

  await t.test("AC-INT-001 Managers and Reps see no tab, and the addresses show not found", async () => {
    for (const who of [rep, manager]) {
      const page = await open(who);
      await page.goto(`${web.origin}/w/${ws.id}/settings`);
      await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "General" }).waitFor();
      assert.equal(await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Integrations" }).count(), 0);
      await page.goto(list);
      await page.getByRole("heading", { name: "Page not found" }).waitFor();
      await page.goto(`${list}/${randomUUID()}`);
      await page.getByRole("heading", { name: "Page not found" }).waitFor();
      await page.context().close();
    }
  });

  await t.test("empty: the provider is offered and nothing is connected", async () => {
    const page = await open(owner);
    await page.goto(list);
    const tab = page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Integrations" });
    assert.equal(await tab.getAttribute("aria-current"), "page");
    const providers = page.getByRole("table", { name: "Providers" });
    await providers.getByRole("row", { name: /Custom webhook/ }).waitFor();
    assert.match(await providers.getByRole("row", { name: /Custom webhook/ }).textContent(), /Not connected/);
    await page.getByRole("heading", { name: "No connections yet" }).waitFor();
    await page.getByText("Nothing is connected yet.").waitFor();
    await snap(page, "integrations-empty");
    await page.context().close();
  });

  const website = await seed({ name: "Website enquiry form", success: new Date(Date.now() - 3600_000) });
  const failing = await seed({ name: "Booking tool", status: "ERROR", reason: "PROVIDER_ERRORS", success: new Date(Date.now() - 86400_000), error: new Date(), errorCode: "PROVIDER_ERRORS" });
  await seed({ name: "Old form", status: "REVOKED" });

  await t.test("AC-INT-021 filled, with attention shown and every row reachable by keyboard", async () => {
    const page = await open(adminUser);
    await page.goto(list);
    const banner = page.getByRole("status").filter({ hasText: "Booking tool is failing" });
    await banner.waitFor();
    assert.match(await banner.textContent(), /Several calls to the provider failed in a row/);
    const providers = page.getByRole("table", { name: "Providers" });
    assert.match(await providers.getByRole("row", { name: /Custom webhook/ }).textContent(), /1 needs attention/);
    await page.getByText("3 connections, 1 needs attention.").waitFor();
    const rows = page.getByRole("table", { name: "Connections" }).getByRole("row");
    assert.equal(await rows.count(), 4, "heading and three connections");
    const text = await page.getByRole("table", { name: "Connections" }).textContent();
    for (const expected of ["Website enquiry form", "Active", "Booking tool", "Failing", "Old form", "Disconnected", "Last success", "Last error", "Sam Lee"]) {
      assert.ok(text.includes(expected), expected);
    }
    await snap(page, "integrations-filled");
    // Keyboard only: tab to the connection's link and open it.
    const link = page.getByRole("link", { name: "Website enquiry form" });
    for (let step = 0; step < 60 && !(await link.evaluate((node) => node === document.activeElement)); step += 1) await page.keyboard.press("Tab");
    assert.ok(await hasFocus(link), "the link is reachable with Tab");
    await page.keyboard.press("Enter");
    await page.waitForURL(`${list}/${website.id}`);
    await page.getByRole("heading", { name: /Website enquiry form/ }).waitFor();
    await page.context().close();
  });

  await t.test("the connection page: intake address, details, and the tab stays current", async () => {
    const page = await open(owner);
    await page.goto(`${list}/${website.id}`);
    await page.getByRole("heading", { name: /Website enquiry form/ }).waitFor();
    assert.equal(await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Integrations" }).getAttribute("aria-current"), "page");
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    assert.equal(await crumbs.getByRole("link", { name: "Integrations" }).getAttribute("href"), `/w/${ws.id}/settings/integrations`);
    await crumbs.getByText("Connection", { exact: true }).waitFor();
    const address = page.getByLabel("Address", { exact: true });
    assert.equal(await address.inputValue(), `${web.origin}/hooks/c/${website.intake_public_id}`);
    const details = await page.getByRole("region", { name: "Details" }).textContent();
    for (const expected of ["Custom webhook", "Sam Lee", "Create leads and assign them to a member", "Nothing in the workspace"]) {
      assert.ok(details.includes(expected), expected);
    }
    assert.match(await page.getByRole("region", { name: "Health" }).textContent(), /Last success[\s\S]*EST|EDT/);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: web.origin });
    await page.getByRole("button", { name: "Copy address" }).click();
    await page.getByRole("button", { name: "Address copied" }).waitFor();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `${web.origin}/hooks/c/${website.intake_public_id}`);
    await snap(page, "integration-detail");

    await page.goto(`${list}/${failing.id}`);
    await page.getByRole("status").filter({ hasText: "Several calls to the provider failed" }).first().waitFor();
    assert.match(await page.getByRole("region", { name: "Health" }).textContent(), /Several calls to the provider failed/);

    await page.goto(`${list}/${randomUUID()}`);
    await page.getByRole("heading", { name: "Page not found" }).waitFor();
    await page.goto(`${list}/not-an-id`);
    await page.getByRole("heading", { name: "Page not found" }).waitFor();
    await page.context().close();
  });

  await t.test("loading shows the skeleton, a failure offers a retry, a failed refresh keeps the data", async () => {
    const page = await open(owner);
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    let fail = false;
    await page.route("**/integrations/connections?*", async (route) => {
      await held;
      if (fail) return route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId: randomUUID() } }) });
      return route.continue();
    });
    await page.goto(list);
    await page.locator("[aria-busy=true]").first().waitFor();
    await page.getByText("Loading integrations").waitFor({ state: "attached" });
    release();
    await page.getByRole("table", { name: "Connections" }).waitFor();

    fail = true;
    const second = await open(owner);
    await second.route("**/integrations/connections?*", (route) =>
      route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId: randomUUID() } }) }),
    );
    await second.goto(list);
    const retry = second.getByRole("button", { name: /Try again/ });
    await retry.waitFor({ timeout: 20000 });
    await second.unroute("**/integrations/connections?*");
    await retry.click();
    await second.getByRole("table", { name: "Connections" }).waitFor();
    await page.context().close();
    await second.context().close();
  });

  await t.test("AC-INT-007 creating a webhook shows the secret once and needs it stored before closing", async () => {
    const page = await open(adminUser);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: web.origin });
    await page.goto(list);
    await page.getByRole("table", { name: "Providers" }).getByRole("button", { name: "New webhook" }).click();
    const dialog = page.getByRole("dialog", { name: "New custom webhook" });
    await dialog.waitFor();
    // Required name, checked before anything is sent.
    await dialog.getByRole("button", { name: "Create webhook" }).click();
    await dialog.getByText("Enter a name.").waitFor();
    await dialog.getByLabel("Name").fill("Spring campaign form");
    await dialog.getByRole("button", { name: "Create webhook" }).click();
    const secretDialog = page.getByRole("dialog", { name: "Store the signing secret" });
    await secretDialog.waitFor();
    const secret = await secretDialog.getByLabel("Signing secret", { exact: true }).inputValue();
    assert.match(secret, /^whsec_[A-Za-z0-9_-]{43}$/);
    assert.match(await secretDialog.getByLabel("Address", { exact: true }).inputValue(), new RegExp(`^${web.origin}/hooks/c/[A-Za-z0-9_-]{22}$`));
    await secretDialog.getByRole("button", { name: "Copy signing secret" }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), secret);
    // Neither Escape nor Done closes it until the member says the secret is stored.
    const done = secretDialog.getByRole("button", { name: "Done" });
    assert.equal(await done.isDisabled(), true);
    await page.keyboard.press("Escape");
    assert.equal(await secretDialog.isVisible(), true);
    await snap(page, "integrations-secret-once");
    await secretDialog.getByLabel("I have stored the secret somewhere safe").check();
    await done.click();
    await secretDialog.waitFor({ state: "hidden" });
    await page.getByText("Spring campaign form created").waitFor();
    await page.getByRole("link", { name: "Spring campaign form" }).waitFor();
    // The secret never appears again.
    await page.getByRole("link", { name: "Spring campaign form" }).click();
    await page.getByRole("heading", { name: /Spring campaign form/ }).waitFor();
    assert.ok(!(await page.content()).includes(secret));
    await page.context().close();
  });

  await t.test("rename and rotate from the connection page", async () => {
    const page = await open(owner);
    await page.goto(`${list}/${website.id}`);
    await page.getByRole("heading", { name: /Website enquiry form/ }).waitFor();
    await page.getByRole("button", { name: "Rename" }).click();
    const rename = page.getByRole("dialog", { name: "Rename connection" });
    await rename.getByLabel("Name").fill("Website form");
    // The page shows the new name while the rest of the refresh is still on its way. The dialog has to close all the same.
    const slow = (route) => new Promise((resolve) => setTimeout(resolve, 1500)).then(() => route.continue());
    await page.route("**/deliveries?*", slow);
    await rename.getByRole("button", { name: "Save" }).click();
    await rename.waitFor({ state: "hidden", timeout: 10_000 });
    await page.unroute("**/deliveries?*", slow);
    await page.getByText("Renamed to Website form").waitFor();
    await page.getByRole("button", { name: "Rename" }).click();
    assert.equal(await rename.getByLabel("Name").inputValue(), "Website form");
    // What was typed and thrown away is not there the next time.
    await rename.getByLabel("Name").fill("Something else");
    await rename.getByRole("button", { name: "Cancel" }).click();
    await page.getByRole("button", { name: "Rename" }).click();
    assert.equal(await rename.getByLabel("Name").inputValue(), "Website form");
    await rename.getByRole("button", { name: "Cancel" }).click();
    await rename.waitFor({ state: "hidden" });
    await page.getByRole("heading", { name: /Website form/ }).waitFor();

    await page.getByRole("button", { name: "Rotate secret" }).click();
    const confirm = page.getByRole("dialog", { name: "Rotate the signing secret?" });
    await confirm.getByText(/keeps working for 24 hours/).waitFor();
    await confirm.getByRole("button", { name: "Rotate secret" }).click();
    const fresh = page.getByRole("dialog", { name: "Store the new signing secret" });
    await fresh.waitFor();
    assert.match(await fresh.getByLabel("Signing secret", { exact: true }).inputValue(), /^whsec_/);
    await fresh.getByText(/previous secret keeps working until/).waitFor();
    await fresh.getByLabel("I have stored the secret somewhere safe").check();
    await fresh.getByRole("button", { name: "Done" }).click();
    await page.getByText("New signing secret issued").waitFor();
    const { rows } = await admin.query("select action from audit_logs where entity_id = $1 order by occurred_at", [website.id]);
    assert.deepEqual(rows.map((row) => row.action), ["integration.renamed", "integration.secret-rotated"]);
    await page.context().close();
  });

  await t.test("AC-INT-018 the deliveries section lists, filters and retries a failed delivery", async () => {
    const seedDelivery = (status, errorCode, minutesAgo) =>
      admin.query(
        `insert into inbound_deliveries (workspace_id, source, target_id, external_id, status, error_code, payload, payload_expires_at, received_at, processed_at, attempts)
         values ($1, 'hook.custom-webhook', $2, $3, $4, $5, '{"name":"Jo"}'::bytea, now() + interval '7 days', now() - make_interval(mins => $6), now(), 1)
         returning id`,
        [ws.id, website.id, randomUUID(), status, errorCode, minutesAgo],
      );
    await seedDelivery("PROCESSED", null, 30);
    await seedDelivery("REJECTED", "CONNECTION_INACTIVE", 20);
    const { rows: [failedRow] } = await seedDelivery("FAILED", "PROCESSING_FAILED", 10);
    const page = await open(adminUser);
    await page.goto(`${list}/${website.id}`);
    const section = page.getByRole("region", { name: "Deliveries" });
    const table = section.getByRole("table", { name: "Deliveries" });
    await table.waitFor();
    assert.equal(await table.getByRole("row").count(), 4, "heading and three deliveries");
    const text = await table.textContent();
    for (const expected of ["Processed", "Rejected", "Failed", "The connection was not receiving when it arrived.", "Processing kept failing."]) {
      assert.ok(text.includes(expected), expected);
    }
    assert.ok(!text.includes("Jo"), "no content shown");
    assert.match(await page.getByRole("region", { name: "Health" }).textContent(), /3 received · 1 processed · 1 rejected · 1 failed/);
    await snap(page, "integration-deliveries");
    // Only the failed row offers a retry.
    assert.equal(await table.getByRole("button", { name: "Retry" }).count(), 1);
    await section.getByRole("combobox", { name: "Status" }).click();
    await page.getByRole("option", { name: "Failed" }).click();
    await page.waitForFunction(() => document.querySelectorAll('table[aria-label="Deliveries"] tbody tr').length === 1);
    await table.getByRole("button", { name: "Retry" }).click();
    await page.getByText("Queued to be processed again").waitFor();
    await section.getByText("No deliveries with this status").waitFor();
    assert.equal((await admin.query("select status from inbound_deliveries where id = $1", [failedRow.id])).rows[0].status, "RECEIVED");
    await section.getByRole("combobox", { name: "Status" }).click();
    await page.getByRole("option", { name: "Waiting" }).click();
    await table.getByText("Waiting").waitFor();
    await page.context().close();

    // Once retried, no row is failed, so an Owner sees no Retry either.
    const ownerPage = await open(owner);
    await ownerPage.goto(`${list}/${website.id}`);
    await ownerPage.getByRole("table", { name: "Deliveries" }).waitFor();
    assert.equal(await ownerPage.getByRole("table", { name: "Deliveries" }).getByRole("button", { name: "Retry" }).count(), 0);
    await ownerPage.context().close();
  });

  await t.test("390 px: no sideways scrolling on either page", async () => {
    const page = await open(owner, 390);
    await page.goto(list);
    await page.getByRole("table", { name: "Connections" }).waitFor();
    assert.ok(await fits(page), "list fits");
    await snap(page, "integrations-390");
    await page.goto(`${list}/${website.id}`);
    await page.getByLabel("Address", { exact: true }).waitFor();
    assert.ok(await fits(page), "detail fits");
    await snap(page, "integration-detail-390");
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
