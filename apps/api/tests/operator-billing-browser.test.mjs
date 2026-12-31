import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { Payments } from "../dist/billing/payments.js";
import { BillingProvider } from "../dist/billing/provider.js";
import { STRIPE_KEY, STRIPE_WEBHOOK_SECRET, fakeStripe } from "./fake-stripe.mjs";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo, writeCoupon } from "./plan-rows.mjs";
import { hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const widths = [390, 768, 1024, 1440];
const DAY = 86_400_000;
const REASON = "Charged twice by mistake";
const ago = (days) => Math.floor((Date.now() - days * DAY) / 1000);

// TC-OPS-019, the billing pages in Chromium. What the server does is tested in operator-billing.
test("TC-OPS-019 billing and transactions in the platform admin", async (t) => {
  const settings = { STRIPE_SECRET_KEY: STRIPE_KEY, STRIPE_WEBHOOK_SECRET, BILLING_ENABLED: "true" };
  Object.assign(process.env, settings);
  t.after(() => {
    for (const name of Object.keys(settings)) delete process.env[name];
  });
  const { app, admin, count, adminOrigin, operator, user, workspace, redisCommand, cleanup } = await startConsole(t, "folio_operator_billing_ui_test", {
    web: true,
    beforeApp: ({ admin }) => sellPlan(admin, { code: "growth", name: "Growth", price: 4900, currency: "USD", isDefault: true, modules: ["contacts", "leads"], entitlements: { seats: 50 } }),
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

  await t.test("before the first payment every page says what will be there", async () => {
    const page = await open(viewer);
    for (const [path, title] of [["/billing", "No payments yet"], ["/billing/invoices", "No invoices yet"], ["/billing/failed", "No failed payments"], ["/billing/refunds", "No refunds yet"]]) {
      await go(page, path);
      await page.getByRole("heading", { name: title }).waitFor();
    }
    await go(page, "/billing");
    await page.getByRole("heading", { name: "Nothing collected yet" }).waitFor();
    assert.match(await page.getByRole("region", { name: "Payments in numbers" }).textContent(), /Outstanding now—Nothing billed yet/);
    await page.context().close();
  });

  const couponId = await writeCoupon(admin, { code: "PARTNER25", name: "Partner programme", percent: 25, duration: "FOREVER", plans: ["growth"] });
  const olga = await user("Olga Owner");
  let sequence = 0;
  const company = async (name) => {
    const { id } = await workspace(name, [{ user: olga, role: "OWNER" }]);
    sequence += 1;
    const customer = `cus_own${sequence}`;
    stripe.customers.set(customer, { id: customer });
    await subscribeTo(admin, id, "growth", "ACTIVE", { period: new Date(Date.now() + 20 * DAY) });
    await admin.query("update subscriptions set provider_customer_id = $2 where workspace_id = $1", [id, customer]);
    return { id, customer };
  };
  const bill = (customer, number, fields) => stripe.invoice(customer, { status: "open", number, total: 4900, ...fields });
  const north = await company("Northwind Studio");
  for (let month = 6; month > 0; month -= 1) stripe.collect(bill(north.customer, `NW-000${7 - month}`, { created: ago(month * 30 + 2), total: 4900 + month * 700 }), { created: ago(month * 30 + 2) });
  const discount = { amount: 1225, coupon: `folio_${couponId.replaceAll("-", "")}_PARTNER25_P25_FOREVER` };
  const latest = stripe.collect(bill(north.customer, "NW-0007", { created: ago(2), subtotal: 4900, total: 3675, discount }), { created: ago(2) });
  const harbor = await company("Harbor & Sons International Shipping Partners");
  const late = bill(harbor.customer, "HB-0001", { created: ago(5), due_date: ago(-9), next_payment_attempt: ago(-2) });
  stripe.collect(late, { failure: "insufficient_funds", created: ago(4) });
  const pine = await company("Pinewood");
  const lost = stripe.collect(bill(pine.customer, "PW-0001", { created: ago(1), total: 2000 }), { created: ago(1) });
  const silent = stripe.collect(bill(pine.customer, "PW-0002", { created: ago(1), total: 2000 }), { created: ago(1) });
  await payments.readMoneyDue();
  const idOf = async (number) => (await admin.query("select id from billing_invoices where number = $1", [number])).rows[0].id;

  await t.test("AC-OPS-056 a viewer reads figures, lists and one invoice, and moves no money", async () => {
    const page = await open(viewer);
    await go(page, "/overview");
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Billing & Transactions" }).click();
    await page.waitForURL(/\/billing$/);
    await row(page, "NW-0007").waitFor();
    await ready(page);
    const figures = page.getByRole("region", { name: "Payments in numbers" });
    assert.match(await figures.textContent(), /Collected\$76\.75.*Refunded\$0\.00.*Disputed\$0\.00Open or lost.*Failed attempts1\$49\.00 attempted.*Outstanding now\$49\.001 open invoice/);
    assert.match(await row(page, "HB-0001").textContent(), /Visa ending 4242.*\$49\.00.*Failed/);
    await button(page, "Show table").click();
    await panel(page, "Net revenue collected, last 12 months").waitFor();
    await button(page, "Show chart").click();
    await page.getByRole("combobox", { name: "Days shown" }).selectOption("7");
    await page.waitForURL(/period=7/);
    // The days of the list are its own.
    await page.getByRole("combobox", { name: "Date" }).selectOption("30");
    await page.waitForURL((url) => url.searchParams.get("date") === "30" && url.searchParams.get("period") === "7");
    await page.getByRole("button", { name: "Actions for Northwind Studio, NW-0007" }).click();
    await page.getByRole("menuitem", { name: "View invoice" }).waitFor();
    assert.equal(await page.getByRole("menuitem", { name: "Refund" }).count(), 0);
    await page.keyboard.press("Escape");
    const [file] = await Promise.all([page.waitForEvent("download"), button(page, "Export").click()]);
    assert.match(readFileSync(await file.path(), "utf8"), /NW-0007/);
    await everyWidth(page, "billing");
    await page.getByRole("navigation", { name: "Billing sections" }).getByRole("link", { name: "Invoices" }).click();
    await page.waitForURL(/\/billing\/invoices$/);
    await go(page, "/billing/invoices?status=OPEN");
    await row(page, "HB-0001").waitFor();
    await ready(page);
    assert.equal(await page.locator("tbody tr").count(), 1);
    await go(page, "/billing/invoices");
    await row(page, "NW-0007").waitFor();
    await everyWidth(page, "invoices");
    await go(page, "/billing/failed");
    await row(page, "HB-0001").waitFor();
    assert.match(await row(page, "HB-0001").textContent(), /\$49\.00.*Not enough funds.*1.*4 d ago/s);
    await everyWidth(page, "failed-payments");
    await row(page, "HB-0001").getByRole("link").click();
    await page.getByRole("heading", { name: "Invoice HB-0001" }).waitFor();
    assert.match(await panel(page, "Billed to").textContent(), /Still to pay\$49\.00/);
    for (const name of ["Refund", "Retry payment", "Email copy"]) assert.equal(await button(page, name).count(), 0, name);
    await go(page, `/billing/invoices/${await idOf("NW-0007")}`);
    await panel(page, "Lines").waitFor();
    assert.match(await panel(page, "Lines").textContent(), /1 × Folio.*\$49\.00.*Coupon PARTNER25.*−\$12\.25.*Total.*\$36\.75/s);
    await page.context().route("https://pay.stripe.com/**", (route) => route.fulfill({ contentType: "text/html", body: "<title>PDF</title>" }));
    const [pdf] = await Promise.all([page.waitForEvent("popup"), button(page, "Download PDF").click()]);
    await pdf.waitForURL(/^https:\/\/pay\.stripe\.com\/invoice\/\d+\/pdf$/);
    await pdf.close();
    stripe.state.silent = (asked) => (/^GET \/invoices\//.test(asked) ? "before" : null);
    await button(page, "Download PDF").click();
    await toast(page, "The PDF could not be opened");
    stripe.state.silent = null;
    await go(page, "/billing/invoices/00000000-0000-4000-8000-000000000000");
    await page.getByRole("heading", { name: /not found/i }).waitFor();
    await page.context().close();
  });

  await t.test("a role without billing.view sees neither the pages, the link nor a business's invoices", async () => {
    const page = await open(support);
    for (const path of ["/billing", "/billing/invoices", "/billing/failed", "/billing/refunds", `/billing/invoices/${await idOf("NW-0007")}`]) {
      await go(page, path);
      await page.getByRole("heading", { name: "Access denied" }).waitFor();
    }
    assert.equal(await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Billing & Transactions" }).count(), 0);
    await go(page, `/businesses/${north.id}/subscription`);
    await panel(page, "Subscription").waitFor();
    assert.equal(await panel(page, "Latest invoices").count(), 0);
    await page.context().close();
  });

  await t.test("AC-OPS-057 a refund is checked in the form, then made once", async () => {
    const page = await open(biller);
    await go(page, "/billing");
    await row(page, "NW-0007").waitFor();
    await page.getByRole("button", { name: "Actions for Harbor & Sons International Shipping Partners, HB-0001" }).click();
    assert.equal(await page.getByRole("menuitem", { name: "Refund" }).getAttribute("aria-disabled"), "true", "a failed payment");
    await page.keyboard.press("Escape");
    await choose(page, "Northwind Studio, NW-0007", "Refund");
    const dialog = page.getByRole("dialog", { name: "Refund payment" });
    const amount = dialog.getByRole("textbox", { name: "Amount" });
    const reason = dialog.getByRole("textbox", { name: "Reason" });
    assert.equal(await amount.inputValue(), "36.75");
    const submit = dialog.getByRole("button", { name: "Refund", exact: true });
    for (const [typed, message] of [["", "Enter an amount."], ["ten", "Enter an amount, such as 29 or 29.50."], ["0.49", "Refund at least $0.50."], ["36.76", "Refund up to $36.75."]]) {
      await amount.fill(typed);
      await submit.click();
      await dialog.getByText(message).waitFor();
      assert.ok(await hasFocus(amount));
    }
    await amount.fill("10");
    await reason.fill("too short");
    await submit.click();
    await dialog.getByText("Write at least 10 characters.").waitFor();
    assert.ok(await hasFocus(reason));
    if (shots) for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(dialog);
      await page.screenshot({ path: join(shots, `refund-dialog-${width}.png`) });
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    assert.equal(latest.amount_refunded, 0);
    await reason.fill(REASON);
    await submit.click();
    await toast(page, "$10.00 refunded");
    await row(page, "NW-0007").getByText("Partly refunded").waitFor();
    assert.equal(latest.amount_refunded, 1000);
    await choose(page, "Northwind Studio, NW-0007", "Refund");
    await dialog.getByText("Up to $26.75. $10.00 of $36.75 went back already.").waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await go(page, "/billing/refunds");
    assert.match(await row(page, "Northwind Studio").textContent(), /NW-0007.*\$10\.00.*Charged twice by mistake.*Bea Billing.*Refunded/s);
    await everyWidth(page, "refunds");
    await page.context().close();
  });

  await t.test("AC-OPS-058 a lost answer and a silent Stripe never lead to a second refund", async () => {
    const page = await open(biller);
    await go(page, `/billing/invoices/${await idOf("PW-0001")}`);
    // The server does it and the answer never reaches the browser.
    let losses = 1;
    const ids = [];
    await page.route("**/refund", async (route) => {
      ids.push(route.request().postDataJSON().requestId);
      if (losses === 0) return route.continue();
      losses -= 1;
      await route.fetch();
      await route.abort();
    });
    await button(page, "Refund").click();
    const dialog = page.getByRole("dialog", { name: "Refund payment" });
    await dialog.getByRole("textbox", { name: "Amount" }).fill("5");
    await dialog.getByRole("textbox", { name: "Reason" }).fill(REASON);
    await dialog.getByRole("button", { name: "Refund", exact: true }).click();
    await dialog.getByText("the refund may have been made").waitFor();
    assert.equal(await dialog.getByRole("textbox", { name: "Amount" }).getAttribute("readonly"), "");
    await dialog.getByRole("button", { name: "Send again" }).click();
    await toast(page, "$5.00 refunded");
    assert.equal(ids[0], ids[1]);
    assert.equal(lost.amount_refunded, 500);

    await go(page, `/billing/invoices/${await idOf("PW-0002")}`);
    stripe.state.silent = (asked) => (asked === "POST /refunds" ? "after" : null);
    await button(page, "Refund").click();
    await dialog.getByRole("textbox", { name: "Reason" }).fill(REASON);
    await dialog.getByRole("button", { name: "Refund", exact: true }).click();
    await toast(page, "Stripe has not answered yet");
    await page.getByText("A refund was asked for and Stripe has not confirmed it.").waitFor();
    await panel(page, "Refunds").getByText("Waiting for Stripe").waitFor();
    assert.equal(await button(page, "Refund").count(), 0);
    if (shots) await page.screenshot({ path: join(shots, "refund-unknown-1440.png"), fullPage: true });
    stripe.state.silent = null;
    await payments.readMoneyDue();
    // The page asks again by itself.
    await panel(page, "Refunds").getByText("Refunded", { exact: true }).waitFor();
    assert.equal(silent.amount_refunded, 2000);
    assert.equal(await count("select count(*) from billing_refunds where workspace_id = $1", [pine.id]), 2);
    await page.context().close();
  });

  await t.test("a disputed payment says so on its invoice, until when to answer, and offers no refund", async () => {
    const cedar = await company("Cedar & Co");
    const charge = stripe.collect(bill(cedar.customer, "CD-0001", { created: ago(1), total: 2000 }), { created: ago(1) });
    const [first, dispute] = [stripe.dispute(charge, { status: "warning_closed", reason: "general", amount: 500 }), stripe.dispute(charge)];
    const known = () => payments.readMoney(cedar.id);
    await known();
    const page = await open(biller);
    await go(page, "/billing");
    const link = page.getByRole("region", { name: "Payments in numbers" }).getByRole("link", { name: /Disputed/ });
    assert.match(await link.textContent(), /\$20\.00/);
    await everyWidth(page, "billing-disputed");
    await link.click();
    await page.waitForURL(/status=DISPUTED(,|%2C)DISPUTE_LOST/);
    await ready(page);
    assert.match(await row(page, "CD-0001").textContent(), /\$20\.00.*Disputed/s);
    assert.equal(await page.locator("tbody tr").filter({ hasText: "NW-0007" }).count(), 0);
    await go(page, `/billing/invoices/${await idOf("CD-0001")}`);
    await page.getByText(/The customer objected to this payment at the bank\. Answer in Stripe’s dashboard by .+ Without an answer the money is lost\./).waitFor();
    const text = await panel(page, "Disputes").textContent();
    assert.match(text, /\$20\.00.*Open.*The cardholder did not make this payment.*answer by/s);
    assert.match(text, /\$5\.00.*Closed.*No particular reason/s);
    assert.equal(await button(page, "Refund").count(), 0);
    assert.equal(first.status, "warning_closed");
    await everyWidth(page, "invoice-disputed");
    stripe.judge(first, "warning_needs_response");
    stripe.judge(dispute, "lost");
    await known();
    await page.reload();
    await page.getByText(/The bank has a question about this payment\. .+ Without an answer it can become a dispute\./).waitFor();
    await panel(page, "Disputes").getByText("Lost", { exact: true }).waitFor();
    assert.equal(await page.getByText("Without an answer the money is lost").count(), 0);
    if (shots) await page.screenshot({ path: join(shots, "invoice-dispute-lost-1440.png"), fullPage: true });
    stripe.judge(dispute, "won");
    await known();
    await page.reload();
    await button(page, "Refund").waitFor();
    await page.context().close();
  });

  await t.test("AC-OPS-059 a retry tells whether the bank declined, nobody answered or the money came", async () => {
    const page = await open(biller);
    await go(page, `/billing/invoices/${await idOf("HB-0001")}`);
    const dialog = page.getByRole("dialog", { name: /^Collect \$49\.00 from Harbor/ });
    const retry = async () => {
      await button(page, "Retry payment").click();
      await dialog.getByRole("button", { name: "Retry payment" }).click();
    };
    stripe.state.decline = "expired_card";
    await button(page, "Retry payment").click();
    await dialog.getByText("The last attempt failed: Not enough funds.").waitFor();
    if (shots) await page.screenshot({ path: join(shots, "retry-dialog-1440.png") });
    await dialog.getByRole("button", { name: "Retry payment" }).click();
    await toast(page, "The card has expired");
    await panel(page, "Payment attempts").getByText(/The card has expired/).waitFor();
    stripe.state.decline = "no_card";
    await retry();
    await dialog.getByText(/may have no saved payment method/).waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    stripe.state.decline = null;
    stripe.state.silent = (asked) => (/\/pay$/.test(asked) ? "after" : null);
    await retry();
    await toast(page, "Stripe has not answered yet");
    await page.getByText("Stripe has not said how it ended").waitFor();
    assert.equal(await button(page, "Retry payment").count(), 0);
    stripe.state.silent = null;
    await payments.readMoneyDue();
    await page.locator("main").getByText("Paid", { exact: true }).first().waitFor();
    assert.equal(stripe.charges.filter(({ customer, status }) => customer === harbor.customer && status === "succeeded").length, 1);
    await everyWidth(page, "invoice");
    await button(page, "Email copy").click();
    await page.getByRole("dialog", { name: "Email invoice HB-0001?" }).getByRole("button", { name: "Send email" }).click();
    await toast(page, "To 1 Owner.");
    await go(page, "/billing/failed");
    await page.getByRole("heading", { name: "No failed payments" }).waitFor();
    await page.context().close();
  });

  await t.test("invoices are found by number, on their business, and in what a coupon saved", async () => {
    const page = await open(viewer);
    await go(page, `/businesses/${north.id}/subscription`);
    const invoices = panel(page, "Latest invoices");
    await invoices.getByText("NW-0007").waitFor();
    assert.equal(await invoices.getByRole("listitem").count(), 5);
    await invoices.getByRole("link", { name: "All 7 invoices" }).waitFor();
    await everyWidth(page, "business-invoices");
    await page.keyboard.press("Control+k");
    await page.getByRole("combobox", { name: "Search" }).fill("NW-0007");
    await page.getByRole("option", { name: /NW-0007.*Northwind Studio · Paid/ }).click();
    await page.getByRole("heading", { name: "Invoice NW-0007" }).waitFor();
    await panel(page, "Lines").getByRole("link", { name: "PARTNER25" }).click();
    await page.getByText("$12.25 on paid invoices").waitFor();
    await page.context().close();
  });

  await t.test("a list that cannot be read says so and offers another try", async () => {
    const page = await open(viewer);
    await page.route("**/billing/revenue?**", (route) => route.fulfill({ status: 500, json: {} }));
    await go(page, "/billing");
    await page.getByText(/The figures/).waitFor({ timeout: 20_000 });
    await row(page, "NW-0007").waitFor();
    await page.unroute("**/billing/revenue?**");
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("region", { name: "Payments in numbers" }).waitFor();
    await page.context().close();
  });

  assert.deepEqual(problems, []);
});
