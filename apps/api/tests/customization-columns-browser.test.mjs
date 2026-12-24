import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { optionsOf, pick } from "./controls.mjs";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const W = "/api/v1/workspaces/{workspaceId}";

// TC-CFG-007 AC-CFG-009 (lists): the workspace's own fields as list columns, sorts and filter-builder fields on the
// lead, contact, company and deal lists, at 390 and 1440 px, by keyboard too.
test("TC-CFG-007 custom columns, sorts and filters on lists in Chromium", async (t) => {
  const { user, workspace, cleanup } = await startStack(t, "folio_customization_columns_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const at = (template) => template.replace("{workspaceId}", ws.id);
  const field = async (body) => {
    const res = await call("POST", `${W}/custom-fields`, { path: at(`${W}/custom-fields`), as: owner, body: { required: false, ...body }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  };
  await field({ entity: "LEAD", key: "interest", label: "Interest", type: "SELECT", options: [{ key: "RETAIL", label: "Retail" }, { key: "WHOLESALE", label: "Wholesale" }] });
  await field({ entity: "LEAD", key: "volume", label: "Volume", type: "NUMBER", numberScale: 0 });
  await field({ entity: "LEAD", key: "regions", label: "Regions", type: "MULTI_SELECT", options: [{ key: "NORTH", label: "North" }, { key: "SOUTH", label: "South" }] });
  await field({ entity: "DEAL", key: "po", label: "PO number", type: "TEXT" });
  for (const [lastName, customFields] of [
    ["Adams", { interest: "RETAIL", volume: "40", regions: ["NORTH"] }],
    ["Brown", { interest: "WHOLESALE", volume: "900", regions: ["NORTH", "SOUTH"] }],
    ["Clark", { volume: "5" }],
  ]) {
    const res = await call("POST", `${W}/leads`, { path: at(`${W}/leads`), as: owner, body: { lastName, email: `${lastName.toLowerCase()}@example.com`, customFields }, headers: { "Idempotency-Key": randomUUID() } });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }
  const pipeline = await call("POST", `${W}/pipelines`, { path: at(`${W}/pipelines`), as: owner, body: { name: "Sales", stages: [{ name: "New", category: "OPEN", probability: 25 }, { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }] } });
  const deal = await call("POST", `${W}/deals`, { path: at(`${W}/deals`), as: owner, body: { title: "Fit-out", amount: "100", pipelineId: pipeline.body.data.id, stageId: pipeline.body.data.stages[0].id, customFields: { po: "PO-7" } } });
  assert.equal(deal.status, 201);

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(who = owner, width = 1440) {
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
  const leadsUrl = `${web.origin}/w/${ws.id}/leads`;
  const table = (page) => page.getByRole("region", { name: "Leads", exact: true });
  /** Waits until the table lists these leads in this order (a sorted set when `anyOrder`), then returns them. */
  const shows = async (page, names, anyOrder = false) => {
    const wanted = anyOrder ? [...names].sort() : names;
    await page
      .waitForFunction(
        ({ wanted, anyOrder }) => {
          const section = document.querySelector('section[aria-label="Leads"]');
          const texts = [...(section?.querySelectorAll("tbody a.record-link") ?? [])].map((link) => link.textContent);
          return section && !section.hasAttribute("aria-busy") && JSON.stringify(anyOrder ? texts.sort() : texts) === JSON.stringify(wanted);
        },
        { wanted, anyOrder },
        { timeout: 10000 },
      )
      .catch(() => {});
    const texts = await table(page).locator("tbody a.record-link").allTextContents();
    return anyOrder ? texts.sort() : texts;
  };

  await t.test("columns chosen from the menu by keyboard, kept in the address and after clearing filters", async () => {
    const page = await open();
    await page.goto(leadsUrl);
    await table(page).waitFor();
    await page.getByRole("button", { name: "Columns" }).focus();
    await page.keyboard.press("Enter");
    const menu = page.getByRole("menu");
    assert.deepEqual(await menu.getByRole("menuitemcheckbox").allTextContents(), ["Interest", "Volume", "Regions"], "the workspace's fields in form order");
    await menu.getByRole("menuitemcheckbox", { name: "Interest" }).focus();
    await page.keyboard.press("Space");
    await menu.getByRole("menuitemcheckbox", { name: "Volume" }).click();
    assert.equal(await menu.getByRole("menuitemcheckbox", { name: "Interest" }).getAttribute("aria-checked"), "true", "the menu stays open");
    await page.keyboard.press("Escape");
    await page.waitForURL(/columns=interest%2Cvolume|columns=interest,volume/);
    await page.getByRole("button", { name: "Columns · 2" }).waitFor();
    const headers = await table(page).locator("thead th").allTextContents();
    assert.deepEqual(headers.slice(-3), ["Interest", "Volume", "Actions"]);
    const adams = table(page).locator("tr", { hasText: "Adams" });
    assert.deepEqual((await adams.locator("td").allTextContents()).slice(-3, -1), ["Retail", "40"]);
    assert.deepEqual((await table(page).locator("tr", { hasText: "Clark" }).locator("td").allTextContents()).slice(-3, -1), ["—", "5"], "empty shows a dash");
    await snap(page, "columns-leads-1440");

    // Columns are not filters: clearing the filters keeps them.
    await page.getByRole("button", { name: "Archived", exact: true }).click();
    await page.getByRole("button", { name: "Clear filters" }).click();
    await page.waitForURL((url) => !url.searchParams.has("archived"));
    assert.ok(new URL(page.url()).searchParams.get("columns"), "columns kept");
    await page.context().close();
  });

  await t.test("sorting by a custom column goes through the query and keeps the quick filters", async () => {
    const page = await open();
    await page.goto(`${leadsUrl}?columns=interest,volume`);
    await table(page).getByRole("button", { name: "Volume" }).click();
    await page.waitForURL(/sort=custom\.volume/);
    assert.deepEqual(await shows(page, ["Brown", "Adams", "Clark"]), ["Brown", "Adams", "Clark"], "largest first");
    assert.equal(await table(page).locator("th", { hasText: "Volume" }).getAttribute("aria-sort"), "descending");
    await table(page).getByRole("button", { name: "Volume" }).click();
    await page.waitForURL(/direction=asc/);
    assert.deepEqual(await shows(page, ["Clark", "Adams", "Brown"]), ["Clark", "Adams", "Brown"]);
    // A quick filter still applies while sorted by a custom field.
    await page.getByRole("button", { name: "Contacted", exact: true }).click();
    await page.getByRole("heading", { name: "No leads match" }).waitFor();
    await page.getByRole("button", { name: "Contacted", exact: true }).click();
    assert.deepEqual(await shows(page, ["Clark", "Adams", "Brown"]), ["Clark", "Adams", "Brown"]);
    await page.context().close();
  });

  await t.test("the filter builder offers the workspace's fields with their choices", async () => {
    const page = await open();
    await page.goto(leadsUrl);
    await page.getByRole("button", { name: "Add filter", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Filter leads" });
    await dialog.getByRole("button", { name: "Add condition" }).first().waitFor();
    const fieldOptions = await optionsOf(page, dialog.getByLabel("Field 1", { exact: true }));
    assert.deepEqual(fieldOptions.slice(-3), ["Interest", "Volume", "Regions"], "custom fields after the built-in ones");
    await pick(page, dialog.getByLabel("Field 1", { exact: true }), "Regions");
    assert.deepEqual(await optionsOf(page, dialog.getByLabel("Condition 1", { exact: true })), ["is any of", "is not set", "is set"]);
    await pick(page, dialog.getByLabel("Field 1", { exact: true }), "Interest");
    await pick(page, dialog.getByLabel("Value 1", { exact: true }), "Wholesale");
    await dialog.getByRole("button", { name: "Apply filters" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.deepEqual(await shows(page, ["Brown"]), ["Brown"]);
    await page.getByRole("button", { name: "Add filter", exact: true }).waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Filters (1)" }).click();
    const again = page.getByRole("dialog", { name: "Filter leads" });
    await pick(page, again.getByLabel("Field 1", { exact: true }), "Volume");
    await pick(page, again.getByLabel("Condition 1", { exact: true }), "at least");
    await again.getByLabel("Value 1", { exact: true }).fill("10");
    await again.getByRole("button", { name: "Apply filters" }).click();
    await again.waitFor({ state: "detached" });
    assert.deepEqual(await shows(page, ["Adams", "Brown"], true), ["Adams", "Brown"]);
    await page.context().close();
  });

  await t.test("deals show their own column; a list without fields points to Settings", async () => {
    const page = await open();
    await page.goto(`${web.origin}/w/${ws.id}/deals?view=list&columns=po`);
    const deals = page.getByRole("region", { name: "Deals", exact: true });
    await deals.locator("th", { hasText: "PO number" }).waitFor();
    await deals.locator("td", { hasText: "PO-7" }).waitFor();
    await page.goto(`${web.origin}/w/${ws.id}/contacts`);
    await page.getByRole("button", { name: "Columns" }).click();
    await page.getByRole("menuitem", { name: "Add fields in Settings" }).waitFor();
    await page.keyboard.press("Escape");
    await page.context().close();
    const repPage = await open(rep);
    await repPage.goto(`${web.origin}/w/${ws.id}/companies`);
    await repPage.getByRole("button", { name: "Columns" }).click();
    await repPage.getByRole("menuitem", { name: "No fields of your own yet" }).waitFor();
    await repPage.context().close();
  });

  await t.test("390 px: stacked rows list the chosen columns and the page fits", async () => {
    const page = await open(owner, 390);
    await page.goto(`${leadsUrl}?columns=interest,regions`);
    const list = page.getByRole("list", { name: "Leads" });
    const brown = list.locator("li", { hasText: "Brown" });
    await brown.getByText("Interest:").waitFor();
    assert.match(await brown.textContent(), /Interest:\s*Wholesale/);
    assert.match(await brown.textContent(), /Regions:\s*North, South/);
    assert.ok(await fits(page), "fits at 390 px");
    await snap(page, "columns-leads-390");
    await page.context().close();
  });

  assert.deepEqual(errors, [], "no page errors");
});
