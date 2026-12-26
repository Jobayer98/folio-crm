import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";
import { hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [390, 768, 1024, 1440];

// TC-OPS-019, the plan pages in Chromium. What the server does is tested in operator-plans.
test("TC-OPS-019 plans in the platform admin", async (t) => {
  const { admin, adminOrigin, operator, user, workspace, cleanup } = await startConsole(t, "folio_operator_plans_ui_test", { web: true });
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  async function open(who) {
    const context = await chrome.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", acceptDownloads: true });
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
  const field = (page, name) => page.getByRole("textbox", { name });
  const checks = (page) => page.getByRole("complementary", { name: "Checks" });
  const button = (page, name) => page.getByRole("button", { name, exact: true });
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

  const seller = await operator("Billing Admin", "Bea Billing");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  await admin.query("insert into operator_roles (name, description, permissions) values ('Coupons only', 'For this test', '{coupons.view}')");
  const cas = await operator("Coupons only", "Cas Lind");

  await t.test("without plans the pages say what to do", async () => {
    const page = await open(seller);
    await go(page, "/plans");
    await page.getByRole("heading", { name: "No plans yet" }).waitFor();
    await go(page, "/plans/new");
    await page.getByRole("heading", { name: "Set up the first plans" }).waitFor();
    await go(page, "/plans/compare");
    await page.getByRole("heading", { name: "Nothing to compare" }).waitFor();
    await page.context().close();
  });

  await sellPlan(admin, { code: "starter", name: "Starter", price: 1900, sample: true, isDefault: true, trialDays: 14, modules: ["contacts", "leads"], entitlements: { seats: 3 } });
  await sellPlan(admin, { code: "growth", name: "Growth", price: 4900, sample: true, trialDays: 14, modules: ["contacts", "leads", "deals", "activities", "files"], entitlements: { seats: 50, storage_bytes: 5 * 1024 ** 3 } });
  const olga = await user("Olga Owner");
  const north = await workspace("Northwind Studio", [{ user: olga, role: "OWNER" }]);
  await subscribeTo(admin, north.id, "growth", "ACTIVE", { seats: 4 });

  await t.test("the list shows, filters and exports plans, and a viewer changes nothing", async () => {
    const page = await open(viewer);
    await go(page, "/overview");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans & Packages" }).click();
    await page.waitForURL(/\/plans$/);
    await row(page, "Growth").waitFor();
    await ready(page);
    assert.match(await row(page, "Growth").textContent(), /growth.*v1.*Active.*Sample.*€49\.00.*Not sold.*14 days/s);
    assert.match(await row(page, "Starter").textContent(), /Default/);
    assert.equal(await page.getByRole("link", { name: "Create plan" }).count(), 0);
    await page.getByRole("button", { name: "Actions for Growth" }).click();
    await page.getByRole("menuitem", { name: "Version history" }).waitFor();
    assert.equal(await page.getByRole("menuitem", { name: /draft|Archive|Publish/ }).count(), 0);
    await page.keyboard.press("Escape");
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
    assert.match(file.suggestedFilename(), /^plans-\d{4}-\d\d-\d\d\.csv$/);
    assert.match(readFileSync(await file.path(), "utf8"), /growth/);
    await go(page, "/plans?status=ARCHIVED");
    await page.getByRole("heading", { name: "No matches" }).waitFor();
    await go(page, "/plans/growth/edit");
    await page.getByRole("heading", { name: "Access denied" }).waitFor();
    await page.context().close();
  });

  await t.test("a role without plans.view sees neither the pages nor the link", async () => {
    const page = await open(cas);
    for (const path of ["/plans", "/plans/compare", "/plans/growth", "/plans/new"]) {
      await go(page, path);
      await page.getByRole("heading", { name: "Access denied" }).waitFor();
    }
    assert.equal(await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans & Packages" }).count(), 0);
    await page.context().close();
  });

  await t.test("a new plan is written, corrected, checked and saved as a draft", async () => {
    const page = await open(seller);
    await go(page, "/plans");
    await page.getByRole("link", { name: "Create plan" }).click();
    await page.waitForURL(/\/plans\/new$/);
    await checks(page).getByText("Set a price per month, per year or both.").waitFor();
    await button(page, "Save draft").click();
    await page.getByText("Enter a name.").waitFor();
    assert.ok(await hasFocus(field(page, "Plan name")), "the first wrong field has the focus");
    await field(page, "Plan name").fill("growth");
    await field(page, "Version note").fill("First version");
    await field(page, "Description").fill("For several teams");
    await field(page, "Price per month").fill("99,5");
    await field(page, "Trial length").fill("91");
    await field(page, "Seats").fill("1.5");
    await button(page, "Save draft").click();
    await page.getByText("Enter an amount, such as 29 or 29.50.").waitFor();
    await page.getByText("Use up to 90 days.").waitFor();
    await page.getByText("Enter a whole number, 0 or more.").waitFor();
    await field(page, "Price per month").fill("99.50");
    await field(page, "Price per year").fill("995");
    await field(page, "Trial length").fill("0");
    await field(page, "Seats").fill("100");
    await page.getByRole("checkbox", { name: /^Leads/ }).check();
    await page.getByRole("checkbox", { name: /^API/ }).check();
    assert.equal(await page.getByRole("checkbox", { name: /^WhatsApp/ }).isDisabled(), true, "what is not built can't be sold");
    await checks(page).getByRole("button", { name: "Leads needs Contacts & Companies." }).click();
    assert.ok(await hasFocus(page.getByRole("checkbox", { name: /^Leads/ })), "a check leads to its field");
    await page.getByRole("checkbox", { name: /^Contacts/ }).check();
    await page.getByRole("checkbox", { name: "Unlimited API keys" }).check();
    assert.equal(await field(page, "API keys").isDisabled(), true);
    await checks(page).getByText("Ready").waitFor();
    // Another plan has the name.
    await button(page, "Save draft").click();
    await page.getByText("Another plan already uses this name.").first().waitFor();
    assert.ok(await hasFocus(field(page, "Plan name")));
    await field(page, "Plan name").fill("Scale");
    await button(page, "Save draft").click();
    await page.waitForURL(/\/plans\/scale\/edit$/);
    await page.getByText("Draft v1 saved").first().waitFor();
    const { rows } = await admin.query("select monthly_minor, yearly_minor, trial_days, modules, entitlements from billing_plan_versions where plan_code = 'scale'");
    assert.deepEqual(rows, [{ monthly_minor: 9950, yearly_minor: 99500, trial_days: 0, modules: ["contacts", "leads", "api"], entitlements: { seats: 100, api_keys: Number.MAX_SAFE_INTEGER } }]);
    await ready(page);
    assert.equal(await field(page, "Price per month").inputValue(), "99.50");
    assert.equal(await page.getByRole("checkbox", { name: "Unlimited API keys" }).isChecked(), true);
    await everyWidth(page, "plan-editor");
    await page.context().close();
  });

  await t.test("input that is not saved is not lost without asking", async () => {
    const page = await open(seller);
    await go(page, "/plans/growth");
    await page.getByRole("link", { name: "New draft from v1" }).click();
    await page.waitForURL(/\/growth\/edit$/);
    await page.getByText("Version 1 is published and can't change.").waitFor();
    await field(page, "Version note").fill("Higher price");
    const ask = page.getByRole("dialog", { name: "Leave without saving?" });
    await page.getByRole("link", { name: "Cancel" }).click();
    await ask.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await field(page, "Version note").inputValue(), "Higher price");
    await page.keyboard.press("Escape");
    await page.goBack({ waitUntil: "commit" }).catch(() => {});
    await ask.waitFor();
    assert.match(page.url(), /\/growth\/edit$/, "Back waits for the answer too");
    await ask.getByRole("button", { name: "Leave" }).click();
    await page.waitForURL(/\/plans\/growth$/);
    const { rows } = await admin.query("select 1 from billing_plan_versions where plan_code = 'growth' and state = 'DRAFT'");
    assert.equal(rows.length, 0);
    await page.context().close();
  });

  await t.test("two people edit one plan: the second is told and loses nothing without knowing", async () => {
    const [first, second] = [await open(seller), await open(seller)];
    for (const page of [first, second]) {
      await go(page, "/plans/growth/edit");
      await field(page, "Version note").fill("Higher price");
      await field(page, "Description").fill("For growing sales teams");
    }
    await field(first, "Price per month").fill("59");
    await button(first, "Save draft").click();
    await first.getByText("Draft v2 saved").first().waitFor();
    await field(second, "Price per month").fill("69");
    await button(second, "Save draft").click();
    await second.getByText("Someone else changed this plan meanwhile.").waitFor();
    assert.equal(await field(second, "Price per month").inputValue(), "69");
    await button(second, "Load the latest").click();
    await second.waitForFunction(() => document.querySelector('[name="monthlyMinor"]')?.value === "59");
    await field(second, "Price per month").fill("59.5");
    await button(second, "Save draft").click();
    await second.getByText("Draft v2 saved").first().waitFor();
    for (const page of [first, second]) await page.context().close();
  });

  await t.test("AC-OPS-051 the comparison shows published versions or drafts and marks what differs", async () => {
    const page = await open(viewer);
    await go(page, "/plans");
    await page.getByRole("link", { name: "Compare plans" }).click();
    await page.waitForURL(/\/compare$/);
    const line = (name) => page.locator("tbody tr").filter({ has: page.getByRole("rowheader", { name, exact: true }) });
    await line("Per month (differs)").waitFor();
    assert.deepEqual(await line("Per month (differs)").getByRole("cell").allTextContents(), ["€19.00", "€49.00"]);
    assert.equal(await line("Trial").count(), 1, "a row that is the same everywhere has no mark");
    assert.deepEqual(await line("Deals & Pipelines (differs)").getByRole("cell").allTextContents(), ["—Not included", "Included"]);
    assert.equal(await page.getByRole("columnheader", { name: /Scale/ }).count(), 0, "a draft is not on offer");
    await everyWidth(page, "plan-compare");
    await page.getByRole("link", { name: "With drafts" }).click();
    await page.waitForURL(/drafts=true/);
    await page.getByRole("columnheader", { name: /Scale.*v1 · draft/ }).waitFor();
    assert.deepEqual(await line("Per month (differs)").getByRole("cell").allTextContents(), ["€19.00", "€59.50", "€99.50"]);
    assert.equal(await line("Trial (differs)").count(), 1);
    await page.context().close();
  });

  await t.test("publishing shows what changes and for whom, and needs the name typed", async () => {
    const page = await open(seller);
    await go(page, "/plans/growth");
    await page.getByText("Draft v2: 2 changes.").waitFor();
    await ready(page);
    await everyWidth(page, "plan");
    await button(page, "Publish v2").click();
    const dialog = page.getByRole("dialog", { name: "Publish Growth v2?" });
    await dialog.getByText("1 business keeps the version and price they have.").waitFor();
    await dialog.getByText("Price per month: €49.00 → €59.50").waitFor();
    await dialog.getByText(/This server has no Stripe keys/).waitFor();
    await settled(dialog);
    if (shots) await page.screenshot({ path: join(shots, "plan-publish.png") });
    await dialog.getByRole("button", { name: "Publish v2" }).click();
    await dialog.getByText("Type Growth exactly.").waitFor();
    await dialog.getByRole("textbox").fill("Growth");
    await dialog.getByRole("button", { name: "Publish v2" }).click();
    await page.getByText("Growth v2 published").waitFor();
    await dialog.waitFor({ state: "detached" });
    await page.getByRole("link", { name: "New draft from v2" }).waitFor();
    await page.getByRole("navigation", { name: "Plan sections" }).getByRole("link", { name: "Version history" }).click();
    await page.waitForURL(/\/growth\/versions$/);
    assert.match(await row(page, "v2").first().textContent(), /Published.*€59\.50.*Bea Billing/s);
    assert.match(await row(page, "v1").textContent(), /Superseded.*€49\.00.*First setup/s);
    await everyWidth(page, "plan-versions");
    await button(page, "Changes in version 2").click();
    await page.getByRole("dialog", { name: "Growth v2" }).getByText("Price per month: €49.00 → €59.50").waitFor();
    await page.keyboard.press("Escape");
    assert.ok(await hasFocus(button(page, "Changes in version 2")), "the focus goes back to what opened it");
    await row(page, "v1").getByRole("link", { name: "1" }).click();
    await page.waitForURL(/\/subscribers\?number=1$/);
    await row(page, "Northwind Studio").getByText("v1").waitFor();
    await everyWidth(page, "plan-subscribers");
    await go(page, `/businesses/${north.id}`);
    await page.getByText("Growth, version 1").waitFor();
    await page.context().close();
  });

  await t.test("a draft with errors can't be published, and the editor saves before it asks", async () => {
    const page = await open(seller);
    await go(page, "/plans/scale/edit");
    await page.getByRole("checkbox", { name: /^Contacts/ }).uncheck();
    await button(page, "Publish v1").click();
    const refused = page.getByRole("dialog", { name: "Scale v1 can't be published yet" });
    await refused.getByText("Leads needs Contacts & Companies.").waitFor();
    await refused.getByRole("button", { name: "Close" }).last().click();
    await page.getByRole("checkbox", { name: /^Contacts/ }).check();
    await button(page, "Publish v1").click();
    const dialog = page.getByRole("dialog", { name: "Publish Scale v1?" });
    await dialog.getByRole("textbox").fill("Scale");
    await dialog.getByRole("button", { name: "Publish v1" }).click();
    await page.waitForURL(/\/plans\/scale$/);
    await page.getByText("Unlimited").waitFor();
    await page.context().close();
  });

  await t.test("a plan is archived for good, with a reason; the default plan can't be", async () => {
    const page = await open(seller);
    await go(page, "/plans/starter");
    await page.getByRole("link", { name: "New draft from v1" }).waitFor();
    assert.equal(await button(page, "Archive").count(), 0);
    await go(page, "/plans/growth");
    await button(page, "Archive").click();
    const dialog = page.getByRole("dialog", { name: "Archive Growth?" });
    await dialog.getByText(/1 business keeps it, at the same price/).waitFor();
    await dialog.getByRole("button", { name: "Archive plan" }).click();
    await dialog.getByText("Write at least 10 characters.").waitFor();
    await dialog.getByRole("textbox").fill("Replaced by the Scale plan.");
    await dialog.getByRole("button", { name: "Archive plan" }).click();
    await page.getByText("This plan is archived.").waitFor();
    assert.equal(await page.getByRole("link", { name: /draft/ }).count(), 0);
    await go(page, "/plans/growth/edit");
    await page.getByRole("heading", { name: "This plan is archived" }).waitFor();
    await page.context().close();
  });

  await t.test("a plan that was never published goes with its draft", async () => {
    const page = await open(seller);
    await go(page, "/plans/new");
    await field(page, "Plan name").fill("Mistake");
    await field(page, "Version note").fill("By accident");
    await field(page, "Description").fill("For nobody");
    await button(page, "Save draft").click();
    await page.waitForURL(/\/mistake\/edit$/);
    await button(page, "Delete plan").click();
    await page.getByRole("dialog", { name: "Delete Mistake?" }).getByRole("button", { name: "Delete plan" }).click();
    await page.waitForURL(/\/plans$/);
    await row(page, "Starter").waitFor();
    assert.equal(await row(page, "Mistake").count(), 0);
    await everyWidth(page, "plans");
    await go(page, "/plans/mistake");
    await page.getByRole("heading", { name: "Plan not found" }).waitFor();
    await page.context().close();
  });

  await t.test("a failure says so and can be tried again", async () => {
    const page = await open(viewer);
    await page.route("**/operator/plans/starter", (route) => route.abort());
    await go(page, "/plans/starter");
    await page.getByRole("heading", { name: "This did not load" }).waitFor({ timeout: 20_000 });
    await page.unroute("**/operator/plans/starter");
    await button(page, "Try again").click();
    await page.getByRole("heading", { name: "Starter", level: 1 }).waitFor();
    await page.context().close();
  });

  await t.test("the search finds a plan", async () => {
    const page = await open(viewer);
    await go(page, "/plans");
    await row(page, "Scale").waitFor();
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox").fill("scale");
    await page.getByRole("option", { name: /Scale/ }).click();
    await page.waitForURL(/\/plans\/scale$/);
    await page.context().close();
  });

  assert.deepEqual(problems, []);
});
