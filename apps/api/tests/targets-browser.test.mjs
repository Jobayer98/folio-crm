import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { choose } from "./combobox.mjs";
import { optionsOf, pick } from "./controls.mjs";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-SOP-006 Browser, AC-SOP-016 (targets page) and AC-SOP-011: every state, with the keyboard, by role, at 390 and
// 1440 px.
test("TC-SOP-006 targets in Chromium", async (t) => {
  const { admin, user, workspace, redisCommand, cleanup } = await startStack(t, "folio_targets_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const people = [await user("Amara Okafor"), await user("Tomas Lindqvist"), await user("Hana Kobayashi"), await user("Priya Nair"), await user("Luis Ortega")];
  const [owner, manager, rep, otherRep, limited] = people;
  const ws = await workspace("Lantern Bay Supply", [
    { user: owner, role: "OWNER" }, { user: manager, role: "MANAGER" }, { user: rep, role: "REP" }, { user: otherRep, role: "REP" }, { user: limited, role: "REP" },
  ]);
  const [ownerId, managerId, repId, otherRepId, limitedId] = ws.memberships;
  const one = async (query, params) => (await admin.query(query, params)).rows[0];
  const { currency } = await one("select currency from workspaces where id = $1", [ws.id]);
  const teamId = (await one("insert into teams (workspace_id, name) values ($1, 'Northeast') returning id", [ws.id])).id;
  await admin.query("insert into teams (workspace_id, name) values ($1, 'Retail')", [ws.id]);
  await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, false)", [ws.id, teamId, repId]);
  const role = (await one("insert into custom_roles (workspace_id, name, created_by_membership_id) values ($1, 'Lead desk', $2) returning id", [ws.id, ownerId])).id;
  // With the basics every role made in the app starts with.
  await admin.query(
    "insert into custom_role_grants (workspace_id, role_id, permission, scope) values ($1, $2, 'leads.read', 'ALL'), ($1, $2, 'members.read', null), ($1, $2, 'workspace.settings.read', null)",
    [ws.id, role],
  );
  await admin.query("update workspace_memberships set role = 'CUSTOM', custom_role_id = $2 where id = $1", [limitedId, role]);
  const pipeline = (await one("insert into pipelines (workspace_id, name) values ($1, 'Sales') returning id", [ws.id])).id;
  const won = (await one("insert into pipeline_stages (workspace_id, pipeline_id, name, category, probability, position) values ($1, $2, 'Won', 'WON', 100, 1) returning id", [ws.id, pipeline])).id;
  const deal = (memberId, amount) =>
    admin.query(
      `insert into deals (workspace_id, pipeline_id, stage_id, title, amount, owner_membership_id, sort_order, closed_at, closing_amount)
       values ($1, $2, $3, 'Deal', $4, $5, 1024, now(), $4)`,
      [ws.id, pipeline, won, amount, memberId],
    );
  await deal(repId, "67200");
  await deal(otherRepId, "88900");

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  const open = async (as, width = 1440) => {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-US", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  };
  const page = await open(owner);
  t.beforeEach(() => redisCommand("FLUSHALL"));
  const snap = async (name, on = page) => {
    if (shots) await on.screenshot({ path: join(shots, `targets-${name}.png`) });
  };
  const address = `${web.origin}/w/${ws.id}/targets`;
  const api = "**/api/v1/workspaces/*/targets*";
  const table = page.getByRole("region", { name: "Targets", exact: true });
  const dialog = page.getByRole("dialog");
  const money = (amount) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(amount);
  const failing = (code, status, details) => (route) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify({ error: { code, message: "x", requestId: "req-targets", ...(details && { details }) } }) });
  const row = (name, on = table) => on.getByRole("row").filter({ hasText: name });
  const focused = (locator) => locator.evaluate((node) => node === document.activeElement);

  // The workspace is on UTC.
  const now = new Date();
  const [year, month] = [now.getUTCFullYear(), now.getUTCMonth()];
  const quarter = Math.floor(month / 3);
  const label = (offset) => `Q${(((quarter + offset) % 4) + 4) % 4 + 1} ${year + Math.floor((quarter + offset) / 4)}`;
  const monthLabel = (offset) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month + offset, 1)));

  await t.test("loading, failure with a retry, then the empty page", async () => {
    let release;
    const held = new Promise((resolve) => (release = resolve));
    await page.route(api, async (route) => {
      await held;
      await failing("UNAVAILABLE", 503)(route);
    });
    await page.goto(address);
    await page.getByRole("status").getByText("Loading targets").waitFor();
    assert.equal(await page.getByText(/^No targets for/).count(), 0);
    await snap("loading-1440");
    release();
    await page.getByText("Reference: req-targets").waitFor();
    await snap("error-1440");
    await page.unroute(api);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("heading", { name: `No targets for ${label(0)}` }).waitFor();
    await snap("empty-1440");
    assert.match(await page.getByRole("navigation", { name: "Breadcrumb" }).textContent(), /Sales.*Targets/);
  });

  await t.test("workspace settings that cannot be read are told, not waited for", async () => {
    const other = await open(owner);
    const settings = new RegExp(`/api/v1/workspaces/${ws.id}$`);
    await other.route(settings, failing("UNAVAILABLE", 503));
    await other.goto(address);
    await other.getByText("Reference: req-targets").waitFor();
    await other.unroute(settings);
    await other.getByRole("button", { name: "Try again" }).click();
    await other.getByRole("heading", { name: `No targets for ${label(0)}` }).waitFor();
    await other.context().close();
  });

  await t.test("a target is set with the keyboard only; what is missing is named first", async () => {
    await page.getByRole("button", { name: "Set target" }).first().focus();
    await page.keyboard.press("Enter");
    const who = dialog.getByRole("button", { name: "For" });
    await who.waitFor();
    await dialog.getByLabel(`Target (${currency})`).focus();
    await page.keyboard.press("Enter");
    await dialog.getByText("Choose a member or a team.").waitFor();
    await dialog.getByText("Enter a target.").waitFor();
    await page.waitForFunction(() => document.activeElement?.id === "target-subject");
    await snap("form-errors-1440");
    await page.keyboard.press("Enter");
    await page.getByRole("combobox", { name: "For: search" }).waitFor();
    await page.getByRole("option", { name: /Hana Kobayashi/ }).waitFor();
    await snap("form-people-1440");
    await page.keyboard.type("hana");
    await page.keyboard.press("Enter");
    await page.waitForFunction(() => document.activeElement?.id === "target-subject");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await page.keyboard.type("120000.505");
    await page.keyboard.press("Tab");
    await dialog.getByText("at most 2 decimals").waitFor();
    await dialog.getByLabel(`Target (${currency})`).fill("120000");
    await dialog.getByText("at most 2 decimals").waitFor({ state: "detached" });
    await snap("form-1440");
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    await page.getByText(`Target set for Hana Kobayashi, ${label(0)}.`).waitFor();
    const hana = row("Hana Kobayashi");
    await hana.getByText(money(120000)).waitFor();
    // 67,200 of 120,000 in words, outside the bar.
    await hana.getByText("56%", { exact: true }).waitFor();
    await hana.getByText(`${money(52800)} to go`, { exact: true }).waitFor();
    const bar = hana.getByRole("progressbar", { name: "Hana Kobayashi, won value" });
    assert.equal(await bar.getAttribute("aria-valuenow"), "56");
    assert.equal((await bar.textContent()).trim(), "");
    assert.ok(await focused(page.getByRole("button", { name: "Set target" })));
  });

  await t.test("a second target for the same is refused at the field, and what was typed stays", async () => {
    await page.getByRole("button", { name: "Set target" }).click();
    await choose(page, dialog, "For", "hana", /Hana Kobayashi/);
    await dialog.getByLabel(`Target (${currency})`).fill("5");
    await dialog.getByRole("button", { name: "Set target" }).click();
    await dialog.getByText(`There is already a won value target for ${label(0)}. Change that one instead.`).waitFor();
    await page.waitForFunction(() => document.activeElement?.id === "target-subject");
    await snap("form-taken-1440");
    // Leaving by accident asks first.
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Keep editing" }).click();
    // The same person can have a number of deals as well.
    await pick(page, dialog.getByLabel("Measure"), "Deals won");
    await dialog.getByText("There is already").waitFor({ state: "detached" });
    await dialog.getByLabel("Target (deals)").fill("2.5");
    await dialog.getByRole("button", { name: "Set target" }).click();
    await dialog.getByText("Enter a whole number of deals above 0").waitFor();
    await dialog.getByLabel("Target (deals)").fill("1");
    await page.route(api, failing("UNAVAILABLE", 503));
    await dialog.getByRole("button", { name: "Set target" }).click();
    await dialog.getByText("Reference: req-targets").waitFor();
    await page.unroute(api);
    await dialog.getByRole("button", { name: "Set target" }).click();
    await dialog.waitFor({ state: "detached" });
    const deals = row("Deals won");
    await deals.getByText("Reached", { exact: true }).waitFor();
    await deals.getByText("100%", { exact: true }).waitFor();
    for (const [name, option, amount] of [["priya", /Priya Nair/, "80000"], ["north", /Northeast/, "200000"]]) {
      await page.getByRole("button", { name: "Set target" }).click();
      await choose(page, dialog, "For", name, option);
      await dialog.getByLabel(`Target (${currency})`).fill(amount);
      await dialog.getByRole("button", { name: "Set target" }).click();
      await dialog.waitFor({ state: "detached" });
    }
    await row("Priya Nair").getByText("111%", { exact: true }).waitFor();
    await row("Northeast").getByText("Team", { exact: true }).waitFor();
    await row("Northeast").getByText("33%", { exact: true }).waitFor();
    await page.getByText("Target set for Northeast").waitFor({ state: "detached" });
    await snap("list-1440");
  });

  await t.test("a target is changed and removed from its menu; someone else's change is not overwritten", async () => {
    const menu = page.getByRole("button", { name: "Actions for Priya Nair, won value" }).first();
    await menu.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Change target…" }).waitFor();
    await snap("menu-1440");
    await page.keyboard.press("Enter");
    const amount = dialog.getByLabel(`Target (${currency})`);
    assert.equal(await amount.inputValue(), "80000.00");
    await amount.fill("100000");
    await admin.query("update sales_targets set version = version + 1, amount = 95000 where subject_membership_id = $1", [otherRepId]);
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await dialog.getByText("Someone else changed this target, so nothing was saved.").waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await row("Priya Nair").getByText(money(95000)).waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Actions for Priya Nair, won value");
    await page.keyboard.press("Enter");
    await page.getByRole("menuitem", { name: "Change target…" }).click();
    await amount.fill("100000");
    await snap("edit-1440");
    await page.keyboard.press("Enter");
    await dialog.waitFor({ state: "detached" });
    await row("Priya Nair").getByText("88%", { exact: true }).waitFor();

    await page.getByRole("button", { name: "Actions for Hana Kobayashi, deals won" }).first().click();
    await page.getByRole("menuitem", { name: "Remove…" }).click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByText(`Deals won, ${label(0)}: 1 deal.`).waitFor();
    await snap("remove-1440");
    await confirm.getByRole("button", { name: "Remove target" }).click();
    await confirm.waitFor({ state: "detached" });
    await page.getByText("Target removed.").waitFor();
    assert.equal(await row("Deals won").count(), 0);
    assert.ok(await focused(page.getByRole("button", { name: "Set target" })));
  });

  await t.test("a failed refresh keeps what is shown", async () => {
    await page.route(api, failing("UNAVAILABLE", 503));
    const other = page.getByRole("link", { name: "Products", exact: true }).first();
    await other.click();
    await page.getByRole("heading", { name: "Products and services" }).waitFor();
    await page.getByRole("link", { name: "Targets", exact: true }).first().click();
    await page.getByText("Could not refresh. Showing what was loaded earlier.").waitFor();
    assert.equal(await row("Priya Nair").count(), 1);
    await page.unroute(api);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByText("Could not refresh.").waitFor({ state: "detached" });
  });

  await t.test("quarters and months: steps, the address, and a target for another period", async () => {
    await page.getByRole("button", { name: "Next quarter" }).click();
    await page.getByRole("heading", { name: `No targets for ${label(1)}` }).waitFor();
    assert.match(page.url(), /\?period=20\d\d-Q[1-4]$/);
    await page.reload();
    await page.getByRole("heading", { name: `No targets for ${label(1)}` }).waitFor();
    await page.goBack();
    await row("Priya Nair").waitFor();
    await page.getByRole("button", { name: "Month", exact: true }).click();
    await page.getByRole("heading", { name: `No targets for ${monthLabel(0)}` }).waitFor();
    await page.getByRole("button", { name: "Previous month" }).click();
    await page.getByRole("heading", { name: `No targets for ${monthLabel(-1)}` }).waitFor();
    await page.getByRole("button", { name: "This month" }).click();
    await page.getByRole("heading", { name: `No targets for ${monthLabel(0)}` }).waitFor();

    await page.getByRole("button", { name: "Set target" }).first().click();
    const offered = await optionsOf(page, dialog.getByLabel("Period"));
    assert.deepEqual(offered, [...[-1, 0, 1, 2, 3, 4].map(label), ...[0, 1, 2, 3, 4, 5].map(monthLabel)]);
    await pick(page, dialog.getByLabel("Period"), label(-1));
    await choose(page, dialog, "For", "hana", /Hana Kobayashi/);
    await dialog.getByLabel(`Target (${currency})`).fill("1000");
    await dialog.getByRole("button", { name: "Set target" }).click();
    // The page moves to the period the target is for; it is over, so the rest is short.
    await row("Hana Kobayashi").getByText(`${money(1000)} short`, { exact: true }).waitFor();
    await row("Hana Kobayashi").getByText("0%", { exact: true }).waitFor();
    await snap("past-1440");
    await page.goto(`${address}?period=nonsense`);
    await row("Priya Nair").waitFor();
    await page.goto(`${address}?period=2099-Q4`);
    await page.getByRole("heading", { name: "No targets for Q4 2099" }).waitFor();
    assert.ok(await page.getByRole("button", { name: "Next quarter" }).isDisabled());
  });

  await t.test("AC-SOP-011 by role: a Rep, a Manager with and without a team, and a role without deals", async () => {
    const reps = await open(rep);
    await reps.goto(address);
    const own = reps.getByRole("region", { name: "Targets", exact: true });
    await own.getByText("Hana Kobayashi (you)").waitFor();
    assert.equal(await own.getByRole("row").count(), 2, "the heading and their own");
    assert.equal(await reps.getByRole("button", { name: "Set target" }).count(), 0);
    assert.equal(await reps.getByRole("button", { name: /^Actions for/ }).count(), 0);
    await snap("rep-1440", reps);
    await reps.goto(`${address}?period=2099-Q4`);
    await reps.getByText("Your target appears here once an Owner, an Admin or your team's manager sets it.").waitFor();

    const manages = await open(manager);
    await manages.goto(address);
    await manages.getByText("You can set targets once an Owner or Admin makes you the manager of a team.").waitFor();
    assert.equal(await manages.getByRole("button", { name: "Set target" }).count(), 0);
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, true)", [ws.id, teamId, managerId]);
    await manages.reload();
    await row("Northeast", manages.getByRole("region", { name: "Targets", exact: true })).waitFor();
    assert.equal(await manages.getByText("Priya Nair").count(), 0);
    await manages.getByRole("button", { name: "Set target" }).click();
    await manages.getByRole("dialog").getByRole("button", { name: "For" }).click();
    await manages.getByRole("option", { name: /Northeast/ }).waitFor();
    const names = (await manages.getByRole("option").allTextContents()).map((text) => text.replace(/\s+/g, " ").trim());
    assert.deepEqual(names, ["Hana Kobayashi Rep", "Tomas Lindqvist (you) Manager", "Northeast Team"]);

    const none = await open(limited);
    await none.goto(address);
    await none.getByRole("heading", { name: "Page not found" }).waitFor();
    assert.equal(await none.getByRole("link", { name: "Targets", exact: true }).count(), 0);
    for (const one of [reps, manages, none]) await one.context().close();
  });

  await t.test("at 390 px every target is a row of its own and nothing scrolls sideways", async () => {
    const phone = await open(owner, 390);
    await phone.goto(address);
    const list = phone.getByRole("list", { name: "Targets" });
    await list.getByText("Priya Nair").waitFor();
    const fits = () => phone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    assert.ok(await fits());
    await list.getByText("88%", { exact: true }).waitFor();
    await snap("list-390", phone);
    await list.getByRole("button", { name: "Actions for Northeast, won value" }).click();
    await phone.getByRole("menuitem", { name: "Change target…" }).click();
    await phone.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
    await phone.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Actions for Northeast, won value");
    await phone.getByRole("button", { name: "Set target" }).click();
    await phone.getByRole("dialog").waitFor();
    await snap("form-390", phone);
    assert.ok(await fits());
    await phone.goto(`${address}?period=2099-11`);
    await phone.getByRole("heading", { name: "No targets for November 2099" }).waitFor();
    assert.ok(await fits());
    await snap("empty-390", phone);
    await phone.route(api, () => {});
    await phone.goto(address);
    await phone.getByRole("status").getByText("Loading targets").waitFor();
    await snap("loading-390", phone);
    assert.ok(await fits());
    await phone.context().close();
  });

  await t.test("the audit log names the change", async () => {
    await page.goto(`${web.origin}/w/${ws.id}/settings/audit`);
    await page.getByText("Set a sales target").first().waitFor();
    await page.getByText("Removed a sales target").first().waitFor();
    await snap("audit-1440");
  });

  assert.deepEqual(errors, []);
});
