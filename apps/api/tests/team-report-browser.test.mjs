import "reflect-metadata";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { pick } from "./controls.mjs";
import { freePort } from "./free-port.mjs";
import { startStack } from "./stack.mjs";
import { storeQuarter } from "./team-report-figures.mjs";
import { settled } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";

// Set SCREENSHOT_DIR to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.SCREENSHOT_DIR;
if (shots) mkdirSync(shots, { recursive: true });

// TC-ANL-009 Browser: the Team report as an Owner, a Manager and a Rep see it, its team filter, its export, an empty
// period and a team that is gone, from 320 to 1440 px. The figures themselves are tested in team-report-data.
test("TC-ANL-009 the Team report in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_team_report_ui_test");
  const people = {};
  for (const name of ["Olive", "Mina", "Rae", "Otto", "Dana"]) people[name] = await user(name);
  const { id, memberships } = await workspace("Fernhill", [
    { user: people.Olive, role: "OWNER" }, { user: people.Mina, role: "MANAGER" }, { user: people.Rae, role: "REP" }, { user: people.Otto, role: "REP" }, { user: people.Dana, role: "REP", status: "DEACTIVATED" },
  ]);
  const [, mina, rae, otto, dana] = memberships;
  await admin.query("update workspaces set timezone = 'America/New_York', currency = 'USD'");
  const team = async (name, members) => {
    const { rows } = await admin.query("insert into teams (workspace_id, name) values ($1, $2) returning id", [id, name]);
    for (const [member, leads] of members) await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [id, rows[0].id, member, leads]);
  };
  await team("North", [[mina, true], [rae, false]]);
  await team("South", [[otto, false]]);
  await storeQuarter(admin, { workspaceId: id, rae, otto, mina, dana });

  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const problems = [];
  const open = async (who, query = "period=custom&from=2026-01-01&to=2026-03-31") => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    context.setDefaultTimeout(10_000);
    await context.addCookies([{ name: "folio_access", value: who.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => problems.push(String(error)));
    page.on("console", (message) => /Content Security Policy|hydrat|unique "key"/i.test(message.text()) && problems.push(message.text()));
    await page.goto(`${web.origin}/w/${id}/reports?view=team&${query}`);
    return page;
  };
  const report = (page) => page.getByRole("region", { name: "Team", exact: true });
  const names = async (page) => (await report(page).locator("tbody th").allTextContents()).map((text) => text.trim());
  const everyWidth = async (page, name) => {
    for (const width of [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await settled(page.locator("main"));
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (shots) await page.screenshot({ path: join(shots, `team-${name}-${width}.png`), fullPage: true });
      assert.ok(over <= 0, `${name} is ${over}px too wide at ${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  };

  await t.test("AC-ANL-036 an Owner sees everyone, filters by team and downloads the same rows", async () => {
    const page = await open(people.Olive);
    await page.getByRole("tab", { name: "Team", selected: true }).waitFor();
    await report(page).getByRole("row").nth(1).waitFor();
    assert.deepEqual((await names(page)).map((name) => name.replace(/\s*Deactivated$/, "")).sort(), ["Dana", "Mina", "Olive", "Otto", "Rae"]);
    const row = report(page).getByRole("row").filter({ hasText: "Rae" });
    const headers = await report(page).locator("thead th").allTextContents();
    const cells = Object.fromEntries((await row.locator("th, td").allTextContents()).map((text, index) => [headers[index], text.trim()]));
    assert.deepEqual([cells["Leads assigned"], cells["Deals won"]], ["4", "2"]);
    assert.match(cells["Won value"], /400\.50/);
    await everyWidth(page, "owner");

    await pick(page, page.getByRole("combobox", { name: "Team" }), "South");
    await report(page).getByText("Otto").waitFor();
    await report(page).getByText("Rae").waitFor({ state: "detached" });
    assert.match(page.url(), /team=/);
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: /^(Export|Download)/ }).click()]);
    const chunks = [];
    for await (const chunk of await file.createReadStream()) chunks.push(chunk);
    const csv = Buffer.concat(chunks).toString("utf8");
    assert.ok(csv.includes("Otto") && !csv.includes("Rae"), csv);
    await page.context().close();
  });

  await t.test("AC-ANL-037 a Manager sees their team, and a Rep only their own row without a team filter", async () => {
    const manager = await open(people.Mina);
    await report(manager).getByText("Rae").waitFor();
    assert.equal((await names(manager)).some((name) => name.startsWith("Otto")), false);
    await manager.context().close();
    const page = await open(people.Rae);
    await report(page).getByText("Rae").waitFor();
    assert.equal((await names(page)).length, 1);
    assert.equal(await page.getByRole("combobox", { name: "Team" }).count(), 0);
    await page.getByText("Your own work in this period.").waitFor();
    await everyWidth(page, "rep");
    await page.context().close();
  });

  await t.test("AC-ANL-039 an empty period and a team that is gone say so", async () => {
    const page = await open(people.Olive, "period=custom&from=2024-01-01&to=2024-01-31");
    await page.getByText("No activity in this period").waitFor();
    await everyWidth(page, "empty");
    await page.goto(`${web.origin}/w/${id}/reports?view=team&period=custom&from=2026-01-01&to=2026-03-31&team=00000000-0000-4000-8000-000000000001`);
    await page.getByText("This team no longer exists.").waitFor();
    await page.getByRole("button", { name: "Show everyone you can see" }).click();
    await report(page).getByText("Otto").waitFor();
    await page.context().close();
  });

  assert.deepEqual(problems, []);
});
