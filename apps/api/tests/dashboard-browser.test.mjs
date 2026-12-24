import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { choose, chosen } from "./combobox.mjs";
import { chosenIn, pick } from "./controls.mjs";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-ANL-008 Browser: the dashboard. No deals (AC-ANL-033), figures with their definitions, the chart's table by
// keyboard (AC-ANL-032), periods, pipeline and owner in the address, a member's own figures, figures without a value,
// loading, failure, the rate limit, and the layout from 320 to 1440 px.
test("TC-ANL-008 the dashboard in Chromium", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_dashboard_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const call = await client(await app.getUrl());
  const owner = await user("Sam Lee");
  const rep = await user("Rae Rep");
  const ws = await workspace("Northwind Studio", [{ user: owner, role: "OWNER" }, { user: rep, role: "REP" }]);
  const [ownerId, repId] = ws.memberships;
  await admin.query("update workspaces set currency = 'GBP', timezone = 'America/New_York' where id = $1", [ws.id]);
  const pipeline = async (name, open) => {
    const res = await call("POST", "/api/v1/workspaces/{workspaceId}/pipelines", {
      path: `/api/v1/workspaces/${ws.id}/pipelines`,
      as: owner,
      body: {
        name,
        stages: [...open.map(([stage, probability]) => ({ name: stage, category: "OPEN", probability })), { name: "Won", category: "WON", probability: 100 }, { name: "Lost", category: "LOST", probability: 0 }],
      },
    });
    assert.equal(res.status, 201);
    const { id, stages } = res.body.data;
    return { id, stage: Object.fromEntries(stages.map((stage) => [stage.name, stage.id])) };
  };
  const sales = await pipeline("New business", [["New", 10], ["Proposal", 50]]);
  const partners = await pipeline("Partners", [["Intro", 20]]);

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(who) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const base = `${web.origin}/w/${ws.id}/dashboard`;
  /** A figure's value and note, once they read as expected. */
  const figure = async (page, label, value, note) => {
    const box = page.locator("dl > div").filter({ has: page.getByText(label, { exact: true }) });
    await box.getByText(value, { exact: true }).waitFor({ timeout: 10000 });
    if (note) await box.getByText(note, { exact: true }).waitFor({ timeout: 10000 });
  };
  const param = (page, name) => new URL(page.url()).searchParams.get(name);

  const page = await open(owner);
  // Each visit asks for two reports, and a member may ask for 30 a minute; this test makes many visits.
  t.beforeEach(() => redisCommand("FLUSHALL"));

  await t.test("AC-ANL-033: without deals it offers to create one, and draws nothing", async () => {
    await page.goto(`${web.origin}/w/${ws.id}`);
    await page.getByRole("link", { name: "Dashboard" }).click();
    await page.waitForURL(/\/dashboard$/);
    await page.getByRole("heading", { name: "No deals yet" }).waitFor();
    assert.equal(await page.getByRole("img").count(), 0);
    assert.equal(await page.getByText("Open pipeline value").count(), 0);
    await page.getByRole("link", { name: "Create a deal" }).click();
    await page.getByRole("dialog", { name: "New deal" }).waitFor();
    assert.equal(param(page, "new"), null, "reloading does not open the form again");
    await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  });

  const deal = (line, stage, title, amount, owned, close) =>
    admin.query(
      `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order, created_at, closed_at, closing_amount)
       values ($1, $2, $3, $4, $5::numeric, $6, 1024, coalesce($7::timestamptz - interval '12 days', now()), $7, case when $7::timestamptz is null then null else $5::numeric end)`,
      [ws.id, line.id, line.stage[stage], title, amount, owned, close ?? null],
    );
  await deal(sales, "New", "Small site", "1000.00", repId);
  await deal(sales, "Proposal", "Big shop", "3000.50", ownerId);
  await deal(partners, "Intro", "Reseller", "500.00", ownerId);
  for (let n = 1; n <= 5; n += 1) await deal(sales, "Won", `March win ${n}`, "100.00", ownerId, `2026-03-0${n}T17:00:00Z`);
  await deal(sales, "Won", "March win 6", "700.00", repId, "2026-03-20T17:00:00Z");
  await deal(sales, "Lost", "March loss", "50.00", repId, "2026-03-25T17:00:00Z");
  const custom = `${base}?period=custom&from=2026-03-01&to=2026-03-31`;

  await t.test("figures, what they mean, and a dash where there is none", async () => {
    await page.goto(custom);
    await page.getByText("1 to 31 Mar 2026", { exact: true }).waitFor();
    await figure(page, "Open pipeline value", "£4,500.50", "3 open deals, now");
    await figure(page, "Weighted forecast", "£1,700.25");
    await figure(page, "Won value", "£1,200.00", "6 deals won");
    await figure(page, "Win rate", "85.7%", "6 won, 1 lost");
    await figure(page, "Average deal size", "£200.00");
    await figure(page, "Sales cycle", "12 days");
    await figure(page, "Lead conversion", "—", "No leads created in this period");
    await page.getByText("Amounts in GBP.").waitFor();
    await page.getByRole("button", { name: "What win rate means" }).click();
    await page.getByRole("dialog", { name: "Win rate" }).getByText("Won deals divided by won plus lost deals").waitFor();
    await page.keyboard.press("Escape");
    await snap(page, "dashboard-1440");
    await page.goto(`${base}?period=custom&from=2025-01-01&to=2025-01-31`);
    await figure(page, "Win rate", "—", "No deals closed in this period");
    await figure(page, "Average deal size", "—", "No deals won in this period");
    await figure(page, "Won value", "£0.00", "No deals won in this period");
    await page.getByText("No deals closed in this period.", { exact: true }).waitFor();
  });

  await t.test("AC-ANL-032: the chart's numbers as a table, with the keyboard", async () => {
    await page.goto(custom);
    const panel = page.getByRole("region", { name: "Open pipeline by stage: New business" });
    const picture = await panel.getByRole("img").getAttribute("aria-label");
    assert.equal(picture, "Open value by stage, now: New £1,000.00, 1 deal; Proposal £3,000.50, 1 deal");
    await panel.getByRole("button", { name: "Chart" }).focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    const rows = await panel.getByRole("row").evaluateAll((list) => list.map((row) => [...row.children].map((cell) => cell.textContent)));
    assert.deepEqual(rows, [
      ["Stage", "Probability", "Deals", "Value", "Weighted"],
      ["New", "10%", "1", "£1,000.00", "£100.00"],
      ["Proposal", "50%", "1", "£3,000.50", "£1,500.25"],
    ]);
    await panel.getByRole("link", { name: "Proposal" }).click();
    await page.waitForURL(/\/deals\?/);
    await page.getByRole("link", { name: "Big shop" }).first().waitFor();
    assert.equal(await page.getByRole("link", { name: "Small site" }).count(), 0);
  });

  await t.test("the latest closed deals, and all of them as a filtered list", async () => {
    await page.goto(custom);
    const closed = page.getByRole("region", { name: "Closed in this period" });
    await closed.getByRole("link", { name: "March loss" }).waitFor();
    assert.equal(await closed.getByRole("listitem").count(), 5);
    await closed.getByRole("link", { name: "View all 7" }).click();
    await page.getByRole("button", { name: "Filters (3)" }).waitFor();
    await page.getByRole("link", { name: "March win 1" }).first().waitFor();
    assert.equal(await page.getByRole("region", { name: "Deals", exact: true }).locator("tbody tr").count(), 7);
  });

  await t.test("period, pipeline and owner are kept in the address", async () => {
    await page.goto(base);
    await figure(page, "Open pipeline value", "£4,500.50");
    await pick(page, page.getByLabel("Pipeline", { exact: true }), "Partners");
    await figure(page, "Open pipeline value", "£500.00", "1 open deal, now");
    await page.getByRole("region", { name: "Open pipeline by stage: Partners" }).waitFor();
    await choose(page, page.getByRole("search", { name: "Report settings" }), "Owner", "Rae", /Rae Rep/);
    await figure(page, "Open pipeline value", "£0.00", "0 open deals, now");
    await page.getByText("No open deals in this pipeline.").waitFor();
    await page.reload();
    await figure(page, "Open pipeline value", "£0.00", "0 open deals, now");
    assert.match(await chosen(page.getByRole("search", { name: "Report settings" }), "Owner"), /Rae Rep/);
    await page.goBack();
    await figure(page, "Open pipeline value", "£500.00");
    await pick(page, page.getByLabel("Period", { exact: true }), "Last year");
    const year = Number(new Intl.DateTimeFormat("en", { timeZone: "America/New_York", year: "numeric" }).format()) - 1;
    await page.getByText(`1 Jan to 31 Dec ${year}`, { exact: true }).waitFor();
    assert.equal(param(page, "period"), "last-year");

    await pick(page, page.getByLabel("Period", { exact: true }), "Custom dates");
    await page.getByLabel("From", { exact: true }).fill("2026-03-31");
    await page.getByLabel("To", { exact: true }).fill("2026-03-01");
    await page.getByRole("button", { name: "Apply dates" }).click();
    await page.getByText("Choose an end date on or after the start date.").waitFor();
    await page.getByLabel("To", { exact: true }).fill("2027-04-01");
    await page.getByText("Choose a period of at most 366 days.").waitFor();
    assert.equal(param(page, "period"), "last-year", "nothing changes until the dates are right");
    await page.getByLabel("To", { exact: true }).fill("2026-03-31");
    await page.keyboard.press("Enter");
    await page.getByText("31 Mar 2026", { exact: true }).waitFor();
    assert.deepEqual([param(page, "from"), param(page, "to")], ["2026-03-31", "2026-03-31"]);

    for (const bad of ["?period=nonsense", "?period=custom&from=2026-02-30&to=2026-03-01", "?period=custom&from=2020-01-01&to=2026-03-01", `?pipeline=${randomUUID()}&owner=x`]) {
      await page.goto(`${base}${bad}`);
      await figure(page, "Open pipeline value", "£4,500.50");
      assert.equal(await chosenIn(page.getByLabel("Period", { exact: true })), "This month", bad);
    }
  });

  await t.test("a Rep sees only their own figures, also through an Owner's link", async () => {
    const other = await open(rep);
    await other.goto(`${custom}&owner=${ownerId}`);
    await figure(other, "Open pipeline value", "£1,000.00", "1 open deal, now");
    await figure(other, "Won value", "£700.00", "1 deal won");
    assert.equal(await other.getByRole("button", { name: "Owner", exact: true }).count(), 0);
    const closed = other.getByRole("region", { name: "Closed in this period" });
    await closed.getByRole("link", { name: "March loss" }).waitFor();
    assert.equal(await closed.getByRole("listitem").count(), 2);
    await other.context().close();
    await page.goto(`${custom}&owner=${randomUUID()}`);
    await page.getByText("You can only see figures of members whose records you can see.").waitFor();
    await page.getByRole("button", { name: "Show everyone you can see" }).click();
    await figure(page, "Won value", "£1,200.00");
  });

  await t.test("loading, failure with retry, and too many requests", async () => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    const answer = (status, code, requestId) => ({ status, contentType: "application/json", body: JSON.stringify({ error: { code, message: "x", requestId } }) });
    await page.route("**/reports/dashboard?*", async (route) => {
      await held;
      await route.fulfill(answer(503, "UNAVAILABLE", "req-dash"));
    });
    await page.goto(custom);
    await page.getByRole("status").getByText("Loading the dashboard").waitFor();
    release();
    await page.getByText("Reference: req-dash").waitFor();
    await page.unroute("**/reports/dashboard?*");
    await page.route("**/reports/dashboard?*", (route) => route.fulfill(answer(429, "RATE_LIMITED", "req-many")));
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByText("Too many attempts. Wait a while and try again.").waitFor();
    await page.unroute("**/reports/dashboard?*");
    await page.route("**/reports/funnel?*", (route) => route.fulfill(answer(503, "UNAVAILABLE", "req-funnel")));
    await page.getByRole("button", { name: "Try again" }).click();
    await figure(page, "Won value", "£1,200.00");
    await page.getByText("Reference: req-funnel").waitFor();
    await page.unroute("**/reports/funnel?*");
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("region", { name: "Open pipeline by stage: New business" }).waitFor();
  });

  await t.test("coming back to the page shows what changed meanwhile", async () => {
    await page.goto(base);
    await figure(page, "Open pipeline value", "£4,500.50");
    await page.getByRole("link", { name: "Home" }).click();
    await page.waitForURL(`${web.origin}/w/${ws.id}`);
    await admin.query("update deals set amount = 1500.00 where title = 'Reseller' and workspace_id = $1", [ws.id]);
    await page.getByRole("link", { name: "Dashboard" }).click();
    await figure(page, "Open pipeline value", "£5,500.50");
  });

  await t.test("every width, with the largest amounts", async () => {
    await admin.query("update deals set amount = 9999999999999999.99 where title = 'Big shop' and workspace_id = $1", [ws.id]);
    for (const width of [320, 375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(custom);
      await page.getByRole("region", { name: "Open pipeline by stage: New business" }).waitFor();
      await page.getByRole("region", { name: "Closed in this period" }).waitFor();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(overflow <= 0, `overflows by ${overflow}px at ${width}px`);
      await snap(page, `dashboard-large-${width}`);
      await page.getByRole("button", { name: "Table" }).click();
      const after = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      assert.ok(after <= 0, `the table overflows by ${after}px at ${width}px`);
    }
  });

  assert.deepEqual(errors, []);
});
