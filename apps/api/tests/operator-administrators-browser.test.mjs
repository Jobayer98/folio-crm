import assert from "node:assert/strict";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { chromium } from "playwright";
import { startConsole } from "./operator-stack.mjs";
import { focusWithin, hasFocus, settled } from "./ui-ready.mjs";

// Set FOLIO_SCREENSHOTS to a directory to keep screenshots for visual review (not used in CI).
const shots = process.env.FOLIO_SCREENSHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const REASON = "Agreed with the platform lead";

// TC-OPS-019, the pages of administrators and roles in Chromium. What the server allows is tested in operator-administrators.
test("TC-OPS-019 administrators and roles in the platform admin", async (t) => {
  process.env.OPERATOR_EMAIL_DOMAINS = "folio.test";
  const { admin, adminOrigin, operator, entries, cleanup } = await startConsole(t, "folio_operator_admins_ui_test", { web: true });
  const chrome = await chromium.launch();
  cleanup.push(() => chrome.close());
  const problems = [];
  /** A window of its own, signed in as someone. */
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
  const path = (page) => new URL(page.url()).pathname;
  const ready = (page) => page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'));
  const row = (page, name) => page.locator("tbody tr").filter({ hasText: name });
  const metric = (page, name) => page.getByRole("region", { name: "Security status" }).locator(".metric").filter({ has: page.getByText(name, { exact: true }) }).locator(".v");
  const has = (locator, text) => locator.filter({ hasText: text }).waitFor();
  async function choose(page, name, action) {
    await page.getByRole("button", { name: `Actions for ${name}` }).click();
    await settled(page.getByRole("menu"));
    await page.getByRole("menuitem", { name: action }).click();
    return page.getByRole("dialog");
  }

  const amara = await operator("Super Admin", "Amara Okafor");
  await operator("Security Admin", "Sam Rivera");
  const theo = await operator("Read-only Admin", "Theo Marsh");
  const noor = await operator("Support Admin", "Noor Haddad-Vandenberghe of the evening shift");
  const stored = async (id) => (await admin.query("select o.status, o.version, o.totp_confirmed_at, r.name as role from operators o join operator_roles r on r.id = o.role_id where o.id = $1", [id])).rows[0];

  await t.test("AC-OPS-019: inviting someone checks the form, keeps it on a refusal and shows the new person", async () => {
    const page = await open(amara);
    await go(page, "/admins");
    await has(metric(page, "Active"), "4");
    await page.getByText("Add a second one").waitFor();
    await shot(page, "admins");
    const invite = page.getByRole("button", { name: "Invite administrator" });
    await invite.click();
    const dialog = page.getByRole("dialog", { name: "Invite an administrator" });
    await dialog.getByRole("button", { name: "Send invitation" }).click();
    for (const text of ["Enter their name.", "Enter their work email.", "Choose a role."]) await dialog.getByText(text).waitFor();
    assert.ok(await hasFocus(dialog.getByLabel("Full name")));
    await dialog.getByLabel("Full name").fill("Iris Calloway");
    await dialog.getByLabel("Work email").fill("iris@elsewhere.example");
    await dialog.getByLabel("Role").selectOption({ label: "Read-only Admin" });
    await dialog.getByRole("button", { name: "Send invitation" }).click();
    await dialog.getByText(/Only @folio\.test/).first().waitFor();
    assert.equal(await dialog.getByLabel("Full name").inputValue(), "Iris Calloway");
    await shot(page, "admins-invite");
    await dialog.getByLabel("Work email").fill("iris@folio.test");
    await dialog.getByRole("button", { name: "Send invitation" }).click();
    await page.getByText("Invitation sent").waitFor();
    await has(row(page, "Iris Calloway"), "Invited");
    await has(metric(page, "Invited"), "1");
    assert.ok(await hasFocus(invite), "closing gives the focus back");
    await choose(page, "Iris Calloway", "Resend invitation");
    await page.getByText("Invitation sent again").waitFor();
    assert.equal(path(page), "/admins", "a choice in the menu does not open the row");
    await row(page, "Iris Calloway").getByRole("link").click();
    await page.getByRole("heading", { name: "Iris Calloway" }).waitFor();
    await shot(page, "admin-invited");
    await page.context().close();
  });

  await t.test("AC-OPS-020: changing a role, suspending, restoring, unlocking and resetting a code", async () => {
    const page = await open(amara);
    await go(page, "/admins");
    let dialog = await choose(page, "Theo Marsh", "Change role");
    await dialog.getByRole("button", { name: "Change role" }).click();
    await dialog.getByText("Write at least 10 characters.").waitFor();
    assert.equal(await dialog.getByRole("option", { name: "Read-only Admin" }).count(), 0, "the role they have is no change");
    await dialog.getByLabel("Role").selectOption({ label: "Billing Admin" });
    await dialog.getByLabel("Reason").fill(REASON);
    // Changed by someone else meanwhile: nothing is overwritten and the text stays.
    await admin.query("update operators set version = version + 1 where id = $1", [theo.id]);
    await dialog.getByRole("button", { name: "Change role" }).click();
    await dialog.getByRole("alert").first().waitFor();
    assert.equal(await dialog.getByLabel("Reason").inputValue(), REASON);
    assert.equal((await stored(theo.id)).role, "Read-only Admin");
    await shot(page, "admins-conflict");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await ready(page);
    dialog = await choose(page, "Theo Marsh", "Change role");
    await dialog.getByLabel("Role").selectOption({ label: "Billing Admin" });
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: "Change role" }).click();
    await has(row(page, "Theo Marsh"), "Billing Admin");

    dialog = await choose(page, "Theo Marsh", "Suspend");
    await dialog.getByText("1 open session ends now.").waitFor();
    await dialog.getByRole("button", { name: "Suspend administrator" }).click();
    await dialog.getByText("Write at least 10 characters.").waitFor();
    assert.equal((await stored(theo.id)).status, "ACTIVE");
    await dialog.getByLabel("Reason").fill(REASON);
    await shot(page, "admins-suspend");
    await dialog.getByRole("button", { name: "Suspend administrator" }).click();
    await has(row(page, "Theo Marsh"), "Suspended");
    const gone = await open(theo);
    await go(gone, "/account");
    await gone.waitForURL(/\/(login|session-expired)/);
    await gone.context().close();

    await go(page, `/admins/${theo.id}`);
    await page.getByRole("button", { name: "Restore access" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: "Restore access" }).click();
    await page.getByRole("button", { name: "Suspend", exact: true }).waitFor();
    await page.getByText("Not signed in").waitFor();

    await admin.query("update operators set locked_at = now() where id = $1", [noor.id]);
    await go(page, `/admins/${noor.id}`);
    await page.getByText("Locked after failed attempts").waitFor();
    await ready(page);
    await shot(page, "admin");
    await page.getByRole("button", { name: "Unlock" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: "Unlock" }).click();
    await page.getByText("Not locked").waitFor();
    await page.getByRole("button", { name: "Reset code" }).click();
    dialog = page.getByRole("dialog");
    await dialog.getByLabel("How you confirmed that it is them").fill("Called back on the number we had");
    await dialog.getByRole("button", { name: "Reset code" }).click();
    await page.getByText("Not set up").waitFor();
    assert.equal((await stored(noor.id)).totp_confirmed_at, null);
    await page.getByRole("region", { name: "Recent actions" }).waitFor();
    assert.equal((await entries("action like 'operator.%' and result = 'SUCCESS' and reason is not null")).length, 5);
    await page.context().close();
  });

  await t.test("a role of one's own is made, changed and deleted, and built-in roles stay as they are", async () => {
    const page = await open(amara);
    await go(page, "/admins/roles");
    await page.getByRole("region", { name: "Permission matrix" }).first().waitFor();
    await shot(page, "roles");
    await page.getByRole("link", { name: "Create role" }).click();
    await page.getByRole("button", { name: "Create role" }).click();
    await page.getByText("Choose at least one permission.").waitFor();
    assert.ok(await hasFocus(page.getByLabel("Name")));
    await page.getByLabel("Name").fill("Coupon keeper");
    await page.getByLabel("Description").fill("Looks after coupons");
    const see = page.getByRole("checkbox", { name: "View coupons" });
    await page.getByRole("checkbox", { name: "Create, edit and disable" }).check();
    assert.deepEqual([await see.isChecked(), await see.isEnabled()], [true, false], "changing needs seeing");
    await page.getByRole("button", { name: "Create role" }).click();
    let dialog = page.getByRole("dialog", { name: "Create Coupon keeper?" });
    await dialog.getByText("2 permissions added, 0 removed.").waitFor();
    await dialog.getByRole("button", { name: "Create role" }).click();
    await page.getByText("Role created").waitFor();
    await page.locator(".stack-table").getByRole("link", { name: "Coupon keeper" }).click();
    await page.getByRole("heading", { name: "Coupon keeper" }).waitFor();
    await ready(page);
    await page.getByRole("checkbox", { name: "Create, edit and disable" }).uncheck();
    await page.getByRole("checkbox", { name: "Refund and retry payments" }).check();
    await shot(page, "role-edit");
    await page.getByRole("button", { name: "Save role" }).click();
    dialog = page.getByRole("dialog", { name: "Save changes to Coupon keeper?" });
    await dialog.getByText("2 permissions added, 1 removed.").waitFor();
    await dialog.getByText("0 administrators affected.").waitFor();
    // Saved by someone else meanwhile.
    await admin.query("update operator_roles set version = version + 1 where name = 'Coupon keeper'");
    await dialog.getByRole("button", { name: "Save role" }).click();
    await dialog.getByRole("alert").first().waitFor();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    assert.equal(await page.getByRole("checkbox", { name: "Refund and retry payments" }).isChecked(), true);
    await page.reload();
    await page.getByRole("checkbox", { name: "Refund and retry payments" }).check();
    await page.getByRole("button", { name: "Save role" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Save role" }).click();
    await page.getByText("Role saved").waitFor();
    assert.deepEqual((await admin.query("select permissions from operator_roles where name = 'Coupon keeper'")).rows[0].permissions.toSorted(), ["billing.refund", "billing.view", "coupons.manage", "coupons.view"]);

    await page.locator(".stack-table").getByRole("link", { name: "Coupon keeper" }).click();
    await page.getByRole("button", { name: "Delete role" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete role" }).click();
    await page.getByText("Role deleted").waitFor();
    await page.waitForURL(/\/admins\/roles$/);
    await page.getByRole("link", { name: "Coupon keeper" }).first().waitFor({ state: "detached" });

    await page.locator(".stack-table").getByRole("link", { name: "Security Admin" }).click();
    await page.getByText("Built-in roles cannot be changed.").waitFor();
    assert.equal(await page.getByRole("checkbox").and(page.locator(":enabled")).count(), 0);
    assert.equal(await page.getByRole("button", { name: /Save|Delete/ }).count(), 0);
    await shot(page, "role-built-in");
    await page.context().close();
  });

  await t.test("the sessions of everyone, and ending one", async () => {
    const page = await open(amara);
    await go(page, "/admins/sessions");
    await has(row(page, "Amara Okafor"), "Yours");
    assert.equal(await row(page, "Amara Okafor").getByRole("button").count(), 0);
    await shot(page, "sessions");
    await page.getByRole("button", { name: /^End the session of Sam Rivera/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "End session" }).click();
    await page.getByText("Session ended").waitFor();
    await row(page, "Sam Rivera").waitFor({ state: "detached" });
    await page.context().close();
  });

  await t.test("AC-OPS-013: what one may not do is not offered", async () => {
    const page = await open(amara);
    await go(page, `/admins/${amara.id}`);
    await page.getByText("You cannot change your own role or status.").waitFor();
    await page.getByRole("link", { name: "My profile" }).waitFor();
    assert.equal(await page.getByRole("button", { name: /Suspend|Change role|Reset code/ }).count(), 0);
    for (const [address, what] of [["/admins/00000000-0000-4000-8000-000000000000", "Administrator"], ["/admins/nonsense", "Administrator"], ["/admins/roles/00000000-0000-4000-8000-000000000000", "Role"]]) {
      await go(page, address);
      await page.getByRole("heading", { name: `${what} not found` }).waitFor();
    }
    await page.context().close();

    // Someone who may see and not change.
    const viewer = await open(await operator("Read-only Admin", "Vera Lund"));
    await go(viewer, "/admins");
    await row(viewer, "Sam Rivera").waitFor();
    assert.equal(await viewer.getByRole("button", { name: "Invite administrator" }).count(), 0);
    await viewer.getByRole("button", { name: "Actions for Sam Rivera" }).click();
    assert.equal(await viewer.getByRole("menuitem").count(), 1);
    await viewer.keyboard.press("Escape");
    await go(viewer, "/admins/sessions");
    await row(viewer, "Amara Okafor").waitFor();
    assert.equal(await viewer.getByRole("button", { name: /^End the session/ }).count(), 0);
    await go(viewer, "/admins/roles/new");
    await viewer.getByRole("heading", { name: "Access denied" }).waitFor();
    await viewer.context().close();

    // Someone who may change, but holds less than others.
    await admin.query("insert into operator_roles (name, description, permissions) values ('People lead', 'For this test', '{admins.view,admins.manage}')");
    const lead = await open(await operator("People lead", "Pia Holm"));
    await go(lead, "/admins");
    const dialog = await choose(lead, "Theo Marsh", "Change role");
    await dialog.locator("option", { hasText: "Super Admin (holds more than your role)" }).waitFor({ state: "attached" });
    assert.equal(await dialog.locator("option", { hasText: "Super Admin" }).isDisabled(), true);
    assert.equal(await dialog.locator("option", { hasText: "People lead" }).isDisabled(), false);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    // A Super Admin is out of reach, in the list and on the page.
    await lead.getByRole("button", { name: "Actions for Amara Okafor" }).click();
    await settled(lead.getByRole("menu"));
    assert.deepEqual(await lead.getByRole("menuitem").allTextContents(), ["View administrator"]);
    await lead.keyboard.press("Escape");
    await go(lead, `/admins/${amara.id}`);
    await lead.getByText("Only a Super Admin can suspend a Super Admin").waitFor();
    assert.equal(await lead.getByRole("button", { name: /Suspend|Change role|Reset code/ }).count(), 0);
    await shot(lead, "admin-super-seen-by-lead");
    await lead.setViewportSize({ width: 390, height: 900 });
    await shot(lead, "admin-super-seen-by-lead-390");
    await lead.setViewportSize({ width: 1440, height: 900 });
    await go(lead, "/admins/roles/new");
    assert.equal(await lead.getByRole("checkbox", { name: "View coupons" }).isDisabled(), true);
    assert.equal(await lead.getByRole("checkbox", { name: "Invite, suspend and edit roles" }).isDisabled(), false);
    await go(lead, `/admins/${theo.id}`);
    await lead.getByRole("heading", { name: "Theo Marsh" }).waitFor();
    assert.equal(await lead.getByRole("region", { name: "Recent actions" }).count(), 0, "the log has a permission of its own");
    await lead.context().close();

    // Someone who holds every permission, and is still no Super Admin.
    await admin.query("insert into operator_roles (name, description, permissions) select 'Everything', 'For this test', permissions from operator_roles where name = 'Super Admin'");
    const all = await open(await operator("Everything", "Ola Berg"));
    await go(all, "/admins");
    const changing = await choose(all, "Theo Marsh", "Change role");
    const superOption = changing.locator("option", { hasText: "Super Admin (only a Super Admin can give it)" });
    await superOption.waitFor({ state: "attached" });
    assert.equal(await superOption.isDisabled(), true);
    assert.equal(await changing.locator("option", { hasText: "Security Admin" }).isDisabled(), false);
    await changing.getByRole("button", { name: "Cancel" }).click();
    await all.getByRole("button", { name: "Invite administrator" }).click();
    const inviting = all.getByRole("dialog", { name: "Invite an administrator" });
    await inviting.locator("option", { hasText: "Super Admin (only a Super Admin can give it)" }).waitFor({ state: "attached" });
    await shot(all, "invite-by-everything");
    await all.context().close();
  });

  await t.test("AC-OPS-014: the pages fit at every width and work with the keyboard", async () => {
    const { rows: [{ id: roleId }] } = await admin.query("select id from operator_roles where name = 'People lead'");
    const pages = [["/admins", "list"], ["/admins/roles", "roles"], ["/admins/sessions", "sessions"], [`/admins/${noor.id}`, "admin"], [`/admins/roles/${roleId}`, "role"], ["/admins/roles/new", "role-new"]];
    await Promise.all(
      [390, 768, 1024, 1440].map(async (width) => {
        const page = await open(amara, { width, height: 900 });
        for (const [address, name] of pages) {
          await go(page, address);
          await page.getByRole("heading", { level: 1 }).waitFor();
          await page.locator("#page .panel").first().waitFor();
          await ready(page);
          assert.ok((await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)) <= 0, `${name} at ${width} fits`);
          await shot(page, `${name}-${width}`);
        }
        await page.context().close();
      }),
    );
    const page = await open(amara);
    await go(page, "/admins?search=theo");
    const trigger = page.getByRole("button", { name: "Actions for Theo Marsh" });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await settled(page.getByRole("menu"));
    await page.keyboard.press("End");
    assert.ok(await hasFocus(page.getByRole("menuitem", { name: "Suspend" })), "End goes to the last action");
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Suspend Theo Marsh?" });
    assert.ok(await focusWithin(dialog));
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    assert.ok(await hasFocus(trigger), "the menu's button gets the focus back");
    assert.equal((await stored(theo.id)).status, "ACTIVE");
    await page.context().close();
  });

  await t.test("AC-OPS-016 and AC-OPS-017: filters, export, and waiting and failed answers", async () => {
    const page = await open(amara);
    await go(page, "/admins");
    await page.locator(".toolbar").getByRole("button", { name: "Status", exact: true }).click();
    await page.getByRole("dialog", { name: "Status" }).getByLabel("Invited").click();
    await page.waitForURL(/status=INVITED/);
    await page.keyboard.press("Escape");
    await row(page, "Theo Marsh").waitFor({ state: "detached" });
    const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Export" }).click()]);
    assert.match(download.suggestedFilename(), /^administrators-.*\.csv$/);
    assert.equal(readFileSync(await download.path(), "utf8").trimEnd().split("\r\n").length, 2);

    const fail = (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { code: "UNAVAILABLE", message: "x", requestId: "req-1" } }) });
    let release;
    await page.route("**/operator-roles", async (route) => {
      await new Promise((resolve) => { release = resolve; });
      await route.continue();
    });
    await go(page, "/admins/roles");
    await page.locator("#page .panel .skeleton").first().waitFor();
    release();
    await page.locator(".matrix").waitFor();
    await page.unroute("**/operator-roles");
    await page.route("**/operators-summary", fail);
    await page.route("**/operator-roles", fail);
    await page.reload();
    await page.getByText("The figures did not load.").waitFor({ timeout: 20_000 });
    await page.getByRole("heading", { name: "This did not load" }).waitFor({ timeout: 20_000 });
    await shot(page, "roles-failed");
    await page.unroute("**/operator-roles");
    await page.getByRole("button", { name: "Try again" }).last().click();
    await page.locator(".matrix").waitFor();
    // A refused change keeps the dialog and its text.
    await go(page, `/admins/${theo.id}`);
    await page.route("**/suspend", fail);
    await page.getByRole("button", { name: "Suspend", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("Reason").fill(REASON);
    await dialog.getByRole("button", { name: "Suspend administrator" }).click();
    await dialog.getByRole("alert").first().waitFor();
    assert.equal(await dialog.getByLabel("Reason").inputValue(), REASON);
    await page.context().close();
  });

  assert.deepEqual(problems, [], "no script error, no blocked script and no hydration mismatch");
});
