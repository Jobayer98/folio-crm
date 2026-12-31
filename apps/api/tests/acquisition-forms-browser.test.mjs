import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { EventConsumer } from "../dist/platform/public.js";
import { client, startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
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

// TC-ACQ-011 (form part) AC-ACQ-016 to AC-ACQ-021: building a form, the page visitors see at 390 and 1440 px, by
// keyboard and by label, and the page inside another site.
test("TC-ACQ-011 web forms in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_forms_ui_test");
  process.env.SECRET_KEYS = `1:${randomBytes(32).toString("base64")}`;
  process.env.SECRET_KEY_CURRENT = "1";
  process.env.TRUSTED_PROXIES = "127.0.0.1";
  cleanup.push(() => delete process.env.TRUSTED_PROXIES);
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const base = await app.getUrl();
  const owner = await user("Amara Okafor");
  const rep = await user("Priya Nair");
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const call = await client(base);
  const made = await call("POST", "/api/v1/workspaces/{workspaceId}/custom-fields", {
    path: `/api/v1/workspaces/${ws.id}/custom-fields`,
    as: owner,
    body: { entity: "LEAD", required: false, key: "packaging", label: "Packaging type", type: "SELECT", options: [{ key: "BOXES", label: "Corrugated boxes" }, { key: "WRAP", label: "Pallet wrap" }] },
    headers: { "Idempotency-Key": randomUUID() },
  });
  assert.equal(made.status, 201);
  // The API call above carries the default test origin; the browser's origin applies from here on.
  const web = await startWeb(new URL(base).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;

  // Chromium keeps public sites from reaching this machine; the form's real address is a public one.
  const browser = await chromium.launch({ args: ["--disable-features=LocalNetworkAccessChecks"] });
  cleanup.push(() => browser.close());
  const errors = [];
  let visitors = 0;
  /** A signed-in member's page, or a visitor's without `who`; each visitor has an address of their own. */
  async function open(who, width = 1440) {
    visitors += 1;
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      locale: "en-GB",
      reducedMotion: "reduce",
      ...(who ? {} : { extraHTTPHeaders: { "X-Forwarded-For": `203.0.113.${visitors}` } }),
    });
    await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: web.origin });
    if (who) await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const consumer = app.get(EventConsumer);
  const drain = async () => {
    const { rows } = await admin.query(
      `select o.id, o.workspace_id from outbox_events o where o.type = 'platform.inbound-received'
         and not exists (select 1 from processed_events p where p.event_id = o.id and p.handler = 'platform.inbound-process')`,
    );
    for (const row of rows) await consumer.consume({ eventId: row.id, handler: "platform.inbound-process", workspaceId: row.workspace_id });
  };
  const settings = `${web.origin}/w/${ws.id}/settings`;
  const page = await open(owner);
  let link;

  await t.test("the Forms section: failure, retry, nothing yet, and a new form", async () => {
    await page.route("**/capture-forms?*", (route) => route.fulfill(unavailable()));
    await page.goto(`${settings}/integrations`);
    const section = page.getByRole("region", { name: "Forms" });
    await section.getByRole("alert").waitFor({ timeout: 20000 });
    // The rest of the page works meanwhile.
    await page.getByRole("region", { name: "Providers" }).getByText("Custom webhook").waitFor();
    await page.unroute("**/capture-forms?*");
    await section.getByRole("button", { name: "Try again" }).click();
    await section.getByRole("heading", { name: "No forms yet" }).waitFor();
    await section.getByRole("button", { name: "New form" }).click();
    const dialog = page.getByRole("dialog", { name: "New form" });
    await dialog.getByRole("button", { name: "Create form" }).click();
    await dialog.getByText("Choose where these leads come from.").waitFor();
    await dialog.getByLabel("Name").fill("Website quote request");
    await dialog.getByLabel("Lead source").click();
    await page.getByRole("option", { name: "Website" }).click();
    await dialog.getByRole("button", { name: "Create form" }).click();
    await page.waitForURL(/\/settings\/forms\/[0-9a-f-]{36}$/);
    await page.getByRole("heading", { name: /Website quote request/ }).waitFor();
    // Integrations stays the open section, and the breadcrumb leads back to it.
    await page.getByRole("navigation", { name: "Settings" }).locator('[aria-current="page"]', { hasText: "Integrations" }).waitFor();
    assert.match(await page.getByRole("navigation", { name: "Breadcrumb" }).textContent(), /Integrations\s*Web form/);
  });

  await t.test("building: add, order, require, hide, consent, sites, and what is wrong shown where it is", async () => {
    const preview = page.locator("[data-preview]");
    await page.getByLabel("Title visitors see").fill("Request a quote");
    await preview.getByText("Request a quote").waitFor();
    await page.getByRole("button", { name: "Add field" }).click();
    await page.getByRole("menuitem", { name: "Packaging type (your field)" }).click();
    await page.getByLabel("Label for Packaging type (your field)").fill("What do you need?");
    await page.getByRole("switch", { name: "Packaging type (your field): required" }).click();
    await preview.getByText("What do you need?").waitFor();
    await page.getByRole("button", { name: "Move Packaging type (your field) up" }).click();
    const rows = page.getByRole("list", { name: "Fields on the form" }).getByRole("listitem");
    assert.match(await rows.nth(4).textContent(), /Packaging type/);
    // The last name stays required, and so does the last way to reach the person.
    const last = page.getByRole("switch", { name: "Last name: required" });
    assert.equal(await last.getAttribute("aria-disabled"), "true");
    await last.click({ force: true });
    assert.equal(await last.getAttribute("aria-checked"), "true");
    await page.getByRole("button", { name: "Actions for Email" }).click();
    await page.getByRole("menuitem", { name: "Remove from the form" }).click();
    assert.equal(await page.getByRole("switch", { name: "Phone: required" }).getAttribute("aria-checked"), "true");
    await page.getByRole("button", { name: "Add field" }).click();
    await page.getByRole("menuitem", { name: "Email", exact: true }).click();
    await page.getByRole("switch", { name: "Phone: required" }).click();
    await preview.getByText("Enter an email address, a phone number or both.").waitFor();

    await page.getByRole("switch", { name: "Ask for consent" }).click();
    await page.getByLabel("Then send the visitor to").fill("https://elsewhere.example/thanks");
    await page.getByLabel("Sites that may show this form").fill("https://shop.example.com\nshop.example.net/page");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Enter the consent text.").waitFor();
    await page.getByText("shop.example.net/page: Use a site address such as https://www.example.com.").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), "form-consent");
    await snap(page, "forms-builder-errors-1440");
    await page.getByLabel("Sites that may show this form").fill("https://shop.example.com");
    await page.getByLabel("Text next to the box").fill("I agree that Lantern Bay Supply may contact me about this request.");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Use an address on one of the allowed sites.").waitFor();
    await page.getByLabel("Then send the visitor to").fill("");
    // An unsaved form is not switched on as something else than what is shown.
    assert.ok(await page.getByRole("button", { name: "Activate" }).isDisabled());
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Version 2 saved").waitFor();
    await page.getByRole("button", { name: "Activate" }).click();
    await page.getByText("The form is active. Its link works now.").waitFor();
    link = await page.getByLabel("Link", { exact: true }).inputValue();
    assert.ok(link.startsWith(`${web.origin}/f/`));
    assert.ok((await page.getByRole("textbox", { name: "Code for your website" }).inputValue()).includes(link));
    await page.getByRole("button", { name: "Copy link" }).click();
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), link);
    await page.waitForTimeout(4500);
    await snap(page, "forms-builder-1440");
    await page.getByRole("group", { name: "Preview width" }).getByRole("button", { name: "Phone" }).click();
    await snap(page, "forms-builder-phone-preview-1440");
    assert.ok(await fits(page));
  });

  await t.test("a save by someone else is not overwritten", async () => {
    const id = page.url().split("/").at(-1);
    const path = `/api/v1/workspaces/${ws.id}/capture-forms/${id}`;
    const headers = { Origin: web.origin };
    const now = (await call("GET", "/api/v1/workspaces/{workspaceId}/capture-forms/{sourceId}", { path, as: owner })).body.data;
    await page.getByLabel("Title visitors see").fill("Mine");
    const { title, fields, consent, redirectUrl, allowedOrigins } = now;
    const theirs = await call("POST", "/api/v1/workspaces/{workspaceId}/capture-forms/{sourceId}/versions", {
      path: `${path}/versions`,
      as: owner,
      headers,
      body: { expectedVersion: now.version, title, fields, consent, successMessage: "Thanks. We reply within a day.", redirectUrl, allowedOrigins },
    });
    assert.equal(theirs.status, 201, JSON.stringify(theirs.body));
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Someone saved version 3 while you were editing.").waitFor();
    assert.equal(await page.getByLabel("Title visitors see").inputValue(), "Mine");
    await page.getByRole("button", { name: "Load the latest version" }).click();
    assert.equal(await page.getByLabel("Title visitors see").inputValue(), "Request a quote");
    assert.equal(await page.getByLabel("Message", { exact: true }).inputValue(), "Thanks. We reply within a day.");
  });

  await t.test("the builder at 390 px, and for members without access", async () => {
    const small = await open(owner, 390);
    await small.goto(page.url());
    await small.getByLabel("Title visitors see").waitFor();
    assert.ok(await fits(small));
    await snap(small, "forms-builder-390");
    await small.goto(`${settings}/integrations`);
    await small.getByRole("link", { name: "Website quote request" }).waitFor();
    assert.ok(await fits(small));
    await snap(small, "forms-list-390");
    const other = await open(rep);
    await other.goto(page.url());
    await other.getByRole("heading", { name: "Page not found" }).waitFor();
    await page.goto(`${settings}/forms/${randomUUID()}`);
    await page.getByRole("heading", { name: "Page not found" }).waitFor();
  });

  await t.test("AC-ACQ-019 the page is served without cookies and frames only where it may", async () => {
    const answer = await fetch(link);
    assert.equal(answer.status, 200);
    assert.equal(answer.headers.get("set-cookie"), null);
    assert.match(answer.headers.get("content-security-policy"), /frame-ancestors https:\/\/shop\.example\.com$/);
    const none = await fetch(`${web.origin}/f/${randomBytes(16).toString("base64url")}`);
    assert.equal(none.status, 404);
    assert.match(none.headers.get("content-security-policy"), /frame-ancestors 'none'$/);
    assert.match((await fetch(`${web.origin}/login`)).headers.get("content-security-policy"), /frame-ancestors 'none'$/);
  });

  await t.test("AC-ACQ-021 a visitor at 1440 px: missing answers, then sent by keyboard", async () => {
    const visitor = await open(null);
    await visitor.goto(`${link}?utm_campaign=spring&utm_source=`);
    await visitor.getByRole("heading", { name: "Request a quote", level: 1 }).waitFor();
    assert.equal(await visitor.title(), "Request a quote · Lantern Bay Supply");
    await snap(visitor, "form-public-1440");
    await visitor.getByRole("button", { name: "Send" }).click();
    await visitor.getByText("Enter an email address or a phone number.").waitFor();
    await visitor.getByText("Tick the box to agree.").waitFor();
    assert.ok(await hasFocus(visitor.locator("#form-lastName")), "the first field in error has the focus");
    await snap(visitor, "form-public-errors-1440");
    // By keyboard alone, in reading order; the trap is never reached.
    await visitor.keyboard.type("Price");
    await visitor.keyboard.press("Tab");
    assert.equal(await visitor.evaluate(() => document.activeElement?.id), "form-phone-country");
    await visitor.keyboard.press("Tab");
    await visitor.keyboard.press("Tab");
    assert.equal(await visitor.evaluate(() => document.activeElement?.id), "form-email");
    await visitor.keyboard.type("jo@");
    for (let step = 0; step < 8 && (await visitor.evaluate(() => document.activeElement?.id)) !== "form-custom-packaging"; step += 1) await visitor.keyboard.press("Tab");
    await visitor.keyboard.press("ArrowDown");
    for (let step = 0; step < 4 && (await visitor.evaluate(() => document.activeElement?.id)) !== "form-consent"; step += 1) await visitor.keyboard.press("Tab");
    await visitor.keyboard.press("Space");
    await visitor.keyboard.press("Tab");
    assert.equal(await visitor.evaluate(() => document.activeElement?.getAttribute("type")), "submit");
    await visitor.keyboard.press("Enter");
    assert.ok(await hasFocus(visitor.locator("#form-email")), "the address in error has the focus");
    await visitor.keyboard.press("End");
    await visitor.keyboard.type("example.com");
    await visitor.keyboard.press("Enter");
    await visitor.getByText("Thanks. We reply within a day.").waitFor({ timeout: 15000 });
    assert.equal(await visitor.evaluate(() => document.activeElement?.tagName), "H1");
    assert.deepEqual(await visitor.context().cookies(), []);
    await snap(visitor, "form-public-sent-1440");
    await drain();
    const { rows: [lead] } = await admin.query("select id, last_name, email from leads where email = 'jo@example.com'");
    assert.equal(lead.last_name, "Price");
    const { rows: [submission] } = await admin.query("select outcome, consent_given, attribution, form_version from lead_submissions where lead_id = $1", [lead.id]);
    assert.deepEqual(submission, { outcome: "CREATED", consent_given: true, attribution: { utmCampaign: "spring" }, form_version: 3 });
  });

  await t.test("a visitor at 390 px: a phone number read in the chosen country, and failures that keep the answers", async () => {
    const visitor = await open(null, 390);
    await visitor.goto(link);
    await visitor.getByRole("textbox", { name: "Last name" }).fill("Kobayashi");
    await visitor.getByLabel("Phone country").selectOption("JP");
    await visitor.getByRole("textbox", { name: "Phone" }).fill("090 1234 5678");
    await visitor.getByLabel("What do you need?").selectOption("WRAP");
    await visitor.getByRole("checkbox", { name: /I agree/ }).click();
    assert.ok(await fits(visitor));
    await snap(visitor, "form-public-390");
    await visitor.route("**/submissions", (route) => route.fulfill(unavailable()));
    await visitor.getByRole("button", { name: "Send" }).click();
    await visitor.getByText("Your answers could not be sent. Try again in a moment.").waitFor({ timeout: 15000 });
    await visitor.unroute("**/submissions");
    await visitor.route("**/submissions", (route) => route.abort());
    await visitor.getByRole("button", { name: "Send" }).click();
    await visitor.getByText("Check your connection and try again. Your answers are still here.").waitFor();
    await visitor.unroute("**/submissions");
    assert.equal(await visitor.getByRole("textbox", { name: "Last name" }).inputValue(), "Kobayashi");
    await visitor.getByRole("button", { name: "Send" }).click();
    await visitor.getByText("Thanks. We reply within a day.").waitFor();
    await drain();
    const { rows: [lead] } = await admin.query("select phone, custom_values from leads where last_name = 'Kobayashi'");
    assert.equal(lead.phone, "+819012345678");
    assert.deepEqual(Object.values(lead.custom_values), ["WRAP"]);
  });

  await t.test("inside an allowed site it works, inside another it does not show", async () => {
    const visitor = await open(null, 1000);
    await visitor.route(/^https:\/\/(shop|evil)\.example\.com\//, (route) =>
      route.fulfill({ contentType: "text/html", body: `<!doctype html><h1>Our shop</h1><iframe src="${link}" title="Request a quote" style="width:100%;height:720px;border:0"></iframe>` }),
    );
    await visitor.goto("https://shop.example.com/contact");
    const frame = visitor.frameLocator("iframe");
    await frame.getByRole("heading", { name: "Request a quote" }).waitFor();
    // The site has its own logo and background; the form brings neither.
    assert.equal(await frame.getByText("Folio CRM").count(), 0);
    await snap(visitor, "form-embedded-1000");
    await frame.getByRole("textbox", { name: "Last name" }).fill("Framed");
    await frame.getByRole("textbox", { name: "Email" }).fill("framed@example.com");
    await frame.getByLabel("What do you need?").selectOption("BOXES");
    await frame.getByRole("checkbox", { name: /I agree/ }).click();
    await frame.getByRole("button", { name: "Send" }).click();
    await frame.getByText("Thanks. We reply within a day.").waitFor({ timeout: 15000 });
    await visitor.goto("https://evil.example.com/");
    await visitor.waitForTimeout(1500);
    assert.equal(await frame.getByRole("heading", { name: "Request a quote" }).count(), 0);
  });

  await t.test("submissions and counts reach the builder, and a redirect sends the visitor on", async () => {
    await drain();
    await page.goto(`${settings}/integrations`);
    await page.getByRole("region", { name: "Forms" }).getByText("3 leads in the last 7 days").waitFor();
    await snap(page, "forms-list-1440");
    await page.getByRole("link", { name: "Website quote request" }).click();
    await page.getByRole("link", { name: "Kobayashi" }).waitFor();
    await page.getByLabel("Then send the visitor to").fill("https://shop.example.com/thanks");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await page.getByText("Version 4 saved. Visitors see it now.").waitFor();
    const visitor = await open(null);
    await visitor.route("https://shop.example.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<h1>Thanks page</h1>" }));
    await visitor.goto(link);
    await visitor.getByRole("textbox", { name: "Last name" }).fill("Onward");
    await visitor.getByRole("textbox", { name: "Email" }).fill("onward@example.com");
    await visitor.getByLabel("What do you need?").selectOption("BOXES");
    await visitor.getByRole("checkbox", { name: /I agree/ }).click();
    await visitor.getByRole("button", { name: "Send" }).click();
    await visitor.waitForURL("https://shop.example.com/thanks");
  });

  await t.test("a new address, a pause and an archive each end the old link", async () => {
    await page.getByRole("button", { name: "New address" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "New address" }).click();
    await page.getByText("The form has a new address.").waitFor();
    const next = await page.getByLabel("Link", { exact: true }).inputValue();
    assert.notEqual(next, link);
    const visitor = await open(null, 390);
    await visitor.goto(link);
    await visitor.getByRole("heading", { name: "Form not found" }).waitFor();
    await snap(visitor, "form-not-found-390");
    // Open before the pause, sent after it.
    await visitor.goto(next);
    await visitor.getByRole("textbox", { name: "Last name" }).fill("Late");
    await visitor.getByRole("textbox", { name: "Email" }).fill("late@example.com");
    await visitor.getByLabel("What do you need?").selectOption("BOXES");
    await visitor.getByRole("checkbox", { name: /I agree/ }).click();
    await page.getByRole("button", { name: "Pause" }).click();
    await page.getByText("Form paused.").waitFor();
    await visitor.getByRole("button", { name: "Send" }).click();
    await visitor.getByText("This form is no longer available.").waitFor({ timeout: 15000 });
    await page.getByRole("button", { name: "Archive" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Archive" }).click();
    await page.getByText("Website quote request archived").waitFor();
    assert.equal(await page.getByRole("button", { name: "Save", exact: true }).count(), 0);
    assert.ok(await page.getByLabel("Title visitors see").isDisabled());
  });

  assert.deepEqual(errors, []);
});
