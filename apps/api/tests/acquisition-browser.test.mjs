import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { pick } from "./controls.mjs";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const unavailable = () => ({
  status: 503,
  contentType: "application/json",
  body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId: randomUUID() } }),
});

// TC-ACQ-006 (sources and mapping part) AC-ACQ-015: the Lead capture section, the settings, mapping and test dialogs,
// their states, 390 px and 1440 px, and the keyboard.
test("TC-ACQ-006 Lead capture section and dialogs in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_acquisition_ui_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [ownerId] = ws.memberships;

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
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
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const seed = async (name, status = "ACTIVE") => {
    const publicId = randomBytes(16).toString("base64url");
    const { rows: [row] } = await admin.query(
      `insert into integration_connections (workspace_id, provider, display_name, intake_public_id, intake_public_id_hash, status, ceiling, created_by_membership_id)
       values ($1, 'custom-webhook', $2, $3, $4, $5, '{leads.create,leads.assign}', $6) returning id`,
      [ws.id, name, publicId, createHash("sha256").update(publicId).digest(), status, ownerId],
    );
    return row.id;
  };
  const website = await seed("Website form");
  const detail = (id) => `${web.origin}/w/${ws.id}/settings/integrations/${id}`;
  const section = (page) => page.getByRole("region", { name: "Lead capture" });
  const toast = (page, text) => page.getByRole("status").filter({ hasText: text }).first().waitFor();

  await t.test("empty: not set up, with the one action", async () => {
    const page = await open(owner);
    await page.goto(detail(website));
    await section(page).getByText("Lead capture is not set up.").waitFor();
    await section(page).getByRole("button", { name: "Set up lead capture" }).waitFor();
    await snap(page, "capture-empty");
    await page.context().close();
  });

  await t.test("setting up: required fields are marked and checked, then the source is created", async () => {
    const page = await open(owner);
    await page.goto(detail(website));
    await section(page).getByRole("button", { name: "Set up lead capture" }).click();
    const dialog = page.getByRole("dialog", { name: "Set up lead capture" });
    assert.match(await dialog.locator("label[for=capture-name]").getAttribute("class"), /label-required/);
    assert.match(await dialog.locator("label[for=capture-lead-source]").getAttribute("class"), /label-required/);
    await dialog.getByRole("button", { name: "Set up" }).click();
    await dialog.getByText("Choose where these leads come from.").waitFor();
    assert.equal(await dialog.getByLabel("Name").getAttribute("aria-invalid"), "true");
    await dialog.getByLabel("Name").fill("Website enquiries");
    await pick(page, dialog.getByRole("combobox", { name: "Lead source" }), "Website");
    await pick(page, dialog.getByRole("combobox", { name: "New leads go to" }), "Rae Rep");
    await dialog.getByRole("button", { name: "Set up" }).click();
    await toast(page, "Website enquiries set up");
    await dialog.waitFor({ state: "detached" });
    const area = section(page);
    await area.getByText("Not active").waitFor();
    await area.getByText("No fields are mapped yet.").waitFor();
    assert.equal(await area.getByRole("button", { name: "Activate" }).isDisabled(), true, "activation waits for a complete mapping");
    await area.getByText("Map a last name and an email or phone before activating.").waitFor();
    await area.getByText("Rae Rep").waitFor();
    await snap(page, "capture-draft");
    await page.context().close();
  });

  await t.test("mapping: required rows checked, tested without saving, saved as version 1", async () => {
    const page = await open(owner);
    await page.goto(detail(website));
    await section(page).getByRole("button", { name: "Edit mapping" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit mapping" });
    await dialog.getByRole("button", { name: "Save mapping" }).click();
    await dialog.getByText("Enter the incoming field that holds the name.").waitFor();
    await dialog.getByText("Enter the incoming field for the email, the phone or both.").waitFor();
    assert.match(await dialog.locator("legend", { hasText: "Email or phone" }).getAttribute("class"), /label-required/);
    // A path the grammar refuses is named on its row.
    await dialog.getByLabel("First and last name", { exact: true }).fill("name with spaces");
    await dialog.getByLabel("Email", { exact: true }).fill("contact.email");
    await dialog.getByRole("button", { name: "Save mapping" }).click();
    await dialog.getByText(/Use up to 10 parts/).waitFor();
    await dialog.getByLabel("First and last name", { exact: true }).fill("name");
    await dialog.getByLabel("UTM campaign").fill("utm_campaign");
    await snap(page, "capture-mapping-dialog");

    await dialog.getByRole("button", { name: "Test first" }).click();
    const testing = page.getByRole("dialog", { name: "Test the mapping" });
    await testing.getByRole("button", { name: "Run test" }).click();
    await testing.getByText("Paste an example request body.").waitFor();
    await testing.getByLabel("Example body (JSON)").fill("[1, 2]");
    await testing.getByRole("button", { name: "Run test" }).click();
    await testing.getByText(/Paste a JSON object/).waitFor();
    await testing.getByLabel("Example body (JSON)").fill('{"name": " Jo  Price ", "contact": {"email": "Jo@Example.com"}, "utm_campaign": "spring"}');
    await testing.getByRole("button", { name: "Run test" }).click();
    await testing.getByRole("heading", { name: "A lead would be created" }).waitFor();
    const result = testing.getByRole("region", { name: "A lead would be created" });
    for (const text of ["Jo", "Price", "jo@example.com", "spring", "Rae Rep"]) await result.getByText(text, { exact: true }).waitFor();
    await snap(page, "capture-test-ok");
    await testing.getByLabel("Example body (JSON)").fill('{"name": {"first": "Jo"}, "contact": {"email": "not-an-email"}}');
    await testing.getByRole("button", { name: "Run test" }).click();
    await testing.getByRole("heading", { name: "No lead would be created" }).waitFor();
    await testing.getByText("The email address is not valid.", { exact: false }).waitFor();
    await testing.getByText("The incoming field holds a list or an object, not a value.", { exact: false }).waitFor();
    assert.equal(Number((await admin.query("select count(*) from capture_field_mappings")).rows[0].count), 0, "testing saved nothing");
    assert.equal(Number((await admin.query("select count(*) from leads")).rows[0].count), 0, "and created no lead");

    await testing.getByRole("button", { name: "Back to the mapping" }).click();
    const back = page.getByRole("dialog", { name: "Edit mapping" });
    assert.equal(await back.getByLabel("First and last name", { exact: true }).inputValue(), "name", "the entries are kept");
    await back.getByRole("button", { name: "Save mapping" }).click();
    await toast(page, "Mapping saved as version 1");
    const table = section(page).getByRole("table", { name: /The mapping/ });
    await table.getByRole("row", { name: /contact\.email Email Trim, lowercase/ }).waitFor();
    await table.getByRole("row", { name: /name First and last name .*the last word is the last name/ }).waitFor();
    await table.getByRole("row", { name: /utm_campaign UTM campaign .*kept with the submission/ }).waitFor();
    await section(page).getByText(/Mapping version 1, saved/).waitFor();
    await page.context().close();
  });

  await t.test("activate, pause and resume; the test dialog from the section", async () => {
    const page = await open(owner);
    await page.goto(detail(website));
    const area = section(page);
    await area.getByRole("button", { name: "Activate" }).click();
    await toast(page, "Lead capture is active");
    await area.getByText("Active", { exact: true }).waitFor();
    await area.getByRole("button", { name: "Pause" }).click();
    await toast(page, "Lead capture paused");
    await area.getByText("Paused", { exact: true }).waitFor();
    await area.getByRole("button", { name: "Resume" }).click();
    await area.getByText("Active", { exact: true }).waitFor();
    await area.getByRole("button", { name: "Test mapping" }).click();
    const testing = page.getByRole("dialog", { name: "Test the mapping" });
    await testing.getByText("Nothing is saved and no lead is created.").waitFor();
    await testing.getByLabel("Example body (JSON)").fill('{"name": "Ana Lima", "contact": {"email": "ana@example.com"}}');
    await testing.getByRole("button", { name: "Run test" }).click();
    await testing.getByRole("heading", { name: "A lead would be created" }).waitFor();
    await testing.getByRole("button", { name: "Close" }).first().click();
    await testing.waitFor({ state: "detached" });
    await snap(page, "capture-active");
    await page.context().close();
  });

  await t.test("a failed command shows its reason; settings change the owner", async () => {
    const page = await open(owner);
    await page.goto(detail(website));
    const area = section(page);
    await area.getByText("Active", { exact: true }).waitFor();
    await page.route("**/capture-sources/*/pause", (route) => route.fulfill(unavailable()));
    await area.getByRole("button", { name: "Pause" }).click();
    await area.getByText("The service is temporarily unavailable. Try again in a moment.").waitFor();
    await page.unroute("**/capture-sources/*/pause");

    await area.getByRole("button", { name: "Settings" }).click();
    const dialog = page.getByRole("dialog", { name: "Lead capture settings" });
    await pick(page, dialog.getByRole("combobox", { name: "New leads go to" }), "Nobody (unassigned)");
    await dialog.getByRole("button", { name: "Save" }).click();
    await toast(page, "Lead capture settings saved");
    await area.getByText("Nobody (unassigned)").waitFor();
    await page.context().close();
  });

  await t.test("keyboard only: reach Edit mapping, open it, close it with Escape", async () => {
    const page = await open(owner);
    await page.goto(detail(website));
    const button = section(page).getByRole("button", { name: "Edit mapping" });
    await button.waitFor();
    for (let step = 0; step < 60 && !(await button.evaluate((node) => node === document.activeElement)); step += 1) await page.keyboard.press("Tab");
    assert.ok(await button.evaluate((node) => node === document.activeElement), "reached by Tab");
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Edit mapping" });
    await dialog.waitFor();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.ok(await button.evaluate((node) => node === document.activeElement), "focus returns to the button");
    await page.context().close();
  });

  await t.test("loading shows a skeleton in the section; a failure offers a retry there", async () => {
    const page = await open(owner);
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await page.route("**/capture-sources?*", async (route) => {
      await held;
      return route.continue();
    });
    await page.goto(detail(website));
    await section(page).getByText("Loading lead capture").waitFor({ state: "attached" });
    assert.equal(await section(page).getAttribute("aria-busy"), "true");
    await page.getByRole("heading", { name: "Health" }).waitFor();
    release();
    await section(page).getByRole("table", { name: /The mapping/ }).waitFor();
    await page.context().close();

    const failing = await open(owner);
    await failing.route("**/capture-sources?*", (route) => route.fulfill(unavailable()));
    await failing.goto(detail(website));
    const retry = section(failing).getByRole("button", { name: /Try again/ });
    await retry.waitFor({ timeout: 20000 });
    await failing.getByRole("heading", { name: "Health" }).waitFor();
    await failing.unroute("**/capture-sources?*");
    await retry.click();
    await section(failing).getByRole("table", { name: /The mapping/ }).waitFor();
    await failing.context().close();
  });

  await t.test("390 px: the section and the mapping dialog fit", async () => {
    const page = await open(owner, 390);
    await page.goto(detail(website));
    await section(page).getByRole("table", { name: /The mapping/ }).waitFor();
    assert.ok(await fits(page), "the page fits");
    await snap(page, "capture-390");
    await section(page).getByRole("button", { name: "Edit mapping" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit mapping" });
    await dialog.waitFor();
    assert.ok(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth), "the dialog fits");
    await snap(page, "capture-mapping-390");
    await page.context().close();
  });

  await t.test("archiving asks first; the connection can then be set up again", async () => {
    const page = await open(owner);
    await page.goto(detail(website));
    const area = section(page);
    await area.getByRole("button", { name: "Archive" }).click();
    const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog", { name: /Archive Website enquiries/ }));
    await confirm.getByText(/stop creating leads/).waitFor();
    await confirm.getByRole("button", { name: "Archive" }).click();
    await toast(page, "Website enquiries archived");
    await area.getByText("Lead capture is not set up.").waitFor();
    await page.context().close();
  });

  await t.test("a connection that is not receiving offers no set up", async () => {
    const paused = await seed("Old form", "ERROR");
    const page = await open(owner);
    await page.goto(detail(paused));
    await section(page).getByText("Lead capture is not set up.").waitFor();
    assert.equal(await section(page).getByRole("button", { name: "Set up lead capture" }).count(), 0);
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
