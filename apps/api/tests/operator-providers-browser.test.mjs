import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { Gmail } from "../dist/communication/adapters/email/gmail.js";
import { fakeHttp } from "./mailbox-contract.mjs";
import { startConsole } from "./operator-stack.mjs";
import { hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [390, 768, 1024, 1440];
const REASON = "Agreed with the security team";

// TC-OPS-019, the provider pages in Chromium. What the server does is tested in operator-providers.
test("TC-OPS-019 integration providers in the platform admin", async (t) => {
  const settings = { GOOGLE_CLIENT_ID: "folio.apps.googleusercontent.test", GOOGLE_CLIENT_SECRET: "GOCSPX-server-SRV1" };
  Object.assign(process.env, settings);
  delete process.env.GMAIL_PUSH_AUDIENCE;
  t.after(() => {
    for (const name of Object.keys(settings)) delete process.env[name];
  });
  const { app, admin, adminOrigin, operator, user, workspace, entries, cleanup } = await startConsole(t, "folio_operator_providers_ui_test", { web: true });
  const accepted = new Set([settings.GOOGLE_CLIENT_SECRET]);
  app.get(Gmail).http = fakeHttp(({ body }) =>
    accepted.has(new URLSearchParams(body).get("client_secret")) ? { status: 400, json: { error: "invalid_grant" } } : { status: 401, json: { error: "invalid_client" } },
  );
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  async function open(who) {
    const context = await chrome.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: adminOrigin });
    await context.addCookies([...who.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    return page;
  }
  const go = (page, path) => page.goto(adminOrigin + path);
  const row = (page, name) => page.locator("tbody tr").filter({ hasText: name });
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const dialogOf = (page) => page.getByRole("dialog");
  const panel = (page, name) => page.getByRole("region", { name, exact: true });
  /** At every width: nothing sticks out sideways. */
  async function everyWidth(page, name) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page.locator("main"));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (shots) await page.screenshot({ path: join(shots, `${name}-${width}.png`), fullPage: true });
      assert.ok(over <= 0, `${name} is ${over}px too wide at ${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  }
  const manager = await operator("Operations Admin", "Mona Manager");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  const biller = await operator("Billing Admin", "Bea Billing");
  const olga = await user("Olga Owner");
  const businesses = {};
  for (const [name, status, code] of [["Northwind Studio", "ACTIVE", null], ["Harbor Legal", "ERROR", "SYNC_FAILED"], ["Cedar Dental", "NEEDS_REAUTH", "GRANT_REFUSED"]]) {
    const { id } = await workspace(name, [{ user: olga, role: "OWNER" }]);
    businesses[name] = id;
    await admin.query(
      `insert into integration_connections (workspace_id, provider, display_name, scope, status, external_account_id, ceiling, created_by_membership_id, last_success_at, last_error_at, last_error_code)
        select $1, 'gmail', 'Mailbox', 'WORKSPACE', $2, $3, '{}', id, now() - interval '5 minutes', case when $4::text is null then null else now() - interval '1 minute' end, $4 from workspace_memberships where workspace_id = $1`,
      [id, status, `acct-${randomUUID()}`, code],
    );
  }
  await admin.query(`insert into inbound_deliveries (workspace_id, source, external_id, payload, payload_expires_at, status, error_code, processed_at)
    values ($1, 'hook.gmail', 'n-1', 'x', now() + interval '1 day', 'PROCESSED', null, now()), ($1, 'hook.gmail', 'n-2', 'x', now() + interval '1 day', 'FAILED', 'PROCESSING_FAILED', now())`, [businesses["Northwind Studio"]]);

  await t.test("a viewer reads every part and changes nothing", async () => {
    const page = await open(viewer);
    await go(page, "/overview");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Integration Providers" }).click();
    await page.waitForURL(/\/providers$/);
    await row(page, "Gmail").waitFor();
    assert.match(await row(page, "Gmail").textContent(), /Gmail.*Mailbox.*Ready.*1 active, 1 failing, 1 needs sign-in.*2 received, 1 failed.*3/s);
    assert.match(await row(page, "Microsoft 365").textContent(), /Not set up.*None yet/s);
    assert.match(await row(page, "Email delivery").textContent(), /Not measured/);
    await everyWidth(page, "providers");
    await row(page, "Gmail").getByRole("link").click();
    await page.waitForURL(/\/providers\/gmail$/);
    const credentials = panel(page, "Credentials");
    await credentials.getByText("Set, ends in SRV1").waitFor();
    assert.match(await credentials.textContent(), /folio\.apps\.googleusercontent\.test.*On the server.*Never tested here/s);
    for (const name of ["Test", "Switch off", "Configure", "Replace secret"]) assert.equal(await button(page, name).count(), 0, name);
    await button(page, "Copy the callback address").click();
    await page.getByText("Callback address copied").waitFor();
    assert.match(await page.evaluate(() => navigator.clipboard.readText()), /\/api\/v1\/oauth\/gmail\/callback$/);
    await everyWidth(page, "provider");

    await page.getByRole("link", { name: "Webhooks", exact: true }).click();
    await page.waitForURL(/\/gmail\/webhooks$/);
    await page.getByText("PROCESSING_FAILED").waitFor();
    assert.match(await panel(page, "Webhook address").textContent(), /\/hooks\/p\/gmail/);
    await everyWidth(page, "provider-webhooks");
    await page.getByRole("link", { name: "Customer connections" }).click();
    await row(page, "Harbor Legal").waitFor();
    assert.match(await row(page, "Harbor Legal").textContent(), /Failing.*SYNC_FAILED/s);
    await everyWidth(page, "provider-connections");
    await page.getByRole("searchbox").fill("cedar");
    await row(page, "Harbor Legal").waitFor({ state: "detached" });
    await row(page, "Cedar Dental").waitFor();
    await page.getByRole("link", { name: "Operational logs" }).click();
    await page.getByText("GRANT_REFUSED").waitFor();
    await everyWidth(page, "provider-logs");
    for (const path of ["/providers/nobody", "/providers/No-Such", "/providers/gmail/elsewhere"]) {
      await go(page, path);
      await page.getByRole("heading", { name: /not found/i }).waitFor();
    }
    await go(page, "/providers/email/connections");
    await page.getByRole("heading", { name: "Not used by this provider" }).waitFor();
    await go(page, "/providers/email");
    await page.getByText(/known only to the background workers/).waitFor();
    await page.context().close();
  });

  await t.test("a role without the permission sees neither the page nor the link", async () => {
    const page = await open(biller);
    await go(page, "/providers");
    await page.getByText("integrations.view").waitFor();
    assert.equal(await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Integration Providers" }).count(), 0);
    await page.context().close();
  });

  await t.test("a refused secret keeps what was typed; an accepted one is shown by its end only", async () => {
    const page = await open(manager);
    await go(page, "/providers/gmail");
    await button(page, "Test").click();
    await page.getByText("Gmail accepted the credentials").waitFor();
    await panel(page, "Credentials").getByText(/^Passed/).waitFor();
    await button(page, "Replace secret").click();
    const dialog = dialogOf(page);
    const secret = dialog.getByLabel("New client secret", { exact: false }).first();
    await dialog.getByRole("button", { name: "Test and save" }).click();
    assert.ok(await hasFocus(secret), "the first wrong field has the focus");
    await dialog.getByText("Enter the secret.").waitFor();
    await dialog.getByText("Write at least 10 characters.").waitFor();
    if (shots) await page.screenshot({ path: join(shots, "provider-secret-dialog.png") });
    const next = "GOCSPX-replacement-in-the-browser-ZZ99";
    await secret.fill(next);
    assert.equal(await secret.getAttribute("type"), "password");
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: "Test and save" }).click();
    await dialog.getByText(/refused these credentials\. Nothing was changed/).waitFor();
    assert.equal(await secret.inputValue(), next);
    if (shots) await page.screenshot({ path: join(shots, "provider-secret-refused.png") });
    accepted.add(next);
    await dialog.getByRole("button", { name: "Test and save" }).click();
    await dialog.waitFor({ state: "hidden" });
    await panel(page, "Credentials").getByText("Set, ends in ZZ99").waitFor();
    assert.ok(!(await page.content()).includes("the-browser-ZZ99"));
    await button(page, "Configure").click();
    await dialogOf(page).getByText(/connections of 3 businesses must sign in again/).waitFor();
    if (shots) await page.screenshot({ path: join(shots, "provider-configure-dialog.png") });
    await page.keyboard.press("Escape");
    await dialogOf(page).waitFor({ state: "hidden" });
    await page.context().close();
  });

  await t.test("a failed test is shown and stays on the page", async () => {
    const page = await open(manager);
    await go(page, "/providers/gmail");
    app.get(Gmail).http.fail.push({ when: /token/, code: "TIMEOUT" });
    await button(page, "Test").click();
    await page.getByText("The last test failed.").waitFor();
    await page.getByRole("heading", { name: /Gmail.*Failing/ }).waitFor();
    await button(page, "Test").click();
    await page.getByText("The last test failed.").waitFor({ state: "hidden" });
    await page.context().close();
  });

  await t.test("switching off needs a reason, says what stops, and is undone the same way", async () => {
    const page = await open(manager);
    const other = await open(manager);
    for (const each of [page, other]) await go(each, "/providers/gmail");
    await button(other, "Switch off").click();
    await button(page, "Switch off").click();
    const dialog = dialogOf(page);
    await dialog.getByText(/3 businesses connected to it/).waitFor();
    await dialog.getByRole("button", { name: "Switch off" }).click();
    assert.ok(await hasFocus(dialog.getByLabel("Reason")));
    await dialog.getByLabel("Reason").fill(REASON);
    if (shots) await page.screenshot({ path: join(shots, "provider-switch-dialog.png") });
    await dialog.getByRole("button", { name: "Switch off" }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.getByText("Switched off for everyone.").waitFor();
    if (shots) await page.screenshot({ path: join(shots, "provider-off.png"), fullPage: true });
    // The other window still shows it as on.
    await dialogOf(other).getByLabel("Reason").fill(REASON);
    await dialogOf(other).getByRole("button", { name: "Switch off" }).click();
    await dialogOf(other).getByText(/changed meanwhile/).waitFor();
    await other.context().close();
    await button(page, "Switch on").click();
    await dialogOf(page).getByLabel("Reason").fill(REASON);
    await dialogOf(page).getByRole("button", { name: "Switch on" }).click();
    await page.getByText("Switched off for everyone.").waitFor({ state: "hidden" });
    assert.equal((await entries("action in ('provider.enable', 'provider.disable') and result = 'SUCCESS'")).length, 2);
    await page.getByRole("link", { name: "Operational logs" }).click();
    await page.getByText("Switched on").first().waitFor();
    await page.context().close();
  });

  await t.test("loading holds the layout; a failure can be tried again", async () => {
    const page = await open(viewer);
    let broken = true;
    await page.route("**/api/v1/operator/providers", async (route) => (broken ? route.fulfill({ status: 503, json: { error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId: randomUUID() } } }) : route.continue()));
    await go(page, "/providers");
    const again = button(page, "Try again");
    await again.waitFor({ timeout: 30_000 });
    broken = false;
    await again.click();
    await row(page, "Gmail").waitFor();
    await page.context().close();
  });

  assert.deepEqual(problems, []);
});
