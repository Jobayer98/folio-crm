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

// TC-SOP-006 Browser, AC-SOP-014: the products page in every state, with the keyboard, by role, at 390 and 1440 px.
test("TC-SOP-006 products in Chromium", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_products_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const [owner, rep] = [await user("Amara Okafor"), await user("Hana Kobayashi")];
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const { rows: [{ currency }] } = await admin.query("select currency from workspaces where id = $1", [ws.id]);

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
  const page = await open(owner);
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const snap = async (name, on = page) => {
    if (shots) await on.screenshot({ path: join(shots, `products-${name}.png`) });
  };
  const address = `${web.origin}/w/${ws.id}/products`;
  const api = "**/api/v1/workspaces/*/products*";
  const table = page.getByRole("region", { name: "Products", exact: true });
  const dialog = page.getByRole("dialog");
  const names = () => table.locator("tbody .record-link").allTextContents();
  const shows = (...expected) =>
    page.waitForFunction((wanted) => [...document.querySelectorAll("tbody .record-link")].map((node) => node.textContent).join("|") === wanted, expected.join("|"));
  const money = (amount) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
  const focused = (locator) => locator.evaluate((node) => node === document.activeElement);
  const failing = (code, status) => (route) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code, message: "x", requestId: "req-products" } }) });

  await t.test("loading, failure with a retry, then the empty page", async () => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(api, async (route) => {
      await held;
      await failing("UNAVAILABLE", 503)(route);
    });
    await page.goto(address);
    await page.getByRole("status").getByText("Loading products").waitFor();
    assert.equal(await page.getByText("No products yet").count(), 0);
    await snap("loading-1440");
    release();
    await page.getByText("Reference: req-products").waitFor();
    await snap("error-1440");
    await page.unroute(api);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("heading", { name: "No products yet" }).waitFor();
    await snap("empty-1440");
    const crumbs = page.getByRole("navigation", { name: "Breadcrumb" });
    assert.match(await crumbs.textContent(), /Sales.*Products/);
  });

  await t.test("a product is added with the keyboard only; what is missing is named first", async () => {
    await page.getByRole("button", { name: "New product" }).first().focus();
    await page.keyboard.press("Enter");
    const name = dialog.getByLabel("Name");
    await name.waitFor();
    await name.focus();
    await page.keyboard.press("Enter");
    for (const message of ["Enter a name.", "Enter a SKU.", "Enter a price.", "Enter a unit, such as hour or box."]) await dialog.getByText(message).waitFor();
    assert.ok(await focused(name), "the first field in error has the focus");
    await snap("form-errors-1440");
    await page.keyboard.type("Cold-chain liner 40 cm, pre-folded");
    await page.keyboard.press("Tab");
    await page.keyboard.type("CCL-40");
    await page.keyboard.press("Tab");
    await page.keyboard.type("6.405");
    await page.keyboard.press("Tab");
    await dialog.getByText("at most 2 decimals").waitFor();
    await page.keyboard.type("liner");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Insulated liner for 40 cm shipping cartons.");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Ships in packs of 50.");
    await dialog.getByLabel(`Price (${currency})`).fill("6.4");
    await dialog.getByText("at most 2 decimals").waitFor({ state: "detached" });
    await snap("form-1440");
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    await page.getByText("Cold-chain liner 40 cm, pre-folded added.").waitFor();
    await shows("Cold-chain liner 40 cm, pre-folded");
    await table.getByRole("cell", { name: money(6.4), exact: true }).waitFor();
  });

  await t.test("a SKU that is taken is told at the field, and what was typed stays", async () => {
    await page.getByRole("button", { name: "New product" }).click();
    await dialog.getByLabel("Name").fill("Cold-chain liner 60 cm");
    await dialog.getByLabel("SKU").fill("ccl-40");
    await dialog.getByLabel("Price").fill("8.75");
    await dialog.getByLabel("Unit").fill("liner");
    await dialog.getByRole("button", { name: "Add product" }).click();
    await dialog.getByText("Another product, perhaps an archived one, already has this SKU.").waitFor();
    await page.waitForFunction(() => document.activeElement?.id === "product-sku");
    assert.equal(await dialog.getByLabel("Name").inputValue(), "Cold-chain liner 60 cm");
    await snap("sku-taken-1440");
    // Leaving by accident asks first.
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Keep editing" }).click();
    await dialog.getByLabel("SKU").fill("CCL-60");
    await page.route(api, failing("UNAVAILABLE", 503));
    await dialog.getByRole("button", { name: "Add product" }).click();
    await dialog.getByText("Reference: req-products").waitFor();
    await page.unroute(api);
    await dialog.getByRole("button", { name: "Add product" }).click();
    await dialog.waitFor({ state: "detached" });
    await shows("Cold-chain liner 40 cm, pre-folded", "Cold-chain liner 60 cm");
  });

  await t.test("editing starts from the name; a change by someone else is not overwritten", async () => {
    const link = table.getByRole("button", { name: "Cold-chain liner 60 cm", exact: true });
    await link.click();
    assert.equal(await dialog.getByLabel("Price").inputValue(), "8.75");
    await dialog.getByLabel("Price").fill("9");
    await admin.query("update products set version = version + 1, unit = 'piece' where sku = 'CCL-60'");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await dialog.getByText("Someone else changed this product, so nothing was saved.").waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await dialog.waitFor({ state: "detached" });
    assert.ok(await focused(link), "focus returns to the product");
    await table.getByRole("cell", { name: "piece", exact: true }).waitFor();
    await link.click();
    await dialog.getByLabel("Price").fill("9");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await page.getByText("Cold-chain liner 60 cm saved.").waitFor();
    await table.getByRole("cell", { name: money(9), exact: true }).waitFor();
  });

  await t.test("archive and restore with the keyboard", async () => {
    const menu = table.getByRole("button", { name: "Actions for Cold-chain liner 60 cm" });
    await menu.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Archive…" }).focus();
    await page.keyboard.press("Enter");
    const confirm = page.getByRole("alertdialog", { name: "Archive Cold-chain liner 60 cm?" });
    await confirm.waitFor();
    await snap("archive-1440");
    await page.keyboard.press("Escape");
    await confirm.waitFor({ state: "detached" });
    assert.ok(await focused(menu), "focus returns to the row's menu");
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Archive…" }).click();
    await confirm.getByRole("button", { name: "Archive product" }).click();
    await page.getByText("Product archived.").waitFor();
    await shows("Cold-chain liner 40 cm, pre-folded");
    await page.getByRole("button", { name: "Archived", exact: true }).click();
    await page.waitForURL(/status=archived/);
    await shows("Cold-chain liner 60 cm");
    await menu.click();
    await page.getByRole("menuitem", { name: "Restore…" }).click();
    await dialog.getByRole("button", { name: "Restore product" }).click();
    await page.getByText("Product restored.").waitFor();
    await page.getByRole("heading", { name: "No archived products" }).waitFor();
    await snap("no-archived-1440");
    await page.getByRole("button", { name: "Show active products" }).click();
    await shows("Cold-chain liner 40 cm, pre-folded", "Cold-chain liner 60 cm");
  });

  await t.test("search, sort and pages live in the address", async () => {
    for (const [sku, name, unit, price] of [["CB-4040", "Corrugated box 40 × 40 × 40 cm", "box", "1.85"], ["DES-HR", "Print design service", "hour", "85"], ["PRJ-1", "Warehouse fit-out, turnkey", "project", "1234567890123.45"]]) {
      await admin.query("insert into products (workspace_id, sku, name, unit, unit_price) values ($1, $2, $3, $4, $5)", [ws.id, sku, name, unit, price]);
    }
    await admin.query("update products set archived_at = now() where sku = 'CB-4040'");
    await page.goto(address);
    await table.getByRole("cell", { name: "$1,234,567,890,123.45" }).or(table.getByRole("cell", { name: /1,234,567,890,123\.45/ })).first().waitFor();
    await page.getByLabel("Search products").fill("des-");
    await page.waitForURL(/q=des-/);
    await shows("Print design service");
    await page.getByLabel("Search products").fill("nothing like it");
    await page.getByRole("heading", { name: "No products match “nothing like it”" }).waitFor();
    await snap("no-match-1440");
    await page.getByRole("button", { name: "Clear search" }).click();
    await page.getByRole("button", { name: "Price", exact: true }).click();
    await page.waitForURL(/sort=unitPrice/);
    await shows("Cold-chain liner 40 cm, pre-folded", "Cold-chain liner 60 cm", "Print design service", "Warehouse fit-out, turnkey");
    await page.getByRole("button", { name: "All", exact: true }).click();
    await page.waitForURL(/status=all/);
    assert.equal((await names()).length > 0, true);
    await table.getByText("Archived", { exact: true }).waitFor();
    await snap("data-1440");
    await page.goBack();
    await page.waitForFunction(() => !location.search.includes("status=all"));
    await shows("Cold-chain liner 40 cm, pre-folded", "Cold-chain liner 60 cm", "Print design service", "Warehouse fit-out, turnkey");
    await admin.query("insert into products (workspace_id, sku, name, unit, unit_price) select $1, 'BULK-' || n, 'Zed ' || lpad(n::text, 2, '0'), 'box', n from generate_series(1, 20) n", [ws.id]);
    await page.goto(`${address}?page=9&sort=nonsense`);
    await page.getByText("Showing 21–24 of 24").waitFor();
    await admin.query("update products set archived_at = now() where sku like 'BULK-%'");
  });

  await t.test("a failed refresh keeps the list", async () => {
    await page.goto(address);
    await shows("Cold-chain liner 40 cm, pre-folded", "Cold-chain liner 60 cm", "Print design service", "Warehouse fit-out, turnkey");
    await page.route(api, (route) => (route.request().method() === "GET" ? failing("UNAVAILABLE", 503)(route) : route.continue()));
    await table.getByRole("button", { name: "Actions for Cold-chain liner 60 cm" }).click();
    await page.getByRole("menuitem", { name: "Archive…" }).click();
    await page.getByRole("button", { name: "Archive product" }).click();
    await page.getByText("Reference: req-products").waitFor();
    assert.equal((await names()).length, 4);
    await page.unroute(api);
    await admin.query("update products set archived_at = null where sku = 'CCL-60'");
  });

  await t.test("a Rep reads the catalog and the whole description, and is offered no change", async () => {
    const theirs = await open(rep);
    await theirs.goto(address);
    const theirTable = theirs.getByRole("region", { name: "Products", exact: true });
    await theirTable.getByRole("button", { name: "Cold-chain liner 40 cm, pre-folded" }).click();
    const details = theirs.getByRole("dialog", { name: "Cold-chain liner 40 cm, pre-folded" });
    await details.getByText("Ships in packs of 50.").waitFor();
    assert.equal(await details.getByRole("textbox").count(), 0);
    await snap("details-1440", theirs);
    await theirs.keyboard.press("Escape");
    await details.waitFor({ state: "detached" });
    assert.equal(await theirs.getByRole("button", { name: /^(New product|Actions for)/ }).count(), 0);
    await theirs.context().close();
  });

  await t.test("AC-SOP-014 on a phone: stacked rows, a full-page form, nothing wider than the screen", async () => {
    const phone = await open(owner, 390);
    const fits = async (label) => assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${label} fits`);
    await phone.goto(address);
    const rows = phone.getByRole("list", { name: "Products", exact: true });
    await rows.getByRole("listitem").nth(3).waitFor();
    await fits("list");
    await snap("data-390", phone);
    await rows.getByRole("button", { name: "Cold-chain liner 40 cm, pre-folded", exact: true }).click();
    await phone.getByRole("dialog").getByLabel("Name").waitFor();
    await fits("form");
    await snap("form-390", phone);
    await phone.getByRole("dialog").getByLabel("Description").fill("Folded flat.");
    await phone.getByRole("dialog").getByRole("button", { name: "Save changes" }).click();
    await phone.getByText("Cold-chain liner 40 cm, pre-folded saved.").waitFor();
    await phone.goto(`${address}?q=zzz`);
    await phone.getByRole("heading", { name: "No products match “zzz”" }).waitFor();
    await fits("no match");
    await snap("no-match-390", phone);
    await phone.context().close();
  });

  await t.test("the audit log names what happened", async () => {
    await page.goto(`${web.origin}/w/${ws.id}/settings/audit`);
    await page.getByText("Archived a product").first().waitFor();
    await page.getByText("Added a product").first().waitFor();
  });

  assert.deepEqual(errors, [], "no page errors");
});
