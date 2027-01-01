import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { capturedLeads } from "./captured-leads.mjs";
import { pick } from "./controls.mjs";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-ACQ-011 Browser, the report's part of AC-ACQ-022: Reports → Lead sources by source and by campaign, its address,
// loading, nothing, failure, a role without deals, and the layout from 320 to 1440 px.
test("TC-ACQ-011 the Lead sources report in Chromium", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_lead_sources_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const owner = await user("Sam Lee");
  const ws = await workspace("Lantern Bay Supply", [{ user: owner, role: "OWNER" }]);
  await admin.query("update workspaces set timezone = 'America/New_York' where id = $1", [ws.id]);
  const capture = await capturedLeads(admin, ws.id, ws.memberships[0]);
  const at = "2026-03-10T12:00:00Z";
  for (const [leadSource, campaign, statuses] of [
    ["WEBSITE", "Spring quotes", ["CONVERTED", "CONVERTED", "NEW", "CONTACTED", "DISQUALIFIED", "NEW", "NEW"]],
    ["REFERRAL", undefined, ["CONVERTED", "NEW", "NEW"]],
    ["WEBSITE", "Packaging-Expo-2026-returning-visitors-who-asked-for-a-sample-box", ["NEW"]],
    [null, undefined, ["NEW"]],
  ]) {
    for (const status of statuses) await capture({ at, leadSource, status, attribution: campaign ? { utmCampaign: campaign } : {} });
  }
  for (let i = 1; i <= 12; i += 1) await capture({ at: "2026-05-05T12:00:00Z", attribution: { campaign: `Ad ${i}` } });

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
  await context.addCookies([{ name: "folio_access", value: owner.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const snap = async (name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const base = `${web.origin}/w/${ws.id}/reports`;
  const march = `${base}?view=lead-sources&period=custom&from=2026-03-01&to=2026-03-31`;
  const panel = (title) => page.getByRole("region", { name: title, exact: true });
  const cells = (title) => panel(title).getByRole("row").evaluateAll((rows) => rows.map((row) => [...row.children].map((cell) => cell.textContent)));

  await t.test("the tab works in a workspace without a pipeline, and an empty period says so", async () => {
    await page.goto(base);
    await page.getByRole("heading", { name: "No pipelines yet" }).waitFor();
    await page.getByRole("tab", { name: "Lead sources" }).click();
    await pick(page, page.getByLabel("Period", { exact: true }), "Last year");
    await page.getByText("No leads in this period").waitFor();
    assert.equal(await page.getByRole("img").count(), 0);
    assert.equal(new URL(page.url()).searchParams.get("view"), "lead-sources");
    await snap("lead-sources-empty-1440");
  });

  await t.test("by source and, with the keyboard, by campaign", async () => {
    await page.goto(march);
    await panel("Leads by source").waitFor();
    assert.equal(
      await panel("Leads by source").getByRole("img").getAttribute("aria-label"),
      "Leads by source: Website 8 leads, 25% converted; Referral 3 leads, 33.3% converted; No source 1 lead, 0% converted",
    );
    assert.deepEqual(await cells("Leads by source"), [
      ["Source", "Leads", "Converted", "Conversion rate", "Disqualified"],
      ["Website", "8", "2", "25%", "1"],
      ["Referral", "3", "1", "33.3%", "0"],
      ["No source", "1", "0", "0%", "0"],
      ["Total", "12", "3", "25%", "1"],
    ]);
    await page.getByRole("button", { name: "By source" }).focus();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await panel("Leads by campaign").waitFor();
    assert.deepEqual((await cells("Leads by campaign")).map((row) => row.slice(0, 2)), [
      ["Campaign", "Leads"], ["Spring quotes", "7"], ["Packaging-Expo-2026-returning-visitors-who-asked-for-a-sample-box", "1"], ["No campaign", "4"], ["Total", "12"],
    ]);
    await page.reload();
    await panel("Leads by campaign").waitFor();
    assert.equal(await page.getByRole("button", { name: "By campaign" }).getAttribute("aria-pressed"), "true");
    await page.goBack();
    await panel("Leads by source").waitFor();
  });

  await t.test("the chart keeps to the ten largest and the table lists all", async () => {
    await page.goto(`${base}?view=lead-sources&group=campaign&period=custom&from=2026-05-01&to=2026-05-31`);
    await page.getByText("The chart shows the 10 largest. The table lists the rest.").waitFor();
    assert.equal((await cells("Leads by campaign")).length, 14);
  });

  await t.test("loading, and failure with a retry", async () => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route("**/reports/lead-sources?*", async (route) => {
      await held;
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-sources" } }) });
    });
    await page.goto(march);
    await page.getByRole("status").getByText("Loading the report").waitFor();
    assert.equal(await page.getByText("No leads in this period").count(), 0);
    await snap("lead-sources-loading-1440");
    release();
    await page.getByText("Reference: req-sources").waitFor();
    await snap("lead-sources-error-1440");
    await page.unroute("**/reports/lead-sources?*");
    await page.getByRole("button", { name: "Try again" }).click();
    await panel("Leads by source").waitFor();
  });

  await t.test("a role that reads leads but not deals gets this report alone", async () => {
    const membership = `**/api/v1/workspaces/${ws.id}/me`;
    let limited = false;
    await page.route(membership, async (route) => {
      const res = await route.fetch();
      const body = await res.json();
      body.data.permissions = body.data.permissions.filter((one) => one !== "deals.read");
      limited = true;
      await route.fulfill({ response: res, json: body });
    });
    await page.goto(base);
    await page.getByRole("tab", { name: "Lead sources", selected: true }).waitFor();
    assert.ok(limited);
    assert.deepEqual(await page.getByRole("tab").allTextContents(), ["Lead sources", "Team"], "the two reports a reader of leads may open");
    await page.getByRole("navigation", { name: "Workspace" }).getByRole("link", { name: "Reports" }).waitFor();
    await page.unroute(membership);
  });

  await t.test("AC-ACQ-022 every width without a page wider than the screen", async () => {
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 844 });
      for (const group of ["source", "campaign"]) {
        await page.goto(`${march}&group=${group}`);
        await panel(`Leads by ${group}`).waitFor();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(overflow <= 0, `${group} overflows by ${overflow}px at ${width}px`);
        await snap(`lead-sources-${group}-${width}`);
      }
    }
  });

  assert.deepEqual(errors, []);
});
