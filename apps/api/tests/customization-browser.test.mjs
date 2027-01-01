import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { pick } from "./controls.mjs";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-CFG-001 (UI part) and TC-CFG-004 (UI part): Settings → Customization, and the pick lists in lead and company
// forms, lists and record pages. AC-CFG-001, AC-CFG-002, AC-CFG-003, AC-CFG-016, AC-CFG-017.
test("TC-CFG-001 pick lists in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_customization_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  await admin.query("insert into companies (workspace_id, name) values ($1, 'Blank Ltd')", [ws.id]);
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
  const sources = (page) => page.getByRole("region", { name: "Lead sources" });
  const stages = (page) => page.getByRole("region", { name: "Lifecycle stages" });
  const toast = (page, text) => page.getByRole("status").filter({ hasText: text }).waitFor();

  await t.test("an Owner sees both lists from the Settings tab", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/settings`);
    await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Customization" }).click();
    await page.waitForURL(settings);
    await sources(page).getByRole("list", { name: "Lead sources" }).getByText("Social media").waitFor();
    assert.equal(await sources(page).getByRole("list", { name: "Lead sources" }).locator("> li").count(), 10);
    assert.equal(await stages(page).getByRole("list", { name: "Lifecycle stages" }).locator("> li").count(), 3);
    await snap(page, "customization-1440");
    await page.context().close();
  });

  await t.test("AC-CFG-001 add with a suggested key, rename and reorder by keyboard", async () => {
    const page = await open(owner);
    await page.goto(settings);
    const section = sources(page);
    await section.getByLabel("New source").fill("Packaging Expo 2026");
    assert.equal(await section.getByLabel("Key", { exact: true }).inputValue(), "PACKAGING_EXPO_2026");
    await section.getByLabel("Key", { exact: true }).fill("expo_2026");
    assert.equal(await section.getByLabel("Key", { exact: true }).inputValue(), "EXPO_2026");
    await section.getByRole("button", { name: "Add source" }).click();
    await toast(page, "“Packaging Expo 2026” added to lead sources.");
    const list = section.getByRole("list", { name: "Lead sources" });
    await list.locator("> li").nth(10).getByText("Packaging Expo 2026").waitFor();
    assert.equal(await section.getByLabel("New source").inputValue(), "", "the form starts again");

    // The same label again is refused on the field, and nothing is added.
    await section.getByLabel("New source").fill("packaging expo 2026");
    await section.getByRole("button", { name: "Add source" }).click();
    await section.getByText("Use a label no other active option has.").waitFor();
    assert.equal(await list.locator("> li").count(), 11);
    // An empty label is caught before any request.
    await section.getByLabel("New source").fill("   ");
    await section.getByRole("button", { name: "Add source" }).click();
    await section.getByText("Enter a label.").waitFor();
    await section.getByLabel("New source").fill("");

    // Move up by keyboard: focus the button and press Enter.
    const up = section.getByRole("button", { name: "Move Packaging Expo 2026 up" });
    await up.focus();
    await page.keyboard.press("Enter");
    await toast(page, "Packaging Expo 2026 moved to position 10.");
    await list.locator("> li").nth(9).getByText("Packaging Expo 2026").waitFor();

    await section.getByRole("button", { name: "Actions for Packaging Expo 2026" }).click();
    await page.getByRole("menuitem", { name: "Rename…" }).click();
    const dialog = page.getByRole("dialog", { name: "Rename Packaging Expo 2026" });
    await dialog.getByText("The key EXPO_2026 stays the same").waitFor();
    await dialog.getByLabel("Label").fill("Expo 2026");
    await dialog.getByRole("button", { name: "Save label" }).click();
    await toast(page, "Renamed to “Expo 2026”.");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await hasFocus(page.getByRole("button", { name: "Actions for Expo 2026", exact: true })), true, "focus returns to the menu");
    await snap(page, "customization-added");
    await page.context().close();
  });

  await t.test("AC-CFG-002 archive and restore; the last stage cannot be archived", async () => {
    const page = await open(owner);
    await page.goto(settings);
    const section = sources(page);
    await section.getByRole("button", { name: "Actions for Partner" }).click();
    await page.getByRole("menuitem", { name: "Archive…" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Archive Partner?" });
    await confirm.getByRole("button", { name: "Archive option" }).click();
    await toast(page, "“Partner” archived. Records that hold it keep it.");
    await section.getByText("Archived lead sources (1)").click();
    await section.getByRole("button", { name: "Restore" }).click();
    await toast(page, "“Partner” restored as the last option.");
    assert.equal(await section.getByText("Archived lead sources").count(), 0);

    const stageList = stages(page);
    for (const label of ["Prospect", "Customer"]) {
      await stageList.getByRole("button", { name: `Actions for ${label}` }).click();
      await page.getByRole("menuitem", { name: "Archive…" }).click();
      await page.getByRole("alertdialog", { name: `Archive ${label}?` }).getByRole("button", { name: "Archive option" }).click();
      await page.getByRole("alertdialog").waitFor({ state: "detached" });
    }
    await stageList.getByRole("button", { name: "Actions for Former customer" }).click();
    await page.getByRole("menuitem", { name: "Archive…" }).click();
    const last = page.getByRole("alertdialog", { name: "Archive Former customer?" });
    await last.getByRole("button", { name: "Archive option" }).click();
    await last.getByText("A list keeps at least one active option. Add or restore another first.").waitFor();
    await last.getByRole("button", { name: "Cancel" }).click();
    await stageList.getByText("Archived lifecycle stages (2)").click();
    for (const label of ["Prospect", "Customer"]) {
      await stageList.getByRole("listitem").filter({ hasText: label }).getByRole("button", { name: "Restore" }).click();
      await toast(page, `“${label}” restored as the last option.`);
    }
    await stageList.getByText("Archived lifecycle stages").waitFor({ state: "detached" });
    await page.context().close();
  });

  await t.test("AC-CFG-003 a Rep has no tab and no controls", async () => {
    const page = await open(rep);
    await page.goto(`${web.origin}/w/${ws.id}/settings`);
    await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "General" }).waitFor();
    assert.equal(await page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Customization" }).count(), 0);
    await page.goto(settings);
    await sources(page).getByText("Social media").waitFor();
    assert.equal(await page.getByRole("button", { name: /Move .* up/ }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Add source" }).count(), 0);
    await page.context().close();
  });

  await t.test("AC-CFG-016 and AC-CFG-017 the lists feed lead and company forms, filters and pages", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/leads`);
    await page.getByRole("button", { name: "New lead" }).first().click();
    const form = page.getByRole("dialog", { name: "New lead" });
    await form.getByLabel("Last name").fill("Ellis");
    await form.getByLabel("Email").fill("ellis@example.com");
    await pick(page, form.getByLabel("Source"), "Expo 2026");
    await form.getByRole("button", { name: "Create lead" }).click();
    await page.getByText("Source: Expo 2026").waitFor();

    await page.goto(`${web.origin}/w/${ws.id}/companies`);
    await page.getByRole("button", { name: "New company" }).first().click();
    const company = page.getByRole("dialog", { name: "New company" });
    await company.getByLabel("Name").fill("Acme Packaging");
    await pick(page, company.getByLabel("Lifecycle stage"), "Customer");
    await company.getByRole("button", { name: "Create company" }).click();
    await page.getByRole("term").filter({ hasText: "Lifecycle stage" }).waitFor();
    await page.getByRole("definition").filter({ hasText: "Customer" }).first().waitFor();

    await page.goto(`${web.origin}/w/${ws.id}/companies`);
    await page.getByRole("cell", { name: "Customer" }).waitFor();
    await pick(page, page.getByLabel("Lifecycle stage"), "No stage");
    await page.waitForURL(/lifecycleStage=none/);
    await page.getByRole("link", { name: "Acme Packaging" }).first().waitFor({ state: "detached" });
    await page.getByRole("link", { name: "Blank Ltd" }).first().waitFor();
    await snap(page, "companies-stage-filter");

    // A company holding an archived stage shows it as archived, and its edit form keeps it.
    const { rows: [set] } = await admin.query("select id from option_sets where workspace_id = $1 and purpose = 'LIFECYCLE_STAGE'", [ws.id]);
    await admin.query("update option_set_options set archived_at = now(), version = version + 1 where workspace_id = $1 and option_set_id = $2 and key = 'CUSTOMER'", [ws.id, set.id]);
    await page.goto(`${web.origin}/w/${ws.id}/companies`);
    await page.getByRole("cell", { name: "Customer (archived)" }).waitFor();
    await page.getByRole("link", { name: "Acme Packaging" }).first().click();
    await page.getByRole("definition").filter({ hasText: "Customer (archived)" }).first().waitFor();
    await page.getByRole("button", { name: "Edit" }).first().click();
    const edit = page.getByRole("dialog", { name: "Edit company" });
    assert.match(await edit.getByLabel("Lifecycle stage").textContent(), /Customer \(archived\)/);
    await edit.getByLabel("Industry").fill("Packaging");
    await edit.getByRole("button", { name: "Save changes" }).click();
    await edit.waitFor({ state: "detached" });
    const { rows: [kept] } = await admin.query("select lifecycle_stage, industry from companies where name = 'Acme Packaging'");
    assert.deepEqual(kept, { lifecycle_stage: "CUSTOMER", industry: "Packaging" });
    await page.context().close();
  });

  await t.test("390 px, loading and a failed load", async () => {
    const page = await open(owner, 390);
    await page.goto(settings);
    await sources(page).getByText("Social media").waitFor();
    assert.ok(await fits(page), "no sideways scroll at 390 px");
    await snap(page, "customization-390");
    await page.context().close();

    const failing = await open(owner);
    await failing.route("**/option-sets?**", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "Service temporarily unavailable.", requestId: randomUUID() } }),
      }),
    );
    await failing.goto(settings);
    await failing.getByRole("button", { name: "Try again" }).waitFor();
    await failing.unroute("**/option-sets?**");
    await failing.getByRole("button", { name: "Try again" }).click();
    await sources(failing).getByText("Social media").waitFor();
    await failing.context().close();
  });

  assert.deepEqual(errors, []);
});
