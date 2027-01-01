import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { pick } from "./controls.mjs";
import { client, startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const W = "/api/v1/workspaces/{workspaceId}";
const T = {
  fields: `${W}/custom-fields`,
  archive: `${W}/custom-fields/{fieldId}/archive`,
  companies: `${W}/companies`,
  contacts: `${W}/contacts`,
  pipelines: `${W}/pipelines`,
  deals: `${W}/deals`,
};

// TC-CFG-007 AC-CFG-019 (forms and record pages): custom fields in the lead, contact, company and deal forms and on
// their record pages, at 390 and 1440 px, with the required marker, field errors and archived fields read-only.
test("TC-CFG-007 custom values in forms and on record pages in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_customization_values_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Sam Lee");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }]);
  await admin.query("update workspaces set default_phone_region = 'GB', currency = 'GBP' where id = $1", [ws.id]);
  const at = (template, ids = {}) =>
    template.replace(/\{(\w+)\}/g, (_, key) => encodeURIComponent({ workspaceId: ws.id, ...ids }[key]));
  const field = async (body) => {
    const res = await call("POST", T.fields, { path: at(T.fields), as: owner, body: { required: false, ...body }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    return res.body.data;
  };

  const badge = await field({ entity: "LEAD", key: "badge", label: "Badge number", type: "TEXT", required: true, helpText: "Printed on the visitor's badge." });
  await field({ entity: "LEAD", key: "interest", label: "Interest", type: "SELECT", options: [{ key: "RETAIL", label: "Retail" }, { key: "WHOLESALE", label: "Wholesale" }] });
  await field({ entity: "LEAD", key: "budget", label: "Budget", type: "MONEY" });
  await field({ entity: "LEAD", key: "event_date", label: "Event date", type: "DATE" });
  await field({ entity: "LEAD", key: "newsletter", label: "Newsletter", type: "BOOLEAN" });
  await field({ entity: "LEAD", key: "channels", label: "Channels", type: "MULTI_SELECT", options: [{ key: "EMAIL", label: "Email" }, { key: "CALL", label: "Call" }] });
  await field({ entity: "COMPANY", key: "notes", label: "Delivery notes", type: "LONG_TEXT" });
  const oldCode = await field({ entity: "COMPANY", key: "old_code", label: "Old code", type: "TEXT" });
  await field({ entity: "CONTACT", key: "profile", label: "Profile page", type: "URL" });
  await field({ entity: "DEAL", key: "po", label: "PO number", type: "TEXT" });

  const company = await call("POST", T.companies, {
    path: at(T.companies),
    as: owner,
    body: { name: "Acme Foods", customFields: { notes: "Gate 4\nRing the bell", old_code: "AC-17" } },
  });
  assert.equal(company.status, 201, JSON.stringify(company.body));
  const archived = await call("POST", T.archive, { path: at(T.archive, { fieldId: oldCode.id }), as: owner, body: { expectedVersion: oldCode.version } });
  assert.equal(archived.status, 200, JSON.stringify(archived.body));
  const contact = await call("POST", T.contacts, {
    path: at(T.contacts),
    as: owner,
    body: { lastName: "Okafor", email: "ada@example.com", customFields: { profile: "https://example.com/ada" } },
  });
  assert.equal(contact.status, 201, JSON.stringify(contact.body));
  const pipeline = await call("POST", T.pipelines, {
    path: at(T.pipelines),
    as: owner,
    body: { name: "Sales", stages: [{ name: "New", category: "OPEN", probability: 25 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] },
  });
  const deal = await call("POST", T.deals, {
    path: at(T.deals),
    as: owner,
    body: { title: "Fit-out", amount: "100", pipelineId: pipeline.body.data.id, stageId: pipeline.body.data.stages[0].id, customFields: { po: "PO-7" } },
  });
  assert.equal(deal.status, 201, JSON.stringify(deal.body));

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const details = (page) => page.getByRole("region", { name: "Details" });
  const fact = (page, label) => details(page).locator("div").filter({ has: page.locator("dt", { hasText: new RegExp(`^${label}$`) }) }).locator("dd");
  const leadCount = async () => Number((await admin.query("select count(*) from leads where workspace_id = $1", [ws.id])).rows[0].count);

  let leadUrl;
  await t.test("a new lead: required marker, errors on the custom inputs, then every type saved and shown", async () => {
    const page = await open();
    await page.goto(`${web.origin}/w/${ws.id}/leads`);
    await page.getByRole("button", { name: "New lead" }).first().click();
    const form = page.getByRole("dialog", { name: "New lead" });
    await form.getByLabel("Badge number").waitFor();
    const marker = await page.evaluate(() => getComputedStyle(document.querySelector('label[for="lead-custom-badge"]'), "::after").content);
    assert.match(marker, /\*/, "a required custom field shows the red *");
    await form.getByText("Printed on the visitor's badge.").waitFor();
    // The custom fields follow the built-in ones.
    const order = await form.locator("label").allTextContents();
    assert.ok(order.indexOf("Badge number") > order.indexOf("Source"), "custom fields come after the built-in fields");

    await form.getByLabel("Last name").fill("Price");
    await form.getByLabel("Phone", { exact: true }).fill("07911 123456");
    await form.getByLabel("Budget").fill("12.345");
    await form.getByRole("button", { name: "Create lead" }).click();
    await form.getByText("Enter Badge number.").waitFor();
    await form.getByText("Enter an amount", { exact: false }).waitFor();
    assert.equal(await hasFocus(page.locator("#lead-custom-badge")), true, "focus moves to the first invalid custom field");
    assert.equal(await leadCount(), 0, "nothing saved");
    await snap(page, "values-lead-errors-1440");

    // Typing clears the field's error; the rest stay until fixed.
    await form.getByLabel("Badge number").fill("B-1042");
    assert.equal(await form.getByText("Enter Badge number.").count(), 0);
    await form.getByLabel("Budget").fill("1250.50");
    await pick(page, form.getByLabel("Interest"), "Wholesale");
    await form.getByLabel("Event date").fill("2027-03-31");
    await form.getByRole("checkbox", { name: "Newsletter" }).check();
    // Keyboard only for the multi-select.
    await form.getByRole("checkbox", { name: "Call" }).focus();
    await page.keyboard.press("Space");
    await form.getByRole("checkbox", { name: "Email" }).check();
    await snap(page, "values-lead-form-1440");
    await form.getByRole("button", { name: "Create lead" }).click();
    await page.getByText("Lead created.").waitFor();
    leadUrl = page.url();

    assert.equal(await fact(page, "Badge number").textContent(), "B-1042");
    assert.equal(await fact(page, "Interest").textContent(), "Wholesale");
    assert.equal(await fact(page, "Budget").textContent(), "£1,250.50");
    assert.equal(await fact(page, "Event date").textContent(), "31 Mar 2027");
    assert.equal(await fact(page, "Newsletter").textContent(), "Yes");
    assert.equal(await fact(page, "Channels").textContent(), "Call, Email");
    const { rows: [stored] } = await admin.query("select custom_values from leads where workspace_id = $1", [ws.id]);
    assert.equal(stored.custom_values[badge.id], "B-1042", "stored by field ID");
    await snap(page, "values-lead-detail-1440");
    await page.context().close();
  });

  await t.test("editing sends only the changed values, and a required value cannot be cleared", async () => {
    const page = await open();
    await page.goto(leadUrl);
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Edit lead" });
    assert.equal(await form.getByLabel("Badge number").inputValue(), "B-1042");
    assert.equal(await form.getByRole("checkbox", { name: "Call" }).isChecked(), true);
    await form.getByLabel("Badge number").fill("");
    await form.getByRole("button", { name: "Save changes" }).click();
    await form.getByText("Enter Badge number.").waitFor();
    await form.getByLabel("Badge number").fill("B-1042");
    await pick(page, form.getByLabel("Interest"), "Not set");
    const sent = page.waitForRequest((request) => request.method() === "PATCH" && request.url().includes("/leads/"));
    await form.getByRole("button", { name: "Save changes" }).click();
    assert.deepEqual(JSON.parse((await sent).postData()).customFields, { interest: null }, "only the changed key, null to clear");
    await page.getByText("Lead saved.").waitFor();
    assert.equal(await fact(page, "Interest").textContent(), "—");
    await page.context().close();
  });

  await t.test("a company keeps an archived field's value read-only; long text keeps its line breaks", async () => {
    const page = await open();
    await page.goto(`${web.origin}/w/${ws.id}/companies/${company.body.data.id}`);
    const archivedSection = page.getByRole("region", { name: "Archived fields" });
    await archivedSection.getByText("AC-17").waitFor();
    await archivedSection.getByText("Old code").waitFor();
    assert.equal(await fact(page, "Delivery notes").textContent(), "Gate 4\nRing the bell");
    await snap(page, "values-company-detail-1440");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Edit company" });
    await form.getByLabel("Delivery notes").waitFor();
    assert.equal(await form.getByLabel("Old code").count(), 0, "an archived field has no input");
    await form.getByLabel("Delivery notes").fill("Gate 5");
    await form.getByRole("button", { name: "Save changes" }).click();
    await form.waitFor({ state: "detached" });
    assert.equal(await fact(page, "Delivery notes").textContent(), "Gate 5");
    await archivedSection.getByText("AC-17").waitFor();
    await page.context().close();
  });

  await t.test("contact and deal record pages show their own fields", async () => {
    const page = await open();
    await page.goto(`${web.origin}/w/${ws.id}/contacts/${contact.body.data.id}`);
    const link = fact(page, "Profile page").getByRole("link", { name: "https://example.com/ada" });
    assert.equal(await link.getAttribute("href"), "https://example.com/ada");
    assert.match(await link.getAttribute("rel"), /noopener/);
    await page.goto(`${web.origin}/w/${ws.id}/deals/${deal.body.data.id}`);
    assert.equal(await fact(page, "PO number").textContent(), "PO-7");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Edit deal" });
    await form.getByLabel("PO number").fill("PO-8");
    await form.getByRole("button", { name: "Save changes" }).click();
    await form.waitFor({ state: "detached" });
    assert.equal(await fact(page, "PO number").textContent(), "PO-8");
    await page.context().close();
  });

  await t.test("390 px: the form and the record page fit", async () => {
    const page = await open(390);
    await page.goto(leadUrl);
    await fact(page, "Badge number").waitFor();
    assert.ok(await fits(page), "lead page fits at 390 px");
    await snap(page, "values-lead-detail-390");
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const form = page.getByRole("dialog", { name: "Edit lead" });
    await form.getByLabel("Badge number").waitFor();
    assert.ok(await fits(page), "lead form fits at 390 px");
    await snap(page, "values-lead-form-390");
    await page.goto(`${web.origin}/w/${ws.id}/companies/${company.body.data.id}`);
    await page.getByRole("region", { name: "Archived fields" }).waitFor();
    assert.ok(await fits(page), "company page fits at 390 px");
    await snap(page, "values-company-detail-390");
    await page.context().close();
  });

  assert.deepEqual(errors, [], "no page errors");
});
