import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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

// TC-CFG-007 (fields part) AC-CFG-018: Settings → Customization → Fields with loading, empty, error and success
// states at 390 and 1440 px, keyboard only.
test("TC-CFG-007 custom fields in Settings in Chromium", async (t) => {
  const { user, workspace, cleanup } = await startStack(t, "folio_customization_fields_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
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
  const settings = `${web.origin}/w/${ws.id}/settings/customization`;
  const section = (page) => page.getByRole("region", { name: "Fields" });
  const toast = (page, text) => page.getByRole("status").filter({ hasText: text }).waitFor();
  const rows = (page) => section(page).getByRole("list", { name: "Fields on leads" }).locator("> li");

  await t.test("empty state, then a text field created by keyboard only", async () => {
    const page = await open(owner);
    await page.goto(settings);
    await section(page).getByText("No fields of your own on leads yet").waitFor();
    await snap(page, "fields-empty");
    await section(page).getByRole("button", { name: "New field" }).focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "New field on leads" });
    await dialog.getByLabel("Label").waitFor();
    assert.equal(await page.evaluate(() => document.activeElement?.id), "field-label", "focus starts on the label");
    await page.keyboard.type("Trade fair badge");
    assert.equal(await dialog.getByLabel("Key", { exact: true }).inputValue(), "trade_fair_badge");
    await dialog.getByLabel("Help text").fill("The number printed on the visitor's badge.");
    await dialog.getByRole("checkbox", { name: "Required" }).focus();
    await page.keyboard.press("Space");
    await dialog.getByRole("button", { name: "Create field" }).focus();
    await page.keyboard.press("Enter");
    await toast(page, "Field “Trade fair badge” added to leads.");
    await rows(page).first().getByText("Trade fair badge").waitFor();
    await rows(page).first().getByText("Required").waitFor();
    await page.context().close();
  });

  await t.test("a number and a pick list field; errors stay on their inputs", async () => {
    const page = await open(owner);
    await page.goto(settings);
    await section(page).getByRole("button", { name: "New field" }).click();
    const dialog = page.getByRole("dialog", { name: "New field on leads" });
    // Nothing typed: the label is required, and nothing is sent.
    await dialog.getByRole("button", { name: "Create field" }).click();
    await dialog.getByText("Enter a label.").waitFor();
    // A built-in label is refused before saving.
    await dialog.getByLabel("Label").fill("Email");
    await dialog.getByRole("button", { name: "Create field" }).click();
    await dialog.getByText("A built-in field already has this label.").waitFor();
    // The same key as an existing field is refused by the server on the key.
    await dialog.getByLabel("Label").fill("Monthly volume");
    await dialog.getByLabel("Key", { exact: true }).fill("trade_fair_badge");
    await dialog.getByRole("radio", { name: /^Number/ }).check();
    await dialog.getByRole("button", { name: "Create field" }).click();
    await dialog.getByText("Use a key this record type has never had.").waitFor();
    await dialog.getByLabel("Key", { exact: true }).fill("monthly_volume");
    await dialog.getByRole("button", { name: "Create field" }).click();
    await toast(page, "Field “Monthly volume” added to leads.");
    await rows(page).nth(1).getByText("Number (0 decimals)").waitFor();

    await section(page).getByRole("button", { name: "New field" }).click();
    const pick = page.getByRole("dialog", { name: "New field on leads" });
    await pick.getByLabel("Label").fill("Packaging type");
    await pick.getByRole("radio", { name: /^Pick list/ }).check();
    await pick.getByLabel("Option 1 label").fill("Folding box");
    assert.equal(await pick.getByLabel("Option 1 key").inputValue(), "FOLDING_BOX");
    await pick.getByRole("button", { name: "Add option" }).click();
    await pick.getByLabel("Option 2 label").fill("folding box");
    await pick.getByRole("button", { name: "Create field" }).click();
    await pick.getByText("Give each option its own key.").waitFor();
    await pick.getByLabel("Option 2 label").fill("Bag");
    await pick.getByRole("button", { name: "Create field" }).click();
    await toast(page, "Field “Packaging type” added to leads.");
    await rows(page).nth(2).getByText("Pick list (2 options)").waitFor();
    await snap(page, "fields-1440");
    await page.context().close();
  });

  await t.test("edit, options, reorder, archive and restore", async () => {
    const page = await open(owner);
    await page.goto(settings);
    await section(page).getByRole("button", { name: "Actions for Monthly volume" }).click();
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    const edit = page.getByRole("dialog", { name: "Edit Monthly volume" });
    await edit.getByText("Key monthly_volume · Number (0 decimals). The key and type cannot change.").waitFor();
    await edit.getByLabel("Label").fill("Monthly order volume");
    await edit.getByRole("button", { name: "Save field" }).click();
    await toast(page, "Field “Monthly order volume” saved.");
    await edit.waitFor({ state: "detached" });
    assert.equal(await hasFocus(page.getByRole("button", { name: "Actions for Monthly order volume", exact: true })), true);

    await section(page).getByRole("button", { name: "Actions for Packaging type" }).click();
    await page.getByRole("menuitem", { name: "Options…" }).click();
    const options = page.getByRole("dialog", { name: "Options of Packaging type" });
    await options.getByLabel("New option").fill("Crate");
    await options.getByRole("button", { name: "Add option" }).click();
    await options.getByRole("list", { name: "Options" }).getByText("Position 3: Crate").waitFor();
    await options.getByRole("button", { name: "Done" }).click();
    await rows(page).nth(2).getByText("Pick list (3 options)").waitFor();

    const down = section(page).getByRole("button", { name: "Move Trade fair badge down" });
    await down.focus();
    await page.keyboard.press("Enter");
    await toast(page, "Trade fair badge moved to position 2.");
    await rows(page).nth(1).getByText("Trade fair badge").waitFor();

    await section(page).getByRole("button", { name: "Actions for Trade fair badge" }).click();
    await page.getByRole("menuitem", { name: "Archive…" }).click();
    await page.getByRole("alertdialog", { name: "Archive Trade fair badge?" }).getByRole("button", { name: "Archive field" }).click();
    await toast(page, "“Trade fair badge” archived. Its values are kept.");
    await section(page).getByText("Archived fields (1)").click();
    await section(page).getByRole("button", { name: "Restore" }).click();
    await toast(page, "“Trade fair badge” restored as the last field.");
    await rows(page).last().getByText("Trade fair badge").waitFor();

    // Each record type has its own fields.
    await section(page).getByRole("button", { name: "Deals" }).click();
    await section(page).getByText("No fields of your own on deals yet").waitFor();
    await page.context().close();
  });

  await t.test("a Rep sees the fields without controls", async () => {
    const page = await open(rep);
    await page.goto(settings);
    await rows(page).first().waitFor();
    assert.equal(await section(page).getByRole("button", { name: "New field" }).count(), 0);
    assert.equal(await section(page).getByRole("button", { name: /^Actions for/ }).count(), 0);
    await page.context().close();
  });

  await t.test("390 px, loading and a failed load", async () => {
    const page = await open(owner, 390);
    await page.goto(settings);
    await rows(page).first().waitFor();
    assert.ok(await fits(page), "no sideways scroll at 390 px");
    await snap(page, "fields-390");
    await section(page).getByRole("button", { name: "New field" }).click();
    await page.getByRole("dialog", { name: "New field on leads" }).getByLabel("Label").waitFor();
    assert.ok(await fits(page), "the dialog fits at 390 px");
    await snap(page, "fields-dialog-390");
    await page.context().close();

    const slow = await open(owner);
    let release;
    const held = new Promise((resolve) => {
      release = resolve;
    });
    await slow.route("**/custom-fields?**", async (route) => {
      await held;
      await route.continue();
    });
    await slow.goto(settings);
    await section(slow).locator("[aria-busy=true]").waitFor();
    await section(slow).getByRole("status").filter({ hasText: "Loading fields" }).waitFor({ state: "attached" });
    release();
    await rows(slow).first().waitFor();
    await slow.unroute("**/custom-fields?**");
    await slow.route("**/custom-fields?**", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId: randomUUID() } }),
      }),
    );
    await section(slow).getByRole("button", { name: "Contacts" }).click();
    await section(slow).getByRole("button", { name: "Try again" }).waitFor();
    await slow.unroute("**/custom-fields?**");
    await section(slow).getByRole("button", { name: "Try again" }).click();
    await section(slow).getByText("No fields of your own on contacts yet").waitFor();
    await slow.context().close();
  });

  assert.deepEqual(errors, []);
});
