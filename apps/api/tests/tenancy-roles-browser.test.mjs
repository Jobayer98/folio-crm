import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { createApp } from "../dist/app.js";
import { onOption } from "./controls.mjs";
import { startStack } from "./stack.mjs";
import { hasFocus } from "./ui-ready.mjs";
import { startWeb } from "./web-server.mjs";
import { freePort } from "./free-port.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });

// TC-TEN-015 AC-TEN-069: Settings → Roles & permissions in Chromium: built-in roles read-only, a custom role created by
// keyboard, assigned in Members, refused deletion while held, the holder's reduced access, read-only for a Rep, 390 px.
test("TC-TEN-015 custom roles, in Chromium", async (t) => {
  const { admin, user, workspace, cleanup } = await startStack(t, "folio_tenancy_roles_ui_test");
  const app = await createApp();
  await app.listen(await freePort(), "127.0.0.1");
  cleanup.push(() => app.close());
  const owner = await user("Olga Owner");
  const rep = await user("Rae Rep");
  const holder = await user("Hal Holder");
  const ws = await workspace("Lantern Bay", [
    { user: owner, role: "OWNER" },
    { user: rep, role: "REP" },
    { user: holder, role: "REP" },
  ]);
  const [, repId, holderId] = ws.memberships;
  await admin.query("insert into leads (workspace_id, last_name, owner_membership_id) values ($1, 'Holder lead', $2), ($1, 'Rep lead', $3)", [ws.id, holderId, repId]);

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
  const rolesUrl = `${web.origin}/w/${ws.id}/settings/roles`;
  /** Chooses an option of a select by keyboard: focus, open with Enter, type to move, Enter to pick. */
  async function pick(page, select, option) {
    await select.focus();
    await page.keyboard.press("Enter");
    await onOption(page);
    await page.getByRole("option", { name: option, exact: true }).focus();
    await page.keyboard.press("Enter");
    await page.getByRole("listbox").waitFor({ state: "detached" });
    assert.ok(await hasFocus(select), "a closed list gives the focus back");
  }

  await t.test("AC-TEN-069: built-in roles are read-only; an Owner creates a custom role by keyboard, 1440 px", async () => {
    const page = await open(owner);
    await page.goto(rolesUrl);
    await page.getByRole("heading", { name: "Roles & permissions", level: 2 }).waitFor();
    const builtIn = page.getByRole("region", { name: "Built-in roles" });
    await builtIn.getByRole("button", { name: /^Rep/ }).click();
    await builtIn.getByText("See leads").first().waitFor();
    assert.equal(await builtIn.getByRole("button", { name: /Actions for/ }).count(), 0, "no actions on built-in roles");
    await page.getByText("No custom roles yet. Create one when a built-in role gives someone too much or too little.").waitFor();
    await snap(page, "roles-empty-1440");

    await page.getByRole("button", { name: "Create role" }).focus();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Create role" });
    await dialog.waitFor();
    // The basics a member needs are chosen already; the name is required.
    assert.equal(await dialog.getByRole("combobox", { name: "See members" }).textContent(), "Yes");
    await dialog.getByRole("button", { name: "Create role" }).click();
    await dialog.getByText("Enter a name.").waitFor();
    await dialog.getByLabel("Role name").fill("Lead desk");
    await dialog.getByLabel("Description").fill("Works their own leads.");
    await pick(page, dialog.getByRole("combobox", { name: "See leads" }), "Their own");
    await pick(page, dialog.getByRole("combobox", { name: "Edit leads" }), "Their own");
    await snap(page, "roles-create-1440");
    await dialog.getByRole("button", { name: "Create role" }).focus();
    await page.keyboard.press("Enter");
    await page.getByText("Role “Lead desk” created.").waitFor();
    const custom = page.getByRole("region", { name: "Custom roles" });
    await custom.getByRole("heading", { name: "Lead desk", level: 4 }).waitFor();
    await custom.getByText("0 members · 6 permissions").waitFor();
    await custom.getByText("See leads").waitFor();
    const { rows } = await admin.query("select permission, scope from custom_role_grants g join custom_roles r on r.id = g.role_id where r.name = 'Lead desk' order by permission");
    assert.deepEqual(rows.find((row) => row.permission === "leads.read"), { permission: "leads.read", scope: "OWN" });
    await snap(page, "roles-list-1440");
    await page.context().close();
  });

  await t.test("AC-TEN-069: the role is assigned in Members; deletion is refused while held; the holder sees only their leads", async () => {
    const page = await open(owner);
    await page.goto(`${web.origin}/w/${ws.id}/settings/members`);
    await page.getByRole("button", { name: "Actions for Hal Holder" }).click();
    await page.getByRole("menuitem", { name: "Change role…" }).click();
    const dialog = page.getByRole("dialog", { name: "Change role" });
    await pick(page, dialog.getByRole("combobox", { name: "Role" }), "Lead desk");
    await dialog.getByText("A custom role gives exactly the permissions set in Roles & permissions.").waitFor();
    await dialog.getByRole("button", { name: "Change role" }).click();
    await page.getByText("Hal Holder is now Lead desk.").waitFor();
    await page.getByRole("row", { name: /Hal Holder/ }).getByText("Lead desk").waitFor();

    await page.goto(rolesUrl);
    const custom = page.getByRole("region", { name: "Custom roles" });
    await custom.getByText("1 member · 6 permissions").waitFor();
    await custom.getByRole("button", { name: "Actions for role Lead desk" }).click();
    await page.getByRole("menuitem", { name: "Delete…" }).click();
    const confirm = page.getByRole("alertdialog", { name: "Delete Lead desk?" });
    await confirm.getByText("1 member still holds this role. Give them another role in Members first.").waitFor();
    await confirm.getByRole("button", { name: "Delete role" }).click();
    await confirm.getByText("Members still hold this role. Give them another role first.").waitFor();
    await confirm.getByRole("button", { name: "Cancel" }).click();
    await page.context().close();

    const holderPage = await open(holder);
    await holderPage.goto(`${web.origin}/w/${ws.id}/leads`);
    await holderPage.getByRole("link", { name: "Holder lead" }).waitFor();
    assert.equal(await holderPage.getByRole("link", { name: "Rep lead" }).count(), 0);
    await holderPage.context().close();
  });

  await t.test("AC-TEN-069: a Rep reads roles without actions; 390 px fits", async () => {
    const page = await open(rep, 390);
    await page.goto(rolesUrl);
    await page.getByRole("heading", { name: "Lead desk", level: 4 }).waitFor();
    assert.equal(await page.getByRole("button", { name: /Create role|Actions for role/ }).count(), 0);
    assert.equal(await fits(page), true, "no horizontal scroll at 390 px");
    await snap(page, "roles-rep-390");
    await page.context().close();
  });

  await t.test("the role editor fits at 390 px", async () => {
    const page = await open(owner, 390);
    await page.goto(rolesUrl);
    await page.getByRole("button", { name: "Actions for role Lead desk" }).click();
    await page.getByRole("menuitem", { name: "Edit…" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit role" });
    await dialog.waitFor();
    assert.equal(await dialog.getByRole("combobox", { name: "See leads" }).textContent(), "Their own");
    assert.equal(await fits(page), true);
    await snap(page, "roles-edit-390");
    await page.context().close();
  });

  assert.deepEqual(errors, []);
});
