import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startConsole } from "./operator-stack.mjs";
import { BUILT_MODULES, sellPlan, subscribeTo } from "./plan-rows.mjs";
import { hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [390, 768, 1024, 1440];
const DAY = 86_400_000;
const REASON = "Agreed in the release meeting";

// TC-OPS-019, the module and flag pages in Chromium. What the server decides is tested in operator-features.
test("TC-OPS-019 modules and feature flags in the platform admin", async (t) => {
  process.env.BILLING_ENABLED = "true";
  t.after(() => {
    delete process.env.BILLING_ENABLED;
  });
  const { admin, adminOrigin, operator, user, workspace, count, cleanup } = await startConsole(t, "folio_operator_features_ui_test", {
    web: true,
    beforeApp: async ({ admin: db }) => {
      await sellPlan(db, { code: "all", name: "Everything", price: 4900, isDefault: true, entitlements: { seats: 50 }, modules: BUILT_MODULES });
      await sellPlan(db, { code: "basic", name: "Basic", price: 900, entitlements: { seats: 5 }, modules: ["contacts", "leads"] });
    },
  });
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  async function open(who) {
    const context = await chrome.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    await context.addCookies([...who.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    return page;
  }
  const ready = (page) => page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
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
  /** Confirms the open dialog with a reason once the effect is counted. */
  async function confirm(page, label) {
    const dialog = dialogOf(page);
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: label, exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
  }
  const manager = await operator("Operations Admin", "Mona Manager");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  const seller = await operator("Billing Admin", "Bea Billing");
  const olga = await user("Olga Owner");
  const businesses = {};
  for (const [name, plan] of [["Northwind Studio", "all"], ["Harbor Legal", "all"], ["Cedar Dental", "all"], ["Smallville Print", "basic"]]) {
    const { id } = await workspace(name, [{ user: olga, role: "OWNER" }]);
    await subscribeTo(admin, id, plan, "ACTIVE", { seats: 4, period: new Date(Date.now() + 20 * DAY) });
    businesses[name] = id;
  }

  await t.test("a viewer reads the modules and changes nothing", async () => {
    const page = await open(viewer);
    await go(page, "/overview");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Modules & Features" }).click();
    await page.waitForURL(/\/modules$/);
    // Other modules name this one among what they need, so its row is found by its link.
    const deals = page.locator("tbody tr").filter({ has: page.getByRole("link", { name: "Deals & Pipelines" }) });
    await deals.waitFor();
    assert.match(await deals.textContent(), /deals.*Generally available.*Contacts & Companies.*Everything.*3/s);
    await everyWidth(page, "modules");
    await page.getByRole("searchbox", { name: "Search modules" }).fill("lead_");
    await deals.waitFor({ state: "hidden" });
    await row(page, "lead_capture").waitFor();
    await page.getByRole("combobox", { name: "Availability" }).selectOption("PLANNED");
    await page.getByRole("heading", { name: "No module matches" }).waitFor();
    await button(page, "Show all modules").click();
    await button(page, "Actions for Leads").press("Enter");
    assert.ok(await hasFocus(page.getByRole("menuitem", { name: "View module" })), "the keyboard starts at the first action");
    assert.equal(await page.getByRole("menuitem", { name: "Change availability" }).count(), 0);
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/modules\/leads$/);
    await page.getByRole("heading", { name: /^Leads/, level: 1 }).waitFor();
    assert.equal(await button(page, "Change availability").count(), 0);
    for (const path of ["/modules/unknown", "/flags/00000000-0000-4000-8000-000000000000", "/flags/nothing"]) {
      await go(page, path);
      await page.getByRole("heading", { name: /not found/i }).waitFor();
    }
    await go(page, "/flags");
    await page.getByRole("heading", { name: "No flags yet" }).waitFor();
    assert.equal(await button(page, "Create flag").count(), 0);
    await page.context().close();
  });

  await t.test("a role without features.view sees neither the pages nor the links", async () => {
    const page = await open(seller);
    for (const path of ["/modules", "/modules/leads", "/flags"]) {
      await go(page, path);
      await page.getByRole("heading", { name: "Access denied" }).waitFor();
    }
    assert.equal(await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: /Modules|Flags/ }).count(), 0);
    await page.context().close();
  });

  await t.test("AC-OPS-068 a module is planned and brought back, with what goes with it said first", async () => {
    const page = await open(manager);
    await go(page, "/modules/leads");
    await button(page, "Change availability").click();
    const dialog = dialogOf(page);
    await dialog.getByRole("button", { name: "Change availability" }).click();
    await dialog.getByText("Choose a different availability.").waitFor();
    await dialog.getByText("Write at least 10 characters.").waitFor();
    await dialog.getByRole("radio", { name: /Planned/ }).check();
    await dialog.getByText("4 businesses lose it now. What they saved is kept.").waitFor();
    await dialog.getByText(/What needs it goes too: .*Dashboard & Reports/).waitFor();
    await everyWidth(page, "module-availability");
    await confirm(page, "Change availability");
    await page.locator("main").getByText("Planned", { exact: true }).first().waitFor();
    await page.getByText("Generally available → Planned").waitFor();
    await page.getByText(REASON).waitFor();
    assert.equal(await count("select count(*) from platform_modules where key = 'leads' and availability = 'PLANNED'"), 1);
    await everyWidth(page, "module");
    await button(page, "Change availability").click();
    await dialog.getByRole("radio", { name: /Generally available/ }).check();
    // Someone else is faster: it says so and keeps what was typed.
    await admin.query("update platform_modules set version = version + 1 where key = 'leads'");
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: "Change availability" }).click();
    await dialog.getByRole("alert").waitFor();
    assert.equal(await dialog.getByLabel("Reason").inputValue(), REASON);
    await dialog.getByRole("button", { name: "Change availability" }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.getByText("Planned → Generally available").waitFor();
    await go(page, "/modules/marketing");
    await page.getByText("This module is not built yet.").waitFor();
    assert.equal(await button(page, "Change availability").count(), 0);
    await page.context().close();
  });

  await t.test("BR-OPS-031 a flag is created with the keyboard, off everywhere", async () => {
    const page = await open(manager);
    await go(page, "/flags");
    await button(page, "Create flag").click();
    const dialog = dialogOf(page);
    await dialog.getByRole("button", { name: "Create flag" }).click();
    for (const name of ["Name", "Key", "What it releases"]) assert.equal(await dialog.getByRole("textbox", { name }).getAttribute("aria-invalid"), "true", name);
    assert.equal(await dialog.getByRole("combobox", { name: "Module" }).getAttribute("aria-invalid"), "true");
    await everyWidth(page, "flag-new");
    await dialog.getByRole("textbox", { name: "Name" }).fill("3 New lead board!");
    assert.equal(await dialog.getByRole("textbox", { name: "Key" }).inputValue(), "new_lead_board");
    await dialog.getByRole("textbox", { name: "Key" }).fill("Lead-Board");
    await dialog.getByRole("textbox", { name: "Name" }).fill("New lead board");
    assert.equal(await dialog.getByRole("textbox", { name: "Key" }).inputValue(), "Lead-Board", "a key of one's own stays");
    await dialog.getByRole("combobox", { name: "Module" }).selectOption("leads");
    await dialog.getByRole("textbox", { name: "What it releases" }).fill("Leads as a board");
    await dialog.getByRole("textbox", { name: "Name" }).press("Enter");
    assert.equal(await dialog.getByRole("textbox", { name: "Key" }).getAttribute("aria-invalid"), "true");
    await dialog.getByRole("textbox", { name: "Key" }).fill("lead_board");
    await dialog.getByRole("textbox", { name: "Key" }).press("Enter");
    await page.waitForURL(/\/flags\/[0-9a-f-]{36}$/);
    await page.getByRole("heading", { name: "New lead board" }).waitFor();
    assert.equal(await page.getByRole("switch", { name: "On in production" }).isChecked(), false);
    // The same key again is refused at its field.
    await go(page, "/flags");
    await button(page, "Create flag").click();
    await dialog.getByRole("textbox", { name: "Name" }).fill("Lead board");
    await dialog.getByRole("combobox", { name: "Module" }).selectOption("leads");
    await dialog.getByRole("textbox", { name: "What it releases" }).fill("Again");
    await dialog.getByRole("button", { name: "Create flag" }).click();
    await dialog.getByText("Another flag has this key.").waitFor();
    await page.context().close();
  });

  const { rows: [flag] } = await admin.query("select id from feature_flags where key = 'lead_board'");
  await t.test("AC-OPS-069, 071 the rollout says who gains and loses before it changes", async () => {
    const page = await open(manager);
    await go(page, `/flags/${flag.id}`);
    const toggle = page.getByRole("switch", { name: "On in production" });
    await toggle.focus();
    await page.keyboard.press("Space");
    await dialogOf(page).getByText("Production: 0 businesses have it, as now.").waitFor();
    await dialogOf(page).getByText("The rollout is 0%.").waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await toggle.isChecked(), false, "the switch moves only after the change");
    await toggle.click();
    await confirm(page, "Turn on");
    await page.waitForFunction(() => document.querySelector('[role="switch"]')?.checked);
    const slider = page.getByRole("slider", { name: "Percentage of businesses" });
    assert.equal(await button(page, "Save rollout").isDisabled(), true);
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await slider.inputValue(), "5");
    await page.keyboard.press("End");
    await page.getByText("4 of 4 would have it (now 0).").waitFor();
    await everyWidth(page, "flag-rollout");
    await button(page, "Save rollout").click();
    await dialogOf(page).getByText("Production: 0 → 4 businesses have it (4 gain it).").waitFor();
    await dialogOf(page).getByText("Staging: 0 businesses have it, as now.").waitFor();
    await everyWidth(page, "flag-dialog");
    await confirm(page, "Change rollout");
    await page.getByText("4 of 4 active businesses have it now.").waitFor();
    await page.getByText("Production rollout 0% → 100%").waitFor();
    await button(page, "Staging").click();
    await page.getByText("0 of 4 active businesses have it now.").waitFor();
    assert.equal(await page.getByRole("switch", { name: "On in staging" }).isChecked(), false);
    await page.context().close();
  });

  await t.test("AC-OPS-070 a rule for one business, the check, and off everywhere", async () => {
    const page = await open(manager);
    await go(page, `/flags/${flag.id}`);
    await button(page, "Add rule").click();
    const dialog = dialogOf(page);
    await dialog.getByRole("radio", { name: "Cedar Dental" }).waitFor();
    await dialog.getByRole("button", { name: "Add rule" }).click();
    await dialog.getByText("Choose a business.", { exact: true }).waitFor();
    await dialog.getByRole("searchbox", { name: "Find a business" }).fill("harbor");
    await dialog.getByRole("radio", { name: "Cedar Dental" }).waitFor({ state: "hidden" });
    await dialog.getByRole("radio", { name: "Harbor Legal" }).check();
    await dialog.getByRole("radio", { name: /Always off/ }).check();
    await dialog.getByText("Production: 4 → 3 businesses have it (1 loses it).").waitFor();
    await everyWidth(page, "flag-rule");
    await confirm(page, "Add rule");
    await panel(page, "Rules for single businesses").getByText("Harbor Legal").waitFor();
    const check = panel(page, "Check a business");
    await check.getByRole("radio", { name: "Harbor Legal" }).check();
    await check.getByText("Off for Harbor Legal.").waitFor();
    await check.getByText("A rule keeps it always off for this business.").waitFor();
    await check.getByRole("radio", { name: "Northwind Studio" }).check();
    await check.getByText("On for Northwind Studio.").waitFor();
    await everyWidth(page, "flag");
    await button(page, "Turn off everywhere").click();
    await dialog.getByText("Production: 3 → 0 businesses have it (3 lose it).").waitFor();
    await confirm(page, "Turn off everywhere");
    await page.getByText("Off everywhere.", { exact: true }).waitFor();
    await check.getByText("The global switch is off.").waitFor();
    await everyWidth(page, "flag-off");
    await button(page, "Turn global switch on").click();
    await confirm(page, "Turn on");
    await page.getByText("3 of 4 active businesses have it now.").waitFor();
    await button(page, "Remove the rule for Harbor Legal").click();
    await dialog.getByText("Production: 3 → 4 businesses have it (1 gains it).").waitFor();
    await confirm(page, "Remove rule");
    await page.getByText("Every business follows the rollout.").waitFor();
    await page.getByText("Harbor Legal: rule removed").waitFor();
    await page.context().close();
  });

  await t.test("nothing is confirmed while the effect is unknown, and failures say so", async () => {
    const page = await open(manager);
    await go(page, `/flags/${flag.id}`);
    await button(page, "Turn off everywhere").waitFor();
    await page.route("**/preview", (route) => route.abort());
    await button(page, "Turn off everywhere").click();
    const dialog = dialogOf(page);
    await dialog.getByText("The effect could not be counted.").waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Turn off everywhere" }).isDisabled(), true);
    await page.unroute("**/preview");
    await dialog.getByRole("button", { name: "Try again" }).click();
    await dialog.getByText("Production: 4 → 0 businesses have it (4 lose it).").waitFor();
    await page.keyboard.press("Escape");
    await page.route("**/operator/flags/**", (route) => route.abort());
    await page.reload();
    await page.getByRole("button", { name: "Try again" }).waitFor();
    await page.route("**/operator/modules", (route) => route.abort());
    await go(page, "/modules");
    await page.getByRole("button", { name: "Try again" }).waitFor();
    await page.context().close();
  });

  await t.test("a viewer sees the flag and its numbers, with nothing to press", async () => {
    const page = await open(viewer);
    await go(page, "/flags?state=ON");
    await row(page, "New lead board").waitFor();
    assert.match(await row(page, "New lead board").textContent(), /lead_board.*Leads.*On · 100%.*Off/s);
    await ready(page);
    await everyWidth(page, "flags");
    await row(page, "New lead board").getByRole("link").first().click();
    await page.getByText("4 of 4 active businesses have it now.").waitFor();
    assert.equal(await page.getByRole("switch", { name: "On in production" }).isDisabled(), true);
    assert.equal(await page.getByRole("slider").isDisabled(), true);
    for (const name of ["Turn off everywhere", "Add rule", "Save rollout"]) assert.equal(await button(page, name).count(), 0, name);
    await page.getByRole("link", { name: "Leads", exact: true }).click();
    await page.waitForURL(/\/modules\/leads$/);
    await panel(page, "Feature flags").getByText("On · 100%").waitFor();
    await go(page, "/audit");
    await page.getByText("Flag: set rollout").first().waitFor();
    await page.context().close();
  });

  assert.deepEqual(problems, []);
});
