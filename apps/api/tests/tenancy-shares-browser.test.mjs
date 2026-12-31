import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { choose } from "./combobox.mjs";
import { onOption } from "./controls.mjs";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-TEN-015 AC-TEN-070: the share dialog in Chromium: empty, validation, sharing with a member and a team by keyboard,
// the list, ending a share, a refused share, the grantee's view, focus return, and 390 px.
test("TC-TEN-015 the share dialog, in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_tenancy_shares_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const manager = await user("Max Manager");
  const repA = await user("Ann Rep");
  const repB = await user("Bea Grantee");
  const ws = await workspace("Harbour Lane", [
    { user: manager, role: "MANAGER" },
    { user: repA, role: "REP" },
    { user: repB, role: "REP" },
  ]);
  const [managerId, repAId, repBId] = ws.memberships;
  const one = async (query, params) => (await admin.query(`${query} returning id`, params)).rows[0].id;
  const north = await one("insert into teams (workspace_id, name) values ($1, 'North')", [ws.id]);
  for (const [membershipId, isManager] of [[managerId, true], [repAId, false]]) {
    await admin.query("insert into team_members (workspace_id, team_id, membership_id, is_manager) values ($1, $2, $3, $4)", [ws.id, north, membershipId, isManager]);
  }
  await one("insert into teams (workspace_id, name) values ($1, 'South')", [ws.id]);
  const acme = await one("insert into companies (workspace_id, name, owner_membership_id) values ($1, 'Acme Harbour', $2)", [ws.id, repAId]);
  const shareRows = async () => (await admin.query("select * from record_shares where record_id = $1 order by created_at", [acme])).rows;

  const web = await startWeb(new URL(await app.getUrl()).port);
  cleanup.push(() => web.close());
  process.env.WEB_ORIGIN = web.origin;
  const browser = await chromium.launch();
  cleanup.push(() => browser.close());
  const errors = [];
  async function open(as, width = 1440) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, locale: "en-GB", reducedMotion: "reduce" });
    await context.addCookies([{ name: "folio_access", value: as.cookie.split("=")[1], url: web.origin, httpOnly: true, sameSite: "Lax" }]);
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    return page;
  }
  const snap = async (page, name) => {
    if (shots) await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
  };
  const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  const companyUrl = `${web.origin}/w/${ws.id}/companies/${acme}`;
  const openDialog = async (page) => {
    await page.getByRole("button", { name: "More actions for Acme Harbour" }).click();
    await page.getByRole("menuitem", { name: "Share…" }).click();
    const dialog = page.getByRole("dialog", { name: "Share Acme Harbour" });
    await dialog.waitFor();
    return dialog;
  };

  await t.test("AC-TEN-070: a Manager shares with a member and a team, by keyboard", async () => {
    const page = await open(manager);
    await page.goto(companyUrl);
    await page.getByRole("heading", { name: "Acme Harbour", level: 1 }).waitFor();
    const dialog = await openDialog(page);
    await dialog.getByText("Only people whose role reaches this company can see it.").waitFor();
    await snap(page, "share-empty-1440");
    await dialog.getByRole("button", { name: "Share", exact: true }).click();
    await dialog.getByText("Choose a member or a team.").waitFor();
    assert.equal((await shareRows()).length, 0, "nothing is sent without a grantee");

    await choose(page, dialog, "Share with", "Bea", "Bea Grantee · Rep");
    const access = dialog.getByRole("combobox", { name: "Access" });
    await access.focus();
    await page.keyboard.press("Enter");
    await page.getByRole("option", { name: "Can edit" }).waitFor();
    await page.waitForFunction(() => document.activeElement?.getAttribute("role") === "option");
    await page.keyboard.press("ArrowDown");
    await onOption(page, "Can edit");
    await page.keyboard.press("Enter");
    assert.ok(await hasFocus(access), "a closed list gives the focus back");
    await dialog.getByRole("button", { name: "Share", exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByText("Shared with Bea Grantee.").waitFor();
    const list = dialog.getByRole("region", { name: "Shared with" });
    await list.getByText("Bea Grantee").waitFor();
    await list.getByText("Can edit").waitFor();

    await choose(page, dialog, "Share with", "South", "South · Team");
    await dialog.getByRole("button", { name: "Share", exact: true }).click();
    await page.getByText("Shared with South.").waitFor();
    await list.getByText("Can view").waitFor();
    await snap(page, "share-list-1440");
    const rows = await shareRows();
    assert.deepEqual(rows.map((r) => [r.grantee_membership_id, r.grantee_team_id === null, r.access]), [[repBId, true, "EDIT"], [null, false, "READ"]]);

    // Escape closes the dialog and focus goes back to the menu button.
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("aria-label")), "More actions for Acme Harbour");
    await page.context().close();
  });

  await t.test("AC-TEN-070: the grantee opens the record but cannot share it", async () => {
    const page = await open(repB);
    await page.goto(companyUrl);
    await page.getByRole("heading", { name: "Acme Harbour", level: 1 }).waitFor();
    assert.equal(await page.getByRole("button", { name: "More actions for Acme Harbour" }).count(), 0, "a Rep has no Share… action");
    await page.context().close();
  });

  await t.test("AC-TEN-070: a refused share shows why; ending a share removes it", async () => {
    for (let i = 0; i < 48; i += 1) {
      const teamId = await one("insert into teams (workspace_id, name) values ($1, $2)", [ws.id, `Crowd ${i}`]);
      await admin.query("insert into record_shares (workspace_id, entity, record_id, grantee_team_id, access, created_by_membership_id) values ($1, 'COMPANY', $2, $3, 'READ', $4)", [ws.id, acme, teamId, managerId]);
    }
    const page = await open(manager);
    await page.goto(companyUrl);
    const dialog = await openDialog(page);
    await choose(page, dialog, "Share with", "North", "North · Team");
    await dialog.getByRole("button", { name: "Share", exact: true }).click();
    await dialog.getByText("This record is shared with the most people and teams it can be. Remove a share first.").waitFor();
    await snap(page, "share-limit-1440");
    await dialog.getByRole("button", { name: "Stop sharing with Bea Grantee" }).click();
    await page.getByText("Stopped sharing with Bea Grantee.").waitFor();
    await dialog.getByRole("button", { name: "Stop sharing with Bea Grantee" }).waitFor({ state: "detached" });
    assert.equal((await shareRows()).some((r) => r.grantee_membership_id === repBId), false);
    await page.context().close();
  });

  await t.test("AC-TEN-070: the dialog fits at 390 px", async () => {
    const page = await open(manager, 390);
    await page.goto(companyUrl);
    const dialog = await openDialog(page);
    await dialog.getByText("South").first().waitFor();
    assert.equal(await fits(page), true, "no horizontal scroll at 390 px");
    const box = await dialog.boundingBox();
    assert.ok(box && box.width <= 390, `dialog width ${box?.width}`);
    await snap(page, "share-dialog-390");
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
