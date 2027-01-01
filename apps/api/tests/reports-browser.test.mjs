import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { choose } from "./combobox.mjs";
import { pick } from "./controls.mjs";
import { client, startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-ANL-008 Browser: the Reports page. Its two tabs with the keyboard, the funnel and the time in each stage as chart
// and table, archived stages, pipeline, period and owner in the address, a member's own figures, nothing to report,
// loading, failure, and the layout from 320 to 1440 px.
test("TC-ANL-008 the Reports page in Chromium", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_reports_ui_test");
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
  const base = `${web.origin}/w/${ws.id}/reports`;
  const param = (page, name) => new URL(page.url()).searchParams.get(name);

  const page = await open(owner);
  // Each visit asks for two reports, and a member may ask for 30 a minute; this test makes many visits.
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const panel = (title) => page.getByRole("region", { name: title, exact: true });
  const picture = (title, at = page) => at.getByRole("region", { name: title, exact: true }).getByRole("img").getAttribute("aria-label");
  const cells = (title) => panel(title).getByRole("row").evaluateAll((list) => list.map((row) => [...row.children].map((cell) => cell.textContent)));

  await t.test("without deals each report says so instead of drawing empty bars", async () => {
    await page.goto(`${web.origin}/w/${ws.id}`);
    await page.getByRole("link", { name: "Reports" }).click();
    await page.waitForURL(/\/reports$/);
    await page.getByText("No open deals in this pipeline.").waitFor();
    await page.getByRole("tab", { name: "Stage duration" }).click();
    await page.getByText("No deals entered a stage of this pipeline in this period.").waitFor();
    assert.equal(await page.getByRole("img").count(), 0);
    assert.equal(await page.title(), "Reports · Folio CRM");
  });

  const deal = async (line, title, amount, owned, visits) => {
    const last = visits.at(-1);
    const won = last[0] === "Won";
    const { rows: [row] } = await admin.query(
      `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order, created_at, closed_at, closing_amount)
       values ($1, $2, $3, $4, $5::numeric, $6, 1024, $7, $8, case when $8::timestamptz is null then null else $5::numeric end) returning id`,
      [ws.id, line.id, line.stage[last[0]], title, amount, owned, visits[0][1], won ? last[1] : null],
    );
    for (const [i, [stage, at]] of visits.entries()) {
      const close = stage === "Won";
      await admin.query(
        `insert into deal_history (workspace_id, deal_id, sequence, kind, pipeline_id, from_stage_id, to_stage_id, to_category, to_probability, amount, closing_amount, changed_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 50, $9::numeric, case when $4 = 'WON' then $9::numeric end, $10)`,
        [ws.id, row.id, i + 1, i === 0 ? "CREATED" : close ? "WON" : "STAGE_CHANGED", line.id, i === 0 ? null : line.stage[visits[i - 1][0]], line.stage[stage], close ? "WON" : "OPEN", amount, at],
      );
    }
  };
  const ago = (days) => new Date(Date.now() - days * 86_400_000).toISOString();
  // March: New 6 h and 36 h (average 21 h), Proposal 10 days once. Today: one deal three days into New.
  await deal(sales, "Won site", "100.00", repId, [["New", "2026-03-02T12:00:00Z"], ["Proposal", "2026-03-02T18:00:00Z"], ["Won", "2026-03-12T18:00:00Z"]]);
  await deal(sales, "Won shop", "200.00", ownerId, [["New", "2026-03-03T12:00:00Z"], ["Won", "2026-03-05T00:00:00Z"]]);
  await deal(sales, "Small site", "1000.00", repId, [["New", ago(3)]]);
  await deal(sales, "Big shop", "3000.50", ownerId, [["Proposal", "2025-06-01T12:00:00Z"]]);
  await deal(partners, "Reseller", "500.00", ownerId, [["Intro", "2026-03-10T12:00:00Z"], ["Won", "2026-03-10T12:20:00Z"]]);
  const march = `${base}?view=stage-duration&period=custom&from=2026-03-01&to=2026-03-31`;
  const time = "Time in each stage: New business";

  await t.test("the tabs with the keyboard, and the funnel", async () => {
    await page.goto(base);
    assert.equal(await picture("Open pipeline by stage: New business"), "Open value by stage, now: New £1,000.00, 1 deal; Proposal £3,000.50, 1 deal");
    assert.equal(await page.getByLabel("Period", { exact: true }).count(), 0, "the funnel has no period");
    assert.equal(await page.getByRole("tab", { name: "Funnel" }).getAttribute("aria-selected"), "true");
    await snap(page, "reports-funnel-1440");
    await page.getByRole("tab", { name: "Funnel" }).focus();
    await page.keyboard.press("ArrowRight");
    await page.getByRole("tabpanel", { name: "Stage duration" }).waitFor();
    assert.equal(param(page, "view"), "stage-duration");
    await page.goBack();
    await page.getByRole("tabpanel", { name: "Funnel" }).waitFor();
  });

  await t.test("time in each stage as a chart and, by keyboard, as a table", async () => {
    await page.goto(march);
    await page.getByText("1 to 31 Mar 2026", { exact: true }).waitFor();
    assert.equal(await picture(time), "Average time in stage: New 21 hours, 2 visits; Proposal 10 days, 1 visit");
    await snap(page, "reports-duration-1440");
    await panel(time).getByRole("button", { name: "Chart" }).focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    assert.deepEqual(await cells(time), [
      ["Stage", "Average", "Median", "Visits", "Still in stage"],
      ["New", "21 hours", "21 hours", "2", "0"],
      ["Proposal", "10 days", "10 days", "1", "0"],
    ]);
    await snap(page, "reports-duration-table-1440");
    const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" });
    await page.goto(`${base}?view=stage-duration&period=custom&from=${day.format(Date.now() - 5 * 86_400_000)}&to=${day.format()}`);
    await panel(time).getByRole("button", { name: "Table" }).click();
    assert.deepEqual(await cells(time), [
      ["Stage", "Average", "Median", "Visits", "Still in stage"],
      ["New", "3 days", "3 days", "1", "1"],
      ["Proposal", "—No figure.", "—No figure.", "0", "0"],
    ]);
  });

  await t.test("pipeline, owner and period narrow it and stay in the address", async () => {
    await page.goto(march);
    await pick(page, page.getByLabel("Pipeline", { exact: true }), "Partners");
    assert.equal(await picture("Time in each stage: Partners"), "Average time in stage: Intro Under 1 hour, 1 visit");
    await page.reload();
    await panel("Time in each stage: Partners").waitFor();
    await page.getByRole("tab", { name: "Funnel" }).click();
    await panel("Open pipeline by stage: Partners").waitFor();
    await page.getByRole("tab", { name: "Stage duration" }).click();
    await page.getByText("1 to 31 Mar 2026", { exact: true }).waitFor();
    await pick(page, page.getByLabel("Pipeline", { exact: true }), "New business");
    await choose(page, page.getByRole("search", { name: "Report settings" }), "Owner", "Rae", /Rae Rep/);
    await panel(time).getByRole("img", { name: /New 6 hours, 1 visit/ }).waitFor();
    await pick(page, page.getByLabel("Period", { exact: true }), "Last year");
    await page.waitForURL(/period=last-year/);
    // Fixed days, not "last year": the deals above are from March 2026.
    await page.goto(page.url().replace("period=last-year", "period=custom&from=2024-01-01&to=2024-12-31"));
    assert.equal(param(page, "owner") !== null, true, "still one owner's");
    await page.getByText("No deals entered a stage of this pipeline in this period.").waitFor();
    for (const bad of ["?view=nonsense", `?pipeline=${randomUUID()}&owner=x`]) {
      await page.goto(`${base}${bad}`);
      await panel("Open pipeline by stage: New business").waitFor();
    }
  });

  await t.test("an archived stage with visits is marked", async () => {
    await admin.query("update pipeline_stages set archived_at = now() where id = $1", [sales.stage.Proposal]);
    await page.goto(march);
    assert.equal(await picture(time), "Average time in stage: New 21 hours, 2 visits; Proposal (archived) 10 days, 1 visit");
    await admin.query("update pipeline_stages set archived_at = null where id = $1", [sales.stage.Proposal]);
  });

  await t.test("a Rep sees only their own, and an owner out of reach is explained", async () => {
    const other = await open(rep);
    await other.goto(`${march}&owner=${ownerId}`);
    assert.equal(await picture(time, other), "Average time in stage: New 6 hours, 1 visit; Proposal 10 days, 1 visit");
    assert.equal(await other.getByRole("button", { name: "Owner", exact: true }).count(), 0);
    await other.context().close();
    for (const url of [`${march}&owner=${randomUUID()}`, `${base}?owner=${randomUUID()}`]) {
      await page.goto(url);
      await page.getByText("You can only see figures of members whose records you can see.").waitFor();
      await page.getByRole("button", { name: "Show everyone you can see" }).click();
      await page.getByRole("img", { name: /New/ }).waitFor();
    }
  });

  await t.test("loading, failure with retry, and no pipeline at all", async () => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route("**/reports/stage-duration?*", async (route) => {
      await held;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-time" } }) });
    });
    await page.goto(march);
    await page.getByRole("status").getByText("Loading the report").waitFor();
    release();
    await page.getByText("Reference: req-time").waitFor();
    await page.unroute("**/reports/stage-duration?*");
    await page.getByRole("button", { name: "Try again" }).click();
    await panel(time).waitFor();
    await page.route(/\/pipelines(\?|$)/, (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ data: [] }) }));
    await page.goto(base);
    await page.getByRole("heading", { name: "No pipelines yet" }).waitFor();
    await page.getByRole("link", { name: "Set up pipelines" }).waitFor();
    await page.unroute(/\/pipelines(\?|$)/);
  });

  await t.test("every width, with a long stage name", async () => {
    await admin.query("update pipeline_stages set name = $2 where id = $1", [sales.stage.Proposal, "Waiting for the customer's purchasing department to answer"]);
    for (const width of [320, 375, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      for (const [name, url, title] of [["funnel", base, "Open pipeline by stage: New business"], ["duration", march, time]]) {
        await page.goto(url);
        await panel(title).waitFor();
        for (const view of ["Chart", "Table"]) {
          await panel(title).getByRole("button", { name: view }).click();
          const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
          assert.ok(overflow <= 0, `${name} ${view} overflows by ${overflow}px at ${width}px`);
          await snap(page, `reports-${name}-${view}-${width}`);
        }
      }
    }
  });

  assert.deepEqual(errors, []);
});
