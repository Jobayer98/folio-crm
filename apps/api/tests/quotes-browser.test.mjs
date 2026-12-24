import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

// TC-SOP-006 Browser, AC-SOP-015 and the screens of AC-SOP-002 to 007: a quote from the deal to its answer, in every
// state, with the keyboard, by role, at 390 and 1440 px.
test("TC-SOP-006 quotes in Chromium", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_quotes_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  // Data for the screens is made through the API, before the web server's origin takes over.
  const call = await client(await app.getUrl());
  const [owner, rep, otherRep] = [await user("Amara Okafor"), await user("Hana Kobayashi"), await user("Theo Laurent")];
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }, { user: otherRep, role: "REP" }]);
  const post = async (path, body, as = rep, headers = {}) => {
    const res = await call("POST", path, { path: `/api/v1/workspaces/${ws.id}${path}`, as, body, headers, contract: false });
    assert.ok(res.status < 300, JSON.stringify(res.body));
    return res.body.data;
  };
  const pipeline = await post("/pipelines", { name: "Sales", stages: [{ name: "Proposal", category: "OPEN", probability: 50 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] }, owner);
  const kwame = await post("/contacts", { firstName: "Kwame", lastName: "Mensah", email: "kwame@example.com" });
  const ines = await post("/contacts", { firstName: "Ines", lastName: "Carvalho", email: "ines@example.com" });
  const deal = await post("/deals", {
    title: "Cold-chain packaging pilot", amount: "42750", pipelineId: pipeline.id, stageId: pipeline.stages[0].id,
    contacts: [{ contactId: kwame.id, isPrimary: true }, { contactId: ines.id, isPrimary: false }],
  });
  for (const [sku, name, unit, unitPrice, active] of [
    ["CCL-40", "Cold-chain liner 40 cm, pre-folded", "liner", "6.40", true], ["CB-4040", "Corrugated box 40 × 40 × 40 cm", "box", "1.85", true], ["OLD-1", "Foam sheet, discontinued", "sheet", "2", false],
  ]) await post("/products", { sku, name, unit, unitPrice, active }, owner);
  const { rows: [{ currency }] } = await admin.query("select currency from workspaces where id = $1", [ws.id]);
  const money = (amount) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
  const year = day(0).slice(0, 4);

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const open = async (as, width = 1440) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-US", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  };
  const page = await open(rep);
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const snap = async (name, on = page) => {
    if (shots) await on.screenshot({ path: join(shots, `quotes-${name}.png`), fullPage: true });
  };
  const home = `${web.origin}/w/${ws.id}`;
  const dealAddress = `${home}/deals/${deal.id}`;
  const dialog = page.getByRole("dialog");
  const panel = page.getByRole("region", { name: "Quotes", exact: true });
  const lines = page.getByRole("table", { name: "Lines" });
  const lineNames = () => lines.locator("tbody tr td:first-child .font-medium").allTextContents();
  const total = (amount) => page.getByText(`Total ${money(amount)}`, { exact: true });
  const focused = (locator) => locator.evaluate((node) => node === document.activeElement);
  const failing = (code, status) => (route) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code, message: "x", requestId: "req-quotes" } }) });
  const quoteApi = "**/api/v1/workspaces/*/quotes/**";

  await t.test("the deal's panel: loading, failure with a retry, empty, then a new quote for the primary contact", async () => {
    const listApi = "**/api/v1/workspaces/*/deals/*/quotes*";
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(listApi, async (route) => {
      await held;
      await failing("UNAVAILABLE", 503)(route);
    });
    await page.goto(dealAddress);
    await panel.getByText("Loading quotes").waitFor();
    assert.equal(await page.getByText("No quotes yet").count(), 0);
    release();
    await panel.getByText("Reference: req-quotes").waitFor();
    await page.unroute(listApi);
    await panel.getByRole("button", { name: "Try again" }).click();
    await panel.getByText("No quotes yet").waitFor();
    await snap("deal-empty-1440");
    await panel.getByRole("button", { name: "New quote" }).focus();
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/quotes\//);
    await page.getByRole("heading", { level: 1, name: `Quote Q-${year}-0001 version 1` }).waitFor();
    await page.getByText("For Kwame Mensah").waitFor();
    await page.getByRole("heading", { name: "No lines yet" }).waitFor();
    assert.ok(await page.getByRole("button", { name: "Mark as sent…" }).isDisabled(), "an empty quote cannot be sent");
    assert.match(await page.getByRole("navigation", { name: "Breadcrumb" }).textContent(), /Sales.*Deals.*Quote/);
    assert.equal(await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Deals" }).getAttribute("aria-current"), "page");
    await snap("empty-1440");
  });

  await t.test("AC-SOP-002 a line from the catalog, found by typing, with the keyboard only", async () => {
    const add = page.getByRole("button", { name: "Add a line" });
    await add.focus();
    await page.keyboard.press("Enter");
    await dialog.getByRole("button", { name: "Add line" }).focus();
    await page.keyboard.press("Enter");
    await dialog.getByText("Choose a product.").waitFor();
    const picker = dialog.getByLabel("Product", { exact: true });
    assert.ok(await focused(picker));
    await snap("line-no-product-1440");
    await page.keyboard.press("Enter");
    const options = page.getByRole("listbox", { name: "Product" });
    await options.getByRole("option").nth(1).waitFor();
    assert.equal(await options.getByText("Foam sheet").count(), 0, "a product that is not offered is not in the list");
    await page.keyboard.type("ccl");
    await page.waitForFunction(() => document.querySelectorAll('[role="option"]').length === 1);
    await snap("line-picker-1440");
    await page.keyboard.press("Enter");
    await dialog.getByLabel("Name on the quote").waitFor();
    assert.equal(await dialog.getByLabel(/^Unit price/).inputValue(), "6.40");
    assert.equal(await dialog.getByLabel("Unit", { exact: true }).inputValue(), "liner");
    await dialog.getByLabel("Quantity").fill("0");
    await dialog.getByLabel("Discount").fill("101");
    await dialog.getByRole("button", { name: "Add line" }).click();
    await dialog.getByText("Enter a quantity above 0").waitFor();
    await dialog.getByText("Enter a discount from 0 to 100").waitFor();
    await snap("line-errors-1440");
    await dialog.getByLabel("Quantity").fill("2000");
    await dialog.getByLabel("Discount").fill("5");
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    await total(12160).waitFor();
    await lines.getByText("2,000 liner").waitFor();
    assert.deepEqual(await lineNames(), ["Cold-chain liner 40 cm, pre-folded"]);
  });

  await t.test("a typed line; a failed save keeps what was typed", async () => {
    await page.getByRole("button", { name: "Add a line" }).click();
    await dialog.getByText("Something else").click();
    await dialog.getByRole("button", { name: "Add line" }).click();
    for (const message of ["Enter a name.", "Enter a price."]) await dialog.getByText(message).waitFor();
    await dialog.getByLabel("Name on the quote").fill("On-site packing trial, 1 day");
    await dialog.getByLabel("Unit", { exact: true }).fill("day");
    await dialog.getByLabel(/^Unit price/).fill("1200");
    await dialog.getByLabel("Description").fill("Two of our people\nat your warehouse.");
    await page.route(quoteApi, (route) => (route.request().method() === "PUT" ? failing("UNAVAILABLE", 503)(route) : route.continue()));
    await dialog.getByRole("button", { name: "Add line" }).click();
    await dialog.getByText("Reference: req-quotes").waitFor();
    await page.unroute(quoteApi);
    await snap("line-typed-1440");
    await dialog.getByRole("button", { name: "Add line" }).click();
    await dialog.waitFor({ state: "detached" });
    await total(13360).waitFor();
  });

  await t.test("lines are edited, moved and removed; focus comes back", async () => {
    const menu = lines.getByRole("button", { name: "Actions for On-site packing trial, 1 day" });
    await menu.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Move up" }).focus();
    await page.keyboard.press("Enter");
    await page.getByText("On-site packing trial, 1 day moved up.").waitFor();
    assert.deepEqual(await lineNames(), ["On-site packing trial, 1 day", "Cold-chain liner 40 cm, pre-folded"]);
    assert.ok(await focused(menu), "the moved line keeps the focus");
    await page.keyboard.press("Enter");
    assert.equal(await page.getByRole("menuitem", { name: "Move up" }).count(), 0, "the first line cannot go up");
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    await dialog.getByLabel("Quantity").fill("2");
    await dialog.getByRole("button", { name: "Save line" }).click();
    await total(14560).waitFor();
    await dialog.waitFor({ state: "detached" });
    assert.ok(await focused(menu));
    await menu.click();
    await page.getByRole("menuitem", { name: "Remove…" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Remove On-site packing trial, 1 day?" });
    await page.keyboard.press("Escape");
    await confirm.waitFor({ state: "detached" });
    assert.ok(await focused(menu));
    await menu.click();
    await page.getByRole("menuitem", { name: "Remove…" }).click();
    await confirm.getByRole("button", { name: "Remove line" }).click();
    await total(12160).waitFor();
  });

  await t.test("the details; a change by someone else is not overwritten", async () => {
    await page.getByRole("button", { name: "Edit details" }).click();
    await dialog.getByLabel("Valid until").fill(day(-1));
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await dialog.getByText("Choose today or a later day.").waitFor();
    await dialog.getByLabel("Valid until").fill("soon");
    await dialog.getByText("Enter a date as YYYY-MM-DD.").waitFor();
    await dialog.getByLabel("Valid until").fill(day(20));
    await dialog.getByLabel("Contact").click();
    await page.getByRole("option", { name: "Ines Carvalho" }).click();
    await dialog.getByLabel("Note on the quote").fill("Delivery to one site in New Jersey included.");
    await admin.query("update quotes set row_version = row_version + 1");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await dialog.getByText("Someone else changed this quote, so nothing was saved.").waitFor();
    await snap("details-conflict-1440");
    // Leaving by accident asks first; Cancel leaves at once.
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Keep editing" }).click();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Edit details" }).click();
    await dialog.getByLabel("Valid until").fill(day(20));
    await dialog.getByLabel("Contact").click();
    await page.getByRole("option", { name: "Ines Carvalho" }).click();
    await dialog.getByLabel("Note on the quote").fill("Delivery to one site in New Jersey included.");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await page.getByText("For Ines Carvalho").waitFor();
    await snap("draft-1440");
  });

  await t.test("AC-SOP-005 sent, it is read-only; Revise makes the next version, which replaces it once sent", async () => {
    await page.getByRole("button", { name: "Mark as sent…" }).click();
    await dialog.getByText("A sent quote can't be changed.").waitFor();
    await snap("send-1440");
    await dialog.getByRole("button", { name: "Mark as sent" }).click();
    await page.getByText(/^Sent on .* Valid until/).waitFor();
    assert.equal(await page.getByRole("button", { name: /Add a line|Edit details|Actions for/ }).count(), 0);
    await snap("sent-1440");
    await page.getByRole("button", { name: "Revise" }).click();
    await page.getByRole("heading", { level: 1, name: `Quote Q-${year}-0001 version 2` }).waitFor();
    await lines.getByRole("button", { name: /^Actions for Cold-chain/ }).click();
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    await dialog.getByLabel("Discount").fill("10");
    await dialog.getByRole("button", { name: "Save line" }).click();
    await total(11520).waitFor();
    await dialog.waitFor({ state: "detached" });
    await page.getByRole("link", { name: "Version 1", exact: true }).click();
    await page.getByRole("link", { name: "Open version 2" }).click();
    await page.getByRole("button", { name: "Mark as sent…" }).click();
    await dialog.getByText("This version replaces version 1").waitFor();
    await dialog.getByRole("button", { name: "Mark as sent" }).click();
    await page.getByText("Quote marked as sent.").waitFor();
    await page.getByRole("link", { name: "Version 1", exact: true }).click();
    await page.getByText("A newer version replaced this one.").waitFor();
    assert.equal(await page.getByRole("button", { name: /Revise|Record answer/ }).count(), 0);
    await snap("replaced-1440");
    await page.getByRole("link", { name: "Open version 2" }).click();
    await page.getByRole("button", { name: "Record answer…" }).waitFor();
  });

  await t.test("AC-SOP-007 the answer sets the deal's amount, and the stage stays", async () => {
    await page.getByRole("button", { name: "Record answer…" }).click();
    const amount = dialog.getByRole("checkbox", { name: `Set the deal's amount to ${money(11520)}` });
    assert.ok(await amount.isChecked());
    await dialog.getByRole("radio", { name: "Declined" }).click();
    assert.equal(await amount.count(), 0, "a declined quote sets no amount");
    await dialog.getByRole("radio", { name: "Accepted" }).click();
    await dialog.getByLabel("Note").fill("Confirmed by phone with Ines.");
    await snap("answer-1440");
    await dialog.getByRole("button", { name: "Record answer" }).click();
    await dialog.waitFor({ state: "detached" });
    await page.getByText(/^Accepted on .*, recorded by Hana Kobayashi\.$/).waitFor();
    await page.getByText("Confirmed by phone with Ines.").waitFor();
    await snap("accepted-1440");
    await page.getByRole("link", { name: "Cold-chain packaging pilot" }).click();
    await page.getByText(money(11520), { exact: true }).first().waitFor();
    await panel.getByRole("link", { name: `Q-${year}-0001 version 2` }).waitFor();
    await panel.getByText("Accepted").waitFor();
    assert.equal(await panel.getByRole("listitem").count(), 1, "the replaced version is not listed");
    assert.ok((await page.getByText(/^Proposal/).count()) > 0, "the deal did not move");
    await snap("deal-1440");
  });

  const make = async (extra = {}) => post(`/deals/${deal.id}/quotes`, { lines: [{ name: "Installation", quantity: "1", unitPrice: "250" }], ...extra }, rep, { "Idempotency-Key": crypto.randomUUID() });

  await t.test("declined, expired, a deal closed meanwhile, a quote out of sight", async () => {
    // Made directly: the API now expects the web server's origin.
    process.env.WEB_ORIGIN = "http://127.0.0.1:3000";
    const [declined, expired, open3] = [await make(), await make(), await make()];
    process.env.WEB_ORIGIN = web.origin;
    await admin.query("update quotes set status = 'SENT', sent_at = now() where id = any($1)", [[declined.id, expired.id, open3.id]]);
    await page.goto(`${home}/quotes/${declined.id}`);
    await page.getByRole("button", { name: "Record answer…" }).click();
    await dialog.getByRole("radio", { name: "Declined" }).click();
    await dialog.getByLabel("Note").fill("x".repeat(501));
    await dialog.getByText("Use up to 500 characters.").waitFor();
    await dialog.getByLabel("Note").fill("Too expensive.");
    await dialog.getByRole("button", { name: "Record answer" }).click();
    await page.getByText(/^Declined on/).waitFor();
    await snap("declined-1440");

    await admin.query("update quotes set status = 'EXPIRED', decided_at = now() where id = $1", [expired.id]);
    await page.goto(`${home}/quotes/${expired.id}`);
    await page.getByText(/^Expired\. It was valid until/).waitFor();
    await snap("expired-1440");

    // On a closed deal the answer can still be recorded; the amount is no longer offered.
    await admin.query("update deals set closed_at = now(), closing_amount = amount, stage_id = $2 where id = $1", [deal.id, pipeline.stages[1].id]);
    await page.goto(`${home}/quotes/${open3.id}`);
    await page.getByRole("button", { name: "Record answer…" }).click();
    await dialog.getByLabel("Note").waitFor();
    await page.waitForLoadState("networkidle");
    assert.equal(await dialog.getByRole("checkbox").count(), 0);
    await dialog.getByRole("button", { name: "Record answer" }).click();
    await page.getByText(/^Accepted on/).waitFor();
    await admin.query("update deals set closed_at = null, closing_amount = null, stage_id = $2 where id = $1", [deal.id, pipeline.stages[0].id]);

    const stranger = await open(otherRep);
    await stranger.goto(`${home}/quotes/${declined.id}`);
    await stranger.getByRole("heading", { name: "Quote not found" }).waitFor();
    await snap("not-found-1440", stranger);
    await stranger.context().close();
  });

  await t.test("the page itself: loading, failure with a retry, a failed refresh keeps the quote", async () => {
    const { rows: [{ id }] } = await admin.query("select id from quotes where status = 'ACCEPTED' and version = 2");
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(quoteApi, async (route) => {
      await held;
      await failing("UNAVAILABLE", 503)(route);
    });
    await page.goto(`${home}/quotes/${id}`);
    await page.getByText("Loading quote").waitFor();
    await snap("loading-1440");
    release();
    await page.getByText("Reference: req-quotes").waitFor();
    await page.unroute(quoteApi);
    await page.getByRole("button", { name: "Try again" }).click();
    await total(11520).waitFor();

    // Without the workspace's settings no amount can be shown: said, not a lasting skeleton.
    const settingsApi = `**/api/v1/workspaces/${ws.id}`;
    await page.route(settingsApi, failing("UNAVAILABLE", 503));
    await page.goto(`${home}/quotes/${id}`);
    await page.getByText("Reference: req-quotes").first().waitFor();
    assert.equal(await page.getByText("Loading quote").count(), 0);
    await page.unroute(settingsApi);
    await page.getByRole("button", { name: "Try again" }).first().click();
    await total(11520).waitFor();

    // The line is saved, but reading the quote again fails: what the save returned stays.
    process.env.WEB_ORIGIN = "http://127.0.0.1:3000";
    const draft = await make();
    process.env.WEB_ORIGIN = web.origin;
    await page.goto(`${home}/quotes/${draft.id}`);
    await lines.getByRole("button", { name: "Actions for Installation" }).click();
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    await dialog.getByLabel("Quantity").fill("3");
    await page.route(quoteApi, (route) => (route.request().method() === "GET" ? failing("UNAVAILABLE", 503)(route) : route.continue()));
    await dialog.getByRole("button", { name: "Save line" }).click();
    await page.getByText("Could not refresh. Showing what was loaded earlier.").waitFor();
    await total(750).waitFor();
    await page.unroute(quoteApi);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByText("Could not refresh.").waitFor({ state: "detached" });
  });

  await t.test("the prefix of new numbers, and who may change it", async () => {
    const settings = await open(owner);
    await settings.goto(`${home}/settings/quotes`);
    await settings.getByText(`The next quote gets Q-${year}-0006.`).waitFor();
    const prefix = settings.getByLabel("Number prefix");
    await prefix.fill("LB Q");
    await settings.getByRole("button", { name: "Save changes" }).click();
    await settings.getByText("without spaces").waitFor();
    await prefix.fill("LBS/");
    await settings.getByText(`The next quote gets LBS/${year}-0006.`).waitFor();
    await snap("settings-1440", settings);
    await settings.getByRole("button", { name: "Save changes" }).click();
    await settings.getByText("Settings saved.").waitFor();
    await settings.goto(`${home}/settings/audit`);
    await settings.getByText("Changed how quotes are numbered").first().waitFor();
    await settings.getByText("Recorded that a customer accepted a quote").first().waitFor();
    // What new quotes offer is set on the product.
    await settings.goto(`${home}/products`);
    await settings.getByRole("region", { name: "Products", exact: true }).getByText("Not offered").waitFor();
    await settings.getByRole("region", { name: "Products", exact: true }).getByRole("button", { name: "Foam sheet, discontinued", exact: true }).click();
    const offered = settings.getByRole("checkbox", { name: "Offer in new quotes" });
    assert.equal(await offered.isChecked(), false);
    await offered.click();
    await settings.getByRole("button", { name: "Save changes" }).click();
    await settings.waitForFunction(() => !document.body.textContent.includes("Not offered"));
    await settings.context().close();
    await page.goto(`${home}/settings/quotes`);
    await page.getByText("Only Owners and Admins can change these settings.").waitFor();
    assert.ok(await page.getByLabel("Number prefix").isDisabled());
  });

  await t.test("AC-SOP-015 on a phone: stacked lines, a full-page form, nothing wider than the screen", async () => {
    const phone = await open(rep, 390);
    const fits = async (label) => assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${label} fits`);
    await phone.goto(dealAddress);
    await phone.getByRole("region", { name: "Quotes", exact: true }).getByRole("listitem").first().waitFor();
    await fits("deal");
    await phone.getByRole("button", { name: "New quote" }).click();
    await phone.getByRole("button", { name: "Add a line" }).click();
    const form = phone.getByRole("dialog");
    await form.getByLabel("Product", { exact: true }).click();
    await phone.getByRole("option").first().click();
    await form.getByLabel("Quantity").fill("999999999.999");
    await fits("form");
    await snap("line-390", phone);
    await form.getByRole("button", { name: "Add line" }).click();
    await form.waitFor({ state: "detached" });
    const list = phone.getByRole("list", { name: "Lines" });
    await list.getByRole("listitem").waitFor();
    await fits("draft");
    await snap("draft-390", phone);
    await phone.goto(`${home}/quotes/${(await admin.query("select id from quotes where status = 'ACCEPTED' and version = 2")).rows[0].id}`);
    await phone.getByText(/^Accepted on/).waitFor();
    await fits("accepted");
    await snap("accepted-390", phone);
    await phone.context().close();
  });

  assert.deepEqual(errors, [], "no page errors");
});
