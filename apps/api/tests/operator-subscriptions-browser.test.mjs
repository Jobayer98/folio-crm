import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { Payments } from "../dist/billing/payments.js";
import { BillingProvider } from "../dist/billing/provider.js";
import { STRIPE_KEY, STRIPE_WEBHOOK_SECRET, fakeStripe } from "./fake-stripe.mjs";
import { startConsole } from "./operator-stack.mjs";
import { addAddons, sellPlan, subscribeTo, writeCoupon } from "./plan-rows.mjs";
import { hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [390, 768, 1024, 1440];
const DAY = 86_400_000;
const REASON = "Agreed with the owner by phone";

// TC-OPS-019, the subscription pages in Chromium. What the server does is tested in operator-subscriptions.
test("TC-OPS-019 subscriptions in the platform admin", async (t) => {
  const settings = { STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET, BILLING_ENABLED: "true" };
  Object.assign(process.env, settings);
  t.after(() => {
    for (const name of Object.keys(settings)) delete process.env[name];
  });
  const { app, admin, count, adminOrigin, operator, user, workspace, redisCommand, cleanup } = await startConsole(t, "folio_operator_subscriptions_ui_test", {
    web: true,
    beforeApp: async ({ admin }) => {
      await sellPlan(admin, { code: "starter", name: "Starter", price: 1900, yearly: 19_000, currency: "USD", modules: ["contacts"], entitlements: { seats: 1 } });
      await sellPlan(admin, { code: "growth", name: "Growth", price: 4900, yearly: 49_000, currency: "USD", isDefault: true, modules: ["contacts", "automation"], entitlements: { seats: 10, api_keys: 5 } });
      await sellPlan(admin, { code: "scale", name: "Scale", price: 9900, currency: "USD", modules: ["contacts", "automation", "api"], entitlements: { seats: 50 } });
      await admin.query("update billing_plan_versions set monthly_price_id = 'price_' || plan_code || '_month', yearly_price_id = case when yearly_minor is not null then 'price_' || plan_code || '_year' end");
      await addAddons(admin, "growth", [{ name: "Extra keys", entitlement: "api_keys", amount: 5, monthly: 300 }]);
    },
  });
  const stripe = fakeStripe();
  app.get(BillingProvider).http = stripe.http;
  const payments = app.get(Payments);
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  async function open(who) {
    await redisCommand("FLUSHALL");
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
  const button = (page, name) => page.getByRole("button", { name, exact: true });
  const panel = (page, name) => page.getByRole("region", { name, exact: true });
  const toast = (page, text) => page.locator(".toast").filter({ hasText: text }).waitFor();
  const choose = async (page, name, item) => {
    await page.getByRole("button", { name: `Actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: item }).click();
  };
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
  const biller = await operator("Billing Admin", "Bea Billing");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  const support = await operator("Support Admin", "Sam Support");

  for (const [plan, month] of [["starter", 1900], ["growth", 4900], ["scale", 9900]]) {
    stripe.prices.set(`price_${plan}_month`, { id: `price_${plan}_month`, unit_amount: month, interval: "month" });
    stripe.prices.set(`price_${plan}_year`, { id: `price_${plan}_year`, unit_amount: month * 10, interval: "year" });
  }
  stripe.prices.set("price_addon_month_0", { id: "price_addon_month_0", unit_amount: 300, interval: "month" });

  await t.test("before the first subscription the page says what will be there", async () => {
    const page = await open(viewer);
    await go(page, "/subscriptions");
    await page.getByRole("heading", { name: "No subscriptions yet" }).waitFor();
    assert.match(await page.getByRole("region", { name: "Subscriptions in numbers" }).textContent(), /MRR—Nothing sold yetActive0/);
    await page.context().close();
  });

  const couponId = await writeCoupon(admin, { code: "PARTNER25", name: "Partner programme", percent: 25, duration: "FOREVER", plans: ["growth"] });
  const [olga, ned] = [await user("Olga Owner"), await user("Ned Member")];
  let sequence = 0;
  const paying = async (name, plan = "growth", { seats = 1, addons = [], fields = {}, more = [] } = {}) => {
    const { id } = await workspace(name, [{ user: olga, role: "OWNER" }, ...more]);
    sequence += 1;
    const customer = `cus_own${sequence}`;
    stripe.customers.set(customer, { id: customer });
    const there = stripe.born(customer, [{ price: `price_${plan}_month`, quantity: seats }, ...addons.map((price) => ({ price, quantity: 1 }))], fields);
    await subscribeTo(admin, id, plan, "ACTIVE", { seats, period: new Date(there.items.data[0].current_period_end * 1000) });
    await admin.query("update subscriptions set provider_customer_id = $2, provider_subscription_id = $3 where workspace_id = $1", [id, customer, there.id]);
    await payments.ask(id);
    return { id, customer, there };
  };
  const discounts = [{ id: "di_partner", object: "discount", end: null, source: { type: "coupon", coupon: `folio_${couponId.replaceAll("-", "")}_PARTNER25_P25_FOREVER` } }];
  const north = await paying("Northwind Studio", "growth", { seats: 2, addons: ["price_addon_month_0"], fields: { discounts, metadata: { coupon_id: couponId } }, more: [{ user: ned, role: "REP" }] });
  stripe.collect(stripe.invoice(north.customer, { status: "open", number: "NW-0001", total: 7575 }));
  const harbor = await paying("Harbor & Sons International Shipping Partners", "growth", { fields: { status: "past_due" } });
  stripe.collect(stripe.invoice(harbor.customer, { status: "open", number: "HB-0001", total: 4900 }), { failure: "insufficient_funds" });
  const pine = await paying("Pinewood", "starter");
  const trying = (await workspace("Trying Co", [{ user: olga, role: "OWNER" }])).id;
  await subscribeTo(admin, trying, "growth", "TRIALING", { seats: 10, trial: new Date(Date.now() + 5 * DAY) });
  const over = (await workspace("Over Co", [{ user: olga, role: "OWNER" }])).id;
  await subscribeTo(admin, over, "growth", "TRIALING", { seats: 10, trial: new Date(Date.now() - DAY) });
  await payments.readMoneyDue();
  await payments.readMoney(north.id);
  await payments.readMoney(harbor.id);

  const manage = async (page, item) => {
    await button(page, "Manage subscription").click();
    await page.getByRole("menuitem", { name: item }).click();
    const dialog = page.getByRole("dialog");
    await dialog.waitFor();
    return dialog;
  };
  const badges = (page) => page.locator(".page-head");

  await t.test("a viewer reads figures, the list and one subscription, and changes nothing", async () => {
    const page = await open(viewer);
    await go(page, "/overview");
    await page.getByText("past-due subscription").waitFor();
    assert.match(await page.locator("main").textContent(), /1 past-due subscription\$49\.00 unpaid/);
    await everyWidth(page, "overview");
    await page.keyboard.press("g");
    await page.keyboard.press("s");
    await page.waitForURL(/\/subscriptions$/);
    await row(page, "Northwind Studio").waitFor();
    await ready(page);
    const figures = page.getByRole("region", { name: "Subscriptions in numbers" });
    assert.match(await figures.textContent(), /MRR\$143\.75.*Active2.*In trial1.*Past due1.*Paused0.*Canceled or expired1/);
    assert.match(await row(page, "Northwind Studio").textContent(), /Growth v1.*Monthly.*Active.*\$75\.75.*Renews/);
    assert.match(await row(page, "Over Co").textContent(), /Trial expired.*\$0\.00.*Expired/);
    await everyWidth(page, "subscriptions");
    await page.getByRole("button", { name: "Actions for Pinewood" }).click();
    assert.deepEqual(await page.getByRole("menuitem").allTextContents(), ["View subscription", "View business"]);
    await page.keyboard.press("Escape");
    // Dates that are still to come.
    await page.getByRole("combobox", { name: "Next date" }).selectOption({ label: "Next date: next 7 days" });
    await row(page, "Pinewood").waitFor({ state: "detached" });
    await row(page, "Trying Co").waitFor();
    await go(page, "/subscriptions?status=EXPIRED,CANCELED");
    await row(page, "Over Co").waitFor();
    await ready(page);
    assert.equal(await page.locator("tbody tr").count(), 1);
    const [file] = await Promise.all([page.waitForEvent("download"), button(page, "Export").click()]);
    assert.match(readFileSync(await file.path(), "utf8"), /Over Co/);
    await row(page, "Over Co").getByRole("link").first().click();
    await page.getByRole("heading", { level: 1, name: "Over Co" }).waitFor();
    await go(page, `/subscriptions/${north.id}`);
    await panel(page, "Next renewal").waitFor();
    assert.match(await panel(page, "Summary").textContent(), /\$49\.00 per seat a month.*Extra keys \$3\.00 a month.*PARTNER25 25% off.*MRR\$75\.75/);
    assert.match(await panel(page, "Next renewal").textContent(), /\$75\.75\$101\.00 less \$25\.25 with the coupon.*Visa ending 4242/);
    assert.equal(await button(page, "Manage subscription").count(), 0);
    await everyWidth(page, "subscription");
    await go(page, `/subscriptions/${harbor.id}`);
    await page.getByText("$49.00 is unpaid").waitFor();
    await everyWidth(page, "subscription-past-due");
    await page.getByRole("link", { name: "View invoice" }).click();
    await page.getByRole("heading", { name: "Invoice HB-0001" }).waitFor();
    await go(page, "/subscriptions/00000000-0000-4000-8000-000000000000");
    await page.getByRole("heading", { name: "Subscription not found" }).waitFor();
    await page.context().close();
  });

  await t.test("a role without the permissions sees less", async () => {
    const page = await open(support);
    await go(page, `/subscriptions/${north.id}`);
    await panel(page, "Summary").waitFor();
    assert.equal(await button(page, "Manage subscription").count(), 0);
    await admin.query("insert into operator_roles (name, description, permissions) values ('Users only', 'For this test', '{users.view}')");
    const other = await open(await operator("Users only"));
    await go(other, "/subscriptions");
    await other.getByRole("heading", { name: "Access denied" }).waitFor();
    assert.equal(await other.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Subscriptions" }).count(), 0);
    await other.context().close();
    await page.context().close();
  });

  await t.test("AC-OPS-061, AC-OPS-062 the dialog says what a plan does before it is confirmed", async () => {
    const page = await open(biller);
    await go(page, `/subscriptions/${north.id}`);
    let dialog = await manage(page, "Change plan");
    await dialog.getByText("This is the current plan").waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Confirm change" }).isDisabled(), true);
    await dialog.getByLabel("Plan").selectOption("scale");
    await dialog.getByText("Upgrade", { exact: true }).waitFor();
    assert.equal(await dialog.getByRole("radio", { name: /Yearly/ }).isDisabled(), true, "not sold for a year");
    assert.match(await dialog.textContent(), /\$198\.00 a month for 2 seats, from the moment you confirm.*With the coupon that runs, \$148\.50.*for the rest of this period is added to the next invoice/);
    assert.match(await dialog.textContent(), /Add-ons that end.*Extra keys/);
    await dialog.getByLabel("Plan").selectOption("starter");
    await dialog.getByText("Downgrade", { exact: true }).waitFor();
    assert.match(await dialog.textContent(), /\$19\.00 a month for 1 seat, from the renewal on.*Nothing is charged or refunded today.*Members: 2 used, 1 allowed.*Not part of the new plan:.*Automation.*The Owners get an email and can export it until the renewal/s);
    await everyWidth(page, "change-plan");
    // Without a reason nothing is sent, and the field says so.
    await dialog.getByRole("button", { name: "Confirm change" }).click();
    await dialog.getByText("Write at least 10 characters.").waitFor();
    assert.ok(await hasFocus(dialog.getByLabel("Reason")));
    // Stripe does not answer: what was typed stays, and nothing changed.
    await dialog.getByLabel("Reason").fill(REASON);
    stripe.state.silent = (asked) => (asked === "GET /subscriptions" ? "before" : null);
    await dialog.getByRole("button", { name: "Confirm change" }).click();
    await dialog.getByRole("alert").first().waitFor();
    stripe.state.silent = null;
    await redisCommand("FLUSHALL");
    assert.equal(await dialog.getByLabel("Reason").inputValue(), REASON);
    await dialog.getByLabel("Plan").selectOption("growth");
    await dialog.getByLabel("Plan").selectOption("starter");
    await dialog.getByText("Downgrade", { exact: true }).waitFor();
    await dialog.getByRole("button", { name: "Confirm change" }).click();
    await toast(page, "Change planned");
    await page.getByText("A change is planned.").waitFor();
    assert.match(await panel(page, "Timeline").textContent(), /Plan change plannedGrowth v1 → Starter v1, billed monthly.*Bea Billing/);
    await everyWidth(page, "subscription-planned");
    await button(page, "Remove").click();
    dialog = page.getByRole("dialog", { name: "Remove the planned change?" });
    await dialog.getByRole("button", { name: "Remove change" }).click();
    await toast(page, "Planned change removed");
    await page.getByText("A change is planned.").waitFor({ state: "detached" });
    // The upgrade.
    dialog = await manage(page, "Change plan");
    await dialog.getByLabel("Plan").selectOption("scale");
    await dialog.getByText("Upgrade", { exact: true }).waitFor();
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: "Confirm change" }).click();
    await toast(page, "Plan changed");
    await page.getByText("Scale v1, billed monthly for 2 seats").waitFor();
    assert.match(await panel(page, "Next renewal").textContent(), /for the plan change in this period/);
    await page.context().close();
  });

  await t.test("AC-OPS-063 a trial is extended, and an expired one opens again", async () => {
    const page = await open(biller);
    await go(page, "/subscriptions");
    await row(page, "Trying Co").waitFor();
    await choose(page, "Trying Co", "Extend trial");
    let dialog = page.getByRole("dialog", { name: "Extend the trial of Trying Co?" });
    assert.deepEqual(await dialog.getByLabel("Extra time").locator("option").allTextContents(), ["3 days", "7 days", "14 days"]);
    await dialog.getByLabel("Why the trial gets more time").fill(REASON);
    await dialog.getByRole("button", { name: "Extend trial" }).click();
    await toast(page, "Trial extended");
    await go(page, `/subscriptions/${over}`);
    await page.getByText("because its trial ended without a plan").waitFor();
    await everyWidth(page, "subscription-expired");
    // Never paid, so there is no card for a new subscription.
    dialog = await manage(page, "Start new subscription");
    await dialog.getByText("No payment method is saved for this business.").waitFor();
    assert.equal(await dialog.getByRole("button", { name: "Start subscription" }).isDisabled(), true);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    dialog = await manage(page, "Reopen trial");
    await dialog.getByLabel("Extra time").selectOption("14");
    await dialog.getByLabel("Why the trial gets more time").fill(REASON);
    await dialog.getByRole("button", { name: "Reopen trial" }).click();
    await toast(page, "Trial reopened");
    assert.match(await panel(page, "Timeline").textContent(), /Trial reopened14 days · Until/);
    await page.context().close();
  });

  await t.test("AC-OPS-064 pause and resume, also when the card is refused", async () => {
    const page = await open(biller);
    await go(page, `/subscriptions/${pine.id}`);
    let dialog = await manage(page, "Pause");
    assert.match(await dialog.textContent(), /The rest of the paid period is not credited/);
    await everyWidth(page, "pause");
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: "Pause subscription" }).click();
    await toast(page, "Subscription paused");
    await page.getByText("nothing is charged while the subscription is paused").waitFor();
    await everyWidth(page, "subscription-paused");
    stripe.state.decline = "insufficient_funds";
    for (const each of stripe.subscriptions.values()) if (each.status === "paused") each.paid_until = Math.floor(Date.now() / 1000) - 86_400;
    dialog = await manage(page, "Resume");
    assert.match(await dialog.textContent(), /If the paid period is over, the new month is charged now/);
    await everyWidth(page, "resume");
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: "Resume subscription" }).click();
    await dialog.getByText("The payment did not go through, so the subscription stays paused").waitFor();
    stripe.state.decline = null;
    await dialog.getByRole("button", { name: "Resume subscription" }).click();
    await toast(page, "Subscription resumed");
    assert.match(await badges(page).textContent(), /Active/);
    assert.match(await panel(page, "Timeline").textContent(), /Resumed.*ResumedFailed.*Not done\. The payment did not go through\..*Paused/s);
    await page.context().close();
  });

  await t.test("AC-OPS-065 cancel at the period's end, keep, then cancel now", async () => {
    const page = await open(biller);
    await go(page, `/subscriptions/${pine.id}`);
    let dialog = await manage(page, "Cancel subscription");
    await dialog.getByRole("button", { name: "Cancel subscription" }).click();
    await dialog.getByText("Choose a reason.").waitFor();
    await everyWidth(page, "cancel");
    await dialog.getByLabel("Reason").selectOption("OTHER_PRODUCT");
    await dialog.getByLabel("Details").fill(REASON);
    await dialog.getByRole("button", { name: "Cancel subscription" }).click();
    await toast(page, "Cancellation planned");
    assert.match(await badges(page).textContent(), /ActiveEnding/);
    await button(page, "Keep").click();
    await page.getByRole("dialog", { name: "Keep the subscription of Pinewood?" }).getByRole("button", { name: "Keep subscription" }).click();
    await toast(page, "Subscription kept");
    dialog = await manage(page, "Cancel subscription");
    await dialog.getByRole("radio", { name: /^Now/ }).check();
    assert.match(await dialog.textContent(), /read-only from now on, and nothing is refunded/);
    await dialog.getByLabel("Reason").selectOption("CUSTOMER_REQUEST");
    await dialog.getByLabel("Details").fill(REASON);
    await dialog.getByRole("button", { name: "Cancel subscription" }).click();
    await toast(page, "Subscription canceled");
    await page.getByText("because its subscription has ended").waitFor();
    // And a new one with the saved card.
    dialog = await manage(page, "Start new subscription");
    await dialog.getByText("New subscription", { exact: true }).waitFor();
    assert.match(await dialog.textContent(), /\$19\.00 is charged to the saved payment method when you confirm/);
    await everyWidth(page, "start");
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: "Start subscription" }).click();
    await toast(page, "Subscription started");
    assert.match(await badges(page).textContent(), /Active/);
    await page.context().close();
  });

  await t.test("without an answer the page says that it waits, and shows the result by itself", async () => {
    const page = await open(biller);
    await go(page, `/subscriptions/${pine.id}`);
    const dialog = await manage(page, "Pause");
    await dialog.getByLabel("Reason").fill(REASON);
    let sent = false;
    stripe.state.silent = (asked) => {
      if (/\/pause$/.test(asked)) {
        sent = true;
        return "after";
      }
      return sent && asked === "GET /subscriptions" ? "before" : null;
    };
    await dialog.getByRole("button", { name: "Pause subscription" }).click();
    await toast(page, "Stripe has not confirmed this yet");
    await page.getByText("A change was sent and Stripe has not confirmed it.").waitFor();
    assert.equal(await button(page, "Manage subscription").count(), 0);
    await everyWidth(page, "subscription-waiting");
    stripe.state.silent = null;
    await redisCommand("FLUSHALL");
    await payments.settleRequests();
    await page.getByText("nothing is charged while the subscription is paused").waitFor();
    await page.context().close();
  });

  await t.test("the page of a business leads here and can change its subscription", async () => {
    const page = await open(biller);
    await go(page, "/businesses");
    await row(page, "Northwind Studio").waitFor();
    await choose(page, "Northwind Studio", "Manage subscription");
    await page.getByRole("heading", { level: 1, name: "Northwind Studio" }).waitFor();
    await go(page, `/businesses/${pine.id}/subscription`);
    const terms = panel(page, "Subscription");
    await terms.getByText("Paused", { exact: true }).waitFor();
    await terms.getByRole("button", { name: "Manage" }).click();
    assert.deepEqual(await page.getByRole("menuitem").allTextContents(), ["Change plan", "Resume", "Cancel subscription"]);
    await page.keyboard.press("Escape");
    await everyWidth(page, "business-subscription");
    await terms.getByRole("link", { name: "View details" }).click();
    await page.waitForURL(new RegExp(`/subscriptions/${pine.id}$`));
    assert.ok((await count("select count(*) from operator_audit_logs where action like 'subscription.%' and result = 'SUCCESS'")) >= 9);
    await page.context().close();
  });

  assert.deepEqual(problems, []);
});
