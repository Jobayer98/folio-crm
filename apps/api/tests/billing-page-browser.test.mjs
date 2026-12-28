import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { Payments } from "../dist/billing/payments.js";
import { BillingProvider } from "../dist/billing/provider.js";
import { DAY, startBilling } from "./billing-stack.mjs";
import { STRIPE_KEY, STRIPE_WEBHOOK_SECRET, fakeStripe } from "./fake-stripe.mjs";
import { addAddons, writeCoupon } from "./plan-rows.mjs";
import { startWeb } from "./web-server.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const shown = (at) => new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(at);

// TC-BIL-005: Settings → Billing and the banners in Chromium, with a fake of Stripe behind the API.
test("TC-BIL-005 the billing page and the banners", async (t) => {
  const folder = mkdtempSync(join(tmpdir(), "folio-plans-"));
  const file = JSON.parse(readFileSync(new URL("../../../packages/database/billing-plans.sample.json", import.meta.url), "utf8"));
  const prices = { starter: 1500, growth: 2900, business: 4900 };
  for (const plan of file.plans) Object.assign(plan, { providerPriceId: `price_${plan.code}`, priceMinor: prices[plan.code] });
  writeFileSync(join(folder, "plans.json"), JSON.stringify(file));
  const settings = { STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET, BILLING_PLANS_FILE: join(folder, "plans.json") };
  Object.assign(process.env, settings);
  t.after(() => {
    for (const name of Object.keys(settings)) delete process.env[name];
    rmSync(folder, { recursive: true, force: true });
  });
  const { app, admin, user, workspace, subscriptions, inside, of, change, pay, lock, cleanup } = await startBilling(t, "folio_billing_page_test");
  const stripe = fakeStripe();
  app.get(BillingProvider).http = stripe.http;
  const owner = await user("Olga Owner");
  const adm = await user("Ada Admin");
  const rep = await user("Rob Rep");
  const company = async (name) => {
    const { id } = await workspace(name, [{ user: owner, role: "OWNER" }, { user: adm, role: "ADMIN" }, { user: rep, role: "REP" }]);
    await inside(id, (tx) => subscriptions.startTrial(tx, id));
    return id;
  };
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  // Commands check the browser's Origin against the configured web origin.
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const open = async (who) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    await context.route(/^https:\/\/(checkout|billing)\.stripe\.com\//, (route) => route.fulfill({ contentType: "text/html", body: "<h1>Payment provider</h1>" }));
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  };
  const page = await open(owner);
  const dialog = page.getByRole("dialog");
  const banner = (on = page) => on.getByRole("region", { name: "Billing notice" });
  const plan = (on = page) => on.getByRole("region", { name: "Plan" });
  const billingUrl = (id) => `${web.origin}/w/${id}/settings/billing`;
  const snap = async (name, on = page) => {
    if (shots) await on.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  /** Both widths, and nothing wider than the screen on either. */
  const both = async (name, on = page) => {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      await on.setViewportSize({ width, height });
      assert.ok(await on.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${name} at ${width}`);
      await snap(`${name}-${width}`, on);
    }
    await on.setViewportSize({ width: 1440, height: 900 });
  };
  const tabTo = async (target) => {
    for (let press = 0; press < 80; press += 1) {
      if (await target.evaluate((element) => element === document.activeElement)) return;
      await page.keyboard.press("Tab");
    }
    assert.fail("not reachable with the keyboard");
  };

  await t.test("AC-BIL-013 a trial with time left has a page and no banner", async () => {
    const id = await company("Lantern Bay Supply");
    await page.goto(billingUrl(id));
    await plan().getByText("Growth (sample)", { exact: true }).waitFor();
    await plan().getByText("Trial", { exact: true }).waitFor();
    await plan().getByText(shown((await of(id)).trial_ends_at)).waitFor();
    await page.getByText("3 of 10").waitFor();
    await page.getByText("No invoices yet").waitFor();
    await page.getByRole("link", { name: "Billing", exact: true }).waitFor();
    assert.equal(await banner().count(), 0);
    assert.equal(await page.getByRole("button", { name: "Manage payment" }).count(), 0, "nothing to manage before the first payment");
    await both("billing-trial");
  });

  await t.test("AC-BIL-014 each state shows its banner on every page, with the way to act", async () => {
    const cases = [
      ["trial-ending", (id) => admin.query("update subscriptions set trial_ends_at = now() + interval '6 days' where workspace_id = $1", [id]), /^The trial ends on/, "Choose a plan"],
      ["past-due", async (id) => { await pay(id); await change(id, { type: "PAYMENT_FAILED" }); }, /last payment didn't go through/, "Update payment"],
      ["canceling", async (id) => { await pay(id); await change(id, { type: "CANCELED", periodEndsAt: new Date(Date.now() + 2 * DAY) }); }, /^The subscription ends on/, "Open billing"],
      ["read-only", lock, /^read-only Co is read-only$/, "Open billing"],
    ];
    const as = await open(adm);
    for (const [name, prepare, title, action] of cases) {
      const id = await company(`${name} Co`);
      await prepare(id);
      await page.goto(`${web.origin}/w/${id}/contacts`);
      await banner().getByText(title).waitFor();
      await both(`banner-${name}`);
      const link = banner().getByRole("link", { name: action });
      await tabTo(link);
      await page.keyboard.press("Enter");
      await page.waitForURL(billingUrl(id));
      await plan().waitFor();
      await banner().getByText(title).waitFor();
      assert.equal(await banner().getByRole("link").count(), 0, "it does not lead to itself");
      await both(`billing-${name}`);
      await as.goto(billingUrl(id));
      await banner(as).getByText(title).waitFor();
      assert.equal(await banner(as).getByRole("link").count(), 0);
      await banner(as).getByText(/An Owner can take care of it/).waitFor();
    }
    await as.context().close();
  });

  await t.test("AC-OPS-064 a paused subscription: read-only, nothing to choose, and whom to ask", async () => {
    const id = await company("Paused Co");
    await pay(id);
    await change(id, { type: "PAUSED" });
    await page.goto(`${web.origin}/w/${id}/contacts`);
    await banner().getByText("Paused Co is read-only", { exact: true }).waitFor();
    await both("banner-paused");
    await banner().getByRole("link", { name: "Open billing" }).click();
    await page.waitForURL(billingUrl(id));
    await plan().getByText("Paused", { exact: true }).waitFor();
    await plan().getByText(/The subscription is paused\. Nothing is charged/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Choose a plan" }).count(), 0);
    await both("billing-paused");
    const as = await open(adm);
    await as.goto(billingUrl(id));
    await banner(as).getByText(/contact Folio/).waitFor();
    assert.equal(await banner(as).getByText(/An Owner can take care of it/).count(), 0, "an Owner cannot resume it either");
    await as.context().close();
  });

  await t.test("AC-BIL-013 paying with the keyboard only: choose, go to the provider, come back, confirmed", async () => {
    const id = await company("Keyboard Co");
    await lock(id);
    await page.goto(billingUrl(id));
    await tabTo(page.getByRole("button", { name: "Choose a plan" }));
    await page.keyboard.press("Enter");
    await dialog.getByRole("radio", { name: /Growth/ }).waitFor();
    await tabTo(dialog.getByRole("radio", { name: /Growth/ }));
    await page.keyboard.press("ArrowUp");
    await page.waitForFunction(() => document.querySelector('[role=radio][aria-checked=true]')?.id === "billing-plan-starter:MONTH");
    const seats = dialog.getByRole("textbox", { name: "Seats" });
    assert.equal(await seats.inputValue(), "3", "one for each member");
    await both("billing-choose");
    for (const [value, message] of [["", /number of seats/], ["abc", /number of seats/], ["0", /at least 1/], ["1.5", /whole number/], ["4", /at most 3 seats/]]) {
      await seats.fill(value);
      await page.keyboard.press("Enter");
      await dialog.getByRole("alert").getByText(message).waitFor();
    }
    await snap("billing-choose-error-1440");
    await seats.fill("2");
    await page.keyboard.press("Enter");
    await dialog.getByText(/This workspace has 3 active members/).waitFor();
    await both("billing-choose-too-few");
    assert.equal(stripe.sessions.size, 0, "nothing was asked for");
    await seats.fill("3");
    await page.keyboard.press("Enter");
    await page.waitForURL(/^https:\/\/checkout\.stripe\.com\//);
    const session = [...stripe.sessions.values()].at(-1);
    assert.deepEqual([session.form["line_items[0][price]"], session.form["line_items[0][quantity]"]], ["price_starter", "3"]);

    // The provider's page leads back before Folio has heard of the payment.
    await page.goto(session.form.success_url);
    await page.getByText(/Waiting for the payment provider/).waitFor();
    assert.equal(await page.getByRole("button", { name: "Choose a plan" }).isDisabled(), true, "nobody pays twice while waiting");
    await both("billing-waiting");
    // Seats can still be lowered on the provider's own page.
    stripe.subscribe(session.customer, { quantity: 2 });
    stripe.invoice(session.customer, { total: 3000 });
    await app.get(Payments).ask(id);
    await page.getByText("Payment confirmed").waitFor();
    assert.equal(page.url(), billingUrl(id), "a reload does not wait again");
    await plan().getByText("Active", { exact: true }).waitFor();
    await plan().getByText(/2 seats/).waitFor();
    await page.getByText("3 of 2").waitFor();
    assert.equal(await banner().count(), 0, "the banner went with the lock");
    assert.equal(await page.getByRole("button", { name: "Choose a plan" }).count(), 0);
  });

  await t.test("AC-OPS-055 add-ons and a coupon: chosen, refused where they should be, paid and shown", async () => {
    await addAddons(admin, "starter", [
      { name: "Three more seats", entitlement: "seats", amount: 3, monthly: 2000 },
      { name: "API pack", entitlement: "api_keys", amount: 5, monthly: 700 },
    ]);
    const plans = ["starter"];
    const coupon = await writeCoupon(admin, { code: "SPRING20", percent: 20, duration: "MONTHS", months: 3, plans });
    await writeCoupon(admin, { code: "OFFNOW", percent: 20, enabled: false, plans });
    await writeCoupon(admin, { code: "PASTDAY", percent: 20, days: -1, plans });
    await writeCoupon(admin, { code: "OTHERPLAN", percent: 20, plans: ["growth"] });
    const id = await company("Add-on Co");
    await page.goto(billingUrl(id));
    await page.getByRole("button", { name: "Choose a plan" }).click();
    await dialog.getByRole("radio", { name: /Growth/ }).waitFor();
    assert.equal(await dialog.getByRole("group", { name: "Add-ons" }).count(), 0, "this plan has none");
    await dialog.getByRole("radio", { name: /Starter/ }).click();
    const seatPack = dialog.getByRole("checkbox", { name: /Three more seats/ });
    await seatPack.waitFor();
    await dialog.getByText("3 more seats, US$20.00 a month").waitFor();
    const cost = async () => (await dialog.getByLabel("Cost").textContent()).replace(/\s+/g, " ");
    assert.match(await cost(), /3 seats of Starter.*45\.00.*Total.*45\.00/);
    await tabTo(seatPack);
    await page.keyboard.press("Space");
    await dialog.getByRole("checkbox", { name: /API pack/ }).click();
    assert.match(await cost(), /Three more seats.*20\.00.*API pack.*7\.00.*Total.*72\.00/);
    await dialog.getByText(/can be canceled online/).waitFor();
    // What was picked for one plan is not bought with another one.
    await dialog.getByRole("radio", { name: /Growth/ }).click();
    assert.match(await cost(), /Total.*87\.00/);
    await dialog.getByRole("radio", { name: /Starter/ }).click();
    assert.match(await cost(), /Total.*72\.00/);

    const code = dialog.getByRole("textbox", { name: "Coupon code" });
    const before = stripe.sessions.size;
    for (const [value, message] of [["ab", /4 to 20 letters and digits/], ["SPRING-20", /4 to 20 letters and digits/], ["NOSUCH1", /code isn't valid/], ["OFFNOW", /code isn't valid/], ["PASTDAY", /expired/i], ["OTHERPLAN", /plan/i]]) {
      await code.fill(value);
      await page.keyboard.press("Enter");
      await dialog.getByRole("alert").getByText(message).waitFor();
      assert.equal(await code.getAttribute("aria-invalid"), "true", value);
    }
    assert.equal(await dialog.getByRole("alert").count(), 1, "said once, at the field");
    assert.equal(stripe.sessions.size, before, "nothing was asked for");
    await both("billing-coupon-refused");
    await code.fill(" spring20 ");
    assert.match(await cost(), /Total before the coupon.*72\.00/);
    await both("billing-addons");
    await page.keyboard.press("Enter");
    await page.waitForURL(/checkout\.stripe\.com/);
    const session = [...stripe.sessions.values()].at(-1);
    assert.deepEqual(session.lines, [{ price: "price_starter", quantity: 3 }, { price: "price_addon_month_0", quantity: 1 }, { price: "price_addon_month_1", quantity: 1 }]);
    assert.equal(session.form["metadata[coupon_id]"] ?? session.form["subscription_data[metadata][coupon_id]"], coupon);

    stripe.subscribe(session.customer);
    await app.get(Payments).ask(id);
    await page.goto(billingUrl(id));
    await plan().getByText("Active", { exact: true }).waitFor();
    const text = (await plan().textContent()).replace(/\s+/g, " ");
    assert.match(text, /per seat a month · 3 seats/, "the seats that have the plan's price");
    assert.match(text, /Three more seats.*3 more seats.*20\.00 a month.*API pack.*5 more API keys.*7\.00 a month/);
    assert.match(text, /Coupon SPRING20.*20% off until \d/);
    assert.match(text, /To change the plan, seats or add-ons, contact Folio/);
    await page.getByText("3 of 6").waitFor();
    await page.getByText("Included in Starter (sample) with add-ons").waitFor();
    await both("billing-with-addons");

    await page.goto(`${web.origin}/w/${id}/settings/audit`);
    await page.getByText("Changed the add-ons").first().waitFor();
    await page.getByText("Used a coupon").first().waitFor();
    await both("billing-audit");
  });

  await t.test("invoices, and the way to the provider's portal", async () => {
    const id = await company("Invoices Co");
    await page.goto(billingUrl(id));
    await page.getByRole("button", { name: "Choose a plan" }).click();
    await dialog.getByRole("button", { name: "Continue to payment" }).click();
    await page.waitForURL(/checkout\.stripe\.com/);
    const customer = (await of(id)).provider_customer_id;
    stripe.subscribe(customer);
    await app.get(Payments).ask(id);
    for (const invoice of [{ total: 23200 }, { total: 23200, status: "open" }, { total: 500000, currency: "jpy", status: "void", invoice_pdf: null }]) stripe.invoice(customer, invoice);
    await page.goto(billingUrl(id));
    const table = page.getByRole("table", { name: "Invoices" });
    await table.getByText("Paid", { exact: true }).waitFor();
    const text = await table.textContent();
    assert.match(text, /232\.00/);
    assert.match(text, /500,000/, "a currency without cents");
    assert.equal(await table.getByRole("link").count(), 2, "no link where there is no file");
    await both("billing-invoices");
    await page.getByRole("button", { name: "Manage payment" }).click();
    await page.waitForURL(/billing\.stripe\.com/);
    await page.goBack();
    await page.getByRole("button", { name: "Manage payment" }).waitFor();
    assert.equal(await page.getByRole("button", { name: "Manage payment" }).isEnabled(), true, "usable after Back");
  });

  await t.test("a provider that does not answer spoils only what needs it", async () => {
    const id = await company("Broken Co");
    await page.goto(billingUrl(id));
    await page.getByRole("button", { name: "Choose a plan" }).click();
    await dialog.getByRole("textbox", { name: "Seats" }).fill("5");
    await page.route("**/billing/checkout", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "PAYMENT_PROVIDER_UNAVAILABLE", message: "x", requestId: "req-test-1", details: {} } }) }));
    await dialog.getByRole("button", { name: "Continue to payment" }).click();
    await dialog.getByText(/payment provider can't be reached/).waitFor();
    assert.equal(await dialog.getByRole("textbox", { name: "Seats" }).inputValue(), "5", "what was typed is kept");
    await snap("billing-provider-down-1440");
    await page.unroute("**/billing/checkout");
    await page.route("**/billing/invoices", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "PAYMENT_PROVIDER_UNAVAILABLE", message: "x", requestId: "req-test-2", details: {} } }) }));
    await page.goto(billingUrl(id));
    await page.getByText("Reference: req-test-2").waitFor();
    await plan().getByText("Growth (sample)", { exact: true }).waitFor();
    await page.unroute("**/billing/invoices");
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByText("No invoices yet").waitFor();
  });

  await t.test("AC-BIL-012 an Admin only looks; a Rep learns of the lock and of nothing else", async () => {
    const id = await company("Roles Co");
    await lock(id);
    const as = await open(adm);
    await as.goto(billingUrl(id));
    await as.getByText("Only an Owner can change billing.", { exact: false }).waitFor();
    assert.equal(await as.getByRole("button", { name: /Choose a plan|Manage payment/ }).count(), 0);
    await snap("billing-admin-1440", as);
    const only = await open(rep);
    const asked = [];
    only.on("request", (request) => /\/billing/.test(new URL(request.url()).pathname) && request.url().includes("/api/") && asked.push(request.url()));
    await only.goto(`${web.origin}/w/${id}/contacts`);
    await banner(only).getByText("This workspace is read-only").waitFor();
    await both("banner-rep", only);
    await only.goto(billingUrl(id));
    await only.getByText("Page not found").waitFor();
    assert.deepEqual(asked, [], "nothing that would be refused is asked for");
    assert.equal(await only.getByRole("link", { name: "Billing", exact: true }).count(), 0);
  });
  assert.deepEqual(errors, []);
});
