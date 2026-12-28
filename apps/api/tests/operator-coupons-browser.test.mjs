import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startConsole } from "./operator-stack.mjs";
import { addAddons, sellPlan, subscribeTo, writeCoupon } from "./plan-rows.mjs";
import { hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [390, 768, 1024, 1440];
const DAY = 86_400_000;
const day = (offset) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

// TC-OPS-019, the coupon pages and add-ons in Chromium. What the server does is tested in operator-coupons.
test("TC-OPS-019 coupons and add-ons in the platform admin", async (t) => {
  const { admin, adminOrigin, operator, user, workspace, cleanup } = await startConsole(t, "folio_operator_coupons_ui_test", { web: true });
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
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const term = (page, name) => page.locator("dt", { hasText: new RegExp(`^${name}$`) }).locator("xpath=following-sibling::dd[1]");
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
  await admin.query("insert into operator_roles (name, description, permissions) values ('Plans only', 'For this test', '{plans.view}')");
  const pia = await operator("Plans only", "Pia Lind");

  await t.test("without a plan on sale there is nothing to give a discount on", async () => {
    const page = await open(seller);
    await go(page, "/coupons");
    await page.getByRole("heading", { name: "No coupons yet" }).waitFor();
    await page.getByRole("link", { name: "Create coupon" }).first().click();
    await page.getByRole("heading", { name: "No plan is on sale" }).waitFor();
    await page.context().close();
  });

  await sellPlan(admin, { code: "starter", name: "Starter", price: 1900, isDefault: true, modules: ["contacts", "leads"], entitlements: { seats: 3 } });
  await sellPlan(admin, { code: "growth", name: "Growth", price: 4900, modules: ["contacts", "leads", "api"], entitlements: { seats: 50, api_keys: 2 } });
  await addAddons(admin, "growth", [{ name: "Five more seats", entitlement: "seats", amount: 5, monthly: 2000 }]);
  const olga = await user("Olga Owner");
  const north = await workspace("Northwind Studio", [{ user: olga, role: "OWNER" }]);
  await subscribeTo(admin, north.id, "growth", "ACTIVE", { seats: 4, period: new Date(Date.now() + 20 * DAY) });
  const used = await writeCoupon(admin, { code: "PARTNER25", name: "Partner programme", percent: 25, duration: "FOREVER", maxUses: 10, plans: ["growth"] });
  await writeCoupon(admin, { code: "OLDCODE", name: "Last year", amount: 500, currency: "EUR", days: -1, plans: ["starter"] });
  await admin.query("insert into billing_redemptions (coupon_id, workspace_id, plan_code, state, redeemed_at) values ($1, $2, 'growth', 'REDEEMED', now())", [used, north.id]);
  await admin.query("insert into subscription_addons (workspace_id, addon_id, quantity) select $1, id, 1 from billing_addons", [north.id]);
  await admin.query("update subscriptions set coupon_id = $1 where workspace_id = $2", [used, north.id]);

  await t.test("a viewer finds, filters and exports coupons and changes nothing", async () => {
    const page = await open(viewer);
    await go(page, "/overview");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Coupons & Discounts" }).click();
    await page.waitForURL(/\/coupons$/);
    await row(page, "PARTNER25").waitFor();
    await ready(page);
    assert.match(await row(page, "PARTNER25").textContent(), /Partner programme.*25% off.*Every invoice.*1 of 10.*Growth.*Active/s);
    assert.match(await row(page, "OLDCODE").textContent(), /€5\.00 off.*First invoice.*Expired/s);
    assert.equal(await page.getByRole("link", { name: "Create coupon" }).count(), 0);
    await page.getByRole("button", { name: "Actions for PARTNER25" }).click();
    await page.getByRole("menuitem", { name: "View usage" }).waitFor();
    assert.equal(await page.getByRole("menuitem", { name: /Edit|Disable/ }).count(), 0);
    await page.keyboard.press("Escape");
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
    assert.match(readFileSync(await file.path(), "utf8"), /PARTNER25/);
    await go(page, "/coupons?status=SCHEDULED");
    await page.getByRole("heading", { name: "No matches" }).waitFor();
    for (const path of ["/coupons/new", `/coupons/${used}/edit`]) {
      await go(page, path);
      await page.getByRole("heading", { name: "Access denied" }).waitFor();
    }
    await go(page, "/coupons/00000000-0000-4000-8000-000000000000");
    await page.getByRole("heading", { name: /not found/i }).waitFor();
    await page.context().close();
  });

  await t.test("a role without coupons.view sees neither the pages nor the link", async () => {
    const page = await open(pia);
    for (const path of ["/coupons", `/coupons/${used}`, "/coupons/new"]) {
      await go(page, path);
      await page.getByRole("heading", { name: "Access denied" }).waitFor();
    }
    assert.equal(await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Coupons & Discounts" }).count(), 0);
    await page.context().close();
  });

  await t.test("AC-OPS-052 a coupon is written, corrected and created with the keyboard", async () => {
    const page = await open(seller);
    await go(page, "/coupons/new");
    await field(page, "Code").waitFor();
    await button(page, "Create coupon").click();
    assert.ok(await hasFocus(field(page, "Code")), "the first wrong field has the focus");
    await page.getByText("Choose the last day.").waitFor();
    await everyWidth(page, "coupon-new-errors");
    await button(page, "Suggest a code").click();
    assert.match(await field(page, "Code").inputValue(), /^[A-HJ-NP-Z2-9]{8}$/);
    await field(page, "Code").fill("partner25");
    assert.equal(await field(page, "Code").inputValue(), "PARTNER25");
    await field(page, "Internal name").fill("Winter sale");
    for (const wrong of ["", "0", "101", "12.5"]) {
      await field(page, "Percent off").fill(wrong);
      await page.keyboard.press("Enter");
      assert.equal(await field(page, "Percent off").getAttribute("aria-invalid"), "true", `percent ${wrong}`);
    }
    await field(page, "Percent off").fill("30");
    await page.getByRole("combobox", { name: "Applies to" }).selectOption("MONTHS");
    await field(page, "Months").fill("37");
    await page.getByLabel("Valid from").fill(day(5));
    await page.getByLabel("Valid until").fill(day(4));
    await field(page, "Limit of uses").fill("0");
    await button(page, "Create coupon").click();
    for (const name of ["Months", "Limit of uses"]) assert.equal(await field(page, name).getAttribute("aria-invalid"), "true", name);
    assert.equal(await page.getByLabel("Valid until").getAttribute("aria-invalid"), "true");
    await field(page, "Months").fill("6");
    await page.getByLabel("Valid until").fill(day(40));
    await field(page, "Limit of uses").fill("100");
    await page.getByRole("checkbox", { name: "Starter" }).focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("Enter");
    // Another coupon has the code.
    await page.waitForFunction(() => document.activeElement?.getAttribute("name") === "code");
    assert.equal(await field(page, "Code").getAttribute("aria-invalid"), "true");
    await field(page, "Code").fill("WINTER30");
    await everyWidth(page, "coupon-new");
    await button(page, "Create coupon").click();
    await page.waitForURL(/\/coupons\/[0-9a-f-]{36}$/);
    await page.getByRole("heading", { name: "WINTER30" }).waitFor();
    assert.match(await term(page, "Discount").textContent(), /30% off/);
    assert.match(await term(page, "Applies to").textContent(), /6 months/);
    await page.locator("main").getByText("Scheduled", { exact: true }).waitFor();
    await page.getByRole("heading", { name: "Not used yet" }).waitFor();
    await page.context().close();
  });

  await t.test("an amount has the plans' currency, and input that is not saved is not lost without asking", async () => {
    const page = await open(seller);
    await go(page, "/coupons/new");
    await page.getByRole("radio", { name: /Fixed amount/ }).check();
    await field(page, "Amount off").fill("5,00");
    await button(page, "Create coupon").click();
    assert.equal(await field(page, "Amount off").getAttribute("aria-invalid"), "true");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Plans & Packages" }).click();
    await page.getByRole("alertdialog").or(page.getByRole("dialog")).waitFor();
    await page.keyboard.press("Escape");
    assert.equal(await field(page, "Amount off").inputValue(), "5,00");
    await field(page, "Code").fill("FIVEOFF");
    await field(page, "Internal name").fill("Five off");
    await field(page, "Amount off").fill("5.50");
    await page.getByLabel("Valid until").fill(day(10));
    await page.getByRole("checkbox", { name: "Starter" }).check();
    await button(page, "Create coupon").click();
    await page.getByRole("heading", { name: "FIVEOFF" }).waitFor();
    assert.match(await term(page, "Discount").textContent(), /€5\.50 off/);
    await page.context().close();
  });

  await t.test("AC-OPS-054 a used coupon shows by whom, and its code and discount are fixed", async () => {
    const page = await open(seller);
    await go(page, "/coupons");
    await ready(page);
    await everyWidth(page, "coupons");
    await go(page, `/coupons/${used}`);
    await row(page, "Northwind Studio").getByText("Running").waitFor();
    await ready(page);
    await everyWidth(page, "coupon");
    await page.getByRole("link", { name: "Edit", exact: true }).click();
    await page.getByText("1 business has used this coupon").waitFor();
    assert.equal(await field(page, "Code").isDisabled(), true);
    assert.equal(await field(page, "Percent off").isDisabled(), true);
    assert.equal(await button(page, "Suggest a code").count(), 0);
    await everyWidth(page, "coupon-edit");

    // Someone else is faster: nothing is lost without knowing.
    const other = await open(seller);
    await go(other, `/coupons/${used}/edit`);
    await field(other, "Internal name").fill("Partners 2027");
    await button(other, "Save changes").click();
    await other.getByText("Partners 2027").waitFor();
    await other.context().close();
    await field(page, "Limit of uses").fill("20");
    await button(page, "Save changes").click();
    await page.getByText("Someone else changed this coupon meanwhile.").waitFor();
    assert.equal(await field(page, "Limit of uses").inputValue(), "20");
    await button(page, "Load the latest").click();
    await page.waitForFunction(() => document.querySelector('[name="name"]')?.value === "Partners 2027");
    await field(page, "Limit of uses").fill("20");
    await button(page, "Save changes").click();
    await page.waitForURL(new RegExp(`/coupons/${used}$`));
    assert.match(await term(page, "Used").textContent(), /1 of 20/);
    await page.context().close();
  });

  await t.test("a coupon is disabled and enabled again, and a failure says so", async () => {
    const page = await open(seller);
    await go(page, `/coupons/${used}`);
    await button(page, "Disable").click();
    const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    await dialog.getByText(/Discounts that still run go on/).waitFor();
    await page.route("**/enabled", (route) => route.abort());
    await dialog.getByRole("button", { name: "Disable coupon" }).click();
    await dialog.getByRole("alert").waitFor();
    await page.unroute("**/enabled");
    await dialog.getByRole("button", { name: "Disable coupon" }).click();
    await button(page, "Enable").waitFor();
    await page.locator("main").getByText("Disabled", { exact: true }).waitFor();
    await button(page, "Enable").click();
    await dialog.getByRole("button", { name: "Enable coupon" }).click();
    await button(page, "Disable").waitFor();
    await page.context().close();
  });

  await t.test("AC-OPS-055 a plan's add-ons are written in its draft and shown on its page", async () => {
    const page = await open(seller);
    await go(page, "/plans/growth/edit");
    const first = page.getByRole("group", { name: "Add-on 1" });
    assert.equal(await first.getByRole("textbox", { name: "Add-on name" }).inputValue(), "Five more seats", "a draft starts with what is sold");
    await button(page, "Add an add-on").click();
    const second = page.getByRole("group", { name: "Add-on 2" });
    const name = second.getByRole("textbox", { name: "Add-on name" });
    assert.ok(await hasFocus(name));
    await name.fill("five more seats");
    await second.getByRole("combobox", { name: "Raises" }).selectOption("api_keys");
    await second.getByRole("textbox", { name: "By" }).fill("0");
    await second.getByRole("textbox", { name: "Add-on price per month" }).fill("4,5");
    const describe = field(page, "Description");
    if ((await describe.inputValue()) === "") await describe.fill("For several teams");
    await field(page, "Version note").fill("More to buy");
    await button(page, "Save draft").click();
    assert.equal(await second.getByRole("textbox", { name: "Add-on price per month" }).getAttribute("aria-invalid"), "true");
    await everyWidth(page, "plan-addons-errors");
    await second.getByRole("textbox", { name: "By" }).fill("10");
    await second.getByRole("textbox", { name: "Add-on price per month" }).fill("4.50");
    await name.fill("API pack");
    await button(page, "Save draft").click();
    await page.waitForFunction(() => [...document.querySelectorAll("button")].some((each) => /Publish/.test(each.textContent)));
    await everyWidth(page, "plan-addons");
    await go(page, "/plans/growth");
    await page.getByRole("heading", { name: "Add-ons" }).waitFor();
    await page.getByText("Five more seats").first().waitFor();
    await everyWidth(page, "plan-page-addons");
    const { rows } = await admin.query("select a.name, a.entitlement, a.amount::int, a.monthly_minor from billing_addons a join billing_plan_versions v on v.id = a.plan_version_id where v.state = 'DRAFT' order by a.position");
    assert.deepEqual(rows, [{ name: "Five more seats", entitlement: "seats", amount: 5, monthly_minor: 2000 }, { name: "API pack", entitlement: "api_keys", amount: 10, monthly_minor: 450 }]);
    await page.context().close();
  });

  await t.test("a business's subscription shows add-ons, coupon and what it pays", async () => {
    const page = await open(viewer);
    await go(page, `/businesses/${north.id}/subscription`);
    await page.getByText("Five more seats").first().waitFor();
    await ready(page);
    // Four seats at 49 and the add-on for 20, less a quarter.
    assert.match(await term(page, "Total a month").textContent(), /€162\.00/);
    await page.getByText(/PARTNER25/).first().waitFor();
    await everyWidth(page, "business-subscription");
    await page.context().close();
  });
  assert.deepEqual(problems, []);
});
