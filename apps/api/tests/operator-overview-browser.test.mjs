import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Worker } from "bullmq";
import { chromium } from "playwright";
import { JobQueues } from "../dist/platform/public.js";
import { startConsole } from "./operator-stack.mjs";
import { sellPlan, subscribeTo } from "./plan-rows.mjs";
import { focusWithin, hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const DAY = 86_400_000;
const dayOf = (time) => new Date(time).toISOString().slice(0, 10);

// TC-OPS-009, the overview, the bell, the status and the search in Chromium. The figures are tested in operator-overview.
test("TC-OPS-009 overview and notifications in the platform admin", async (t) => {
  const { app, admin, adminOrigin, operator, entries, user, workspace, cleanup } = await startConsole(t, "folio_operator_overview_ui_test", { web: true });
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  async function open(who, viewport = { width: 1440, height: 900 }) {
    const context = await chrome.newContext({ viewport, reducedMotion: "reduce", acceptDownloads: true });
    context.setDefaultTimeout(10_000);
    await context.addCookies([...who.jar].map(([name, value]) => ({ name, value, url: adminOrigin })));
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    return page;
  }
  const shot = async (page, name, options = { fullPage: true }) => shots && page.screenshot({ path: join(shots, `${name}.png`), ...options });
  const go = (page, path) => page.goto(adminOrigin + path);
  const ready = (page) => page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  const panel = (page, name) => page.getByRole("region", { name, exact: true });
  const metric = (page, name) => panel(page, "Platform in numbers").locator(".metric").filter({ has: page.getByText(name, { exact: true }) });
  const bell = (page) => page.getByRole("button", { name: /^Notifications/ });
  const notices = (page) => page.getByRole("dialog", { name: "Notifications" });
  const down = (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: randomUUID() } }) });

  const mina = await operator("Super Admin", "Mina Hart");
  const { rows: roles } = await admin.query("insert into operator_roles (name, description, permissions) values ('Money only', 'For this test', '{billing.view}'), ('Users only', 'For this test', '{users.view}') returning name");
  assert.equal(roles.length, 2);
  const bea = await operator("Money only", "Bea Lind");
  const uma = await operator("Users only", "Uma Voss");

  await t.test("a new platform shows no made-up figure and says what comes", async () => {
    const page = await open(mina);
    await go(page, "/");
    await page.waitForURL(`${adminOrigin}/overview`);
    await page.getByRole("heading", { name: "Overview", level: 1 }).waitFor();
    await ready(page);
    assert.equal(await metric(page, "MRR").locator(".v").textContent(), "—");
    assert.match(await metric(page, "Active subscriptions").textContent(), /—.*Not measured/);
    for (const text of ["Nothing needs attention", "No revenue yet", "No subscriptions yet", "No businesses yet"]) await page.getByText(text, { exact: true }).first().waitFor();
    await page.getByRole("link", { name: "System status: Not measured" }).waitFor();
    await bell(page).click();
    await notices(page).getByText("No notifications").waitFor();
    await shot(page, "overview-empty");
    await page.context().close();
  });

  // A year of a small platform.
  const people = [];
  for (const [name, email] of [["Olga Berg", "olga@northwind.test"], ["Ravi Costa", "ravi@fabrikam.test"], ["Ines Falk", "ines@contoso.test"]]) people.push(await user(name, email));
  for (const [code, name, interval, price, currency] of [["starter", "Starter", "MONTH", 1900, "USD"], ["growth", "Growth", "MONTH", 4900, "USD"], ["scale", "Scale yearly", "YEAR", 118800, "USD"], ["euro", "Growth Europe", "MONTH", 4500, "EUR"]]) {
    await sellPlan(admin, { code, name, interval, price, currency });
  }
  const names = ["Northwind Studio", "Fabrikam Retail", "Contoso Field Services", "Adatum Print", "Lucerne Bakery & Sons", "Tailspin Toys", "Wide World Importers", "Proseware", "Litware Labs", "Graphic Design Institute", "Humongous Assurance", "Alpine Ski House"];
  const states = ["TRIALING", "ACTIVE", "PAST_DUE", "ACTIVE", "TRIALING", "ACTIVE", "ACTIVE", "CANCELING", "ACTIVE", "ACTIVE", "ACTIVE", "ACTIVE"];
  const made = [];
  for (const [n, name] of names.entries()) {
    const space = await workspace(name, [{ user: people[n % 3], role: "OWNER" }]);
    made.push(space);
    // Whole days: with hours on top, a run just after midnight UTC puts a business one calendar day earlier.
    await admin.query("update workspaces set created_at = now() - make_interval(days => $2) where id = $1", [space.id, [0, 1, 6, 19, 28, 47, 80, 130, 165, 220, 300, 340][n]]);
    const state = states[n];
    const later = (days) => new Date(Date.now() + days * DAY);
    await subscribeTo(admin, space.id, ["starter", "growth", "scale", "euro"][n % 4], state, {
      seats: (n % 5) + 2, trial: state === "TRIALING" ? later(n + 1) : null, period: state === "TRIALING" ? null : later(20), grace: state === "PAST_DUE" ? later(3) : null,
    });
    await admin.query("insert into workspace_statistics (workspace_id, day, members, contacts, companies, leads, deals, storage_bytes, automation_rules, api_keys, last_activity_at) values ($1, current_date, 1, 0, 0, 0, 0, 0, 0, 0, now() - make_interval(days => $2))", [space.id, n * 4]);
  }
  await admin.query("insert into billing_invoices (workspace_id, provider_invoice_id, status, currency, subtotal_minor, discount_minor, total_minor, due_minor, lines, attempts, issued_at) values ($1, 'in_unpaid', 'OPEN', 'USD', 118800, 0, 118800, 118800, '[]', 1, now())", [made[2].id]);
  await admin.query("insert into erasure_ledger (workspace_id, registered_at, requested_at, started_at, completed_at) select gen_random_uuid(), now() - interval '400 days', now() - interval '1 day' * n, now() - interval '1 day' * n, now() - interval '1 day' * n from unnest(array[40, 100, 102, 200]) n");
  await admin.query("insert into subscription_statistics (day, plan_code, currency, trialing, active, past_due, mrr_minor) select current_date - n, 'growth', 'USD', 1, 5, 0, 52000 - n * 120 from generate_series(1, 250) n");
  await admin.query("insert into subscription_statistics (day, plan_code, currency, trialing, active, past_due, mrr_minor) select current_date - n, 'euro', 'EUR', 0, 2, 0, 20000 from generate_series(1, 100) n");
  await admin.query("insert into health_samples (component, state, checked_at, slot) select c, case when c = 'webhooks' and d < 2 then 'DEGRADED' else 'OPERATIONAL' end, now() - make_interval(days => d, mins => 1), now() - make_interval(days => d, mins => 1) from unnest(array['api', 'web', 'postgres', 'redis', 'workers', 'webhooks', 'email']) c, generate_series(0, 80) d");
  const { rows: [incident] } = await admin.query("insert into incidents (component, title, status, started_at) values ('webhooks', 'Webhook processing is degraded', 'INVESTIGATING', now() - interval '3 hours') returning id");
  const queue = app.get(JobQueues).queue("jobs");
  const failing = new Worker("jobs", async () => { throw new Error("No"); }, { connection: queue.opts.connection, prefix: queue.opts.prefix });
  cleanup.push(() => failing.close());
  await Promise.all([1, 2, 3].map((n) => queue.add("data-transfer.export", {}, { attempts: 1, jobId: `dead-${n}` })));
  for (const end = Date.now() + 15_000; (await queue.getJobCountByTypes("failed")) < 3; ) {
    assert.ok(Date.now() < end, "the jobs gave up");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await failing.close();
  const week = dayOf(Date.now() - 9 * DAY);
  const tell = (who, kind, subject, business, hours) => admin.query("insert into operator_notifications (operator_id, kind, subject, business_id, created_at) values ($1, $2, $3, $4, now() - make_interval(hours => $5))", [who.id, kind, subject, business ?? null, hours]);
  await tell(mina, "NEW_BUSINESS", made[0].id, made[0].id, 2);
  await tell(mina, "INCIDENT", incident.id, null, 3);
  await tell(mina, "PAYMENT_FAILED", `${made[2].id} 1`, made[2].id, 6);
  await tell(mina, "DEAD_JOB", `jobs data-transfer.export ${dayOf(Date.now())}`, null, 7);
  await tell(mina, "BUSINESS_SUSPENDED", randomUUID(), randomUUID(), 8);
  await tell(mina, "WEEKLY_SUMMARY", week, null, 30);
  await tell(bea, "PAYMENT_FAILED", `${made[2].id} 1`, made[2].id, 6);

  await t.test("AC-OPS-042 the page shows the figures, what needs somebody and what happened, and each leads on", async () => {
    const page = await open(mina);
    await go(page, "/overview");
    await ready(page);
    await shot(page, "overview-1440");
    assert.equal(await metric(page, "Total businesses").locator(".v").textContent(), "12");
    assert.match(await metric(page, "Total businesses").textContent(), /\+5\s*in period/);
    assert.match(await metric(page, "New registrations").textContent(), /^New registrations5/);
    await metric(page, "MRR in EUR").waitFor();
    const attention = panel(page, "Needs attention").getByRole("listitem");
    assert.deepEqual((await attention.allTextContents()).map((text) => text.replace(/ (began|a month).*/, "")), [
      "Webhook processing is degradedWebhook processing · Investigating ·", "3 dead jobsFailed at every attempt", "1 past-due subscription$1,188.00 unpaid", "1 trial ends within 3 daysRead-only afterwards, unless they choose a plan",
    ]);
    assert.equal(await panel(page, "Latest registrations").locator("tbody tr").count(), 6);
    await panel(page, "System health").getByText("Degraded").first().waitFor();
    // Both charts read as tables too, and say where nothing was measured.
    await panel(page, "Business growth").getByRole("button", { name: "Show table" }).click();
    assert.equal(await panel(page, "Business growth").locator("tbody tr").count(), 12);
    const revenue = panel(page, "Monthly recurring revenue");
    await revenue.getByRole("button", { name: "USD" }).click();
    await revenue.getByRole("button", { name: "Show table" }).click();
    assert.match(await revenue.locator("tbody tr").first().textContent(), /Not measured/);
    assert.match(await revenue.locator("tbody tr").last().textContent(), /\$[\d,]+\.\d\d/);
    await panel(page, "Needs attention").getByRole("link", { name: /3 dead jobs/ }).click();
    await page.waitForURL(/\/jobs\?status=dead$/);
    await page.goBack();
    await metric(page, "New registrations").click();
    await page.waitForURL(/\/businesses\?date=custom&from=\d{4}-\d\d-\d\d&to=/);
    await page.getByText("1–5 of 5").waitFor();
    await page.context().close();
  });

  await t.test("the pointer names the values of a chart", async () => {
    const page = await open(mina);
    await go(page, "/overview");
    await ready(page);
    const chart = panel(page, "Business growth").locator(".chart");
    await chart.scrollIntoViewIfNeeded();
    const box = await chart.boundingBox();
    await page.mouse.move(box.x + box.width - 30, box.y + 80);
    assert.match(await chart.locator(".chart-tip").textContent(), /\d{4}Gained\d+Lost\d+/);
    await shot(page, "overview-hover");
    await page.context().close();
  });

  await t.test("AC-OPS-042 the range is in the address, own dates too, and dates that make no sense are refused", async () => {
    const page = await open(mina);
    await go(page, "/overview");
    await ready(page);
    const choice = page.getByRole("combobox", { name: "Days shown" });
    await choice.selectOption("7");
    await page.waitForURL(/\?date=7$/);
    await ready(page);
    assert.equal(await metric(page, "New registrations").locator(".v").textContent(), "3");
    await choice.selectOption("custom");
    await page.waitForURL(/\?date=custom&from=.*&to=/);
    await page.getByLabel("From", { exact: true }).fill(dayOf(Date.now() - 20 * DAY));
    await page.waitForURL(new RegExp(`from=${dayOf(Date.now() - 20 * DAY)}`));
    await page.getByText(/compared with/).waitFor();
    await ready(page);
    assert.equal(await metric(page, "New registrations").locator(".v").textContent(), "4");
    await shot(page, "overview-own-dates");
    await page.reload();
    await ready(page);
    assert.equal(await metric(page, "New registrations").locator(".v").textContent(), "4", "a reload keeps the days");
    await go(page, `/overview?date=custom&from=2026-12-20&to=2026-12-01`);
    await page.getByRole("alert").filter({ hasText: "The first day comes after the last one." }).waitFor();
    for (const nonsense of ["from=<script>&to=x", "from=2026-02-31&to=2026-03-10"]) {
      await go(page, `/overview?date=custom&${nonsense}`);
      await ready(page);
      assert.equal(await choice.inputValue(), "30", "nonsense is the usual range");
    }
    // The past: who was active then is not known, and nothing pretends it is.
    await go(page, `/overview?date=custom&from=${dayOf(Date.now() - 60 * DAY)}&to=${dayOf(Date.now() - 50 * DAY)}`);
    await ready(page);
    assert.match(await metric(page, "Active users").textContent(), /—.*Known only up to today/);
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export summary" }).click()]);
    assert.match(file.suggestedFilename(), /^platform-summary-/);
    assert.match(readFileSync(await file.path(), "utf8"), /Total businesses/);
    assert.equal((await entries("action = 'overview.export'")).length, 1);
    await page.context().close();
  });

  await t.test("AC-OPS-043 a role sees its own parts only, without holes, and no way to what it may not open", async () => {
    const money = await open(bea);
    const answers = [];
    money.on("response", async (res) => /operator\/overview\?/.test(res.url()) && answers.push(await res.text()));
    await go(money, "/overview");
    await ready(money);
    await money.getByText("MRR in USD").waitFor();
    for (const name of ["Needs attention", "Business growth", "System health", "Latest registrations", "Latest administrator actions"]) assert.equal(await panel(money, name).count(), 0, name);
    assert.equal(await money.getByRole("link", { name: /^System status/ }).count(), 0);
    await shot(money, "overview-money");
    await bell(money).click();
    await notices(money).getByText("Contoso Field Services").waitFor();
    assert.equal(await notices(money).getByRole("link").count(), 0, "this role cannot open the business");
    await notices(money).getByRole("button", { name: /Payment failed/ }).click();
    await money.getByRole("button", { name: "Notifications", exact: true }).waitFor();
    const { rows: [bill] } = await admin.query("select id from billing_invoices where provider_invoice_id = 'in_unpaid'");
    const { rows: [paid] } = await admin.query("insert into billing_payments (workspace_id, provider_charge_id, invoice_id, status, currency, amount_minor, occurred_at) values ($1, 'ch_disputed', $2, 'SUCCEEDED', 'USD', 118800, now() - interval '400 days') returning id", [made[2].id, bill.id]);
    const { rows: [dispute] } = await admin.query("insert into billing_disputes (workspace_id, payment_id, provider_dispute_id, state, currency, amount_minor, respond_by, opened_at) values ($1, $2, 'du_open', 'OPEN', 'USD', 118800, now() + interval '7 days', now()) returning id", [made[2].id, paid.id]);
    await tell(bea, "DISPUTE", `${dispute.id} OPEN`, made[2].id, 1);
    await tell(bea, "DISPUTE_DUE", `${dispute.id} OPEN`, made[2].id, 0);
    await money.reload();
    await money.getByRole("button", { name: "Notifications, 2 unread" }).click();
    await settled(notices(money));
    await shot(money, "notifications-dispute", {});
    assert.equal(await notices(money).getByRole("link", { name: /Dispute still unanswered/ }).getAttribute("href"), `/billing/invoices/${bill.id}`);
    await notices(money).getByRole("link", { name: /Disputed payment, answer needed.*Contoso Field Services/s }).click();
    await money.waitForURL(`${adminOrigin}/billing/invoices/${bill.id}`);
    await money.getByText(/Without an answer the money is lost/).waitFor();
    await admin.query("delete from billing_disputes");
    await money.context().close();

    const plain = await open(uma);
    const texts = [];
    plain.on("response", async (res) => /operator\/overview\?/.test(res.url()) && texts.push(await res.text()));
    await go(plain, "/overview");
    await metric(plain, "Active users").waitFor();
    await ready(plain);
    assert.ok(texts.length > 0 && texts.every((text) => !/revenue|mrr/i.test(text)), "revenue is not in the answer");
    assert.equal(await plain.getByText("MRR").count(), 0);
    await plain.context().close();
  });

  await t.test("AC-OPS-044 the bell counts, opens what it tells of, and reading all clears it", async () => {
    const page = await open(mina);
    await go(page, "/overview");
    await page.getByRole("button", { name: "Notifications, 6 unread" }).click();
    const list = notices(page);
    await settled(list);
    assert.equal(await list.getByRole("listitem").count(), 6);
    await list.getByText("A business that was erased since").waitFor();
    await shot(page, "notifications", {});
    await list.getByRole("link", { name: /Incident/ }).click();
    await page.waitForURL(`${adminOrigin}/health?incident=${incident.id}`);
    await page.getByRole("dialog", { name: "Incident" }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Notifications, 5 unread" }).click();
    await list.getByRole("link", { name: /Weekly summary/ }).click();
    await page.waitForURL(`${adminOrigin}/overview?date=custom&from=${week}&to=${dayOf(Date.parse(week) + 6 * DAY)}`);
    await page.getByRole("button", { name: "Notifications, 4 unread" }).click();
    // A refusal puts the count back and says so.
    await page.route("**/operator/notifications/read", down, { times: 1 });
    // The page then reads the list again. The next notice must come after that, or the page has already shown it.
    let refused = false;
    const readAgain = page.waitForResponse((response) => {
      if (response.url().endsWith("/operator/notifications/read")) refused = true;
      return refused && response.url().endsWith("/operator/notifications");
    });
    await list.getByRole("button", { name: "Mark all as read" }).click();
    await page.getByText("Not marked as read").waitFor();
    await page.getByRole("button", { name: "Notifications, 4 unread" }).waitFor();
    await readAgain;
    // One that arrives while the list is open was not seen, and stays unread.
    await tell(mina, "NEW_BUSINESS", made[1].id, made[1].id, 0);
    await list.getByRole("button", { name: "Mark all as read" }).click();
    await page.getByRole("button", { name: "Notifications, 1 unread" }).waitFor();
    await list.getByRole("button", { name: "Mark all as read" }).click();
    await page.getByRole("button", { name: "Notifications", exact: true }).waitFor();
    assert.ok(await list.getByRole("button", { name: "Mark all as read" }).isDisabled());
    await page.keyboard.press("Escape");
    assert.ok(await hasFocus(bell(page)), "the focus goes back to the bell");
    await page.reload();
    await page.getByRole("button", { name: "Notifications", exact: true }).waitFor();
    await page.context().close();
  });

  await t.test("the status and the count of dead jobs are on every page, and an answer that fails is not called healthy", async () => {
    const page = await open(mina);
    await go(page, "/account");
    await page.getByRole("link", { name: "System status: Degraded, 1 open incident" }).waitFor();
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Background Jobs, 3 dead jobs" }).waitFor();
    await page.route("**/operator/platform-status", down);
    await page.reload();
    await page.getByRole("link", { name: "System status: Status unknown" }).waitFor();
    await page.context().close();
  });

  await t.test("a failed load can be tried again, and a failed refresh keeps the figures", async () => {
    const page = await open(mina);
    await page.clock.install();
    await page.route("**/operator/overview?*", down);
    await go(page, "/overview");
    await page.getByRole("heading", { name: "This did not load" }).waitFor();
    await page.unroute("**/operator/overview?*");
    await page.getByRole("button", { name: "Try again" }).click();
    await metric(page, "Total businesses").waitFor();
    await ready(page);
    await page.route("**/operator/overview?*", down);
    await page.clock.runFor(301_000);
    await page.getByText("This page could not be brought up to date.").waitFor();
    assert.equal(await metric(page, "Total businesses").locator(".v").textContent(), "12");
    await page.context().close();
  });

  await t.test("the search finds businesses and users with the keyboard, and only what the role may see", async () => {
    const page = await open(mina);
    await go(page, "/account");
    await page.getByRole("heading", { name: "Mina Hart" }).waitFor();
    await page.keyboard.press("Control+k");
    const field = page.getByRole("combobox", { name: "Search" });
    await field.fill("berg");
    const found = page.getByRole("group", { name: "Users" }).getByRole("option");
    await found.first().waitFor();
    assert.match(await found.first().textContent(), /Olga Berg.*olga@northwind\.test/);
    await field.fill("FABRIKAM");
    await page.getByRole("group", { name: "Businesses" }).getByRole("option", { name: /Fabrikam Retail/ }).waitFor();
    await page.getByRole("group", { name: "Users" }).getByRole("option", { name: /Ravi Costa/ }).waitFor();
    await shot(page, "search", {});
    await field.press("ArrowDown");
    assert.equal(await page.getByRole("option", { selected: true }).textContent(), "Humongous Assuranceravi@fabrikam.test");
    await field.press("ArrowUp");
    await field.press("Enter");
    await page.waitForURL(`${adminOrigin}/businesses/${made[1].id}`);
    await page.keyboard.press("Control+k");
    await field.fill("50% of_nothing");
    await page.getByText("No results for").waitFor();
    await page.route("**/operator/search?*", down);
    await field.fill("contoso");
    await page.getByText("The records could not be searched.").waitFor();
    await page.keyboard.press("Escape");
    await page.keyboard.press("g");
    await page.keyboard.press("o");
    await page.waitForURL(`${adminOrigin}/overview`);
    await page.context().close();

    const other = await open(uma);
    await go(other, "/overview");
    await metric(other, "Active users").waitFor();
    await other.keyboard.press("/");
    await other.getByRole("combobox", { name: "Search" }).fill("fabrikam");
    await other.getByRole("option", { name: /Ravi Costa/ }).waitFor();
    assert.equal(await other.getByRole("group", { name: "Businesses" }).count(), 0);
    await other.context().close();
  });

  await t.test("a page that nobody touches says so, and one in use does not", async () => {
    const page = await open(mina);
    await page.clock.install();
    const minuteLater = async (between = async () => {}) => {
      const [request] = await Promise.all([
        page.waitForRequest((asked) => asked.url().endsWith("/operator/notifications")),
        (async () => {
          await page.clock.runFor(35_000);
          await between();
          await page.clock.runFor(30_000);
        })(),
      ]);
      // The next minute starts with the answer, so it has to be there before the clock goes on.
      await (await request.response()).finished();
      await new Promise((resolve) => setTimeout(resolve, 200));
      return request.headers()["x-folio-unattended"];
    };
    const [first] = await Promise.all([page.waitForResponse((answer) => answer.url().endsWith("/operator/notifications")), go(page, "/overview")]);
    assert.equal(first.request().headers()["x-folio-unattended"], undefined, "a person has just come here");
    await ready(page);
    await minuteLater();
    assert.equal(await minuteLater(), "1", "the page went on by itself");
    assert.equal(await minuteLater(() => page.mouse.move(200, 200)), undefined, "somebody is there again");
    await page.context().close();
  });

  await t.test("every width fits, every control has a name, and a phone reaches everything", async () => {
    await admin.query("update workspaces set name = 'The Very Long Company Name of Northwind Traders and Daughters International Holding' where id = $1", [made[0].id]);
    await Promise.all(
      [390, 768, 1024, 1440].map(async (width) => {
        const page = await open(mina, { width, height: 900 });
        for (const [path, name] of [["/overview", "overview"], ["/overview?date=custom&from=2026-01-01&to=2026-12-25", "overview-own"]]) {
          await go(page, path);
          await ready(page);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${path} at ${width}`);
          const nameless = await page.evaluate(() => [...document.querySelectorAll("button, a, input, select")].filter((node) => node.checkVisibility() && !(node.getAttribute("aria-label") || node.textContent.trim() || node.labels?.length)).map((node) => node.outerHTML));
          assert.deepEqual(nameless, []);
          await shot(page, `${name}-${width}`);
        }
        await bell(page).click();
        await settled(notices(page));
        assert.ok(await focusWithin(notices(page)));
        const box = await notices(page).boundingBox();
        assert.ok(box.x >= 0 && box.x + box.width <= width, `the notifications fit at ${width}`);
        await shot(page, `notifications-${width}`, {});
        await page.context().close();
      }),
    );
  });

  assert.deepEqual(problems, []);
});
