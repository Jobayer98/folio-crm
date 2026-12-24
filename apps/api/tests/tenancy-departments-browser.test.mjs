import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { choose } from "./combobox.mjs";
import { startStack } from "./stack.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-TEN-012 AC-TEN-074: departments in Settings → Teams, in Chromium: create with a head and teams by keyboard, a team
// already elsewhere cannot be chosen, the name rules, delete refused while teams remain, read-only for a Rep, 390 px.
test("TC-TEN-012 departments, in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_tenancy_departments_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const owner = await user("Olga Owner");
  const manager = await user("Max Manager");
  const rep = await user("Rae Rep");
  const ws = await workspace("Lantern Bay", [
    { user: owner, role: "OWNER" },
    { user: manager, role: "MANAGER" },
    { user: rep, role: "REP" },
  ]);
  const teamIds = {};
  for (const name of ["Inbound", "Outbound", "Support"]) {
    const { rows } = await admin.query("insert into teams (workspace_id, name) values ($1, $2) returning id", [ws.id, name]);
    teamIds[name] = rows[0].id;
  }
  const { rows: [care] } = await admin.query("insert into departments (workspace_id, name) values ($1, 'Care') returning id", [ws.id]);
  await admin.query("update teams set department_id = $1 where id = $2", [care.id, teamIds.Support]);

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
  const teamsUrl = `${web.origin}/w/${ws.id}/settings/teams`;
  const section = (page) => page.getByRole("region", { name: "Departments" });

  await t.test("AC-TEN-074: an Owner creates a department with a head and teams, by keyboard", async () => {
    const page = await open(owner);
    await page.goto(teamsUrl);
    const departments = section(page);
    await departments.getByRole("heading", { name: "Care", level: 3 }).waitFor();
    await departments.getByText("1 team · No head").waitFor();
    await snap(page, "departments-list-1440");
    await departments.getByRole("button", { name: "Create department" }).click();
    const dialog = page.getByRole("dialog", { name: "Create department" });
    await dialog.waitFor();
    // The name is required and checked before anything is sent.
    await dialog.getByRole("button", { name: "Create department" }).click();
    await dialog.getByText("Enter a name.").waitFor();
    // A team already in Care is shown but cannot be chosen.
    assert.equal(await dialog.getByRole("checkbox", { name: /Support/ }).isDisabled(), true);
    await dialog.getByText("· In Care").waitFor();
    await dialog.getByLabel("Department name").fill("Sales");
    await choose(page, dialog, "Head", "Max", "Max Manager · Manager");
    const inbound = dialog.getByRole("checkbox", { name: "Inbound" });
    await inbound.focus();
    await page.keyboard.press("Space");
    assert.equal(await inbound.getAttribute("aria-checked"), "true");
    await dialog.getByRole("checkbox", { name: "Outbound" }).focus();
    await page.keyboard.press("Space");
    await snap(page, "departments-create-1440");
    await dialog.getByRole("button", { name: "Create department" }).focus();
    await page.keyboard.press("Enter");
    await page.getByText("Department “Sales” created.").waitFor();
    await departments.getByText("2 teams · Head: Max Manager").waitFor();
    const { rows } = await admin.query("select t.name from teams t join departments d on d.id = t.department_id where d.name = 'Sales' order by t.name");
    assert.deepEqual(rows.map((row) => row.name), ["Inbound", "Outbound"]);
    await page.context().close();
  });

  await t.test("AC-TEN-074: a duplicate name is shown on the field; delete is refused while teams remain", async () => {
    const page = await open(owner);
    await page.goto(teamsUrl);
    const departments = section(page);
    await departments.getByRole("button", { name: "Actions for department Care" }).click();
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit department" });
    await dialog.getByLabel("Department name").fill("sales");
    await dialog.getByRole("button", { name: "Save changes" }).click();
    await dialog.getByText("Another department already has this name.").waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();

    await departments.getByRole("button", { name: "Actions for department Care" }).click();
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete Care?" });
    await confirm.getByRole("button", { name: "Delete department" }).click();
    await confirm.getByText("This department still has teams. Remove them from it first.").waitFor();
    await confirm.getByRole("button", { name: "Cancel" }).click();

    // Clear its teams, then delete.
    await departments.getByRole("button", { name: "Actions for department Care" }).click();
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    const edit = page.getByRole("dialog", { name: "Edit department" });
    await edit.getByRole("checkbox", { name: "Support" }).click();
    await edit.getByRole("button", { name: "Save changes" }).click();
    await page.getByText("Department “Care” saved.").waitFor();
    await departments.getByText("0 teams · No head").waitFor();
    await departments.getByRole("button", { name: "Actions for department Care" }).click();
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    await page.getByRole("alertdialog", { name: "Delete Care?" }).getByRole("button", { name: "Delete department" }).click();
    await page.getByText("Department “Care” deleted.").waitFor();
    await departments.getByRole("heading", { name: "Care", level: 3 }).waitFor({ state: "detached" });
    assert.equal((await admin.query("select count(*)::int as n from departments where workspace_id = $1", [ws.id])).rows[0].n, 1);
    await page.context().close();
  });

  await t.test("AC-TEN-074: a Rep reads departments without actions; 390 px fits", async () => {
    const page = await open(rep, 390);
    await page.goto(teamsUrl);
    const departments = section(page);
    await departments.getByRole("heading", { name: "Sales", level: 3 }).waitFor();
    await departments.getByText("2 teams · Head: Max Manager").waitFor();
    assert.equal(await departments.getByRole("button", { name: /Create department|Actions for department/ }).count(), 0);
    assert.equal(await fits(page), true, "no horizontal scroll at 390 px");
    await snap(page, "departments-rep-390");
    await page.context().close();
  });

  await t.test("the Owner's view fits at 390 px", async () => {
    const page = await open(owner, 390);
    await page.goto(teamsUrl);
    await section(page).getByRole("heading", { name: "Sales", level: 3 }).waitFor();
    assert.equal(await fits(page), true);
    await snap(page, "departments-owner-390");
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
