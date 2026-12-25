import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startConsole } from "./operator-stack.mjs";
import { focusWithin, hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const NOTE = "Sent mail to a bought list. May return with a signed list policy.";

// TC-OPS-006, the Businesses pages in Chromium. What the server does is tested in operator-businesses.
test("TC-OPS-006 businesses in the platform admin", async (t) => {
  const { admin, adminOrigin, operator, entries, user, workspace, cleanup } = await startConsole(t, "folio_operator_businesses_ui_test", { web: true });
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
  const shot = async (page, name) => shots && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  const go = (page, path) => page.goto(adminOrigin + path);
  const ready = (page) => page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  const row = (page, name) => page.locator("tbody tr").filter({ hasText: name });
  const metric = (page, name) => page.getByRole("region", { name: "Businesses in numbers" }).locator(".metric").filter({ has: page.getByText(name, { exact: true }) });

  const sam = await operator("Security Admin", "Sam Rivera");
  const viewer = await operator("Read-only Admin", "Theo Marsh");
  await admin.query("insert into operator_roles (name, description, permissions) values ('Coupons only', 'For this test', '{coupons.view}')");
  const cas = await operator("Coupons only", "Cas Lind");

  await t.test("without businesses the list says so", async () => {
    const page = await open(viewer);
    await go(page, "/businesses");
    await page.getByRole("heading", { name: "No businesses yet" }).waitFor();
    await metric(page, "All businesses").locator(".v").filter({ hasText: /^0$/ }).waitFor();
    await page.context().close();
  });

  await admin.query(`insert into billing_plans (code, name, interval, price_minor, currency, entitlements, sample) values
    ('starter', 'Starter', 'MONTH', 1900, 'EUR', '{"seats": 3, "storage_bytes": 1073741824, "automation_rules": 5, "api_keys": 0, "campaign_emails_month": 500}', true),
    ('growth', 'Growth', 'YEAR', 49000, 'EUR', '{"seats": 50, "storage_bytes": 53687091200, "automation_rules": 50, "automation_runs_hour": 1000, "automation_history_days": 90, "api_keys": 20, "campaign_emails_month": 10000, "ai_credits_month": 0}', true)`);
  const olga = await user("Olga Owner", "olga@northwind.test");
  const people = [];
  for (const [name, role] of [["Ada Lindqvist", "ADMIN"], ["Rae Moreno", "REP"], ["Max Oduya", "MANAGER"]]) people.push({ user: await user(name), role });
  const gil = await user("Gil Gone");
  const north = await workspace("Northwind Studio", [{ user: olga, role: "OWNER" }, ...people, { user: gil, role: "REP", status: "DEACTIVATED" }]);
  const finn = await user("Finn Founder", "finn@fabrikam.test");
  const plain = await workspace("Fabrikam", [{ user: finn, role: "OWNER" }]);
  await admin.query("insert into subscriptions (workspace_id, plan_code, state, seats, period_ends_at) values ($1, 'growth', 'ACTIVE', 4, now() + interval '20 days')", [north.id]);
  await admin.query("insert into usage_meters (workspace_id, key, period, used) values ($1, 'campaign_emails_month', to_char(now() at time zone 'UTC', 'YYYY-MM'), 8900)", [north.id]);
  await admin.query("insert into workspace_statistics (workspace_id, day, members, contacts, companies, leads, deals, storage_bytes, automation_rules, api_keys, last_activity_at) values ($1, (now() at time zone 'UTC')::date, 4, 1250, 310, 480, 96, 7730941133, 52, 3, now() - interval '3 hours')", [north.id]);
  const trades = ["Harbor", "Lantern", "Copper", "Willow", "Granite", "Juniper", "Maple", "Orchard", "Quarry", "Saffron"];
  const kinds = ["Bakery", "Supply", "Print Works", "Travel", "Dental"];
  for (let n = 0; n < 30; n++) {
    const owner = await user(`${["Mara", "Jonas", "Ines", "Tomas", "Lucia"][n % 5]} ${["Holt", "Berg", "Costa", "Novak", "Reyes", "Falk"][n % 6]}`);
    const made = await workspace(`${trades[n % 10]} ${kinds[n % 5]}${n >= 10 ? ` ${n}` : ""}`, [{ user: owner, role: "OWNER" }]);
    await admin.query("update workspaces set created_at = now() - make_interval(days => $2) where id = $1", [made.id, n * 9 + 1]);
    if (n % 6 !== 5)
      await admin.query("insert into subscriptions (workspace_id, plan_code, state, seats, trial_ends_at, period_ends_at, grace_ends_at) values ($1, $2, $3, 2, now() + interval '4 days', now() + interval '9 days', now() + interval '5 days')", [made.id, n % 2 ? "starter" : "growth", ["TRIALING", "ACTIVE", "PAST_DUE", "CANCELING", "LOCKED"][n % 5]]);
  }

  await t.test("AC-OPS-025 the list shows, searches, filters, sorts and exports, and keeps its state in the address", async () => {
    const page = await open(viewer);
    await go(page, "/");
    await page.waitForURL(/\/overview$/);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Businesses" }).click();
    await page.waitForURL(/\/businesses$/);
    await row(page, "Northwind Studio").waitFor();
    assert.equal(await metric(page, "All businesses").locator(".v").textContent(), "32");
    await shot(page, "businesses");
    assert.match(await row(page, "Northwind Studio").textContent(), /olga@northwind\.test.*Olga Owner.*Growth.*4.*Active.*3 h ago/s);
    assert.match(await row(page, "Fabrikam").textContent(), /None/, "no subscription is not a plan");
    await page.getByRole("searchbox", { name: "Search name, owner or ID" }).fill("finn@fab");
    await page.waitForURL(/search=finn/);
    await page.getByText("1–1 of 1").waitFor();
    await page.getByRole("button", { name: "Clear" }).click();
    await metric(page, "Past due").click();
    await page.waitForURL(/subscription=PAST_DUE/);
    await page.getByText(/1–\d+ of \d+/).waitFor();
    await ready(page);
    for (const text of await page.locator("tbody tr").allTextContents()) assert.match(text, /Past due/);
    await page.getByRole("button", { name: "Members" }).click();
    await page.waitForURL(/sort=-members/);
    await page.reload();
    await page.getByRole("columnheader", { name: "Members" }).waitFor();
    assert.equal(await page.getByRole("columnheader", { name: "Members" }).getAttribute("aria-sort"), "descending");
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
    assert.match(file.suggestedFilename(), /^businesses-\d{4}-\d\d-\d\d\.csv$/);
    assert.match(readFileSync(await file.path(), "utf8"), /PAST_DUE/);
    await page.getByRole("searchbox", { name: "Search name, owner or ID" }).fill("nothing like this");
    await page.getByRole("heading", { name: "No matches" }).waitFor();
    // A viewer looks and changes nothing.
    await go(page, "/businesses?search=northwind");
    await page.getByRole("button", { name: "Actions for Northwind Studio" }).click();
    await page.getByRole("menuitem", { name: "Review activity" }).waitFor();
    assert.equal(await page.getByRole("menuitem", { name: "Suspend business" }).count(), 0);
    await page.context().close();
  });

  await t.test("AC-OPS-025 AC-OPS-026 every tab of a business has its own address and shows counts, never records", async () => {
    const page = await open(viewer);
    await go(page, "/businesses?search=northwind");
    await row(page, "Northwind Studio").click();
    await page.getByRole("heading", { name: "Northwind Studio", level: 1 }).waitFor();
    await ready(page);
    await page.getByText("€490.00 per seat a year").waitFor();
    await page.getByRole("region", { name: "Account history" }).getByText("Nothing yet").waitFor();
    assert.equal(await page.getByRole("button", { name: "Suspend business" }).count(), 0);
    await shot(page, "business");
    const tab = async (name, path) => {
      await page.getByRole("navigation", { name: "Business sections" }).getByRole("link", { name }).click();
      await page.waitForURL(`${adminOrigin}/businesses/${north.id}/${path}`);
      await ready(page);
      await shot(page, `business-${path}`);
    };
    await admin.query("insert into workspace_memberships (workspace_id, user_id, role) values ($1, $2, 'OWNER')", [plain.id, olga.id]);
    await tab("Workspaces", "workspaces");
    assert.match(await row(page, "This business").textContent(), /4.*1,250.*310.*480.*96/s);
    assert.equal(await row(page, "Fabrikam").getByRole("link").getAttribute("href"), `/businesses/${plain.id}`, "the Owner's other business can be opened");
    await tab("Members", "members");
    await row(page, "Gil Gone").getByText("Deactivated").waitFor();
    assert.match(await page.locator("tbody tr").first().textContent(), /Olga Owner.*Owner/s, "the Owner comes first");
    await page.getByRole("searchbox", { name: "Search name or email" }).fill("rae");
    await page.getByText("1–1 of 1").waitFor();
    await tab("Subscription", "subscription");
    await page.getByText("Paid until").waitFor();
    await tab("Usage & Limits", "usage");
    const usage = page.locator(".usage");
    await usage.filter({ hasText: "Members" }).getByText("Near limit").waitFor();
    await usage.filter({ hasText: "Active automation rules" }).getByText("Over limit").waitFor();
    await usage.filter({ hasText: "Storage" }).getByText("7.2 GB of 50 GB").waitFor();
    await usage.filter({ hasText: "AI credits" }).getByText("Not included").waitFor();
    await tab("Integrations", "integrations");
    await page.getByRole("heading", { name: "No connections" }).waitFor();
    await tab("Activity & Audit", "activity");
    await page.goBack();
    await page.waitForURL(/\/integrations$/);
    for (const path of [`/businesses/${randomUUID()}`, "/businesses/none"]) {
      await go(page, path);
      await page.getByRole("heading", { name: "Business not found" }).waitFor();
    }
    await go(page, `/businesses/${north.id}/invoices`);
    await page.getByRole("heading", { name: "Page not found" }).waitFor();
    // One without a plan, a count or an activity shows that, not zeros.
    await go(page, `/businesses/${plain.id}/workspaces`);
    await page.getByText("Not yet").waitFor();
    await go(page, `/businesses/${plain.id}`);
    await page.getByRole("heading", { name: "No subscription" }).waitFor();
    await page.getByText("None counted yet").waitFor();
    await page.context().close();
  });

  await t.test("AC-OPS-027 suspend asks for everything it needs, shows on every tab, and is lifted again", async () => {
    const page = await open(sam);
    await go(page, `/businesses/${north.id}`);
    const suspend = page.getByRole("button", { name: "Suspend business" });
    await suspend.click();
    const dialog = page.getByRole("dialog", { name: "Suspend Northwind Studio?" });
    await focusWithin(dialog);
    await settled(dialog);
    await dialog.getByText("4 members lose access").waitFor();
    await dialog.getByText("The subscription stays “Active”").waitFor();
    await dialog.getByRole("button", { name: "Suspend business" }).click();
    await dialog.getByText("Choose a reason.", { exact: true }).waitFor();
    await dialog.getByText("Write at least 10 characters.").waitFor();
    await dialog.getByText("Type Northwind Studio exactly.").waitFor();
    assert.ok(await hasFocus(dialog.getByRole("combobox")), "the first wrong field gets the focus");
    await shot(page, "business-suspend-errors");
    await dialog.getByRole("combobox").selectOption({ label: "Terms of service violation" });
    await dialog.getByLabel(/^What happened/).fill(NOTE);
    await dialog.getByLabel(/^Type Northwind Studio/).fill("northwind studio");
    await dialog.getByRole("button", { name: "Suspend business" }).click();
    await dialog.getByText("Type Northwind Studio exactly.").waitFor();
    await dialog.getByLabel(/^Type Northwind Studio/).fill("Northwind Studio");
    // Someone else changes the business meanwhile: nothing happens, what was typed stays, and it can be opened again.
    await admin.query("update workspaces set version = version + 1 where id = $1", [north.id]);
    await dialog.getByRole("button", { name: "Suspend business" }).click();
    await dialog.getByText("This business changed since you loaded it.").waitFor();
    assert.equal(await dialog.getByLabel(/^What happened/).inputValue(), NOTE);
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await ready(page);
    await suspend.click();
    await dialog.getByRole("combobox").selectOption({ label: "Terms of service violation" });
    await dialog.getByLabel(/^What happened/).fill(NOTE);
    await dialog.getByLabel(/^Type Northwind Studio/).fill("Northwind Studio");
    await dialog.getByRole("button", { name: "Suspend business" }).click();
    await page.getByText("Northwind Studio suspended").waitFor();
    const banner = page.getByRole("alert").filter({ hasText: "Terms of service violation" });
    for (const path of ["", "/members", "/subscription", "/activity"]) {
      await go(page, `/businesses/${north.id}${path}`);
      await banner.waitFor();
      assert.match(await banner.textContent(), /Sent mail to a bought list.*By Sam Rivera/s);
      await ready(page);
      await shot(page, `business-suspended${path.replace("/", "-")}`);
    }
    await row(page, "Business: suspend").filter({ hasText: "Success" }).getByText(NOTE).waitFor();
    await page.getByRole("link", { name: "Open in audit log" }).click();
    await page.waitForURL(/\/audit\?businessId=/);
    await row(page, "Business: suspend").filter({ hasText: "Success" }).first().waitFor();
    await go(page, "/businesses?status=SUSPENDED");
    await page.getByText("1–1 of 1").waitFor();
    await page.getByRole("button", { name: "Actions for Northwind Studio" }).click();
    await page.getByRole("menuitem", { name: "Reactivate business" }).click();
    const lift = page.getByRole("dialog", { name: "Reactivate Northwind Studio?" });
    await lift.getByLabel(/^Why access/).fill("The list policy arrived.");
    await shot(page, "business-reactivate");
    await lift.getByRole("button", { name: "Reactivate business" }).click();
    await page.getByText("Northwind Studio reactivated").waitFor();
    await page.getByRole("heading", { name: "No matches" }).waitFor();
    assert.deepEqual((await entries("resource_type = 'business' and result = 'SUCCESS' and action <> 'business.export'")).map(({ action }) => action), ["business.suspend", "business.reactivate"]);
    await page.context().close();
  });

  await t.test("a part that fails says so and can be tried again; a role without the right sees no page", async () => {
    const page = await open(viewer);
    await page.route("**/operator/businesses-summary", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: randomUUID() } }) }), { times: 1 });
    await go(page, "/businesses");
    await page.getByText("The figures did not load.").waitFor();
    await row(page, "Fabrikam").waitFor();
    await page.getByRole("button", { name: "Try again" }).click();
    await metric(page, "Suspended").waitFor();
    await page.route("**/operator/businesses/*/usage", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: randomUUID() } }) }), { times: 1 });
    await go(page, `/businesses/${north.id}/usage`);
    await page.getByRole("heading", { name: "This did not load" }).waitFor();
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByText("Near limit").first().waitFor();
    const other = await open(cas);
    for (const path of ["/businesses", `/businesses/${north.id}`]) {
      await go(other, path);
      await other.getByRole("heading", { name: "Access denied" }).waitFor();
    }
    assert.equal(await other.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Businesses" }).count(), 0);
    await other.context().close();
    await page.context().close();
  });

  await t.test("every page fits from 390 to 1440 px and names its controls", async () => {
    await admin.query("update workspaces set name = 'The Very Long Company Name of Northwind Traders and Daughters International Holding', suspended_at = now(), suspension_category = 'SECURITY_INCIDENT', suspension_note = $2, suspended_by = $3 where id = $1", [north.id, NOTE.repeat(6), sam.id]);
    const pages = ["", "/workspaces", "/members", "/subscription", "/usage", "/integrations", "/activity"].map((path) => `/businesses/${north.id}${path}`);
    await Promise.all(
      [390, 768, 1024, 1440].map(async (width) => {
        const page = await open(sam, { width, height: 900 });
        for (const path of ["/businesses", ...pages]) {
          await go(page, path);
          await page.getByRole("heading", { level: 1 }).waitFor();
          await ready(page);
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `${path} at ${width}`);
          const nameless = await page.evaluate(() => [...document.querySelectorAll("button, a, input, select")].filter((node) => node.checkVisibility() && !(node.getAttribute("aria-label") || node.textContent.trim() || node.labels?.length)).map((node) => node.outerHTML));
          assert.deepEqual(nameless, [], path);
          const hidden = await page.evaluate(() => {
            const [bar, tab] = [document.querySelector("nav.tabs"), document.querySelector('nav.tabs [aria-current="page"]')].map((node) => node?.getBoundingClientRect());
            return bar ? tab.left < bar.left - 1 || tab.right > bar.right + 1 : false;
          });
          assert.equal(hidden, false, `the open tab is in view on ${path} at ${width}`);
          await shot(page, `fit-${path.split("/")[3] ?? (path === "/businesses" ? "list" : "overview")}-${width}`);
        }
        await page.context().close();
      }),
    );
  });

  assert.deepEqual(problems, []);
});
